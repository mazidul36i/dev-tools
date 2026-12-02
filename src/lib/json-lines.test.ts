import { describe, it, expect } from 'vitest';
import {
  buildJsonLines, tokenizeLine, visibleLineIndexes, foldableLines, findMatches, enclosingFolds, extractValue,
  stickyLines, NO_STICKY, type JsonLine, type StickyGeometry,
} from './json-lines';

const SAMPLE = {
  id: 42,
  name: 'DevTools',
  active: true,
  tags: ['json', 'format'],
  owner: { login: 'octo', plan: null },
  stats: { stars: 1280, ratio: 0.97 },
  empty: {},
  none: [],
  tricky: 'has { braces } [x], "quotes": and \\ slashes',
};

const text = (lines: ReturnType<typeof buildJsonLines>) => lines.map((l) => l.text).join('\n');
const tokenText = (line: string) => tokenizeLine(line).map((t) => `${t.type}:${line.slice(t.start, t.end)}`);

describe('tokenizeLine', () => {
  it('classifies keys, values and punctuation', () => {
    expect(tokenText('"a": "b",')).toEqual(['key:"a"', 'punct::', 'text: ', 'string:"b"', 'punct:,']);
    expect(tokenText('-1.5e3, true, false, null')).toEqual([
      'number:-1.5e3', 'punct:,', 'text: ', 'boolean:true', 'punct:,', 'text: ', 'boolean:false', 'punct:,', 'text: ', 'null:null',
    ]);
  });

  it('keeps escaped quotes and brackets inside a string', () => {
    expect(tokenText('"x\\"{[": "]}\\\\"')).toEqual(['key:"x\\"{["', 'punct::', 'text: ', 'string:"]}\\\\"']);
  });

  it('covers text that is not JSON without gaps', () => {
    const line = 'not "closed json';
    const tokens = tokenizeLine(line);
    expect(tokens.map((t) => line.slice(t.start, t.end)).join('')).toBe(line);
    expect(tokens.every((t, i) => i === 0 || t.start === tokens[i - 1].end)).toBe(true);
  });
});

describe('buildJsonLines', () => {
  for (const indent of [2, 4, '\t'] as const) {
    it(`reproduces JSON.stringify output with indent ${JSON.stringify(indent)}`, () => {
      const out = JSON.stringify(SAMPLE, null, indent);
      const lines = buildJsonLines(out);
      expect(text(lines)).toBe(out);
      for (const l of lines) {
        const covered = l.tokens.map((t) => l.text.slice(t.start, t.end)).join('');
        expect(l.text.slice(0, l.indent) + covered).toBe(l.text);
      }
    });
  }

  it('pairs every opening line with its closing line', () => {
    const lines = buildJsonLines(JSON.stringify(SAMPLE, null, 2));
    const opens = lines.map((l, i) => [i, l] as const).filter(([, l]) => l.foldEnd >= 0);
    // root, tags, owner, stats
    expect(opens.map(([i]) => lines[i].text.trim())).toEqual(['{', '"tags": [', '"owner": {', '"stats": {']);
    for (const [i, l] of opens) {
      expect(lines[l.foldEnd].closes).toBe(true);
      expect(lines[l.foldEnd].indent).toBe(l.indent);
      expect(lines[l.foldEnd].parent).toBe(i);
    }
    expect(lines[0].foldEnd).toBe(lines.length - 1);
    expect(lines[0].childCount).toBe(Object.keys(SAMPLE).length);
    const tags = opens.find(([, l]) => l.opener === '[')![1];
    expect(tags.childCount).toBe(2);
  });

  it('does not fold empty containers, brackets inside strings or minified JSON', () => {
    const lines = buildJsonLines(JSON.stringify(SAMPLE, null, 2));
    const foldable = lines.filter((l) => l.foldEnd >= 0).length;
    expect(foldable).toBe(4);
    const minified = buildJsonLines(JSON.stringify(SAMPLE));
    expect(minified).toHaveLength(1);
    expect(minified[0].foldEnd).toBe(-1);
  });

  it('handles a stringified document as one string token', () => {
    const out = JSON.stringify(JSON.stringify({ a: [1, { b: 2 }] }));
    const [line] = buildJsonLines(out);
    expect(line.tokens).toHaveLength(1);
    expect(line.tokens[0].type).toBe('string');
  });

  it('returns no lines for empty text and leaves unclosed blocks unfoldable', () => {
    expect(buildJsonLines('')).toEqual([]);
    const lines = buildJsonLines('{\n  "a": [\n    1');
    expect(lines.every((l) => l.foldEnd === -1 && l.opener === null)).toBe(true);
  });
});

