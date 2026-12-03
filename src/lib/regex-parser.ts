/*
 * A lenient parser for JavaScript (ECMAScript 2025) regular expressions.
 *
 * It never throws: problems are collected in `errors`, with their position, and
 * parsing carries on, so a half-typed pattern can still be coloured and
 * explained. The browser's RegExp constructor stays the authority on whether a
 * pattern is valid; this parser only describes it.
 *
 * With the u or v flag the strict grammar applies. Without them the web-compat
 * rules of Annex B apply (a lone `{` or `]` is a literal, `\p` is just "p",
 * `\12` can be an octal escape, and so on).
 */

export interface RegexError {
  start: number;
  end: number;
  message: string;
}

interface Base {
  start: number;
  end: number;
}

export type GroupKind =
  | 'capture' | 'named' | 'noncapture' | 'modifiers'
  | 'lookahead' | 'negativeLookahead' | 'lookbehind' | 'negativeLookbehind';

export interface PatternNode extends Base { type: 'pattern'; alternatives: AlternativeNode[] }
export interface AlternativeNode extends Base { type: 'alternative'; terms: TermNode[] }
export interface GroupNode extends Base {
  type: 'group';
  kind: GroupKind;
  /** Capture group number (capture and named groups). */
  index?: number;
  name?: string;
  /** Flags turned on / off by a modifiers group such as `(?i-m:…)`. */
  add?: string;
  remove?: string;
  alternatives: AlternativeNode[];
  /** End of the opening part, e.g. after `(?<year>`. */
  openEnd: number;
  closed: boolean;
}
export interface QuantifierNode extends Base {
  type: 'quantifier';
  min: number;
  /** Infinity when unbounded. */
  max: number;
  lazy: boolean;
  element: TermNode;
  /** Where the quantifier itself (`+`, `{2,3}?`) starts. */
  opStart: number;
}
export interface AssertionNode extends Base { type: 'assertion'; kind: 'start' | 'end' | 'wordBoundary' | 'nonWordBoundary' }
export interface DotNode extends Base { type: 'dot' }
export interface SetNode extends Base {
  type: 'set';
  kind: 'digit' | 'word' | 'space' | 'property';
  negate: boolean;
  /** `\p{key}` or `\p{key=value}`. */
  key?: string;
  value?: string;
}
export type CharEscape =
  | 'none' | 'control' | 'controlLetter' | 'hex' | 'unicode' | 'unicodeBraced'
  | 'octal' | 'null' | 'identity' | 'backspace';
export interface CharNode extends Base { type: 'char'; value: number; escape: CharEscape }
export interface BackreferenceNode extends Base { type: 'backreference'; ref: number | string; resolved: boolean }
export interface ClassNode extends Base {
  type: 'class';
  negate: boolean;
  /** v-flag set operations; plain classes are unions. */
  op: 'union' | 'intersection' | 'subtraction';
  items: ClassItem[];
  closed: boolean;
}
export interface ClassRangeNode extends Base { type: 'classRange'; min: CharNode; max: CharNode }
export interface ClassStringsNode extends Base { type: 'classStrings'; strings: string[] }
export interface ErrorNode extends Base { type: 'error'; message: string }

export type ClassItem = CharNode | ClassRangeNode | SetNode | ClassNode | ClassStringsNode | ErrorNode;
export type TermNode = GroupNode | QuantifierNode | AssertionNode | DotNode | SetNode | CharNode | BackreferenceNode | ClassNode | ErrorNode;
export type RegexNode = PatternNode | AlternativeNode | TermNode | ClassItem;

export interface GroupInfo {
  index: number;
  name?: string;
  start: number;
  end: number;
}

export interface ParsedRegex {
  ast: PatternNode;
  errors: RegexError[];
  /** Capture groups in number order. */
  groups: GroupInfo[];
}

