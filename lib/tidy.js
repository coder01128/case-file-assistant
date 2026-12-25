// Haiku often states a fact in its own words and then repeats the source line
// it cites: "Her doctor is Dr. Raymond Chen. Treating doctor: Dr. Raymond Chen."
// This drops the repeated line and moves its citations to the sentence before.
// It only removes text that is copied exactly from a record or query line AND
// whose value the same paragraph has already stated, so no fact is lost.

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.;,]+$/, '');
// The source line would complete an unfinished sentence ("The record lists ..."): keep it
const UNFINISHED = /(?:[,:;(—-]|\b(?:a|an|the|is|are|was|as|at|by|from|of|on|in|to|for|and|or|with|that|lists?|shows?|says|states|stating|reads|returned|matched|found|record|file))\s*$/i;

// The figure appears on its own in the text, as digits or as a word
function saysNumber(said, figure) {
  const word = WORDS[Number(figure)];
  const forms = [figure, ...(word ? [word] : [])].map((x) => x.replace(/[$.]/g, '\\$&'));
  return new RegExp(`(?<![\\w$,.-])(?:${forms.join('|')})(?![\\w-]|[.,]\\d)`, 'i').test(said);
}

function alreadyStated(line, before) {
  const said = norm(before);
  const row = line.match(/^(HRF-\d{4}-\d{4}) — /);
  if (row) return false; // rows hold many facts; never drop one
  const summary = line.match(/^(?:Count of|Total |Average |Highest |Lowest |Longest |Shortest |Most |Fewest )[^:]*: (\$?[\d,.]*\d)(.*)$/);
  if (summary) {
    const [, figure, rest] = summary;
    const ids = rest.match(/HRF-\d{4}-\d{4}/g) || [];
    return saysNumber(said, figure) && ids.every((id) => before.includes(id));
  }
  // How the query ran; the panel shows it. After a full stop it can always go
  if (/^Filters: /.test(line) && /[.!?]$/.test(before.trimEnd())) return true;
  const checked = line.match(/^(?:Filters: .*)?Checked \d+ case records; (\d+) matched\.?$/);
  if (checked) {
    const n = checked[1];
    return saysNumber(said, n) || (n === '1' && /\bsingle\b/.test(said)) || (n === '0' && /\b(?:no|none|not)\b|n['’]t\b/.test(said));
  }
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
    // No full stop yet: the unfinished sentence itself must state the fact, or dropping the copy would break it
    const said = /[.!?]$/.test(before.trimEnd()) ? before : before.split(/(?<!\b(?:Dr|St)\.)(?<=[.!?])\s+/).at(-1);
    const next = blocks[i + 1]?.text ?? '';
    // The query line is "Filters: ... Checked 30 case records; 9 matched."; often only its second half is copied
    const short = lines.map((l) => l.replace(/^Filters: .*(?=Checked \d+ case records;)/, ''));
    const copy = lines.length > 0 && [lines, short].find((ls) => norm(b.text) === norm(ls.join(' ')));
    if (copy && out.length && before.trim() && !UNFINISHED.test(before) && /^(?:$|\.?\s*$|\.?\s+[A-Z-]|\s*\n)/.test(next)
      && copy.every((l) => alreadyStated(l, said))) {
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
    // "HRF-2024-0019, Robert Williams HRF-2024-0019 — Robert Williams — truck accident, ...":
    // the line already names the case, so keep only what the copied row adds
    const row = lines.length && b.text.match(/^\s*(HRF-\d{4}-\d{4}) — ([^—]+?)(?: — ([^]*))?$/);
    // Only right after that case is named: not after a finished sentence or another case
    const since = row && before.slice(before.lastIndexOf(row[1]) + row[1].length);
    if (row && before.includes(row[1]) && before.includes(row[2].trim()) && !/HRF-|[.!?]\s*$/.test(since) && !UNFINISHED.test(before.replace(/[(:—-]\s*$/, 'x'))) {
      const rest = row[3] ?? '';
      const joined = /[(:—-]\s*$/.test(before);
      const text = joined ? rest : rest && `${/\s$/.test(before) ? '' : ' '}— ${rest}`;
      if (text || !joined) { out.push({ ...b, text }); continue; }
    }
    // The same, when the copy starts just after the name: "Robert Williams truck accident, ..."
    const named = lines.length === 1 && lines[0].match(/^(HRF-\d{4}-\d{4}) — ([^—]+) — /);
    if (named && /^\s*- /.test(before) && before.trimEnd().replace(/\)$/, '').endsWith(named[2]) && lines[0].slice(named[0].length).startsWith(b.text.trim().slice(0, 25))) {
      out.push({ ...b, text: `${/\s$/.test(before) ? '' : ' '}— ${b.text.trimStart()}` });
      continue;
    }
    out.push(b);
  }
  return out;
}
