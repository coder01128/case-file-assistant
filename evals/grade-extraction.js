// Scores the extracted document facts against the values the generator put in
// the documents. The extractor never sees those values.
//   node evals/grade-extraction.js [cases.json] [extracted.json] [result.json]

import { readFileSync, writeFileSync } from 'fs';

const [casesFile = 'scripts/cases.json', factsFile = 'scripts/extracted.json', outFile] = process.argv.slice(2);
const cases = JSON.parse(readFileSync(casesFile, 'utf8'));
const extracted = JSON.parse(readFileSync(factsFile, 'utf8'));
// generator name → extracted name, and the generator's wording for lawyer requests
const KEYS = { job: 'job', medication: 'medication', sessions: 'therapy_sessions', work: 'work_status', months: 'recovery_months', request: 'counsel_request' };
const REQUEST = { 'updated medical records': 'medical records', 'an independent medical examination': 'independent medical examination', 'surveillance footage': 'video or photo evidence', 'the police report': 'police or incident report' };
const same = (key, truth, got) => {
  if (key === 'medication') { const t = [].concat(truth).map((x) => x.toLowerCase()); return t.length === got.length && t.every((x) => got.some((g) => g.includes(x) || x.includes(g))); }
  if (key === 'job') return got.replace(/[^a-z]/g, '') === truth.toLowerCase().replace(/[^a-z]/g, '');
  if (key === 'request') return got === (REQUEST[truth] ?? truth);
  return got === truth;
};
const table = {};
const errors = [];
for (const c of cases) for (const [k, field] of Object.entries(KEYS)) {
  const t = (table[k] ??= { stated: 0, right: 0, wrong: 0, missed: 0, not_stated: 0, invented: 0 });
  const truth = c.facts[k]?.value ?? null;
  const got = extracted[c.case_id]?.facts[field] ?? null;
  const fail = (kind) => { t[kind] += 1; errors.push({ case_id: c.case_id, fact: k, kind, truth, got: got?.value ?? null, quote: got?.quote ?? c.facts[k]?.text }); };
  if (truth === null) { t.not_stated += 1; if (got) fail('invented'); continue; }
  t.stated += 1;
  if (!got) fail('missed'); else if (same(k, truth, got.value)) t.right += 1; else fail('wrong');
}
const sum = (f) => Object.values(table).reduce((s, t) => s + t[f], 0);
const total = { stated: sum('stated'), right: sum('right'), wrong: sum('wrong'), missed: sum('missed'), not_stated: sum('not_stated'), invented: sum('invented') };
total.recall_pct = Math.round((1000 * total.right) / total.stated) / 10;
total.precision_pct = Math.round((1000 * total.right) / (total.right + total.wrong + total.invented)) / 10;
console.table(table); console.log(total);
for (const e of errors.slice(0, 40)) console.log(JSON.stringify(e));
if (outFile) writeFileSync(outFile, JSON.stringify({ run_at: new Date().toISOString(), cases: cases.length, total, table, errors }, null, 2) + '\n');
