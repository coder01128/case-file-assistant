// Runs the eval set against a pipeline and saves the results.
//
//   node evals/run.js --pipeline baseline   (run after: node scripts/seed-database.js --legacy)
//   node evals/run.js --pipeline current    (run after: node scripts/seed-database.js)
//   node evals/run.js --set docs           (document-only questions; label defaults to docs-<pipeline>)
//   node evals/run.js --set generated --repeat 3   (large generated set, each question asked 3 times)
//   options: --db local (in-memory copy of the database, see local-db.js)   --only s01,t05   --concurrency 4   --label my-run
//
// Writes evals/results/<label or pipeline>.json. Never prints keys.

import 'dotenv/config';
import { writeFileSync, mkdirSync } from 'fs';
import { execSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CASES, BLIND } from './cases.js';
import { gradeAnswer, gradeRetrieval, gradeCitations, extractCitations, JUDGE_MODEL, summarize, stability } from './grade.js';
import { totalCost, addUsage } from '../lib/pricing.js';
import { redact } from '../lib/redact.js';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : dflt; };
const pipelineName = arg('pipeline', 'current');
const only = arg('only', '')?.split(',').filter(Boolean);
const concurrency = Number(arg('concurrency', 4));
const set = arg('set', 'main');
const SETS = {
  main: async () => (await import('./questions.js')).QUESTIONS,
  docs: async () => (await import('./questions.js')).DOC_QUESTIONS,
  generated: async () => (await import('./generated.js')).GENERATED_QUESTIONS,
  facts: async () => (await import('./fact-questions.js')).FACT_QUESTIONS,
  blind: async () => (await import('./blind/questions.js')).BLIND_QUESTIONS,
};
if (!SETS[set]) throw new Error(`--set must be one of ${Object.keys(SETS).join(', ')}`);
const SET = await SETS[set]();
const LARGE = ['generated', 'facts', 'blind'].includes(set);
const repeat = Number(arg('repeat', 1));
const label = arg('label', set === 'main' ? pipelineName : `${set}-${pipelineName}`);

// --same-model: the original pipeline on the live site's model (same-model.js)
const sameModel = process.argv.includes('--same-model');
if (sameModel) await import('./same-model.js');
const mod = pipelineName === 'baseline'
  ? await import('./baseline-pipeline.js')
  : await import('../lib/pipeline.js');

// --db local: a copy of the database in memory, so new case files can be tested before they go live
const db = BLIND ? 'local' : arg('db', 'live');
if (db === 'local') mod.setSupabase(await (await import('./local-db.js')).localSupabase({ legacy: pipelineName === 'baseline' }));

const selected = only.length ? SET.filter((q) => only.includes(q.id)) : SET;
const questions = Array.from({ length: repeat }, (_, a) => selected.map((q) => ({ ...q, attempt: a + 1 }))).flat();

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
    return { id: q.id, attempt: q.attempt, category: q.category, turns: q.turns, answers, error: redact(err.message),
      answer: { pass: false, why: `error: ${redact(err.message)}` }, retrieval: { scored: !!q.required_cases?.length, pass: false, recall: 0 } };
  }
  const retrieval = gradeRetrieval(q, last.retrieved);
  // Baseline pipeline has no citations: leave them unscored
  const citations = last.answer_blocks ? extractCitations(last) : null;
  const citations_grade = gradeCitations(q, citations);
  const judgeUsage = {};
  let answer;
  try { answer = await gradeAnswer(q, last.answer_text, judgeUsage); }
  catch (err) { answer = { pass: false, ungraded: true, why: `grader error: ${redact(err.message)}` }; }
  return {
    id: q.id, attempt: q.attempt, category: q.category, turns: q.turns, answers,
    answer, retrieval, citations_grade, citations,
    retrieved_cases: [...new Set(last.retrieved.map((r) => r.case_id))],
    // The generated set is large: keep only what a reader needs from the trace
    trace: LARGE ? { steps: (last.trace.steps ?? []).map(({ tool, input }) => ({ tool, input })) } : last.trace,
    model_calls: last.trace?.model_calls?.length, usage,
    // What the model wrote, where tidyBlocks changed it
    ...(last.raw_text && last.raw_text !== last.answer_text ? { raw_answer: last.raw_text } : {}),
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
  repeat,
  model: sameModel ? (await import('../lib/pipeline.js')).MODEL : mod.BASELINE_MODEL || mod.MODEL,
  effort: pipelineName === 'current' || sameModel ? process.env.CLAUDE_EFFORT || 'low' : undefined,
  judge_model: JUDGE_MODEL,
  case_count: CASES.length,
  database: db,
  frozen: BLIND && pipelineName === 'current' ? (await import('./blind/freeze.js')).fingerprint() : undefined,
  run_at: new Date().toISOString(),
  git_commit: (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return null; } })(),
  overall: summarize(results),
  stability: repeat > 1 ? stability(results) : undefined,
  by_category: Object.fromEntries(categories.map((c) => [c, summarize(results.filter((r) => r.category === c))]).filter(([, s]) => s.questions)),
  latency_ms: { median: ms[Math.floor(ms.length / 2)] ?? null, p90: ms[Math.floor(ms.length * 0.9)] ?? null },
  cost_usd: { pipeline: Number(results.reduce((s, r) => s + (r.cost_usd || 0), 0).toFixed(4)),
    judge: Number(results.reduce((s, r) => s + (r.judge_cost_usd || 0), 0).toFixed(4)) },
  results,
};

mkdirSync(join(here, 'results'), { recursive: true });
// A run with errors (no API credit, outage) must never replace a complete one
const broken = results.filter((r) => r.error || r.answer.ungraded);
if (broken.length) {
  console.error(`\nNOT SAVED: ${broken.length} of ${results.length} questions errored. First: ${broken[0].error || broken[0].answer.why}`);
  process.exit(1);
}
const file = join(here, 'results', `${label}.json`);
// One result per line for the large set, so the file stays reviewable
writeFileSync(file, LARGE
  ? JSON.stringify({ ...out, results: undefined }, null, 2).replace(/\n}$/, `,\n  "results": [\n${results.map((r) => JSON.stringify(r)).join(',\n')}\n  ]\n}\n`)
  : JSON.stringify(out, null, 2) + '\n');
console.log(`\n${label}: answers ${out.overall.answer_pass}/${out.overall.questions} (${out.overall.answer_pct}%), ` +
  `retrieval ${out.overall.retrieval_pass}/${out.overall.retrieval_scored} (${out.overall.retrieval_pct}%), ` +
  `median ${out.latency_ms.median}ms, cost $${out.cost_usd.pipeline} (+$${out.cost_usd.judge} judge)`);
if (out.overall.citation_scored) console.log(`citations: support ${out.overall.citation_pass}/${out.overall.citation_scored} (${out.overall.citation_pct}%), ` +
  `mean recall ${out.overall.citation_mean_recall}, precision ${out.overall.citation_precision}, ${out.overall.citations_total} citations`);
for (const [c, s] of Object.entries(out.by_category)) console.log(`  ${c.padEnd(13)} answer ${s.answer_pass}/${s.questions}  retrieval ${s.retrieval_scored ? `${s.retrieval_pass}/${s.retrieval_scored}` : 'n/a'}`);
if (out.stability) console.log('stability:', JSON.stringify(out.stability));
console.log(`strict text grader: ${out.overall.answer_strict_pass}/${out.overall.questions}; errors: ${results.filter((r) => r.error || r.answer.ungraded).length}`);
console.log(`→ ${file}`);
