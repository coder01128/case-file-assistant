// The three tools Claude can route to, and the code that runs them.
// Every tool result is returned as `search_result` blocks so Claude's
// citations point at the exact sentence or record line it used.
// No tool takes SQL: query_cases maps fixed, validated filters onto the
// Supabase query builder.

import { SURGERY_STATUSES, FUNDING_STATUSES, CASE_STATUSES, DOC_TYPE_LABELS } from './vocab.js';
import { WORK_STATUSES, COUNSEL_REQUESTS } from './facts.js';

const REASON = { type: 'string', description: 'One short sentence, shown to the user: why this tool fits the question.' };
const CASE_ID = { type: 'string', pattern: '^HRF-\\d{4}-\\d{4}$' };
// Status values are fixed by the database. Firms, doctors, facilities and
// accident types are whatever the case records hold, so new ones need no code.
const STATUS_FILTERS = { case_status: CASE_STATUSES, funding_status: FUNDING_STATUSES, surgery_status: SURGERY_STATUSES };
const OPEN_FILTERS = ['accident_type', 'law_firm', 'treating_doctor', 'medical_facility'];
export async function loadVocab(supabase) {
  const { data, count, error } = await supabase.from('cases').select(OPEN_FILTERS.join(', '), { count: 'exact' });
  if (error) throw new Error(`vocabulary: ${error.message}`);
  if (data.length !== count) throw new Error(`vocabulary: got ${data.length} of ${count} rows`);
  const open = Object.fromEntries(OPEN_FILTERS.map((k) => [k, [...new Set(data.map((c) => c[k]))].sort()]));
  return { accident_type: open.accident_type, law_firm: open.law_firm, ...STATUS_FILTERS,
    treating_doctor: open.treating_doctor, medical_facility: open.medical_facility };
}

// Facts read from the documents when a case was loaded (lib/facts.js)
const FACT_LABELS = { work_status: 'work status', job: 'job', medication: 'medication', therapy_sessions: 'therapy sessions completed',
  recovery_months: 'expected recovery (months)', counsel_request: 'lawyer is waiting for', cause: 'how it happened' };
const FACT_NAMES = { work_status: 'work status', job: 'the client\'s job', medication: 'medication', therapy_sessions: 'therapy sessions',
  recovery_months: 'expected recovery time', counsel_request: 'lawyer requests', cause: 'how the accident happened' };
const FACT_ENUMS = { work_status: WORK_STATUSES, counsel_request: COUNSEL_REQUESTS };
const FACT_WORDS = { job_contains: 'job', medication_contains: 'medication', cause_contains: 'cause' };
const FACT_RANGES = ['therapy_sessions', 'recovery_months'];
const MEASURES = {
  funding_amount: { name: 'funding amount', total: 'Total funding (sum of funding amounts)', average: 'Average funding amount', highest: 'Highest funding amount', lowest: 'Lowest funding amount', show: (n) => money(n) },
  recovery_months: { name: 'expected recovery', total: 'Total expected recovery', average: 'Average expected recovery', highest: 'Longest expected recovery', lowest: 'Shortest expected recovery', show: (n) => `${n} months` },
  therapy_sessions: { name: 'therapy sessions completed', total: 'Total therapy sessions completed', average: 'Average therapy sessions completed', highest: 'Most therapy sessions completed', lowest: 'Fewest therapy sessions completed', show: (n) => `${n} sessions` },
};
const AGGREGATES = ['list', 'count', 'sum', 'avg', 'max', 'min'];
// Lists longer than ROW_CAP reach the model as a count plus a sample; the page
// still shows every matching row under the answer.
// Longer lists took over 10 seconds and could hit the output limit.
export const ROW_CAP = 25;
const ROW_SAMPLE = 10;
const GROUP_BY = ['none', ...OPEN_FILTERS, ...Object.keys(STATUS_FILTERS), 'accident_month', 'accident_year', 'client_name',
  'work_status', 'job', 'medication', 'counsel_request'];
