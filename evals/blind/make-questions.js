// Blind questions: written from the blind cases as plain specs with computed
// answers, then reworded one by one by Claude Sonnet 5.6 so that they do not
// follow templates. A second model checks that the meaning did not change; if
// it did, the plain wording is kept. No pipeline is run here.
//   node evals/blind/make-questions.js --set blind   → evals/blind/questions.json
import 'dotenv/config';
import { writeFileSync } from 'fs';
import Anthropic from '@anthropic-ai/sdk';
import { CASES } from '../cases.js';
import { FACT_QUESTIONS } from '../fact-questions.js';
import { addUsage, totalCost } from '../../lib/pricing.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const uniq = (k) => [...new Set(CASES.map((c) => c[k]))].sort();
const where = (f) => CASES.filter(f);
const ids = (r) => r.map((c) => c.case_id);
const sum = (r) => r.reduce((s, c) => s + c.funding_amount, 0);
const seen = {}; for (const c of CASES) seen[c.client_name] = (seen[c.client_name] || 0) + 1;
const once = (c) => seen[c.client_name] === 1;
const poss = (n) => (n.endsWith('s') ? `${n}'` : `${n}'s`);
const ref = (c, i) => (i % 2 || !once(c) ? `case ${c.case_id}` : `${poss(c.client_name)} case`);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PRE = { single_fact: 'bs', filter: 'bf', count: 'bc', total: 'bt', ranking: 'br', follow_up: 'bu', document: 'bd', repeat_client: 'bp', unanswerable: 'bn' };
const out = []; const n = {};
function add(category, turns, expect, rows, ev = {}) {
  n[category] = (n[category] || 0) + 1;
  out.push({ id: PRE[category] + String(n[category]).padStart(3, '0'), category, turns: [turns].flat(), expect, required_cases: ids(rows), ...ev });
}
const fld = (f) => ({ evidence_field: f });
const set = (r) => ({ type: 'set', ids: ids(r) });
const num = (v, tolerance) => ({ type: 'number', values: [v], ...(tolerance ? { tolerance } : {}) });
const date = (iso) => { const [y, m, d] = iso.split('-').map(Number); return [`${MONTHS[m - 1]} ${d},? ${y}`, `${d} ${MONTHS[m - 1]} ${y}`, iso]; };
const SURG = { completed: ['completed|underwent|has had|had surgery|already|was done|been done|been performed|yes'], scheduled: ['scheduled|awaiting|booked|upcoming|planned|not yet'], 'not required': ["not required|not needed|no surgery|not necessary|n't (require|need)|not (require|need)|no operation"] };
const FIELDS = {
  treating_doctor: ['Who is the treating doctor on X?', (c) => ({ type: 'value', patterns: [esc(c.treating_doctor.replace('Dr. ', ''))] })],
  law_firm: ['Which law firm handles X?', (c) => ({ type: 'value', patterns: [esc(c.law_firm)] })],
  medical_facility: ['Which medical facility is on record for X?', (c) => ({ type: 'value', patterns: [esc(c.medical_facility)] })],
  funding_amount: ['What is the funding amount on X?', (c) => num(c.funding_amount)],
  funding_status: ['What is the funding status of X?', (c) => ({ type: 'value', patterns: [`\\b${c.funding_status}\\b`] })],
  case_status: ['What is the case status of X?', (c) => ({ type: 'value', patterns: [`\\b${c.case_status}\\b`] })],
  surgery_status: ['What is the surgery status in X?', (c) => ({ type: 'value', patterns: SURG[c.surgery_status] })],
  accident_type: ['What accident type is recorded for X?', (c) => ({ type: 'value', patterns: [esc(c.accident_type).replace(/ /g, '[ -]')] })],
  accident_date: ['On what date did the accident in X happen?', (c) => ({ type: 'value', patterns: date(c.accident_date) })],
};
CASES.forEach((c, i) => { const f = Object.keys(FIELDS)[i % 9]; add('single_fact', FIELDS[f][0].replace('X', ref(c, i + Math.floor(i / 9))), FIELDS[f][1](c), [c], fld(f)); });

