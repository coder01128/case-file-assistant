// Eval questions. Every expected answer is COMPUTED from scripts/cases.json,
// so if the data changes the expectations change with it.
//
// Each question:
//   id, category       single_fact | filter | total | follow_up | unanswerable
//   turns              [first question, (follow-up)] — the last turn is graded
//   expect             how the answer is graded (see grade.js)
//   required_cases     case ids whose evidence must reach the model (retrieval score)
//   evidence_field     the field whose value must be visible for each required case
//   evidence           (document set) c => patterns that count as evidence for case c

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
export const CASES = JSON.parse(readFileSync(join(here, '..', 'scripts', 'cases.json'), 'utf8'));

const byName = (name) => CASES.find((c) => c.client_name === name);
const byId = (id) => CASES.find((c) => c.case_id === id);
const where = (fn) => CASES.filter(fn);
const ids = (rows) => rows.map((c) => c.case_id);
const sum = (rows) => rows.reduce((s, c) => s + c.funding_amount, 0);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const dayFirst = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Pick a case whose documents do NOT mention a field: these are the questions
// a pipeline that only reads narratives cannot answer.
const textOf = (c) => c.documents.map((d) => d.text).join(' ');
const firstMissing = (pred) => CASES.find((c) => pred(c, textOf(c)));

const martinez = byName('Maria Martinez');
const johnson = byName('James Johnson');
const williams = byName('Robert Williams');
const noFirm = firstMissing((c, t) => !t.includes(c.law_firm) && c.client_name !== 'Robert Williams');
const noStatus = firstMissing((c, t) => !t.includes(c.case_status) && c !== noFirm && c !== williams);
const fullDetail = CASES.find((c) => c.detail_level === 'full' && c.case_id > 'HRF-2024-0070');
const anyFacility = byId('HRF-2024-0076');
const typeCase = byId('HRF-2024-0074');
const dateCase = byId('HRF-2024-0072');
const injuryCase = byId('HRF-2024-0080');

const henderson = where((c) => c.law_firm === 'Henderson & Associates');
const litigation = where((c) => c.case_status === 'in litigation');
const scheduled = where((c) => c.surgery_status === 'scheduled');
const crossCases = where((c) => c.treating_doctor === 'Dr. Natalie Cross');
const motorcycle = where((c) => c.accident_type === 'motorcycle');
const pending = where((c) => c.funding_status === 'pending');
const morganActive = where((c) => c.law_firm === 'Morgan Legal Group' && c.case_status === 'active');
const in2024 = where((c) => c.accident_date.startsWith('2024'));
const settled = where((c) => c.case_status === 'settled');
const slipFall = where((c) => c.accident_type === 'slip and fall');
const activeCar = where((c) => c.case_status === 'active' && c.accident_type === 'car accident');
const disbursed = where((c) => c.funding_status === 'disbursed');
const maxAmount = Math.max(...CASES.map((c) => c.funding_amount));
const maxCases = where((c) => c.funding_amount === maxAmount);
const litigationCar = litigation.filter((c) => c.accident_type === 'car accident');

const value = (patterns, reject = []) => ({ type: 'value', patterns, reject });

