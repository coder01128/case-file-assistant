// Combines evals/results/baseline.json and current.json into
// evals/results/summary.json (read by /evals.html) and prints a Markdown
// table for the README.
//   node evals/summarize.js [extra-run ...]

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { wilson } from './grade.js';

const here = dirname(fileURLToPath(import.meta.url));
// Runs on the original 30-case library are kept in results/30-cases
const load = (name) => {
  const f = [`${name}.json`, `30-cases/${name}.json`].map((n) => join(here, 'results', n)).find(existsSync) ?? '';
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
const runs = { baseline: load('baseline'), current: load('current') };
// optional extra runs, e.g. "current-sonnet46 current-opus56"
for (const extraName of process.argv.slice(2)) runs[extraName] = load(extraName);

const slim = (run) => run && {
  label: run.label, case_count: run.case_count ?? 30, pipeline: run.pipeline, model: run.model, judge_model: run.judge_model,
  run_at: run.run_at, git_commit: run.git_commit, overall: run.overall, by_category: run.by_category,
  latency_ms: run.latency_ms, cost_usd: run.cost_usd,
  results: run.results.map((r) => ({
    id: r.id, category: r.category, turns: r.turns, answer: r.answers.at(-1) ?? null,
    answer_pass: r.answer.pass, answer_why: r.answer.why,
    retrieval_scored: r.retrieval.scored, retrieval_pass: r.retrieval.pass ?? null,
    retrieval_recall: r.retrieval.recall ?? null, retrieval_missing: r.retrieval.missing ?? [],
    tools: (r.trace?.steps || []).map((s) => s.tool), ms: r.ms, error: r.error,
  })),
};

// The larger checks: totals only, the answers stay in their own files
const brief = (run) => run && { label: run.label, model: run.model, run_at: run.run_at, repeat: run.repeat ?? 1, overall: run.overall,
  answers_ci95: wilson(run.overall.answer_pass, run.overall.questions), stability: run.stability, by_category: run.by_category, latency_ms: run.latency_ms, cost_usd: run.cost_usd,
  fails: run.results.filter((r) => !r.answer.pass).map((r) => ({ id: r.id, question: r.turns.join(' → '), answer: r.answers.at(-1), why: r.answer.why })) };
const holdout = load('holdout-claude-haiku-5-5');
const extraction = load('extraction-blind');
const blind = load('blind-current');
const checks = {
  blind: blind && { case_count: blind.case_count, after: brief(blind), before: { ...brief(load('blind-baseline')), fails: undefined },
    extraction: extraction?.total },
  facts: brief(load('facts-current')),
  generated: brief(load('generated-current')),
  docs: brief(load('docs-current')),
  holdout: holdout && { model: holdout.model, passed: holdout.passed, total: holdout.total,
    fails: holdout.results.filter((r) => !r.pass).map((r) => ({ id: r.id, question: r.turns.join(' → '), answer: r.answer, why: r.notes.join('; ') })) },
  grader: load('grader-validation')?.table,
};

const summary = { generated_at: new Date().toISOString(), case_count: runs.current.case_count, checks, runs: Object.fromEntries(Object.entries(runs).filter(([, v]) => v).map(([k, v]) => [k, slim(v)])) };
writeFileSync(join(here, 'results', 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

const cols = Object.keys(summary.runs).filter((c) => summary.runs[c].case_count !== 30);
const cell = (s, kind) => {
  if (!s) return '–';
  if (kind === 'answer') return `${s.answer_pass}/${s.questions} (${s.answer_pct}%)`;
  return s.retrieval_scored ? `${s.retrieval_pass}/${s.retrieval_scored} (${s.retrieval_pct}%)` : 'n/a';
};
const lines = [];
lines.push(`| Metric | ${cols.join(' | ')} |`, `|---|${cols.map(() => '---').join('|')}|`);
lines.push(`| **Answer correct** | ${cols.map((c) => cell(summary.runs[c].overall, 'answer')).join(' | ')} |`);
lines.push(`| **Retrieval (evidence reached the model)** | ${cols.map((c) => cell(summary.runs[c].overall, 'retrieval')).join(' | ')} |`);
const cats = [...new Set(cols.flatMap((c) => Object.keys(summary.runs[c].by_category)))];
for (const cat of cats) {
  lines.push(`| ${cat.replace('_', ' ')}: answer / retrieval | ${cols.map((c) => {
    const s = summary.runs[c].by_category[cat];
    return `${cell(s, 'answer')} / ${cell(s, 'retrieval')}`;
  }).join(' | ')} |`);
}
lines.push(`| Median latency | ${cols.map((c) => `${((summary.runs[c].latency_ms.median || 0) / 1000).toFixed(1)} s`).join(' | ')} |`);
lines.push(`| Eval run cost (pipeline) | ${cols.map((c) => `$${summary.runs[c].cost_usd.pipeline}`).join(' | ')} |`);
lines.push(`| Model | ${cols.map((c) => `\`${summary.runs[c].model}\``).join(' | ')} |`);
lines.push(`| Average cost per question | ${cols.map((c) => `$${(summary.runs[c].cost_usd.pipeline / summary.runs[c].overall.questions).toFixed(4)}`).join(' | ')} |`);
console.log(lines.join('\n'));

for (const c of cols) {
  const fails = summary.runs[c].results.filter((r) => !r.answer_pass || (r.retrieval_scored && !r.retrieval_pass));
  console.log(`\n${c} failures (${fails.length}):`);
  for (const r of fails) console.log(`  ${r.id} answer:${r.answer_pass ? 'ok' : 'FAIL'} retrieval:${r.retrieval_scored ? (r.retrieval_pass ? 'ok' : 'FAIL') : 'n/a'} — ${r.answer_pass ? '' : r.answer_why}`);
}
