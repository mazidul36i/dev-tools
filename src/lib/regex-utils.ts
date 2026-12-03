export interface RegexMatch {
  index: number;
  end: number;
  text: string;
  /** Numbered capture groups (1..n); undefined when a group did not participate. */
  groups: (string | undefined)[];
  /** `[start, end)` of each numbered group, when the engine reports indices (the d flag). */
  groupRanges: ([number, number] | undefined)[];
  named: Record<string, string | undefined>;
}

export type TestExpectation = 'match' | 'no-match' | 'full';

export interface TestCase {
  id: string;
  text: string;
  expect: TestExpectation;
}

export interface TestResult {
  id: string;
  pass: boolean;
  /** The first match (or the full match), when there is one. */
  match?: string;
  index?: number;
}

export type ListFormat = 'template' | 'json' | 'csv';

export interface ListOptions {
  format: ListFormat;
  /** Per-match template with `$&`, `$1`, `$<name>`… and `\n` / `\t` escapes. */
  template: string;
  unique: boolean;
  sort: boolean;
  /** Group names by number (index 0 = group 1), for JSON/CSV headers. */
  groupNames?: (string | undefined)[];
}

export interface RegexRunOptions {
  replacement?: string;
  list?: ListOptions;
  tests?: TestCase[];
  /** Most matches returned for highlighting and match info. */
  limit?: number;
}

export interface RegexRunResult {
  matches: RegexMatch[];
  /** True when the match list was cut off at the limit. */
  truncated: boolean;
  /** Time spent finding the matches, in milliseconds. */
  elapsedMs?: number;
  replaced?: string;
  /** Formatted List output (template, JSON or CSV). */
  list?: string;
  /** Number of matches the List output covers (it isn't capped like `matches`). */
  listCount?: number;
  tests?: TestResult[];
  error?: string;
}

export const REGEX_FLAGS = [
  { flag: 'g', name: 'global', desc: 'Find all matches, not just the first' },
  { flag: 'i', name: 'ignore case', desc: 'Case-insensitive matching' },
  { flag: 'm', name: 'multiline', desc: '^ and $ match at line breaks' },
  { flag: 's', name: 'dotAll', desc: '. also matches newlines' },
  { flag: 'u', name: 'unicode', desc: 'Full Unicode matching, \\u{…} escapes and \\p{…} properties' },
  { flag: 'v', name: 'unicodeSets', desc: 'Like u, plus set operations (&&, --) and strings in classes' },
  { flag: 'y', name: 'sticky', desc: 'Match only at lastIndex' },
] as const;

/** Upper limit for the List output, which (unlike the highlights) isn't capped at `limit`. */
export const LIST_LIMIT = 100_000;

export function buildRegex(pattern: string, flags: string): RegExp {
  try {
    return new RegExp(pattern, flags);
  } catch (e) {
    throw new Error(e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : String(e));
  }
}

type IndexedExecArray = RegExpExecArray & { indices?: ([number, number] | undefined)[] };

/** A copy that also reports group positions (the d flag), when the engine supports it. */
function withIndices(regex: RegExp): RegExp {
  if (regex.flags.includes('d')) return new RegExp(regex.source, regex.flags);
  try {
    return new RegExp(regex.source, `${regex.flags}d`);
  } catch {
    return new RegExp(regex.source, regex.flags);
  }
}

function toMatch(m: IndexedExecArray): RegexMatch {
  return {
    index: m.index,
    end: m.index + m[0].length,
    text: m[0],
    groups: m.slice(1),
    groupRanges: m.indices ? m.indices.slice(1).map((r) => (r ? [r[0], r[1]] as [number, number] : undefined)) : [],
    named: m.groups ? { ...m.groups } : {},
  };
}

/** Runs the pattern over `text`, collecting matches (all of them when the g flag is set). */
export function findMatches(regex: RegExp, text: string, limit = 1000): { matches: RegexMatch[]; truncated: boolean } {
  const r = withIndices(regex);
  if (!regex.global) {
    const m = r.exec(text);
    return { matches: m ? [toMatch(m)] : [], truncated: false };
  }

  const matches: RegexMatch[] = [];
  let m: RegExpExecArray | null;
  while ((m = r.exec(text)) !== null) {
    matches.push(toMatch(m));
    if (m[0].length === 0) {
      // Avoid an infinite loop on empty matches; step over a whole code point in unicode mode.
      const code = text.codePointAt(r.lastIndex);
      r.lastIndex += (regex.unicode || regex.flags.includes('v')) && code !== undefined && code > 0xffff ? 2 : 1;
    }
    if (matches.length >= limit) return { matches, truncated: r.lastIndex < text.length && r.exec(text) !== null };
  }
  return { matches, truncated: false };
}

