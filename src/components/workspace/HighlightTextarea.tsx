import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type Ref, type TextareaHTMLAttributes } from 'react';
import { segmentRanges, type HighlightRange } from '@lib/highlight-ranges';

export type { HighlightRange };

export interface HighlightTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  ranges: HighlightRange[];
  /**
   * Draw the text itself in the backdrop (coloured by the ranges) and show only
   * the caret and selection of the textarea. Otherwise the textarea text stays
   * visible and the backdrop only paints behind it.
   */
  colorText?: boolean;
  /** Scroll so that the range starting at this offset is in view (change `nonce` to repeat). */
  reveal?: { start: number; nonce: number } | null;
  ref?: Ref<HTMLTextAreaElement>;
  /** Classes on the wrapper (sizing, background). */
  wrapperClassName?: string;
}

/**
 * A textarea with highlighted ranges drawn behind (or as) its text. The
 * backdrop is aria-hidden and mirrors the textarea's font, padding, wrapping
 * and scroll position, so `className` must carry the shared text metrics
 * (and no background: put that on the wrapper).
 */
export default function HighlightTextarea({
  value, onChange, ranges, colorText = false, reveal, ref, className = '', wrapperClassName = '', onScroll, ...rest
}: HighlightTextareaProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const segments = useMemo(() => segmentRanges(value, ranges), [value, ranges]);

  const setRefs = useCallback((el: HTMLTextAreaElement | null) => {
    textareaRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as { current: HTMLTextAreaElement | null }).current = el;
  }, [ref]);

  const sync = useCallback(() => {
    const ta = textareaRef.current;
    const bd = backdropRef.current;
    if (!ta || !bd) return;
    bd.scrollTop = ta.scrollTop;
    bd.scrollLeft = ta.scrollLeft;
  }, []);

  // The content (and with it the scroll range) can change without a scroll event.
  useLayoutEffect(sync, [segments, sync]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(ta);
    return () => ro.disconnect();
  }, [sync]);

  useEffect(() => {
    if (!reveal) return;
    const ta = textareaRef.current;
    const el = backdropRef.current?.querySelector<HTMLElement>(`[data-s="${reveal.start}"]`);
    if (!ta || !el) return;
    const top = el.offsetTop;
    if (top < ta.scrollTop || top + el.offsetHeight > ta.scrollTop + ta.clientHeight) {
      ta.scrollTop = Math.max(0, top - ta.clientHeight / 3);
      sync();
    }
  }, [reveal, sync]);

  return (
    <div className={`relative flex min-h-0 min-w-0 ${wrapperClassName}`}>
      <div
        ref={backdropRef}
        aria-hidden="true"
        className={`absolute inset-0 overflow-hidden pointer-events-none whitespace-pre-wrap break-words [scrollbar-gutter:stable] ${
          colorText ? 'text-text' : 'text-transparent'} ${className}`}
      >
        {segments.map((s) => <span key={s.start} data-s={s.start} className={s.className || undefined}>{s.text}</span>)}
        {/* Keeps a trailing empty line as tall as in the textarea. */}
        {value.endsWith('\n') && ' '}
      </div>
      <textarea
        ref={setRefs}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          sync();
          onScroll?.(e);
        }}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className={`relative flex-1 w-full resize-none bg-transparent whitespace-pre-wrap break-words overflow-auto [scrollbar-gutter:stable] focus:outline-none ${
          colorText ? 'text-transparent caret-text' : 'text-text'} ${className}`}
        {...rest}
      />
    </div>
  );
}
