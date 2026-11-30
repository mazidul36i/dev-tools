import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { enclosingFolds, extractValue, foldableLines, visibleLineIndexes, type JsonLine, type Match, type TokenType } from '@lib/json-lines';

export interface FoldSignal {
  action: 'expand' | 'collapse';
  nonce: number;
}

interface JsonCodeViewProps {
  lines: JsonLine[];
  /** Name of the output; the scroll region is announced as "<label>, N lines". */
  label: string;
  highlight: boolean;
  wrap: boolean;
  /** Columns per indent level, for the indent guides. */
  indentUnit: number;
  matches: Match[];
  /** Index into `matches`. */
  activeMatch: number;
  foldSignal: FoldSignal | null;
  /** Indent for copied blocks; null hides "Copy value". */
  copyIndent: string | number | null;
}

/** Above this many visible rows only the rows on screen are drawn. */
const VIRTUAL_MIN_ROWS = 1500;
/** Rows shown while the virtualiser loads. */
const FALLBACK_ROWS = 80;
// Only large outputs need it, so it is not part of this page's chunk.
const VirtualRows = lazy(() => import('./VirtualRows'));
const EMPTY: ReadonlySet<number> = new Set();
const NO_MATCHES: Match[] = [];

const tokenClass: Record<TokenType, string> = {
  key: 'text-code-key',
  string: 'text-code-string',
  number: 'text-code-number',
  boolean: 'text-code-bool',
  null: 'text-code-null',
  punct: 'text-text-muted',
  text: '',
};

const markClass = 'rounded-sm text-gray-900 bg-yellow-200 dark:bg-yellow-700/60 dark:text-gray-100';
const activeMarkClass = 'rounded-sm text-gray-900 bg-amber-400 outline-2 outline-amber-500 dark:bg-amber-500';

