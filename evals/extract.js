// Reads what an answer PRESENTS as its result: the cases it says match, and
// the figure it gives. The extractor sees only the question and the answer,
// never the expected result, so it cannot mark an answer right or wrong.
// The comparison with the expected result is plain code in grade.js.
//
// Why: the first list grader failed any answer that named another case as
// context ("the next longest is ..."), and the first number grader passed any
// answer with the expected number anywhere in it. Checked by
// evals/validate-grader.js.

import Anthropic from '@anthropic-ai/sdk';
import { CASES } from './questions.js';
import { addUsage } from '../lib/pricing.js';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 5 });
export const EXTRACT_MODEL = 'claude-haiku-5-5';

const SCHEMA = {
  type: 'object',
  properties: {
    result_cases: { type: 'array', items: { type: 'string' },
      description: 'Case IDs (or client names if no ID is given) the answer presents as matching the question.' },
    context_cases: { type: 'array', items: { type: 'string' },
      description: 'Every other case the answer mentions: runners-up, exclusions, contrasts, comparisons.' },
    figure: { type: ['number', 'null'],
      description: 'The one number the answer gives in reply to the question, written out: "$25k" is 25000, "25 cases" is 25. 0 if it says there are none. null if it gives no such number.' },
  },
  required: ['result_cases', 'context_cases', 'figure'],
  additionalProperties: false,
};

const PROMPT = (question, answer) => `Read an assistant's answer to a question about case files and report what the answer claims. Do not judge whether it is right, and do not work anything out yourself: report only what the answer says.

<question>
${question}
</question>

<answer>
${answer}
</answer>

- result_cases: the cases the answer says satisfy the question. For a "how many" or "what total" question, the cases it says were counted, if it lists them.
- context_cases: cases it mentions for any other reason, for example "the next highest is X", "X is excluded because", "the others are still pending".
- If the answer says no case matches, result_cases is empty and figure is 0.
- figure: the number that answers the question. Ignore dates, case IDs and numbers that only describe individual cases.`;

const nameToId = new Map(CASES.map((c) => [c.client_name.toLowerCase(), c.case_id]));
function toIds(items) {
  const out = new Set();
  for (const s of items) {
    const id = s.match(/HRF-\d{4}-\d{4}/)?.[0]
      ?? [...nameToId].find(([n]) => s.toLowerCase().includes(n))?.[1];
    out.add(id ?? s); // keep an unknown case as it is: it must count as an extra
  }
  return [...out];
}

export async function extractClaims(question, answer, usageAcc = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await anthropic.messages.create({
      model: EXTRACT_MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: PROMPT(question, answer) }],
    });
    addUsage(usageAcc, res.model, res.usage);
    const txt = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    try {
      if (res.stop_reason !== 'end_turn') throw new Error(`stop_reason ${res.stop_reason}`);
      const j = JSON.parse(txt);
      return { cases: toIds(j.result_cases), context: toIds(j.context_cases), figure: j.figure };
    } catch (err) {
      if (attempt >= 1) throw new Error(`claim extraction failed: ${err.message}`);
    }
  }
}
