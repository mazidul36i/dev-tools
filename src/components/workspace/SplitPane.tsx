import { useState, useCallback, useRef, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent } from 'react';

interface SplitPaneProps {
  left: ReactNode;
  right: ReactNode;
  /** Default left panel width as a percentage (0–100). Defaults to 50. */
  defaultLeftPercent?: number;
  /** Minimum left panel width as a percentage. Defaults to 20. */
  minLeftPercent?: number;
  /** Maximum left panel width as a percentage. Defaults to 80. */
  maxLeftPercent?: number;
  className?: string;
  /** Remembers the split in localStorage under `devtools:split:<storageKey>`. */
  storageKey?: string;
  /**
   * A control centred between the panels (e.g. UseAsInputButton): on the divider
   * side by side, on the gap when stacked. Dragging works on the rest of the divider.
   */
  gutterAction?: ReactNode;
}

function readSplit(key: string | undefined, fallback: number): number {
  if (!key) return fallback;
  try {
    const n = Number(localStorage.getItem(`devtools:split:${key}`));
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

function saveSplit(key: string | undefined, pct: number) {
  if (!key) return;
  try {
    localStorage.setItem(`devtools:split:${key}`, String(Math.round(pct * 10) / 10));
  } catch {
    // ignore
  }
}

const KEY_STEP = 2;
const KEY_STEP_LARGE = 10;

/**
 * Two panels side by side (stacked below `lg`) with a draggable divider.
 * The divider works with mouse, touch and pen (pointer capture keeps the drag
 * alive over iframes), and with the keyboard: arrows, Shift+arrows, Home/End,
 * Enter to reset. Double-click also resets.
 */
export default function SplitPane({
  left,
  right,
  defaultLeftPercent = 50,
  minLeftPercent = 20,
  maxLeftPercent = 80,
  className = '',
  storageKey,
  gutterAction,
}: SplitPaneProps) {
  const [leftPercent, setLeftPercent] = useState(() =>
    Math.max(minLeftPercent, Math.min(maxLeftPercent, readSplit(storageKey, defaultLeftPercent))),
  );
  const containerRef = useRef<HTMLDivElement>(null);

  const clamp = useCallback(
    (pct: number) => Math.max(minLeftPercent, Math.min(maxLeftPercent, pct)),
    [minLeftPercent, maxLeftPercent],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setLeftPercent(clamp(((e.clientX - rect.left) / rect.width) * 100));
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    saveSplit(storageKey, leftPercent);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    let next: number;
    switch (e.key) {
      case 'ArrowLeft': next = leftPercent - step; break;
      case 'ArrowRight': next = leftPercent + step; break;
      case 'Home': next = minLeftPercent; break;
      case 'End': next = maxLeftPercent; break;
      case 'Enter': next = defaultLeftPercent; break;
      default: return;
    }
    e.preventDefault();
    const pct = clamp(next);
    setLeftPercent(pct);
    saveSplit(storageKey, pct);
  };

  return (
    <div ref={containerRef} className={`flex flex-col lg:flex-row flex-1 min-h-0 h-full ${className}`}>
      {/* Left panel */}
      {/* The split only applies side by side (lg+); stacked panels take their natural height. */}
      <div className="flex flex-col min-h-0 lg:min-w-0 lg:flex-none lg:basis-(--split)" style={{ '--split': `${leftPercent}%` } as CSSProperties}>
        {left}
      </div>

      {/* Drag handle – visible only on lg+. The gutter action is a sibling, not a
          child: a separator's children are presentational to assistive tech. */}
      <div className="relative hidden lg:flex w-3 shrink-0">
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panels"
          aria-valuenow={Math.round(leftPercent)}
          aria-valuemin={minLeftPercent}
          aria-valuemax={maxLeftPercent}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={onKeyDown}
          onDoubleClick={() => {
            setLeftPercent(clamp(defaultLeftPercent));
            saveSplit(storageKey, clamp(defaultLeftPercent));
          }}
          className="flex flex-1 items-center justify-center cursor-col-resize touch-none group rounded focus-ring"
          title="Drag to resize · double-click to reset"
        >
          <div className="w-0.5 h-8 rounded-full bg-border-strong group-hover:bg-text-muted group-active:bg-primary group-focus-visible:bg-primary transition-colors" />
        </div>
        {gutterAction && (
          <div className="absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2">{gutterAction}</div>
        )}
      </div>

      {/* Gap for mobile (stacked view); the action gets its own row so it never covers panel text. */}
      {gutterAction ? <div className="flex justify-center py-1.5 lg:hidden">{gutterAction}</div> : <div className="h-3 lg:hidden" />}

      {/* Right panel */}
      <div className="flex flex-col min-h-0 lg:min-w-0 flex-1">
        {right}
      </div>
    </div>
  );
}