describe('folding helpers', () => {
  const lines = buildJsonLines(JSON.stringify(SAMPLE, null, 2));
  const ownerLine = lines.findIndex((l) => l.text.includes('"owner"'));

  it('hides the inside and closing line of a folded block', () => {
    const all = visibleLineIndexes(lines, new Set());
    expect(all).toHaveLength(lines.length);
    const folded = visibleLineIndexes(lines, new Set([ownerLine]));
    expect(folded).toHaveLength(lines.length - 3);
    expect(folded).toContain(ownerLine);
    expect(folded).toContain(lines[ownerLine].foldEnd + 1);
    expect(visibleLineIndexes(lines, new Set([0]))).toEqual([0]);
  });

  it('lists blocks to collapse, keeping the root open by default', () => {
    expect(foldableLines(lines).map((i) => lines[i].text.trim())).toEqual(['"tags": [', '"owner": {', '"stats": {']);
    expect(foldableLines(lines, true)[0]).toBe(0);
  });

  it('finds the blocks that enclose a line', () => {
    const login = lines.findIndex((l) => l.text.includes('"login"'));
    expect(enclosingFolds(lines, login)).toEqual([ownerLine, 0]);
    expect(enclosingFolds(lines, lines[ownerLine].foldEnd)).toEqual([ownerLine, 0]);
    expect(enclosingFolds(lines, 0)).toEqual([]);
  });
});

describe('findMatches', () => {
  const lines = buildJsonLines(JSON.stringify(SAMPLE, null, 2));

  it('matches case-insensitively with regex characters escaped', () => {
    const m = findMatches(lines, 'DEVTOOLS');
    expect(m).toHaveLength(1);
    expect(lines[m[0].line].text.slice(m[0].start, m[0].end)).toBe('DevTools');
    expect(findMatches(lines, '[x]')).toHaveLength(1);
    expect(findMatches(lines, '')).toEqual([]);
  });

  it('counts every occurrence on a line', () => {
    const one = buildJsonLines('"aaa"');
    expect(findMatches(one, 'a')).toHaveLength(3);
  });
});

describe('extractValue', () => {
  const lines = buildJsonLines(JSON.stringify(SAMPLE, null, 2));
  const at = (needle: string) => lines.findIndex((l) => l.text.includes(needle));

  it('copies a block as re-printed JSON', () => {
    expect(extractValue(lines, at('"owner"'))).toBe(JSON.stringify(SAMPLE.owner, null, 2));
    expect(extractValue(lines, at('"tags"'), 4)).toBe(JSON.stringify(SAMPLE.tags, null, 4));
    expect(extractValue(lines, 0)).toBe(JSON.stringify(SAMPLE, null, 2));
  });

  it('copies strings without quotes and other values as written', () => {
    expect(extractValue(lines, at('"name"'))).toBe('DevTools');
    expect(extractValue(lines, at('"id"'))).toBe('42');
    expect(extractValue(lines, at('"plan"'))).toBe('null');
    expect(extractValue(lines, at('"tricky"'))).toBe(SAMPLE.tricky);
    expect(extractValue(lines, at('"empty"'))).toBe('{}');
    expect(extractValue(lines, at('"json"'))).toBe('json');
  });

  it('returns null for closing lines and non-JSON', () => {
    expect(extractValue(lines, lines[at('"owner"')].foldEnd)).toBeNull();
    expect(extractValue(buildJsonLines('nope'), 0)).toBeNull();
  });
});