function lowerBound(arr: number[], v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Line text up to `to`, coloured by token, with search matches marked. */
function renderRange(line: JsonLine, to: number, highlight: boolean, matches: Match[], activeStart: number): ReactNode[] {
  const text = line.text;
  const out: ReactNode[] = [];
  const pieces = line.indent > 0 ? [{ type: 'text' as TokenType, start: 0, end: line.indent }, ...line.tokens] : line.tokens;
  let mi = 0;
  let key = 0;
  const plain = (cls: string, s: string) => (cls ? <span key={key++} className={cls}>{s}</span> : s);

  for (const t of pieces) {
    if (t.start >= to) break;
    const end = Math.min(t.end, to);
    const cls = highlight ? tokenClass[t.type] : '';
    let pos = t.start;
    while (pos < end) {
      while (mi < matches.length && matches[mi].end <= pos) mi++;
      const m = matches[mi];
      if (!m || m.start >= end) {
        out.push(plain(cls, text.slice(pos, end)));
        break;
      }
      if (m.start > pos) {
        out.push(plain(cls, text.slice(pos, m.start)));
        pos = m.start;
      }
      const markEnd = Math.min(m.end, end);
      const active = m.start === activeStart;
      out.push(
        <mark key={key++} data-active-match={active && pos === m.start ? '' : undefined} className={active ? activeMarkClass : markClass}>
          {text.slice(pos, markEnd)}
        </mark>,
      );
      pos = markEnd;
    }
  }
  return out;
}

interface RowProps {
  index: number;
  line: JsonLine;
  /** Text after the closing bracket of a folded block (usually ","). */
  closeSuffix: string;
  numberWidth: number;
  highlight: boolean;
  wrap: boolean;
  indentUnit: number;
  collapsed: boolean;
  matches: Match[];
  activeStart: number;
  copyable: boolean;
  onToggle: (index: number) => void;
  onCopy: (index: number) => void;
  measureRef?: (el: HTMLElement | null) => void;
  virtualIndex?: number;
}

const Row = memo(function Row({
  index, line, closeSuffix, numberWidth, highlight, wrap, indentUnit, collapsed, matches, activeStart, copyable, onToggle, onCopy, measureRef, virtualIndex,
}: RowProps) {
  const n = index + 1;
  const foldable = line.foldEnd > index;
  const w = line.indentWidth;
  // Hanging indent: wrapped parts of a line start under its first character.
  const codeStyle: CSSProperties | undefined = w > 0 ? { paddingLeft: `${w}ch`, textIndent: `-${w}ch` } : undefined;
  const count = line.childCount;
  const countLabel = line.opener === '[' ? `${count} ${count === 1 ? 'item' : 'items'}` : `${count} ${count === 1 ? 'key' : 'keys'}`;

  return (
    <div ref={measureRef} data-index={virtualIndex} data-line={n} className="group/row flex hover:bg-surface-hover">
      <div className={`flex items-start shrink-0 select-none bg-surface-alt group-hover/row:bg-surface-hover ${wrap ? '' : 'sticky left-0 z-[1]'}`}>
        <span aria-hidden="true" className="pl-3 text-right text-text-muted tabular-nums" style={{ width: `calc(${numberWidth}ch + 0.75rem)` }}>
          {n}
        </span>
        {foldable ? (
          <button
            type="button"
            onClick={() => onToggle(index)}
            aria-expanded={!collapsed}
            aria-label={`Fold line ${n}`}
            className={`inline-flex items-center justify-center w-5 h-[1.625em] rounded text-text-muted hover:text-text focus-ring
              ${collapsed ? '' : 'opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'}`}
          >
            <ChevronRight size={12} aria-hidden="true" className={`motion-safe:transition-transform ${collapsed ? '' : 'rotate-90'}`} />
          </button>
        ) : (
          <span className="w-5" />
        )}
      </div>
      <div className={`min-w-0 flex-1 pl-1 pr-4 ${wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre'}`}>
        <div className="relative" style={codeStyle}>
          {w > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0"
              style={{
                width: `${w}ch`,
                backgroundImage: `repeating-linear-gradient(to right, var(--color-border-strong) 0 1px, transparent 1px ${indentUnit}ch)`,
                opacity: 0.6,
              }}
            />
          )}
          {collapsed && foldable ? (
            <>
              {renderRange(line, line.openAt, highlight, matches, activeStart)}
              <button
                type="button"
                onClick={() => onToggle(index)}
                aria-label={`Unfold line ${n}, ${countLabel}`}
                className="indent-0 px-1 rounded border border-border-strong bg-surface text-text-muted hover:text-text hover:border-text-muted focus-ring"
              >
                {line.opener === '[' ? '[…]' : '{…}'}
              </button>
              {closeSuffix && <span className={highlight ? 'text-text-muted' : ''}>{closeSuffix}</span>}
              <span className="select-none ml-2 text-xs text-text-muted">{countLabel}</span>
            </>
          ) : (
            renderRange(line, line.text.length, highlight, matches, activeStart)
          )}
          {copyable && (
            <button
              type="button"
              onClick={() => onCopy(index)}
              className="indent-0 ml-2 inline-flex align-middle rounded text-text-muted hover:text-text opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 focus-ring"
              title="Copy value"
              aria-label={`Copy value on line ${n}`}
            >
              <Copy size={11} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

/**
 * Read-only JSON output: line numbers, foldable blocks, indent guides, optional
 * colours and wrapping, and search marks. Large outputs are virtualised.
 */
export default function JsonCodeView({ lines, label, highlight, wrap, indentUnit, matches, activeMatch, foldSignal, copyIndent }: JsonCodeViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  // Folds belong to one output: a new output starts fully expanded.
  const [fold, setFold] = useState<{ lines: JsonLine[]; set: ReadonlySet<number> }>({ lines, set: EMPTY });
  const collapsed = fold.lines === lines ? fold.set : EMPTY;
  const updateCollapsed = useCallback(
    (fn: (prev: ReadonlySet<number>) => ReadonlySet<number>) =>
      setFold((prev) => {
        const base = prev.lines === lines ? prev.set : EMPTY;
        const next = fn(base);
        return next === base && prev.lines === lines ? prev : { lines, set: next };
      }),
    [lines],
  );

  const toggle = useCallback(
    (i: number) =>
      updateCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(i)) next.add(i);
        return next;
      }),
    [updateCollapsed],
  );

  const copyValue = useCallback(
    (i: number) => {
      if (copyIndent === null) return;
      const value = extractValue(lines, i, copyIndent);
      if (value === null) {
        toast.error('Nothing to copy on this line');
        return;
      }
      navigator.clipboard.writeText(value).then(
        () => toast.success('Copied value'),
        () => toast.error('Could not copy to the clipboard'),
      );
    },
    [lines, copyIndent],
  );

  // Expand all / collapse all from the toolbar (ignores a signal sent before this view mounted).
  const seenSignal = useRef(foldSignal?.nonce);
  useEffect(() => {
    if (!foldSignal || foldSignal.nonce === seenSignal.current) return;
    seenSignal.current = foldSignal.nonce;
    updateCollapsed(() => (foldSignal.action === 'collapse' ? new Set(foldableLines(lines)) : EMPTY));
  }, [foldSignal, lines, updateCollapsed]);

  // A new search opens every block that hides a match.
  useEffect(() => {
    if (matches.length === 0) return;
    updateCollapsed((prev) => {
      if (prev.size === 0) return prev;
      const open = new Set<number>();
      for (const m of matches) {
        for (let p = lines[m.line]?.parent ?? -1; p !== -1 && !open.has(p); p = lines[p].parent) open.add(p);
      }
      const next = new Set(prev);
      let changed = false;
      for (const p of open) if (next.delete(p)) changed = true;
      return changed ? next : prev;
    });
  }, [matches, lines, updateCollapsed]);

  const visible = useMemo(() => visibleLineIndexes(lines, collapsed), [lines, collapsed]);
  const virtual = visible.length > VIRTUAL_MIN_ROWS;
  const scrollToRow = useRef<((index: number) => void) | null>(null);

  // The active match is opened (if folded) and scrolled into view after the next render.
  const pendingScroll = useRef<Match | null>(null);
  const [scrollTick, setScrollTick] = useState(0);
  useEffect(() => {
    const m = matches[activeMatch];
    if (!m) return;
    pendingScroll.current = m;
    updateCollapsed((prev) => {
      const hidden = enclosingFolds(lines, m.line).filter((p) => prev.has(p));
      if (hidden.length === 0) return prev;
      const next = new Set(prev);
      for (const p of hidden) next.delete(p);
      return next;
    });
    setScrollTick((t) => t + 1);
  }, [activeMatch, matches, lines, updateCollapsed]);

  useEffect(() => {
    const m = pendingScroll.current;
    const el = scrollRef.current;
    if (!m || !el) return;
    pendingScroll.current = null;
    const row = lowerBound(visible, m.line);
    let frames = 0;
    let raf = 0;
    const reveal = () => {
      const mark = el.querySelector<HTMLElement>('[data-active-match]');
      if (!mark) {
        // A virtualiser that has just mounted (or is still loading) may ignore the
        // first request until it has measured the view, so ask again each frame.
        if (virtual) scrollToRow.current?.(row);
        if (++frames < 30) raf = requestAnimationFrame(reveal);
        return;
      }
      const box = el.getBoundingClientRect();
      const r = mark.getBoundingClientRect();
      const top = r.top - box.top + el.scrollTop - (el.clientHeight - r.height) / 2;
      const gutter = (el.querySelector('[data-line] > div') as HTMLElement | null)?.offsetWidth ?? 0;
      let left = el.scrollLeft;
      if (r.left < box.left + gutter || r.right > box.right) left = Math.max(0, r.left - box.left + el.scrollLeft - gutter - 48);
      el.scrollTo({ top, left });
    };
    raf = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(raf);
  }, [scrollTick, virtual, visible]);

  const matchesByLine = useMemo(() => {
    const map = new Map<number, Match[]>();
    for (const m of matches) {
      let arr = map.get(m.line);
      if (!arr) map.set(m.line, (arr = []));
      arr.push(m);
    }
    return map;
  }, [matches]);
  const active = matches[activeMatch];

  const numberWidth = String(lines.length).length;
  // A stable width when rows are virtualised, so horizontal scrolling doesn't jump.
  const maxColumns = useMemo(() => {
    if (wrap || !virtual) return 0;
    let max = 0;
    for (const l of lines) max = Math.max(max, l.indentWidth + l.text.length - l.indent);
    return max;
  }, [lines, wrap, virtual]);

  const renderRow = (vi: number, measureRef?: (el: HTMLElement | null) => void) => {
    const i = visible[vi];
    const line = lines[i];
    const isCollapsed = collapsed.has(i);
    const end = line.foldEnd;
    return (
      <Row
        key={i}
        index={i}
        line={line}
        closeSuffix={isCollapsed && end > i ? lines[end].text.slice(lines[end].indent + 1) : ''}
        numberWidth={numberWidth}
        highlight={highlight}
        wrap={wrap}
        indentUnit={indentUnit}
        collapsed={isCollapsed}
        matches={matchesByLine.get(i) ?? NO_MATCHES}
        activeStart={active && active.line === i ? active.start : -1}
        copyable={copyIndent !== null && !line.closes && line.tokens.length > 0}
        onToggle={toggle}
        onCopy={copyValue}
        measureRef={measureRef}
        virtualIndex={measureRef ? vi : undefined}
      />
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Select all selects the output only, as it does in a text area.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && innerRef.current) {
      e.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(innerRef.current);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };

  // Rows are separate blocks, which some browsers copy with blank lines between
  // them; JSON output never has blank lines, so they are dropped.
  const onCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    e.clipboardData.setData('text/plain', sel.toString().replace(/\n{2,}/g, '\n'));
    e.preventDefault();
  };

  return (
    <div className="relative h-full min-h-72 lg:min-h-0">
      <div
        ref={scrollRef}
        role="region"
        aria-label={`${label}, ${lines.length.toLocaleString()} ${lines.length === 1 ? 'line' : 'lines'}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        className="group/code absolute inset-0 overflow-auto bg-surface-alt font-mono text-[13px] leading-relaxed text-text [tab-size:2]
          focus:outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <div
          ref={innerRef}
          className={`${wrap ? 'w-full' : 'w-max min-w-full'} ${virtual ? '' : 'py-2'}`}
          style={maxColumns ? { minWidth: `calc(${maxColumns + numberWidth}ch + 3.5rem)` } : undefined}
        >
          {virtual ? (
            <Suspense fallback={visible.slice(0, FALLBACK_ROWS).map((_, vi) => renderRow(vi))}>
              <VirtualRows
                count={visible.length}
                getKey={(vi) => visible[vi] ?? vi}
                scrollRef={scrollRef}
                renderRow={renderRow}
                scrollToRef={scrollToRow}
              />
            </Suspense>
          ) : (
            visible.map((_, vi) => renderRow(vi))
          )}
        </div>
      </div>
    </div>
  );
}
