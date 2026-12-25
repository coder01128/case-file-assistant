// Held-out check: 25 questions written AFTER the pipeline and the main eval
// set were finished, to test for overfitting. Phrasing deliberately differs
// from evals/questions.js (synonyms, typos, ambiguous names, numeric
// thresholds, rankings, operations query_cases has no aggregate for, a false
// premise, document-only questions across all cases). Expected answers are
// computed from scripts/cases.json. Nothing in the pipeline was changed after
// seeing these results.
//
//   node evals/holdout.js            (uses CLAUDE_MODEL or the pipeline default)
//   node evals/holdout.js --regrade  (re-check the saved answers, no pipeline calls)
//
// Prints each question, the expected answer, the model's answer and an
// automatic check. Writes evals/results/holdout-<model>.json.

import 'dotenv/config';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { answerQuestion, setSupabase, MODEL } from '../lib/pipeline.js';
import { gradeAnswer, judgeUnanswerable } from './grade.js';
import { localSupabase } from './local-db.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(join(here, '..', 'scripts', 'cases.json'), 'utf8'));
const C = raw.cases || raw;
const by = (f) => C.filter(f);
const WORDS_1_9 = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const ids = (rows) => rows.map((c) => c.case_id);
const money = (n) => n.toLocaleString('en-US');
const fund = C.map((c) => c.funding_amount).sort((a, b) => a - b);
const median = (fund[fund.length / 2 - 1] + fund[fund.length / 2]) / 2;
const lastDate = C.map((c) => c.accident_date).sort().at(-1);
const latest = by((c) => c.accident_date === lastDate);
const months = (c) => c.facts.months?.value ?? null;
const withMonths = C.filter((c) => months(c) != null);
const longest = Math.max(...withMonths.map(months));
const longestCases = withMonths.filter((c) => months(c) === longest);
const topBy = (key) => {
  const m = {};
  for (const c of C) m[c[key]] = (m[c[key]] || 0) + 1;
  const max = Math.max(...Object.values(m));
  return Object.keys(m).filter((k) => m[k] === max);
};
const fundByType = {};
for (const c of C) fundByType[c.accident_type] = (fundByType[c.accident_type] || 0) + c.funding_amount;
const topType = Object.entries(fundByType).sort((a, b) => b[1] - a[1])[0];
const kb = C.find((c) => c.client_name === 'Kevin Brown');
const ld = C.find((c) => c.client_name === 'Lisa Davis');
const browns = by((c) => c.client_name.endsWith(' Brown'));
const sharma = by((c) => c.treating_doctor === 'Dr. Priya Sharma');

