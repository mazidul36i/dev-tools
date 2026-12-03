/*
 * Code snippets that use the current pattern in other languages. The pattern is
 * adapted where the syntax differs (named groups, replacement references, flags)
 * and `warnings` lists what doesn't carry over between engines.
 */
import { parseRegex, type ClassItem, type TermNode } from './regex-parser';

export const CODE_LANGS = ['js', 'py', 'java', 'go', 'php', 'cs', 'rs'] as const;
export type CodeLang = (typeof CODE_LANGS)[number];

export const CODE_LANG_LABELS: Record<CodeLang, string> = {
  js: 'JavaScript', py: 'Python', java: 'Java', go: 'Go', php: 'PHP', cs: 'C#', rs: 'Rust',
};

export interface CodeGenInput {
  pattern: string;
  flags: string;
  /** Replace generates a substitution; anything else finds matches. */
  mode: 'match' | 'replace';
  replacement: string;
  text: string;
}

export interface CodeGenResult {
  code: string;
  warnings: string[];
}

/** Longest test string embedded in a snippet; longer ones become a placeholder. */
export const MAX_EMBEDDED_TEXT = 5000;

interface Features {
  lookahead: boolean;
  lookbehind: boolean;
  backref: boolean;
  property: boolean;
  scriptProperty: boolean;
  setOps: boolean;
  endAnchor: boolean;
  asciiClasses: boolean;
  controlLetter: boolean;
}

interface Edit { start: number; end: number; text: string }

function analyse(pattern: string, flags: string, lang: CodeLang) {
  const { ast, groups } = parseRegex(pattern, flags);
  const f: Features = {
    lookahead: false, lookbehind: false, backref: false, property: false, scriptProperty: false,
    setOps: false, endAnchor: false, asciiClasses: false, controlLetter: false,
  };
  const edits: Edit[] = [];
  const pythonic = lang === 'py' || lang === 'go' || lang === 'rs';

  const item = (it: ClassItem) => {
    if (it.type === 'class') term(it);
    else if (it.type === 'set') set(it);
    else if (it.type === 'classRange') { char(it.min); char(it.max); }
    else if (it.type === 'char') char(it);
  };
  const set = (s: { kind: string; value?: string }) => {
    if (s.kind === 'property') {
      f.property = true;
      if (s.value !== undefined) f.scriptProperty = true;
    } else if (s.kind === 'digit' || s.kind === 'word') {
      f.asciiClasses = true;
    }
  };
  const char = (c: { escape: string; value: number; start: number; end: number }) => {
    if (c.escape === 'controlLetter') f.controlLetter = true;
    if (c.escape === 'unicodeBraced') {
      const hex = c.value.toString(16).toUpperCase();
      if (lang === 'py') edits.push({ start: c.start, end: c.end, text: `\\U${hex.padStart(8, '0')}` });
      else if (lang === 'cs' && c.value <= 0xffff) edits.push({ start: c.start, end: c.end, text: `\\u${hex.padStart(4, '0')}` });
      else if (lang !== 'js' && lang !== 'cs') edits.push({ start: c.start, end: c.end, text: `\\x{${hex}}` });
    }
  };
  function term(t: TermNode) {
    switch (t.type) {
      case 'group':
        if (t.kind === 'lookahead' || t.kind === 'negativeLookahead') f.lookahead = true;
        if (t.kind === 'lookbehind' || t.kind === 'negativeLookbehind') f.lookbehind = true;
        if (t.kind === 'named' && pythonic && t.name) edits.push({ start: t.start, end: t.openEnd, text: `(?P<${t.name}>` });
        t.alternatives.forEach((a) => a.terms.forEach(term));
        break;
      case 'quantifier': term(t.element); break;
      case 'backreference':
        f.backref = true;
        if (lang === 'py' && typeof t.ref === 'string') edits.push({ start: t.start, end: t.end, text: `(?P=${t.ref})` });
        break;
      case 'assertion':
        if (t.kind === 'end') f.endAnchor = true;
        if (t.kind === 'wordBoundary' || t.kind === 'nonWordBoundary') f.asciiClasses = true;
        break;
      case 'set': set(t); break;
      case 'char': char(t); break;
      case 'class':
        if (t.op !== 'union' || t.items.some((i) => i.type === 'class' || i.type === 'classStrings')) f.setOps = true;
        t.items.forEach(item);
        break;
    }
  }
  ast.alternatives.forEach((a) => a.terms.forEach(term));

  let source = pattern;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) source = source.slice(0, e.start) + e.text + source.slice(e.end);
  return { features: f, source, groups };
}

