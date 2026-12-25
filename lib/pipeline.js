// The question-answering pipeline: Claude routes each question to one or
// more tools (query_cases, get_case, search_documents), reads the results as
// citable search_result blocks, and answers with citations. Everything the
// "How this was answered" panel shows is recorded here as it happens.

import { createClient } from '@supabase/supabase-js';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { toolDefs, loadVocab, makeExecutors, ToolInputError } from './tools.js';
import { addUsage, totalCost } from './pricing.js';
import { redact } from './redact.js';
import { tidyBlocks } from './tidy.js';
import { CASE_STATUSES, FUNDING_STATUSES, SURGERY_STATUSES } from './vocab.js';

export const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const EFFORT = process.env.CLAUDE_EFFORT || 'low';
const MAX_MODEL_CALLS = 5;
const SUPPORTS_FALLBACKS = /^claude-(opus-5|sonnet-5|fable-5)/.test(MODEL);
const MAX_TOKENS = 6000;
const EMBED_MODEL = 'text-embedding-3-small';

// Tags a failure with where it happened and the upstream HTTP status, so a
// 500 can say "claude:401" without exposing any message or key.
export class StageError extends Error {
  constructor(stage, err) {
    super(`${stage}: ${err?.message ?? err}`);
    this.code = `${stage}:${err?.status ?? 'error'}`;
  }
}
const tagged = (stage, fn) => fn().catch((err) => { throw err instanceof StageError ? err : new StageError(stage, err); });

// Evals can swap in a local copy of the database (evals/local-db.js)
export function setSupabase(supabase) { clients = { ...getClients(), supabase }; }

let clients;
function getClients() {
  if (!clients) {
    clients = {
      supabase: createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } }),
      openai: new OpenAI({ apiKey: process.env.OPENAI_API_KEY }),
      anthropic: new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }),
    };
  }
  return clients;
}

// The values in the records (firms, doctors ...) are read from the database and
// kept for ten minutes, so new case files need no code change.
let vocabCache = null;
async function getVocab(supabase) {
  if (vocabCache?.supabase !== supabase || Date.now() - vocabCache.at > 600_000) {
    vocabCache = { supabase, at: Date.now(), vocab: await loadVocab(supabase) };
  }
  return vocabCache.vocab;
}

const systemPrompt = (vocab) => `You answer questions about a library of case files held by a personal injury funding company. The data is synthetic (a demo), and every fact must come from your tools, never from memory.

What the files contain. Each case has a structured record with exactly these fields: case ID, client name, accident date, accident type (${vocab.accident_type.join(', ')}), injury description, treating doctor, medical facility, surgery status (${SURGERY_STATUSES.join(', ')}), law firm (${vocab.law_firm.join(', ')}), funding amount (US dollars), funding status (${FUNDING_STATUSES.join(', ')}) and case status (${CASE_STATUSES.join(', ')}). Each case also has 2 to 5 short documents: incident report, treatment notes, and sometimes a follow-up visit note, a legal & funding memo and a prognosis report. The documents do not always repeat the record fields; the record is authoritative. Some facts are only in the documents: how the accident happened, the client's job, medication, therapy sessions, work status, expected recovery time and what the lawyer has asked for. They were read from every document in advance, so query_cases can filter, count and average them over all cases. Nothing else is on file: no contact details, judges, settlement amounts, opposing parties or court dates.

Choosing tools:
- Counting, totals, averages, highest or lowest, "which cases" or any filter across cases: query_cases. It checks every record, so its numbers are complete. Use its computed totals rather than adding numbers yourself.
- Which clients have a kind of injury (neck, knee, burns): query_cases with injury_contains, giving the everyday word and the medical terms.
- How many or which clients are off work, have a certain job or medicine, had a certain kind of accident ("fell on ice"), are waiting for something from their lawyer, or have a certain document on file: query_cases, which has a filter for each.
- "The five largest", "the shortest": query_cases with sort and limit. Which firm, doctor, month or job has the most or the highest average: group_by. Clients with more than one case: group_by client_name.
- One named client or one case ID: get_case.
- Anything else the documents say: search_documents, or get_case when the client is known. It returns the closest passages, not all of them: when you list clients found this way, say these are the closest matches and there may be more.
Call several tools if needed. Keep each tool's "reason" to one plain sentence.

Answering:
- Base every statement on tool results and cite it. An answer with no citation is a failure, also for one-line answers and follow-ups: call a tool again if you need something to cite.
  - A count, total, average, highest or lowest: cite the result line that states that number ("Count of matching cases", "Total funding", "Average funding amount", or "… matched").
  - A list of cases: cite each case's own line, for every case in the list.
  - A fact from a document: cite the sentence that states the fact, not a neighbouring one.
- Be brief: one to four sentences, or a short "- " list. In a list, give each case's ID, client and only the detail the question asks about; do not copy whole result lines. Plain text, no markdown headings or tables.
- When a result says "Showing the first 10 of N matching cases", give the exact number N first and cite that line for it, list only the cases shown, and say the full list is under Sources. Never present the sample as complete. Without that line you have every matching case: list them all, however many there are.
- When not every file states a fact, answer with the count found and add in one short clause how many files say nothing about it.
- Count what the user named, not its neighbours: "hip" is not the pelvis or thigh, "forearm" is not the wrist. If a word could still be read two ways, say in one clause what you counted.
- Always name case IDs (like HRF-2024-0042) next to clients.
- If the files do not hold the answer, say so plainly first ("The case files don't contain …"). If no case or client matches, say that first ("There is no client named …", "There is no case …"). Then say what is on file if it helps. Never offer a different field as if it answered the question.
- If a name matches more than one client, list them and ask which one is meant.
- Earlier turns of the conversation are context for follow-up questions ("she", "that case", "those"). Re-check facts with tools instead of trusting earlier answers. If an earlier answer listed only the first 10 of N cases, "those" means all N: run query_cases with the same filters plus the new condition, and answer for all N, not for the 10 that were listed.`;

