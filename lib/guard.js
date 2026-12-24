// Abuse controls stored in Supabase: per-visitor rate limits and a daily
// spend cap. Visitor IPs are hashed (salted SHA-256) and never stored raw.

import { createHash } from 'crypto';
import { createClient } from '@supabase/supabase-js';

export const LIMITS = {
  perMinute: Number(process.env.RATE_LIMIT_PER_MINUTE || 6),
  perDay: Number(process.env.RATE_LIMIT_PER_DAY || 60),
  dailyCapUsd: Number(process.env.DAILY_SPEND_CAP_USD || 3),
  // Reserved before each request, then replaced by the real cost. Upper bound
  // of one request if CLAUDE_MODEL is set to claude-opus-5-6: 5 model calls
  // with ~8k input and 4k output tokens each would be ~$0.56. Typical on the
  // default claude-haiku-5-5 is about $0.001.
  reserveUsd: 0.25,
  maxQuestionChars: 500,
};

export const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://case-file-assistant.vercel.app')
  .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);

let sb;
const supabase = () => (sb ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } }));

export function visitorKey(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
  const salt = process.env.RATE_LIMIT_SALT || 'case-file-assistant';
  return createHash('sha256').update(`${salt}|${ip}`).digest('hex').slice(0, 32);
}

export async function checkRateLimit(key) {
  const [minute, day] = await Promise.all([
    supabase().rpc('hit_rate_limit', { p_bucket: `min:${key}`, p_window_seconds: 60, p_limit: LIMITS.perMinute }),
    supabase().rpc('hit_rate_limit', { p_bucket: `day:${key}`, p_window_seconds: 86400, p_limit: LIMITS.perDay }),
  ]);
  if (minute.error || day.error) throw new Error(`rate limit: ${(minute.error || day.error).message}`);
  const m = minute.data[0];
  const d = day.data[0];
  if (!m.allowed) return { allowed: false, scope: 'minute', reset_at: m.reset_at };
  if (!d.allowed) return { allowed: false, scope: 'day', reset_at: d.reset_at };
  return { allowed: true };
}

export async function reserveSpend() {
  const { data, error } = await supabase().rpc('reserve_spend', { p_estimate: LIMITS.reserveUsd, p_cap: LIMITS.dailyCapUsd });
  if (error) throw new Error(`reserve spend: ${error.message}`);
  return data[0];
}

export async function settleSpend(actualUsd) {
  const { error } = await supabase().rpc('adjust_spend', { p_delta: actualUsd - LIMITS.reserveUsd });
  if (error) console.error('adjust spend failed:', error.message);
}
