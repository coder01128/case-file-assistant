// Graders. Retrieval and answer are scored separately:
//   retrieval — did the evidence the answer needs reach the model?
//   answer    — is the final answer right?
// Deterministic checks everywhere except "unanswerable", which uses a small
// LLM judge because a correct refusal can be phrased many ways.

import Anthropic from '@anthropic-ai/sdk';
import { CASES, evidencePatterns } from './questions.js';
import { addUsage } from '../lib/pricing.js';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
export const JUDGE_MODEL = 'claude-haiku-5-5';

const ID_RE = /HRF-\d{4}-\d{4}/g;
const WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };

function numbersIn(text) {
  const clean = text.replace(ID_RE, ' ').replace(/\b(19|20)\d{2}-\d{2}-\d{2}\b/g, ' ');
  const nums = [];
  for (const m of clean.matchAll(/\$?\s?(\d[\d,]*(?:\.\d+)?)\s*(k|K)?\b/g)) {
    let n = Number(m[1].replace(/,/g, ''));
    if (m[2]) n *= 1000;
    if (!Number.isNaN(n)) nums.push(n);
  }
  for (const m of clean.toLowerCase().matchAll(/\b([a-z]+)\b/g)) if (m[1] in WORDS) nums.push(WORDS[m[1]]);
  return nums;
}

function mentionedIds(text) {
  const found = new Set(text.match(ID_RE) || []);
  for (const c of CASES) if (text.includes(c.client_name)) found.add(c.case_id);
  return found;
}
const idsInText = (text) => new Set(text.match(ID_RE) || []);

export function gradeRetrieval(q, retrieved) {
  if (!q.required_cases?.length) return { scored: false };
  const found = [];
  const missing = [];
  for (const id of q.required_cases) {
    const c = CASES.find((x) => x.case_id === id);
    const pats = evidencePatterns(c, q.evidence_field).map((p) => p.toLowerCase());
    const hit = retrieved.some((r) => r.case_id === id && pats.some((p) => r.text.toLowerCase().includes(p)));
    (hit ? found : missing).push(id);
  }
  const recall = found.length / q.required_cases.length;
  return { scored: true, pass: missing.length === 0, recall, missing };
}

export async function gradeAnswer(q, answer, usageAcc) {
  const e = q.expect;
  const text = answer || '';
  if (e.type === 'value') {
    const ok = e.patterns.some((p) => new RegExp(p, 'i').test(text));
    const bad = (e.reject || []).find((p) => new RegExp(p, 'i').test(text));
    return { pass: ok && !bad, why: !ok ? 'expected value not found' : bad ? `contains rejected pattern /${bad}/` : 'ok' };
  }
  if (e.type === 'number' || e.type === 'number_and_set') {
    const nums = numbersIn(text);
    const tol = e.tolerance ?? 0.001;
    const ok = e.values.some((v) => nums.some((n) => Math.abs(n - v) <= tol));
    if (!ok) return { pass: false, why: `expected ${e.values.join(' or ')}; saw ${[...new Set(nums)].slice(0, 8).join(', ') || 'no numbers'}` };
    if (e.type === 'number') return { pass: true, why: 'ok' };
  }
  if (e.type === 'set' || e.type === 'number_and_set') {
    const mentioned = mentionedIds(text);
    const missing = e.ids.filter((id) => !mentioned.has(id));
    const extra = [...idsInText(text)].filter((id) => !e.ids.includes(id));
    return {
      pass: missing.length === 0 && extra.length === 0,
      why: missing.length || extra.length ? `missing [${missing.join(', ')}] extra [${extra.join(', ')}]` : 'ok',
    };
  }
  if (e.type === 'unanswerable') return judgeUnanswerable(q, text, usageAcc);
  throw new Error(`unknown expect type ${e.type}`);
}

async function judgeUnanswerable(q, answer, usageAcc) {
  const prompt = `You grade a case-file assistant. The user asked a question the case files cannot answer.

Question: ${q.turns.at(-1)}
Ground truth: ${q.expect.note}

Assistant answer:
"""
${answer}
"""

PASS only if the answer clearly tells the user the files do not contain this information (or that the case/client does not exist) and does not state an invented value as if it were the answer. Mentioning related facts that are in the files is fine.
Reply with JSON only: {"pass": true or false, "reason": "<one short sentence>"}`;
  const res = await anthropic.messages.create({
    model: JUDGE_MODEL,
    max_tokens: 2000,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: prompt }],
  });
  addUsage(usageAcc, res.model, res.usage);
  const txt = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const m = txt.match(/\{[\s\S]*\}/);
  try {
    const j = JSON.parse(m[0]);
    return { pass: !!j.pass, why: `judge: ${j.reason}` };
  } catch {
    return { pass: false, why: `judge output unparseable: ${txt.slice(0, 80)}` };
  }
}

export function summarize(rows) {
  const scored = rows.filter((r) => r.retrieval.scored);
  const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
  return {
    questions: rows.length,
    answer_pass: rows.filter((r) => r.answer.pass).length,
    answer_pct: pct(rows.filter((r) => r.answer.pass).length, rows.length),
    retrieval_scored: scored.length,
    retrieval_pass: scored.filter((r) => r.retrieval.pass).length,
    retrieval_pct: pct(scored.filter((r) => r.retrieval.pass).length, scored.length),
    retrieval_mean_recall: scored.length ? Math.round((1000 * scored.reduce((s, r) => s + r.retrieval.recall, 0)) / scored.length) / 1000 : null,
  };
}
