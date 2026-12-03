import { useEffect, useRef, useState } from 'react';
import { SearchX } from 'lucide-react';
import { EmptyState } from '@components/workspace';
import CopyButton from '@components/ui/CopyButton';
import type { GroupInfo } from '@lib/regex-parser';
import type { RegexMatch } from '@lib/regex-utils';
import { groupSwatch } from './shared';

interface MatchInfoViewProps {
  matches: RegexMatch[];
  truncated: boolean;
  groups: GroupInfo[];
  /** The match under the test-string caret, or -1. */
  activeIndex: number;
  onSelect: (index: number) => void;
}

const PAGE = 100;
const MAX_SHOWN_CHARS = 300;

function Value({ text }: { text: string | undefined }) {
  if (text === undefined) return <span className="text-text-muted italic font-sans">did not participate</span>;
  if (text === '') return <span className="text-text-muted italic font-sans">empty</span>;
  return <>{text.length > MAX_SHOWN_CHARS ? `${text.slice(0, MAX_SHOWN_CHARS)}…` : text}</>;
}

/** Every match with its position and capture groups. */
export default function MatchInfoView({ matches, truncated, groups, activeIndex, onSelect }: MatchInfoViewProps) {
  const [shown, setShown] = useState(PAGE);
  const listRef = useRef<HTMLOListElement>(null);
  const visible = Math.max(shown, activeIndex + 1);

  useEffect(() => {
    if (activeIndex < 0) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-match="${activeIndex}"]`);
    const box = listRef.current?.closest<HTMLElement>('[data-scroll]');
    if (row && box) {
      const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - 8;
    }
  }, [activeIndex]);

  if (matches.length === 0) {
    return (
      <EmptyState icon={SearchX} title="No matches">
        Matches and their capture groups are listed here.
      </EmptyState>
    );
  }

  const names = new Map(groups.map((g) => [g.index, g.name]));

  return (
    <div className="p-2">
      <ol ref={listRef} aria-label="Matches" className="space-y-1.5">
        {matches.slice(0, visible).map((m, i) => (
          <li
            key={`${m.index}-${i}`}
            data-match={i}
            className={`rounded-md border ${i === activeIndex ? 'border-primary/60 bg-primary-subtle' : 'border-border'}`}
          >
            <div className="flex items-start gap-2 px-2 py-1.5">
              <button
                type="button"
                onClick={() => onSelect(i)}
                className="flex flex-1 min-w-0 items-start gap-2 text-left rounded focus-ring"
                title="Select this match in the test string"
              >
                <span className="shrink-0 text-xs font-medium text-text pt-px">Match {i + 1}</span>
                <span className="shrink-0 text-xs text-text-muted tabular-nums pt-px">{m.index}–{m.end}</span>
                <span className="min-w-0 font-mono text-[13px] text-text whitespace-pre-wrap break-all"><Value text={m.text} /></span>
              </button>
              <CopyButton text={m.text} label="" size="sm" className="h-6! px-1.5! shrink-0" />
            </div>
            {m.groups.length > 0 && (
              <dl className="border-t border-border px-2 py-1 space-y-0.5">
                {m.groups.map((g, gi) => {
                  const range = m.groupRanges[gi];
                  const name = names.get(gi + 1);
                  return (
                    <div key={gi} className="flex items-start gap-2 text-xs">
                      <dt className="flex items-center gap-1.5 shrink-0 w-28 text-text-secondary pt-px">
                        <span aria-hidden="true" className={`w-2 h-2 rounded-full ${groupSwatch(gi + 1)}`} />
                        <span className="truncate">{name ? `${gi + 1} · ${name}` : `Group ${gi + 1}`}</span>
                      </dt>
                      <dd className="flex-1 min-w-0 flex items-start gap-2">
                        {range && <span className="shrink-0 text-text-muted tabular-nums pt-px">{range[0]}–{range[1]}</span>}
                        <span className="min-w-0 font-mono text-[13px] text-text whitespace-pre-wrap break-all"><Value text={g} /></span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </li>
        ))}
      </ol>
      {(visible < matches.length || truncated) && (
        <div className="flex items-center gap-3 mt-2 px-1 text-xs text-text-muted">
          {visible < matches.length && (
            <button type="button" onClick={() => setShown(visible + PAGE)} className="h-7 px-2.5 rounded-md border border-border-strong text-text-secondary hover:text-text hover:bg-surface-hover focus-ring">
              Show {Math.min(PAGE, matches.length - visible)} more
            </button>
          )}
          <span>
            Showing {Math.min(visible, matches.length)} of {matches.length}{truncated ? '+' : ''} matches
            {truncated && ' (the list stops at 1,000; use List mode to export them all)'}
          </span>
        </div>
      )}
    </div>
  );
}
