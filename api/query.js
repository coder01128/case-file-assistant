// POST /api/query  { question: string, history?: [{ role, content }] }
// → { answer_blocks, answer_text, sources, cited, trace }
//
// Order of checks: CORS origin → method → input → rate limit → spend cap →
// pipeline. API keys stay server-side; nothing secret is ever logged.

import { answerQuestion } from '../lib/pipeline.js';
import {
  ALLOWED_ORIGINS, LIMITS, visitorKey, checkRateLimit, reserveSpend, settleSpend,
} from '../lib/guard.js';
import { redact } from '../lib/redact.js';

export default async function handler(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (origin) {
    if (!ALLOWED_ORIGINS.includes(origin)) return res.status(403).json({ error: 'Origin not allowed.' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { question, history } = req.body || {};
  if (typeof question !== 'string' || !question.trim()) return res.status(400).json({ error: 'Question is required.' });
  if (question.length > LIMITS.maxQuestionChars) {
    return res.status(400).json({ error: `Questions are limited to ${LIMITS.maxQuestionChars} characters.` });
  }
  if (history != null && (!Array.isArray(history) || history.length > 12 || JSON.stringify(history).length > 20000)) {
    return res.status(400).json({ error: 'History is too long.' });
  }

  let reserved = false;
  let cost = 0;
  const settle = async () => {
    if (!reserved) return;
    reserved = false; // once only
    await settleSpend(cost);
  };
  try {
    const limit = await checkRateLimit(visitorKey(req));
    if (!limit.allowed) {
      const retry = Math.max(1, Math.ceil((new Date(limit.reset_at) - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retry));
      return res.status(429).json({
        error: limit.scope === 'minute'
          ? `Too many questions in a minute. Try again in ${retry} seconds.`
          : 'Daily question limit reached for this visitor. Try again tomorrow.',
      });
    }

    const spend = await reserveSpend();
    if (!spend.allowed) {
      return res.status(429).json({ error: 'The demo has reached its daily spending cap. It resets at 00:00 UTC.' });
    }
    reserved = true;

    const result = await answerQuestion({ question: question.trim(), history: history || [] });
    cost = result.cost_usd;
    // Settle before replying: Vercel can freeze the function once the response is
    // sent, which left the full $0.25 reservation counted against the daily cap
    await settle();
    return res.status(200).json({
      answer_text: result.answer_text,
      answer_blocks: result.answer_blocks,
      sources: result.sources,
      cited: result.cited,
      trace: result.trace,
    });
  } catch (err) {
    console.error('Query pipeline error:', redact(err.message));
    cost = LIMITS.reserveUsd; // usage of a failed run is unknown: keep the full reservation
    await settle();
    // `code` is a stage + HTTP status only (e.g. "claude:401"), never a message
    return res.status(500).json({ error: 'Failed to process the question. Please try again.', code: err.code || 'server:error' });
  }
}
