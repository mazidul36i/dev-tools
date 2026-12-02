/*
 * Line model for the JSON Formatter output view: tokens for colouring, fold
 * ranges for "{ … }" blocks, and search matches. It is built from the output
 * text itself, so what the view shows is exactly what Copy and Download give.
 * Pretty-printed JSON never splits a string across lines, so each line can be
 * tokenised on its own.
 */

export type TokenType = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' | 'text';

export interface Token {
  type: TokenType;
  /** Offsets into the line's text. */
  start: number;
  end: number;
}

export interface JsonLine {
  text: string;
  /** Leading whitespace length in characters. */
  indent: number;
  /** Leading whitespace in columns (a tab counts as TAB_WIDTH). */
  indentWidth: number;
  /** Tokens after the leading whitespace, in order and without gaps. */
  tokens: Token[];
  /** For a line ending in "{" or "[": index of the line that closes it, else -1. */
  foldEnd: number;
  /** Offset of the opening bracket when foldEnd >= 0. */
  openAt: number;
  opener: '{' | '[' | null;
  /** Direct children of the block this line opens. */
  childCount: number;
  /** Innermost block that hides this line when folded, else -1. */
  parent: number;
  /** Position among the parent block's children (the array index inside "["), else -1. */
  childIndex: number;
  /** True for a line that starts with "}" or "]". */
  closes: boolean;
}

export interface Match {
  line: number;
  start: number;
  end: number;
}

export const TAB_WIDTH = 2;

// Order matters: keys before strings, literals before the catch-all run.
const TOKEN_RE =
  /("(?:[^"\\]|\\.)*")(?=\s*:)|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false)(?!\w)|(null)(?!\w)|([{}[\],:])|(\s+)|([^"\s{}[\],:]+|")/gy;

const GROUP_TYPES: TokenType[] = ['key', 'string', 'number', 'boolean', 'null', 'punct', 'text', 'text'];

export function tokenizeLine(text: string, from = 0): Token[] {
  const tokens: Token[] = [];
  TOKEN_RE.lastIndex = from;
  let m: RegExpExecArray | null;
  while (TOKEN_RE.lastIndex < text.length && (m = TOKEN_RE.exec(text)) !== null) {
    let g = 1;
    while (m[g] === undefined) g++;
    tokens.push({ type: GROUP_TYPES[g - 1], start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

function leading(text: string): { indent: number; indentWidth: number } {
  let i = 0;
  let width = 0;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) {
    width += text[i] === '\t' ? TAB_WIDTH : 1;
    i++;
  }
  return { indent: i, indentWidth: width };
}

const isPunct = (line: string, t: Token | undefined, chars: string) =>
  t !== undefined && t.type === 'punct' && chars.includes(line[t.start]);

export function buildJsonLines(text: string): JsonLine[] {
  if (!text) return [];
  const raw = text.split('\n');
  const lines: JsonLine[] = new Array(raw.length);
  const stack: number[] = [];

  for (let i = 0; i < raw.length; i++) {
    const lineText = raw[i];
    const { indent, indentWidth } = leading(lineText);
    const tokens = tokenizeLine(lineText, indent);
    const line: JsonLine = {
      text: lineText, indent, indentWidth, tokens,
      foldEnd: -1, openAt: -1, opener: null, childCount: 0, parent: -1, childIndex: -1, closes: false,
    };
    lines[i] = line;

    const first = tokens[0];
    if (isPunct(lineText, first, '}]') && stack.length > 0) {
      const open = stack.pop()!;
      lines[open].foldEnd = i;
      line.closes = true;
      line.parent = open;
      continue;
    }

    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      line.parent = top;
      line.childIndex = lines[top].childCount++;
    }

    let last = tokens.length - 1;
    while (last >= 0 && tokens[last].type === 'text' && !lineText.slice(tokens[last].start, tokens[last].end).trim()) last--;
    const end = tokens[last];
    if (isPunct(lineText, end, '{[')) {
      line.opener = lineText[end.start] as '{' | '[';
      line.openAt = end.start;
      stack.push(i);
    }
  }
  // Unclosed blocks (not JSON) stay unfoldable.
  for (const open of stack) {
    lines[open].opener = null;
    lines[open].openAt = -1;
  }
  return lines;
}

/** Indexes of the lines to draw, skipping the insides (and closing line) of folded blocks. */
export function visibleLineIndexes(lines: JsonLine[], collapsed: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(i);
    if (collapsed.has(i) && lines[i].foldEnd > i) i = lines[i].foldEnd;
  }
  return out;
}

/** Every opener line (all foldable blocks except the root, which stays open). */
export function foldableLines(lines: JsonLine[], includeRoot = false): number[] {
  const out: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].foldEnd > i && (includeRoot || lines[i].parent !== -1)) out.push(i);
  }
  return out;
}