const words = (description) => ({ type: 'array', items: { type: 'string' }, maxItems: 12, description });

export const toolDefs = (vocab) => [
  {
    name: 'query_cases',
    description:
      'Run a fixed, structured query over ALL case records. Every record is checked, so counts, totals and lists are complete. ' +
      'Use for: how many, total/average/highest/lowest funding, "which cases/clients…", and any filter by law firm, case status, ' +
      'accident type, doctor, facility, surgery status, funding status, accident date, funding amount or kind of injury. It also covers ' +
      'facts read from every document: how the accident happened, job, medication, therapy sessions, work status, expected recovery time, ' +
      'what the lawyer is waiting for, and which documents are on file. ' +
      'Filters combine with AND; several values inside one filter combine with OR. Up to ' +
      `${ROW_CAP} matching rows are returned in full; for more than that you get the exact count and totals plus the first ${ROW_SAMPLE} rows.`,
    input_schema: {
      type: 'object',
      properties: {
        reason: REASON,
        filters: {
          type: 'object',
          description: 'Leave a filter out to not filter on it. Use {} to include every case.',
          properties: {
            ...Object.fromEntries(Object.entries(vocab).map(([k, values]) => [k, { type: 'array', items: { type: 'string', enum: values } }])),
            case_ids: { type: 'array', items: CASE_ID },
            injury_contains: { type: 'array', items: { type: 'string' }, maxItems: 12,
              description: 'Words to look for in the injury description; a case matches if any of them starts a word in it. Give the everyday word and the medical ones, e.g. neck: ["neck", "cervical", "whiplash"]. Only words for the same body part or kind of injury, never a neighbouring part. A back or spine injury is also spinal, lumbar, thoracic, cervical, vertebra, disc.' },
            work_status: { type: 'array', items: { type: 'string', enum: WORK_STATUSES }, description: 'off work = not working now; light duty = back at work, but with restrictions or reduced hours; back at work = back on normal duties. Use both for everyone who is working.' },
            job_contains: words('Words to look for in the client\'s job, e.g. ["driver"]. For a field of work, list the jobs in it.'),
            medication_contains: words('Medicines the client takes now, e.g. ["ibuprofen"]. For a kind of medicine, list the generic names.'),
            cause_contains: words('Words to look for in the description of how the accident happened. Give every wording a report could use, e.g. ice: ["ice", "icy", "frozen"].'),
            counsel_request: { type: 'array', items: { type: 'string', enum: COUNSEL_REQUESTS }, description: 'What the client\'s lawyer has asked for or is waiting for.' },
            therapy_sessions_min: { type: 'integer' }, therapy_sessions_max: { type: 'integer' },
            recovery_months_min: { type: 'integer' }, recovery_months_max: { type: 'integer' },
            has_document: { type: 'array', items: { type: 'string', enum: Object.keys(DOC_TYPE_LABELS) }, description: 'Only cases with all of these documents on file.' },
            lacks_document: { type: 'array', items: { type: 'string', enum: Object.keys(DOC_TYPE_LABELS) }, description: 'Only cases with none of these documents on file.' },
            client_name_contains: { type: 'string', description: 'Part of a client name, e.g. "Martinez".' },
            accident_date_from: { type: 'string', description: 'YYYY-MM-DD, inclusive' },
            accident_date_to: { type: 'string', description: 'YYYY-MM-DD, inclusive' },
            funding_amount_min: { type: 'number' },
            funding_amount_max: { type: 'number' },
          },
          additionalProperties: false,
        },
        aggregate: { type: 'string', enum: AGGREGATES, description: 'list = return the rows; count = how many; sum, avg, max and min are computed over `measure`.' },
        measure: { type: 'string', enum: Object.keys(MEASURES), description: 'What sum, avg, max, min and sort work on. Default funding_amount.' },
        group_by: { type: 'string', enum: GROUP_BY, description: 'Optional: count, total and average for each value of this field. client_name finds clients with more than one case.' },
        sort: { type: 'string', enum: ['none', 'highest', 'lowest'], description: 'Order the rows by `measure`, for "the five largest" or "the shortest".' },
        limit: { type: 'integer', minimum: 1, maximum: ROW_CAP, description: 'With sort: how many rows to return. Ties with the last one are included.' },
      },
      required: ['reason', 'filters', 'aggregate'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_case',
    description:
      'Fetch one case: its full structured record (client, accident date and type, injury, doctor, facility, surgery status, law firm, ' +
      'funding amount and status, case status) plus every document passage on file for it. Use when the question is about one named ' +
      'client or one case ID. Give case_id, or client_name (any part of the name). If several clients match, all are returned; ' +
      'above 5 you get one line per client instead, so ask which one is meant.',
    input_schema: {
      type: 'object',
      properties: {
        reason: REASON,
        case_id: CASE_ID,
        client_name: { type: 'string' },
      },
      required: ['reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_documents',
    description:
      'Semantic search over the text of case documents (incident reports, treatment notes, legal & funding memos, prognosis reports). ' +
      'Returns the most similar passages. Use for what the documents say that query_cases has no filter for: details of an incident, ' +
      'treatment or outlook, or wording. It only returns the closest passages, never all of them, so it cannot count, total or give a complete list (use query_cases for that). For one fact about many clients, use query_cases.',
    input_schema: {
      type: 'object',
      properties: {
        reason: REASON,
        query: { type: 'string', description: 'What to look for, in plain words.' },
        case_ids: { type: 'array', items: CASE_ID, description: 'Optional: only search these cases.' },
        top_k: { type: 'integer', minimum: 1, maximum: 20, description: 'Passages to return (default 6). Use 15 or more when looking for several clients.' },
      },
      required: ['reason', 'query'],
      additionalProperties: false,
    },
  },
];

// ---------- helpers ----------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const money = (n) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

// Sentence split that keeps "Dr. Raymond Chen" and "St. Mary's" intact.
export function sentences(text) {
  return text.split(/(?<!\b(?:Dr|St|Mr|Mrs|Ms|Jr|Sr|vs)\.)(?<=[.!?])\s+(?=[A-Z$])/).map((s) => s.trim()).filter(Boolean);
}

class ToolInputError extends Error {}

const factValue = (c, key) => c.doc_facts?.[key]?.value ?? null;
const showFact = (c, key) => { const f = c.doc_facts?.[key]; return f ? `, ${FACT_LABELS[key]}: ${[f.value].flat().join(' and ')} ("${f.quote}")` : ''; };
const startsWord = (list) => new RegExp(`\\b(?:${list.join('|')})`, 'i');
function cleanWords(value, key) {
  if (!Array.isArray(value)) throw new ToolInputError(`${key} must be an array of words`);
  const list = value.map((w) => String(w).replace(/[^\p{L}\p{N} -]/gu, '').trim().slice(0, 40)).filter(Boolean).slice(0, 12);
  if (!list.length) throw new ToolInputError(`${key} is empty`);
  return list;
}

function rowLine(c, withInjury, factKeys = []) {
  return `${c.case_id} — ${c.client_name} — ${c.accident_type}, ${c.case_status}, ${c.law_firm}, ` +
    `funding ${money(c.funding_amount)} (${c.funding_status}), surgery ${c.surgery_status}, ` +
    `${c.treating_doctor}, ${c.medical_facility}, accident ${c.accident_date}${withInjury ? `, injury: ${c.injury_description}` : ''}${factKeys.map((k) => showFact(c, k)).join('')}.`;
}

function recordBlocks(c) {
  return [
    `Case ID: ${c.case_id}`,
    `Client: ${c.client_name}`,
    `Accident: ${c.accident_type} on ${longDate(c.accident_date)} (${c.accident_date})`,
    `Injury: ${c.injury_description}`,
    `Treating doctor: ${c.treating_doctor}`,
    `Medical facility: ${c.medical_facility}`,
    `Surgery status: ${c.surgery_status}`,
    `Law firm: ${c.law_firm}`,
    `Funding amount: ${money(c.funding_amount)}`,
    `Funding status: ${c.funding_status}`,
    `Case status: ${c.case_status}`,
  ];
}

function docSource(ch, similarity) {
  const label = DOC_TYPE_LABELS[ch.doc_type] || ch.doc_type;
  return {
    id: `doc:${ch.id}`,
    kind: 'document',
    title: `${label} · ${ch.case_id} · ${ch.client_name}`,
    case_id: ch.case_id,
    client_name: ch.client_name,
    doc_type: ch.doc_type,
    doc_label: label,
    similarity: similarity ?? null,
    blocks: sentences(ch.chunk_text),
  };
}

// ---------- executors ----------
// Each returns { sources: [...], text?: string, step: {...} }.
// `sources` become search_result blocks; `text` is used when nothing matched.

export function makeExecutors({ supabase, embed, vocab }) {
  let queryCounter = 0;
  let caseCount = null;
  const countCases = async () => {
    if (caseCount !== null) return caseCount;
    const { count, error } = await supabase.from('cases').select('case_id', { count: 'exact', head: true });
    if (error) throw new Error(`cases count: ${error.message}`);
    return (caseCount = count);
  };

  async function query_cases(input) {
    const f = input.filters || {};
    if (!AGGREGATES.includes(input.aggregate)) throw new ToolInputError(`aggregate must be one of ${AGGREGATES.join(', ')}`);
    const groupBy = input.group_by && input.group_by !== 'none' ? input.group_by : null;
    if (groupBy && !GROUP_BY.includes(groupBy)) throw new ToolInputError(`group_by must be one of ${GROUP_BY.join(', ')}`);

    const measure = input.measure ?? 'funding_amount';
    const M = MEASURES[measure];
    if (!M) throw new ToolInputError(`measure must be one of ${Object.keys(MEASURES).join(', ')}`);
    const sort = input.sort && input.sort !== 'none' ? input.sort : null;
    if (sort && !['highest', 'lowest'].includes(sort)) throw new ToolInputError('sort must be highest or lowest');

    let q = supabase.from('cases').select('*', { count: 'exact' });
    const applied = [];
    for (const [field, allowed] of Object.entries(vocab)) {
      const vals = f[field];
      if (vals == null) continue;
      if (!Array.isArray(vals) || !vals.length) throw new ToolInputError(`${field} must be a non-empty array`);
      const bad = vals.filter((v) => !allowed.includes(v));
      if (bad.length) throw new ToolInputError(`${field}: unknown value(s) ${bad.join(', ')}. Allowed: ${allowed.join(' | ')}`);
      q = q.in(field, vals);
      applied.push(`${field} = ${vals.join(' or ')}`);
    }
    if (f.case_ids != null) {
      if (!Array.isArray(f.case_ids) || !f.case_ids.every((id) => /^HRF-\d{4}-\d{4}$/.test(id))) throw new ToolInputError('case_ids must be HRF-YYYY-NNNN ids');
      q = q.in('case_id', f.case_ids);
      applied.push(`case_id in ${f.case_ids.join(', ')}`);
    }
    if (f.client_name_contains != null) {
      const s = String(f.client_name_contains).replace(/[%_\\,()]/g, '').trim().slice(0, 60);
      if (!s) throw new ToolInputError('client_name_contains is empty');
      q = q.ilike('client_name', `%${s}%`);
      applied.push(`client name contains "${s}"`);
    }
    let injury = null;
    if (f.injury_contains != null) {
      const list = cleanWords(f.injury_contains, 'injury_contains');
      // Matched in code, at the start of a word: "hip" must not match "whiplash"
      injury = startsWord(list);
      applied.push(`injury mentions ${list.map((w) => `"${w}"`).join(' or ')}`);
    }
    for (const [key, col, op, label] of [
      ['accident_date_from', 'accident_date', 'gte', 'accident on/after'],
      ['accident_date_to', 'accident_date', 'lte', 'accident on/before'],
    ]) {
      if (f[key] == null) continue;
      if (!isDate(f[key])) throw new ToolInputError(`${key} must be YYYY-MM-DD`);
      q = q[op](col, f[key]);
      applied.push(`${label} ${f[key]}`);
    }
    for (const [key, op, label] of [['funding_amount_min', 'gte', '≥'], ['funding_amount_max', 'lte', '≤']]) {
      if (f[key] == null) continue;
      if (typeof f[key] !== 'number' || !Number.isFinite(f[key])) throw new ToolInputError(`${key} must be a number`);
      q = q[op]('funding_amount', f[key]);
      applied.push(`funding ${label} ${money(f[key])}`);
    }
    // Document facts are tested in code, on every row the filters above leave
    const factTests = [];
    const factKeys = new Set(FACT_LABELS[measure] ? [measure] : []);
    if (groupBy in FACT_LABELS) factKeys.add(groupBy);
    const byFact = (key, test, label) => { factKeys.add(key); factTests.push((r) => { const v = factValue(r, key); return v !== null && test(v); }); applied.push(label); };
    const enumList = (key, allowed) => {
      const vals = f[key];
      if (!Array.isArray(vals) || !vals.length || vals.some((v) => !allowed.includes(v))) throw new ToolInputError(`${key} must be a non-empty array of: ${allowed.join(' | ')}`);
      return vals;
    };
    for (const [key, allowed] of Object.entries(FACT_ENUMS)) {
      if (f[key] == null) continue;
      const vals = enumList(key, allowed);
      byFact(key, (v) => vals.includes(v), `${FACT_LABELS[key]} = ${vals.join(' or ')}`);
    }
    for (const [param, key] of Object.entries(FACT_WORDS)) {
      if (f[param] == null) continue;
      const list = cleanWords(f[param], param);
      const re = startsWord(list);
      const label = `${FACT_LABELS[key]} mentions ${list.map((w) => `"${w}"`).join(' or ')}`;
      if (key === 'cause') { factKeys.add(key); factTests.push((r) => { const c = r.doc_facts?.cause; return !!c && (re.test(c.value) || re.test(c.quote)); }); applied.push(label); }
      else byFact(key, (v) => [v].flat().some((x) => re.test(x)), label);
    }
    for (const key of FACT_RANGES) for (const [end, op, ok] of [['min', '≥', (v, n) => v >= n], ['max', '≤', (v, n) => v <= n]]) {
      const n = f[`${key}_${end}`];
      if (n == null) continue;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new ToolInputError(`${key}_${end} must be a number`);
      byFact(key, (v) => ok(v, n), `${FACT_LABELS[key]} ${op} ${n}`);
    }
    const needsDocs = f.has_document != null || f.lacks_document != null;
    for (const [param, ok, label] of [['has_document', (r, d) => r.doc_facts.doc_types.includes(d), 'has on file'], ['lacks_document', (r, d) => !r.doc_facts.doc_types.includes(d), 'does not have on file']]) {
      if (f[param] == null) continue;
      const vals = enumList(param, Object.keys(DOC_TYPE_LABELS));
      factTests.push((r) => vals.every((d) => ok(r, d)));
      applied.push(`${label}: ${vals.map((d) => DOC_TYPE_LABELS[d].toLowerCase()).join(', ')}`);
    }
    const KNOWN = [...Object.keys(vocab), ...Object.keys(FACT_ENUMS), ...Object.keys(FACT_WORDS), ...FACT_RANGES.flatMap((k) => [`${k}_min`, `${k}_max`]), 'has_document', 'lacks_document',
      'case_ids', 'injury_contains', 'client_name_contains', 'accident_date_from', 'accident_date_to', 'funding_amount_min', 'funding_amount_max'];
    const unknown = Object.keys(f).filter((k) => !KNOWN.includes(k));
    if (unknown.length) throw new ToolInputError(`unknown filter(s): ${unknown.join(', ')}`);

    const [{ data, count: fetched, error }, total] = await Promise.all([q.order('case_id'), countCases()]);
    if (error) throw new Error(`query_cases: ${error.message}`);
    // Supabase returns at most 1,000 rows: refuse to compute on a partial set
    if ((data || []).length !== fetched) throw new Error(`query_cases: got ${data?.length} of ${fetched} rows`);
    // Never report "no matches" because the documents were not read
    if ((factKeys.size || needsDocs) && (data || []).some((r) => !r.doc_facts)) throw new Error('query_cases: document facts are missing; run scripts/extract-facts.js and seed again');
    const rows = (data || []).filter((r) => (!injury || injury.test(r.injury_description)) && factTests.every((t) => t(r)))
      .map((r) => ({ ...r, funding_amount: Number(r.funding_amount) }));
    const count = rows.length;
    const line = (r) => rowLine(r, injury, [...factKeys]);
    const measured = (r) => (measure === 'funding_amount' ? r.funding_amount : factValue(r, measure));

    const filterText = applied.length ? applied.join('; ') : 'none (all cases)';
    const blocks = [`Filters: ${filterText}. Checked ${total} case records; ${count} matched.`];
    // Say how many files state the fact, so silence is not read as "no"
    const silent = [...factKeys].map((k) => [k, (data || []).filter((r) => factValue(r, k) === null).length]).filter(([, n]) => n);
    for (const [k, n] of silent) blocks.push(`${n} of ${data.length === total ? `all ${total}` : `the ${data.length}`} files checked for ${FACT_NAMES[k]} say nothing about it, so they are not counted.`);
    const stated = rows.filter((r) => measured(r) !== null);
    const over = stated.length === count ? `the ${count} matching cases` : `the ${stated.length} matching cases that state it`;
    const amounts = stated.map(measured);
    const total_ = amounts.reduce((s, n) => s + n, 0);
    const round = (n) => Math.round(n * 100) / 100;
    let aggregateValue = null;
    if (rows.length && input.aggregate === 'count') { aggregateValue = count; blocks.push(`Count of matching cases: ${count}.`); }
    else if (stated.length && input.aggregate === 'sum') { aggregateValue = total_; blocks.push(`${M.total} across ${over}: ${M.show(total_)}.`); }
    else if (stated.length && input.aggregate === 'avg') { aggregateValue = total_ / stated.length; blocks.push(`${M.average} across ${over}: ${M.show(round(aggregateValue))}.`); }
    else if (stated.length && ['max', 'min'].includes(input.aggregate)) {
      const m = Math[input.aggregate](...amounts); aggregateValue = m;
      const who = stated.filter((r) => measured(r) === m).map((r) => r.case_id);
      blocks.push(`${input.aggregate === 'max' ? M.highest : M.lowest} among ${over}: ${M.show(m)}, held by ${who.length} case(s): ${who.join(', ')}.`);
    }
    if (groupBy && rows.length) {
      const keysOf = (r) => (groupBy === 'accident_month' ? [String(r.accident_date).slice(0, 7)] : groupBy === 'accident_year' ? [String(r.accident_date).slice(0, 4)]
        : groupBy in FACT_LABELS ? [factValue(r, groupBy) ?? '(not stated in the documents)'].flat() : [r[groupBy]]);
      const groups = new Map();
      for (const r of rows) for (const k of keysOf(r)) groups.set(k, [...(groups.get(k) || []), r]);
      let entries = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0])));
      if (groupBy === 'client_name') {
        const all = entries.length;
        entries = entries.filter(([, g]) => g.length > 1);
        blocks.push(`${all} different client names across ${count} cases; ${entries.length} name(s) appear in more than one case.`);
      }
      const sumOf = (g) => g.reduce((s, r) => s + r.funding_amount, 0);
      for (const [k, g] of entries) {
        const vals = g.map(measured).filter((v) => v !== null);
        const extra = measure === 'funding_amount' || !vals.length ? '' : `, average ${M.name} ${M.show(round(vals.reduce((s, n) => s + n, 0) / vals.length))} over ${vals.length} ${vals.length === 1 ? 'case' : 'cases'}`;
        blocks.push(`${groupBy === 'accident_month' ? longDate(`${k}-01`).replace(' 1,', '') : k}: ${g.length} ${g.length === 1 ? 'case' : 'cases'}, total funding ${money(sumOf(g))}, average funding ${money(round(sumOf(g) / g.length))}${extra}` +
          `${groupBy === 'client_name' ? ` (${g.map((r) => r.case_id).join(', ')})` : ''}.`);
      }
    }
    let shown = rows.length > ROW_CAP ? rows.slice(0, ROW_SAMPLE) : rows;
    let rest = rows.slice(shown.length);
    if (sort && stated.length) {
      const sign = sort === 'highest' ? -1 : 1;
      const ranked = [...stated].sort((a, b) => sign * (measured(a) - measured(b)) || a.case_id.localeCompare(b.case_id));
      const n = Math.min(Number.isInteger(input.limit) && input.limit > 0 ? input.limit : ROW_SAMPLE, ranked.length);
      const tied = ranked.filter((r, i) => i < n || measured(r) === measured(ranked[n - 1]));
      shown = tied.slice(0, ROW_CAP);
      rest = [...ranked.slice(shown.length), ...rows.filter((r) => measured(r) === null)];
      blocks.push(`The ${n} ${sort} by ${M.name}, in order${tied.length > n ? `. ${tied.length} cases are listed because several tie at ${M.show(measured(ranked[n - 1]))}` : ''}${tied.length > shown.length ? ` (first ${shown.length} shown)` : ''}.`);
    } else if (rest.length) blocks.push(`Showing the first ${shown.length} of ${count} matching cases.`);
    for (const r of shown) blocks.push(line(r));

    queryCounter += 1;
    const source = {
      id: `query:${queryCounter}`,
      kind: 'query',
      title: `Case records query: ${filterText}`,
      blocks,
      row_case_ids: shown.map((r) => r.case_id),
      row_offset: blocks.length - shown.length,
      more_rows: rest.map(line), // for the page only, not sent to the model
    };
    return {
      sources: [source],
      text: rows.length ? null : `No cases match these filters (${filterText}). Checked ${total} case records.`,
      // shown: false = counted in the figures above, but the row itself did not reach the model
      retrieved: rows.map((r) => ({ case_id: r.case_id, text: line(r), shown: shown.includes(r) })),
      step: {
        filters: applied, group_by: groupBy,
        aggregate: `${input.aggregate}${['list', 'count'].includes(input.aggregate) ? '' : ` of ${M.name}`}${sort ? `, ${sort} ${M.name} first` : ''}`,
        records_checked: total, records_unit: 'case records', matched: count,
        aggregate_value: aggregateValue,
      },
    };
  }

  async function get_case(input) {
    if (!input.case_id && !input.client_name) throw new ToolInputError('give case_id or client_name');
    let q = supabase.from('cases').select('*', { count: 'exact' });
    const applied = [];
    if (input.case_id) {
      if (!/^HRF-\d{4}-\d{4}$/.test(input.case_id)) throw new ToolInputError('case_id must look like HRF-2024-0042');
      q = q.eq('case_id', input.case_id); applied.push(`case_id = ${input.case_id}`);
    } else {
      const s = String(input.client_name).replace(/[%_\\,()]/g, '').trim().slice(0, 60);
      if (!s) throw new ToolInputError('client_name is empty');
      q = q.ilike('client_name', `%${s}%`); applied.push(`client name contains "${s}"`);
    }
    const [{ data, error }, total] = await Promise.all([q.order('case_id'), countCases()]);
    if (error) throw new Error(`get_case: ${error.message}`);
    const cases = (data || []).map((r) => ({ ...r, funding_amount: Number(r.funding_amount) }));
    if (!cases.length) {
      return {
        sources: [], text: `No case matches ${applied[0]}. Checked ${total} case records.`, retrieved: [],
        step: { filters: applied, records_checked: total, records_unit: 'case records', matched: 0 },
      };
    }
    if (cases.length > 5) {
      queryCounter += 1;
      const shown = cases.slice(0, ROW_CAP);
      const blocks = [`${cases.length} clients match ${applied[0]}. Ask which one is meant.`, ...shown.map((c) => rowLine(c))];
      return {
        sources: [{ id: `query:${queryCounter}`, kind: 'query', title: `Clients matching: ${applied[0]}`, blocks, row_case_ids: shown.map((c) => c.case_id), row_offset: 1 }],
        text: null,
        retrieved: shown.map((c) => ({ case_id: c.case_id, text: rowLine(c) })),
        step: { filters: applied, records_checked: total, records_unit: 'case records', matched: cases.length, note: `${cases.length} clients matched` },
      };
    }
    const { data: chunks, error: chErr } = await supabase.from('case_documents')
      .select('id, case_id, client_name, doc_type, chunk_index, chunk_text')
      .in('case_id', cases.map((c) => c.case_id))
      .order('case_id').order('id');
    if (chErr) throw new Error(`get_case documents: ${chErr.message}`);
    const order = Object.keys(DOC_TYPE_LABELS);
    const sortedChunks = (chunks || []).sort((a, b) => a.case_id.localeCompare(b.case_id) ||
      order.indexOf(a.doc_type) - order.indexOf(b.doc_type) || a.chunk_index - b.chunk_index);

    const sources = [];
    for (const c of cases) {
      sources.push({ id: `case:${c.case_id}`, kind: 'record', title: `Case record · ${c.case_id} · ${c.client_name}`,
        case_id: c.case_id, client_name: c.client_name, blocks: recordBlocks(c) });
      for (const ch of sortedChunks.filter((x) => x.case_id === c.case_id)) sources.push(docSource(ch));
    }
    return {
      sources,
      text: null,
      retrieved: [
        ...cases.map((c) => ({ case_id: c.case_id, text: recordBlocks(c).join('\n') })),
        ...sortedChunks.map((ch) => ({ case_id: ch.case_id, text: ch.chunk_text })),
      ],
      step: {
        filters: applied, records_checked: total, records_unit: 'case records', matched: cases.length,
        passages: sortedChunks.length,
        note: cases.length > 1 ? `${cases.length} clients matched` : undefined,
      },
    };
  }

  async function search_documents(input) {
    const query = String(input.query || '').trim().slice(0, 500);
    if (!query) throw new ToolInputError('query is empty');
    const topK = Math.min(Math.max(Number.isInteger(input.top_k) ? input.top_k : 6, 1), 20);
    let caseIds = null;
    if (input.case_ids != null) {
      if (!Array.isArray(input.case_ids) || !input.case_ids.every((id) => /^HRF-\d{4}-\d{4}$/.test(id))) throw new ToolInputError('case_ids must be HRF-YYYY-NNNN ids');
      caseIds = input.case_ids.length ? input.case_ids : null;
    }
    const tEmbed = Date.now();
    const vector = await embed(query);
    const embedMs = Date.now() - tEmbed;
    const { data, error } = await supabase.rpc('search_chunks', { query_embedding: vector, match_count: topK, filter_case_ids: caseIds });
    if (error) throw new Error(`search_chunks: ${error.message}`);
    const rows = data || [];
    const compared = rows[0]?.total_compared ?? 0;
    return {
      sources: rows.map((r) => docSource(r, r.similarity)),
      text: rows.length ? null : 'No document passages found.',
      retrieved: rows.map((r) => ({ case_id: r.case_id, text: r.chunk_text })),
      step: {
        query, filters: caseIds ? [`case_id in ${caseIds.join(', ')}`] : [],
        records_checked: Number(compared), records_unit: 'document passages (exact search)', matched: rows.length,
        embed_ms: embedMs,
        chunks: rows.map((r) => ({ source: `doc:${r.id}`, case_id: r.case_id, client_name: r.client_name,
          doc_label: DOC_TYPE_LABELS[r.doc_type] || r.doc_type, similarity: Math.round(r.similarity * 1000) / 1000 })),
      },
    };
  }

  return { query_cases, get_case, search_documents };
}

export { ToolInputError };