const SYNTAX_CHARS = '^$\\.*+?()[]{}|/';
/** Must be escaped inside a v-flag class. */
const CLASS_SET_SYNTAX = '()[]{}/-|';
/** Doubled, these are reserved inside a v-flag class (`&&`, `!!`, …). */
const CLASS_SET_RESERVED_DOUBLE = '&!#$%*+,.:;<=>?@^`~';
/** May be escaped inside a v-flag class. */
const CLASS_SET_RESERVED_PUNCT = '&-!#%,:;<=>@`~';

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const isOctal = (c: string | undefined) => c !== undefined && c >= '0' && c <= '7';
const isHex = (c: string | undefined) => c !== undefined && /^[0-9a-fA-F]$/.test(c);

const GROUP_NAME = /[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*/uy;
const QUANTIFIER_BRACES = /\{(\d+)(?:(,)(\d*))?\}/y;
const MODIFIERS = /([ims]*)(?:-([ims]*))?:/y;
const PROPERTY = /\{([A-Za-z_]+)(?:=([A-Za-z0-9_]+))?\}/y;

function execAt(re: RegExp, s: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(s);
}

/** Counts capture groups and collects group names ahead of parsing (needed to read `\1` and `\k`). */
function prescan(src: string, vMode: boolean) {
  let count = 0;
  const names = new Set<string>();
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '[') {
      let depth = 1;
      i++;
      while (i < src.length) {
        const d = src[i];
        if (d === '\\') { i += 2; continue; }
        i++;
        if (d === ']' && --depth === 0) break;
        if (d === '[' && vMode) depth++;
      }
      continue;
    }
    if (c === '(') {
      if (src[i + 1] !== '?') count++;
      else if (src[i + 2] === '<' && src[i + 3] !== '=' && src[i + 3] !== '!') {
        count++;
        const m = execAt(GROUP_NAME, src, i + 3);
        if (m) names.add(m[0]);
      }
    }
    i++;
  }
  return { count, names };
}

const knownProperties = new Map<string, boolean>();
/** Asks the engine whether it knows a property such as `{Script=Greek}`. */
function isKnownProperty(braced: string): boolean {
  let known = knownProperties.get(braced);
  if (known === undefined) {
    try {
      new RegExp(`\\p${braced}`, 'u');
      known = true;
    } catch {
      known = false;
    }
    knownProperties.set(braced, known);
  }
  return known;
}

interface Quant { start: number; end: number; min: number; max: number; lazy: boolean }

class Parser {
  pos = 0;
  depth = 0;
  errors: RegexError[] = [];
  groups: GroupInfo[] = [];
  private captures = 0;
  /** Which alternative of which disjunction we are in, outermost first (for duplicate group names). */
  private path: [number, number][] = [];
  private disjunctions = 0;
  private namedPaths = new Map<string, [number, number][][]>();
  private readonly unicode: boolean;
  private readonly vMode: boolean;
  private readonly totalGroups: number;
  private readonly names: Set<string>;
  private readonly src: string;

  constructor(src: string, flags: string) {
    this.src = src;
    this.vMode = flags.includes('v');
    this.unicode = this.vMode || flags.includes('u');
    const scan = prescan(src, this.vMode);
    this.totalGroups = scan.count;
    this.names = scan.names;
  }

  private error(start: number, end: number, message: string) {
    this.errors.push({ start, end: Math.max(end, start + 1), message });
  }

  private fail(start: number, end: number, message: string): ErrorNode {
    this.error(start, end, message);
    this.pos = Math.max(end, start + 1);
    return { type: 'error', start, end: this.pos, message };
  }

  private char(start: number, value: number, escape: CharEscape, end: number): CharNode {
    this.pos = end;
    return { type: 'char', value, escape, start, end };
  }

  parsePattern(): PatternNode {
    const alternatives = this.parseDisjunction();
    return { type: 'pattern', start: 0, end: this.src.length, alternatives };
  }

  private parseDisjunction(): AlternativeNode[] {
    const id = this.disjunctions++;
    this.path.push([id, 0]);
    const alts = [this.parseAlternative()];
    while (this.src[this.pos] === '|') {
      this.pos++;
      this.path[this.path.length - 1] = [id, alts.length];
      alts.push(this.parseAlternative());
    }
    this.path.pop();
    return alts;
  }

