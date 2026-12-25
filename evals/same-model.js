// Runs the original pipeline on the live site's model, so a before/after
// comparison differs only in design. The frozen file is not edited: its model
// calls are changed on the way out. Haiku thinks before it answers, so it gets
// the same effort and output limit as the new pipeline; the original limit of
// 1,024 tokens could cut its answers off.
// Used by: node evals/run.js --pipeline baseline --same-model

import { MODEL } from '../lib/pipeline.js';

const ORIGINAL = 'claude-sonnet-4-6';
const real = globalThis.fetch;
globalThis.fetch = (url, init) => {
  if (String(url).endsWith('/v1/messages') && typeof init?.body === 'string') {
    const params = JSON.parse(init.body);
    if (params.model === ORIGINAL) {
      const headers = new Headers(init.headers);
      headers.delete('content-length');
      return real(url, { ...init, headers, body: JSON.stringify({ ...params, model: MODEL, max_tokens: 6000, output_config: { effort: process.env.CLAUDE_EFFORT || 'low' } }) });
    }
  }
  return real(url, init);
};
