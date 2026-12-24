// Runs the eval set against a pipeline and saves the results.
//
//   node evals/run.js --pipeline baseline   (run after: node scripts/seed-database.js --legacy)
//   node evals/run.js --pipeline current    (run after: node scripts/seed-database.js)
//   node evals/run.js --set docs           (document-only questions; label defaults to docs-<pipeline>)
//   options: --only s01,t05   --concurrency 4   --label my-run
//
// Writes evals/results/<label or pipeline>.json. Never prints keys.

import 'dotenv/config';
import { writeFileSync, mkdirSync } from 'fs';
import { execSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { QUESTIONS, DOC_QUESTIONS } from './questions.js';
import { gradeAnswer, gradeRetrieval, gradeCitations, extractCitations, JUDGE_MODEL, summarize } from './grade.js';
import { totalCost, addUsage } from '../lib/pricing.js';
import { redact } from '../lib/redact.js';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : dflt; };
const pipelineName = arg('pipeline', 'current');
const only = arg('only', '')?.split(',').filter(Boolean);
const concurrency = Number(arg('concurrency', 4));
const set = arg('set', 'main');
if (!['main', 'docs'].includes(set)) throw new Error('--set must be main or docs');
const SET = set === 'docs' ? DOC_QUESTIONS : QUESTIONS;
const label = arg('label', set === 'docs' ? `docs-${pipelineName}` : pipelineName);

const mod = pipelineName === 'baseline'
  ? await import('./baseline-pipeline.js')
  : await import('../lib/pipeline.js');

const questions = only.length ? SET.filter((q) => only.includes(q.id)) : SET;

async function runOne(q) {
  const history = [];
  const answers = [];
  const usage = {};
  let last;
  let ms = 0;
  try {
    for (const turn of q.turns) {
      last = await mod.answerQuestion({ question: turn, history: [...history] });
      answers.push(last.answer_text);
      for (const [m, u] of Object.entries(last.usage)) addUsage(usage, m, u);
      ms += last.ms;
      history.push({ role: 'user', content: turn }, { role: 'assistant', content: last.answer_text });
    }
  } catch (err) {
    return { id: q.id, category: q.category, turns: q.turns, answers, error: redact(err.message),
      answer: { pass: false, why: `error: ${redact(err.message)}` }, retrieval: { scored: !!q.required_cases?.length, pass: false, recall: 0 } };
  }
  const retrieval = gradeRetrieval(q, last.retrieved);
  // Baseline pipeline has no citations: leave them unscored
  const citations = last.answer_blocks ? extractCitations(last) : null;
  const citations_grade = gradeCitations(q, citations);
  const judgeUsage = {};
  const answer = await gradeAnswer(q, last.answer_text, judgeUsage);
  return {
    id: q.id, category: q.category, turns: q.turns, answers,
    answer, retrieval, citations_grade, citations,
    retrieved_cases: [...new Set(last.retrieved.map((r) => r.case_id))],
    trace: last.trace,
    ms, cost_usd: Number(totalCost(usage).toFixed(5)),
    judge_cost_usd: Number(totalCost(judgeUsage).toFixed(5)),
  };
}

const results = new Array(questions.length);
let next = 0;
await Promise.all(Array.from({ length: Math.min(concurrency, questions.length) }, async () => {
  while (next < questions.length) {
    const i = next++;
    const r = await runOne(questions[i]);
    results[i] = r;
    const cg = r.citations_grade;
    console.log(`${r.id} answer:${r.answer.pass ? 'PASS' : 'FAIL'} retrieval:${r.retrieval.scored ? (r.retrieval.pass ? 'PASS' : 'FAIL') : 'n/a '} ` +
      `citations:${cg?.scored ? (cg.pass ? 'PASS' : 'FAIL') : 'n/a '} ${r.ms ?? '-'}ms  ${r.answer.pass ? '' : r.answer.why}` +
      `${cg?.scored && !cg.pass ? `  [uncited: ${cg.unsupported.join(', ')}]` : ''}${cg?.off_target?.length ? `  [off-target: ${cg.off_target.join(', ')}]` : ''}`);
  }
}));

const categories = [...new Set(SET.map((q) => q.category))];
const ms = results.map((r) => r.ms).filter(Boolean).sort((a, b) => a - b);
const out = {
  pipeline: pipelineName,
  set,
  label,
  model: mod.BASELINE_MODEL || mod.MODEL,
  judge_model: JUDGE_MODEL,
  run_at: new Date().toISOString(),
  git_commit: (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return null; } })(),
  overall: summarize(results),
  by_category: Object.fromEntries(categories.map((c) => [c, summarize(results.filter((r) => r.category === c))]).filter(([, s]) => s.questions)),
  latency_ms: { median: ms[Math.floor(ms.length / 2)] ?? null, p90: ms[Math.floor(ms.length * 0.9)] ?? null },
  cost_usd: { pipeline: Number(results.reduce((s, r) => s + (r.cost_usd || 0), 0).toFixed(4)),
    judge: Number(results.reduce((s, r) => s + (r.judge_cost_usd || 0), 0).toFixed(4)) },
  results,
};

mkdirSync(join(here, 'results'), { recursive: true });
const file = join(here, 'results', `${label}.json`);
writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
console.log(`\n${label}: answers ${out.overall.answer_pass}/${out.overall.questions} (${out.overall.answer_pct}%), ` +
  `retrieval ${out.overall.retrieval_pass}/${out.overall.retrieval_scored} (${out.overall.retrieval_pct}%), ` +
  `median ${out.latency_ms.median}ms, cost $${out.cost_usd.pipeline} (+$${out.cost_usd.judge} judge)`);
if (out.overall.citation_scored) console.log(`citations: support ${out.overall.citation_pass}/${out.overall.citation_scored} (${out.overall.citation_pct}%), ` +
  `mean recall ${out.overall.citation_mean_recall}, precision ${out.overall.citation_precision}, ${out.overall.citations_total} citations`);
for (const [c, s] of Object.entries(out.by_category)) console.log(`  ${c.padEnd(13)} answer ${s.answer_pass}/${s.questions}  retrieval ${s.retrieval_scored ? `${s.retrieval_pass}/${s.retrieval_scored}` : 'n/a'}`);
console.log(`→ ${file}`);