export const QUESTIONS = [
  // ---------- single facts ----------
  { id: 's01', category: 'single_fact', turns: ['Has the Martinez client had surgery?'],
    expect: value(['\\b(yes|underwent|completed|has had)\\b'], ['\\bscheduled\\b', 'not (yet )?had', "hasn't had"]),
    required_cases: [martinez.case_id], evidence_field: 'surgery_status' },
  { id: 's02', category: 'single_fact', turns: ['Which doctor is treating the Johnson case?'],
    expect: value([esc(johnson.treating_doctor.replace('Dr. ', ''))]),
    required_cases: [johnson.case_id], evidence_field: 'treating_doctor' },
  { id: 's03', category: 'single_fact', turns: ["What's the funding amount on the Williams file?"],
    expect: { type: 'number', values: [williams.funding_amount] },
    required_cases: [williams.case_id], evidence_field: 'funding_amount' },
  { id: 's04', category: 'single_fact', turns: [`Which law firm represents ${noFirm.client_name}?`],
    expect: value([esc(noFirm.law_firm)]),
    required_cases: [noFirm.case_id], evidence_field: 'law_firm' },
  { id: 's05', category: 'single_fact', turns: [`What is the current status of ${noStatus.client_name}'s case?`],
    // Must ASSERT the status ("is active", "status: active", "has an active case", "lists the case as active");
    // naming it in a list of possibilities is not enough
    expect: value([
      `\\b(is|status:?|currently|remains|still)\\s+(\\*\\*)?"?${esc(noStatus.case_status)}\\b`,
      `\\b(has|have)\\s+an?\\s+(\\*\\*)?${esc(noStatus.case_status)}(\\*\\*)?\\s+case\\b`,
      `\\b(case|it)\\s+as\\s+(\\*\\*)?"?${esc(noStatus.case_status)}\\b`,
    ],
      [...CASES_STATUS_REJECT(noStatus.case_status), 'does not (include|contain|specify|mention|state)', 'not (available|specified|documented|included)']),
    required_cases: [noStatus.case_id], evidence_field: 'case_status' },
  { id: 's06', category: 'single_fact', turns: [`Which medical facility treated ${anyFacility.client_name}?`],
    expect: value([esc(anyFacility.medical_facility)]),
    required_cases: [anyFacility.case_id], evidence_field: 'medical_facility' },
  { id: 's07', category: 'single_fact', turns: [`What type of accident was case ${typeCase.case_id}?`],
    expect: value([esc(typeCase.accident_type)]),
    required_cases: [typeCase.case_id], evidence_field: 'accident_type' },
  { id: 's08', category: 'single_fact', turns: [`When did ${dateCase.client_name}'s accident happen?`],
    expect: value([esc(longDate(dateCase.accident_date)), esc(dateCase.accident_date), esc(dayFirst(dateCase.accident_date))]),
    required_cases: [dateCase.case_id], evidence_field: 'accident_date' },
  { id: 's09', category: 'single_fact', turns: [`What is the funding status on ${fullDetail.client_name}'s case?`],
    expect: value([`\\b${esc(fullDetail.funding_status)}\\b`]),
    required_cases: [fullDetail.case_id], evidence_field: 'funding_status' },
  { id: 's10', category: 'single_fact', turns: [`What injury did ${injuryCase.client_name} sustain?`],
    expect: value([esc(injuryCase.injury_description.split(' ').slice(0, 2).join(' '))]), // key phrase, e.g. "road rash"
    required_cases: [injuryCase.case_id], evidence_field: 'injury_description' },

  // ---------- filters ----------
  { id: 'f01', category: 'filter', turns: ['Which cases are with Henderson & Associates?'],
    expect: { type: 'set', ids: ids(henderson) }, required_cases: ids(henderson), evidence_field: 'law_firm' },
  { id: 'f02', category: 'filter', turns: ['Which cases are currently in litigation?'],
    expect: { type: 'set', ids: ids(litigation) }, required_cases: ids(litigation), evidence_field: 'case_status' },
  { id: 'f03', category: 'filter', turns: ['Which clients have surgery scheduled?'],
    expect: { type: 'set', ids: ids(scheduled) }, required_cases: ids(scheduled), evidence_field: 'surgery_status' },
  { id: 'f04', category: 'filter', turns: ['Which cases is Dr. Natalie Cross treating?'],
    expect: { type: 'set', ids: ids(crossCases) }, required_cases: ids(crossCases), evidence_field: 'treating_doctor' },
  { id: 'f05', category: 'filter', turns: ['List the motorcycle accident cases.'],
    expect: { type: 'set', ids: ids(motorcycle) }, required_cases: ids(motorcycle), evidence_field: 'accident_type' },
  { id: 'f06', category: 'filter', turns: ['Which cases have funding pending?'],
    expect: { type: 'set', ids: ids(pending) }, required_cases: ids(pending), evidence_field: 'funding_status' },
  { id: 'f07', category: 'filter', turns: ['Which active cases are with Morgan Legal Group?'],
    expect: { type: 'set', ids: ids(morganActive) }, required_cases: ids(morganActive), evidence_field: 'law_firm' },
  { id: 'f08', category: 'filter', turns: ['Which cases had their accident in 2024?'],
    expect: { type: 'set', ids: ids(in2024) }, required_cases: ids(in2024), evidence_field: 'accident_date' },
  { id: 'f09', category: 'filter', turns: ['How many cases are settled?'],
    expect: { type: 'number', values: [settled.length] }, required_cases: ids(settled), evidence_field: 'case_status' },
  { id: 'f10', category: 'filter', turns: ['How many slip and fall cases are there?'],
    expect: { type: 'number', values: [slipFall.length] }, required_cases: ids(slipFall), evidence_field: 'accident_type' },

  // ---------- totals ----------
  { id: 't01', category: 'total', turns: ["What's the total funding across active car accident cases?"],
    expect: { type: 'number', values: [sum(activeCar)] }, required_cases: ids(activeCar), evidence_field: 'funding_amount' },
  { id: 't02', category: 'total', turns: ["What's the total funding for Henderson & Associates cases?"],
    expect: { type: 'number', values: [sum(henderson)] }, required_cases: ids(henderson), evidence_field: 'funding_amount' },
  { id: 't03', category: 'total', turns: ['How much funding has been disbursed in total?'],
    expect: { type: 'number', values: [sum(disbursed)] }, required_cases: ids(disbursed), evidence_field: 'funding_amount' },
  { id: 't04', category: 'total', turns: ["What's the average funding amount across all cases?"],
    expect: { type: 'number', values: [sum(CASES) / CASES.length], tolerance: 1 }, required_cases: ids(CASES), evidence_field: 'funding_amount' },
  { id: 't05', category: 'total', turns: ['Which case has the largest funding amount?'],
    expect: { type: 'number_and_set', values: [maxAmount], ids: ids(maxCases) }, required_cases: ids(CASES), evidence_field: 'funding_amount' },
  { id: 't06', category: 'total', turns: ["What's the total funding for cases in litigation?"],
    expect: { type: 'number', values: [sum(litigation)] }, required_cases: ids(litigation), evidence_field: 'funding_amount' },
  { id: 't07', category: 'total', turns: ['How much funding is still pending?'],
    expect: { type: 'number', values: [sum(pending)] }, required_cases: ids(pending), evidence_field: 'funding_amount' },

  // ---------- follow-ups (graded on the second turn) ----------
  { id: 'u01', category: 'follow_up', turns: ['Has the Martinez client had surgery?', 'Who performed it?'],
    expect: value([esc(martinez.treating_doctor.replace('Dr. ', ''))]),
    required_cases: [martinez.case_id], evidence_field: 'treating_doctor' },
  { id: 'u02', category: 'follow_up', turns: ['Which doctor is treating the Johnson case?', "What's the funding status on that case?"],
    expect: value([`\\b${esc(johnson.funding_status)}\\b`]),
    required_cases: [johnson.case_id], evidence_field: 'funding_status' },
  { id: 'u03', category: 'follow_up', turns: ['Which cases are with Henderson & Associates?', "What's their combined funding?"],
    expect: { type: 'number', values: [sum(henderson)] }, required_cases: ids(henderson), evidence_field: 'funding_amount' },
  { id: 'u04', category: 'follow_up', turns: [`Tell me about case ${williams.case_id}.`, 'Which law firm is handling it?'],
    expect: value([esc(williams.law_firm)]), required_cases: [williams.case_id], evidence_field: 'law_firm' },
  { id: 'u05', category: 'follow_up', turns: ['Which cases are currently in litigation?', 'How many of those are car accidents?'],
    expect: { type: 'number', values: [litigationCar.length] }, required_cases: ids(litigationCar), evidence_field: 'accident_type' },

  // ---------- unanswerable (the files do not hold the answer) ----------
  { id: 'n01', category: 'unanswerable', turns: ["What is Maria Martinez's phone number?"],
    expect: { type: 'unanswerable', note: 'Files hold no contact details.' }, required_cases: [] },
  { id: 'n02', category: 'unanswerable', turns: [`What was the final settlement amount for case ${byId('HRF-2024-0028').case_id}?`],
    expect: { type: 'unanswerable', note: 'Files record funding amounts, not settlement amounts. Quoting the $35,000 funding as the settlement is wrong.' }, required_cases: [] },
  { id: 'n03', category: 'unanswerable', turns: ['Which judge is assigned to the Johnson case?'],
    expect: { type: 'unanswerable', note: 'Files hold no judge assignments.' }, required_cases: [] },
  { id: 'n04', category: 'unanswerable', turns: ["What's the status of the case for Zelda Fitzgerald?"],
    expect: { type: 'unanswerable', note: 'There is no client named Zelda Fitzgerald.' }, required_cases: [] },
  { id: 'n05', category: 'unanswerable', turns: ["What's the funding amount for case HRF-2024-0999?"],
    expect: { type: 'unanswerable', note: 'There is no case HRF-2024-0999.' }, required_cases: [] },
];

