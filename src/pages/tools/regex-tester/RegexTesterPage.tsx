import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { BookOpen, Code, FlaskConical, Info, List, ListTree, Replace, TextSearch, Timer } from 'lucide-react';
import ToolLayout from '@components/layout/ToolLayout';
import Badge from '@components/ui/Badge';
import CopyButton from '@components/ui/CopyButton';
import SegmentedControl from '@components/ui/SegmentedControl';
import { EditorPanel, ErrorNotice, Panel, SplitPane, Toolbar, ToolbarDivider, ToolbarSpacer } from '@components/workspace';
import type { HighlightRange } from '@components/workspace/HighlightTextarea';
import { opt } from '@lib/url-state';
import useUrlOptions from '@hooks/useUrlOptions';
import { useShareInput } from '@hooks/useShareInput';
import { bracketPairs, parseRegex, regexTokens } from '@lib/regex-parser';
import { explainPathAt, explainRegex } from '@lib/regex-explain';
import { CODE_LANGS, escapeDelimiter } from '@lib/regex-codegen';
import {
  REGEX_FLAGS, REGEX_PRESET_CATEGORIES, REGEX_PRESETS,
  type ReferenceItem, type RegexMatch, type TestCase, type TestExpectation, type TestResult,
} from '@lib/regex-utils';
import useRegexRun, { TIMEOUT_MS, type RegexRunRequest } from './useRegexRun';
import PatternEditor from './PatternEditor';
import ExplanationView from './ExplanationView';
import MatchInfoView from './MatchInfoView';
import QuickReference from './QuickReference';
import CodeView from './CodeView';
import ReplacePanel from './ReplacePanel';
import ListPanel from './ListPanel';
import TestsPanel, { MAX_TESTS, newTestId } from './TestsPanel';
import { ACTIVE_MATCH, MATCH_BG, formatMs, groupUnderline } from './shared';

const SAMPLE_TEXT = `Contact us at support@example.com or sales@example.org.
Release dates: 2024-03-15, 2024-11-02 and 2025-01-20.
Visit https://example.com/docs?page=2 for more.`;

const MODES = ['match', 'replace', 'list', 'tests'] as const;
type Mode = (typeof MODES)[number];
const SIDES = ['explain', 'info', 'ref', 'code'] as const;
type Side = (typeof SIDES)[number];

const MODE_OPTIONS = [
  { id: 'match', label: 'Match', icon: TextSearch },
  { id: 'replace', label: 'Replace', icon: Replace },
  { id: 'list', label: 'List', icon: List },
  { id: 'tests', label: 'Tests', icon: FlaskConical },
];

const SIDE_OPTIONS = [
  { id: 'explain', label: 'Explanation', icon: ListTree },
  { id: 'info', label: 'Match info', icon: Info },
  { id: 'ref', label: 'Reference', icon: BookOpen },
  { id: 'code', label: 'Code', icon: Code },
];

const schema = {
  p: opt.str(REGEX_PRESETS[0].pattern, 2000),
  f: opt.str('gi', 8),
  r: opt.str('[redacted]', 500),
  mode: opt.oneOf(MODES, 'match'),
  side: opt.oneOf(SIDES, 'explain'),
  t: opt.str('$&\\n', 500),
  lf: opt.oneOf(['template', 'json', 'csv'] as const, 'template'),
  uq: opt.bool(false),
  sort: opt.bool(false),
  lang: opt.oneOf(CODE_LANGS, 'js'),
};

const URL_CONFIG = {
  persist: { lang: 'regex-tester:lang' },
  // Links from before the redesign used ?tab=replace.
  drop: ['tab'],
  migrate: (params: URLSearchParams) => (params.get('tab') === 'replace' && !params.has('mode') ? { mode: 'replace' as const } : {}),
};

const VALID_FLAGS: string[] = REGEX_FLAGS.map((x) => x.flag);
const EXPECTATIONS: TestExpectation[] = ['match', 'no-match', 'full'];
const NO_MATCHES: RegexMatch[] = [];
const PRESET_SAMPLES = new Set([SAMPLE_TEXT, ...REGEX_PRESETS.map((p) => p.sample)]);

