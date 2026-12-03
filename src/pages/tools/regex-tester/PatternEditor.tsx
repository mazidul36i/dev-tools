import { useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import HighlightTextarea, { type HighlightRange } from '@components/workspace/HighlightTextarea';
import type { BracketPair, RegexError, RegexToken } from '@lib/regex-parser';
import { tokenClass } from './shared';

interface PatternEditorProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  flags: string;
  tokens: RegexToken[];
  pairs: BracketPair[];
  /** Shown as wavy underlines (only pass them when the engine rejects the pattern). */
  errors: RegexError[];
  /** A range to mark, e.g. the explanation row under the pointer. */
  hoverRange: [number, number] | null;
  /** Caret offset while the field has focus, else null. */
  caret: number | null;
  onCaretChange: (caret: number | null) => void;
  textareaRef: Ref<HTMLTextAreaElement>;
  describedBy?: string;
}

const MAX_HEIGHT = 168;

/** Bracket pair touching the caret (just before or after it), if any. */
function pairAt(pairs: BracketPair[], caret: number): BracketPair | undefined {
  const touches = ([s, e]: [number, number]) => caret >= s && caret <= e;
  return pairs.find((p) => touches(p.open) || touches(p.close));
}

/** The pattern field: `/ pattern /flags`, syntax-coloured, growing with the pattern. */
export default function PatternEditor({
  id, value, onChange, flags, tokens, pairs, errors, hoverRange, caret, onCaretChange, textareaRef, describedBy,
}: PatternEditorProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const ranges = useMemo(() => {
    const out: HighlightRange[] = tokens.map((t) => ({ start: t.start, end: t.end, className: tokenClass(t.kind, t.group) }));
    const pair = caret !== null ? pairAt(pairs, caret) : undefined;
    if (pair) {
      for (const [s, e] of [pair.open, pair.close]) out.push({ start: s, end: e, className: 'rounded-[2px] bg-primary/20', layer: 1 });
    }
    if (hoverRange) out.push({ start: hoverRange[0], end: hoverRange[1], className: 'rounded-[2px] bg-rx-match-a', layer: 1 });
    for (const e of errors) out.push({ start: e.start, end: Math.min(e.end, value.length), className: 'underline decoration-wavy decoration-error', layer: 2 });
    return out;
  }, [tokens, pairs, caret, hoverRange, errors, value.length]);

  // Grow with the content up to a few lines, then scroll.
  useLayoutEffect(() => {
    const ta = localRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);

  const setRef = (el: HTMLTextAreaElement | null) => {
    localRef.current = el;
    if (typeof textareaRef === 'function') textareaRef(el);
    else if (textareaRef) (textareaRef as { current: HTMLTextAreaElement | null }).current = el;
  };

  const report = (el: HTMLTextAreaElement) => onCaretChange(el.selectionStart === el.selectionEnd ? el.selectionStart : null);

  return (
    <div className="flex items-start rounded-md border border-border-strong bg-surface-alt focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/25 font-mono text-[15px] leading-6">
      <span aria-hidden="true" className="pl-3 py-2 text-text-muted select-none">/</span>
      <HighlightTextarea
        id={id}
        ref={setRef}
        value={value}
        onChange={(v) => onChange(v.replace(/\r\n|\r|\n/g, '\\n'))}
        ranges={ranges}
        colorText
        rows={1}
        placeholder="Enter a pattern, e.g. \d+"
        aria-describedby={describedBy}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
        onSelect={(e) => report(e.currentTarget)}
        onFocus={(e) => report(e.currentTarget)}
        onBlur={() => onCaretChange(null)}
        wrapperClassName="flex-1"
        className="px-1 py-2 font-mono text-[15px] leading-6 break-all placeholder:text-text-muted"
      />
      <span aria-hidden="true" className="pr-3 py-2 text-text-muted select-none whitespace-nowrap">
        /<span className="text-primary">{flags}</span>
      </span>
    </div>
  );
}
