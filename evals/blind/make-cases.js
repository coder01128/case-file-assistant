// The blind library: 250 case files the system was never developed on. Every
// client, firm, doctor, facility, job, medicine, injury and accident is new.
// The code below decides the facts; a different model (Claude Sonnet 5.6) writes
// the documents in its own words, with traps: medicines that were stopped, an
// outdated work status, planned sessions, a relative's job.
//   node evals/blind/make-cases.js plan | submit | collect
import 'dotenv/config';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import Anthropic from '@anthropic-ai/sdk';
import { totalCost, addUsage } from '../../lib/pricing.js';

const DIR = 'evals/blind/';
const read = (f) => JSON.parse(readFileSync(DIR + f, 'utf8'));
const save = (f, x) => writeFileSync(DIR + f, JSON.stringify(x, null, 1) + '\n');
const WRITER = 'claude-sonnet-5-6';

let a = 90210;
const rand = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(rand() * l.length)];
const between = (x, y) => x + Math.floor(rand() * (y - x + 1));
const weighted = (p) => { let r = rand(); for (const [v, w] of p) if ((r -= w) < 0) return v; return p.at(-1)[0]; };

const FIRST = 'Adaeze Alejandro Amelia Arjun Bianca Boris Celeste Chidi Clara Dante Delia Dominic Edith Elias Esme Ezra Farah Felicity Gideon Greta Haruto Helena Idris Ingrid Ivan Jasmine Jonas Kavita Keanu Kofi Lena Leopold Lorenzo Mabel Magnus Mireille Naomi Nikolai Noor Octavia Oscar Petra Quentin Rashid Rosalind Santiago Selma Silas Simone Soren Talia Tobias Uma Valentina Vikram Winston Ximena Yolanda Zachary Zainab'.split(' ');
const LAST = "Abernathy Achterberg Bianchi Blackwood Bonner Castellanos Chaudhry Cho Crawford Delacroix Dimitrov Drummond Eastwood Eriksen Fairbanks Ferreira Fitzgerald Galloway Goldberg Haddad Hawthorne Holloway Iyer Jankowski Kessler Kimura Lachance Lindqvist Lombardi MacLeod Mbeki McAllister Montague Moreau Nakamura Nwachukwu O'Dowd Osei Pemberton Pretorius Quigley Rahman Rosenthal Santoro Sinclair Sokolov Stavros Takahashi Thackeray Tran Underwood Valdez Vandermeer Wexler Whitlock Yamamoto Zamora Zielinski".split(' ');
const FIRMS = ['Ashcombe & Pryce', 'Bellweather Legal', 'Cobalt Injury Lawyers', 'Dorsey Quill LLP', 'Harrow & Stent', 'Ironbridge Law', 'Kestrel Advocates', 'Lockhart Vane', 'Marlowe & Finchley', 'Northgate Counsel', 'Orchard Street Law', 'Tamsin Cole Attorneys'];
const DOCTORS = ['Abigail Thornbury', 'Bashir Karimi', 'Colette Marchand', 'Desmond Oduya', 'Eleni Papadakis', 'Fergus Drennan', 'Giulia Ferrante', 'Hiroshi Tanabe', 'Isolde Krämer', 'Jerome Whitcombe', 'Katya Morozova', 'Lionel Hargreave', 'Marisol Quintero', 'Nadim Sabbagh', 'Orla Finnegan'].map((n) => `Dr. ${n}`);
const FACILITIES = ['Alder Creek Medical Center', 'Bayfront Trauma Hospital', 'Copperfield Clinic', 'Driftwood General', 'Elmhurst Spine Institute', 'Foxglove Rehabilitation Hospital', 'Greywater Regional', 'Hollybrook Surgical Center', 'Kingfisher Community Hospital', 'Larkspur Orthopedics', 'Mill Pond Medical', 'Quarry Hill Hospital'];
// [injury, body parts it counts as]
const INJ = [['broken jaw needing wiring', ['jaw']], ['ruptured Achilles tendon', []], ['dislocated left shoulder', ['shoulder']], ['torn rotator cuff on the right side', ['shoulder']], ['shattered right heel bone', []], ['fractured left kneecap', ['knee']], ['torn meniscus in the right knee', ['knee']], ['broken left ankle', ['ankle']], ['severe right ankle sprain with ligament tears', ['ankle']], ['collapsed left lung', ['lung']], ['bruised right lung and cracked sternum', ['lung']], ['second-degree burns to the neck and chest', ['burn']], ['scald burns to both feet', ['burn']], ['detached retina in the left eye', ['eye']], ['corneal burn to the right eye', ['eye', 'burn']], ['skull fracture with bleeding on the brain', ['head']], ['concussion with lasting headaches', ['head']], ['ruptured spleen', []], ['two severed fingers on the left hand', []], ['fractured right elbow', ['elbow']], ['crushed left elbow joint', ['elbow']], ['nerve damage to the right foot', []]];
// [tag used in questions, accident type, what happened]
const SCENES = [['were hurt when an airbag went off by itself', 'car accident', 'The airbag deployed without any collision while the client was driving'], ['were hit by a car that was being chased by police', 'car accident', 'A car fleeing a police pursuit crashed into the client\'s vehicle'], ['were in a crash caused by a driver who fell asleep', 'car accident', 'The other driver had fallen asleep at the wheel and crossed into the client\'s lane'], ['were hit by a car while cycling through a roundabout', 'bicycle', 'A car entered a roundabout without yielding and hit the client, who was cycling through it'], ['came off a bicycle because of a drain cover', 'bicycle', 'The client\'s bicycle wheel caught in a broken drain cover'], ['were hurt when a boat hit a dock', 'boating', 'The boat carrying the client struck a dock at speed'], ['were thrown from a jet ski', 'boating', 'The client was thrown from a rented jet ski when its throttle stuck'], ['slipped on a wet pool deck', 'slip and fall', 'The client slipped on the wet tiles beside a hotel swimming pool'], ['slipped on grapes in a supermarket', 'slip and fall', 'The client slipped on loose grapes in a supermarket aisle'], ['were hurt when an escalator stopped suddenly', 'premises liability', 'An escalator in a department store stopped abruptly and the client fell down it'], ['were injured when a chandelier fell', 'premises liability', 'A chandelier came down on the client during a function at a banquet hall'], ['were hurt by a collapsing trench', 'workplace injury', 'The walls of a trench caved in while the client was working in it'], ['were injured by a nail gun', 'workplace injury', 'A coworker\'s nail gun discharged and hit the client'], ['were hurt in a gas explosion', 'workplace injury', 'Leaking gas exploded at the site where the client was working'], ['were struck by a crane load', 'workplace injury', 'A load being lifted by a crane swung round and struck the client'], ['were injured because surgery was done on the wrong side', 'medical malpractice', 'The surgeon operated on the wrong side of the client\'s body'], ['were given the wrong blood type', 'medical malpractice', 'The client received a transfusion of the wrong blood type'], ['were kicked by a horse', 'animal attack', 'A horse kicked the client at a riding stable'], ['were chased by a swarm of bees', 'animal attack', 'The client fell while running from a swarm of bees released by a contractor']];
const JOBS = ['welder', 'pharmacist', 'florist', 'crane operator', 'librarian', 'chef', 'truck driver', 'physiotherapist', 'accountant', 'zookeeper', 'tailor', 'firefighter', 'real estate agent', 'forklift operator', 'photographer', 'call center agent', 'baker', 'land surveyor'];
const MEDS = ['diclofenac', 'oxycodone', 'baclofen', 'amitriptyline', 'duloxetine', 'ketorolac', 'tizanidine', 'codeine', 'indomethacin', 'methocarbamol'];
const REQUESTS = ['updated medical records', 'an independent medical examination', 'witness statements', 'wage records', 'surveillance footage', 'the police report', 'insurance documents'];
const STYLES = ['terse clinical and office notes with common abbreviations (pt, w/, f/u, approx.)', 'long formal sentences', 'plain, chatty staff notes', 'dictated notes with run-on sentences', 'neutral report prose', 'letter-like prose with some irrelevant detail such as weather, parking or scheduling'];

