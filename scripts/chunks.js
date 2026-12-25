// Turns case files into the passages that are embedded and searched. Used by
// seed-database.js and by the evals' local database copy.

import { createHash } from 'crypto';
import { DOC_TYPE_LABELS } from '../lib/vocab.js';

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

export function desiredChunks(cases, LEGACY = false) {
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