/** Case-insensitive plain-text matches, line by line. */
export function findMatches(lines: JsonLine[], query: string): Match[] {
  if (!query) return [];
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const out: Match[] = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].text;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push({ line: i, start: m.index, end: m.index + m[0].length });
    }
  }
  return out;
}

/** Blocks that must be open for line `index` to be visible, innermost first. */
export function enclosingFolds(lines: JsonLine[], index: number): number[] {
  const out: number[] = [];
  for (let p = lines[index]?.parent ?? -1; p !== -1; p = lines[p].parent) out.push(p);
  return out;
}

/** Where drawn lines sit, in the scroll container's coordinates. */
export interface StickyGeometry {
  /** The drawn line covering vertical position `y`, or -1. */
  rowAt: (y: number) => number;
  /** Top of a drawn line; Infinity when it isn't drawn. */
  top: (line: number) => number;
  /** Bottom of a drawn line; Infinity when it isn't drawn. */
  bottom: (line: number) => number;
}

export interface StickyState {
  /** Opening lines to pin, outermost first. */
  lines: number[];
  /** How far (<= 0) the last pinned line is pushed up by its block's closing line. */
  offset: number;
}

export const NO_STICKY: StickyState = { lines: [], offset: 0 };

/**
 * VS Code-style sticky scroll: the opening lines of the blocks that have scrolled
 * past the top and still continue below it, outermost first, at most `max`. Slot
 * `d` sits at `scrollTop + d * rowHeight`; a block is pinned in slot `d` when the
 * line under that slot is inside it. When the block's closing line reaches the
 * slot, the pinned line is pushed up with it. The root block is never pinned.
 */
export function stickyLines(
  lines: JsonLine[],
  geometry: StickyGeometry,
  collapsed: ReadonlySet<number>,
  scrollTop: number,
  rowHeight: number,
  max: number,
): StickyState {
  const out: number[] = [];
  let offset = 0;
  for (let d = 0; d < max; d++) {
    const slotTop = scrollTop + d * rowHeight;
    const row = geometry.rowAt(slotTop);
    if (row < 0) break;
    const chain = enclosingFolds(lines, row).reverse().filter((p) => lines[p].parent !== -1);
    const line = lines[row];
    // The row itself counts once it has scrolled under the slot by more than a pixel
    // (if it is open). The pixel absorbs rounding between fractional rows and DOM offsets.
    if (line.foldEnd > row && line.parent !== -1 && !collapsed.has(row) && geometry.top(row) < slotTop - 1) chain.push(row);
    const candidate = chain[d];
    if (candidate === undefined || (d > 0 && chain[d - 1] !== out[d - 1])) break;
    out.push(candidate);
    const push = geometry.bottom(lines[candidate].foldEnd) - (slotTop + rowHeight);
    if (push < 0) {
      offset = push;
      break;
    }
  }
  return out.length ? { lines: out, offset } : NO_STICKY;
}

/**
 * The value on line `index` as text for "Copy value": a block is re-printed with
 * `indent`, a string is copied without quotes, other values as written.
 * Null when the line holds no value (a closing bracket, or text that isn't JSON).
 */
export function extractValue(lines: JsonLine[], index: number, indent: string | number = 2): string | null {
  const line = lines[index];
  if (!line || line.closes || line.tokens.length === 0) return null;
  const end = line.foldEnd > index ? line.foldEnd : index;
  let start = line.indent;
  if (line.tokens[0].type === 'key') {
    const colon = line.text.indexOf(':', line.tokens[0].end);
    if (colon === -1) return null;
    start = colon + 1;
  }
  const parts = [line.text.slice(start)];
  for (let i = index + 1; i <= end; i++) parts.push(lines[i].text);
  const source = parts.join('\n').trim().replace(/,$/, '');
  try {
    const value: unknown = JSON.parse(source);
    if (typeof value === 'string') return value;
    if (value !== null && typeof value === 'object') return JSON.stringify(value, null, indent);
    return String(value);
  } catch {
    return null;
  }
}
