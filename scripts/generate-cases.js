// Generates 300 synthetic case files → scripts/cases.json
// The first 30 are the original library, unchanged; more-cases.js adds the rest.
// Deterministic: a fixed seed means every run produces byte-identical output,
// so the committed cases.json, the database and the eval answers always agree.
//
//   node scripts/generate-cases.js            (seed 20240042)
//   node scripts/generate-cases.js --seed 7   (different but still reproducible)

import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  ACCIDENT_TYPES, LAW_FIRMS as ALL_LAW_FIRMS, DOCTORS as ALL_DOCTORS, FACILITIES as ALL_FACILITIES,
  SURGERY_STATUSES, FUNDING_STATUSES, CASE_STATUSES,
} from '../lib/vocab.js';
import { moreCases, originalFacts } from './more-cases.js';

const here = dirname(fileURLToPath(import.meta.url));
const seedArg = process.argv.indexOf('--seed');
const SEED = seedArg > -1 ? Number(process.argv[seedArg + 1]) : 20240042;

// mulberry32: tiny, fast, good-enough PRNG for test data
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
// The original 30 cases only ever used the first 10 doctors, 10 facilities and 8 firms
const DOCTORS = ALL_DOCTORS.slice(0, 10);
const FACILITIES = ALL_FACILITIES.slice(0, 10);
const LAW_FIRMS = ALL_LAW_FIRMS.slice(0, 8);

const firstNames = [
  'Sarah', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Patricia',
  'Carlos', 'Angela', 'Thomas', 'Karen', 'William', 'Barbara', 'Richard',
  'Susan', 'Joseph', 'Margaret', 'Daniel', 'Lisa', 'Anthony', 'Betty',
  'Mark', 'Dorothy', 'Steven', 'Sandra', 'Kevin', 'Ashley', 'Brian',
];
// Martinez, Johnson and Williams are reserved for the named demo cases so
// "the Martinez client" always means exactly one case.
const lastNames = [
  'Brown', 'Jones', 'Davis', 'Garcia', 'Rodriguez', 'Wilson', 'Anderson',
  'Taylor', 'Thomas', 'Moore', 'Jackson', 'Martin', 'Lee', 'Perez',
  'Thompson', 'White', 'Harris', 'Clark', 'Lewis', 'Robinson', 'Walker',
  'Young', 'Allen', 'King', 'Wright', 'Scott', 'Hill', 'Nguyen',
];

