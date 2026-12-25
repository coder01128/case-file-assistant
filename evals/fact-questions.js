// Questions about facts that only the documents hold, asked over ALL cases:
// counts, lists, totals, averages and rankings. A top-k search cannot answer
// these. Expected answers come from the values the generator put in the
// documents (`facts`), never from the extracted ones.
//   node evals/run.js --set facts --db local

import { CASES } from './cases.js';
import { CASE_STATUSES, SURGERY_STATUSES, DOC_TYPE_LABELS } from '../lib/vocab.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const uniq = (list) => [...new Set(list)].sort();
const val = (c, k) => c.facts[k]?.value ?? null;
const meds = (c) => [val(c, 'medication') ?? []].flat();
const where = (fn) => CASES.filter(fn);
const sum = (rows) => rows.reduce((s, c) => s + c.funding_amount, 0);
const mean = (list) => list.reduce((s, n) => s + n, 0) / list.length;

const out = [];
const n = {};
const PREFIX = { fact_count: 'xc', fact_list: 'xl', fact_total: 'xt', fact_ranking: 'xr' };
function add(category, turns, expect, rows, key, extra = {}) {
  n[category] = (n[category] || 0) + 1;
  out.push({ id: `${PREFIX[category]}${String(n[category]).padStart(3, '0')}`, category, turns: [turns].flat(), expect,
    required_cases: rows.map((c) => c.case_id), evidence: (c) => (c.facts[key] ? [c.facts[key].text] : [c.case_id]), ...extra });
}
const count = (q, rows, key) => add('fact_count', q, { type: 'number', values: [rows.length] }, rows, key);
const list = (q, rows, key) => add('fact_list', q, { type: 'set', ids: rows.map((c) => c.case_id) }, rows, key);
const total = (q, rows, key) => rows.length && add('fact_total', q, { type: 'number', values: [sum(rows)] }, rows, key);
const average = (q, rows, key, value) => rows.length && add('fact_total', q, { type: 'number', values: [mean(rows.map(value))], tolerance: 0.6 * (key === 'funding' ? 2 : 0.1) }, rows, key);
function ranking(q, groups, key) {
  const best = Math.max(...groups.map(([, x]) => x));
  const names = groups.filter(([, x]) => x === best).map(([k]) => esc(k).replace(/ /g, '[ -]'));
  const rows = [];
  add('fact_ranking', q, { type: 'value', all: names }, rows, key, { citation_text: names.map((x) => [x]) });
}

