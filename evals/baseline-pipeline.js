// The ORIGINAL pipeline (api/query.js at commit 55bd68d), unchanged in logic,
// wrapped as a function so the eval runner can replay it. Do not "fix" this
// file: it exists to measure where we started.
//   - embed question → match_documents(threshold 0.3, top 5) → dedupe by case
//   - prompt with chunk text only (no structured fields), no history
//   - claude-sonnet-4-6, max_tokens 1024
// Run it after `node scripts/seed-database.js --legacy` so the chunks match
// the original chunking as well.

import { createClient } from '@supabase/supabase-js';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';

let supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Only addition: lets the runner use a local copy of the database
export function setSupabase(client) { supabase = client; }

export const BASELINE_MODEL = 'claude-sonnet-4-6';

// `history` is accepted for interface parity and ignored: the original had no follow-ups.
export async function answerQuestion({ question }) {
  const t0 = Date.now();
  const embeddingResponse = await openai.embeddings.create({
    model: 'text-embedding-3-small',
    input: question.trim(),
  });
  const queryEmbedding = embeddingResponse.data[0].embedding;

  const { data: chunks, error: matchError } = await supabase.rpc('match_documents', {
    query_embedding: queryEmbedding,
    match_threshold: 0.3,
    match_count: 5,
  });
  if (matchError) throw new Error(`Supabase match error: ${matchError.message}`);

  const seen = new Map();
  for (const c of chunks || []) {
    if (!seen.has(c.case_id) || c.similarity > seen.get(c.case_id).similarity) seen.set(c.case_id, c);
  }
  const dedupedChunks = [...seen.values()];
  const hasResults = dedupedChunks.length > 0;

  const contextBlock = hasResults
    ? dedupedChunks
        .map((c) => `--- CASE FILE EXCERPT ---\nCase ID: ${c.case_id}\nClient: ${c.client_name}\nContent: ${c.chunk_text}\n---`)
        .join('\n\n')
    : '(No matching case file excerpts were found for this query.)';

  const systemPrompt = `You are a case file assistant for a personal injury funding company. Answer the user's question using ONLY the case file excerpts provided below. Cite the case ID (e.g. HRF-2024-0042) for every claim. If the provided excerpts do not contain enough information to answer, say so — do not guess or use outside knowledge. If the question asks for numerical aggregation, show your working.

${contextBlock}`;

  const message = await anthropic.messages.create({
    model: BASELINE_MODEL,
    max_tokens: 1024,
    system: systemPrompt,
    messages: [{ role: 'user', content: question.trim() }],
  });

  const answer = message.content.find((b) => b.type === 'text')?.text ?? '';
  return {
    answer_text: answer,
    retrieved: dedupedChunks.map((c) => ({ case_id: c.case_id, text: c.chunk_text, similarity: c.similarity })),
    usage: {
      [message.model]: message.usage,
      'text-embedding-3-small': { input_tokens: embeddingResponse.usage?.total_tokens ?? 0, output_tokens: 0 },
    },
    ms: Date.now() - t0,
    trace: { tool: 'vector search (fixed)', chunks: dedupedChunks.length },
  };
}