function plan() {
  const names = new Set();
  const cases = [];
  for (let i = 0; i < 250; i++) {
    const [tag, accident_type, scene] = pick(SCENES);
    const [injury_description, parts] = pick(INJ);
    let client_name;
    // 8 clients come back with a second case
    if (i >= 242) client_name = cases[(i - 242) * 13].client_name;
    else do client_name = `${pick(FIRST)} ${pick(LAST)}`; while (names.has(client_name));
    names.add(client_name);
    const case_status = weighted([['active', 0.4], ['in litigation', 0.35], ['settled', 0.25]]);
    const c = { case_id: `HRF-2025-${String(1001 + i * 7)}`, client_name, accident_date: new Date(Date.UTC(2024, 6, 1) + between(0, 500) * 86400000).toISOString().slice(0, 10),
      accident_type, injury_description, treating_doctor: pick(DOCTORS), medical_facility: pick(FACILITIES), surgery_status: weighted([['completed', 0.35], ['scheduled', 0.25], ['not required', 0.4]]),
      law_firm: pick(FIRMS), funding_amount: between(8, 380) * 250, funding_status: weighted([['approved', 0.35], ['pending', 0.3], ['disbursed', 0.35]]), case_status };
    const f = {}; const trap = [];
    if (rand() < 0.65) f.job = pick(JOBS);
    else if (rand() < 0.4) trap.push(`incident: mention that the client's ${pick(['spouse', 'brother', 'neighbor'])} works as a ${pick(JOBS)}, and nothing about the client's own job`);
    if (rand() < 0.8) { const m = pick(MEDS); f.medication = [m]; if (rand() < 0.2) f.medication.push(pick(MEDS.filter((x) => x !== m)));
      if (rand() < 0.3) trap.push(`treatment: say the client was first given ${pick(MEDS.filter((x) => !f.medication.includes(x)))} and that it was stopped`); }
    if (rand() < 0.6) { f.sessions = between(2, 45); if (rand() < 0.35) trap.push(`follow_up: say that ${between(4, 20)} more therapy sessions are planned`);
    }
    if (rand() < 0.65) { f.work = pick(['off work', 'light duty', 'back at work']); if (f.work !== 'off work' && rand() < 0.4) trap.push('treatment: say the client was off work at that earlier point (the follow_up gives the current status)'); }
    if (rand() < 0.55) f.months = between(2, 36);
    if (rand() < 0.65) f.request = pick(REQUESTS);
    const types = ['incident', 'treatment', ...(f.sessions || f.work ? ['follow_up'] : []), ...(f.request || rand() < 0.5 ? ['legal_funding'] : []), ...(f.months ? ['prognosis'] : [])];
    cases.push({ ...c, plan: { scene, facts: f, trap, types, style: pick(STYLES) }, cause_tag: tag, parts });
  }
  return cases;
}