export function runRegex(pattern: string, flags: string, text: string, options: RegexRunOptions = {}): RegexRunResult {
  const { replacement, list, tests, limit = 1000 } = options;
  if (!pattern) {
    return {
      matches: [],
      truncated: false,
      replaced: replacement !== undefined ? text : undefined,
      tests: tests ? runTests(pattern, flags, tests) : undefined,
    };
  }
  let regex: RegExp;
  try {
    regex = buildRegex(pattern, flags);
  } catch (e) {
    return { matches: [], truncated: false, error: (e as Error).message };
  }
  const t0 = performance.now();
  const { matches, truncated } = findMatches(regex, text, limit);
  const elapsedMs = performance.now() - t0;
  const result: RegexRunResult = { matches, truncated, elapsedMs };
  if (replacement !== undefined) result.replaced = text.replace(regex, replacement);
  if (list) {
    const all = truncated ? findMatches(regex, text, LIST_LIMIT).matches : matches;
    result.list = formatMatches(all, text, list);
    result.listCount = all.length;
  }
  if (tests) result.tests = runTests(pattern, flags, tests);
  return result;
}

/**
 * Expands a replacement template for one match, like String.prototype.replace
 * (`$$ $& $\` $' $1 $12 $<name>`). With `escapes`, `\n`, `\t`, `\r` and `\\`
 * are also turned into characters (for List templates typed in a text field).
 */