describe('stickyLines', () => {
  // 0 {                 9   "items": [        18       "id": 2,
  // 1   "name": "x",    10    {               19       "tags": [
  // 2   "owner": {      11      "id": 1,      20         "c"
  // 3     "login": …,   12      "tags": [     21       ]
  // 4     "plan": {     13        "a",        22     }
  // 5       "tier": …,  14        "b"         23   ],
  // 6       "seats": 5  15      ]             24   "end": true
  // 7     }             16    },              25 }
  // 8   },              17    {
  const lines = buildJsonLines(JSON.stringify({
    name: 'x',
    owner: { login: 'octo', plan: { tier: 'pro', seats: 5 } },
    items: [{ id: 1, tags: ['a', 'b'] }, { id: 2, tags: ['c'] }],
    end: true,
  }, null, 2));
  const H = 20;

  /** Every visible line drawn H pixels tall, one after another. */
  function uniform(all: JsonLine[], collapsed: ReadonlySet<number>): StickyGeometry {
    const visible = visibleLineIndexes(all, collapsed);
    const pos = new Map(visible.map((line, k) => [line, k] as const));
    return {
      rowAt: (y) => {
        const k = Math.floor(y / H);
        return k >= 0 && k < visible.length ? visible[k] : -1;
      },
      top: (line) => (pos.has(line) ? pos.get(line)! * H : Infinity),
      bottom: (line) => (pos.has(line) ? (pos.get(line)! + 1) * H : Infinity),
    };
  }
  const sticky = (scrollTop: number, max = 5, collapsed: ReadonlySet<number> = new Set()) =>
    stickyLines(lines, uniform(lines, collapsed), collapsed, scrollTop, H, max);

  it('matches the layout in the comment', () => {
    expect(lines).toHaveLength(26);
    expect(lines[4].text.trim()).toBe('"plan": {');
    expect(lines[17].text.trim()).toBe('{');
  });

  it('pins nothing at the top and never pins the root', () => {
    expect(sticky(0)).toBe(NO_STICKY);
    expect(sticky(20)).toBe(NO_STICKY);
    // "owner" exactly at the top is visible itself.
    expect(sticky(40)).toBe(NO_STICKY);
  });

  it('pins a block once its opening line scrolls under the top', () => {
    expect(sticky(50)).toEqual({ lines: [2], offset: 0 });
  });

  it('pins nested blocks outermost first', () => {
    expect(sticky(100)).toEqual({ lines: [2, 4], offset: 0 });
    expect(sticky(250)).toEqual({ lines: [9, 10, 12], offset: 0 });
  });

  it('keeps the outermost lines when limited', () => {
    expect(sticky(250, 2)).toEqual({ lines: [9, 10], offset: 0 });
    expect(sticky(250, 0)).toBe(NO_STICKY);
  });

  it("pushes a pinned line up when its block's closing line reaches it", () => {
    // "plan" closes on line 7 (140–160); slot 1 is 145–165.
    expect(sticky(125)).toEqual({ lines: [2, 4], offset: -5 });
    // Once the closing line has passed the slot, the block is no longer pinned.
    expect(sticky(150)).toEqual({ lines: [2], offset: 0 });
    expect(sticky(165)).toEqual({ lines: [2], offset: -5 });
    // "items" is at the top and visible itself.
    expect(sticky(180)).toBe(NO_STICKY);
  });

  it('does not push for closing lines that are not drawn', () => {
    const far: StickyGeometry = { ...uniform(lines, new Set()), bottom: () => Infinity };
    expect(stickyLines(lines, far, new Set(), 125, H, 5)).toEqual({ lines: [2, 4], offset: 0 });
  });

  it('never pins a folded block', () => {
    // With the first item folded, line 10 is one row and line 17 follows it.
    const folded = new Set([10]);
    expect(sticky(205, 5, folded)).toEqual({ lines: [9, 17], offset: 0 });
  });

  it('records the array index of each element', () => {
    expect(lines[10].childIndex).toBe(0);
    expect(lines[17].childIndex).toBe(1);
    expect(lines[14].childIndex).toBe(1);
    expect(lines[0].childIndex).toBe(-1);
  });
});