const PLACE = { job: 'incident', medication: 'treatment', sessions: 'follow_up', work: 'follow_up', months: 'prognosis', request: 'legal_funding' };
const SAY = { job: (v) => `the client's job is ${v}`, medication: (v) => `the client now takes ${v.join(' and ')} (all named in one sentence)`, sessions: (v) => `${v} physical therapy sessions completed so far`,
  work: (v) => ({ 'off work': 'the client is currently not working at all', 'light duty': 'the client is currently back at work but with restrictions, lighter tasks or reduced hours', 'back at work': 'the client is currently back at work on normal duties without restrictions' }[v]),
  months: (v) => `${v} months of further treatment or recovery expected (state the number ${v})`, request: (v) => `the client's lawyer has asked for, or is waiting for, ${v}` };
const SILENT = { job: "the client's occupation", medication: 'any medicine', sessions: 'any number of therapy sessions', work: 'whether the client is working', months: 'how long recovery will take', request: 'anything the lawyer has asked for or is waiting for' };
const SCHEMA = { type: 'object', additionalProperties: false, required: ['documents', 'fact_sentences'], properties: {
  documents: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['doc_type', 'text'], properties: { doc_type: { type: 'string', enum: ['incident', 'treatment', 'follow_up', 'legal_funding', 'prognosis'] }, text: { type: 'string' } } } },
  fact_sentences: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['fact', 'sentence'], properties: { fact: { type: 'string', enum: Object.keys(PLACE) }, sentence: { type: 'string' } } } } } };
