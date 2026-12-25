// The three tools Claude can route to, and the code that runs them.
// Every tool result is returned as `search_result` blocks so Claude's
// citations point at the exact sentence or record line it used.
// No tool takes SQL: query_cases maps fixed, validated filters onto the
// Supabase query builder.

import {
  ACCIDENT_TYPES, LAW_FIRMS, DOCTORS, FACILITIES,
  SURGERY_STATUSES, FUNDING_STATUSES, CASE_STATUSES, DOC_TYPE_LABELS,
} from './vocab.js';

const REASON = { type: 'string', description: 'One short sentence, shown to the user: why this tool fits the question.' };
const CASE_ID = { type: 'string', pattern: '^HRF-\\d{4}-\\d{4}$' };
const ENUM_FILTERS = {
  accident_type: ACCIDENT_TYPES,
  law_firm: LAW_FIRMS,
  case_status: CASE_STATUSES,
  funding_status: FUNDING_STATUSES,
  surgery_status: SURGERY_STATUSES,
  treating_doctor: DOCTORS,
  medical_facility: FACILITIES,
};
const AGGREGATES = ['list', 'count', 'sum_funding', 'avg_funding', 'max_funding', 'min_funding'];
// Lists longer than ROW_CAP reach the model as a count plus a sample; the page
// still shows every matching row under the answer.
// Longer lists took over 10 seconds and could hit the output limit.
export const ROW_CAP = 25;
const ROW_SAMPLE = 10;
const GROUP_BY = ['none', ...Object.keys(ENUM_FILTERS)];

export const TOOL_DEFS = [
  {
    name: 'query_cases',
    description:
      'Run a fixed, structured query over ALL case records. Every record is checked, so counts, totals and lists are complete. ' +
      'Use for: how many, total/average/highest/lowest funding, "which cases/clients…", and any filter by law firm, case status, ' +
      'accident type, doctor, facility, surgery status, funding status, accident date, funding amount or kind of injury. ' +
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
            ...Object.fromEntries(Object.entries(ENUM_FILTERS).map(([k, values]) => [k, { type: 'array', items: { type: 'string', enum: values } }])),
            case_ids: { type: 'array', items: CASE_ID },
            injury_contains: { type: 'array', items: { type: 'string' }, maxItems: 12,
              description: 'Words to look for in the injury description; a case matches if any of them starts a word in it. Give the everyday word and the medical ones, e.g. neck: ["neck", "cervical", "whiplash"].' },
            client_name_contains: { type: 'string', description: 'Part of a client name, e.g. "Martinez".' },
            accident_date_from: { type: 'string', description: 'YYYY-MM-DD, inclusive' },
            accident_date_to: { type: 'string', description: 'YYYY-MM-DD, inclusive' },
            funding_amount_min: { type: 'number' },
            funding_amount_max: { type: 'number' },
          },
          additionalProperties: false,
        },
        aggregate: { type: 'string', enum: AGGREGATES, description: 'list = return the rows; the others also compute a number over the matching rows.' },
        group_by: { type: 'string', enum: GROUP_BY, description: 'Optional: break the count / funding total down by this field.' },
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
      'Returns the most similar passages. Use for what the documents say: how an incident happened, injuries, treatment, recovery, ' +
      'work limitations, or wording. It only returns the closest passages, never all of them, so it cannot count, total or give a complete list (use query_cases for that).',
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

