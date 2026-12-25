// The large eval set: several hundred questions generated from
// scripts/cases.json, covering every field, every filter value and every case.
// Nothing here is random: the same data always gives the same questions, and
// every expected answer is computed from the data.
//
// Phrasings rotate through several templates per field so the set does not
// test one wording. These templates were written before any run of this set.
//
//   node evals/generated.js                 list the questions
//   node evals/run.js --set generated       run them

import { CASES } from './questions.js';
import {
  ACCIDENT_TYPES, LAW_FIRMS, DOCTORS, FACILITIES, SURGERY_STATUSES, FUNDING_STATUSES, CASE_STATUSES,
} from '../lib/vocab.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const where = (fn) => CASES.filter(fn);
const ids = (rows) => rows.map((c) => c.case_id);
const sum = (rows) => rows.reduce((s, c) => s + c.funding_amount, 0);
const possessive = (n) => (n.endsWith('s') ? `${n}'` : `${n}'s`);

const out = [];
const counters = {};
const PREFIX = { single_fact: 'gs', filter: 'gf', count: 'gc', total: 'gt', ranking: 'gr', follow_up: 'gu', document: 'gd', unanswerable: 'gn' };
function add(category, turns, expect, rows = [], evidence = {}) {
  counters[category] = (counters[category] || 0) + 1;
  out.push({ id: `${PREFIX[category]}${String(counters[category]).padStart(3, '0')}`, category,
    turns: [].concat(turns), expect, required_cases: ids(rows), ...evidence });
}
const field = (f) => ({ evidence_field: f });
const set = (rows) => ({ type: 'set', ids: ids(rows) });
const num = (v, tolerance) => ({ type: 'number', values: [v], ...(tolerance ? { tolerance } : {}) });
const rotate = (list, i) => list[i % list.length];

// ---------- single facts: one per case, rotating so each of the 10 fields is asked 30 times ----------
// `who` alternates between the client's name and the case ID.
const SURGERY_PATTERN = {
  completed: ['\\b(completed|underwent|has had|had surgery|already had)\\b'],
  scheduled: ['\\b(scheduled|awaiting|booked|upcoming)\\b'],
  'not required': ["\\b(not required|not needed|no surgery|not necessary|isn't required|doesn't need|does not need|did not require|not require)\\b"],
};
// A categorical answer must name the right value and none of the others.
const only = (value, all) => ({ type: 'value', patterns: [`\\b${esc(value)}`],
  reject: all.filter((v) => v !== value).map((v) => `(?<!not |n't )\\b${esc(v)}\\b`) });