  private parseAlternative(): AlternativeNode {
    const start = this.pos;
    const terms: TermNode[] = [];
    while (this.pos < this.src.length) {
      const c = this.src[this.pos];
      if (c === '|') break;
      if (c === ')') {
        if (this.depth > 0) break;
        terms.push(this.fail(this.pos, this.pos + 1, 'Unmatched ")"'));
        continue;
      }
      terms.push(this.parseTerm());
    }
    return { type: 'alternative', start, end: this.pos, terms };
  }

  private readQuantifier(): Quant | null {
    const { src } = this;
    const start = this.pos;
    let min: number;
    let max: number;
    let end: number;
    switch (src[start]) {
      case '*': min = 0; max = Infinity; end = start + 1; break;
      case '+': min = 1; max = Infinity; end = start + 1; break;
      case '?': min = 0; max = 1; end = start + 1; break;
      case '{': {
        const m = execAt(QUANTIFIER_BRACES, src, start);
        if (!m) return null;
        min = Number(m[1]);
        max = m[2] ? (m[3] ? Number(m[3]) : Infinity) : min;
        end = start + m[0].length;
        break;
      }
      default:
        return null;
    }
    let lazy = false;
    if (src[end] === '?') {
      lazy = true;
      end++;
    }
    return { start, end, min, max, lazy };
  }

  private parseTerm(): TermNode {
    const { src } = this;
    const start = this.pos;
    const c = src[start];
    let atom: TermNode;
    let quantifiable = true;

    switch (c) {
      case '^':
      case '$':
        this.pos++;
        return { type: 'assertion', kind: c === '^' ? 'start' : 'end', start, end: this.pos };
      case '.':
        this.pos++;
        atom = { type: 'dot', start, end: this.pos };
        break;
      case '(': {
        const g = this.parseGroup();
        atom = g;
        if (g.kind === 'lookbehind' || g.kind === 'negativeLookbehind') quantifiable = false;
        // Annex B lets a lookahead be quantified, but only without u/v.
        if ((g.kind === 'lookahead' || g.kind === 'negativeLookahead') && this.unicode) quantifiable = false;
        break;
      }
      case '[':
        atom = this.parseClass();
        break;
      case '\\':
        if (src[start + 1] === 'b' || src[start + 1] === 'B') {
          this.pos += 2;
          return { type: 'assertion', kind: src[start + 1] === 'b' ? 'wordBoundary' : 'nonWordBoundary', start, end: this.pos };
        }
        atom = this.parseAtomEscape();
        break;
      case '*':
      case '+':
      case '?': {
        const q = this.readQuantifier()!;
        return this.fail(start, q.end, 'Nothing to repeat');
      }
      case '{': {
        const q = this.readQuantifier();
        if (q) return this.fail(start, q.end, 'Nothing to repeat');
        if (this.unicode) return this.fail(start, start + 1, 'Lone quantifier brackets');
        atom = this.readChar();
        break;
      }
      case '}':
      case ']':
        if (this.unicode) return this.fail(start, start + 1, 'Lone quantifier brackets');
        atom = this.readChar();
        break;
      default:
        atom = this.readChar();
    }

    if (!quantifiable || atom.type === 'error') return atom;
    const q = this.readQuantifier();
    if (!q) return atom;
    this.pos = q.end;
    if (q.max < q.min) this.error(q.start, q.end, 'Numbers out of order in {} quantifier');
    return { type: 'quantifier', start, end: q.end, min: q.min, max: q.max, lazy: q.lazy, element: atom, opStart: q.start };
  }

  private readChar(): CharNode {
    const start = this.pos;
    const value = this.unicode ? this.src.codePointAt(start)! : this.src.charCodeAt(start);
    return this.char(start, value, 'none', start + (value > 0xffff ? 2 : 1));
  }

