// The blind questions, with the evidence each one needs. See make-questions.js.
import { readFileSync } from 'fs';
import { FACT_QUESTIONS } from '../fact-questions.js';

const facts = new Map(FACT_QUESTIONS.map((q) => [q.id, q]));
export const BLIND_QUESTIONS = JSON.parse(readFileSync('evals/blind/questions.json', 'utf8')).map((q) => ({ ...q,
  ...(q.fact_set ? { evidence: facts.get(q.id).evidence } : q.doc_fact ? { evidence: (c) => [c.facts[q.doc_fact].text] } : q.by_case ? { evidence: (c) => [c.case_id] } : {}) }));
