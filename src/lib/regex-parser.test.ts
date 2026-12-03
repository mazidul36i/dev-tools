import { describe, expect, it } from 'vitest';
import { bracketPairs, parseRegex, regexTokens, type GroupNode, type QuantifierNode } from './regex-parser';
import { REGEX_PRESETS } from './regex-utils';

const terms = (pattern: string, flags = '') => parseRegex(pattern, flags).ast.alternatives[0].terms;
const isValid = (pattern: string, flags: string) => {
  try {
    new RegExp(pattern, flags);
    return true;
  } catch {
    return false;
  }
};

describe('parseRegex: structure', () => {
  it('reads literals, sets, assertions and quantifiers', () => {
    const t = terms(String.raw`^a\d+?.$`);
    expect(t.map((n) => n.type)).toEqual(['assertion', 'char', 'quantifier', 'dot', 'assertion']);
    const q = t[2] as QuantifierNode;
    expect([q.min, q.max, q.lazy, q.element.type, q.opStart, q.end]).toEqual([1, Infinity, true, 'set', 4, 6]);
  });

  it('reads brace quantifiers', () => {
    const [a, b, c] = terms('a{2}b{2,}c{2,5}') as QuantifierNode[];
    expect([a.min, a.max, b.min, b.max, c.min, c.max]).toEqual([2, 2, 2, Infinity, 2, 5]);
  });

  it('numbers capture groups, including named and nested ones', () => {
    const r = parseRegex('(a(?<inner>b))(?:c)(d)');
    expect(r.groups.map((g) => [g.index, g.name, g.start, g.end])).toEqual([
      [1, undefined, 0, 14], [2, 'inner', 2, 13], [3, undefined, 19, 22],
    ]);
    const nc = r.ast.alternatives[0].terms[1] as GroupNode;
    expect([nc.kind, nc.index, nc.openEnd]).toEqual(['noncapture', undefined, 17]);
  });

  it('reads lookarounds and modifier groups', () => {
    const kinds = terms('(?=a)(?!b)(?<=c)(?<!d)(?i-m:e)').map((n) => (n as GroupNode).kind);
    expect(kinds).toEqual(['lookahead', 'negativeLookahead', 'lookbehind', 'negativeLookbehind', 'modifiers']);
    const mod = terms('(?i-m:e)')[0] as GroupNode;
    expect([mod.add, mod.remove]).toEqual(['i', 'm']);
  });

  it('splits alternatives with their ranges', () => {
    const alts = parseRegex('ab|c|').ast.alternatives;
    expect(alts.map((a) => [a.start, a.end, a.terms.length])).toEqual([[0, 2, 2], [3, 4, 1], [5, 5, 0]]);
  });

  it('reads escapes', () => {
    const t = terms(String.raw`\n\x41\u0042\cJ\0\.`);
    expect(t.map((n) => n.type === 'char' && [n.value, n.escape])).toEqual([
      [10, 'control'], [65, 'hex'], [66, 'unicode'], [10, 'controlLetter'], [0, 'null'], [46, 'identity'],
    ]);
  });

  it('reads backreferences by number and name', () => {
    const t = terms(String.raw`(?<q>a)\1\k<q>`);
    expect(t.slice(1).map((n) => n.type === 'backreference' && [n.ref, n.resolved])).toEqual([[1, true], ['q', true]]);
  });

  it('reads character classes with ranges and escapes', () => {
    const [cls] = terms(String.raw`[^a-z\d_-]`);
    expect(cls.type === 'class' && [cls.negate, cls.items.map((i) => i.type)]).toEqual([true, ['classRange', 'set', 'char', 'char']]);
  });
});

describe('parseRegex: Annex B vs unicode mode', () => {
  it('treats \\p as a property only with u', () => {
    expect(terms(String.raw`\p{L}`, 'u')[0]).toMatchObject({ type: 'set', kind: 'property', key: 'L' });
    expect(terms(String.raw`\p{Script=Greek}`, 'u')[0]).toMatchObject({ key: 'Script', value: 'Greek' });
    expect(terms(String.raw`\p{L}`)[0]).toMatchObject({ type: 'char', value: 'p'.charCodeAt(0) });
  });

  it('accepts a lone brace without u and rejects it with u', () => {
    expect(parseRegex('a{').errors).toEqual([]);
    expect(parseRegex('a{', 'u').errors[0]).toMatchObject({ start: 1, message: 'Lone quantifier brackets' });
  });

  it('reads \\12 as an octal escape when there is no group 12', () => {
    expect(terms(String.raw`\12`)[0]).toMatchObject({ type: 'char', value: 10, escape: 'octal' });
    expect(parseRegex(String.raw`\12`, 'u').errors).toHaveLength(1);
  });

  it('reads astral characters as one character only with u', () => {
    expect(terms('😀', 'u')).toHaveLength(1);
    expect(terms('😀')).toHaveLength(2);
  });

  it('parses v-flag set operations, nested classes and strings', () => {
    const [cls] = terms(String.raw`[\p{L}&&[a-z]]`, 'v');
    expect(cls.type === 'class' && [cls.op, cls.items.map((i) => i.type)]).toEqual(['intersection', ['set', 'class']]);
    const [sub] = terms(String.raw`[\w--\q{ab|c}]`, 'v');
    expect(sub.type === 'class' && sub.op).toBe('subtraction');
    expect(sub.type === 'class' && sub.items[1]).toMatchObject({ type: 'classStrings', strings: ['ab', 'c'] });
    expect(parseRegex('[a-]', 'v').errors).toHaveLength(1);
  });
});

