/*
 * Turns a parsed regular expression into a tree of plain-English explanations,
 * in the spirit of regex101's "Explanation" panel. Wording follows the flags
 * (i, m, s and modifier groups such as `(?i:…)`).
 *
 * Inline code in `text` is wrapped in backticks; the UI renders it as <code>.
 */
import {
  parseRegex, type AlternativeNode, type CharNode, type ClassItem, type ClassNode, type GroupNode,
  type QuantifierNode, type SetNode, type TermNode,
} from './regex-parser';

export type ExplainKind =
  | 'group' | 'lookaround' | 'class' | 'set' | 'escape' | 'quantifier' | 'anchor'
  | 'backref' | 'alternation' | 'literal' | 'error' | 'note' | 'flags';

export interface ExplainNode {
  /** Stable id (a path), for keys and expand state. */
  id: string;
  /** The source this node describes, shown as code. Empty for notes. */
  token: string;
  /** Optional heading, e.g. "1st Capturing Group". */
  title?: string;
  text: string;
  kind: ExplainKind;
  /** Capture group number (for colouring like the pattern); 0 for everything else. */
  group: number;
  start: number;
  end: number;
  children: ExplainNode[];
}

interface Ctx {
  src: string;
  i: boolean;
  m: boolean;
  s: boolean;
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

const codePoint = (v: number) => `U+${v.toString(16).toUpperCase().padStart(4, '0')}`;

const NAMED_CHARS: Record<number, string> = {
  0: 'the null character',
  8: 'a backspace character',
  9: 'a tab character',
  10: 'a line feed (newline) character',
  11: 'a vertical tab character',
  12: 'a form feed character',
  13: 'a carriage return character',
  32: 'a space',
  96: 'a backtick',
  160: 'a non-breaking space',
};

/** "the character `a`", "a tab character (U+0009)", … */
export function describeChar(value: number, withCodePoint = false): string {
  const named = NAMED_CHARS[value];
  if (named) return `${named} (${codePoint(value)})`;
  if (value < 32 || (value >= 127 && value < 160)) return `the control character ${codePoint(value)}`;
  const ch = String.fromCodePoint(value);
  return withCodePoint || value > 126 ? `the character \`${ch}\` (${codePoint(value)})` : `the character \`${ch}\``;
}

const hasCase = (s: string) => s.toLowerCase() !== s.toUpperCase();
const caseNote = (s: string, ctx: Ctx) => (hasCase(s) ? (ctx.i ? ' (case insensitive)' : ' (case sensitive)') : '');

const GENERAL_CATEGORIES: Record<string, string> = {
  L: 'letter', Letter: 'letter', Lu: 'uppercase letter', Uppercase_Letter: 'uppercase letter',
  Ll: 'lowercase letter', Lowercase_Letter: 'lowercase letter', Lt: 'titlecase letter', Lm: 'modifier letter', Lo: 'other letter',
  M: 'mark (accent)', Mark: 'mark (accent)', Mn: 'non-spacing mark',
  N: 'number', Number: 'number', Nd: 'decimal digit', Decimal_Number: 'decimal digit', Nl: 'letter number', No: 'other number',
  P: 'punctuation character', Punctuation: 'punctuation character', Pd: 'dash', Ps: 'opening bracket', Pe: 'closing bracket',
  S: 'symbol', Symbol: 'symbol', Sm: 'math symbol', Sc: 'currency symbol', Sk: 'modifier symbol', So: 'other symbol',
  Z: 'separator', Separator: 'separator', Zs: 'space separator', Zl: 'line separator', Zp: 'paragraph separator',
  C: 'control, format or unassigned character', Cc: 'control character', Cf: 'format character', Cn: 'unassigned code point',
};

const withArticle = (noun: string) => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`;

function describeProperty(node: SetNode): string {
  const { key = '', value } = node;
  const not = node.negate ? 'not ' : '';
  if (value !== undefined) {
    if (/^(Script|sc|Script_Extensions|scx)$/.test(key)) {
      return `matches any character ${node.negate ? 'outside' : 'in'} the ${value.replace(/_/g, ' ')} script`;
    }
    const cat = GENERAL_CATEGORIES[value];
    if (cat) return `matches any character that is ${not}${withArticle(cat)} (Unicode category ${value})`;
    return `matches any character whose Unicode property ${key} is ${node.negate ? 'not ' : ''}${value}`;
  }
  const cat = GENERAL_CATEGORIES[key];
  if (cat) return `matches any character that is ${not}${withArticle(cat)} (Unicode category ${key})`;
  return `matches any character ${node.negate ? 'without' : 'with'} the Unicode property ${key.replace(/_/g, ' ')}`;
}

function describeSet(node: SetNode): string {
  switch (node.kind) {
    case 'digit':
      return node.negate ? 'matches any character that is not a digit (equivalent to `[^0-9]`)' : 'matches a digit (equivalent to `[0-9]`)';
    case 'word':
      return node.negate
        ? 'matches any non-word character (equivalent to `[^a-zA-Z0-9_]`)'
        : 'matches any word character (equivalent to `[a-zA-Z0-9_]`)';
    case 'space':
      return node.negate
        ? 'matches any character that is not whitespace'
        : 'matches any whitespace character (space, tab, line breaks and other Unicode spaces)';
    case 'property':
      return describeProperty(node);
  }
}

function describeEscapedChar(node: CharNode): string {
  switch (node.escape) {
    case 'identity':
      return `matches ${describeChar(node.value)} literally`;
    case 'backspace':
      return `matches ${describeChar(node.value)}`;
    default:
      return `matches ${describeChar(node.value, true)}`;
  }
}

export function describeQuantifier(q: Pick<QuantifierNode, 'min' | 'max' | 'lazy'>): string {
  const n = (x: number) => (x === 0 ? 'zero' : x === 1 ? 'one' : String(x));
  if (q.min === q.max) {
    const base = `matches the previous token exactly ${n(q.min)} ${q.min === 1 ? 'time' : 'times'}`;
    if (q.min === 1) return `${base} (meaningless quantifier)`;
    if (q.min === 0) return `${base} (the token is skipped)`;
    return base;
  }
  const range = q.max === Infinity ? `between ${n(q.min)} and unlimited times` : `between ${n(q.min)} and ${n(q.max)} times`;
  return `matches the previous token ${range}, ${q.lazy ? 'as few times as possible, expanding as needed (lazy)' : 'as many times as possible, giving back as needed (greedy)'}`;
}

const GROUP_TITLES: Record<GroupNode['kind'], string> = {
  capture: 'Capturing Group',
  named: 'Named Capture Group',
  noncapture: 'Non-capturing Group',
  modifiers: 'Modifier Group',
  lookahead: 'Positive Lookahead',
  negativeLookahead: 'Negative Lookahead',
  lookbehind: 'Positive Lookbehind',
  negativeLookbehind: 'Negative Lookbehind',
};

const GROUP_TEXT: Partial<Record<GroupNode['kind'], string>> = {
  lookahead: 'asserts that what follows matches the pattern below, without consuming characters',
  negativeLookahead: 'asserts that what follows does not match the pattern below',
  lookbehind: 'asserts that what comes before matches the pattern below, without consuming characters',
  negativeLookbehind: 'asserts that what comes before does not match the pattern below',
};

const FLAG_NAMES: Record<string, string> = { i: 'case insensitive matching', m: 'multi-line mode', s: 'dotAll mode' };

function describeModifiers(add = '', remove = ''): string {
  const parts: string[] = [];
  if (add) parts.push(`turns on ${[...add].map((f) => FLAG_NAMES[f]).join(' and ')}`);
  if (remove) parts.push(`turns off ${[...remove].map((f) => FLAG_NAMES[f]).join(' and ')}`);
  return `${parts.join(' and ')} inside the group`;
}

const slice = (ctx: Ctx, start: number, end: number) => ctx.src.slice(start, end);

function node(ctx: Ctx, id: string, start: number, end: number, kind: ExplainKind, text: string, extra: Partial<ExplainNode> = {}): ExplainNode {
  return { id, token: slice(ctx, start, end), text, kind, group: 0, start, end, children: [], ...extra };
}

function explainAlternatives(alts: AlternativeNode[], ctx: Ctx, id: string): ExplainNode[] {
  if (alts.length === 1) return explainTerms(alts[0].terms, ctx, id);
  return alts.map((alt, i) => {
    const altId = `${id}.a${i}`;
    if (alt.terms.length === 0) {
      return node(ctx, altId, alt.start, alt.end, 'alternation', 'matches the empty string (always succeeds)', { title: `${ordinal(i + 1)} Alternative` });
    }
    return node(ctx, altId, alt.start, alt.end, 'alternation', '', {
      title: `${ordinal(i + 1)} Alternative`,
      children: explainTerms(alt.terms, ctx, altId),
    });
  });
}

function explainTerms(terms: TermNode[], ctx: Ctx, id: string): ExplainNode[] {
  const out: ExplainNode[] = [];
  let i = 0;
  while (i < terms.length) {
    const t = terms[i];
    if (t.type === 'char' && t.escape === 'none') {
      let j = i;
      while (j < terms.length && terms[j].type === 'char' && (terms[j] as CharNode).escape === 'none') j++;
      if (j - i > 1) {
        const end = terms[j - 1].end;
        const text = slice(ctx, t.start, end);
        out.push(node(ctx, `${id}.${out.length}`, t.start, end, 'literal', `matches the characters \`${text}\` literally${caseNote(text, ctx)}`));
        i = j;
        continue;
      }
    }
    out.push(explainTerm(t, ctx, `${id}.${out.length}`));
    i++;
  }
  return out;
}

