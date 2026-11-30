import { describe, it, expect } from 'vitest';
import {
  buildJsonLines, tokenizeLine, visibleLineIndexes, foldableLines, findMatches, enclosingFolds, extractValue,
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
