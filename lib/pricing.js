// USD per million tokens (platform.claude.com/docs/en/about-claude/pricing,
// checked 2026-12-24). Cache writes are 1.25x input; cache reads are 5% of
// input on Opus 5.6 / Sonnet 5.6, 10% on older models.
const PRICES = {
  'claude-opus-5-6':   { in: 4,    out: 20,  cacheRead: 0.05 },
  'claude-opus-5-5':   { in: 4,    out: 20,  cacheRead: 0.05 },
  'claude-sonnet-5-6': { in: 2,    out: 10,  cacheRead: 0.05 },
  'claude-sonnet-4-6': { in: 3,    out: 15,  cacheRead: 0.1 },
  'claude-haiku-5-5':  { in: 0.10, out: 0.5, cacheRead: 0.1 },
  'claude-opus-4-8':   { in: 5,    out: 25,  cacheRead: 0.1 },
  'text-embedding-3-small': { in: 0.02, out: 0, cacheRead: 1 },
};
// Unknown model (for example a server-side fallback): price it like the most
// expensive model we use, so the spend cap errs on the safe side.
const FALLBACK = { in: 8, out: 40, cacheRead: 0.1 };

export function costOf(model, usage = {}) {
  const key = Object.keys(PRICES).find((k) => model === k || model?.startsWith(k + '-'));
  const p = key ? PRICES[key] : FALLBACK;
  const inTok = usage.input_tokens || 0;
  const outTok = usage.output_tokens || 0;
  const cw = usage.cache_creation_input_tokens || 0;
  const cr = usage.cache_read_input_tokens || 0;
  return (inTok * p.in + cw * p.in * 1.25 + cr * p.in * p.cacheRead + outTok * p.out) / 1e6;
}

// usageByModel: { [model]: usage }
export function totalCost(usageByModel) {
  return Object.entries(usageByModel).reduce((s, [m, u]) => s + costOf(m, u), 0);
}

export function addUsage(acc, model, u) {
  const a = (acc[model] ||= { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  a.input_tokens += u?.input_tokens || 0;
  a.output_tokens += u?.output_tokens || 0;
  a.cache_creation_input_tokens += u?.cache_creation_input_tokens || 0;
  a.cache_read_input_tokens += u?.cache_read_input_tokens || 0;
  return acc;
}