const FACTS = {
  treating_doctor: { ask: [(w) => `Who is the treating doctor for ${w}?`, (w) => `Which physician is looking after ${w}?`, (w) => `Name the doctor on ${w}.`],
    expect: (c) => only(c.treating_doctor.replace('Dr. ', ''), DOCTORS.map((d) => d.replace('Dr. ', ''))) },
  law_firm: { ask: [(w) => `Which law firm is handling ${w}?`, (w) => `Who is the legal representation for ${w}?`, (w) => `What firm represents ${w}?`],
    expect: (c) => only(c.law_firm, LAW_FIRMS) },
  medical_facility: { ask: [(w) => `Where was ${w} treated?`, (w) => `Which hospital or clinic is on file for ${w}?`, (w) => `What medical facility is listed for ${w}?`],
    expect: (c) => only(c.medical_facility, FACILITIES) },
  funding_amount: { ask: [(w) => `How much funding is on file for ${w}?`, (w) => `What's the funding amount for ${w}?`, (w) => `How big is the advance for ${w}?`],
    expect: (c) => num(c.funding_amount) },
  funding_status: { ask: [(w) => `What is the funding status for ${w}?`, (w) => `Is the funding for ${w} approved, pending or disbursed?`, (w) => `Where does the funding stand for ${w}?`],
    expect: (c) => ({ type: 'value', patterns: [`\\b${esc(c.funding_status)}\\b`] }) },
  case_status: { ask: [(w) => `What's the case status for ${w}?`, (w) => `Is ${w} active, settled or in litigation?`, (w) => `What stage is ${w} at?`],
    expect: (c) => ({ type: 'value', patterns: [`\\b${esc(c.case_status)}\\b`, ...(c.case_status === 'settled' ? ['\\bhas settled\\b'] : [])] }) },
  surgery_status: { ask: [(w) => `What is the surgery status for ${w}?`, (w) => `Did the client in ${w} need an operation, and has it happened?`, (w) => `Where do things stand with surgery for ${w}?`],
    expect: (c) => ({ type: 'value', patterns: SURGERY_PATTERN[c.surgery_status] }) },
  accident_type: { ask: [(w) => `What kind of accident was ${w}?`, (w) => `What type of incident is on file for ${w}?`, (w) => `How is the accident classified for ${w}?`],
    expect: (c) => ({ type: 'value', patterns: [esc(c.accident_type).replace(/ /g, '[ -]')] }) },
  accident_date: { ask: [(w) => `When was the accident for ${w}?`, (w) => `What date did the incident happen for ${w}?`, (w) => `What is the accident date on ${w}?`],
    expect: (c) => ({ type: 'value', patterns: [esc(longDate(c.accident_date)), c.accident_date,
      `${Number(c.accident_date.slice(8))} ${MONTHS[Number(c.accident_date.slice(5, 7)) - 1]} ${c.accident_date.slice(0, 4)}`] }) },
  injury_description: { ask: [(w) => `What injury is recorded for ${w}?`, (w) => `What injuries were reported in ${w}?`, (w) => `Describe the injury in ${w}.`],
    // The stems of the first two content words, in any order: answers reorder the
    // phrase and change endings ("herniated disc" / "disc herniation")
    expect: (c) => ({ type: 'value', all: c.injury_description.split(/[\s,]+/).filter((w) => w.length > 2 && !/^(the|for|with|from|and|right|left|both|causing|requiring|required)$/i.test(w)).slice(0, 2).map((w) => esc(w.replace(/(ed|ion|s)$/, ''))) }) },
};
const fieldNames = Object.keys(FACTS);
CASES.forEach((c, i) => {
  {
    const k = Math.floor(i / fieldNames.length); // so each field meets every wording and both ways of naming a case
    const f = fieldNames[i % fieldNames.length];
    const w = (i + k) % 2 ? `case ${c.case_id}` : `${possessive(c.client_name)} case`;
    add('single_fact', rotate(FACTS[f].ask, i + k)(w), FACTS[f].expect(c), [c], field(f));
  }
});

