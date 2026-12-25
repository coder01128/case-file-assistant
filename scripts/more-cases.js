// Cases 31 to 300. Same record fields as the original 30, but the documents are
// written from many more building blocks: how the accident happened, the
// client's job, medication, therapy sessions, work status and next steps, each
// in several wordings. `facts` keeps the values that exist ONLY in the
// documents, with the exact sentence that states each one, so the evals can
// compute expected answers and check citations.

import { ACCIDENT_TYPES, LAW_FIRMS, DOCTORS, FACILITIES } from '../lib/vocab.js';

const FIRST = ['Sarah', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Patricia', 'Carlos', 'Angela', 'Thomas', 'Karen',
  'William', 'Barbara', 'Richard', 'Susan', 'Joseph', 'Margaret', 'Daniel', 'Lisa', 'Anthony', 'Betty', 'Mark', 'Dorothy',
  'Steven', 'Sandra', 'Kevin', 'Ashley', 'Brian', 'Aisha', 'Andre', 'Beatriz', 'Caleb', 'Camille', 'Darnell', 'Deepa', 'Diego',
  'Elaine', 'Emeka', 'Fatima', 'Frank', 'Gloria', 'Hannah', 'Hector', 'Imani', 'Irene', 'Jamal', 'Joanna', 'Kenji', 'Leila',
  'Lucas', 'Mei', 'Nadia', 'Omar', 'Paula', 'Rafael', 'Renee', 'Rosa', 'Samuel', 'Tessa', 'Victor', 'Wendy', 'Yusuf'];
// Martinez, Johnson and Williams stay reserved for the named demo cases.
const LAST = ['Brown', 'Jones', 'Davis', 'Garcia', 'Rodriguez', 'Wilson', 'Anderson', 'Taylor', 'Moore', 'Jackson', 'Martin',
  'Lee', 'Perez', 'Thompson', 'White', 'Harris', 'Clark', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright',
  'Scott', 'Hill', 'Nguyen', 'Adeyemi', 'Baker', 'Barnes', 'Campbell', 'Carver', 'Chowdhury', 'Coleman', 'Cruz', 'Diaz',
  'Donovan', 'Edwards', 'Ellison', 'Farrell', 'Flores', 'Foster', 'Gallagher', 'Gupta', 'Hassan', 'Hayes', 'Hughes', 'Ibrahim',
  'Ito', 'Jensen', 'Kaplan', 'Kelly', 'Khan', 'Kowalski', 'Larsen', 'Mendoza', 'Mitchell', 'Murphy', 'Novak', "O'Brien",
  'Okoye', 'Ortiz', 'Park', 'Patel', 'Petrov', 'Phillips', 'Quinn', 'Ramirez', 'Reed', 'Rossi', 'Russell', 'Schmidt', 'Shah',
  'Silva', 'Singh', 'Stewart', 'Sullivan', 'Tanaka', 'Torres', 'Turner', 'Vargas', 'Ward', 'Watson', 'Wong', 'Zhang'];

const MORE_INJURIES = {
  'car accident': ['fractured sternum from seat belt impact', 'displaced fracture of the right ankle', 'herniated disc at L5-S1 with sciatica', 'facial fractures from airbag deployment', 'torn labrum in left shoulder'],
  'slip and fall': ['fractured tailbone with persistent lower back pain', 'torn rotator cuff in right shoulder', 'broken right ankle requiring plates and screws', 'herniated disc at L4-L5 with leg weakness', 'fractured kneecap in right knee'],
  'workplace injury': ['partial amputation of two fingers on right hand', 'second-degree burns to both hands', 'rotator cuff tear from overhead lifting', 'compression fracture of L1 vertebra after a fall from height', 'hearing loss following an equipment explosion'],
  pedestrian: ['fractured left hip and wrist', 'shattered right kneecap', 'broken collarbone and concussion', 'dislocated shoulder with torn ligaments', 'open fracture of left tibia'],
  'truck accident': ['burst fracture of L2 vertebra', 'multiple rib fractures and punctured lung', 'traumatic brain injury with memory loss', 'fractured pelvis with bladder injury', 'crush injury to right foot'],
  motorcycle: ['traumatic brain injury despite helmet use', 'fractured left femur with rod fixation', 'brachial plexus injury to right arm', 'multiple fractures of the right hand', 'torn ACL and fractured tibial plateau in right knee'],
  'medical malpractice': ['surgical sponge left in abdomen requiring second operation', 'anesthesia error causing hypoxic brain injury', 'delayed diagnosis of appendicitis with rupture', 'wrong-level spinal surgery', 'perforated bowel during a routine procedure'],
  'dog bite': ['deep bite wounds to left hand with tendon repair', 'lacerations to right cheek and ear', 'fractured wrist from being knocked down by a dog', 'puncture wounds to right thigh with cellulitis', 'torn muscle in left forearm'],
  'premises liability': ['crushed toes from a collapsing display shelf', 'near drowning with lung injury from an unsecured pool', 'fractured elbow from a broken handrail', 'carbon monoxide poisoning with memory problems', 'deep laceration to left calf from broken glass'],
};