  private parseGroup(): GroupNode {
    const { src } = this;
    const start = this.pos;
    let p = start + 1;
    let kind: GroupKind = 'capture';
    let name: string | undefined;
    let add: string | undefined;
    let remove: string | undefined;

    if (src[p] === '?') {
      const n = src[p + 1];
      if (n === ':') { kind = 'noncapture'; p += 2; }
      else if (n === '=') { kind = 'lookahead'; p += 2; }
      else if (n === '!') { kind = 'negativeLookahead'; p += 2; }
      else if (n === '<' && src[p + 2] === '=') { kind = 'lookbehind'; p += 3; }
      else if (n === '<' && src[p + 2] === '!') { kind = 'negativeLookbehind'; p += 3; }
      else if (n === '<') {
        kind = 'named';
        const m = execAt(GROUP_NAME, src, p + 2);
        const after = p + 2 + (m ? m[0].length : 0);
        if (m && src[after] === '>') {
          name = m[0];
          p = after + 1;
        } else {
          this.error(start, src[after] === '>' ? after + 1 : after, 'Invalid capture group name');
          name = m?.[0];
          p = src[after] === '>' ? after + 1 : after;
        }
      } else {
        const m = execAt(MODIFIERS, src, p + 1);
        if (m && (m[1] || m[2] !== undefined)) {
          kind = 'modifiers';
          add = m[1];
          remove = m[2] ?? '';
          const all = add + remove;
          p = p + 1 + m[0].length;
          if (new Set(all).size !== all.length) this.error(start, p, 'Repeated flag in modifiers group');
          else if (!all) this.error(start, p, 'Invalid group');
        } else {
          this.error(start, Math.min(p + 2, src.length), 'Invalid group');
          kind = 'noncapture';
          p = Math.min(p + 1, src.length);
        }
      }
    }

    let info: GroupInfo | undefined;
    let index: number | undefined;
    if (kind === 'capture' || kind === 'named') {
      index = ++this.captures;
      info = { index, name, start, end: src.length };
      if (name !== undefined) this.checkDuplicateName(name, start, p);
      this.groups.push(info);
    }

    this.pos = p;
    const openEnd = p;
    this.depth++;
    const alternatives = this.parseDisjunction();
    this.depth--;
    let closed = false;
    if (src[this.pos] === ')') {
      this.pos++;
      closed = true;
    } else {
      this.error(start, openEnd, 'Unterminated group');
    }
    if (info) info.end = this.pos;
    return { type: 'group', kind, index, name, add, remove, alternatives, openEnd, closed, start, end: this.pos };
  }

  /** ES2025 allows a repeated group name only where the groups can never both take part (different alternatives). */
  private checkDuplicateName(name: string, start: number, end: number) {
    const path = this.path.map((step) => [...step] as [number, number]);
    const seen = this.namedPaths.get(name) ?? [];
    const exclusive = (other: [number, number][]) => {
      for (let i = 0; i < Math.min(other.length, path.length); i++) {
        if (other[i][0] !== path[i][0]) return false;
        if (other[i][1] !== path[i][1]) return true;
      }
      return false;
    };
    if (seen.some((other) => !exclusive(other))) this.error(start, end, `Duplicate capture group name: ${name}`);
    seen.push(path);
    this.namedPaths.set(name, seen);
  }

  private parseAtomEscape(): TermNode {
    const { src } = this;
    const start = this.pos;
    const c = src[start + 1];
    if (c === undefined) return this.fail(start, start + 1, '\\ at end of pattern');

    const set = this.readSetEscape();
    if (set) return set;

    if (c >= '1' && c <= '9') {
      const digits = /\d+/y;
      const m = execAt(digits, src, start + 1)!;
      const n = Number(m[0]);
      if (n <= this.totalGroups) {
        this.pos = start + 1 + m[0].length;
        return { type: 'backreference', ref: n, resolved: true, start, end: this.pos };
      }
      if (this.unicode) {
        this.error(start, start + 1 + m[0].length, 'Back-reference to a group that does not exist');
        this.pos = start + 1 + m[0].length;
        return { type: 'backreference', ref: n, resolved: false, start, end: this.pos };
      }
      // Annex B: not a group number, so an octal or identity escape.
    }

    if (c === 'k' && (this.unicode || this.names.size > 0)) {
      const m = execAt(/<([^>]*)>/y, src, start + 2);
      if (!m) return this.fail(start, start + 2, 'Invalid named reference');
      const ref = m[1];
      const resolved = this.names.has(ref);
      this.pos = start + 2 + m[0].length;
      if (!resolved) this.error(start, this.pos, `Invalid named capture referenced: ${ref}`);
      return { type: 'backreference', ref, resolved, start, end: this.pos };
    }

    return this.parseCharEscape(false);
  }