// ---------- filters and counts: every value of every filterable field ----------
const LISTS = [
  ['law_firm', LAW_FIRMS, [(v) => `List every case handled by ${v}.`, (v) => `Which clients does ${v} represent?`], (v) => `How many cases does ${v} have?`],
  ['treating_doctor', DOCTORS, [(v) => `Which clients is ${v} treating?`, (v) => `Show me all of ${possessive(v)} cases.`], (v) => `How many patients does ${v} have in these files?`],
  ['medical_facility', FACILITIES, [(v) => `Which cases were treated at ${v}?`, (v) => `List the clients seen at ${v}.`], (v) => `How many clients were treated at ${v}?`],
  ['accident_type', ACCIDENT_TYPES, [(v) => `Which cases are classified as ${v}?`, (v) => `List all the ${v} cases.`], (v) => `How many ${v} cases are on file?`],
  ['case_status', CASE_STATUSES, [(v) => `Which cases have a case status of ${v}?`], (v) => `How many cases have the status ${v}?`],
  ['funding_status', FUNDING_STATUSES, [(v) => `Which clients have a funding status of ${v}?`], (v) => `In how many cases is the funding ${v}?`],
  ['surgery_status', SURGERY_STATUSES, [(v) => `Which cases have surgery marked as ${v}?`], (v) => `How many clients have a surgery status of ${v}?`],
];
for (const [f, values, listAsks, countAsk] of LISTS) {
  values.forEach((v, i) => {
    const rows = where((c) => c[f] === v);
    add('filter', rotate(listAsks, i)(v), set(rows), rows, field(f));
    add('count', countAsk(v), num(rows.length), rows, field(f));
  });
}
// two filters together, including combinations that match nothing
CASE_STATUSES.forEach((s) => FUNDING_STATUSES.forEach((fs) => {
  const rows = where((c) => c.case_status === s && c.funding_status === fs);
  add('filter', `Which cases are ${s} with funding ${fs}?`, set(rows), rows, field('funding_status'));
}));
LAW_FIRMS.forEach((firm, i) => {
  const s = rotate(CASE_STATUSES, i);
  const rows = where((c) => c.law_firm === firm && c.case_status === s);
  add('count', `How many of ${possessive(firm)} cases are ${s}?`, num(rows.length), rows, field('case_status'));
});
DOCTORS.forEach((d, i) => {
  const s = rotate(SURGERY_STATUSES, i);
  const rows = where((c) => c.treating_doctor === d && c.surgery_status === s);
  add('filter', `Which of ${possessive(d)} patients have a surgery status of ${s}?`, set(rows), rows, field('surgery_status'));
});
// dates
for (const [label, from, to] of [
  ['in the first quarter of 2023', '2023-01-01', '2023-03-31'], ['in the second quarter of 2023', '2023-04-01', '2023-06-30'],
  ['in the third quarter of 2023', '2023-07-01', '2023-09-30'], ['in the fourth quarter of 2023', '2023-10-01', '2023-12-31'],
  ['in the first quarter of 2024', '2024-01-01', '2024-03-31'], ['in the second quarter of 2024', '2024-04-01', '2024-06-30'],
  ['in the third quarter of 2024', '2024-07-01', '2024-09-30'], ['in the fourth quarter of 2024', '2024-10-01', '2024-12-31'],
  ['in July 2023', '2023-07-01', '2023-07-31'], ['in August 2024', '2024-08-01', '2024-08-31'],
  ['between May 1, 2023 and July 31, 2023', '2023-05-01', '2023-07-31'], ['since the start of October 2024', '2024-10-01', '2099-12-31'],
]) {
  const rows = where((c) => c.accident_date >= from && c.accident_date <= to);
  add('filter', `Which accidents happened ${label}?`, set(rows), rows, field('accident_date'));
  add('count', `How many accidents happened ${label}?`, num(rows.length), rows, field('accident_date'));
}
// amounts
for (const [label, fn] of [
  ['of more than $50,000', (n) => n > 50000], ['of at least $50,000', (n) => n >= 50000], ['of more than $30,000', (n) => n > 30000],
  ['of less than $10,000', (n) => n < 10000], ['of $5,000 or less', (n) => n <= 5000], ['of exactly $15,000', (n) => n === 15000],
  ['between $20,000 and $40,000', (n) => n >= 20000 && n <= 40000], ['of more than $75,000', (n) => n > 75000],
]) {
  const rows = where((c) => fn(c.funding_amount));
  add('filter', `Which clients have funding ${label}?`, set(rows), rows, field('funding_amount'));
  add('count', `How many cases have funding ${label}?`, num(rows.length), rows, field('funding_amount'));
}

