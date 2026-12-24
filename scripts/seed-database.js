// Loads scripts/cases.json into Supabase. Safe to re-run:
//   - cases are upserted by case_id
//   - chunks are upserted by (case_id, doc_type, chunk_index)
//   - a chunk is only re-embedded when its text changed (content_hash)
//   - rows that are no longer in cases.json are deleted
//
//   node scripts/seed-database.js            current chunking (one chunk per document,
//                                            with a case header embedded for context)
//   node scripts/seed-database.js --legacy   original chunking (whole narrative, ~250-word
//                                            chunks, no header) — used only for the baseline eval
//
// Never prints keys.

import 'dotenv/config';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import OpenAI from 'openai';
import { DOC_TYPE_LABELS } from '../lib/vocab.js';
import { redact } from '../lib/redact.js';

const here = dirname(fileURLToPath(import.meta.url));
const LEGACY = process.argv.includes('--legacy');

for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'OPENAI_API_KEY']) {
  if (!process.env[k]) { console.error(`Missing ${k} in .env`); process.exit(1); }
}
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Original sentence-packing chunker (kept verbatim for --legacy)
function chunkText(text, maxWords = 250) {
  const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    const combined = current ? current + ' ' + sentence.trim() : sentence.trim();
    if (combined.split(/\s+/).length > maxWords && current) {
      chunks.push(current.trim());
      current = sentence.trim();
    } else {
      current = combined;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);

function desiredChunks(cases) {
  const out = [];
  for (const c of cases) {
    const metadata = {
      accident_type: c.accident_type, law_firm: c.law_firm, treating_doctor: c.treating_doctor,
      surgery_status: c.surgery_status, funding_amount: c.funding_amount,
      funding_status: c.funding_status, case_status: c.case_status, medical_facility: c.medical_facility,
    };
    if (LEGACY) {
      chunkText(c.narrative).forEach((text, i) => out.push({
        case_id: c.case_id, client_name: c.client_name, doc_type: 'narrative', chunk_index: i,
        chunk_text: text, embed_text: text, metadata,
      }));
    } else {
      for (const d of c.documents) {
        const label = DOC_TYPE_LABELS[d.doc_type] || d.doc_type;
        chunkText(d.text, 120).forEach((text, i) => out.push({
          case_id: c.case_id, client_name: c.client_name, doc_type: d.doc_type, chunk_index: i,
          chunk_text: text,
          // Contextual header: the paragraph "The case is being handled by X" says nothing
          // about whose case it is, so the embedding gets the case id, client and doc type too.
          embed_text: `Case ${c.case_id} | Client: ${c.client_name} | ${label}\n${text}`,
          metadata: { ...metadata, doc_label: label },
        }));
      }
    }
  }
  for (const ch of out) ch.content_hash = sha(`${LEGACY ? 'legacy' : 'v2'}|${ch.embed_text}`);
  return out;
}

async function embedBatch(texts) {
  const res = await openai.embeddings.create({ model: 'text-embedding-3-small', input: texts });
  return res.data.map((d) => d.embedding);
}

async function fetchAll(table, columns) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(columns).range(from, from + 999);
    if (error) throw new Error(`${table} select: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function main() {
  const cases = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
  console.log(`Mode: ${LEGACY ? 'legacy (baseline)' : 'current'} — ${cases.length} cases`);

  // 1. cases table
  const caseRows = cases.map((c) => ({
    case_id: c.case_id, client_name: c.client_name, accident_date: c.accident_date,
    accident_type: c.accident_type, injury_description: c.injury_description,
    treating_doctor: c.treating_doctor, medical_facility: c.medical_facility,
    surgery_status: c.surgery_status, law_firm: c.law_firm, funding_amount: c.funding_amount,
    funding_status: c.funding_status, case_status: c.case_status, updated_at: new Date().toISOString(),
  }));
  let { error } = await supabase.from('cases').upsert(caseRows, { onConflict: 'case_id' });
  if (error) throw new Error(`cases upsert: ${error.message}`);
  const keepIds = new Set(cases.map((c) => c.case_id));
  const staleCases = (await fetchAll('cases', 'case_id')).map((r) => r.case_id).filter((id) => !keepIds.has(id));
  if (staleCases.length) {
    ({ error } = await supabase.from('cases').delete().in('case_id', staleCases));
    if (error) throw new Error(`cases delete: ${error.message}`);
  }
  console.log(`cases: ${caseRows.length} upserted, ${staleCases.length} removed`);

  // 2. chunks
  const want = desiredChunks(cases);
  const existing = await fetchAll('case_documents', 'id, case_id, doc_type, chunk_index, content_hash');
  const key = (r) => `${r.case_id}|${r.doc_type}|${r.chunk_index}`;
  const existingByKey = new Map(existing.map((r) => [key(r), r]));
  const wantKeys = new Set(want.map(key));

  const changed = want.filter((w) => existingByKey.get(key(w))?.content_hash !== w.content_hash);
  const stale = existing.filter((r) => !wantKeys.has(key(r)));

  // Delete stale rows first (includes rows from an older seeding with no doc_type)
  for (let i = 0; i < stale.length; i += 200) {
    ({ error } = await supabase.from('case_documents').delete().in('id', stale.slice(i, i + 200).map((r) => r.id)));
    if (error) throw new Error(`chunk delete: ${error.message}`);
  }

  for (let i = 0; i < changed.length; i += 100) {
    const batch = changed.slice(i, i + 100);
    const vectors = await embedBatch(batch.map((b) => b.embed_text));
    const rows = batch.map((b, j) => ({
      case_id: b.case_id, client_name: b.client_name, doc_type: b.doc_type, chunk_index: b.chunk_index,
      chunk_text: b.chunk_text, content_hash: b.content_hash, metadata: b.metadata, embedding: vectors[j],
    }));
    ({ error } = await supabase.from('case_documents').upsert(rows, { onConflict: 'case_id,doc_type,chunk_index' }));
    if (error) throw new Error(`chunk upsert: ${error.message}`);
    console.log(`embedded + upserted ${Math.min(i + 100, changed.length)}/${changed.length}`);
  }

  const { count } = await supabase.from('case_documents').select('id', { count: 'exact', head: true });
  console.log(`chunks: ${want.length} wanted, ${changed.length} (re)embedded, ${want.length - changed.length} unchanged, ${stale.length} removed, ${count} in table`);
}

main().catch((err) => { console.error('Seed failed:', redact(err.message)); process.exit(1); });
