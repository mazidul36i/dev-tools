import { describe, expect, it } from 'vitest';
import { describeQuantifier, explainPathAt, explainRegex, ordinal, type ExplainNode } from './regex-explain';

/** "token — title — text" lines, indented by depth, for readable assertions. */
function outline(nodes: ExplainNode[], indent = ''): string[] {
  return nodes.flatMap((n) => [
    `${indent}${[n.token, n.title, n.text].filter(Boolean).join(' | ')}`,
    ...outline(n.children, `${indent}  `),
  ]);
}

describe('explainRegex', () => {
  it('explains groups, quantifiers, sets and anchors', () => {
    expect(outline(explainRegex(String.raw`^(\w+)@ex\.com$`))).toEqual([
      '^ | asserts position at the start of the string',
      '(\\w+) | 1st Capturing Group',
      '  \\w+ | matches any word character (equivalent to `[a-zA-Z0-9_]`)',
      '    + | matches the previous token between one and unlimited times, as many times as possible, giving back as needed (greedy)',
      '@ex | matches the characters `@ex` literally (case sensitive)',
      '\\. | matches the character `.` literally',
      'com | matches the characters `com` literally (case sensitive)',
      '$ | asserts position at the end of the string',
    ]);
  });

  it('follows the flags', () => {
    const lines = outline(explainRegex('^a.$', 'ims'));
    expect(lines).toContain('^ | asserts position at the start of a line');
    expect(lines).toContain('a | matches the character `a` literally (case insensitive)');
    expect(lines).toContain('. | matches any character, including line breaks');
    expect(lines[lines.length - 4]).toBe('ims | Global pattern flags');
    expect(lines[lines.length - 3]).toMatch(/^ {2}i \| insensitive/);
  });

  it('applies modifier groups to their contents only', () => {
    const lines = outline(explainRegex('(?i:a)b'));
    expect(lines).toContain('(?i:a) | Modifier Group | turns on case insensitive matching inside the group');
    expect(lines).toContain('  a | matches the character `a` literally (case insensitive)');
    expect(lines).toContain('b | matches the character `b` literally (case sensitive)');
  });

  it('lists alternatives', () => {
    expect(outline(explainRegex('(?:cat|dog|)'))).toEqual([
      '(?:cat|dog|) | Non-capturing Group',
      '  cat | 1st Alternative',
      '    cat | matches the characters `cat` literally (case sensitive)',
      '  dog | 2nd Alternative',
      '    dog | matches the characters `dog` literally (case sensitive)',
      '  3rd Alternative | matches the empty string (always succeeds)',
    ]);
  });

  it('explains character classes', () => {
    expect(outline(explainRegex(String.raw`[^a-z\d_.-]`))).toEqual([
      '[^a-z\\d_.-] | Negated Character Class | matches a single character not present in the list below',
      '  a-z | matches a single character in the range between `a` (U+0061) and `z` (U+007A) (case sensitive)',
      '  \\d | matches a digit (equivalent to `[0-9]`)',
      '  _.- | matches a single character in the list `_.-`',
    ]);
  });

  it('notes that a repeated capturing group keeps only the last iteration', () => {
    const [group] = explainRegex('(ab)+');
    expect(group.token).toBe('(ab)+');
    expect(group.children.map((c) => c.kind)).toEqual(['quantifier', 'note', 'literal']);
  });

  it('explains named groups, backreferences, lookarounds and properties', () => {
    const lines = outline(explainRegex(String.raw`(?<q>['"])\k<q>(?<=x)\p{Script=Greek}\P{Lu}`, 'u'));
    expect(lines[0]).toBe('(?<q>[\'"]) | Named Capture Group q | group 1');
    expect(lines).toContain('\\k<q> | matches the same text as most recently matched by the group named `q`');
    expect(lines).toContain('(?<=x) | Positive Lookbehind | asserts that what comes before matches the pattern below, without consuming characters');
    expect(lines).toContain('\\p{Script=Greek} | matches any character in the Greek script');
    expect(lines).toContain('\\P{Lu} | matches any character that is not an uppercase letter (Unicode category Lu)');
  });

  it('describes escapes and invisible characters', () => {
    const lines = outline(explainRegex(String.raw`\t\x41 `));
    expect(lines).toEqual([
      '\\t | matches a tab character (U+0009)',
      '\\x41 | matches the character `A` (U+0041) (case sensitive)',
      '  | matches a space (U+0020) literally',
    ]);
  });

  it('keeps errors in the tree', () => {
    expect(outline(explainRegex('a)'))).toContain(') | Error | Unmatched ")"');
  });
});

describe('helpers', () => {
  it('ordinal', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th'],
    );
  });

  it('describeQuantifier', () => {
    expect(describeQuantifier({ min: 2, max: 2, lazy: false })).toBe('matches the previous token exactly 2 times');
    expect(describeQuantifier({ min: 0, max: 1, lazy: true })).toMatch(/^matches the previous token between zero and one times, as few times as possible/);
    expect(describeQuantifier({ min: 3, max: Infinity, lazy: false })).toMatch(/between 3 and unlimited times/);
  });

  it('explainPathAt finds the deepest node under the caret', () => {
    const nodes = explainRegex(String.raw`a(b\d+)c`);
    // caret inside \d
    expect(explainPathAt(nodes, 4)).toEqual(['r.1', 'r.1.1']);
    // caret on the quantifier
    expect(explainPathAt(nodes, 5)).toEqual(['r.1', 'r.1.1', 'r.1.1.q']);
    // caret right after the last character still finds it
    expect(explainPathAt(nodes, 8)).toEqual(['r.2']);
  });
});