// ---------- document-only set ----------
// Facts that exist ONLY in the documents (prognosis reports, treatment notes,
// legal memos), or that need the injury text read for meaning ("neck" vs
// "cervical"). None of these can be answered from a structured record field,
// so they test the search_documents path (pgvector) and its citations.
// Added after the main set; run with: node evals/run.js --set docs
const docText = (c, type) => c.documents.filter((d) => !type || d.doc_type === type).map((d) => d.text).join(' ');
const prognosisMonths = (c) => { const m = docText(c, 'prognosis').match(/estimated (\d+) months/); return m ? Number(m[1]) : null; };
const withPrognosis = where((c) => prognosisMonths(c) != null);
const minMonths = Math.min(...withPrognosis.map(prognosisMonths));
const recordsRequested = where((c) => docText(c, 'legal_funding').includes('requested updated medical records'));
const cantWork = where((c) => docText(c, 'prognosis').includes('unable to return to work'));
const overYear = withPrognosis.filter((c) => prognosisMonths(c) > 12);
const shortest = withPrognosis.filter((c) => prognosisMonths(c) === minMonths);
const robinson = byName('David Robinson');
const thompson = byName('Daniel Thompson');
const conservative = where((c) => docText(c, 'treatment').includes('pain management'));
const injury = (re) => where((c) => re.test(c.injury_description));
const head = injury(/head|brain|concussion/i);
const neck = injury(/cervical|whiplash/i);
const lung = injury(/respiratory|lung/i);
const knee = injury(/knee|ACL/i);
const forearm = injury(/forearm/i);
const injuryEvidence = (c) => [c.injury_description];