function rowLine(c, withInjury) {
  return `${c.case_id} — ${c.client_name} — ${c.accident_type}, ${c.case_status}, ${c.law_firm}, ` +
    `funding ${money(c.funding_amount)} (${c.funding_status}), surgery ${c.surgery_status}, ` +
    `${c.treating_doctor}, ${c.medical_facility}, accident ${c.accident_date}${withInjury ? `, injury: ${c.injury_description}` : ''}.`;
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

export function makeExecutors({ supabase, embed }) {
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

    let q = supabase.from('cases').select('*', { count: 'exact' });
    const applied = [];
    for (const [field, allowed] of Object.entries(ENUM_FILTERS)) {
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
      if (!Array.isArray(f.injury_contains)) throw new ToolInputError('injury_contains must be an array of words');
      const words = f.injury_contains.map((w) => String(w).replace(/[^\p{L}\p{N} -]/gu, '').trim().slice(0, 40)).filter(Boolean).slice(0, 12);
      if (!words.length) throw new ToolInputError('injury_contains is empty');
      // Matched in code, at the start of a word: "hip" must not match "whiplash"
      injury = new RegExp(`\\b(?:${words.join('|')})`, 'i');
      applied.push(`injury mentions ${words.map((w) => `"${w}"`).join(' or ')}`);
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
    const unknown = Object.keys(f).filter((k) => !(k in ENUM_FILTERS) && !['case_ids', 'injury_contains', 'client_name_contains', 'accident_date_from', 'accident_date_to', 'funding_amount_min', 'funding_amount_max'].includes(k));
    if (unknown.length) throw new ToolInputError(`unknown filter(s): ${unknown.join(', ')}`);

    const [{ data, count: fetched, error }, total] = await Promise.all([q.order('case_id'), countCases()]);
    if (error) throw new Error(`query_cases: ${error.message}`);
    // Supabase returns at most 1,000 rows: refuse to compute on a partial set
    if ((data || []).length !== fetched) throw new Error(`query_cases: got ${data?.length} of ${fetched} rows`);
    const rows = (data || []).filter((r) => !injury || injury.test(r.injury_description)).map((r) => ({ ...r, funding_amount: Number(r.funding_amount) }));
    const count = rows.length;
    const line = (r) => rowLine(r, injury);

    const filterText = applied.length ? applied.join('; ') : 'none (all cases)';
    const blocks = [`Filters: ${filterText}. Checked ${total} case records; ${count} matched.`];
    const amounts = rows.map((r) => r.funding_amount);
    const totalFunding = amounts.reduce((s, n) => s + n, 0);
    let aggregateValue = null;
    if (rows.length) {
      switch (input.aggregate) {
        case 'count': aggregateValue = count; blocks.push(`Count of matching cases: ${count}.`); break;
        case 'sum_funding': aggregateValue = totalFunding; blocks.push(`Total funding (sum of funding amounts) across the ${count} matching cases: ${money(totalFunding)}.`); break;
        case 'avg_funding': aggregateValue = totalFunding / rows.length; blocks.push(`Average funding amount across the ${count} matching cases: ${money(Math.round(aggregateValue * 100) / 100)}.`); break;
        case 'max_funding': {
          const m = Math.max(...amounts); aggregateValue = m;
          const who = rows.filter((r) => r.funding_amount === m).map((r) => r.case_id);
          blocks.push(`Highest funding amount among the ${count} matching cases: ${money(m)}, held by ${who.length} case(s): ${who.join(', ')}.`); break;
        }
        case 'min_funding': {
          const m = Math.min(...amounts); aggregateValue = m;
          const who = rows.filter((r) => r.funding_amount === m).map((r) => r.case_id);
          blocks.push(`Lowest funding amount among the ${count} matching cases: ${money(m)}, held by ${who.length} case(s): ${who.join(', ')}.`); break;
        }
        default: break;
      }
    }
    if (groupBy && rows.length) {
      const groups = new Map();
      for (const r of rows) {
        const g = groups.get(r[groupBy]) || { n: 0, sum: 0 };
        g.n += 1; g.sum += r.funding_amount; groups.set(r[groupBy], g);
      }
      for (const [k, g] of [...groups.entries()].sort((a, b) => b[1].n - a[1].n || String(a[0]).localeCompare(String(b[0])))) {
        blocks.push(`${groupBy.replace(/_/g, ' ')} = ${k}: ${g.n} case(s), total funding ${money(g.sum)}.`);
      }
    }
    const shown = rows.length > ROW_CAP ? rows.slice(0, ROW_SAMPLE) : rows;
    const rest = rows.slice(shown.length);
    if (rest.length) blocks.push(`Showing the first ${shown.length} of ${count} matching cases.`);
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
      retrieved: rows.map((r, i) => ({ case_id: r.case_id, text: line(r), shown: i < shown.length })),
      step: {
        filters: applied, aggregate: input.aggregate, group_by: groupBy,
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