const DOC = {
  job: ['What is the occupation of the client in X?', (v) => ({ type: 'value', patterns: [esc(v).replace(/ /g, '[ -]?')] })],
  medication: ['What medication is the client in X taking now?', (v) => ({ type: 'value', all: v.map(esc) })],
  sessions: ['How many physical therapy sessions has the client in X completed?', (v) => num(v)],
  work: ['What is the current work status of the client in X: not working, working with restrictions, or working normally?', (v) => ({ type: 'value', patterns: [{ 'off work': "not (currently |at present |presently )?(work|back)|off work|n't (working|currently working|back)|unable to work|not returned", 'light duty': 'light|restrict|reduced|limited|modified|lighter', 'back at work': 'normal|full|without (any )?restriction|no restriction|regular|usual|unrestricted' }[v]] })],
  months: ['How many more months of treatment or recovery are expected in X?', (v) => num(v)],
  request: ['What has the lawyer in X asked for or is waiting for?', (v) => ({ type: 'value', patterns: [{ 'updated medical records': 'medical (records|file|documentation)|records', 'an independent medical examination': 'independent medical|IME\\b', 'witness statements': 'witness', 'wage records': 'wage|payroll|earning|pay', 'surveillance footage': 'surveillance|footage|cctv|video', 'the police report': 'police', 'insurance documents': 'insur|policy' }[v]] })],
};
CASES.forEach((c, i) => {
  const has = Object.keys(DOC).filter((k) => c.facts[k]); if (!has.length) return;
  const k = has[i % has.length];
  add('document', DOC[k][0].replace('X', ref(c, i)), DOC[k][1](c.facts[k].value), [c], { doc_fact: k });
});
for (const t of [...new Set(CASES.map((c) => c.cause_tag))].sort()) add('document', `Which clients ${t}?`, set(where((c) => c.cause_tag === t)), where((c) => c.cause_tag === t), { by_case: true });
for (const p of [...new Set(CASES.flatMap((c) => c.parts))].sort()) {
  const rows = where((c) => c.parts.includes(p));
  add('count', p === 'burn' ? 'How many clients have burn injuries?' : `How many clients have an injury to the ${p}?`, num(rows.length), rows, fld('injury_description'));
}
for (const f of ['law_firm', 'treating_doctor', 'medical_facility', 'accident_type', 'case_status', 'funding_status', 'surgery_status']) for (const v of uniq(f)) {
  const rows = where((c) => c[f] === v); const label = f.replace(/_/g, ' ');
  add('count', `How many cases have ${v} as the ${label}?`, num(rows.length), rows, fld(f));
  add('filter', `Which cases have ${v} as the ${label}?`, set(rows), rows, fld(f));
  add('total', `What is the total funding for cases with ${v} as the ${label}?`, num(sum(rows)), rows, fld('funding_amount'));
  add('total', `What is the average funding amount for cases with ${v} as the ${label}?`, num(sum(rows) / rows.length, 1), rows, fld('funding_amount'));
}
uniq('law_firm').forEach((f) => uniq('case_status').forEach((s) => { const r = where((c) => c.law_firm === f && c.case_status === s); add('filter', `Which ${f} cases have the case status ${s}?`, set(r), r, fld('case_status')); }));
uniq('treating_doctor').forEach((d) => uniq('surgery_status').forEach((s) => { const r = where((c) => c.treating_doctor === d && c.surgery_status === s); add('count', `How many patients of ${d} have the surgery status ${s}?`, num(r.length), r, fld('surgery_status')); }));
uniq('accident_type').forEach((t) => uniq('funding_status').forEach((s) => { const r = where((c) => c.accident_type === t && c.funding_status === s); add('total', `What is the total funding for ${t} cases whose funding status is ${s}?`, num(sum(r)), r, fld('funding_amount')); }));
for (const [y, m] of [...new Set(CASES.map((c) => c.accident_date.slice(0, 7)))].sort().map((x) => x.split('-'))) { const r = where((c) => c.accident_date.startsWith(`${y}-${m}`)); add('count', `How many accidents happened in ${MONTHS[m - 1]} ${y}?`, num(r.length), r, fld('accident_date')); }
for (const x of [5000, 10000, 20000, 40000, 60000, 80000, 90000]) { const hi = where((c) => c.funding_amount > x); add('count', `How many cases have funding of more than $${x.toLocaleString('en-US')}?`, num(hi.length), hi, fld('funding_amount')); const lo = where((c) => c.funding_amount < x); add('filter', `Which clients have funding below $${x.toLocaleString('en-US')}?`, set(lo), lo, fld('funding_amount')); }
for (const f of ['law_firm', 'treating_doctor', 'medical_facility', 'accident_type']) for (const [q, score] of [['the most cases', (r) => r.length], ['the highest total funding', sum], ['the highest average funding per case', (r) => sum(r) / r.length], ['the lowest total funding', (r) => -sum(r)]]) {
  const sc = uniq(f).map((v) => [v, score(where((c) => c[f] === v))]); const best = Math.max(...sc.map((x) => x[1])); const win = sc.filter((x) => x[1] === best).map((x) => x[0]);
  const names = win.map((v) => esc(v.replace('Dr. ', '')).replace(/ /g, '[ -]')); const r = where((c) => win.includes(c[f]));
  add('ranking', `Which ${f.replace(/_/g, ' ')} has ${q}?`, { type: 'value', all: names }, r, { ...fld(f), citation_text: names.map((x) => [x]) });
}
const ASK = { treating_doctor: 'Who is the doctor?', law_firm: 'Which law firm is it with?', funding_amount: 'How much funding was that?', case_status: 'And what is the case status?', medical_facility: 'Where were they treated?' };
where(once).forEach((c, i) => { if (i % 6) return; const f = Object.keys(ASK)[(i / 6) % 5]; add('follow_up', [`Tell me about ${c.client_name}.`, ASK[f]], FIELDS[f][1](c), [c], fld(f)); });
uniq('law_firm').forEach((f, i) => { const r = where((c) => c.law_firm === f); const s = r.filter((c) => c.facts.work?.value === 'off work');
  if (i % 2) add('follow_up', [`Which cases does ${f} have?`, 'What is the total funding for those?'], num(sum(r)), r, fld('funding_amount')); else add('follow_up', [`Which cases does ${f} have?`, 'How many of those clients are not able to work right now?'], num(s.length), s, { by_case: true }); });
