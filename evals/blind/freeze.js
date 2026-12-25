// Fingerprint of everything that produces answers. Taken before the blind files
// were written, and checked again when the blind test runs.
//   node evals/blind/freeze.js          check   |   --save   record
import { createHash } from 'crypto';
import { readFileSync, writeFileSync, readdirSync } from 'fs';
export function fingerprint() {
  const files = readdirSync('lib').filter((f) => f.endsWith('.js')).sort().map((f) => `lib/${f}`);
  const h = createHash('sha256');
  for (const f of [...files, 'scripts/chunks.js']) h.update(f + '\n' + readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
  return h.digest('hex');
}
if (process.argv[1]?.endsWith('freeze.js')) {
  const F = 'evals/blind/frozen.json';
  if (process.argv.includes('--save')) writeFileSync(F, JSON.stringify({ frozen_at: new Date().toISOString(), sha256: fingerprint() }, null, 2) + '\n');
  const saved = JSON.parse(readFileSync(F, 'utf8'));
  console.log(saved.sha256 === fingerprint() ? `unchanged since ${saved.frozen_at}` : 'CHANGED since the freeze');
}
