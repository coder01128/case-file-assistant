// Haiku often states a fact in its own words and then repeats the source line
// it cites: "Her doctor is Dr. Raymond Chen. Treating doctor: Dr. Raymond Chen."
// This drops the repeated line and moves its citations to the sentence before.
// It only removes text that is copied exactly from a record or query line AND
// whose value the same paragraph has already stated, so no fact is lost.

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.;,]+$/, '');
// The source line would complete an unfinished sentence ("The record lists ..."): keep it
const UNFINISHED = /(?:[,:;(—-]|\b(?:a|an|the|is|are|was|as|at|by|of|on|in|to|for|and|or|with|that|lists?|shows?|says|states|stating|reads|record|file))\s*$/i;

function alreadyStated(line, before) {
  const said = norm(before);
  const row = line.match(/^(HRF-\d{4}-\d{4}) — /);
  if (row) return false; // rows hold many facts; never drop one
  const summary = line.match(/^(?:Count of|Total funding|Average funding|Highest funding|Lowest funding)[^:]*: (\$?[\d,.]*\d)(.*)$/);
  if (summary) {
    const [, figure, rest] = summary;
    const ids = rest.match(/HRF-\d{4}-\d{4}/g) || [];
    const forms = [figure, ...(WORDS[Number(figure)] ? [WORDS[Number(figure)]] : [])].map((f) => f.replace(/[$.]/g, '\\$&'));
    return new RegExp(`(?<![\\w$,.-])(?:${forms.join('|')})(?![\\w-]|[.,]\\d)`, 'i').test(said) && ids.every((id) => before.includes(id));
  }
  if (/^Filters: /.test(line)) return true; // how the query ran; the panel shows it
  const field = line.match(/^[A-Z][a-z ]+(?:ID)?: (.+)$/);
  if (!field) return false;
  const value = norm(field[1]);
  const accident = value.match(/^(.+) on (\w+ \d+, \d{4}) \(/);
  return accident ? said.includes(accident[1]) && said.includes(accident[2]) : said.includes(value);
}

export function tidyBlocks(blocks, sources) {
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const lines = b.citations.flatMap((c) => {
      const s = sources.get(c.source);
      return s && s.kind !== 'document' ? s.blocks.slice(c.start, c.end) : [];
    });
    const before = out.map((x) => x.text).join('').split('\n').at(-1);
    const next = blocks[i + 1]?.text ?? '';
    const copied = lines.length > 0 && norm(b.text) === norm(lines.join(' '));
    if (copied && out.length && before.trim() && !UNFINISHED.test(before) && /^(?:$|\.?\s*$|\.?\s+[A-Z-]|\s*\n)/.test(next)
      && lines.every((l) => alreadyStated(l, before))) {
      // A blank block between the sentence and the copy: attach to the sentence itself
      const moved = [];
      while (out.length > 1 && !out.at(-1).text.trim()) moved.unshift(...out.pop().citations);
      const prev = out.at(-1);
      const text = prev.text.trimEnd();
      out[out.length - 1] = {
        text: /[.!?]$/.test(text) || /^\./.test(next) ? text : `${text}.`,
        citations: [...prev.citations, ...moved, ...b.citations],
      };
      // A full stop left over from the dropped line would double up
      if (/[.!?]$/.test(text) && /^\./.test(next)) blocks[i + 1] = { ...blocks[i + 1], text: next.slice(1) };
      continue;
    }
    out.push(b);
  }
  return out;
}