  /** `\d \D \w \W \s \S` and, with u/v, `\p{…} \P{…}`; null for anything else. */
  private readSetEscape(): SetNode | ErrorNode | null {
    const { src } = this;
    const start = this.pos;
    const c = src[start + 1];
    const kinds: Record<string, SetNode['kind']> = { d: 'digit', w: 'word', s: 'space' };
    const lower = c?.toLowerCase();
    if (lower && kinds[lower]) {
      this.pos = start + 2;
      return { type: 'set', kind: kinds[lower], negate: c !== lower, start, end: this.pos };
    }
    if ((c === 'p' || c === 'P') && this.unicode) {
      const m = execAt(PROPERTY, src, start + 2);
      if (!m) {
        const close = src[start + 2] === '{' ? src.indexOf('}', start + 2) : -1;
        return this.fail(start, close > 0 ? close + 1 : start + 2, 'Invalid property name');
      }
      this.pos = start + 2 + m[0].length;
      if (!isKnownProperty(m[0])) this.error(start, this.pos, 'Invalid property name');
      return { type: 'set', kind: 'property', negate: c === 'P', key: m[1], value: m[2], start, end: this.pos };
    }
    return null;
  }

  private parseCharEscape(inClass: boolean): CharNode | ErrorNode {
    const { src } = this;
    const start = this.pos;
    const c = src[start + 1];
    if (c === undefined) return this.fail(start, start + 1, '\\ at end of pattern');

    const controls: Record<string, number> = { f: 12, n: 10, r: 13, t: 9, v: 11 };
    if (controls[c] !== undefined) return this.char(start, controls[c], 'control', start + 2);

    switch (c) {
      case 'c': {
        const l = src[start + 2];
        if (l && /[a-zA-Z]/.test(l)) return this.char(start, l.charCodeAt(0) % 32, 'controlLetter', start + 3);
        if (inClass && !this.unicode && l && /[0-9_]/.test(l)) return this.char(start, l.charCodeAt(0) % 32, 'controlLetter', start + 3);
        if (this.unicode) return this.fail(start, start + 2, 'Invalid unicode escape');
        // Annex B: the backslash is a literal and "c" is read next.
        return this.char(start, 92, 'identity', start + 1);
      }
      case '0':
        if (!isDigit(src[start + 2])) return this.char(start, 0, 'null', start + 2);
        if (this.unicode) return this.fail(start, start + 3, 'Invalid decimal escape');
        break;
      case 'x':
        if (isHex(src[start + 2]) && isHex(src[start + 3])) {
          return this.char(start, parseInt(src.slice(start + 2, start + 4), 16), 'hex', start + 4);
        }
        if (this.unicode) return this.fail(start, start + 2, 'Invalid escape');
        return this.char(start, 120, 'identity', start + 2);
      case 'u': {
        const u = this.readUnicodeEscape(start);
        if (u) return u;
        if (this.unicode) return this.fail(start, start + 2, 'Invalid Unicode escape');
        return this.char(start, 117, 'identity', start + 2);
      }
      case 'b':
        if (inClass) return this.char(start, 8, 'backspace', start + 2);
        break;
      case '-':
        if (inClass) return this.char(start, 45, 'identity', start + 2);
        break;
    }

    if (!this.unicode && isOctal(c)) {
      let end = start + 2;
      let value = c.charCodeAt(0) - 48;
      const maxDigits = c <= '3' ? 3 : 2;
      while (end - start - 1 < maxDigits && isOctal(src[end])) {
        value = value * 8 + src.charCodeAt(end) - 48;
        end++;
      }
      return this.char(start, value, 'octal', end);
    }

    if (this.unicode) {
      const allowed = SYNTAX_CHARS.includes(c) || (inClass && this.vMode && CLASS_SET_RESERVED_PUNCT.includes(c));
      if (!allowed) return this.fail(start, start + 2, 'Invalid escape');
      return this.char(start, c.charCodeAt(0), 'identity', start + 2);
    }
    return this.char(start, src.charCodeAt(start + 1), 'identity', start + 2);
  }

