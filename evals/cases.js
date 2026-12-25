// The case files an eval runs on: scripts/cases.json, or the blind library with
// `--set blind` (evals/blind/).

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf('--set');
export const BLIND = i > -1 && process.argv[i + 1] === 'blind';
const dir = BLIND ? join(here, 'blind') : join(here, '..', 'scripts');
export const CASES = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8'));
export const EXTRACTED = JSON.parse(readFileSync(join(dir, 'extracted.json'), 'utf8'));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };

// How a field's value must appear in retrieved text for it to count as evidence
export function evidencePatterns(c, field) {
  const v = c[field];
  switch (field) {
    case 'funding_amount': return [`$${v.toLocaleString('en-US')}`, String(v)];
    case 'accident_date': return [longDate(v), v];
    case 'treating_doctor': return [v, v.replace('Dr. ', '')];
    case 'surgery_status':
      return v === 'completed' ? ['underwent surgery', 'surgery: completed', 'surgery_status: completed', 'surgery status: completed', 'surgery completed']
        : v === 'scheduled' ? ['has been scheduled', 'surgery: scheduled', 'surgery_status: scheduled', 'surgery status: scheduled', 'surgery scheduled']
          : ['not required'];
    default: return [String(v)];
  }
}