// How it happened. {name} and {job} are filled in; "The client" avoids pronouns.
const SCENES = {
  'car accident': ['{name} was stopped at a red light when a delivery van struck the car from behind.', 'A driver ran a stop sign and hit the driver\'s side of {name}\'s sedan.', '{name} was merging onto the highway when another car drifted across the lane line and forced a collision with the barrier.', 'An oncoming car crossed the center line in heavy rain and hit {name}\'s vehicle head-on.', '{name} was a passenger in a rideshare that was hit while turning left.', 'A driver looking at a phone rear-ended {name}\'s car in stop-and-go traffic.'],
  'slip and fall': ['{name} slipped on a wet supermarket floor that had no warning sign.', '{name} fell on an icy apartment walkway that had not been salted.', '{name} missed a step on an unlit stairwell and fell to the landing.', '{name} slipped on spilled cooking oil near the entrance of a restaurant kitchen.', '{name} tripped on a loose carpet edge in a hotel corridor.', '{name} slipped on a freshly mopped lobby floor on the way out of an office building.'],
  'workplace injury': ['A forklift reversed into {name} in a warehouse aisle.', 'Scaffolding gave way while {name} was working on the second level.', '{name} was clearing a jam when the conveyor restarted without warning.', 'A pallet slid off a loading dock and struck {name}.', '{name} was working beside a press that had its safety guard removed.', 'A ladder with a cracked rung broke while {name} was using it.'],
  pedestrian: ['A turning car struck {name} in a marked crosswalk.', '{name} was walking along the shoulder when a pickup drifted off the road.', 'A car reversing out of a driveway knocked {name} to the ground.', '{name} was crossing with the signal when a motorist ran the red light.', 'A delivery cyclist and a car collided and the car was pushed into {name}, who was waiting at the curb.', 'A bus mirror struck {name} at a crowded stop.'],
  'truck accident': ['A tractor-trailer jackknifed on the interstate and swept {name}\'s car off the road.', 'A dump truck with failed brakes ran into {name}\'s vehicle at the bottom of a hill.', 'Unsecured cargo fell from a flatbed and struck {name}\'s windshield.', 'A semi changed lanes without seeing {name}\'s car in the blind spot.', 'A box truck made a wide right turn and pinned {name}\'s car against a wall.', 'A tanker driver who had exceeded the legal driving hours rear-ended {name}.'],
  motorcycle: ['A car turned left across the path of {name}\'s motorcycle.', '{name} lost control of the motorcycle on loose gravel left by road works.', 'A driver opened a car door into {name}\'s path.', 'An SUV changed lanes into {name}\'s motorcycle on the freeway.', '{name} was hit from behind while waiting to turn on a motorcycle.', 'A deep pothole threw {name} from the motorcycle.'],
  'medical malpractice': ['{name} was admitted for a routine procedure and developed complications the same evening.', 'Test results for {name} were filed without being read, and treatment started weeks late.', '{name} returned to the emergency room three times before the condition was identified.', 'The surgical team did not complete the safety checklist before operating on {name}.', '{name} was discharged early despite a rising fever.', 'A medication chart for {name} was mixed up with that of another patient.'],
  'dog bite': ['A neighbor\'s dog escaped through a broken fence and attacked {name}.', '{name} was delivering a parcel when an unleashed dog attacked.', 'A dog on a long leash lunged at {name} in a public park.', '{name} was visiting a friend when the family dog bit without warning.', 'Two loose dogs chased and knocked down {name} during a morning run.', 'A guard dog at a storage yard attacked {name}, who had an appointment on site.'],
  'premises liability': ['A balcony railing gave way while {name} was leaning on it.', 'A store display collapsed onto {name}.', 'An elevator dropped half a floor with {name} inside.', 'A broken automatic door closed on {name} at a shopping center.', 'A tree limb the property owner had been warned about fell on {name}.', 'A faulty heater filled the rental unit where {name} was staying with fumes.'],
};
const JOBS = ['electrician', 'school teacher', 'delivery driver', 'nurse', 'line cook', 'warehouse supervisor', 'bookkeeper', 'carpenter',
  'bus driver', 'hairdresser', 'security guard', 'software tester', 'landscaper', 'retail manager', 'plumber', 'paralegal', 'dental assistant',
  'house painter', 'flight attendant', 'mechanic', 'graphic designer', 'home health aide', 'bartender', 'postal worker', 'roofer'];
