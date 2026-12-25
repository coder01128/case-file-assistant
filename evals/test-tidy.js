// Offline test for lib/tidy.js (no API calls):  node evals/test-tidy.js
import assert from 'assert/strict';
import { tidyBlocks } from '../lib/tidy.js';

const ROW = 'HRF-2024-0071 — Ashley Robinson — dog bite, in litigation, Whitfield Injury Law, funding $5,000 (approved).';
const sources = new Map([
  ['r', { kind: 'record', blocks: ['Treating doctor: Dr. Raymond Chen', 'Law firm: Morgan Legal Group', 'Accident: dog bite on July 7, 2023 (2023-07-07)', 'Funding status: disbursed'] }],
  ['q', { kind: 'query', blocks: ['Count of matching cases: 3.', 'Total funding (sum of funding amounts) across the 3 matching cases: $60,000.', ROW,
    'Lowest funding amount among the 4 matching cases: $5,000, held by 1 case(s): HRF-2024-0071.'] }],
  ['c', { kind: 'query', blocks: ['Filters: case_status = settled. Checked 30 case records; 9 matched.', 'Count of matching cases: 9.',
    'Filters: treating_doctor = Dr. Elena Vasquez. Checked 30 case records; 0 matched.'] }],
  ['d', { kind: 'document', blocks: ['The client has been unable to return to work.'] }],
]);
const own = (text) => ({ text, citations: [] });
const cite = (source, i, text) => ({ text: text ?? sources.get(source).blocks[i], citations: [{ source, start: i, end: i + 1 }] });
const cases = [
  ['record line repeated at the end', [own('Her doctor is Dr. Raymond Chen. '), cite('r', 0)], 'Her doctor is Dr. Raymond Chen.', 1],
  ['no full stop before the copy', [own('Her doctor is Dr. Raymond Chen '), cite('r', 0), own('. He practises in town.')], 'Her doctor is Dr. Raymond Chen. He practises in town.', 1],
  ['copy followed by a new sentence', [own('The firm is Morgan Legal Group. '), cite('r', 1), own(' The case is active.')], 'The firm is Morgan Legal Group. The case is active.', 1],
  ['count in words', [own('Three accidents happened. '), cite('q', 0)], 'Three accidents happened.', 1],
  ['total', [own('They total $60,000. '), cite('q', 1)], 'They total $60,000.', 1],
  ['lowest, case named', [own('The lowest is $5,000, for Ashley Robinson (HRF-2024-0071). '), cite('q', 3)], 'The lowest is $5,000, for Ashley Robinson (HRF-2024-0071).', 1],
  ['blank block before the copy', [cite('q', 0, 'They total $60,000 across 3 cases.'), own(' '), cite('q', 1)], 'They total $60,000 across 3 cases.', 2],
  ['records checked, then count', [own('Nine cases are settled. '), cite('c', 0, 'Checked 30 case records; 9 matched.'), own(' '), cite('c', 1)], 'Nine cases are settled.', 2],
  ['records checked and count in one block', [own('Nine cases are settled. '), { text: 'Checked 30 case records; 9 matched. Count of matching cases: 9.', citations: [{ source: 'c', start: 0, end: 2 }] }], 'Nine cases are settled.', 1],
  ['records checked, none matched', [own("The files don't contain any. "), cite('c', 2, 'Checked 30 case records; 0 matched.')], "The files don't contain any.", 1],
  ['whole query line', [own('Nine cases are settled. '), cite('c', 0)], 'Nine cases are settled.', 1],
  ['list item names the case, then copies the row', [own('- HRF-2024-0071, Ashley Robinson '), cite('q', 2)], '- HRF-2024-0071, Ashley Robinson — dog bite, in litigation, Whitfield Injury Law, funding $5,000 (approved).'],
  ['same, inside brackets', [own('- HRF-2024-0071, Ashley Robinson: bitten ('), cite('q', 2), own(')')], '- HRF-2024-0071, Ashley Robinson: bitten (dog bite, in litigation, Whitfield Injury Law, funding $5,000 (approved).)'],
  ['only ID and name copied', [own('- HRF-2024-0071, Ashley Robinson'), cite('q', 2, 'HRF-2024-0071 — Ashley Robinson'), own('\n- next')], '- HRF-2024-0071, Ashley Robinson\n- next'],
  ['copy starts just after the name', [own('- HRF-2024-0071, Ashley Robinson '), cite('q', 2, 'dog bite, in litigation, Whitfield Injury Law')], '- HRF-2024-0071, Ashley Robinson — dog bite, in litigation, Whitfield Injury Law'],
  // must be left alone
  ['count completes a sentence', [own('Three cases match. The total of 3 comes from '), cite('q', 0)], null],
  ['row after a finished sentence that names the case', [own('The lowest is Ashley Robinson (HRF-2024-0071). '), cite('q', 2)], null],
  ['row after another case is named', [own('- HRF-2024-0071, Ashley Robinson, then HRF-2024-0072 '), cite('q', 2)], null],
  ['row of another case', [own('- HRF-2024-0072, Daniel Martin '), cite('q', 2)], null],
  ['row completes a sentence', [own('Ashley Robinson (HRF-2024-0071) is listed as '), cite('q', 2)], null],
  ['sentence left hanging', [own('No case fits. The query uncovered '), cite('c', 2, 'Checked 30 case records; 0 matched.')], null],
  ['whole query line, sentence left hanging', [own('No case fits. The query ran '), cite('c', 2)], null],
  ['records checked, number not stated', [own('The average is $9,000. '), cite('c', 0, 'Checked 30 case records; 9 matched.')], null],
  ['records checked completes a sentence', [own('No case fits. The filter returned '), cite('c', 2, 'Checked 30 case records; 0 matched.')], null],
  ['value not stated before', [own('Here is what is on file. '), cite('r', 0)], null],
  ['wrong count before', [own('There were 13 accidents. '), cite('q', 0)], null],
  ['lowest, case not named', [own('The lowest is $5,000. '), cite('q', 3)], null],
  ['line completes a sentence', [own('Dr. Raymond Chen treats her; the record lists '), cite('r', 0)], null],
  ['date worded differently', [own('It was a dog bite on the seventh of July. '), cite('r', 2)], null],
  ['row in a list', [own('Three cases:\n- '), cite('q', 2)], null],
  ['row after a sentence', [own('It is HRF-2024-0071. '), cite('q', 2)], null],
  ['own words, cited', [own('Her doctor is '), cite('r', 0, 'Dr. Raymond Chen'), own('.')], null],
  ['document sentence', [own('The client has been unable to return to work. '), cite('d', 0)], null],
];
for (const [name, blocks, want, cites] of cases) {
  const before = blocks.map((b) => b.text).join('');
  const total = blocks.flatMap((b) => b.citations).length;
  const out = tidyBlocks(blocks, sources);
  assert.equal(out.map((b) => b.text).join(''), want ?? before, name);
  assert.equal(out.flatMap((b) => b.citations).length, total, `${name}: citation lost`);
  if (cites) assert.equal(out[0].citations.length, cites, `${name}: citation not moved`);
}
console.log(`tidy: ${cases.length} cases ok`);