/** Known flags in canonical order; u wins when both u and v are given (they can't be combined). */
function normalizeFlags(raw: string): string {
  const f = VALID_FLAGS.filter((x) => raw.includes(x)).join('');
  return f.includes('u') ? f.replace('v', '') : f;
}

/** Tests from a share link, validated. */
function parseSharedTests(raw: string): TestCase[] {
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter((t): t is { text: string; expect: TestExpectation } =>
        !!t && typeof t === 'object' && typeof t.text === 'string' && EXPECTATIONS.includes(t.expect))
      .slice(0, MAX_TESTS)
      .map((t) => ({ id: newTestId(), text: t.text, expect: t.expect }));
  } catch {
    return [];
  }
}

/** 1-based line and column of `offset` in `text`. */
function lineCol(text: string, offset: number): [number, number] {
  let line = 1;
  let lineStart = 0;
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return [line, offset - lineStart + 1];
}

/** Index of the match containing `pos` (or ending right at it), else -1. */
function matchAt(matches: RegexMatch[], pos: number): number {
  let lo = 0;
  let hi = matches.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (matches[mid].index <= pos) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found >= 0 && pos <= matches[found].end ? found : -1;
}

/** Inserts `item` at the field's caret (replacing its selection) and puts the caret after it. */
function insertInto(el: HTMLInputElement | HTMLTextAreaElement | null, value: string, set: (v: string) => void, item: ReferenceItem) {
  const text = item.insert ?? item.token;
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  set(value.slice(0, start) + text + value.slice(end));
  const caret = start + text.length - (item.caretBack ?? 0);
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus();
    el.setSelectionRange(caret, caret);
  });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export default function RegexTesterPage() {
  const [o, setO] = useUrlOptions(schema, URL_CONFIG);

  const [text, setText] = useState(SAMPLE_TEXT);
  const [tests, setTests] = useState<TestCase[]>([]);
  const [patternCaret, setPatternCaret] = useState<number | null>(null);
  const [textCaret, setTextCaret] = useState<number | null>(null);
  const [hoverRange, setHoverRange] = useState<[number, number] | null>(null);
  const [reveal, setReveal] = useState<{ start: number; nonce: number } | null>(null);
  const patternRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const replacementRef = useRef<HTMLInputElement>(null);
  const templateRef = useRef<HTMLInputElement>(null);

  const pattern = o.p;
  const flags = normalizeFlags(o.f);
  const mode: Mode = o.mode;
  const deferredText = useDeferredValue(text);
  const deferredTests = useDeferredValue(tests);

  // Syntax: colours, brackets, explanation (synchronous; the parser never throws).
  const parsed = useMemo(() => parseRegex(pattern, flags), [pattern, flags]);
  const tokens = useMemo(() => regexTokens(parsed.ast), [parsed]);
  const pairs = useMemo(() => bracketPairs(parsed.ast), [parsed]);
  const explanation = useMemo(() => explainRegex(pattern, flags), [pattern, flags]);
  const activePath = useMemo(
    () => (patternCaret === null ? [] : explainPathAt(explanation, patternCaret)),
    [explanation, patternCaret],
  );
  const groupNames = useMemo(() => {
    const count = parsed.groups.reduce((n, g) => Math.max(n, g.index), 0);
    return Array.from({ length: count }, (_, i) => parsed.groups.find((g) => g.index === i + 1)?.name);
  }, [parsed]);

  // Matching runs in a worker so a runaway pattern can be stopped.
  const request = useMemo<RegexRunRequest>(() => ({
    pattern,
    flags,
    text: deferredText,
    replacement: mode === 'replace' ? o.r : undefined,
    list: mode === 'list' ? { format: o.lf, template: o.t, unique: o.uq, sort: o.sort, groupNames } : undefined,
    tests: mode === 'tests' ? deferredTests : undefined,
  }), [pattern, flags, deferredText, mode, o.r, o.lf, o.t, o.uq, o.sort, groupNames, deferredTests]);
  const run = useRegexRun(request);
  const result = run.status === 'ok' ? run.result : null;
  const matches = result?.matches ?? NO_MATCHES;
  const truncated = result?.truncated ?? false;
  const engineError = result?.error;

  const activeMatch = textCaret === null ? -1 : matchAt(matches, textCaret);

  const highlights = useMemo(() => {
    const out: HighlightRange[] = [];
    matches.forEach((m, i) => {
      if (m.end > m.index) out.push({ start: m.index, end: m.end, className: i === activeMatch ? ACTIVE_MATCH : MATCH_BG[i % 2] });
      m.groupRanges.forEach((r, g) => {
        if (r && r[1] > r[0]) out.push({ start: r[0], end: r[1], className: groupUnderline(g + 1), layer: 1 });
      });
    });
    return out;
  }, [matches, activeMatch]);

  const testResults = useMemo(() => new Map<string, TestResult>((result?.tests ?? []).map((r) => [r.id, r])), [result]);

  useShareInput(
    tests.length ? { text, tests: JSON.stringify(tests.map(({ text: t, expect }) => ({ text: t, expect }))) } : { text },
    (d) => {
      if (d.text !== undefined) setText(d.text);
      if (d.tests !== undefined) setTests(parseSharedTests(d.tests));
    },
    { enabled: text.length > 0 || tests.length > 0 },
  );

  const toggleFlag = useCallback((f: string) => {
    let next = flags.includes(f) ? flags.replace(f, '') : flags + f;
    if (!flags.includes(f) && (f === 'u' || f === 'v')) next = next.replace(f === 'u' ? 'v' : 'u', '');
    setO({ f: normalizeFlags(next) });
  }, [flags, setO]);

  const loadPreset = (name: string) => {
    const preset = REGEX_PRESETS.find((p) => p.name === name);
    if (!preset) return;
    setO({ p: preset.pattern, f: preset.flags });
    if (!text || PRESET_SAMPLES.has(text)) setText(preset.sample);
  };

  const selectMatch = (i: number) => {
    const m = matches[i];
    const ta = textRef.current;
    if (!m || !ta) return;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(m.index, m.end);
    setTextCaret(m.index);
    setReveal({ start: m.index, nonce: Date.now() });
  };

  const insertReference = (item: ReferenceItem, target: 'pattern' | 'replacement') => {
    if (target === 'pattern') {
      insertInto(patternRef.current, pattern, (p) => setO({ p }), item);
    } else if (mode === 'replace') {
      insertInto(replacementRef.current, o.r, (r) => setO({ r }), item);
    } else if (mode === 'list' && o.lf === 'template') {
      insertInto(templateRef.current, o.t, (t) => setO({ t }), item);
    }
  };

  // Status lines.
  const count = matches.length;
  const timedOut = run.status === 'timeout';
  const statusTone = timedOut || engineError ? 'error' : count ? 'success' : 'neutral';
  const statusText = !pattern
    ? 'No pattern'
    : timedOut ? 'Timed out'
      : engineError ? 'Invalid pattern'
        : `${plural(count, 'match', 'matches')}${truncated ? '+' : ''}${result?.elapsedMs !== undefined ? ` · ${formatMs(result.elapsedMs)}` : ''}`;
  const caretInfo = textCaret !== null ? lineCol(text, Math.min(textCaret, text.length)) : null;
  const textStatus = [
    caretInfo && `Ln ${caretInfo[0]}, Col ${caretInfo[1]}`,
    count > 0 && (activeMatch >= 0 ? `Match ${activeMatch + 1} of ${count}${truncated ? '+' : ''}` : `${plural(count, 'match', 'matches')}${truncated ? '+' : ''}`),
  ].filter(Boolean).join(' · ');
  const replaceCount = flags.includes('g') || flags.includes('y') ? count : Math.min(1, count);
  const replaceStatus = engineError || timedOut ? '' : `${plural(replaceCount, 'replacement')}${truncated && flags.includes('g') ? '+' : ''}`;
  const listStatus = result?.listCount !== undefined ? `${plural(result.listCount, 'match', 'matches')} listed` : '';

  const errors = engineError ? parsed.errors : [];
  const modePanel = mode === 'replace' ? (
    <ReplacePanel
      replacement={o.r}
      onReplacementChange={(r) => setO({ r })}
      output={result?.replaced}
      status={replaceStatus}
      inputRef={replacementRef}
      className="flex-1 lg:min-h-72!"
    />
  ) : mode === 'list' ? (
    <ListPanel
      format={o.lf}
      onFormatChange={(lf) => setO({ lf })}
      template={o.t}
      onTemplateChange={(t) => setO({ t })}
      unique={o.uq}
      onUniqueChange={(uq) => setO({ uq })}
      sort={o.sort}
      onSortChange={(sort) => setO({ sort })}
      output={result?.list}
      status={listStatus}
      inputRef={templateRef}
      className="flex-1 lg:min-h-72!"
    />
  ) : mode === 'tests' ? (
    <TestsPanel tests={tests} onChange={setTests} results={testResults} currentText={text} className="flex-1 lg:min-h-72!" />
  ) : null;

  const side: Side = o.side;
  const sidePanel = (
    <Panel className="flex-1 max-lg:max-h-[40rem]" bodyClassName="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5 border-b border-border shrink-0">
        <SegmentedControl ariaLabel="Details" options={SIDE_OPTIONS} value={side} onChange={(v) => setO({ side: v as Side })} />
      </div>
      <div data-scroll className="flex-1 min-h-0 overflow-y-auto">
        {side === 'explain' && <ExplanationView nodes={explanation} activePath={activePath} onHover={setHoverRange} />}
        {side === 'info' && (
          <MatchInfoView matches={matches} truncated={truncated} groups={parsed.groups} activeIndex={activeMatch} onSelect={selectMatch} />
        )}
        {side === 'ref' && (
          <QuickReference
            flags={flags}
            onToggleFlag={toggleFlag}
            onInsert={insertReference}
            replacementTarget={mode === 'replace' ? 'replacement' : mode === 'list' && o.lf === 'template' ? 'template' : null}
          />
        )}
        {side === 'code' && (
          <CodeView
            lang={o.lang}
            onLangChange={(lang) => setO({ lang })}
            pattern={pattern}
            flags={flags}
            mode={mode === 'replace' ? 'replace' : 'match'}
            replacement={o.r}
            text={deferredText}
          />
        )}
      </div>
    </Panel>
  );

  return (
    <ToolLayout
      seoTitle="Regex Tester – Test, Debug and Explain JavaScript Regular Expressions"
      tagline="Build, test and understand JavaScript regular expressions, with live highlighting and an explanation of every token"
      metaDescription="Test JavaScript regular expressions online: live match and group highlighting, a plain-English explanation, match details, replace, list and export matches (CSV, JSON), unit tests, code for 7 languages and a quick reference."
      variant="workspace"
      about={
        <div className="grid gap-4 md:grid-cols-3">
          <p>
            <strong className="text-text">Pattern.</strong> Tokens are coloured as you type; each capture group keeps its colour in the
            pattern, the test string and the match details. Moving the caret onto a bracket highlights its partner, and the Explanation
            tab shows what the token under the caret does.
          </p>
          <p>
            <strong className="text-text">Modes.</strong> Match highlights every match in the test string. Replace previews a substitution.
            List runs a template over every match (or exports them as JSON or CSV). Tests checks strings that should match, match in
            full or not match at all.
          </p>
          <p>
            <strong className="text-text">Engine.</strong> Uses your browser’s JavaScript RegExp engine in a worker that’s stopped after{' '}
            {TIMEOUT_MS / 1000}s, so catastrophic backtracking can’t freeze the page. JavaScript doesn’t report step counts. The Code tab
            notes where PCRE (PHP), Python, Java, Go, C# and Rust differ.
          </p>
        </div>
      }
    >
      <Toolbar>
        <SegmentedControl ariaLabel="Mode" size="md" options={MODE_OPTIONS} value={mode} onChange={(v) => setO({ mode: v as Mode })} />
        <ToolbarDivider />
        <select
          aria-label="Load a common pattern"
          value=""
          onChange={(e) => loadPreset(e.target.value)}
          className="h-8 pl-2 pr-7 rounded-md bg-surface-alt border border-border-strong text-xs text-text focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
        >
          <option value="">Common patterns…</option>
          {REGEX_PRESET_CATEGORIES.map((c) => (
            <optgroup key={c} label={c}>
              {REGEX_PRESETS.filter((p) => p.category === c).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
            </optgroup>
          ))}
        </select>
        <ToolbarSpacer />
        <span className="text-xs text-text-muted" title="Matching uses your browser’s RegExp engine">JavaScript (ECMAScript) flavor</span>
      </Toolbar>

      <SplitPane
        storageKey="regex-tester"
        defaultLeftPercent={58}
        minLeftPercent={35}
        maxLeftPercent={75}
        left={
          <div className="flex flex-col flex-1 gap-3 min-h-0 lg:overflow-y-auto">
            <Panel
              title={<label htmlFor="regex-pattern">Regular expression</label>}
              className="shrink-0"
              bodyClassName="p-3 space-y-2.5"
              actions={
                <>
                  <span role="status"><Badge tone={statusTone}>{statusText}</Badge></span>
                  <CopyButton text={pattern ? `/${escapeDelimiter(pattern)}/${flags}` : ''} label="Copy regex" size="sm" className="h-7!" />
                </>
              }
            >
              <PatternEditor
                id="regex-pattern"
                value={pattern}
                onChange={(p) => setO({ p })}
                flags={flags}
                tokens={tokens}
                pairs={pairs}
                errors={errors}
                hoverRange={hoverRange}
                caret={patternCaret}
                onCaretChange={setPatternCaret}
                textareaRef={patternRef}
                describedBy={engineError ? 'regex-error' : undefined}
              />
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Flags">
                {REGEX_FLAGS.map(({ flag, name, desc }) => (
                  <button
                    key={flag}
                    type="button"
                    onClick={() => toggleFlag(flag)}
                    title={desc}
                    aria-pressed={flags.includes(flag)}
                    className={`h-7 px-2 rounded-md text-xs font-mono border transition-colors focus-ring ${
                      flags.includes(flag) ? 'bg-primary text-on-primary border-primary' : 'bg-surface-alt text-text-secondary border-border hover:border-border-strong hover:text-text'}`}
                  >
                    {flag} <span className="font-sans">{name}</span>
                  </button>
                ))}
              </div>
              {timedOut && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-md border border-warning/30 bg-warning/10 text-warning text-sm">
                  <Timer size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
                  Stopped after {TIMEOUT_MS / 1000}s. The pattern is probably backtracking catastrophically (e.g. nested quantifiers like (a+)+).
                </div>
              )}
              {engineError && (
                <div id="regex-error">
                  <ErrorNotice title="Invalid pattern">{engineError}</ErrorNotice>
                </div>
              )}
            </Panel>

            <EditorPanel
              label="Test string"
              value={text}
              onChange={setText}
              sample={SAMPLE_TEXT}
              fileAccept="text/*,.txt,.log,.csv,.json"
              highlights={highlights}
              reveal={reveal}
              textareaRef={textRef}
              textareaProps={{ onSelect: (e) => setTextCaret(e.currentTarget.selectionStart) }}
              status={textStatus}
              className={modePanel ? 'flex-1 lg:min-h-52!' : 'flex-1'}
              textareaClassName={modePanel ? 'min-h-40! lg:min-h-24!' : ''}
            />

            {modePanel}
          </div>
        }
        right={sidePanel}
      />
    </ToolLayout>
  );
}