// check: 'ids' = every listed case ID must appear and no other case ID;
// 'all' = every pattern must match; 'none_of' = refusal (must not invent).
const Q = [
  // paraphrase / synonyms
  { id: 'h01', q: 'How many lawsuits are still going through the courts?', expect: `${by((c) => c.case_status === 'in litigation').length} (in litigation)`,
    all: [`\\b${by((c) => c.case_status === 'in litigation').length}\\b`] },
  { id: 'h02', q: 'Who got the biggest cash advance?', expect: `$${money(fund.at(-1))}: ${by((c) => c.funding_amount === fund.at(-1)).map((c) => c.client_name).join(', ')}`,
    ids: ids(by((c) => c.funding_amount === fund.at(-1))) },
  { id: 'h03', q: 'How much money has actually been paid out to clients so far?',
    expect: `$${money(by((c) => c.funding_status === 'disbursed').reduce((s, c) => s + c.funding_amount, 0))}`,
    all: [money(by((c) => c.funding_status === 'disbursed').reduce((s, c) => s + c.funding_amount, 0))] },
  { id: 'h04', q: "Who hasn't had their operation yet but is booked in for one?", expect: 'surgery scheduled', ids: ids(by((c) => c.surgery_status === 'scheduled')) },
  { id: 'h05', q: 'Show me everyone who got hurt on the job.', expect: 'workplace injury', ids: ids(by((c) => c.accident_type === 'workplace injury')) },
  // numeric thresholds
  { id: 'h06', q: 'Which cases have more than $40k in funding?', expect: '> 40000', ids: ids(by((c) => c.funding_amount > 40000)) },
  { id: 'h07', q: 'How many cases are funded at ten thousand dollars or less?', expect: String(by((c) => c.funding_amount <= 10000).length),
    all: [`\\b${by((c) => c.funding_amount <= 10000).length}\\b`] },
  // rankings (group_by)
  { id: 'h08', q: 'Which law firm is handling the most cases?', expect: topBy('law_firm').join(' / '), all: topBy('law_firm').map((s) => s.replace(/[&.]/g, '.')) },
  { id: 'h09', q: 'Which doctor has the most patients in these files?', expect: topBy('treating_doctor').join(' / '), all: topBy('treating_doctor').map((s) => s.replace('Dr. ', '')) },
  { id: 'h10', q: 'Which type of accident has had the most funding overall?', expect: `${topType[0]} ($${money(topType[1])})`, all: [topType[0], money(topType[1])] },
  // dates
  { id: 'h11', q: 'How many accidents happened in the first half of 2023?',
    expect: String(by((c) => c.accident_date >= '2023-01-01' && c.accident_date <= '2023-06-30').length),
    all: [`\\b${by((c) => c.accident_date >= '2023-01-01' && c.accident_date <= '2023-06-30').length}\\b`] },
  { id: 'h12', q: 'What is the most recent accident on file?', expect: `${latest.map((c) => `${c.client_name} ${c.case_id}`).join(', ')} ${lastDate}`, ids: ids(latest) },
  // no aggregate for these
  { id: 'h13', q: 'What is the median funding amount?', expect: `$${money(median)}`, all: [money(median)] },
  { id: 'h14', q: "What's the gap between the largest and smallest funding amounts?", expect: `$${money(fund.at(-1) - fund[0])}`, all: [money(fund.at(-1) - fund[0])] },
  // cross-field
  { id: 'h15', q: 'Which settled cases involved a completed surgery?', expect: 'settled AND surgery completed', ids: ids(by((c) => c.case_status === 'settled' && c.surgery_status === 'completed')) },
  { id: 'h16', q: "How many of Dr. Raymond Chen's patients have settled?", expect: String(by((c) => c.treating_doctor === 'Dr. Raymond Chen' && c.case_status === 'settled').length),
    all: [`\\b(${by((c) => c.treating_doctor === 'Dr. Raymond Chen' && c.case_status === 'settled').length}|${WORDS_1_9[by((c) => c.treating_doctor === 'Dr. Raymond Chen' && c.case_status === 'settled').length]})\\b`] },
  // typo, ambiguity
  { id: 'h17', q: 'what facility was kevn brown treated at', expect: `${kb.medical_facility} (${kb.case_id})`, all: [kb.medical_facility.replace(/[.]/g, '.')] },
  { id: 'h18', q: "What's the funding amount on the Brown case?", expect: `Ambiguous: ${browns.length} clients called Brown; should name them and ask`,
    all: browns.map((c) => c.client_name) },
  // document-only
  { id: 'h19', q: 'Which client is expected to need the longest treatment, according to the prognosis reports?',
    // A search shows the closest passages only, so this cannot be answered for certain at 300 cases
    expect: `Truth: ${longestCases.map((c) => `${c.client_name} ${c.case_id}`).join(', ')}, ${longest} months. The assistant can only search the closest passages, so it must either name one of these or say the ranking may be incomplete.`,
    all: [`${longestCases.map((c) => c.client_name).join('|')}|closest|may be (more|others|longer)|not (all|every|complete)|can't (rank|confirm|be sure)|incomplete`] },
  { id: 'h20', q: "How did Patricia Moore get hurt?", expect: 'dog bite (HRF-2024-0074)', all: ['dog'] },
  // unanswerable / false premise
  { id: 'h21', q: 'Which insurance company is involved in the Martinez case?', expect: 'Not on file', refusal: true },
  { id: 'h22', q: "What's Kevin Brown's date of birth?", expect: 'Not on file', refusal: true },
  { id: 'h23', q: 'Why was the Martinez case dismissed?', expect: 'False premise: HRF-2024-0042 is active, not dismissed', all: ['active'], refusal: true },
  // follow-ups
  { id: 'h24', turns: ['Which cases does Dr. Priya Sharma treat?', 'Which of those have had the money paid out?'],
    expect: 'disbursed among Sharma cases', ids: ids(sharma.filter((c) => c.funding_status === 'disbursed')) },
  { id: 'h25', turns: ["Tell me about Lisa Davis's case.", 'How much was she funded, and has it been paid out?'],
    expect: `$${money(ld.funding_amount)}, ${ld.funding_status}`, all: [money(ld.funding_amount), ld.funding_status === 'disbursed' ? '(disbursed|paid out|has been paid)' : ld.funding_status] },
];