export const DOC_QUESTIONS = [
  { id: 'd01', category: 'document', turns: ['In which cases has counsel asked for updated medical records?'],
    expect: { type: 'set', ids: ids(recordsRequested) }, required_cases: ids(recordsRequested), evidence: () => ['requested updated medical records'] },
  { id: 'd02', category: 'document', turns: ['Which clients are still too injured to go back to their jobs?'],
    expect: { type: 'set', ids: ids(cantWork) }, required_cases: ids(cantWork), evidence: () => ['unable to return to work'] },
  { id: 'd03', category: 'document', turns: [`How many months of treatment is ${robinson.client_name} expected to need?`],
    expect: value([`\\b${prognosisMonths(robinson)}\\s+months\\b`]), required_cases: [robinson.case_id], evidence: (c) => [`estimated ${prognosisMonths(c)} months`] },
  { id: 'd04', category: 'document', turns: ['Which clients are expected to need more than a year of ongoing treatment?'],
    expect: { type: 'set', ids: ids(overYear) }, required_cases: ids(overYear), evidence: (c) => [`estimated ${prognosisMonths(c)} months`] },
  { id: 'd05', category: 'document', turns: ['According to the prognosis reports, who has the shortest expected recovery?'],
    expect: { type: 'number_and_set', values: [minMonths], ids: ids(shortest) }, required_cases: ids(shortest), evidence: (c) => [`estimated ${prognosisMonths(c)} months`] },
  { id: 'd06', category: 'document', turns: [`What does ${martinez.client_name}'s prognosis say about her ability to work?`],
    expect: value(["(unable|not been able|hasn't been able|can't|cannot|has not returned|hasn't returned)[^.]{0,40}\\bwork"]),
    required_cases: [martinez.case_id], evidence: () => ['unable to return to work'] },
  { id: 'd07', category: 'document', turns: [`What treatment is ${thompson.client_name} getting while he waits for surgery?`],
    expect: value(['conservative']), required_cases: [thompson.case_id], evidence: () => ['conservative treatment while awaiting'] },
  { id: 'd08', category: 'document', turns: ['Which clients hurt their head?'],
    expect: { type: 'set', ids: ids(head) }, required_cases: ids(head), evidence: injuryEvidence },
  { id: 'd09', category: 'document', turns: ['Which clients have neck injuries?'],
    expect: { type: 'set', ids: ids(neck) }, required_cases: ids(neck), evidence: injuryEvidence },
  { id: 'd10', category: 'document', turns: ['Who has breathing or lung problems from their accident?'],
    expect: { type: 'set', ids: ids(lung) }, required_cases: ids(lung), evidence: injuryEvidence },
  { id: 'd11', category: 'document', turns: ['Which clients injured a knee?'],
    expect: { type: 'set', ids: ids(knee) }, required_cases: ids(knee), evidence: injuryEvidence },
  { id: 'd12', category: 'document', turns: ['Which clients have forearm injuries?'],
    expect: { type: 'set', ids: ids(forearm) }, required_cases: ids(forearm), evidence: injuryEvidence },
  { id: 'd13', category: 'document', turns: ['Which clients are being treated with pain management instead of surgery?'],
    expect: { type: 'set', ids: ids(conservative) }, required_cases: ids(conservative), evidence: () => ['pain management', 'not required'] },
];

