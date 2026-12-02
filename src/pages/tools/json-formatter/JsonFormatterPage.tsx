import { useState, useCallback, useMemo, useRef, useEffect, useDeferredValue, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Search, X, ChevronUp, ChevronDown, ChevronsDownUp, ChevronsUpDown, Braces, Minimize2, Quote, Layers, ArrowRightLeft, type LucideIcon } from 'lucide-react';
import ToolLayout from '@components/layout/ToolLayout';
import SegmentedControl from '@components/ui/SegmentedControl';
import Switch from '@components/ui/Switch';
import { EditorPanel, OutputPanel, SplitPane, Toolbar, ToolbarDivider, ToolbarSelect, ToolbarSpacer, UseAsInputButton } from '@components/workspace';
import JsonCodeView, { type FoldSignal } from './JsonCodeView';
import { JSON_MODES, transformJson, type JsonMode } from '@lib/json-utils';
import { buildJsonLines, findMatches, type JsonLine } from '@lib/json-lines';
import { opt } from '@lib/url-state';
import useUrlOptions from '@hooks/useUrlOptions';
import { useShareInput } from '@hooks/useShareInput';

const modeLabels: Record<JsonMode, string> = {
  format: 'Format',
  minify: 'Minify',
  stringify: 'Stringify',
  parse: 'Parse',
  dto: 'DTO → JSON',
};

const modeIcons: Record<JsonMode, LucideIcon> = {
  format: Braces,
  minify: Minimize2,
  stringify: Quote,
  parse: Layers,
  dto: ArrowRightLeft,
};

const outputLabels: Record<JsonMode, string> = {
  format: 'Formatted JSON',
  minify: 'Minified JSON',
  stringify: 'Escaped string',
  parse: 'Parsed JSON',
  dto: 'JSON',
};

const placeholders: Record<JsonMode, string> = {
  format: '{"example":{"property":"value","numbers":[1,2,3]}}',
  minify: '{\n  "example": "value",\n  "numbers": [1, 2, 3]\n}',
  stringify: '{\n  "example": "value"\n}',
  parse: '"{\\"example\\": \\"value\\"}"',
  dto: 'ClassName(uuid=abc, flowId=123, status=null)',
};

const SAMPLE = '{"id":42,"name":"DevTools","active":true,"tags":["json","format"],"owner":{"login":"octo","plan":null},"stats":{"stars":1280,"ratio":0.97}}';

const schema = {
  mode: opt.oneOf(JSON_MODES, 'format'),
  indent: opt.oneOf(['2', '4', 'tab'] as const, '2'),
  sort: opt.bool(false),
  hl: opt.bool(true),
  wrap: opt.bool(false),
  sticky: opt.bool(true),
  strip: opt.bool(true),
  detect: opt.bool(true),
};

/** Modes whose output is pretty-printed (indent applies, blocks fold, values can be copied). */
const PRETTY: ReadonlySet<JsonMode> = new Set(['format', 'parse', 'dto']);

/** "object · 6 keys" style summary of the formatted root value. */
function describeRoot(lines: JsonLine[]): string | null {
  const root = lines[0];
  if (!root) return null;
  if (root.opener) {
    const n = root.childCount;
    return root.opener === '{' ? `object · ${n} ${n === 1 ? 'key' : 'keys'}` : `array · ${n} ${n === 1 ? 'item' : 'items'}`;
  }
  const t = root.text.trim();
  if (t === '{}') return 'object · 0 keys';
  if (t === '[]') return 'array · 0 items';
  return root.tokens[0]?.type ?? null;
}

interface SearchBarProps {
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  matchIndex: number;
  setMatchIndex: Dispatch<SetStateAction<number>>;
  matchCount: number;
  /** Ctrl/⌘+F focuses the search only while focus is inside this element. */
  scopeRef: RefObject<HTMLElement | null>;
}

