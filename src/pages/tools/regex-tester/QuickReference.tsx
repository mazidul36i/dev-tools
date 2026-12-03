import { useId, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { REGEX_REFERENCE, type ReferenceCategory, type ReferenceItem } from '@lib/regex-utils';

interface QuickReferenceProps {
  flags: string;
  onToggleFlag: (flag: string) => void;
  onInsert: (item: ReferenceItem, target: 'pattern' | 'replacement') => void;
  /** Name of the field replacement tokens go into ("replacement", "template"), or null when neither is shown. */
  replacementTarget: string | null;
}

const matchesQuery = (item: ReferenceItem, q: string) =>
  item.token.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q);

/** Searchable syntax reference; clicking an entry inserts it (or toggles a flag). */
export default function QuickReference({ flags, onToggleFlag, onInsert, replacementTarget }: QuickReferenceProps) {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const q = query.trim().toLowerCase();

  const categories = useMemo<ReferenceCategory[]>(
    () => REGEX_REFERENCE
      .map((c) => ({ ...c, items: q ? c.items.filter((i) => matchesQuery(i, q) || c.name.toLowerCase().includes(q)) : c.items }))
      .filter((c) => c.items.length > 0),
    [q],
  );

  return (
    <div className="p-2">
      <div className="sticky top-0 z-10 -mx-2 -mt-2 px-2 pt-2 pb-2 bg-surface">
        <label htmlFor={searchId} className="sr-only">Search the reference</label>
        <div className="flex items-center gap-2 h-8 px-2.5 rounded-md border border-border-strong bg-surface-alt focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/25">
          <Search size={14} aria-hidden="true" className="text-text-muted shrink-0" />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tokens, e.g. lookahead or \d"
            spellCheck={false}
            autoComplete="off"
            className="flex-1 min-w-0 h-full bg-transparent text-sm text-text placeholder:text-text-muted focus:outline-none"
          />
        </div>
        <p className="mt-1.5 px-0.5 text-xs text-text-muted">Click a token to insert it at the caret.</p>
      </div>

      {categories.length === 0 && <p className="px-1 py-4 text-sm text-text-muted">Nothing matches “{query}”.</p>}

      {categories.map((cat) => {
        const disabled = cat.target === 'replacement' && !replacementTarget;
        return (
          <section key={cat.name} className="mb-3 last:mb-0">
            <h2 className="px-1 mb-1 text-xs font-semibold text-text-secondary">
              {cat.name}
              {cat.target === 'replacement' && (
                <span className="ml-1.5 font-normal text-text-muted">
                  {replacementTarget ? `inserted into the ${replacementTarget}` : 'used in Replace and List modes'}
                </span>
              )}
            </h2>
            <ul className="grid gap-px">
              {cat.items.map((item) => {
                const isFlag = cat.target === 'flag';
                const on = isFlag && flags.includes(item.token);
                return (
                  <li key={item.token}>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={isFlag ? on : undefined}
                      onClick={() => (isFlag ? onToggleFlag(item.token) : onInsert(item, cat.target as 'pattern' | 'replacement'))}
                      title={isFlag ? `${on ? 'Turn off' : 'Turn on'} the ${item.token} flag` : `Insert ${item.insert ?? item.token}`}
                      className="flex items-baseline gap-3 w-full px-1.5 py-1 rounded-md text-left hover:bg-surface-hover focus-ring disabled:opacity-60 disabled:pointer-events-none"
                    >
                      <code className={`shrink-0 w-36 font-mono text-[13px] break-all ${on ? 'text-primary font-semibold' : 'text-text'}`}>
                        {item.token}
                      </code>
                      <span className="min-w-0 text-[13px] text-text-secondary">{item.desc}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