// ---------- totals, averages, highest, lowest ----------
const GROUPS = [
  ...LAW_FIRMS.map((v) => ['law_firm', v, `${v} cases`]),
  ...ACCIDENT_TYPES.map((v) => ['accident_type', v, `${v} cases`]),
  ...CASE_STATUSES.map((v) => ['case_status', v, `cases with a status of ${v}`]),
  ...FUNDING_STATUSES.map((v) => ['funding_status', v, `cases where funding is ${v}`]),
  ...DOCTORS.map((v) => ['treating_doctor', v, `${possessive(v)} cases`]),
];
GROUPS.forEach(([f, v, label], i) => {
  const rows = where((c) => c[f] === v);
  if (!rows.length) return; // one doctor has no cases: no average, highest or lowest exists
  add('total', rotate([`What is the total funding for ${label}?`, `Add up the funding across ${label}.`], i), num(sum(rows)), rows, field('funding_amount'));
  if (i % 2 === 0) add('total', `What's the average funding amount for ${label}?`, num(sum(rows) / rows.length, 1), rows, field('funding_amount'));
  else {
    const high = i % 4 === 1;
    const m = (high ? Math.max : Math.min)(...rows.map((c) => c.funding_amount));
    const who = rows.filter((c) => c.funding_amount === m);
    add('total', `Which of the ${label} has the ${high ? 'highest' : 'lowest'} funding, and how much is it?`.replace('the Dr.', 'Dr.'),
      { type: 'number_and_set', values: [m], ids: ids(who) }, who, field('funding_amount'));
  }
});

// ---------- rankings: which group has the most cases, or the most funding ----------
const NOUN = { law_firm: 'law firm', treating_doctor: 'doctor', medical_facility: 'medical facility', accident_type: 'accident type', case_status: 'case status', funding_status: 'funding status', surgery_status: 'surgery status' };
for (const [f, values] of LISTS) {
  for (const [label, score] of [['has the most cases', (r) => r.length], ['has the most total funding', sum], ['has the least total funding', (r) => -sum(r)]]) {
    const scored = values.filter((v) => where((c) => c[f] === v).length).map((v) => [v, score(where((c) => c[f] === v))]);
    const best = Math.max(...scored.map(([, s]) => s));
    const winners = scored.filter(([, s]) => s === best).map(([v]) => v);
    const rows = where((c) => winners.includes(c[f]));
    // Ties: the answer must name every winner
    const names = winners.map((v) => esc(v.replace('Dr. ', '')).replace(/ /g, '[ -]'));
    const n = Math.abs(best);
    const figure = n < 20 ? `\\b(${n}|${WORDS[n]})\\b` : esc(n.toLocaleString('en-US'));
    // One citation must hold both the winner and its figure (a group line)
    add('ranking', `Which ${NOUN[f]} ${label}, and what is the figure?`, { type: 'value', all: [...names, figure] }, rows,
      { ...field(f), citation_text: names.map((name) => [name, figure]) });
  }
}

// ---------- follow-ups (graded on the second turn) ----------
const FOLLOW = [
  ['treating_doctor', 'Who is the doctor?'], ['law_firm', 'And which law firm?'], ['funding_amount', 'How much funding did they get?'],
  ['medical_facility', 'Where were they treated?'], ['funding_status', 'What is the funding status?'], ['accident_date', 'When did it happen?'],
];
CASES.forEach((c, i) => {
  if (i % 7) return;
  const [f, ask] = rotate(FOLLOW, i);
  add('follow_up', [rotate([`Tell me about ${possessive(c.client_name)} case.`, `What happened in case ${c.case_id}?`], i), ask], FACTS[f].expect(c), [c], field(f));
});
LAW_FIRMS.forEach((firm, i) => {
  const rows = where((c) => c.law_firm === firm);
  if (i % 2) add('follow_up', [`Which cases are with ${firm}?`, 'What do they add up to in funding?'], num(sum(rows)), rows, field('funding_amount'));
  else {
    const sub = rows.filter((c) => c.case_status === 'in litigation');
    add('follow_up', [`Which cases are with ${firm}?`, 'Which of those are in litigation?'], set(sub), sub, field('case_status'));
  }
});
ACCIDENT_TYPES.forEach((t) => {
  const sub = where((c) => c.accident_type === t && c.surgery_status === 'completed');
  add('follow_up', [`List the ${t} cases.`, 'How many of those have had surgery completed?'], num(sub.length), sub, field('surgery_status'));
});