  private readUnicodeEscape(start: number): CharNode | null {
    const { src } = this;
    if (this.unicode && src[start + 2] === '{') {
      const m = execAt(/\{([0-9a-fA-F]+)\}/y, src, start + 2);
      if (!m) return null;
      const value = parseInt(m[1], 16);
      if (value > 0x10ffff) return null;
      return this.char(start, value, 'unicodeBraced', start + 2 + m[0].length);
    }
    const hex4 = (at: number) => (/^[0-9a-fA-F]{4}$/.test(src.slice(at, at + 4)) ? parseInt(src.slice(at, at + 4), 16) : -1);
    let value = hex4(start + 2);
    if (value < 0) return null;
    let end = start + 6;
    // With u/v a surrogate pair written as two escapes is one character.
    if (this.unicode && value >= 0xd800 && value <= 0xdbff && src.startsWith('\\u', end)) {
      const low = hex4(end + 2);
      if (low >= 0xdc00 && low <= 0xdfff) {
        value = (value - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000;
        end += 6;
      }
    }
    return this.char(start, value, 'unicode', end);
  }

  private parseClass(): ClassNode {
    const { src } = this;
    const start = this.pos;
    let p = start + 1;
    let negate = false;
    if (src[p] === '^') {
      negate = true;
      p++;
    }
    this.pos = p;
    if (this.vMode) return this.parseClassSet(start, negate);

    const items: ClassItem[] = [];
    while (this.pos < src.length && src[this.pos] !== ']') {
      const a = this.parseClassAtom();
      if (src[this.pos] === '-' && this.pos + 1 < src.length && src[this.pos + 1] !== ']') {
        const dash = this.pos;
        this.pos++;
        const b = this.parseClassAtom();
        if (a.type === 'char' && b.type === 'char') {
          if (a.value > b.value) this.error(a.start, b.end, 'Range out of order in character class');
          items.push({ type: 'classRange', start: a.start, end: b.end, min: a, max: b });
        } else {
          if (this.unicode && a.type !== 'error' && b.type !== 'error') this.error(a.start, b.end, 'Invalid character class');
          items.push(a, { type: 'char', value: 45, escape: 'none', start: dash, end: dash + 1 }, b);
        }
      } else {
        items.push(a);
      }
    }
    return this.finishClass(start, p, negate, 'union', items);
  }

  private finishClass(start: number, openEnd: number, negate: boolean, op: ClassNode['op'], items: ClassItem[]): ClassNode {
    const closed = this.src[this.pos] === ']';
    if (closed) this.pos++;
    else this.error(start, openEnd, 'Unterminated character class');
    return { type: 'class', start, end: this.pos, negate, op, items, closed };
  }

  private parseClassAtom(): CharNode | SetNode | ErrorNode {
    if (this.src[this.pos] !== '\\') return this.readChar();
    return this.readSetEscape() ?? this.parseCharEscape(true);
  }

  /** A v-flag class: nested classes, `\q{…}` strings and `&&` / `--` set operations. */
  private parseClassSet(start: number, negate: boolean): ClassNode {
    const { src } = this;
    const openEnd = this.pos;
    const items: ClassItem[] = [];
    let op: ClassNode['op'] = 'union';
    let afterOperand = false;

    while (this.pos < src.length && src[this.pos] !== ']') {
      const opHere = src.startsWith('&&', this.pos) ? 'intersection' : src.startsWith('--', this.pos) ? 'subtraction' : null;
      if (opHere) {
        if (items.length === 0 || (op !== 'union' && op !== opHere) || (op === 'union' && items.length > 1)) {
          this.error(this.pos, this.pos + 2, 'Invalid set operation in character class');
        }
        op = opHere;
        this.pos += 2;
        afterOperand = false;
        continue;
      }
      if (op !== 'union' && afterOperand) {
        this.error(this.pos, this.pos + 1, 'Invalid set operation in character class');
      }
      const a = this.parseClassSetOperand();
      afterOperand = true;
      const next = src[this.pos + 1];
      if (op === 'union' && a.type === 'char' && src[this.pos] === '-' && next !== undefined && next !== '-' && next !== ']') {
        this.pos++;
        const b = this.parseClassSetOperand();
        if (b.type === 'char') {
          if (a.value > b.value) this.error(a.start, b.end, 'Range out of order in character class');
          items.push({ type: 'classRange', start: a.start, end: b.end, min: a, max: b });
        } else {
          if (b.type !== 'error') this.error(a.start, b.end, 'Invalid character class');
          items.push(a, b);
        }
      } else {
        items.push(a);
      }
    }
    return this.finishClass(start, openEnd, negate, op, items);
  }

  private parseClassSetOperand(): ClassItem {
    const { src } = this;
    const start = this.pos;
    const c = src[start];
    if (c === '[') {
      this.pos++;
      let negate = false;
      if (src[this.pos] === '^') {
        negate = true;
        this.pos++;
      }
      return this.parseClassSet(start, negate);
    }
    if (c === '\\') {
      const n = src[start + 1];
      if (n === 'q') return this.parseClassStrings();
      const set = this.readSetEscape();
      if (set) return set;
      if (n !== undefined && CLASS_SET_RESERVED_PUNCT.includes(n)) return this.char(start, n.charCodeAt(0), 'identity', start + 2);
      return this.parseCharEscape(true);
    }
    if (CLASS_SET_SYNTAX.includes(c)) return this.fail(start, start + 1, `"${c}" must be escaped in a v-flag character class`);
    if (CLASS_SET_RESERVED_DOUBLE.includes(c) && src[start + 1] === c) {
      return this.fail(start, start + 2, 'Invalid set operation in character class');
    }
    return this.readChar();
  }

  /** `\q{abc|def}`: strings in a v-flag class. */
  private parseClassStrings(): ClassStringsNode | ErrorNode {
    const { src } = this;
    const start = this.pos;
    if (src[start + 2] !== '{') return this.fail(start, start + 2, 'Invalid escape');
    this.pos = start + 3;
    const strings: string[] = [];
    let current = '';
    while (this.pos < src.length && src[this.pos] !== '}') {
      if (src[this.pos] === '|') {
        strings.push(current);
        current = '';
        this.pos++;
        continue;
      }
      const ch = src[this.pos] === '\\' ? this.parseCharEscape(true) : this.readChar();
      if (ch.type === 'char') current += String.fromCodePoint(ch.value);
    }
    strings.push(current);
    if (src[this.pos] !== '}') {
      this.error(start, start + 3, 'Unterminated class string disjunction');
      return { type: 'classStrings', strings, start, end: this.pos };
    }
    this.pos++;
    return { type: 'classStrings', strings, start, end: this.pos };
  }
}

/** Parses `pattern` as the RegExp constructor would with `flags`. Never throws. */
export function parseRegex(pattern: string, flags = ''): ParsedRegex {
  const parser = new Parser(pattern, flags);
  const ast = parser.parsePattern();
  return { ast, errors: parser.errors, groups: parser.groups };
}

/* ---------- colouring ---------- */

export type TokenKind =
  | 'group' | 'lookaround' | 'class' | 'set' | 'escape' | 'quantifier'
  | 'anchor' | 'backref' | 'alternation' | 'error';

export interface RegexToken {
  start: number;
  end: number;
  kind: TokenKind;
  /** Capture group number for a group's brackets and the `|` bars directly inside it; 0 otherwise. */
  group: number;
}

/**
 * Flat, non-overlapping spans to colour the pattern with. Plain literal text
 * has no token. Inner constructs win over the ones around them.
 */
export function regexTokens(ast: PatternNode): RegexToken[] {
  const length = ast.end;
  const paint = new Int32Array(length).fill(-1);
  const kinds: { kind: TokenKind; group: number }[] = [];
  const ids = new Map<string, number>();
  const mark = (start: number, end: number, kind: TokenKind, group = 0) => {
    const key = `${kind}:${group}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = kinds.push({ kind, group }) - 1;
      ids.set(key, id);
    }
    paint.fill(id, Math.max(0, start), Math.min(length, end));
  };

  const visitAlternatives = (alts: AlternativeNode[], barGroup: number) => {
    alts.forEach((alt, i) => {
      if (i > 0) mark(alt.start - 1, alt.start, 'alternation', barGroup);
      for (const t of alt.terms) visit(t);
    });
  };

  const visitClassItem = (item: ClassItem) => {
    switch (item.type) {
      case 'set': mark(item.start, item.end, 'set'); break;
      case 'char': if (item.escape !== 'none') mark(item.start, item.end, 'escape'); break;
      case 'classRange':
        visitClassItem(item.min);
        visitClassItem(item.max);
        break;
      case 'classStrings': mark(item.start, item.end, 'escape'); break;
      case 'class': visit(item); break;
      case 'error': mark(item.start, item.end, 'error'); break;
    }
  };

  function visit(node: TermNode) {
    switch (node.type) {
      case 'group': {
        const kind: TokenKind = node.kind.includes('look') ? 'lookaround' : 'group';
        const group = node.index ?? 0;
        mark(node.start, node.openEnd, kind, group);
        if (node.closed) mark(node.end - 1, node.end, kind, group);
        visitAlternatives(node.alternatives, group);
        break;
      }
      case 'quantifier':
        visit(node.element);
        mark(node.opStart, node.end, 'quantifier');
        break;
      case 'assertion': mark(node.start, node.end, 'anchor'); break;
      case 'dot':
      case 'set': mark(node.start, node.end, 'set'); break;
      case 'char': if (node.escape !== 'none') mark(node.start, node.end, 'escape'); break;
      case 'backreference': mark(node.start, node.end, 'backref'); break;
      case 'class':
        mark(node.start, node.end, 'class');
        for (const item of node.items) visitClassItem(item);
        break;
      case 'error': mark(node.start, node.end, 'error'); break;
    }
  }

  visitAlternatives(ast.alternatives, 0);

  const tokens: RegexToken[] = [];
  let i = 0;
  while (i < length) {
    const id = paint[i];
    let j = i + 1;
    while (j < length && paint[j] === id) j++;
    if (id >= 0) tokens.push({ start: i, end: j, ...kinds[id] });
    i = j;
  }
  return tokens;
}

export interface BracketPair {
  open: [number, number];
  close: [number, number];
}

/** Opening/closing parts of every closed group and class, for matching-bracket highlights. */
export function bracketPairs(ast: PatternNode): BracketPair[] {
  const pairs: BracketPair[] = [];
  const walkItems = (items: ClassItem[]) => items.forEach((it) => it.type === 'class' && walk(it));
  function walk(node: TermNode) {
    if (node.type === 'group') {
      if (node.closed) pairs.push({ open: [node.start, node.openEnd], close: [node.end - 1, node.end] });
      node.alternatives.forEach((a) => a.terms.forEach(walk));
    } else if (node.type === 'quantifier') {
      walk(node.element);
    } else if (node.type === 'class') {
      if (node.closed) pairs.push({ open: [node.start, node.start + (node.negate ? 2 : 1)], close: [node.end - 1, node.end] });
      walkItems(node.items);
    }
  }
  ast.alternatives.forEach((a) => a.terms.forEach(walk));
  return pairs;
}