export function expandTemplate(template: string, m: RegexMatch, input: string, escapes = false): string {
  const groupCount = m.groups.length;
  const hasNamed = Object.keys(m.named).length > 0;
  const escaped: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\' };
  let out = '';
  for (let i = 0; i < template.length; i++) {
    const c = template[i];
    if (escapes && c === '\\' && escaped[template[i + 1]] !== undefined) {
      out += escaped[template[i + 1]];
      i++;
      continue;
    }
    if (c !== '$' || i + 1 >= template.length) {
      out += c;
      continue;
    }
    const n = template[i + 1];
    if (n === '$') { out += '$'; i++; continue; }
    if (n === '&') { out += m.text; i++; continue; }
    if (n === '`') { out += input.slice(0, m.index); i++; continue; }
    if (n === "'") { out += input.slice(m.end); i++; continue; }
    if (n >= '0' && n <= '9') {
      const two = template[i + 2];
      if (two !== undefined && two >= '0' && two <= '9') {
        const nn = Number(n + two);
        if (nn >= 1 && nn <= groupCount) {
          out += m.groups[nn - 1] ?? '';
          i += 2;
          continue;
        }
      }
      const d = Number(n);
      if (d >= 1 && d <= groupCount) {
        out += m.groups[d - 1] ?? '';
        i++;
        continue;
      }
    }
    if (n === '<' && hasNamed) {
      const close = template.indexOf('>', i + 2);
      if (close >= 0) {
        out += m.named[template.slice(i + 2, close)] ?? '';
        i = close;
        continue;
      }
    }
    out += '$';
  }
  return out;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The List output: every match through the template, or all matches as JSON / CSV. */
export function formatMatches(matches: RegexMatch[], input: string, opts: ListOptions): string {
  if (opts.format === 'json') return matchesToJson(matches);
  if (opts.format === 'csv') return matchesToCsv(matches, opts.groupNames);
  let items = matches.map((m) => expandTemplate(opts.template, m, input, true));
  if (opts.unique) items = [...new Set(items)];
  if (opts.sort) items = [...items].sort(collator.compare);
  return items.join('');
}

export function matchesToJson(matches: RegexMatch[]): string {
  return JSON.stringify(matches.map((m) => {
    const o: Record<string, unknown> = { match: m.text, index: m.index, end: m.end };
    if (m.groups.length) o.groups = m.groups.map((g) => g ?? null);
    const named = Object.entries(m.named);
    if (named.length) o.named = Object.fromEntries(named.map(([k, v]) => [k, v ?? null]));
    return o;
  }), null, 2);
}

function csvCell(v: string | number | undefined): string {
  if (v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function matchesToCsv(matches: RegexMatch[], groupNames: (string | undefined)[] = []): string {
  const groupCount = matches.reduce((n, m) => Math.max(n, m.groups.length), 0);
  const header = ['match', 'index', 'end', ...Array.from({ length: groupCount }, (_, i) => groupNames[i] ?? `group${i + 1}`)];
  const rows = matches.map((m) => [m.text, m.index, m.end, ...Array.from({ length: groupCount }, (_, i) => m.groups[i])]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

/** Checks each test string: should match somewhere, should not match, or should match as a whole. */
export function runTests(pattern: string, flags: string, cases: TestCase[]): TestResult[] {
  let find: RegExp;
  let full: RegExp;
  try {
    const base = flags.replace(/[gd]/g, '');
    find = new RegExp(pattern, base);
    full = new RegExp(`(?:${pattern})(?![\\s\\S])`, `${base.replace('y', '')}y`);
  } catch {
    return cases.map((c) => ({ id: c.id, pass: false }));
  }
  return cases.map((c) => {
    if (c.expect === 'full') {
      full.lastIndex = 0;
      const m = full.exec(c.text);
      return { id: c.id, pass: m !== null, match: m?.[0], index: m?.index };
    }
    find.lastIndex = 0;
    const m = find.exec(c.text);
    return { id: c.id, pass: c.expect === 'match' ? m !== null : m === null, match: m?.[0], index: m?.index };
  });
}

export interface RegexPreset {
  name: string;
  category: 'Web' | 'Dates & numbers' | 'IDs & codes' | 'Text & logs';
  pattern: string;
  flags: string;
  /** Example text; the preset's first match is this whole string. */
  sample: string;
}

export const REGEX_PRESET_CATEGORIES = ['Web', 'Dates & numbers', 'IDs & codes', 'Text & logs'] as const;

export const REGEX_PRESETS: RegexPreset[] = [
  { name: 'Email', category: 'Web', pattern: String.raw`[\w.+-]+@[\w-]+(\.[\w-]+)+`, flags: 'gi', sample: 'jane.doe+x@mail.example.com' },
  { name: 'URL', category: 'Web', pattern: String.raw`https?:\/\/[^\s/$.?#].[^\s]*`, flags: 'gi', sample: 'https://example.com/path?q=1' },
  { name: 'Domain name', category: 'Web', pattern: String.raw`\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b`, flags: 'gi', sample: 'api.example.co.uk' },
  { name: 'IPv4', category: 'Web', pattern: String.raw`\b((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)\b`, flags: 'g', sample: '192.168.0.255' },
  {
    name: 'IPv6',
    category: 'Web',
    pattern: String.raw`(?<![\w:])(?:(?:[\da-f]{1,4}:){7}[\da-f]{1,4}|(?:[\da-f]{1,4}:){1,7}:|(?:[\da-f]{1,4}:){1,6}:[\da-f]{1,4}|(?:[\da-f]{1,4}:){1,5}(?::[\da-f]{1,4}){1,2}|(?:[\da-f]{1,4}:){1,4}(?::[\da-f]{1,4}){1,3}|(?:[\da-f]{1,4}:){1,3}(?::[\da-f]{1,4}){1,4}|(?:[\da-f]{1,4}:){1,2}(?::[\da-f]{1,4}){1,5}|[\da-f]{1,4}:(?::[\da-f]{1,4}){1,6}|:(?:(?::[\da-f]{1,4}){1,7}|:))(?![\w:])`,
    flags: 'gi',
    sample: '2001:db8:85a3::8a2e:370:7334',
  },
  { name: 'MAC address', category: 'Web', pattern: String.raw`\b(?:[\da-f]{2}[:-]){5}[\da-f]{2}\b`, flags: 'gi', sample: '00:1A:2B:3C:4D:5E' },
  { name: 'HTML tag', category: 'Web', pattern: String.raw`<\/?([a-z][a-z0-9-]*)\b[^>]*>`, flags: 'gi', sample: '<a href="/docs">' },
  { name: 'Markdown link', category: 'Web', pattern: String.raw`\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)`, flags: 'g', sample: '[Docs](https://example.com "Read the docs")' },
  { name: 'URL slug', category: 'Web', pattern: String.raw`^[a-z0-9]+(?:-[a-z0-9]+)*$`, flags: 'gm', sample: 'my-first-post-2024' },

  { name: 'Date (YYYY-MM-DD)', category: 'Dates & numbers', pattern: String.raw`(?<year>\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\d|3[01])`, flags: 'g', sample: '2024-02-29' },
  {
    name: 'ISO 8601 date-time',
    category: 'Dates & numbers',
    pattern: String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?`,
    flags: 'g',
    sample: '2024-03-15T13:45:30.123+02:00',
  },
  { name: 'Time (24-hour)', category: 'Dates & numbers', pattern: String.raw`\b(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b`, flags: 'g', sample: '23:59:07' },
  { name: 'Number', category: 'Dates & numbers', pattern: String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?`, flags: 'gi', sample: '-12.5e3' },
  { name: 'Hex colour', category: 'Dates & numbers', pattern: String.raw`#(?:[0-9a-f]{3}){1,2}\b`, flags: 'gi', sample: '#a1B2c3' },
  {
    name: 'Semantic version',
    category: 'Dates & numbers',
    pattern: String.raw`\bv?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+([\da-z-]+(?:\.[\da-z-]+)*))?\b`,
    flags: 'gi',
    sample: '1.4.0-beta.2+build.11',
  },

  { name: 'UUID', category: 'IDs & codes', pattern: String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}`, flags: 'gi', sample: '3f8a1c2d-7e4b-4a91-b6f0-8c2d5e9a1b3f' },
  { name: 'JWT', category: 'IDs & codes', pattern: String.raw`\beyJ[\w-]*\.[\w-]*\.[\w-]*`, flags: 'g', sample: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl' },
  { name: 'Card number (16 digits)', category: 'IDs & codes', pattern: String.raw`\b(?:\d{4}[ -]?){3}\d{4}\b`, flags: 'g', sample: '4111 1111 1111 1111' },
  { name: 'US ZIP code', category: 'IDs & codes', pattern: String.raw`\b\d{5}(?:-\d{4})?\b`, flags: 'g', sample: '94105-1804' },
  { name: 'Phone (intl)', category: 'IDs & codes', pattern: String.raw`\+?\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}`, flags: 'g', sample: '+1 (555) 123-4567' },

  { name: 'Quoted string', category: 'Text & logs', pattern: String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`, flags: 'g', sample: String.raw`"say \"hi\""` },
  {
    name: 'Log line',
    category: 'Text & logs',
    pattern: String.raw`^(?<date>\d{4}-\d{2}-\d{2})[ T](?<time>\d{2}:\d{2}:\d{2})(?:[.,]\d+)?\s+\[?(?<level>TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\]?\s+(?<message>.*)$`,
    flags: 'gm',
    sample: '2024-03-15 13:45:30,120 [ERROR] Connection refused',
  },
  { name: 'Repeated word', category: 'Text & logs', pattern: String.raw`\b(\w+)\s+\1\b`, flags: 'gi', sample: 'the the' },
  { name: 'Strong password', category: 'Text & logs', pattern: String.raw`^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]).{8,}$`, flags: 'gm', sample: 'Str0ng!Pass' },
];

export interface ReferenceItem {
  token: string;
  desc: string;
  /** Text to insert, when it differs from `token`. */
  insert?: string;
  /** Moves the caret this many characters back from the end of the insert (e.g. inside `()`). */
  caretBack?: number;
}

export interface ReferenceCategory {
  name: string;
  /** What clicking an item does: insert into the pattern, into the replacement/template, or toggle a flag. */
  target: 'pattern' | 'replacement' | 'flag';
  items: ReferenceItem[];
}

export const REGEX_REFERENCE: ReferenceCategory[] = [
  {
    name: 'Character classes',
    target: 'pattern',
    items: [
      { token: '.', desc: 'Any character except line breaks' },
      { token: '\\d', desc: 'Digit (0-9)' },
      { token: '\\D', desc: 'Not a digit' },
      { token: '\\w', desc: 'Word character (a-z, A-Z, 0-9, _)' },
      { token: '\\W', desc: 'Not a word character' },
      { token: '\\s', desc: 'Whitespace (space, tab, line break…)' },
      { token: '\\S', desc: 'Not whitespace' },
      { token: '[abc]', desc: 'One of a, b or c', insert: '[]', caretBack: 1 },
      { token: '[^abc]', desc: 'Any character except a, b or c', insert: '[^]', caretBack: 1 },
      { token: '[a-z]', desc: 'A character in the range a to z' },
      { token: '[\\s\\S]', desc: 'Any character, including line breaks' },
      { token: '\\p{L}', desc: 'Unicode letter (u or v flag)' },
      { token: '\\p{Script=Greek}', desc: 'Character in a script (u or v flag)' },
      { token: '\\P{L}', desc: 'Not a Unicode letter (u or v flag)' },
    ],
  },
  {
    name: 'Anchors',
    target: 'pattern',
    items: [
      { token: '^', desc: 'Start of the string (of a line with m)' },
      { token: '$', desc: 'End of the string (of a line with m)' },
      { token: '\\b', desc: 'Word boundary' },
      { token: '\\B', desc: 'Not a word boundary' },
    ],
  },
  {
    name: 'Quantifiers',
    target: 'pattern',
    items: [
      { token: '*', desc: '0 or more' },
      { token: '+', desc: '1 or more' },
      { token: '?', desc: '0 or 1 (optional)' },
      { token: '{3}', desc: 'Exactly 3' },
      { token: '{3,}', desc: '3 or more' },
      { token: '{3,5}', desc: 'Between 3 and 5' },
      { token: '*?', desc: 'Lazy: as few as possible (also +?, ??, {n,m}?)' },
    ],
  },
  {
    name: 'Groups and references',
    target: 'pattern',
    items: [
      { token: '(abc)', desc: 'Capture group', insert: '()', caretBack: 1 },
      { token: '(?<name>abc)', desc: 'Named capture group', insert: '(?<name>)', caretBack: 1 },
      { token: '(?:abc)', desc: 'Group without capturing', insert: '(?:)', caretBack: 1 },
      { token: 'a|b', desc: 'a or b', insert: '|' },
      { token: '\\1', desc: 'Text matched by group 1' },
      { token: '\\k<name>', desc: 'Text matched by a named group' },
      { token: '(?i:abc)', desc: 'Case-insensitive section (modifiers)', insert: '(?i:)', caretBack: 1 },
    ],
  },
  {
    name: 'Lookaround',
    target: 'pattern',
    items: [
      { token: '(?=abc)', desc: 'Followed by abc', insert: '(?=)', caretBack: 1 },
      { token: '(?!abc)', desc: 'Not followed by abc', insert: '(?!)', caretBack: 1 },
      { token: '(?<=abc)', desc: 'Preceded by abc', insert: '(?<=)', caretBack: 1 },
      { token: '(?<!abc)', desc: 'Not preceded by abc', insert: '(?<!)', caretBack: 1 },
    ],
  },
  {
    name: 'Escapes',
    target: 'pattern',
    items: [
      { token: '\\.', desc: 'A literal dot; also escape * + ? ^ $ { } ( ) [ ] | \\ /' },
      { token: '\\t', desc: 'Tab' },
      { token: '\\n', desc: 'Line feed (newline)' },
      { token: '\\r', desc: 'Carriage return' },
      { token: '\\x41', desc: 'Character by 2 hex digits' },
      { token: `\\u${'00e9'}`, desc: 'Character by 4 hex digits' },
      { token: '\\u{1F600}', desc: 'Code point (u or v flag)' },
      { token: '\\cJ', desc: 'Control character' },
      { token: '\\0', desc: 'Null character' },
    ],
  },
  {
    name: 'Replacement',
    target: 'replacement',
    items: [
      { token: '$&', desc: 'The whole match' },
      { token: '$1', desc: 'Group 1' },
      { token: '$<name>', desc: 'A named group' },
      { token: '$`', desc: 'Text before the match' },
      { token: "$'", desc: 'Text after the match' },
      { token: '$$', desc: 'A literal $' },
      { token: '\\n', desc: 'Newline (List templates)' },
    ],
  },
  {
    name: 'Flags',
    target: 'flag',
    items: REGEX_FLAGS.map(({ flag, name, desc }) => ({ token: flag, desc: `${name}: ${desc}` })),
  },
];