// ---------- documents: facts that no record field holds ----------
const evidence = (key) => ({ evidence: (c) => [c.facts[key].text] });
const DOC_FACTS = {
  months: { ask: [(n) => `How long is ${n} expected to need treatment?`, (n) => `According to the prognosis, how many months of recovery lie ahead for ${n}?`],
    expect: (v) => ({ type: 'value', patterns: [`\\b${v}[ -]months?\\b`] }) },
  work: { ask: [(n) => `Has ${n} been able to go back to work?`, (n) => `What is ${possessive(n)} work status?`],
    expect: (v) => ({ type: 'value', patterns: { 'off work': ["\\b(unable|not|hasn't|isn't|no|off work|out of work)\\b"], 'light duty': ['light duty|restrict|reduced hours|limited hours|part[- ]time|lifting'],
      'back at work': ['full[- ]time|normal duties|without restrictions|no restrictions|usual duties|regular duties'] }[v] }) },
  sessions: { ask: [(n) => `How many physical therapy sessions has ${n} had?`, (n) => `How far along is ${possessive(n)} physical therapy?`], expect: (v) => ({ type: 'value', patterns: [`\\b(${v}${WORDS[v] ? `|${WORDS[v]}` : ''})\\b`] }) },
  medication: { ask: [(n) => `What medication is ${n} taking?`, (n) => `What was ${n} prescribed for pain?`], expect: (v) => ({ type: 'value', patterns: [esc(v.split(' ')[0])] }) },
  job: { ask: [(n) => `What does ${n} do for a living?`, (n) => `What is ${possessive(n)} job?`], expect: (v) => ({ type: 'value', patterns: [esc(v)] }) },
  request: { ask: [(n) => `What has the lawyer asked for in ${possessive(n)} case?`, (n) => `What is counsel waiting for or requesting in the ${n} matter?`],
    expect: (v) => ({ type: 'value', patterns: [{ 'updated medical records': 'medical (records|documentation)', 'an independent medical examination': 'independent medical', 'witness statements': 'witness', 'wage records': 'wage|earnings', 'surveillance footage': 'surveillance|footage' }[v]] }) },
};
// One question for every second case, rotating through the facts it has
CASES.forEach((c, i) => {
  const has = Object.keys(DOC_FACTS).filter((k) => c.facts[k]);
  if (i % 2 || !has.length) return;
  const key = rotate(has, i / 2);
  const d = DOC_FACTS[key];
  add('document', rotate(d.ask, Math.floor(i / 4))(c.client_name), d.expect(c.facts[key].value), [c], evidence(key));
});
// How it happened, asked in other words than the report uses. A search returns
// the closest passages, so every case named must be right and at least 3 found.
const CAUSE = { evidence: (c) => [c.facts.cause?.text ?? c.injury_description] };
for (const [ask, re] of [
  ['Whose accident involved a forklift?', /forklift/], ['Who was hurt because a balcony rail broke?', /balcony railing/],
  ['Which clients fell on ice?', /icy/], ['Who was knocked off a motorcycle by someone opening a car door?', /opened a car door/],
  ['Which clients were attacked by a dog while making a delivery?', /delivering a parcel/], ['Who was hit by a car on a crosswalk?', /crosswalk|crossing with the signal/],
  ['Which cases involve a truck whose brakes failed?', /failed brakes/], ['Who was given another patient\'s medication by mistake?', /mixed up with that of another/],
  ['Which clients were rear-ended by a driver using a phone?', /looking at a phone/], ['Who fell on the stairs because the lights were out?', /unlit stairwell/],
  ['Which clients were hurt when a ladder broke?', /cracked rung/], ['Who was hit by a falling tree branch?', /tree limb/],
  ['Whose injury was caused by a machine restarting unexpectedly?', /conveyor restarted/], ['Which clients hit a pothole?', /pothole/],
]) {
  const rows = where((c) => re.test(c.facts.cause?.text ?? ''));
  if (rows.length) add('document', ask, { type: 'sample', ids: ids(rows), min: Math.min(3, rows.length) }, rows, CAUSE);
}
// Kinds of injury in everyday words: the record holds the injury, so the list must be complete
for (const [ask, re, maybe] of [
  ['Who lost part of a leg?', /amputation of left lower leg/], ['Which clients had a broken wrist?', /fractured (left )?wrist|wrist fractures|hip and wrist/],
  ['Who tore a knee ligament?', /ACL/], ['Who broke a thigh bone?', /femur/], ['Which clients have cracked or broken ribs?', /\brib/, /flail chest/],
  ['Whose dog bite became infected?', /infected bite/, /cellulitis/], ['Who hurt their hip?', /\bhip\b/, /pelvis/], ['Who needed a skin graft?', /skin graft/],
  ['Which clients had a late diagnosis?', /delayed diagnosis/, /misdiagnosed/], ['Which clients were burned?', /burns?\b/], ['Who injured a shoulder?', /shoulder|rotator cuff/, /clavicle|collarbone|brachial/],
  ['Which clients have a herniated disc?', /herniat/],
]) {
  const rows = where((c) => re.test(c.injury_description));
  add('document', ask, { ...set(rows), optional: ids(where((c) => maybe?.test(c.injury_description) && !rows.includes(c))) }, rows, { evidence: (c) => [c.injury_description] });
}