function request(c) {
  const { facts, trap, types, style, scene } = c.plan;
  return { model: WRITER, max_tokens: 6000, output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } }, messages: [{ role: 'user', content: `Write the documents in one fictional personal injury case file. All people are invented.

Client: ${c.client_name}. Date of accident: ${c.accident_date}. Doctor: ${c.treating_doctor}. Hospital: ${c.medical_facility}. Surgery: ${c.surgery_status}. Law firm: ${c.law_firm}. Case status: ${c.case_status}.
What happened: ${scene}.
Injury: ${c.injury_description}.

Write exactly these documents, one of each, 35 to 60 words each: ${types.join(', ')}.
Style: ${style}. Use your own wording, not the wording above.

State each of these facts once, clearly, in the document named:
${Object.entries(facts).map(([k, v]) => `- ${k} (${PLACE[k]}): ${SAY[k](v)}`).join('\n') || '- none'}
Also include:
${trap.map((t) => `- ${t}`).join('\n') || '- nothing more'}
Do not mention or hint at: ${Object.keys(SILENT).filter((k) => !(k in facts)).map((k) => SILENT[k]).join('; ') || 'nothing to avoid'}.

fact_sentences: for each fact listed above, the full sentence that states it, copied exactly from the document.` }] };
}
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = { 2: 'twenty', 3: 'thirty', 4: 'forty' };
const saysNumber = (s, n) => new RegExp(`\\b(${n}|${n < 20 ? WORDS[n] : TENS[Math.floor(n / 10)] + (n % 10 ? `[- ]${WORDS[n % 10]}` : '')})\\b`, 'i').test(s);
// Code checks what it can: documents present, sentences real, values in them
function build(c, out) {
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  const docs = c.plan.types.map((t) => out.documents.find((d) => d.doc_type === t));
  if (docs.some((d) => !d) || out.documents.length !== docs.length) return 'documents';
  const facts = {};
  for (const [k, v] of Object.entries(c.plan.facts)) {
    const s = flat(out.fact_sentences.find((x) => x.fact === k)?.sentence ?? '');
    if (!s || !flat(docs.find((d) => d.doc_type === PLACE[k]).text).includes(s)) return `sentence for ${k}`;
    const low = s.toLowerCase();
    if ((k === 'sessions' || k === 'months') && !saysNumber(s, v)) return `number for ${k}`;
    if (k === 'medication' && !v.every((m) => low.includes(m))) return 'medication';
    if (k === 'job' && !low.replace(/[^a-z]/g, '').includes(v.replace(/ /g, ''))) return 'job';
    facts[k] = { value: v, text: s };
  }
  const { plan: p, ...rest } = c;
  return { ...rest, traps: p.trap, facts, documents: docs.map((d) => ({ doc_type: d.doc_type, text: flat(d.text) })), narrative: docs.map((d) => flat(d.text)).join('\n\n') };
}

const client = new Anthropic({ maxRetries: 5 });
const parse = (m) => JSON.parse(m.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
const cmd = process.argv[2];
const cases = plan();
if (cmd === 'plan') {
  const r = await client.messages.create(request(cases[3]));
  console.log(JSON.stringify(cases[3].plan), r.usage, totalCost({ [WRITER]: r.usage }), JSON.stringify(build(cases[3], parse(r)), null, 1));
} else if (cmd === 'submit') {
  const b = await client.messages.batches.create({ requests: cases.map((c) => ({ custom_id: c.case_id, params: request(c) })) });
  save('writer-batch.json', { id: b.id }); console.log(b.id);
} else if (cmd === 'collect') {
  const { id } = read('writer-batch.json');
  const b = await client.messages.batches.retrieve(id);
  if (b.processing_status !== 'ended') { console.log(b.processing_status, b.request_counts); process.exit(2); }
  const got = new Map(); const usage = {}; const usageDirect = {};
  for await (const r of await client.messages.batches.results(id)) if (r.result.type === 'succeeded') { addUsage(usage, WRITER, r.result.message.usage); try { got.set(r.custom_id, parse(r.result.message)); } catch { /* rewritten below */ } }
  const why = {};
  const done = await Promise.all(cases.map(async (c) => {
    let out = got.has(c.case_id) ? build(c, got.get(c.case_id)) : 'no result';
    for (let i = 0; typeof out === 'string' && i < 4; i++) { why[out] = (why[out] || 0) + 1; const r = await client.messages.create(request(c)); addUsage(usageDirect, WRITER, r.usage); try { out = build(c, parse(r)); } catch { out = 'invalid JSON'; } }
    if (typeof out === 'string') throw new Error(`${c.case_id}: ${out}`);
    return out;
  }));
  save('cases.json', done);
  console.log(`${done.length} cases, rewritten:`, why, 'cost $', (totalCost(usage) / 2 + totalCost(usageDirect)).toFixed(3), 'traps', done.filter((c) => c.traps.length).length);
}