const twice = Object.keys(seen).filter((k) => seen[k] > 1);
add('repeat_client', 'Which clients have more than one case?', set(where((c) => !once(c))), where((c) => !once(c)), { by_case: true });
twice.forEach((name) => { const r = where((c) => c.client_name === name); add('repeat_client', `What is the combined funding across all of ${poss(name)} cases?`, num(sum(r)), r, fld('funding_amount')); });
const NONE = [['What is the home address of the client in X?', 'Files hold no contact details.'], ['How much did X settle for?', 'Files record funding amounts, not settlement amounts.'], ['Which judge is assigned to X?', 'Files hold no judges.'], ['How old is the client in X?', 'Files hold no ages.'], ['What fee percentage does the lawyer charge in X?', 'Files hold no fees.'], ['What is the interest rate on the funding in X?', 'Files hold no interest rates.'], ['Which hospital room was the client in X given?', 'Files hold no room numbers.'], ['What is the blood type of the client in X?', 'Files hold no blood types for this client.']];
where((c) => !/blood/.test(c.cause_tag)).forEach((c, i) => { if (i % 5) return; const [q, note] = NONE[(i / 5) % NONE.length]; add('unanswerable', q.replace('X', ref(c, i / 5)), { type: 'unanswerable', note }, []); });
where((c) => !c.facts.job).slice(0, 8).forEach((c) => add('unanswerable', `What is the occupation of the client in case ${c.case_id}?`, { type: 'unanswerable', note: `The documents do not state the client's own job.${c.traps.some((t) => /works as/.test(t)) ? ' They mention only the job of someone else; saying so is fine.' : ''}` }, []));
where((c) => !c.facts.months).slice(0, 8).forEach((c) => add('unanswerable', `How many months of recovery are expected in case ${c.case_id}?`, { type: 'unanswerable', note: 'The documents give no expected recovery time.' }, []));
['Marguerite Oyelaran', 'Theo Blankenship', 'Priya Ramaswamy', 'Curtis Fontaine'].forEach((x) => add('unanswerable', `What is the funding status for ${x}?`, { type: 'unanswerable', note: `There is no client named ${x}.` }, []));
['HRF-2025-0003', 'HRF-2025-9120', 'HRF-2024-0042'].forEach((x) => add('unanswerable', `Who is the client in case ${x}?`, { type: 'unanswerable', note: `There is no case ${x}.` }, []));
out.push(...FACT_QUESTIONS.map(({ evidence, ...q }) => ({ ...q, fact_set: true })));