/* ---------- string literals ---------- */

const jsonString = (s: string) => JSON.stringify(s);

function pyString(s: string): string {
  const q = !s.includes('"') ? '"' : !s.includes("'") ? "'" : null;
  const trailing = /\\+$/.exec(s)?.[0].length ?? 0;
  if (q && !/[\r\n]/.test(s) && trailing % 2 === 0) return `r${q}${s}${q}`;
  return jsonString(s);
}

function goString(s: string): string {
  return s.includes('`') || s.includes('\r') ? jsonString(s) : `\`${s}\``;
}

function rsRaw(s: string): string {
  let hashes = '';
  if (s.includes('"')) {
    const runs = [...s.matchAll(/"(#*)/g)].map((m) => m[1].length);
    hashes = '#'.repeat(Math.max(0, ...runs) + 1);
  }
  return `r${hashes}"${s}"${hashes}`;
}

function rsString(s: string): string {
  return jsonString(s)
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => `\\u{${h}}`)
    .replace(/\\b/g, '\\u{8}')
    .replace(/\\f/g, '\\u{c}');
}

/** Escapes every `/` that isn't escaped yet, for `/…/` delimiters. */
export function escapeDelimiter(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      out += s.slice(i, i + 2);
      i++;
    } else {
      out += s[i] === '/' ? '\\/' : s[i];
    }
  }
  return out;
}

const csVerbatim = (s: string) => `@"${s.replace(/"/g, '""')}"`;
const phpString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/* ---------- replacement syntax ---------- */

type ReplPart =
  | { kind: 'text'; value: string }
  | { kind: 'group'; n: number }
  | { kind: 'named'; name: string; n?: number }
  | { kind: 'match' }
  | { kind: 'before' }
  | { kind: 'after' };

/** Splits a JavaScript replacement string into literal text and references. */
export function parseReplacement(repl: string, groups: { index: number; name?: string }[]): ReplPart[] {
  const parts: ReplPart[] = [];
  const count = groups.length;
  const hasNamed = groups.some((g) => g.name);
  const text = (v: string) => {
    const last = parts[parts.length - 1];
    if (last?.kind === 'text') last.value += v;
    else parts.push({ kind: 'text', value: v });
  };
  for (let i = 0; i < repl.length; i++) {
    const c = repl[i];
    const n = repl[i + 1];
    if (c !== '$' || n === undefined) { text(c); continue; }
    if (n === '$') { text('$'); i++; continue; }
    if (n === '&') { parts.push({ kind: 'match' }); i++; continue; }
    if (n === '`') { parts.push({ kind: 'before' }); i++; continue; }
    if (n === "'") { parts.push({ kind: 'after' }); i++; continue; }
    if (n >= '0' && n <= '9') {
      const two = repl[i + 2];
      if (two !== undefined && two >= '0' && two <= '9' && Number(n + two) >= 1 && Number(n + two) <= count) {
        parts.push({ kind: 'group', n: Number(n + two) });
        i += 2;
        continue;
      }
      if (Number(n) >= 1 && Number(n) <= count) {
        parts.push({ kind: 'group', n: Number(n) });
        i++;
        continue;
      }
    }
    if (n === '<' && hasNamed) {
      const close = repl.indexOf('>', i + 2);
      if (close >= 0) {
        const name = repl.slice(i + 2, close);
        parts.push({ kind: 'named', name, n: groups.find((g) => g.name === name)?.index });
        i = close;
        continue;
      }
    }
    text('$');
  }
  return parts;
}