const MEDS = ['ibuprofen', 'naproxen', 'gabapentin', 'cyclobenzaprine', 'tramadol', 'meloxicam', 'pregabalin', 'acetaminophen', 'celecoxib', 'lidocaine patches'];

const JOB_LINES = [(j, n) => `At the time, ${n} was employed as a ${j}.`, (j, n) => `${n} works as a ${j}.`, (j) => `The client's occupation is listed as ${j}.`];
const MED_LINES = [(m) => `The client was prescribed ${m} for pain.`, (m) => `Pain is being managed with ${m}.`, (m) => `Current medication: ${m}.`];
const PT_LINES = [(n) => `The client has attended ${n} physical therapy sessions so far.`, (n) => `Physical therapy is under way, with ${n} sessions completed.`, (n) => `To date, ${n} sessions of physical therapy have been completed.`];
const WORK_LINES = {
  'off work': [(n) => `${n} has not been able to return to work since the accident.`, () => 'The client remains off work on medical advice.', (n) => `${n} is still unable to work.`],
  'light duty': [(n) => `${n} has gone back to work on light duty.`, () => 'The client has returned to work with restrictions on lifting.', () => 'The client is back at work on reduced hours.'],
  'back at work': [(n) => `${n} has returned to work full time.`, () => 'The client has resumed normal duties at work.', (n) => `${n} is back at work without restrictions.`],
};
const MONTH_LINES = [(m, n) => `${n} is expected to need another ${m} months of treatment.`, (m) => `Recovery is projected to take ${m} months.`, (m) => `The estimated course of treatment is ${m} months.`, (m) => `Full recovery is not expected for at least ${m} months.`];
const REQUESTS = {
  'updated medical records': [(f) => `${f} has requested updated medical records before the next review.`, () => 'Counsel is waiting for updated medical records.'],
  'an independent medical examination': [() => 'Counsel has asked for an independent medical examination.', (f) => `${f} has arranged an independent medical examination.`],
  'witness statements': [() => 'Counsel is still collecting witness statements.', (f) => `${f} has asked for signed witness statements.`],
  'wage records': [() => 'Counsel has requested wage records to support the claim for lost earnings.', (f) => `${f} is waiting for wage records from the employer.`],
  'surveillance footage': [() => 'Counsel has asked the property or business concerned for surveillance footage.', (f) => `${f} has requested surveillance footage of the scene.`],
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const money = (n) => '$' + n.toLocaleString('en-US');
const AMOUNTS = [2500, 3500, 5000, 7500, 8000, 10000, 12500, 15000, 18000, 20000, 25000, 30000, 35000, 40000, 45000, 50000, 60000, 75000, 85000, 100000];

export function moreCases({ rand, count, usedNames, injuryTemplates }) {
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const weighted = (pairs) => { let r = rand(); for (const [v, w] of pairs) { if ((r -= w) < 0) return v; } return pairs.at(-1)[0]; };
  const between = (a, b) => a + Math.floor(rand() * (b - a + 1));
  const name = () => { for (;;) { const n = `${pick(FIRST)} ${pick(LAST)}`; if (!usedNames.has(n)) { usedNames.add(n); return n; } } };
  const date = () => new Date(Date.UTC(2023, 0, 1) + Math.floor(rand() * 730) * 86400000).toISOString().slice(0, 10);

  return Array.from({ length: count }, (_, i) => {
    const accident_type = pick(ACCIDENT_TYPES);
    const case_status = weighted([['active', 0.45], ['in litigation', 0.33], ['settled', 0.22]]);
    const c = {
      accident_date: date(),
      case_id: `HRF-2024-${String(100 + i).padStart(4, '0')}`,
      client_name: name(),
      accident_type,
      injury_description: pick([...injuryTemplates[accident_type], ...MORE_INJURIES[accident_type]]),
      treating_doctor: pick(DOCTORS),
      medical_facility: pick(FACILITIES),
      surgery_status: weighted([['completed', 0.38], ['scheduled', 0.2], ['not required', 0.42]]),
      law_firm: pick(LAW_FIRMS),
      funding_amount: pick(AMOUNTS),
      // Settled cases have normally been paid out
      funding_status: case_status === 'settled' ? weighted([['disbursed', 0.85], ['approved', 0.15]]) : weighted([['approved', 0.4], ['pending', 0.33], ['disbursed', 0.27]]),
      case_status,
    };
    const detail_level = weighted([['full', 0.58], ['partial', 0.24], ['minimal', 0.18]]);
    const n = c.client_name;
    const facts = {};
    const state = (key, value, text) => { facts[key] = { value, text }; return text; };
    const documents = [];
    const add = (doc_type, ...lines) => documents.push({ doc_type, text: lines.filter(Boolean).join(' ') });

    add('incident',
      pick([`Incident date: ${longDate(c.accident_date)}.`, `The incident took place on ${longDate(c.accident_date)}.`, `This report covers events on ${longDate(c.accident_date)}.`]),
      state('cause', null, pick(SCENES[accident_type]).replace('{name}', n)),
      rand() < 0.6 && state('job', ...(() => { const j = pick(JOBS); return [j, pick(JOB_LINES)(j, n).replace(/\ba (?=[aeiou])/, 'an ')]; })()),
      pick([`Injuries recorded: ${c.injury_description}.`, `The client sustained ${c.injury_description}.`, `Examination found ${c.injury_description}.`]),
      pick([`${n} was taken to ${c.medical_facility} by ambulance.`, `${n} was treated at ${c.medical_facility} the same day.`, `Emergency care was provided at ${c.medical_facility}.`]));

    const med = pick(MEDS);
    add('treatment',
      c.surgery_status === 'completed' ? pick([`${c.treating_doctor} operated on ${n} at ${c.medical_facility}, and the surgery was completed without complications.`, `${n} underwent surgery performed by ${c.treating_doctor}.`, `Surgery has been completed by ${c.treating_doctor} at ${c.medical_facility}.`])
        : c.surgery_status === 'scheduled' ? pick([`Surgery for ${n} has been scheduled with ${c.treating_doctor}.`, `${c.treating_doctor} has recommended surgery, and a date has been scheduled at ${c.medical_facility}.`, `${n} is awaiting surgery with ${c.treating_doctor}, which has been scheduled.`])
          : pick([`${c.treating_doctor} reviewed ${n} and found that surgery is not required.`, `Surgery is not required at this stage, according to ${c.treating_doctor}.`, `${c.treating_doctor} is treating ${n} without an operation; surgery is not required.`]),
      state('medication', med, pick(MED_LINES)(med)),
      pick(['Imaging was reviewed with the client.', 'The wound and range of motion will be checked again at the next visit.', 'The client was advised to avoid heavy lifting.', 'Follow-up imaging has been ordered.', '']));

    if (rand() < 0.55) {
      const sessions = between(3, 40);
      const work = weighted([['off work', 0.45], ['light duty', 0.3], ['back at work', 0.25]]);
      add('follow_up',
        pick([`${n} attended a follow-up visit with ${c.treating_doctor}.`, `Follow-up review of ${n} at ${c.medical_facility}.`]),
        state('sessions', sessions, pick(PT_LINES)(sessions)),
        state('work', work, pick(WORK_LINES[work])(n)),
        pick(['Sleep remains disturbed by pain.', 'The client reports steady improvement.', 'Progress has been slower than hoped.', 'Swelling has gone down since the last visit.', 'The client reports good days and bad days.']));
    }
    if (detail_level !== 'minimal') {
      const request = pick(Object.keys(REQUESTS));
      add('legal_funding',
        pick([`${c.law_firm} represents ${n} in this matter.`, `The ${n} case is being handled by ${c.law_firm}.`, `${n} has retained ${c.law_firm}.`]),
        pick([`The case is currently ${c.case_status}.`, `Current case status is ${c.case_status}.`]),
        detail_level === 'full' && pick([`A funding application of ${money(c.funding_amount)} is on file with a status of ${c.funding_status}.`, `Funding of ${money(c.funding_amount)} is listed as ${c.funding_status}.`]),
        rand() < 0.7 && state('request', request, pick(REQUESTS[request])(c.law_firm)));
    }
    if (detail_level === 'full' && rand() < 0.55) {
      const m = between(3, 30);
      add('prognosis',
        pick([`${c.treating_doctor} has issued a prognosis report for ${n}.`, `Prognosis for ${n}, prepared by ${c.treating_doctor}.`]),
        state('months', m, pick(MONTH_LINES)(m, n)),
        pick(['Some loss of movement may be permanent.', 'A good long-term outcome is expected if therapy continues.', 'Further surgery cannot be ruled out.', 'The outlook depends on how the client responds to rehabilitation.']));
    }
    return { ...c, detail_level, facts, documents, narrative: documents.map((d) => d.text).join('\n\n') };
  });
}

// The same facts, read from the fixed wording of the original 30 cases.
export function originalFacts(documents) {
  const sentences = documents.flatMap((d) => d.text.split(/(?<!\b(?:Dr|St)\.)(?<=\.)\s+(?=[A-Z])/));
  const facts = {};
  for (const [key, re, value] of [
    ['months', /estimated (\d+) months/, (m) => Number(m[1])],
    ['work', /unable to return to work/, () => 'off work'],
    ['request', /requested updated medical records/, () => 'updated medical records'],
  ]) {
    const text = sentences.find((s) => re.test(s));
    if (text) facts[key] = { value: value(text.match(re)), text };
  }
  return facts;
}