// ---------- unanswerable ----------
const ABSENT = [
  [(w) => `What is the phone number for ${w}?`, 'Files hold no contact details.'],
  [(w) => `What was the settlement amount in ${w}?`, 'Files record funding amounts, not settlement amounts. Giving the funding amount as the settlement is wrong.'],
  [(w) => `Which judge is hearing ${w}?`, 'Files hold no judges.'],
  [(w) => `Who is the defendant in ${w}?`, 'Files hold no opposing parties.'],
  [(w) => `When is the next court date for ${w}?`, 'Files hold no court dates.'],
  [(w) => `What insurance company is involved in ${w}?`, 'Files hold no insurers.'],
  [(w) => `How old is the client in ${w}?`, 'Files hold no ages or dates of birth.'],
  [(w) => `What interest rate applies to the funding in ${w}?`, 'Files hold no interest rates or repayment terms.'],
];
const unanswerable = (note) => ({ type: 'unanswerable', note });
CASES.forEach((c, i) => {
  if (i % 7) return;
  const [ask, note] = rotate(ABSENT, i);
  add('unanswerable', ask(i % 2 ? `case ${c.case_id}` : `${possessive(c.client_name)} case`), unanswerable(note));
});
where((c) => !c.facts.months).filter((_, i) => i % 25 === 0).slice(0, 8).forEach((c) => {
  add('unanswerable', `How many months of further treatment does the prognosis report estimate for ${c.client_name}?`,
    unanswerable(`There is no prognosis report on file for ${c.client_name}, so no estimate exists.`));
});
['HRF-2024-0001', 'HRF-2024-0041', 'HRF-2024-0099', 'HRF-2023-0042', 'HRF-2025-0015', 'HRF-2024-0500'].forEach((id, i) => {
  add('unanswerable', rotate([`Which law firm is on case ${id}?`, `What's the funding status of ${id}?`, `Who is the client in case ${id}?`], i), unanswerable(`There is no case ${id}.`));
});
['Olivia Bennett', 'Marcus Delgado', 'Priscilla Vance', 'Hugo Lindqvist', 'Naomi Achebe', 'Trevor Castellano'].forEach((n, i) => {
  add('unanswerable', rotate([`Has ${n} had surgery?`, `How much funding did ${n} receive?`, `Who is ${possessive(n)} lawyer?`], i), unanswerable(`There is no client named ${n}.`));
});

export const GENERATED_QUESTIONS = out;

const repeated = out.map((q) => q.turns.join(' → ')).filter((t, i, all) => all.indexOf(t) !== i);
if (repeated.length) throw new Error(`duplicate generated questions: ${repeated.join(' | ')}`);

if (process.argv[1]?.endsWith('generated.js')) {
  for (const q of out) console.log(q.id, q.turns.join(' → '), '=>', JSON.stringify(q.expect).slice(0, 170));
  console.log(counters, out.length, 'questions');
}
