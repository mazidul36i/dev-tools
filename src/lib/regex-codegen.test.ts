import { describe, expect, it } from 'vitest';
import { CODE_LANGS, escapeDelimiter, generateCode, parseReplacement, type CodeGenInput } from './regex-codegen';
import { parseRegex } from './regex-parser';

const base: CodeGenInput = { pattern: String.raw`(\w+)@(\w+)`, flags: 'g', mode: 'match', replacement: '', text: 'me@home' };
const gen = (lang: Parameters<typeof generateCode>[0], over: Partial<CodeGenInput> = {}) => generateCode(lang, { ...base, ...over });

describe('generateCode', () => {
  it('produces a snippet for every language and mode', () => {
    for (const lang of CODE_LANGS) {
      for (const mode of ['match', 'replace'] as const) {
        for (const flags of ['g', '']) {
          const { code } = gen(lang, { mode, flags, replacement: '$2' });
          expect(code.length, `${lang} ${mode} ${flags}`).toBeGreaterThan(40);
        }
      }
    }
  });

  it('writes JavaScript literals with escaped slashes', () => {
    expect(gen('js', { pattern: 'a/b', flags: 'gi' }).code).toContain('const regex = /a\\/b/gi;');
    expect(gen('js', { pattern: '', flags: '' }).code).toContain('const regex = /(?:)/;');
    expect(gen('js', { flags: '' }).code).toContain('regex.exec(str)');
    expect(gen('js').code).toContain('str.matchAll(regex)');
  });

  it('maps flags to each language', () => {
    expect(gen('py', { flags: 'gims' }).code).toContain('re.IGNORECASE | re.MULTILINE | re.DOTALL');
    expect(gen('java', { flags: 'iu' }).code).toContain('Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE');
    expect(gen('cs', { flags: 'im' }).code).toContain('RegexOptions.IgnoreCase | RegexOptions.Multiline');
    expect(gen('go', { flags: 'gis' }).code).toContain('regexp.MustCompile(`(?is)(\\w+)@(\\w+)`)');
    expect(gen('rs', { flags: 'm' }).code).toContain('Regex::new(r"(?m)(\\w+)@(\\w+)")');
    expect(gen('php', { flags: 'giu', pattern: 'a$' }).code).toContain("$re = '/a$/iuD';");
  });

  it('quotes patterns safely', () => {
    const p = String.raw`"q'\d`;
    expect(gen('py', { pattern: p }).code).toContain(`re.compile(${JSON.stringify(p)})`);
    expect(gen('py', { pattern: String.raw`"\d` }).code).toContain(String.raw`re.compile(r'"\d')`);
    expect(gen('java', { pattern: p }).code).toContain(`Pattern.compile(${JSON.stringify(p)})`);
    expect(gen('cs', { pattern: String.raw`"\d` }).code).toContain(String.raw`new Regex(@"""\d")`);
    expect(gen('rs', { pattern: String.raw`"#\d` }).code).toContain(String.raw`Regex::new(r##""#\d"##)`);
    expect(gen('go', { pattern: 'a`b' }).code).toContain('regexp.MustCompile("a`b")');
    expect(gen('php', { pattern: String.raw`it's\/x/y\\` }).code).toContain(String.raw`$re = '/it\'s\\/x\\/y\\\\/';`);
  });

  it('rewrites named groups and named backreferences where needed', () => {
    const pattern = String.raw`(?<q>['"])\w+\k<q>`;
    // Both quote kinds in the pattern: Python gets an escaped (non-raw) string.
    expect(gen('py', { pattern }).code).toContain(`re.compile(${JSON.stringify(String.raw`(?P<q>['"])\w+(?P=q)`)})`);
    expect(gen('go', { pattern: '(?<y>a)' }).code).toContain('(?P<y>a)');
    expect(gen('java', { pattern }).code).toContain(JSON.stringify(pattern));
  });

  it('converts replacement references', () => {
    const r = { mode: 'replace' as const, pattern: String.raw`(?<user>\w+)@(\w+)`, replacement: '$2 $<user> $& $$1' };
    expect(gen('js', r).code).toContain('str.replace(regex, "$2 $<user> $& $$1")');
    expect(gen('py', r).code).toContain(String.raw`pattern.sub(r"\g<2> \g<user> \g<0> $1", text)`);
    expect(gen('java', r).code).toContain('matcher.replaceAll("$2 ${user} $0 \\\\$1")');
    expect(gen('go', r).code).toContain('re.ReplaceAllString(text, `${2} ${user} ${0} $$1`)');
    expect(gen('php', r).code).toContain("preg_replace($re, '${2} ${1} $0 \\\\$1', $str)");
    expect(gen('cs', r).code).toContain('regex.Replace(text, @"${2} ${user} $& $$1")');
    expect(gen('rs', r).code).toContain('re.replace_all(text, r"${2} ${user} ${0} $$1")');
    expect(gen('py', { ...r, flags: '' }).code).toContain(', count=1)');
  });

  it('warns about engine differences', () => {
    const look = { pattern: String.raw`(\w)(?<=@)\w+(?=\.)\1` };
    expect(gen('go', look).warnings.join(' ')).toMatch(/doesn't support lookahead or lookbehind.*doesn't support backreferences/);
    expect(gen('py', look).warnings.join(' ')).toMatch(/fixed-width lookbehinds/);
    expect(gen('js', look).warnings).toEqual([]);
    expect(gen('py', { pattern: String.raw`\p{L}`, flags: 'u' }).warnings.join(' ')).toMatch(/regex` module/);
    expect(gen('java', { pattern: 'a$' }).warnings.join(' ')).toMatch(/\\z/);
    expect(gen('java', { pattern: 'a$', flags: 'm' }).warnings).toEqual([]);
    expect(gen('py', { mode: 'replace', replacement: '[$`]' }).warnings.join(' ')).toMatch(/no equivalent/);
    expect(gen('go', { mode: 'replace', flags: '' }).warnings.join(' ')).toMatch(/replace-first/);
    expect(gen('rs', { pattern: '[a&&b]', flags: 'v' }).warnings.join(' ')).toMatch(/Set operations/);
  });

  it('converts \\u{…} escapes', () => {
    const pattern = String.raw`\u{1F600}`;
    expect(gen('py', { pattern, flags: 'u' }).code).toContain(String.raw`\U0001F600`);
    expect(gen('java', { pattern, flags: 'u' }).code).toContain(String.raw`\\x{1F600}`);
  });

  it('embeds the test string, or a placeholder when it is huge', () => {
    expect(gen('rs', { text: 'a\u0008"b' }).code).toContain(String.raw`let text = "a\u{8}\"b";`);
    const long = gen('js', { text: 'x'.repeat(6000) });
    expect(long.code).toContain('"your text here"');
    expect(long.warnings[0]).toMatch(/too long/);
  });
});

describe('helpers', () => {
  it('escapeDelimiter escapes only unescaped slashes', () => {
    expect(escapeDelimiter(String.raw`a//b\/c\\/`)).toBe(String.raw`a\/\/b\/c\\\/`);
  });

  it('parseReplacement resolves groups like the engine', () => {
    const { groups } = parseRegex('(a)(?<n>b)');
    expect(parseReplacement('$1$10$3$<n>$<x', groups)).toEqual([
      { kind: 'group', n: 1 }, { kind: 'group', n: 1 }, { kind: 'text', value: '0$3' },
      { kind: 'named', name: 'n', n: 2 }, { kind: 'text', value: '$<x' },
    ]);
  });
});