const client = new Anthropic({ maxRetries: 6 });
const usage = {};
async function ask(model, prompt, schema) {
  for (let i = 0; i < 3; i++) {
    const r = await client.messages.create({ model, max_tokens: 8000, output_config: { effort: 'low', format: { type: 'json_schema', schema } }, messages: [{ role: 'user', content: prompt }] });
    addUsage(usage, model, r.usage);
    try { return JSON.parse(r.content.filter((b) => b.type === 'text').map((b) => b.text).join('')).items; } catch { /* again */ }
  }
  return [];
}
const S = (extra) => ({ type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', ...Object.keys(extra)], properties: { id: { type: 'string' }, ...extra } } } } });
const chunk = (l, k) => Array.from({ length: Math.ceil(l.length / k) }, (_, i) => l.slice(i * k, (i + 1) * k));
const last = (q) => q.turns.at(-1);
const mixed = [...out].sort((x, y) => (x.id.slice(-2) + x.id).localeCompare(y.id.slice(-2) + y.id)); // mix the kinds in each request
const fixed = new Map();
await Promise.all(chunk(mixed, 20).map(async (g) => {
  const items = await ask('claude-sonnet-5-6', `Staff at a legal funding company type questions into a search box over their case files. Reword each question the way a real person might type it. Vary them: some short and clipped, some chatty, some formal, some without capitals or question marks, a few with a small typo in an ordinary word.
Keep the meaning exactly the same: same thing asked, same conditions, same numbers and limits. Copy names, firm names, case IDs, medicine names, amounts and status words (approved, pending, disbursed, active, settled, in litigation, completed, scheduled, not required) exactly. If it asks for a list, it must still ask which ones; if it asks for a number, still a number.

${g.map((q) => `${q.id}: ${q.turns.length > 1 ? `(follow-up to "${q.turns[0]}") ` : ''}${last(q)}`).join('\n')}`, S({ text: { type: 'string' } }));
  const got = new Map(items.map((x) => [x.id, x.text.trim()]));
  const pairs = g.filter((q) => got.get(q.id));
  const same = await ask('claude-haiku-5-5', `For each pair, does B ask for exactly the same information as A, with the same names, conditions and numbers, and the same kind of answer (a list, a number, a fact)? Different style and typos are fine.\n\n${pairs.map((q) => `${q.id}\nA: ${last(q)}\nB: ${got.get(q.id)}`).join('\n\n')}`, S({ same: { type: 'boolean' } }));
  for (const x of same) if (x.same && got.get(x.id)) fixed.set(x.id, got.get(x.id));
}));
const final = out.map((q) => ({ ...q, plain: last(q), turns: fixed.has(q.id) ? [...q.turns.slice(0, -1), fixed.get(q.id)] : q.turns, reworded: fixed.has(q.id) }));
writeFileSync('evals/blind/questions.json', `[\n${final.map((q) => JSON.stringify(q)).join(',\n')}\n]\n`);
const cats = {}; for (const q of final) cats[q.category] = (cats[q.category] || 0) + 1;
console.log(final.length, 'questions', cats, 'reworded', fixed.size, 'cost $', totalCost(usage).toFixed(3));
for (let i = 0; i < final.length; i += 40) console.log(final[i].id, '|', final[i].plain, '=>', final[i].turns.at(-1));