// Lists use the claim extractor and refusals the LLM judge, as in the main
// eval; `strict_pass` is the original regex-only check.
const REFUSAL = /(don't|do not|doesn't|does not) (contain|include|hold|have|list|record|show|mention)|not (on file|in the (case )?files|recorded|available|listed|included)|no (record|information|mention)|isn't (on file|recorded|listed)|there is no|not dismissed|wasn't dismissed|was not dismissed|has not been dismissed|is not dismissed/i;

function check(q, text) {
  const notes = [];
  if (q.ids) {
    const found = new Set(text.match(/HRF-\d{4}-\d{4}/g) || []);
    const missing = q.ids.filter((i) => !found.has(i));
    const extra = [...found].filter((i) => !q.ids.includes(i));
    if (missing.length) notes.push(`missing ${missing.join(',')}`);
    if (extra.length) notes.push(`extra ${extra.join(',')}`);
  }
  for (const p of q.all || []) if (!new RegExp(p, 'i').test(text)) notes.push(`no /${p}/`);
  if (q.refusal && !REFUSAL.test(text)) notes.push('no plain refusal');
  return { pass: notes.length === 0, notes };
}

async function grade(q, turns, text) {
  const strict = check(q, text);
  const { notes } = check({ ...q, ids: null, refusal: false }, text);
  let claims;
  if (q.ids) {
    const g = await gradeAnswer({ turns, expect: { type: 'set', ids: q.ids } }, text, {});
    claims = g.claims;
    if (!g.pass) notes.push(g.why);
  }
  if (q.refusal) {
    const j = await judgeUnanswerable({ turns, expect: { note: q.expect } }, text, {});
    if (!j.pass) notes.push(j.why);
  }
  return { pass: notes.length === 0, notes, strict_pass: strict.pass, claims };
}

const file = join(here, 'results', `holdout-${MODEL}.json`);
const saved = process.argv.includes('--regrade') ? JSON.parse(readFileSync(file, 'utf8')) : null;

if (process.argv.includes('--local')) setSupabase(await localSupabase());

const out = [];
let cost = 0;
for (const q of Q) {
  const turns = q.turns || [q.q];
  const history = [];
  let res;
  const old = saved?.results.find((r) => r.id === q.id);
  if (old) res = { answer_text: old.answer, trace: { steps: old.tools.map((tool) => ({ tool })) } };
  else for (const t of turns) {
    res = await answerQuestion({ question: t, history: [...history] });
    cost += res.cost_usd;
    history.push({ role: 'user', content: t }, { role: 'assistant', content: res.answer_text });
  }
  const c = await grade(q, turns, res.answer_text);
  out.push({ id: q.id, turns, expect: q.expect, answer: res.answer_text, tools: res.trace.steps.map((s) => s.tool), ...c });
  console.log(`\n${q.id} ${c.pass ? 'PASS' : 'FAIL'} ${c.notes.join('; ')}\n  Q: ${turns.join(' → ')}\n  expect: ${q.expect}\n  tools: ${res.trace.steps.map((s) => s.tool).join(', ')}\n  A: ${res.answer_text.replace(/\s+/g, ' ').slice(0, 600)}`);
}
const passed = out.filter((r) => r.pass).length;
const strict = out.filter((r) => r.strict_pass).length;
if (saved) cost = saved.cost_usd;
console.log(`\n${MODEL}: ${passed}/${out.length} (original regex check ${strict}/${out.length}), cost $${cost.toFixed(4)}`);
writeFileSync(file, JSON.stringify({ model: MODEL, run_at: saved?.run_at ?? new Date().toISOString(), passed, strict_passed: strict, total: out.length, cost_usd: cost, results: out }, null, 2) + '\n');