const WORK = { 'off work': 'not able to work at the moment', 'light duty': 'back at work but on light duty or reduced hours', 'back at work': 'back at work with no restrictions' };
for (const [w, words] of Object.entries(WORK)) {
  const rows = where((c) => val(c, 'work') === w);
  count(`How many clients are ${words}?`, rows, 'work');
  total(`What is the total funding for clients who are ${words}?`, rows, 'work');
  average(`What is the average funding amount for clients who are ${words}?`, rows, 'funding', (c) => c.funding_amount);
  for (const s of CASE_STATUSES) {
    const some = rows.filter((c) => c.case_status === s);
    list(`Which clients are ${words} and have a case status of ${s}?`, some, 'work');
    count(`Among cases with the status ${s}, how many clients are ${words}?`, some, 'work');
  }
  for (const s of SURGERY_STATUSES) count(`How many clients with a surgery status of ${s} are ${words}?`, rows.filter((c) => c.surgery_status === s), 'work');
}
uniq(CASES.map((c) => c.law_firm)).forEach((f, i) => {
  const w = Object.keys(WORK)[i % 3];
  list(`Which ${f} clients are ${WORK[w]}?`, where((c) => c.law_firm === f && val(c, 'work') === w), 'work');
});
uniq(CASES.map((c) => val(c, 'job')).filter(Boolean)).forEach((j, i) => {
  const rows = where((c) => val(c, 'job') === j);
  if (i % 2) list(`Which clients work as a ${j}?`, rows, 'job'); else count(`How many clients have the job of ${j}?`, rows, 'job');
  if (i % 3 === 0) total(`How much funding in total went to clients whose job is ${j}?`, rows, 'job');
});
uniq(CASES.flatMap(meds)).forEach((m, i) => {
  const rows = where((c) => meds(c).includes(m));
  count(`How many clients are taking ${m}?`, rows, 'medication');
  const s = SURGERY_STATUSES[i % 3];
  list(`Which clients on ${m} have a surgery status of ${s}?`, rows.filter((c) => c.surgery_status === s), 'medication');
  total(`Add up the funding for everyone taking ${m}.`, rows, 'medication');
});
uniq(CASES.map((c) => val(c, 'request')).filter(Boolean)).forEach((r) => {
  const rows = where((c) => val(c, 'request') === r);
  count(`In how many cases has the lawyer asked for or is waiting for ${r}?`, rows, 'request');
  for (const s of CASE_STATUSES) list(`In which cases with the status ${s} is the lawyer after ${r}?`, rows.filter((c) => c.case_status === s), 'request');
});
const hasMonths = where((c) => val(c, 'months') !== null);
const hasSessions = where((c) => val(c, 'sessions') !== null);
for (const k of [6, 12, 18, 24]) {
  count(`How many clients are expected to need more than ${k} months to recover?`, hasMonths.filter((c) => val(c, 'months') > k), 'months');
  count(`How many clients have done at least ${k} physical therapy sessions?`, hasSessions.filter((c) => val(c, 'sessions') >= k), 'sessions');
}
list('Which clients are expected to recover within 5 months?', hasMonths.filter((c) => val(c, 'months') <= 5), 'months');
list('Which clients have had more than 35 physical therapy sessions?', hasSessions.filter((c) => val(c, 'sessions') > 35), 'sessions');
average('What is the average expected recovery time, in months, over the cases that give one?', hasMonths, 'months', (c) => val(c, 'months'));
average('On average, how many physical therapy sessions have clients completed, where the files say?', hasSessions, 'sessions', (c) => val(c, 'sessions'));
for (const s of SURGERY_STATUSES) average(`What is the average expected recovery in months for clients with a surgery status of ${s}?`, hasMonths.filter((c) => c.surgery_status === s), 'months', (c) => val(c, 'months'));
for (const t of uniq(CASES.map((c) => c.accident_type))) average(`For ${t} cases, what is the average expected recovery time in months?`, hasMonths.filter((c) => c.accident_type === t), 'months', (c) => val(c, 'months'));
for (const [k, key, high, low] of [['months', 'months', 'the longest expected recovery', 'the shortest expected recovery'], ['sessions', 'sessions', 'the most physical therapy sessions completed', 'the fewest physical therapy sessions completed']]) {
  const rows = k === 'months' ? hasMonths : hasSessions;
  for (const [words, f] of [[high, Math.max], [low, Math.min]]) {
    const m = f(...rows.map((c) => val(c, k)));
    const who = rows.filter((c) => val(c, k) === m);
    add('fact_ranking', `Who has ${words}, and what is the number?`, { type: 'number_and_set', values: [m], ids: who.map((c) => c.case_id) }, who, key);
  }
}
for (const [t, label] of Object.entries(DOC_TYPE_LABELS).slice(2)) {
  const rows = where((c) => c.documents.some((d) => d.doc_type === t));
  count(`How many cases have a ${label.toLowerCase()} on file?`, rows, 'none');
  count(`How many cases do not have a ${label.toLowerCase()} on file?`, where((c) => !rows.includes(c)), 'none');
}
const tally = (rows, f) => Object.entries(rows.flatMap((c) => [f(c)].flat()).filter(Boolean).reduce((a, k) => ({ ...a, [k]: (a[k] || 0) + 1 }), {}));
ranking('What is the most common job among our clients?', tally(CASES, (c) => val(c, 'job')), 'job');
ranking('Which medication is taken by the most clients?', tally(CASES, meds), 'medication');
for (const [label, f] of [['law firm', 'law_firm'], ['doctor', 'treating_doctor'], ['accident type', 'accident_type']]) {
  ranking(`Which ${label} has the most clients who are off work?`, tally(where((c) => val(c, 'work') === 'off work'), (c) => c[f].replace('Dr. ', '')), 'work');
}

export const FACT_QUESTIONS = out;
if (process.argv[1]?.endsWith('fact-questions.js')) { for (const q of out) console.log(q.id, q.turns.join(' -> '), JSON.stringify(q.expect).slice(0, 120)); console.log(n, out.length); }
