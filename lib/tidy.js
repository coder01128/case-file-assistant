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

// A record line copied into the middle of a sentence: "her record shows Surgery
// status: completed" → "her record shows the surgery status as completed". Only the
// label and the joining words change, never the value. `said` is the unfinished
// sentence. Returns { cut, text }: characters to drop from its end, and the new
// text; or null to leave the copy as it is.
const FIELD = /^(Law firm|Treating doctor|Medical facility|Surgery status|Funding amount|Funding status|Case status): (.+?)\.?$/;
// A bare value must not lose what it is about ("is recorded as not required")
const TOPIC = { 'Surgery status': /surg|operat|\bit as\s*$/i, 'Funding amount': /fund|advance|amount/i, 'Funding status': /fund|advance|amount|status|\bit as\s*$/i, 'Case status': /case|status|\bit as\s*$/i };
export function weave(said, copied) {
  const fields = copied.map((l) => l.trim().match(FIELD));
  // Every value is in the sentence already: "..., treated by Dr. Reeves, Treating doctor: Dr. Reeves"
  if (/,\s*$/.test(said) && fields.every((f) => f && norm(said).includes(norm(f[2])))) return { cut: said.match(/,\s*$/)[0].length, text: '' };
  if (!said.trim() || /[.!?:;(—]\s*$/.test(said) || fields.some((f) => !f)) return null;
  // An earlier copy that was left alone: changing only this one would read worse
  if (/(?:Law firm|Treating doctor|Medical facility|Surgery status|Funding amount|Funding status|Case status): /.test(said)) return null;
  const [, label, value] = fields[0];
  const known = !TOPIC[label] || TOPIC[label].test(said);
  const name = label.toLowerCase();
  const tail = (re) => said.match(re)?.[0].length ?? 0;
  const gap = /\s$/.test(said) ? '' : ' ';
  const rest = fields.slice(1).map((f) => ` and the ${f[1].toLowerCase()} as ${f[2]}`).join('');
  // "according to the case record Law firm: X", with X already in the sentence
  if (!rest && /\b(?:per|according to|in|on|from)\s+(?:the|his|her|their|its)\s+(?:case\s+)?(?:record|file)\s*$/i.test(said) && norm(said).includes(norm(value))) return { cut: tail(/\s*$/), text: '' };
  // "is listed as Case status: settled", "a funding amount of Funding amount: $2,500"
  if (/\b(?:is|are|was|as|of|at|by|marked)\s*$/i.test(said)) return !known ? null : { cut: 0, text: `${gap}${value}${rest}` };
  if (/\b(?:is|was|as)\s+(?:the|a|an)\s*$/i.test(said)) return !known ? null : { cut: tail(/(?:the|a|an)\s*$/i), text: `${value}${rest}` };
  // "shows surgery Surgery status: completed": the first word is there twice
  const twice = tail(new RegExp(`\\b(?:${name}|${name.split(' ')[0]})\\s*$`, 'i'));
  const start = twice ? said.slice(0, -twice) : said;
  const lead = twice || /\s$/.test(said) ? '' : ' ';
  if (/\b(?:lists?|shows?|records?|gives?|marks?|has|have|with|states?|confirms?|includes?|and|the|a|an)\s*$/i.test(start) && !/\b(?:case|the|his|her|their|its|this|that)\s+(?:record|file)\s*$/i.test(start)) {
    // "and"/"with"/"has" start or continue a clause; the others take an object
    return /\b(?:has|have|with)\s*$/i.test(start) ? { cut: twice, text: `${lead}${name} ${value}${rest}` }
      : /\b(?:and|the|a|an)\s*$/i.test(start) && !/\b(?:lists?|shows?|gives?|states?|records?)\b/i.test(start) ? { cut: twice, text: `${lead}${name} is ${value}${rest}` }
      : { cut: twice, text: `${lead}${/\b(?:the|a|an)\s*$/i.test(start) ? '' : 'the '}${name} as ${value}${rest}` };
  }
  if (/\b(?:his|her|their|its|whose)\s*$/i.test(start)) return { cut: twice, text: `${lead}${name} is ${value}${rest}` };
  // "Its record Case status: active": the verb is missing
  if (/\b(?:record|file)\s*$/i.test(start)) return { cut: twice, text: `${lead}lists the ${name} as ${value}${rest}` };
  return null;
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
    // Two copied lines may be joined by ";" or "/" instead of a full stop
    const flat = (t) => norm(t).replace(/\s*[.;,/](?=\s)/g, '');
    const copy = lines.length > 0 && [lines, short].find((ls) => flat(b.text) === flat(ls.join(' ')));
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
    const part = lines.length > 0 && flat(b.text) === flat(lines.join(' ')) && !/^\s*(?:shows?|says|states?|confirms?)\b/.test(next) && weave(before.split(/(?<!\b(?:Dr|St)\.)(?<=[.!?])\s+/).at(-1), lines);
    if (part && part.cut <= (out.at(-1)?.text.length ?? 0)) {
      const prev = out.at(-1);
      out[out.length - 1] = { ...prev, text: part.cut ? prev.text.slice(0, -part.cut) : prev.text };
      // Keep the full stop of the copied line when it ended the sentence
      const stop = /\.\s*$/.test(b.text) && !/^\s*[a-z,.;]/.test(next) ? '.' : '';
      if (part.text) out.push({ ...b, text: part.text + stop + (b.text.match(/\s+$/)?.[0] ?? '') });
      else out[out.length - 1] = { ...out.at(-1), text: out.at(-1).text + stop, citations: [...prev.citations, ...b.citations] };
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