function OutputSearchBar({ search, setSearch, matchIndex, setMatchIndex, matchCount, scopeRef }: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const goNext = useCallback(() => setMatchIndex((i) => (matchCount > 0 ? (i + 1) % matchCount : 0)), [matchCount, setMatchIndex]);
  const goPrev = useCallback(() => setMatchIndex((i) => (matchCount > 0 ? (i - 1 + matchCount) % matchCount : 0)), [matchCount, setMatchIndex]);
  const clear = () => { setSearch(''); setMatchIndex(0); };

  // Only take over Ctrl/⌘+F while working in the tool; the browser's find works elsewhere.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && scopeRef.current?.contains(document.activeElement)) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [scopeRef]);

  const iconBtn = 'inline-flex items-center justify-center w-6 h-6 rounded text-text-muted hover:text-text hover:bg-surface-hover focus-ring';
  return (
    <div className="flex items-center gap-1 h-7 pl-2 pr-1 rounded-md border border-border-strong bg-surface-alt focus-within:border-primary">
      <Search size={13} aria-hidden="true" className="text-text-muted shrink-0" />
      <input
        ref={inputRef}
        value={search}
        onChange={(e) => { setSearch(e.target.value); setMatchIndex(0); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) goPrev(); else goNext(); }
          if (e.key === 'Escape') clear();
        }}
        placeholder="Find in output"
        aria-label="Find in output"
        aria-keyshortcuts="Control+F Meta+F"
        className="w-24 sm:w-32 bg-transparent text-xs text-text placeholder:text-text-muted focus:outline-none"
      />
      {search && (
        <>
          <span className="text-[11px] text-text-muted tabular-nums whitespace-nowrap" aria-live="polite">
            {matchCount > 0 ? `${matchIndex + 1}/${matchCount}` : '0/0'}
          </span>
          <button type="button" onClick={goPrev} className={iconBtn} aria-label="Previous match" title="Previous (Shift+Enter)"><ChevronUp size={13} aria-hidden="true" /></button>
          <button type="button" onClick={goNext} className={iconBtn} aria-label="Next match" title="Next (Enter)"><ChevronDown size={13} aria-hidden="true" /></button>
          <button type="button" onClick={clear} className={iconBtn} aria-label="Clear search"><X size={13} aria-hidden="true" /></button>
        </>
      )}
    </div>
  );
}

