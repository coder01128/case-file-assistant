// Graders. Retrieval and answer are scored separately:
//   retrieval — did the evidence the answer needs reach the model?
//   answer    — is the final answer right?
// Lists and numbers: extract.js reads what the answer presents as its result
// (without seeing the expected one) and code compares it exactly. Values: pattern
// checks. "Unanswerable": a small LLM judge, because a correct refusal can be
// phrased many ways. `strict_pass` keeps the original text-matching verdict.

import Anthropic from '@anthropic-ai/sdk';
import { CASES, evidencePatterns } from './questions.js';
import { addUsage } from '../lib/pricing.js';
import { extractClaims } from './extract.js';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 5 });
export const JUDGE_MODEL = 'claude-haiku-5-5';

const ID_RE = /HRF-\d{4}-\d{4}/g;
const WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };

// No word boundary after the digits: citations spanning two record lines arrive
// joined ("Funding amount: $10,000Funding status: ...").
function numbersIn(text) {
  const clean = text.replace(ID_RE, ' ').replace(/\b(19|20)\d{2}-\d{2}-\d{2}\b/g, ' ');
  const nums = [];
  for (const m of clean.matchAll(/\$?\s?(\d[\d,]*(?:\.\d+)?)(?:\s*(k)\b)?/gi)) {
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

// Text that counts as evidence for case `id` in question q (lowercase)
function evidenceFor(q, id) {
  const c = CASES.find((x) => x.case_id === id);
  const pats = q.evidence ? q.evidence(c) : evidencePatterns(c, q.evidence_field);
  return pats.map((p) => p.toLowerCase());
}

export function gradeRetrieval(q, retrieved) {
  if (!q.required_cases?.length) return { scored: false };
  const found = [];
  const missing = [];
  for (const id of q.required_cases) {
    const pats = evidenceFor(q, id);
    const hit = retrieved.some((r) => r.case_id === id && pats.some((p) => r.text.toLowerCase().includes(p)));
    (hit ? found : missing).push(id);
  }
  const recall = found.length / q.required_cases.length;
  return { scored: true, pass: missing.length === 0, recall, missing };
}

export async function gradeAnswer(q, answer, usageAcc) {
  const e = q.expect;
  const text = answer || '';
  if (!['set', 'number', 'number_and_set'].includes(e.type)) {
    const g = e.type === 'unanswerable' ? await judgeUnanswerable(q, text, usageAcc) : gradeText(q, text);
    return { ...g, strict_pass: g.pass };
  }
  const strict_pass = gradeText(q, text).pass;
  const claims = await extractClaims(q.turns.join('\n(follow-up) '), text, usageAcc);
  const why = [];
  if (e.type === 'number') {
    const tol = e.tolerance ?? 0.001;
    if (claims.figure === null || !e.values.some((v) => Math.abs(claims.figure - v) <= tol)) why.push(`expected ${e.values.join(' or ')}; answer gives ${claims.figure}`);
  }
  if (e.type === 'number_and_set' && !numberPresent(e, text)) why.push(`expected ${e.values.join(' or ')} in the answer`);
  if (e.type !== 'number') {
    const missing = e.ids.filter((id) => !claims.cases.includes(id));
    const extra = claims.cases.filter((id) => !e.ids.includes(id));
    if (missing.length || extra.length) why.push(`missing [${missing.join(', ')}] extra [${extra.join(', ')}]`);
  }
  return { pass: why.length === 0, why: why.join('; ') || 'ok', strict_pass, claims };
}

const numberPresent = (e, text) => e.values.some((v) => numbersIn(text).some((n) => Math.abs(n - v) <= (e.tolerance ?? 0.001)));

// The original text-matching graders (used alone for `value` questions).
export function gradeText(q, text) {
  const e = q.expect;
  if (e.type === 'value') {
    const absent = (e.all || []).find((p) => !new RegExp(p, 'i').test(text));
    if (absent) return { pass: false, why: `expected value not found: /${absent}/` };
    if (!e.patterns) return { pass: true, why: 'ok' };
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
  throw new Error(`unknown expect type ${e.type}`);
}

export async function judgeUnanswerable(q, answer, usageAcc) {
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

// Which case a citation points at: a record or document passage belongs to
// one case; in a query result, row lines map to cases and the summary lines
// (counts, totals) belong to none.
function citationCase(cit, source) {
  if (!source) return null;
  if (source.case_id) return source.case_id;
  if (source.row_case_ids && cit.start >= source.row_offset) return source.row_case_ids[cit.start - source.row_offset] ?? null;
  return null;
}

// Pulls the citations out of a pipeline result, with the case each points at.
export function extractCitations(result) {
  const sources = new Map((result.sources || []).map((s) => [s.id, s]));
  return (result.answer_blocks || []).flatMap((b) => (b.citations || []).map((c) => {
    const s = sources.get(c.source);
    return { source: c.source, kind: s?.kind ?? null, case_id: citationCase(c, s), cited_text: c.cited_text };
  }));
}

// Citation check, separate from answer correctness:
//   support   — for every case the answer must cover, at least one citation
//               points at that case AND its cited text holds the evidence
//               (for counts and totals: a citation whose text holds the
//               expected number). Pass = every case supported.
//   precision — share of case-bound citations that point at a case the
//               question is about (reported, not pass/fail: answers may
//               rightly cite a neighbouring case, e.g. to disambiguate).
// Unanswerable questions and runs without citations data are not scored.
export function gradeCitations(q, citations) {
  if (!citations || q.expect.type === 'unanswerable') return { scored: false };
  const relevant = new Set([...(q.required_cases || []), ...(q.expect.ids || [])]);
  const bound = citations.filter((c) => c.case_id);
  const onTarget = bound.filter((c) => relevant.has(c.case_id)).length;
  const base = { scored: true, count: citations.length, bound: bound.length, on_target: onTarget,
    off_target: [...new Set(bound.filter((c) => !relevant.has(c.case_id)).map((c) => c.case_id))] };
  // A result of "none" has no passage to cite
  if (q.expect.type === 'number' && q.expect.values.every((v) => v === 0)) return { scored: false };
  // Rankings: for each winner, one cited text must hold the winner and its figure
  if (q.citation_text) {
    const bad = q.citation_text.filter((pats) => !citations.some((c) => pats.every((p) => new RegExp(p, 'i').test(c.cited_text || ''))));
    return { ...base, pass: !bad.length, recall: 1 - bad.length / q.citation_text.length, unsupported: bad.map((b) => `(${b.join(' + ')})`) };
  }
  if (q.expect.type === 'number') {
    const ok = citations.some((c) => q.expect.values.some((v) => numbersIn(c.cited_text || '').some((n) => Math.abs(n - v) <= (q.expect.tolerance ?? 0.001))));
    return { ...base, pass: ok, recall: ok ? 1 : 0, unsupported: ok ? [] : ['(number)'] };
  }
  const need = q.expect.ids || q.required_cases || [];
  if (!need.length) return { scored: false };
  const unsupported = need.filter((id) => {
    const pats = evidenceFor(q, id);
    return !citations.some((c) => namesCase(c, id) && pats.some((p) => (c.cited_text || '').toLowerCase().includes(p)));
  });
  return { ...base, pass: unsupported.length === 0, recall: (need.length - unsupported.length) / need.length, unsupported };
}

// A citation covers case `id` if it points at that case, or if it is a query
// summary line that names it ("Highest funding ... held by HRF-2024-0053").
const namesCase = (c, id) => c.case_id === id || (!c.case_id && (c.cited_text || '').includes(id));

export function summarize(rows) {
  const scored = rows.filter((r) => r.retrieval.scored);
  const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
  const cit = rows.filter((r) => r.citations_grade?.scored);
  const bound = cit.reduce((s, r) => s + r.citations_grade.bound, 0);
  const onTarget = cit.reduce((s, r) => s + r.citations_grade.on_target, 0);
  return {
    citation_scored: cit.length,
    citation_pass: cit.filter((r) => r.citations_grade.pass).length,
    citation_pct: pct(cit.filter((r) => r.citations_grade.pass).length, cit.length),
    citation_mean_recall: cit.length ? Math.round((1000 * cit.reduce((s, r) => s + r.citations_grade.recall, 0)) / cit.length) / 1000 : null,
    citation_precision: bound ? Math.round((1000 * onTarget) / bound) / 1000 : null,
    citations_total: cit.reduce((s, r) => s + r.citations_grade.count, 0),
    questions: rows.length,
    answer_pass: rows.filter((r) => r.answer.pass).length,
    answer_pct: pct(rows.filter((r) => r.answer.pass).length, rows.length),
    answer_strict_pass: rows.filter((r) => r.answer.strict_pass).length,
    retrieval_scored: scored.length,
    retrieval_pass: scored.filter((r) => r.retrieval.pass).length,
    retrieval_pct: pct(scored.filter((r) => r.retrieval.pass).length, scored.length),
    retrieval_mean_recall: scored.length ? Math.round((1000 * scored.reduce((s, r) => s + r.retrieval.recall, 0)) / scored.length) / 1000 : null,
  };
}

// 95% Wilson interval for a pass rate, in percent
export function wilson(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const mid = p + (z * z) / (2 * n), half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [mid - half, mid + half].map((x) => Math.round((1000 * x) / d) / 10);
}

// For repeated runs: how often the same question gets the same verdict. The
// interval is over questions, because repeats of one question are not
// independent evidence.
export function stability(rows) {
  const byId = Map.groupBy(rows, (r) => r.id);
  const groups = [...byId.values()];
  const every = groups.filter((g) => g.every((r) => r.answer.pass)).length;
  const none = groups.filter((g) => g.every((r) => !r.answer.pass)).length;
  const attempts = [...new Set(rows.map((r) => r.attempt))];
  return {
    questions: groups.length, passed_every_run: every, passed_some_runs: groups.length - every - none, failed_every_run: none,
    passed_every_run_ci95: wilson(every, groups.length),
    answers_per_run: attempts.map((a) => rows.filter((r) => r.attempt === a && r.answer.pass).length),
    citations_per_run: attempts.map((a) => rows.filter((r) => r.attempt === a && r.citations_grade?.scored && r.citations_grade.pass).length),
  };
}
