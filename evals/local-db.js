// A local stand-in for Supabase, so evals can run on new case files without
// touching the live database: node evals/run.js --db local
// Holds the same rows and passages the seeder would write, and supports only
// the calls lib/tools.js and the baseline make. Embeddings are real (OpenAI)
// and cached in evals/.cache/ by content hash.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import OpenAI from 'openai';
import { CASES, EXTRACTED } from './cases.js';
import { caseRow } from '../scripts/case-row.js';
import { desiredChunks } from '../scripts/chunks.js';

const cacheDir = join(dirname(fileURLToPath(import.meta.url)), '.cache');

async function embedAll(chunks) {
  const file = join(cacheDir, 'embeddings.json');
  const cache = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const todo = chunks.filter((c) => !cache[c.content_hash]);
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  for (let i = 0; i < todo.length; i += 200) {
    const batch = todo.slice(i, i + 200);
    const res = await openai.embeddings.create({ model: 'text-embedding-3-small', input: batch.map((c) => c.embed_text) });
    res.data.forEach((d, j) => { cache[batch[j].content_hash] = Buffer.from(Float32Array.from(d.embedding).buffer).toString('base64'); });
  }
  if (todo.length) { mkdirSync(cacheDir, { recursive: true }); writeFileSync(file, JSON.stringify(cache)); }
  return chunks.map((c) => { const b = Buffer.from(cache[c.content_hash], 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); });
}

class Query {
  constructor(rows) { this.rows = rows; this.keys = []; }
  select(_cols, opts = {}) { this.head = opts.head; return this; }
  where(fn) { this.rows = this.rows.filter(fn); return this; }
  eq(k, v) { return this.where((r) => r[k] === v); }
  in(k, vs) { return this.where((r) => vs.includes(r[k])); }
  gte(k, v) { return this.where((r) => r[k] >= v); }
  lte(k, v) { return this.where((r) => r[k] <= v); }
  ilike(k, p) { const s = p.replace(/^%|%$/g, '').toLowerCase(); return this.where((r) => r[k].toLowerCase().includes(s)); }
  order(k) { this.keys.push(k); return this; }
  then(ok, bad) {
    const rows = [...this.rows].sort((a, b) => { for (const k of this.keys) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1; return 0; });
    return Promise.resolve({ data: this.head ? null : rows.map((r) => ({ ...r })), count: rows.length, error: null }).then(ok, bad);
  }
}

export async function localSupabase({ legacy = false } = {}) {
  const chunks = desiredChunks(CASES, legacy);
  // Only what the seeder writes: the generator's `facts` never reach the tools
  const cases = CASES.map((c) => caseRow(c, EXTRACTED[c.case_id]));
  const vectors = await embedAll(chunks);
  const docs = chunks.map(({ embed_text, ...c }, i) => ({ ...c, id: i + 1 }));
  // Exact cosine search; OpenAI vectors have length 1, so the dot product is the cosine
  const nearest = (q, keep) => docs.map((d, i) => ({ d, i })).filter(({ d }) => keep(d))
    .map(({ d, i }) => { let s = 0; const v = vectors[i]; for (let j = 0; j < v.length; j++) s += v[j] * q[j]; return { ...d, similarity: s }; })
    .sort((a, b) => b.similarity - a.similarity);
  return {
    from: (table) => new Query({ cases, case_documents: docs }[table]),
    rpc: async (fn, a) => {
      if (fn === 'search_chunks') {
        const all = nearest(a.query_embedding, (d) => !a.filter_case_ids || a.filter_case_ids.includes(d.case_id));
        return { data: all.slice(0, a.match_count).map((r) => ({ ...r, total_compared: all.length })), error: null };
      }
      if (fn === 'match_documents') return { data: nearest(a.query_embedding, () => true).filter((r) => r.similarity > a.match_threshold).slice(0, a.match_count), error: null };
      return { data: null, error: { message: `local-db: no function ${fn}` } };
    },
  };
}