export default function JsonFormatterPage() {
  const [input, setInput] = useState('');
  const [o, setO] = useUrlOptions(schema, {
    persist: { hl: 'json-formatter-highlight', wrap: 'json-formatter-wrap', sticky: 'json-formatter-sticky' },
    drop: ['view'],
  });
  const [search, setSearch] = useState('');
  const [matchIdx, setMatchIdx] = useState(0);
  const [foldSignal, setFoldSignal] = useState<FoldSignal | null>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);

  // The Text/Tree choice is gone; forget the old preference.
  useEffect(() => {
    try { localStorage.removeItem('json-formatter-view'); } catch { /* storage unavailable */ }
  }, []);

  // Typing stays responsive on large documents; the result catches up.
  const deferredInput = useDeferredValue(input);
  const deferredSearch = useDeferredValue(search);
  const result = useMemo(
    () => transformJson(o.mode, deferredInput, { indent: o.indent, sortKeys: o.sort, strip: o.strip, detect: o.detect }),
    [o.mode, o.indent, o.sort, o.strip, o.detect, deferredInput],
  );
  const lines = useMemo(() => buildJsonLines(result.output), [result.output]);
  const matches = useMemo(() => findMatches(lines, deferredSearch), [lines, deferredSearch]);
  const hasFolds = useMemo(() => lines.some((l) => l.foldEnd >= 0), [lines]);

  const pretty = PRETTY.has(o.mode);
  const indentValue = o.indent === 'tab' ? '\t' : Number(o.indent);

  useShareInput({ input, mode: o.mode }, (d) => {
    if (d.input !== undefined) setInput(d.input);
    if ((JSON_MODES as readonly string[]).includes(d.mode)) setO({ mode: d.mode as JsonMode });
  }, { enabled: input.length > 0 });

  // A new result or search resets the find position.
  useEffect(() => setMatchIdx(0), [result.output]);
  const activeMatch = matches.length > 0 ? Math.min(matchIdx, matches.length - 1) : -1;

  const summary = pretty ? describeRoot(lines) : null;
  const status = result.error || !result.output ? null : summary ? `Valid JSON · ${summary}` : 'Valid JSON';

  return (
    <ToolLayout
      seoTitle="JSON Formatter & Validator"
      tagline="Format, validate, minify and convert JSON. Results update as you type."
      metaDescription="Format, validate and prettify JSON data. Sort keys, fold blocks, minify, stringify/parse escaped JSON and convert Java DTO toString() output."
      variant="workspace"
      about={
        <div className="space-y-3">
          <p>
            Paste JSON on the left; the result updates as you type. <strong>Format</strong> pretty-prints with your chosen indentation,{' '}
            <strong>Minify</strong> removes whitespace, <strong>Stringify</strong> escapes JSON into a string literal and <strong>Parse</strong>{' '}
            reverses it. <strong>DTO → JSON</strong> converts Java/Lombok <code>toString()</code> output such as{' '}
            <code>User(id=1, name=Ann)</code>. <strong>Sort keys</strong> orders object keys alphabetically at every level.
          </p>
          <p>
            The output has line numbers; use the arrows beside them (or <strong>Collapse all</strong>) to fold objects and arrays, and the
            copy icon at the end of a line to copy that value. <strong>Highlight syntax</strong> colours keys and values and{' '}
            <strong>Wrap long lines</strong> keeps long values in view. With <strong>Sticky parents</strong> on, the lines that open the
            objects and arrays you are scrolling through stay pinned at the top (with the item number inside an array); click one to
            jump to it. Use <kbd>Ctrl/⌘ F</kbd> while in the tool to find in the output, and the arrow between the panels to use the
            output as the next input. Nothing leaves your browser.
          </p>
        </div>
      }
    >
      <div ref={workspaceRef} className="flex flex-col flex-1 min-h-0">
        <Toolbar>
          <SegmentedControl
            ariaLabel="Operation"
            size="md"
            options={JSON_MODES.map((m) => ({ id: m, label: modeLabels[m], icon: modeIcons[m] }))}
            value={o.mode}
            onChange={(id) => setO({ mode: id as JsonMode })}
          />
        </Toolbar>

        <div
          role="group"
          aria-label="Options"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-3 px-3 py-2 rounded-lg border border-border bg-surface shrink-0"
        >
          {pretty && (
            <ToolbarSelect
              label="Indentation"
              value={o.indent}
              onChange={(v) => setO({ indent: v as typeof o.indent })}
              options={[{ value: '2', label: '2 spaces' }, { value: '4', label: '4 spaces' }, { value: 'tab', label: 'Tab' }]}
            />
          )}
          <Switch checked={o.sort} onChange={(v) => setO({ sort: v })} label="Sort keys" title="Order object keys alphabetically at every level" />
          <Switch checked={o.hl} onChange={(v) => setO({ hl: v })} label="Highlight syntax" title="Colour keys, strings, numbers and literals" />
          <Switch checked={o.wrap} onChange={(v) => setO({ wrap: v })} label="Wrap long lines" title="Wrap long lines in the output instead of scrolling sideways" />
          {pretty && (
            <Switch
              checked={o.sticky}
              onChange={(v) => setO({ sticky: v })}
              label="Sticky parents"
              title="Keep the lines that open the objects and arrays you are scrolling through pinned at the top of the output"
            />
          )}
          {o.mode === 'dto' && (
            <>
              <ToolbarDivider />
              <Switch checked={o.strip} onChange={(v) => setO({ strip: v })} label="Strip class name" />
              <Switch checked={o.detect} onChange={(v) => setO({ detect: v })} label="Detect types" />
            </>
          )}
          {/* Output tools sit at the end so the output header stays one row. */}
          {result.output && (
            <>
              <ToolbarSpacer />
              <div className="flex items-center gap-1">
                <OutputSearchBar
                  search={search}
                  setSearch={setSearch}
                  matchIndex={Math.max(activeMatch, 0)}
                  setMatchIndex={setMatchIdx}
                  matchCount={matches.length}
                  scopeRef={workspaceRef}
                />
                {hasFolds && (
                  <>
                    <button type="button" onClick={() => setFoldSignal({ action: 'expand', nonce: Date.now() })} className={iconBtn} title="Expand all" aria-label="Expand all">
                      <ChevronsUpDown size={14} aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => setFoldSignal({ action: 'collapse', nonce: Date.now() })} className={iconBtn} title="Collapse all" aria-label="Collapse all">
                      <ChevronsDownUp size={14} aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        <SplitPane
          storageKey="json-formatter"
          gutterAction={<UseAsInputButton onClick={() => { setInput(result.output); setSearch(''); }} disabled={!result.output} />}
          left={
            <EditorPanel
              label="Input"
              value={input}
              onChange={setInput}
              placeholder={placeholders[o.mode]}
              sample={o.mode === 'format' || o.mode === 'minify' ? SAMPLE : undefined}
              fileAccept=".json,application/json,text/plain"
              className="flex-1"
            />
          }
          right={
            <OutputPanel
              label={outputLabels[o.mode]}
              value={result.output}
              error={result.error}
              errorTitle="Invalid input"
              placeholder="Formatted JSON appears here"
              status={status}
              downloadName={o.mode === 'stringify' ? 'output.txt' : 'output.json'}
              downloadMime="application/json"
              className="flex-1"
            >
              {result.output ? (
                <JsonCodeView
                  lines={lines}
                  label={outputLabels[o.mode]}
                  highlight={o.hl}
                  wrap={o.wrap}
                  indentUnit={o.indent === '4' ? 4 : 2}
                  matches={matches}
                  activeMatch={activeMatch}
                  foldSignal={foldSignal}
                  copyIndent={pretty ? indentValue : null}
                  sticky={pretty && o.sticky}
                />
              ) : undefined}
            </OutputPanel>
          }
        />
      </div>
    </ToolLayout>
  );
}

const iconBtn = 'inline-flex items-center justify-center w-7 h-7 rounded-md text-text-secondary hover:text-text hover:bg-surface-hover focus-ring';