describe('parseRegex: errors', () => {
  it('reports positions', () => {
    expect(parseRegex('a(b').errors).toEqual([{ start: 1, end: 2, message: 'Unterminated group' }]);
    expect(parseRegex('ab)').errors).toEqual([{ start: 2, end: 3, message: 'Unmatched ")"' }]);
    expect(parseRegex('*a').errors).toEqual([{ start: 0, end: 1, message: 'Nothing to repeat' }]);
    expect(parseRegex('[z-a]').errors[0]).toMatchObject({ start: 1, end: 4, message: 'Range out of order in character class' });
    expect(parseRegex('a{3,1}').errors[0]).toMatchObject({ start: 1, end: 6 });
    expect(parseRegex('[abc').errors[0]).toMatchObject({ start: 0, message: 'Unterminated character class' });
    expect(parseRegex('a\\').errors[0]).toMatchObject({ start: 1, message: '\\ at end of pattern' });
    expect(parseRegex('(?<1a>x)').errors[0].message).toBe('Invalid capture group name');
    expect(parseRegex(String.raw`(?<a>x)\k<b>`).errors[0].message).toMatch(/Invalid named capture/);
    expect(parseRegex('^*').errors[0].message).toBe('Nothing to repeat');
    expect(parseRegex('(?<=a)+').errors[0].message).toBe('Nothing to repeat');
  });

  it('allows a repeated group name only in different alternatives', () => {
    expect(parseRegex('(?<a>x)(?<a>y)').errors[0]).toMatchObject({ start: 7, end: 12, message: 'Duplicate capture group name: a' });
    expect(parseRegex('(?<a>x)|(?<a>y)').errors).toEqual([]);
    expect(parseRegex('((?<a>x)|(?<a>y))(?<a>z)').errors).toHaveLength(1);
  });

  it('checks Unicode property names with the engine', () => {
    expect(parseRegex(String.raw`\p{Foo}`, 'u').errors[0]).toMatchObject({ start: 0, end: 7, message: 'Invalid property name' });
    expect(parseRegex(String.raw`\p{Script=Greek}\P{Lu}`, 'u').errors).toEqual([]);
  });

  it('keeps going after an error', () => {
    const r = parseRegex('a)b(c');
    expect(r.errors.map((e) => e.message)).toEqual(['Unmatched ")"', 'Unterminated group']);
    expect(r.groups).toHaveLength(1);
  });
});

describe('parseRegex agrees with the engine', () => {
  const corpus = [
    ...REGEX_PRESETS.map((p) => [p.pattern, p.flags] as const),
    [String.raw`(?<year>\d{4})-(?<m>\d\d)\k<year>`, 'g'],
    [String.raw`[\]\\^-]`, ''], ['[]', ''], ['[^]', 's'], [String.raw`\cA\c1`, ''], [String.raw`[\c1]`, ''],
    [String.raw`\u{1F600}+`, 'u'], [String.raw`\uD83D\uDE00`, 'u'], [String.raw`[\p{Emoji}--\p{ASCII}]`, 'v'],
    [String.raw`(?:a|b)*?c{0}`, 'y'], [String.raw`\b\B^$`, 'm'], [String.raw`(?=a)*`, ''], ['a{,5}', ''], ['}', ''], [']', ''],
    [String.raw`\8\9\a\e`, ''], [String.raw`[\b]`, ''], [String.raw`\/`, 'u'], [String.raw`[\-]`, 'u'],
  ] as const;

  it('reports no errors for valid patterns', () => {
    for (const [p, f] of corpus) {
      expect(isValid(p, f), `${p} /${f} should be valid`).toBe(true);
      expect(parseRegex(p, f).errors, `${p} /${f}`).toEqual([]);
    }
  });

  it('never throws, and never flags a pattern the engine accepts', () => {
    const alphabet = ['a', 'b', '\\', '(', ')', '[', ']', '{', '}', '?', '*', '+', '|', '^', '$', '-', ',', '1', '2', '<', '>', '=', '!', ':', 'k', 'p', 'd', 'u', 'x', 'c', '.', '&', 'q'];
    let seed = 42;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let n = 0; n < 4000; n++) {
      const len = 1 + Math.floor(rand() * 10);
      let p = '';
      for (let i = 0; i < len; i++) p += alphabet[Math.floor(rand() * alphabet.length)];
      for (const flags of ['', 'u', 'v']) {
        const r = parseRegex(p, flags);
        if (isValid(p, flags)) expect(r.errors, `${p} /${flags}`).toEqual([]);
      }
    }
  });
});

describe('regexTokens and bracketPairs', () => {
  it('colours constructs and leaves literals plain', () => {
    const tokens = regexTokens(parseRegex(String.raw`a(\d+|[x-z])$`).ast);
    expect(tokens.map((t) => [t.start, t.end, t.kind, t.group])).toEqual([
      [1, 2, 'group', 1], [2, 4, 'set', 0], [4, 5, 'quantifier', 0], [5, 6, 'alternation', 1],
      [6, 11, 'class', 0], [11, 12, 'group', 1], [12, 13, 'anchor', 0],
    ]);
  });

  it('pairs brackets', () => {
    expect(bracketPairs(parseRegex('(a[^b])').ast)).toEqual([
      { open: [0, 1], close: [6, 7] },
      { open: [2, 4], close: [5, 6] },
    ]);
  });

  it('tags capture group brackets with their number', () => {
    expect(regexTokens(parseRegex('((a))(?:b|c)').ast).map((tk) => [tk.kind, tk.group])).toEqual([
      ['group', 1], ['group', 2], ['group', 2], ['group', 1], ['group', 0], ['alternation', 0], ['group', 0],
    ]);
  });
});