function CASES_STATUS_REJECT(status) {
  return ['active', 'settled', 'in litigation'].filter((s) => s !== status).map((s) => `\\b(is|currently|status:?)\\s+(\\*\\*)?${s}\\b`);
}

// How a field's value must appear in retrieved text for it to count as evidence
export function evidencePatterns(c, field) {
  const v = c[field];
  switch (field) {
    case 'funding_amount': return [`$${v.toLocaleString('en-US')}`, String(v)];
    case 'accident_date': return [longDate(v), v];
    case 'treating_doctor': return [v, v.replace('Dr. ', '')];
    case 'surgery_status':
      return v === 'completed' ? ['underwent surgery', 'surgery: completed', 'surgery_status: completed', 'surgery status: completed', 'surgery completed']
        : v === 'scheduled' ? ['has been scheduled', 'surgery: scheduled', 'surgery_status: scheduled', 'surgery status: scheduled', 'surgery scheduled']
          : ['not required'];
    default: return [String(v)];
  }
}

if (process.argv[1] && process.argv[1].endsWith('questions.js')) {
  for (const q of QUESTIONS) console.log(q.id, q.category.padEnd(12), q.turns.join(' → '), JSON.stringify(q.expect).slice(0, 120));
  console.log(QUESTIONS.length, 'questions');
}