const injuryTemplates = {
  'car accident': [
    'cervical herniated disc at C5-C6 with radiculopathy',
    'lumbar fracture at L3 with chronic pain syndrome',
    'torn rotator cuff and bilateral knee contusions',
    'traumatic brain injury with post-concussion syndrome',
    'whiplash with cervical strain and thoracic spine compression',
  ],
  'slip and fall': [
    'fractured right hip requiring surgical repair',
    'torn ACL and meniscus in left knee',
    'compression fracture of T12 vertebra',
    'fractured left wrist and elbow dislocation',
    'concussion and cervical sprain',
  ],
  'workplace injury': [
    'crush injury to left hand with multiple fractures',
    'herniated disc at L4-L5 from heavy lifting',
    'chemical burns to forearms and chest',
    'repetitive strain injury to both wrists',
    'fractured tibia from falling equipment',
  ],
  pedestrian: [
    'fractured pelvis and internal bleeding',
    'bilateral leg fractures with nerve damage',
    'traumatic brain injury and facial lacerations',
    'spinal cord contusion at T8 level',
    'multiple rib fractures and collapsed lung',
  ],
  'truck accident': [
    'multiple spinal fractures requiring fusion surgery',
    'crushed femur with compartment syndrome',
    'traumatic amputation of left lower leg',
    'severe thoracic injuries with flail chest',
    'cervical disc herniation at C4-C5 and C5-C6',
  ],
  motorcycle: [
    'road rash with skin grafting required on right leg',
    'shattered left clavicle and scapula',
    'open fracture of right tibia and fibula',
    'separated shoulder and cracked ribs',
    'degloving injury to left forearm',
  ],
  'medical malpractice': [
    'surgical nerve damage causing chronic pain',
    'misdiagnosed fracture leading to improper healing',
    'post-surgical infection requiring additional procedures',
    'medication error resulting in organ damage',
    'delayed diagnosis of spinal compression',
  ],
  'dog bite': [
    'deep lacerations to right forearm requiring reconstructive surgery',
    'puncture wounds to left calf with tendon damage',
    'facial scarring requiring plastic surgery',
    'nerve damage to right hand with limited mobility',
    'infected bite wound on left thigh',
  ],
  'premises liability': [
    'fractured vertebrae from structural collapse',
    'electrical burns from exposed wiring',
    'fall injury with bilateral wrist fractures',
    'head trauma from falling ceiling fixture',
    'chemical inhalation causing respiratory damage',
  ],
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// Dates are built in UTC from a day offset, so output never depends on the
// machine's time zone.
function randomDate() {
  const start = Date.UTC(2023, 0, 1);
  const days = Math.floor(rand() * 730); // 2023-01-01 .. 2024-12-30
  return new Date(start + days * 86400000).toISOString().slice(0, 10);
}
function longDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
const money = (n) => '$' + n.toLocaleString('en-US');
const randomFunding = () => pick([2500, 5000, 7500, 10000, 15000, 20000, 25000, 35000, 50000, 75000]);

const usedNames = new Set();
function uniqueName(first, last) {
  if (first && last) { usedNames.add(`${first} ${last}`); return `${first} ${last}`; }
  for (;;) {
    const full = `${pick(firstNames)} ${pick(lastNames)}`;
    if (!usedNames.has(full)) { usedNames.add(full); return full; }
  }
}

// Each case becomes 2-4 short documents. Detail varies like real files:
//   full     → incident, treatment, legal & funding memo, (sometimes) prognosis
//   partial  → incident, treatment, legal memo that names the firm and status but no funding
//   minimal  → incident and treatment only (no firm, status or funding in the text)
function buildDocuments(c, detail) {
  const docs = [];
  docs.push({
    doc_type: 'incident',
    text:
      `On ${longDate(c.accident_date)}, ${c.client_name} was involved in a ${c.accident_type} incident. ` +
      `The client sustained ${c.injury_description}. Following the incident, ${c.client_name} ` +
      `was transported to ${c.medical_facility} for emergency evaluation and treatment. ` +
      `The attending physician documented the injuries and initiated a treatment plan.`,
  });

  const treatment =
    c.surgery_status === 'completed'
      ? `${c.client_name} underwent surgery performed by ${c.treating_doctor} at ${c.medical_facility}. The surgical procedure was completed successfully, and the client is currently in the post-operative recovery phase with ongoing physical therapy.`
      : c.surgery_status === 'scheduled'
        ? `Surgery for ${c.client_name} has been scheduled with ${c.treating_doctor} at ${c.medical_facility}. The client is currently undergoing conservative treatment while awaiting the surgical date. Pre-operative assessments have been completed.`
        : `${c.treating_doctor} at ${c.medical_facility} determined that surgical intervention is not required for ${c.client_name} at this time. The client is being managed with conservative treatment including physical therapy, pain management, and regular follow-up appointments.`;
  docs.push({ doc_type: 'treatment', text: treatment });

  if (detail === 'full') {
    docs.push({
      doc_type: 'legal_funding',
      text:
        `The ${c.client_name} case is being handled by ${c.law_firm}. Current case status is ${c.case_status}. ` +
        `A funding application of ${money(c.funding_amount)} has been submitted, ` +
        `with the current funding status listed as ${c.funding_status}. The legal team is ` +
        `coordinating with medical providers to compile documentation of all ` +
        `treatment received and projected future medical needs.`,
    });
  } else if (detail === 'partial') {
    docs.push({
      doc_type: 'legal_funding',
      text:
        `${c.law_firm} represents ${c.client_name} in this matter. The case is currently ${c.case_status}. ` +
        `Counsel has requested updated medical records before the next review.`,
    });
  }

  if (detail === 'full' && rand() > 0.4) {
    const months = Math.floor(rand() * 18) + 6;
    docs.push({
      doc_type: 'prognosis',
      text:
        `${c.treating_doctor} has provided a detailed medical report outlining the extent of ` +
        `the injuries and the expected recovery timeline. The prognosis indicates that ` +
        `${c.client_name} will require ongoing medical treatment for an estimated ${months} ` +
        `months. The client has been unable to return to work since the date of the incident ` +
        `and continues to experience significant limitations in daily activities.`,
    });
  }
  return docs;
}

function generateCases() {
  const cases = [];
  const base = (o) => ({ accident_date: randomDate(), ...o });

  // Named demo cases (fixed facts the README examples rely on)
  cases.push(base({
    case_id: 'HRF-2024-0042', client_name: uniqueName('Maria', 'Martinez'),
    accident_type: 'car accident', injury_description: 'cervical herniated disc at C5-C6 with radiculopathy',
    treating_doctor: 'Dr. Raymond Chen', medical_facility: "St. Mary's Medical Center",
    surgery_status: 'completed', law_firm: 'Henderson & Associates',
    funding_amount: 25000, funding_status: 'approved', case_status: 'active', _detail: 'full',
  }));
  cases.push(base({
    case_id: 'HRF-2024-0015', client_name: uniqueName('James', 'Johnson'),
    accident_type: 'workplace injury', injury_description: 'herniated disc at L4-L5 from heavy lifting',
    treating_doctor: 'Dr. Priya Sharma', medical_facility: 'Metro Orthopedic Institute',
    surgery_status: 'scheduled', law_firm: 'Morgan Legal Group',
    funding_amount: 15000, funding_status: 'pending', case_status: 'active', _detail: 'full',
  }));
  cases.push(base({
    case_id: 'HRF-2024-0019', client_name: uniqueName('Robert', 'Williams'),
    accident_type: 'truck accident', injury_description: 'crushed femur with compartment syndrome',
    treating_doctor: 'Dr. Marcus Webb', medical_facility: 'Valley Trauma Center',
    surgery_status: 'completed', law_firm: 'Rivera & Partners',
    funding_amount: 50000, funding_status: 'disbursed', case_status: 'in litigation', _detail: 'minimal',
  }));
  // More Henderson & Associates cases (one with funding missing from the text)
  cases.push(base({
    case_id: 'HRF-2024-0028', client_name: uniqueName(),
    accident_type: 'slip and fall', injury_description: 'fractured right hip requiring surgical repair',
    treating_doctor: pick(DOCTORS), medical_facility: pick(FACILITIES),
    surgery_status: 'completed', law_firm: 'Henderson & Associates',
    funding_amount: 35000, funding_status: 'disbursed', case_status: 'settled', _detail: 'full',
  }));
  cases.push(base({
    case_id: 'HRF-2024-0036', client_name: uniqueName(),
    accident_type: 'premises liability', injury_description: 'head trauma from falling ceiling fixture',
    treating_doctor: pick(DOCTORS), medical_facility: pick(FACILITIES),
    surgery_status: 'not required', law_firm: 'Henderson & Associates',
    funding_amount: 10000, funding_status: 'approved', case_status: 'in litigation', _detail: 'partial',
  }));
  // Active car accidents with approved/disbursed funding
  const carFunding = ['approved', 'disbursed', 'approved', 'disbursed'];
  for (let i = 0; i < 4; i++) {
    cases.push(base({
      case_id: `HRF-2024-${String(50 + i).padStart(4, '0')}`, client_name: uniqueName(),
      accident_type: 'car accident', injury_description: pick(injuryTemplates['car accident']),
      treating_doctor: pick(DOCTORS), medical_facility: pick(FACILITIES),
      surgery_status: pick(SURGERY_STATUSES),
      law_firm: pick(LAW_FIRMS.filter((f) => f !== 'Henderson & Associates')),
      funding_amount: randomFunding(), funding_status: carFunding[i], case_status: 'active',
      _detail: i === 2 ? 'minimal' : 'full',
    }));
  }
  // Fill to 30 with variety
  for (let i = cases.length; i < 30; i++) {
    const accidentType = pick(ACCIDENT_TYPES);
    const r = rand();
    cases.push(base({
      case_id: `HRF-2024-${String(60 + i).padStart(4, '0')}`, client_name: uniqueName(),
      accident_type: accidentType, injury_description: pick(injuryTemplates[accidentType]),
      treating_doctor: pick(DOCTORS), medical_facility: pick(FACILITIES),
      surgery_status: pick(SURGERY_STATUSES), law_firm: pick(LAW_FIRMS),
      funding_amount: randomFunding(), funding_status: pick(FUNDING_STATUSES),
      case_status: pick(CASE_STATUSES),
      _detail: r < 0.55 ? 'full' : r < 0.75 ? 'partial' : 'minimal',
    }));
  }

  return cases.map(({ _detail, ...c }) => {
    const documents = buildDocuments(c, _detail);
    return {
      ...c,
      detail_level: _detail,
      facts: originalFacts(documents),
      documents,
      narrative: documents.map((d) => d.text).join('\n\n'),
    };
  });
}

const TOTAL = 300;
const original = generateCases();
const cases = [...original, ...moreCases({ rand, count: TOTAL - original.length, usedNames, injuryTemplates })];
const outPath = join(here, 'cases.json');
writeFileSync(outPath, JSON.stringify(cases, null, 2) + '\n');
console.log(`Generated ${cases.length} cases (seed ${SEED}) → ${outPath}`);