function convertReplacement(lang: CodeLang, parts: ReplPart[], warn: (w: string) => void): string {
  const unsupported = () => warn('`$`` and `$\'` (text before / after the match) have no equivalent in this language\'s replacement strings and were left out.');
  return parts.map((p) => {
    switch (p.kind) {
      case 'text':
        switch (lang) {
          case 'py': return p.value.replace(/\\/g, '\\\\');
          case 'java':
          case 'php': return p.value.replace(/\\/g, '\\\\').replace(/\$/g, '\\$');
          case 'go':
          case 'rs':
          case 'cs': return p.value.replace(/\$/g, '$$$$');
          default: return p.value.replace(/\$/g, '$$$$');
        }
      case 'group':
        if (lang === 'py') return `\\g<${p.n}>`;
        if (lang === 'js' || lang === 'java') return `$${p.n}`;
        return `\${${p.n}}`;
      case 'named':
        if (lang === 'py') return `\\g<${p.name}>`;
        if (lang === 'js') return `$<${p.name}>`;
        if (lang === 'php') return p.n !== undefined ? `\${${p.n}}` : '';
        return `\${${p.name}}`;
      case 'match':
        if (lang === 'py') return '\\g<0>';
        if (lang === 'js' || lang === 'cs') return '$&';
        if (lang === 'java' || lang === 'php') return '$0';
        return '${0}';
      case 'before':
      case 'after':
        if (lang === 'js' || lang === 'cs') return p.kind === 'before' ? '$`' : "$'";
        unsupported();
        return '';
    }
  }).join('');
}

/* ---------- snippets ---------- */

const FLAG_CONSTANTS: Record<string, Partial<Record<'py' | 'java' | 'cs', string>>> = {
  i: { py: 're.IGNORECASE', java: 'Pattern.CASE_INSENSITIVE', cs: 'RegexOptions.IgnoreCase' },
  m: { py: 're.MULTILINE', java: 'Pattern.MULTILINE', cs: 'RegexOptions.Multiline' },
  s: { py: 're.DOTALL', java: 'Pattern.DOTALL', cs: 'RegexOptions.Singleline' },
};

function flagList(lang: 'py' | 'java' | 'cs', flags: string): string[] {
  const out = [...'ims'].filter((f) => flags.includes(f)).map((f) => FLAG_CONSTANTS[f][lang]!);
  if (lang === 'java' && flags.includes('i') && /[uv]/.test(flags)) out.push('Pattern.UNICODE_CASE');
  return out;
}

const inlineFlags = (flags: string) => {
  const f = [...'ims'].filter((x) => flags.includes(x)).join('');
  return f ? `(?${f})` : '';
};