function validateHistory(history) {
  if (!Array.isArray(history)) return [];
  const out = [];
  for (const h of history.slice(-6)) {
    if (!h || (h.role !== 'user' && h.role !== 'assistant') || typeof h.content !== 'string') continue;
    const content = h.content.trim().slice(0, 2000);
    if (!content) continue;
    if (out.length && out.at(-1).role === h.role) out[out.length - 1] = { role: h.role, content };
    else out.push({ role: h.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (out.length && out.at(-1).role === 'user') out.pop();
  return out;
}

// After a sampled list, "how many of those ..." must cover every matching case
const SAMPLED = /\bfirst (?:10|ten)\b/i;
const SAMPLE_NOTE = '\n\n(Note: my list above showed only the first 10. "Those" and "these" refer to every matching case, not just the 10 shown. The answer must lead with the figure for every matching case.)';

export async function answerQuestion({ question, history = [] }) {
  const t0 = Date.now();
  const { supabase, openai, anthropic } = getClients();
  const usage = {};
  const embed = async (text) => {
    const r = await tagged('embeddings', () => openai.embeddings.create({ model: EMBED_MODEL, input: text }));
    addUsage(usage, EMBED_MODEL, { input_tokens: r.usage?.total_tokens ?? 0 });
    return r.data[0].embedding;
  };
  const vocab = await tagged('database', () => getVocab(supabase));
  const tools = toolDefs(vocab);
  const system = systemPrompt(vocab);
  const exec = makeExecutors({ supabase, embed, vocab });

  const past = validateHistory(history);
  const messages = [...past.map((h) => (h.role === 'assistant' && SAMPLED.test(h.content) ? { ...h, content: h.content + SAMPLE_NOTE } : h)), { role: 'user', content: question }];
  const steps = [];
  const calls = [];
  const sources = new Map();
  const retrieved = [];
  let final = null;

  for (let i = 0; i < MAX_MODEL_CALLS; i++) {
    const last = i === MAX_MODEL_CALLS - 1;
    const tc = Date.now();
    const res = await tagged('claude', () => anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      // One cache breakpoint: tools + system prompt, identical for every question and
      // re-read by the answer call. Tool results are not cached: most questions take two
      // calls, so nothing would read them back and the 1.25x write price would be wasted.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools,
      tool_choice: last ? { type: 'none' } : { type: 'auto' },
      messages,
      output_config: { effort: EFFORT },
      // Server-side refusal fallback: only the 5.x models accept it
      ...(SUPPORTS_FALLBACKS ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    }));
    addUsage(usage, res.model, res.usage);
    calls.push({ model: res.model, stop_reason: res.stop_reason, ms: Date.now() - tc,
      input_tokens: res.usage?.input_tokens, output_tokens: res.usage?.output_tokens,
      cache_read_tokens: res.usage?.cache_read_input_tokens || 0 });

    if (res.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: res.content }); continue; }
    if (res.stop_reason !== 'tool_use') { final = res; break; }

    messages.push({ role: 'assistant', content: res.content });
    const uses = res.content.filter((b) => b.type === 'tool_use');
    const results = await Promise.all(uses.map(async (u) => {
      const ts = Date.now();
      const step = { tool: u.name, reason: String(u.input?.reason || '').slice(0, 300), input: { ...u.input } };
      delete step.input.reason;
      try {
        const fn = exec[u.name];
        if (!fn) throw new ToolInputError(`unknown tool ${u.name}`);
        const out = await fn(u.input || {});
        Object.assign(step, out.step, { ms: Date.now() - ts, ok: true });
        steps.push(step);
        for (const s of out.sources) sources.set(s.id, s);
        retrieved.push(...out.retrieved);
        const content = out.sources.length
          ? out.sources.map((s) => ({
            type: 'search_result', source: s.id, title: s.title,
            content: s.blocks.map((t) => ({ type: 'text', text: t })),
            citations: { enabled: true },
          }))
          : [{ type: 'text', text: out.text || 'No results.' }];
        return { type: 'tool_result', tool_use_id: u.id, content };
      } catch (err) {
        const msg = err instanceof ToolInputError ? `Invalid input: ${err.message}` : 'The tool failed; try a different approach.';
        if (!(err instanceof ToolInputError)) console.error(`tool ${u.name} failed:`, redact(err.message));
        Object.assign(step, { ms: Date.now() - ts, ok: false, error: msg });
        steps.push(step);
        return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: msg };
      }
    }));
    messages.push({ role: 'user', content: results });
  }

  // Build the answer from text blocks, keeping each block's citations
  let blocks = [];
  if (final && final.stop_reason !== 'refusal') {
    for (const b of final.content) {
      if (b.type !== 'text') continue;
      blocks.push({
        text: b.text,
        citations: (b.citations || [])
          .filter((c) => c.type === 'search_result_location' && sources.has(c.source))
          .map((c) => ({ source: c.source, start: c.start_block_index, end: c.end_block_index, cited_text: c.cited_text })),
      });
    }
  }
  const rawText = blocks.map((b) => b.text).join('');
  blocks = tidyBlocks(blocks, sources);
  if (final?.stop_reason === 'max_tokens') blocks.push({ text: '\n\n(This answer was cut short because it got too long. Try a narrower question.)', citations: [] });
  if (!blocks.length) {
    blocks.push({ text: final?.stop_reason === 'refusal'
      ? 'The model declined to answer this question.'
      : 'Sorry — no answer was produced. Please try rephrasing.', citations: [] });
  }
  const answerText = blocks.map((b) => b.text).join('');
  const citedIds = new Set(blocks.flatMap((b) => b.citations.map((c) => c.source)));

  const cost = totalCost(usage);
  return {
    answer_text: answerText,
    raw_text: rawText, // before tidyBlocks; for evals only, the API does not return it
    answer_blocks: blocks,
    sources: [...sources.values()].map((s) => ({ ...s, cited: citedIds.has(s.id) })),
    cited: citedIds.size > 0,
    retrieved,
    trace: {
      steps,
      model_calls: calls,
      model: MODEL,
      served_by: [...new Set(calls.map((c) => c.model))],
      effort: EFFORT,
      history_turns: past.length,
      total_ms: Date.now() - t0,
      cost_usd: Math.round(cost * 100000) / 100000,
    },
    usage,
    cost_usd: cost,
    ms: Date.now() - t0,
  };
}
