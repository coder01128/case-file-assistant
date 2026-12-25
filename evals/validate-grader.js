// Checks the list and number grader (extract.js + grade.js) before trusting it.
//
//   node evals/validate-grader.js
//
// Positives: saved answers that an independent exact text check also finds
//   correct (every expected case or number is there, and no other case).
//   The grader must pass them.
// Negatives: the same answers with one deliberate error put in. The grader
//   must fail them.
//     swap   one correct case replaced by a wrong one (ID and client name)
//     drop   one correct case removed from the answer
//     figure the answer's number changed
// Writes evals/results/grader-validation.json.

import 'dotenv/config';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CASES, QUESTIONS, DOC_QUESTIONS } from './questions.js';
import { GENERATED_QUESTIONS } from './generated.js';
import { gradeAnswer, gradeText } from './grade.js';

const here = dirname(fileURLToPath(import.meta.url));
const load = (n) => JSON.parse(readFileSync(join(here, 'results', `${n}.json`), 'utf8'));
const byId = (id) => CASES.find((c) => c.case_id === id);

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];

const samples = [];
for (const run of ['current', 'docs-current', 'generated-current']) {
  for (const [i, r] of load(run).results.entries()) {
    if (run === 'generated-current' && i % 3) continue;
    const q = [...QUESTIONS, ...DOC_QUESTIONS, ...GENERATED_QUESTIONS].find((x) => x.id === r.id);
    if (['set', 'number', 'number_and_set'].includes(q.expect.type) && gradeText(q, r.answers.at(-1)).pass) samples.push({ run, q, answer: r.answers.at(-1) });
  }
}

const cases = [];
for (const { run, q, answer } of samples) {
  cases.push({ run, id: q.id, kind: 'correct', q, answer, want: true });
  const e = q.expect;
  if (e.ids?.length) {
    const good = byId(e.ids[0]);
    const wrong = CASES.find((c) => !e.ids.includes(c.case_id) && !answer.includes(c.case_id) && !answer.includes(c.client_name));
    if (wrong) cases.push({ run, id: q.id, kind: 'swap', q, want: false,
      answer: answer.replaceAll(good.case_id, wrong.case_id).replaceAll(good.client_name, wrong.client_name) });
    // Only where each case has its own line, so removing one leaves a normal answer
    const lines = answer.split('\n');
    const own = lines.filter((l) => l.startsWith('- ') && l.includes(good.case_id));
    if (own.length === 1 && lines.filter((l) => l.startsWith('- ')).length > 1 && answer.split(good.case_id).length === 2) {
      cases.push({ run, id: q.id, kind: 'drop', q, want: false, answer: lines.filter((l) => l !== own[0]).join('\n') });
    }
  }
  if (e.type === 'number') {
    const v = e.values[0];
    const shown = v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    // Change the number in digits and in words, or the answer would still state the right one
    const changed = answer.replace(new RegExp(`\\b${WORDS[v] ?? '(?!)'}\\b`, 'gi'), WORDS[v + 2]).replace(new RegExp(`(?<![\\d,.-])${shown.replace('.', '\\.')}(?![\\d-]|[.,]\\d)`, 'g'), (v + (v < 100 ? 2 : 1500)).toLocaleString('en-US', { maximumFractionDigits: 2 }));
    // Skip it if the right number is still stated somewhere, e.g. as "Thirty"
    if (changed !== answer && !gradeText(q, changed).pass) cases.push({ run, id: q.id, kind: 'figure', q, answer: changed, want: false });
  }
}

let next = 0;
await Promise.all(Array.from({ length: 16 }, async () => {
  while (next < cases.length) {
    const c = cases[next++];
    const g = await gradeAnswer(c.q, c.answer, {});
    Object.assign(c, { got: g.pass, why: g.why, old: gradeText(c.q, c.answer).pass });
  }
}));

const kinds = [...new Set(cases.map((c) => c.kind))];
const table = Object.fromEntries(kinds.map((k) => {
  const rows = cases.filter((c) => c.kind === k);
  return [k, { answers: rows.length, right_verdict: rows.filter((c) => c.got === c.want).length, original_grader_right: rows.filter((c) => c.old === c.want).length }];
}));
console.table(table);
const wrong = cases.filter((c) => c.got !== c.want).map(({ run, id, kind, why, answer }) => ({ run, id, kind, why, answer }));
for (const w of wrong) console.log(`WRONG ${w.kind} ${w.run} ${w.id}: ${w.why}\n   ${w.answer.replace(/\s+/g, ' ').slice(0, 500)}`);
writeFileSync(join(here, 'results', 'grader-validation.json'), JSON.stringify({ run_at: new Date().toISOString(), table, wrong }, null, 2) + '\n');
