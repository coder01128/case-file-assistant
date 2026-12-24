// Re-applies the current graders to saved answers (no pipeline calls).
// Use after fixing a grader:  node evals/regrade.js baseline
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { QUESTIONS, DOC_QUESTIONS } from './questions.js';
import { gradeAnswer, gradeCitations, summarize } from './grade.js';

const here = dirname(fileURLToPath(import.meta.url));
const label = process.argv[2] || 'current';
const file = join(here, 'results', `${label}.json`);
const run = JSON.parse(readFileSync(file, 'utf8'));
for (const r of run.results) {
  const q = [...QUESTIONS, ...DOC_QUESTIONS].find((x) => x.id === r.id);
  if (!q || r.error) continue;
  const before = r.answer.pass;
  r.answer = await gradeAnswer(q, r.answers.at(-1), {});
  if (r.citations) r.citations_grade = gradeCitations(q, r.citations);
  if (before !== r.answer.pass) console.log(`${r.id}: ${before ? 'PASS' : 'FAIL'} → ${r.answer.pass ? 'PASS' : 'FAIL'} (${r.answer.why})`);
}
run.overall = summarize(run.results);
for (const c of Object.keys(run.by_category)) run.by_category[c] = summarize(run.results.filter((r) => r.category === c));
run.regraded_at = new Date().toISOString();
writeFileSync(file, JSON.stringify(run, null, 2) + '\n');
console.log(`${label}: answers ${run.overall.answer_pass}/${run.overall.questions} (${run.overall.answer_pct}%), retrieval ${run.overall.retrieval_pass}/${run.overall.retrieval_scored}`);