export function generateCode(lang: CodeLang, input: CodeGenInput): CodeGenResult {
  const warnings: string[] = [];
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w); };
  const { features: f, source, groups } = analyse(input.pattern, input.flags, lang);
  const global = input.flags.includes('g');
  const replace = input.mode === 'replace';
  const longText = input.text.length > MAX_EMBEDDED_TEXT;
  const text = longText ? 'your text here' : input.text;
  if (longText) warn('The test string is too long to embed; replace the placeholder with your text.');

  const repl = replace ? convertReplacement(lang, parseReplacement(input.replacement, groups), warn) : '';

  // Engine differences.
  if (lang !== 'js') {
    if (input.flags.includes('y')) warn('The sticky (y) flag has no direct equivalent; anchor the pattern or match at a given position instead.');
    if (f.setOps) warn('Set operations and nested classes (the v flag) are JavaScript syntax and won\'t work as written.');
  }
  if (lang === 'go' || lang === 'rs') {
    const engine = lang === 'go' ? 'Go\'s RE2 engine' : 'Rust\'s regex crate';
    if (f.lookahead || f.lookbehind) warn(`${engine} doesn't support lookahead or lookbehind.`);
    if (f.backref) warn(`${engine} doesn't support backreferences.`);
    if (lang === 'go' && f.scriptProperty) warn('Go writes script properties as `\\p{Greek}`, not `\\p{Script=Greek}`.');
    if (lang === 'rs' && f.asciiClasses) warn('In Rust, `\\d`, `\\w` and `\\b` are Unicode-aware; use `(?-u:\\d)` or `[0-9]` to match ASCII only, as JavaScript does.');
    if (lang === 'go' && replace && !global) warn('Go has no replace-first; `ReplaceAllString` replaces every match.');
  }
  if (lang === 'py') {
    if (f.lookbehind) warn('Python\'s re module needs fixed-width lookbehinds.');
    if (f.property) warn('Python\'s re module has no `\\p{…}`; use the third-party `regex` module.');
    if (f.controlLetter) warn('Python doesn\'t support `\\cX` control escapes.');
    if (f.asciiClasses) warn('In Python, `\\d`, `\\w` and `\\b` also match non-ASCII digits and letters; add `re.ASCII` to match JavaScript.');
    if (f.endAnchor && !input.flags.includes('m')) warn('In Python, `$` also matches before a final newline; use `\\Z` for the very end.');
  }
  if (lang === 'java') {
    if (f.lookbehind) warn('Java needs a lookbehind with a bounded length (no `*` or `+` inside).');
    if (f.endAnchor && !input.flags.includes('m')) warn('In Java, `$` also matches before a final line break; use `\\z` for the very end.');
  }
  if (lang === 'php' && f.lookbehind) warn('PCRE needs a lookbehind with a bounded length.');
  if (lang === 'cs') {
    if (f.endAnchor && !input.flags.includes('m')) warn('In .NET, `$` also matches before a final newline; use `\\z` for the very end.');
    if (f.asciiClasses) warn('In .NET, `\\d` and `\\w` also match non-ASCII digits and letters; use `[0-9]` / `[a-zA-Z0-9_]` to match JavaScript.');
    if (f.scriptProperty) warn('.NET has no `\\p{Script=…}`; use block names such as `\\p{IsGreek}`.');
  }

  let code: string;
  switch (lang) {
    case 'js': {
      let literal: string;
      try {
        literal = `/${new RegExp(input.pattern, input.flags).source}/${input.flags}`;
      } catch {
        literal = `/${escapeDelimiter(input.pattern) || '(?:)'}/${input.flags}`;
      }
      const lines = [`const regex = ${literal};`, `const str = ${jsonString(text)};`, ''];
      if (replace) {
        lines.push(`const result = str.replace(regex, ${jsonString(repl)});`, 'console.log(result);');
      } else if (global) {
        lines.push('for (const m of str.matchAll(regex)) {', '  console.log(`Match at ${m.index}: ${m[0]}`, m.slice(1));', '}');
      } else {
        lines.push('const m = regex.exec(str);', 'if (m) {', '  console.log(`Match at ${m.index}: ${m[0]}`, m.slice(1));', '}');
      }
      code = lines.join('\n');
      break;
    }
    case 'py': {
      const flagArg = flagList('py', input.flags).join(' | ');
      const lines = ['import re', '', `pattern = re.compile(${pyString(source)}${flagArg ? `, ${flagArg}` : ''})`, `text = ${jsonString(text)}`, ''];
      if (replace) {
        lines.push(`result = pattern.sub(${pyString(repl)}, text${global ? '' : ', count=1'})`, 'print(result)');
      } else if (global) {
        lines.push('for m in pattern.finditer(text):', '    print(f"Match at {m.start()}: {m.group()}", m.groups())');
      } else {
        lines.push('m = pattern.search(text)', 'if m:', '    print(f"Match at {m.start()}: {m.group()}", m.groups())');
      }
      code = lines.join('\n');
      break;
    }
    case 'java': {
      const flagArg = flagList('java', input.flags).join(' | ');
      const body = [
        `Pattern pattern = Pattern.compile(${jsonString(source)}${flagArg ? `, ${flagArg}` : ''});`,
        `String text = ${jsonString(text)};`,
        'Matcher matcher = pattern.matcher(text);',
        '',
      ];
      if (replace) {
        body.push(`String result = matcher.${global ? 'replaceAll' : 'replaceFirst'}(${jsonString(repl)});`, 'System.out.println(result);');
      } else {
        body.push(
          `${global ? 'while' : 'if'} (matcher.find()) {`,
          '    System.out.println("Match at " + matcher.start() + ": " + matcher.group());',
          '    for (int i = 1; i <= matcher.groupCount(); i++) {',
          '        System.out.println("  Group " + i + ": " + matcher.group(i));',
          '    }',
          '}',
        );
      }
      code = [
        'import java.util.regex.Matcher;',
        'import java.util.regex.Pattern;',
        '',
        'public class Main {',
        '    public static void main(String[] args) {',
        ...body.map((l) => (l ? `        ${l}` : '')),
        '    }',
        '}',
      ].join('\n');
      break;
    }
    case 'go': {
      const body = [`re := regexp.MustCompile(${goString(inlineFlags(input.flags) + source)})`, `text := ${goString(text)}`, ''];
      if (replace) {
        body.push(`result := re.ReplaceAllString(text, ${goString(repl)})`, 'fmt.Println(result)');
      } else if (global) {
        body.push('for _, m := range re.FindAllStringSubmatch(text, -1) {', '\tfmt.Println("Match:", m[0], "Groups:", m[1:])', '}');
      } else {
        body.push('if m := re.FindStringSubmatch(text); m != nil {', '\tfmt.Println("Match:", m[0], "Groups:", m[1:])', '}');
      }
      code = ['package main', '', 'import (', '\t"fmt"', '\t"regexp"', ')', '', 'func main() {', ...body.map((l) => (l ? `\t${l}` : '')), '}'].join('\n');
      break;
    }
    case 'php': {
      let modifiers = [...'ims'].filter((x) => input.flags.includes(x)).join('');
      if (/[uv]/.test(input.flags)) modifiers += 'u';
      if (f.endAnchor && !input.flags.includes('m')) modifiers += 'D';
      const delimited = `/${escapeDelimiter(source)}/${modifiers}`;
      const lines = ['<?php', '', `$re = ${phpString(delimited)};`, `$str = ${phpString(text)};`, ''];
      if (replace) {
        lines.push(`$result = preg_replace($re, ${phpString(repl)}, $str${global ? '' : ', 1'});`, 'echo $result;');
      } else if (global) {
        lines.push('preg_match_all($re, $str, $matches, PREG_SET_ORDER);', 'print_r($matches);');
      } else {
        lines.push('if (preg_match($re, $str, $match)) {', '    print_r($match);', '}');
      }
      code = lines.join('\n');
      break;
    }
    case 'cs': {
      const opts = flagList('cs', input.flags).join(' | ');
      const lines = [
        'using System;',
        'using System.Text.RegularExpressions;',
        '',
        `var regex = new Regex(${csVerbatim(source)}${opts ? `, ${opts}` : ''});`,
        `var text = ${jsonString(text)};`,
        '',
      ];
      if (replace) {
        lines.push(`var result = regex.Replace(text, ${csVerbatim(repl)}${global ? '' : ', 1'});`, 'Console.WriteLine(result);');
      } else {
        const show = [
          '    Console.WriteLine($"Match at {m.Index}: {m.Value}");',
          '    for (int i = 1; i < m.Groups.Count; i++)',
          '        Console.WriteLine($"  Group {m.Groups[i].Name}: {m.Groups[i].Value}");',
        ];
        if (global) lines.push('foreach (Match m in regex.Matches(text))', '{', ...show, '}');
        else lines.push('var m = regex.Match(text);', 'if (m.Success)', '{', ...show, '}');
      }
      code = lines.join('\n');
      break;
    }
    case 'rs': {
      const body = [`let re = Regex::new(${rsRaw(inlineFlags(input.flags) + source)}).unwrap();`, `let text = ${rsString(text)};`, ''];
      if (replace) {
        body.push(`let result = re.${global ? 'replace_all' : 'replace'}(text, ${rsRaw(repl)});`, 'println!("{}", result);');
      } else if (global) {
        body.push('for caps in re.captures_iter(text) {', '    println!("{:?}", caps);', '}');
      } else {
        body.push('if let Some(caps) = re.captures(text) {', '    println!("{:?}", caps);', '}');
      }
      code = ['// Cargo.toml: regex = "1"', 'use regex::Regex;', '', 'fn main() {', ...body.map((l) => (l ? `    ${l}` : '')), '}'].join('\n');
      break;
    }
  }
  return { code, warnings };
}
