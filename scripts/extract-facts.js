// Reads the documents of every case with a small model and saves the facts that
// exist only there (lib/facts.js) → scripts/extracted.json. Run before seeding.
// Only new or changed cases are read again.
//
//   node scripts/extract-facts.js [cases.json] [extracted.json]

import 'dotenv/config';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import Anthropic from '@anthropic-ai/sdk';
import { extractFacts, documentsHash } from '../lib/facts.js';
import { addUsage, totalCost } from '../lib/pricing.js';
import { redact } from '../lib/redact.js';

const here = dirname(fileURLToPath(import.meta.url));
const casesFile = process.argv[2] ?? join(here, 'cases.json');
const outFile = process.argv[3] ?? join(here, 'extracted.json');
const cases = JSON.parse(readFileSync(casesFile, 'utf8'));
const old = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : {};
const anthropic = new Anthropic({ maxRetries: 5 });

const usage = {};
const out = {};
const failed = [];
const unsettled = [];
const todo = cases.filter((c) => {
  if (old[c.case_id]?.hash !== documentsHash(c)) return true;
  out[c.case_id] = old[c.case_id];
  return false;
});
let next = 0;
await Promise.all(Array.from({ length: 40 }, async () => {
  while (next < todo.length) {
    const c = todo[next++];
    try {
      const r = await extractFacts(anthropic, c, (m, u) => addUsage(usage, m, u));
      out[c.case_id] = { hash: documentsHash(c), facts: r.facts };
      if (r.unsettled.length) unsettled.push(`${c.case_id}: ${r.unsettled.join(', ')}`);
    } catch (err) { failed.push(`${c.case_id}: ${redact(err.message)}`); }
  }
}));
const sorted = Object.fromEntries(cases.filter((c) => out[c.case_id]).map((c) => [c.case_id, out[c.case_id]]));
writeFileSync(outFile, `{\n${Object.entries(sorted).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
console.log(`${todo.length} cases read, ${cases.length - todo.length} unchanged, cost $${totalCost(usage).toFixed(4)}`);
if (unsettled.length) console.log(`left out because the readings disagree (check by hand):\n  ${unsettled.join('\n  ')}`);
if (failed.length) { console.error(`FAILED:\n  ${failed.join('\n  ')}`); process.exit(1); }
