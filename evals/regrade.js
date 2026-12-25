// Re-applies the current graders to saved answers (no pipeline calls).
// Use after fixing a grader:  node evals/regrade.js baseline
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { QUESTIONS, DOC_QUESTIONS } from './questions.js';
import { GENERATED_QUESTIONS } from './generated.js';
import { gradeAnswer, gradeCitations, summarize, stability } from './grade.js';

const here = dirname(fileURLToPath(import.meta.url));
const label = process.argv[2] || 'current';
const file = join(here, 'results', `${label}.json`);
const run = JSON.parse(readFileSync(file, 'utf8'));
async function regradeOne(r) {
  const q = [...QUESTIONS, ...DOC_QUESTIONS, ...GENERATED_QUESTIONS].find((x) => x.id === r.id);
  if (!q || r.error) return;
  const before = r.answer.pass;
  r.answer = await gradeAnswer(q, r.answers.at(-1), {});
  if (r.citations) r.citations_grade = gradeCitations(q, r.citations);
  if (before !== r.answer.pass) console.log(`${r.id}: ${before ? 'PASS' : 'FAIL'} → ${r.answer.pass ? 'PASS' : 'FAIL'} (${r.answer.why})`);
}
const queue = [...run.results];
await Promise.all(Array.from({ length: 20 }, async () => { while (queue.length) await regradeOne(queue.shift()); }));
run.overall = summarize(run.results);
if (run.repeat > 1) run.stability = stability(run.results);
for (const c of Object.keys(run.by_category)) run.by_category[c] = summarize(run.results.filter((r) => r.category === c));
run.regraded_at = new Date().toISOString();
writeFileSync(file, run.set === 'generated'
  ? JSON.stringify({ ...run, results: undefined }, null, 2).replace(/\n}$/, `,\n  "results": [\n${run.results.map((r) => JSON.stringify(r)).join(',\n')}\n  ]\n}\n`)
  : JSON.stringify(run, null, 2) + '\n');
console.log(`${label}: answers ${run.overall.answer_pass}/${run.overall.questions} (${run.overall.answer_pct}%), original grader ${run.overall.answer_strict_pass}/${run.overall.questions}, citations ${run.overall.citation_pass}/${run.overall.citation_scored}`);
