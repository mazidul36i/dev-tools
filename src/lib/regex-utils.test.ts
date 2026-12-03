import { describe, expect, it } from 'vitest';
import {
  REGEX_PRESETS, REGEX_REFERENCE, expandTemplate, findMatches, formatMatches, matchesToCsv, matchesToJson, runRegex, runTests,
} from './regex-utils';
import { parseRegex } from './regex-parser';

describe('runRegex', () => {
  it('finds all matches with groups when global', () => {
    const r = runRegex(String.raw`(?<k>\w+)=(\d+)`, 'g', 'a=1, b=22');
    expect(r.matches.map((m) => [m.text, m.index, m.groups, m.named.k])).toEqual([
      ['a=1', 0, ['a', '1'], 'a'],
      ['b=22', 5, ['b', '22'], 'b'],
    ]);
    expect(r.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('reports where each group matched', () => {
    const [m] = runRegex(String.raw`(\w+)@(x)?(\w+)`, '', 'me@home').matches;
    expect(m.groupRanges).toEqual([[0, 2], undefined, [3, 7]]);
  });

  it('returns only the first match without g', () => {
    expect(runRegex('o', '', 'foo').matches).toHaveLength(1);
  });

  it('survives empty matches, including astral characters in unicode mode', () => {
    expect(runRegex('x*', 'g', 'ab').matches.map((m) => m.index)).toEqual([0, 1, 2]);
    expect(runRegex('(?:)', 'gu', '😀a').matches.map((m) => m.index)).toEqual([0, 2, 3]);
  });

  it('applies the match limit, but not to the List output', () => {
    const r = runRegex('a', 'g', 'aaaa', { limit: 2, list: { format: 'template', template: '$&', unique: false, sort: false } });
    expect(r.matches).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect([r.list, r.listCount]).toEqual(['aaaa', 4]);
    expect(runRegex('a', 'g', 'aa', { limit: 2 }).truncated).toBe(false);
  });

  it('replaces with group references', () => {
    expect(runRegex(String.raw`(\w+)@(\w+)`, 'g', 'me@home you@work', { replacement: '$2:$1' }).replaced).toBe('home:me work:you');
  });

  it('reports syntax errors', () => {
    expect(runRegex('(', 'g', 'x').error).toMatch(/Unterminated group|missing \)/i);
  });

  it('runs tests even with an empty pattern', () => {
    expect(runRegex('', 'g', '', { tests: [{ id: '1', text: 'x', expect: 'match' }] }).tests).toEqual([{ id: '1', pass: true, match: '', index: 0 }]);
  });
});

describe('expandTemplate', () => {
  const input = 'k1=v1;key2=;x=9';
  const re = /(?<key>[a-z]+)(\d)?=(\w*)/g;
  const templates = ['$&', '$1|$2|$3', '$<key>', '$$1', '$10', '$01', '$0', '$4', '$<nope>', '$<key', '$`', "$'", 'a$', '$', '[$3]'];

  it('agrees with String.prototype.replace', () => {
    const matches = findMatches(re, input).matches;
    for (const t of templates) {
      const ours = matches.map((m) => expandTemplate(t, m, input)).join('');
      const engine = [...input.matchAll(re)].map((m) => m[0].replace(new RegExp(re.source), t.replace(/\$`|\$'/g, ''))).join('');
      if (t === '$`' || t === "$'") continue; // context-dependent; checked below
      expect(ours, t).toBe(engine);
    }
  });

  it('handles $` and $\' with the whole input', () => {
    const [m] = findMatches(/b/, 'abc').matches;
    expect(expandTemplate("[$`|$']", m, 'abc')).toBe('[a|c]');
  });

  it('treats $<…> literally without named groups', () => {
    const [m] = findMatches(/(a)/, 'a').matches;
    expect(expandTemplate('$<x>', m, 'a')).toBe('$<x>');
  });

  it('expands \\n and \\t only when asked', () => {
    const [m] = findMatches(/a/, 'a').matches;
    expect(expandTemplate('$&\\n\\t\\\\', m, 'a', true)).toBe('a\n\t\\');
    expect(expandTemplate('$&\\n', m, 'a')).toBe('a\\n');
  });
});

describe('formatMatches', () => {
  const text = 'b=2, a=1, b=2';
  const { matches } = findMatches(/(\w)=(\d)/g, text);

  it('applies the template with unique and sort', () => {
    expect(formatMatches(matches, text, { format: 'template', template: '$1\\n', unique: false, sort: false })).toBe('b\na\nb\n');
    expect(formatMatches(matches, text, { format: 'template', template: '$1\\n', unique: true, sort: true })).toBe('a\nb\n');
  });

  it('sorts numbers naturally', () => {
    const { matches: nums } = findMatches(/\d+/g, '10 9 100');
    expect(formatMatches(nums, '', { format: 'template', template: '$& ', unique: false, sort: true })).toBe('9 10 100 ');
  });

  it('exports JSON', () => {
    const json = JSON.parse(matchesToJson(findMatches(/(?<n>a)(b)?/g, 'a').matches));
    expect(json).toEqual([{ match: 'a', index: 0, end: 1, groups: ['a', null], named: { n: 'a' } }]);
  });

  it('exports CSV with quoting and group names', () => {
    const { matches: m } = findMatches(/([^;]+)/g, 'a,b;"q";x\ny');
    expect(matchesToCsv(m, ['value'])).toBe('match,index,end,value\n"a,b",0,3,"a,b"\n"""q""",4,7,"""q"""\n"x\ny",8,11,"x\ny"');
  });
});

describe('runTests', () => {
  const cases = [
    { id: 'a', text: 'abc123', expect: 'match' as const },
    { id: 'b', text: 'abc', expect: 'no-match' as const },
    { id: 'c', text: '123', expect: 'full' as const },
    { id: 'd', text: '123x', expect: 'full' as const },
  ];

  it('checks each expectation', () => {
    expect(runTests(String.raw`\d+`, 'g', cases)).toEqual([
      { id: 'a', pass: true, match: '123', index: 3 },
      { id: 'b', pass: true, match: undefined, index: undefined },
      { id: 'c', pass: true, match: '123', index: 0 },
      { id: 'd', pass: false, match: undefined, index: undefined },
    ]);
  });

  it('finds a full match even when the first match is shorter', () => {
    expect(runTests('a|ab', '', [{ id: '1', text: 'ab', expect: 'full' }])[0].pass).toBe(true);
  });

  it('fails every case for an invalid pattern', () => {
    expect(runTests('(', '', cases).every((r) => !r.pass)).toBe(true);
  });
});

describe('presets', () => {
  it('compile, parse cleanly and match their samples', () => {
    expect(REGEX_PRESETS.length).toBeGreaterThanOrEqual(20);
    for (const p of REGEX_PRESETS) {
      expect(parseRegex(p.pattern, p.flags).errors, p.name).toEqual([]);
      expect(runRegex(p.pattern, p.flags, p.sample).matches[0]?.text, p.name).toBe(p.sample);
    }
  });

  it('have unique names', () => {
    expect(new Set(REGEX_PRESETS.map((p) => p.name)).size).toBe(REGEX_PRESETS.length);
  });
});

describe('reference', () => {
  it('only inserts valid pattern pieces', () => {
    for (const cat of REGEX_REFERENCE.filter((c) => c.target === 'pattern')) {
      for (const item of cat.items) {
        const text = item.insert ?? item.token;
        if (['*', '+', '?', '{3}', '{3,}', '{3,5}', '*?'].includes(text)) continue; // quantifiers need something before them
        const flags = /\\[pPu]\{/.test(text) ? 'u' : '';
        const pattern = text === '\\1' ? `(a)${text}` : text === '\\k<name>' ? `(?<name>a)${text}` : text;
        if (text.startsWith('(?i:')) continue; // modifiers: not in every engine yet
        expect(() => new RegExp(pattern, flags), text).not.toThrow();
      }
    }
  });
});