function explainTerm(t: TermNode, ctx: Ctx, id: string): ExplainNode {
  switch (t.type) {
    case 'quantifier': {
      const inner = explainTerm(t.element, ctx, id);
      const q = node(ctx, `${id}.q`, t.opStart, t.end, 'quantifier', describeQuantifier(t));
      const notes: ExplainNode[] = [];
      if (t.element.type === 'group' && t.element.index !== undefined && t.max > 1) {
        notes.push({
          id: `${id}.note`, token: '', kind: 'note', group: 0, start: t.start, end: t.end, children: [],
          text: 'A repeated capturing group only captures the last iteration. Put a capturing group around the repeated group to capture all iterations, or use a non-capturing group if you don\'t need the data.',
        });
      }
      return { ...inner, token: slice(ctx, t.start, t.end), end: t.end, children: [q, ...notes, ...inner.children] };
    }
    case 'group': {
      const inner: Ctx = { ...ctx };
      if (t.kind === 'modifiers') {
        for (const f of t.add ?? '') if (f === 'i' || f === 'm' || f === 's') inner[f] = true;
        for (const f of t.remove ?? '') if (f === 'i' || f === 'm' || f === 's') inner[f] = false;
      }
      let title = GROUP_TITLES[t.kind];
      if (t.kind === 'capture') title = `${ordinal(t.index ?? 0)} ${title}`;
      if (t.kind === 'named') title = `${title} ${t.name ?? ''}`.trim();
      const text = t.kind === 'modifiers' ? describeModifiers(t.add, t.remove)
        : t.kind === 'named' ? `group ${t.index}` : GROUP_TEXT[t.kind] ?? '';
      return node(ctx, id, t.start, t.end, t.kind.includes('look') ? 'lookaround' : 'group', text, {
        title,
        group: t.index ?? 0,
        children: explainAlternatives(t.alternatives, inner, id),
      });
    }
    case 'class':
      return explainClass(t, ctx, id);
    case 'assertion': {
      const texts = {
        start: ctx.m ? 'asserts position at the start of a line' : 'asserts position at the start of the string',
        end: ctx.m ? 'asserts position at the end of a line' : 'asserts position at the end of the string',
        wordBoundary: 'asserts position at a word boundary (between a word character and a non-word character)',
        nonWordBoundary: 'asserts position where `\\b` does not match (not at a word boundary)',
      };
      return node(ctx, id, t.start, t.end, 'anchor', texts[t.kind]);
    }
    case 'dot':
      return node(ctx, id, t.start, t.end, 'set', ctx.s ? 'matches any character, including line breaks' : 'matches any character except line breaks');
    case 'set':
      return node(ctx, id, t.start, t.end, 'set', describeSet(t));
    case 'char':
      if (t.escape === 'none') {
        const ch = String.fromCodePoint(t.value);
        return node(ctx, id, t.start, t.end, 'literal', `matches ${describeChar(t.value)} literally${caseNote(ch, ctx)}`);
      }
      return node(ctx, id, t.start, t.end, 'escape', `${describeEscapedChar(t)}${caseNote(String.fromCodePoint(t.value), ctx)}`);
    case 'backreference':
      return node(ctx, id, t.start, t.end, 'backref', t.resolved
        ? `matches the same text as most recently matched by the ${typeof t.ref === 'number' ? `${ordinal(t.ref)} capturing group` : `group named \`${t.ref}\``}`
        : `refers to a group that doesn't exist`);
    case 'error':
      return node(ctx, id, t.start, t.end, 'error', t.message, { title: 'Error' });
  }
}

function explainClass(c: ClassNode, ctx: Ctx, id: string): ExplainNode {
  const not = c.negate ? 'not ' : '';
  if (c.items.length === 0) {
    return node(ctx, id, c.start, c.end, 'class', c.negate ? 'matches any character, including line breaks' : 'never matches (the class is empty)', {
      title: c.negate ? 'Negated Character Class' : 'Character Class',
    });
  }
  const text = c.op === 'intersection' ? `matches a single character ${not}present in all of the sets below`
    : c.op === 'subtraction' ? `matches a single character ${c.negate ? 'not ' : ''}present in the first set below but not in the others`
      : `matches a single character ${not}present in the list below`;
  return node(ctx, id, c.start, c.end, 'class', text, {
    title: c.negate ? 'Negated Character Class' : 'Character Class',
    children: explainClassItems(c.items, ctx, id),
  });
}

function explainClassItems(items: ClassItem[], ctx: Ctx, id: string): ExplainNode[] {
  const out: ExplainNode[] = [];
  let i = 0;
  while (i < items.length) {
    const it = items[i];
    const itemId = `${id}.${out.length}`;
    if (it.type === 'char' && it.escape === 'none') {
      let j = i;
      while (j < items.length && items[j].type === 'char' && (items[j] as CharNode).escape === 'none') j++;
      if (j - i > 1) {
        const end = items[j - 1].end;
        const list = slice(ctx, it.start, end);
        out.push(node(ctx, itemId, it.start, end, 'literal', `matches a single character in the list \`${list}\`${caseNote(list, ctx)}`));
        i = j;
        continue;
      }
    }
    switch (it.type) {
      case 'char':
        out.push(node(ctx, itemId, it.start, it.end, it.escape === 'none' ? 'literal' : 'escape',
          it.escape === 'none'
            ? `matches ${describeChar(it.value)} literally${caseNote(String.fromCodePoint(it.value), ctx)}`
            : describeEscapedChar(it)));
        break;
      case 'classRange': {
        const both = String.fromCodePoint(it.min.value) + String.fromCodePoint(it.max.value);
        out.push(node(ctx, itemId, it.start, it.end, 'class',
          `matches a single character in the range between ${describeChar(it.min.value, true).replace(/^the character /, '')} and ${describeChar(it.max.value, true).replace(/^the character /, '')}${caseNote(both, ctx)}`));
        break;
      }
      case 'set':
        out.push(node(ctx, itemId, it.start, it.end, 'set', describeSet(it)));
        break;
      case 'class':
        out.push(explainClass(it, ctx, itemId));
        break;
      case 'classStrings':
        out.push(node(ctx, itemId, it.start, it.end, 'escape',
          `matches one of the strings ${it.strings.map((s) => (s ? `\`${s}\`` : '(empty)')).join(', ')}`));
        break;
      case 'error':
        out.push(node(ctx, itemId, it.start, it.end, 'error', it.message, { title: 'Error' }));
        break;
    }
    i++;
  }
  return out;
}

export const FLAG_EXPLANATIONS: Record<string, string> = {
  g: 'global: find all matches, not just the first',
  i: 'insensitive: ignore the difference between upper and lower case',
  m: 'multi-line: `^` and `$` match at the start and end of each line',
  s: 'dotAll: `.` also matches line breaks',
  u: 'unicode: match whole code points; enables `\\u{…}` escapes and `\\p{…}` properties',
  v: 'unicode sets: like u, plus set operations (`&&`, `--`) and strings in character classes',
  y: 'sticky: only match starting exactly at `lastIndex`',
  d: 'indices: report where each capture group starts and ends',
};

/** The explanation tree for `pattern` with `flags`, ending with a node for the flags. */
export function explainRegex(pattern: string, flags = ''): ExplainNode[] {
  const { ast } = parseRegex(pattern, flags);
  const ctx: Ctx = { src: pattern, i: flags.includes('i'), m: flags.includes('m'), s: flags.includes('s') };
  const nodes = pattern ? explainAlternatives(ast.alternatives, ctx, 'r') : [];
  if (flags) {
    nodes.push({
      id: 'flags', token: flags, title: 'Global pattern flags', text: '', kind: 'flags', group: 0, start: -1, end: -1,
      children: [...flags].map((f) => ({
        id: `flags.${f}`, token: f, text: FLAG_EXPLANATIONS[f] ?? 'unknown flag', kind: 'flags' as const, group: 0, start: -1, end: -1, children: [],
      })),
    });
  }
  return nodes;
}

/** Ids from the root to the deepest node containing the caret at `pos` (or the character before it). */
export function explainPathAt(nodes: ExplainNode[], pos: number): string[] {
  const find = (list: ExplainNode[], at: number): string[] => {
    const hit = list.find((n) => n.start <= at && at < n.end);
    return hit ? [hit.id, ...find(hit.children, at)] : [];
  };
  const here = find(nodes, pos);
  return here.length ? here : find(nodes, pos - 1);
}
