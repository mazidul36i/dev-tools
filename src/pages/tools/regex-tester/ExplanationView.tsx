import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Regex } from 'lucide-react';
import { EmptyState } from '@components/workspace';
import type { ExplainNode } from '@lib/regex-explain';
import { RichText, tokenClass } from './shared';

interface ExplanationViewProps {
  nodes: ExplainNode[];
  /** Ids from the root to the node under the pattern caret. */
  activePath: string[];
  onHover: (range: [number, number] | null) => void;
}

/** The pattern, token by token, as a collapsible tree. */
export default function ExplanationView({ nodes, activePath, onHover }: ExplanationViewProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const activeId = activePath[activePath.length - 1];

  // Open the branch the caret is in and bring its row into view.
  useEffect(() => {
    if (!activePath.length) return;
    setCollapsed((prev) => (activePath.some((id) => prev.has(id)) ? new Set([...prev].filter((id) => !activePath.includes(id))) : prev));
    const row = rootRef.current?.querySelector<HTMLElement>(`[data-node="${activeId}"]`);
    const box = rootRef.current?.closest<HTMLElement>('[data-scroll]');
    if (row && box) {
      const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - box.clientHeight / 3;
    }
  }, [activePath, activeId]);

  if (nodes.length === 0) {
    return (
      <EmptyState icon={Regex} title="Nothing to explain yet">
        Type a pattern and each part of it is described here.
      </EmptyState>
    );
  }

  const toggle = (id: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const renderNode = (node: ExplainNode) => {
    const hasChildren = node.children.length > 0;
    const open = !collapsed.has(node.id);
    const range: [number, number] | null = node.start >= 0 ? [node.start, node.end] : null;
    const name = node.title ?? node.token;
    return (
      <li key={node.id}>
        <div
          data-node={node.id}
          onMouseEnter={() => onHover(range)}
          onMouseLeave={() => onHover(null)}
          className={`flex items-start gap-1 pr-2 py-0.5 rounded-md ${node.id === activeId ? 'bg-primary-subtle' : 'hover:bg-surface-hover'}`}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggle(node.id)}
              onFocus={() => onHover(range)}
              onBlur={() => onHover(null)}
              aria-expanded={open}
              aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`}
              className="grid place-items-center w-5 h-5 shrink-0 rounded text-text-muted hover:text-text focus-ring"
            >
              <ChevronRight size={14} aria-hidden="true" className={`motion-safe:transition-transform ${open ? 'rotate-90' : ''}`} />
            </button>
          ) : (
            <span aria-hidden="true" className="w-5 shrink-0" />
          )}
          <p className={`min-w-0 text-[13px] leading-5 ${node.kind === 'note' ? 'text-text-muted italic' : 'text-text-secondary'}`}>
            {node.title && <span className={`font-medium mr-1.5 ${node.kind === 'error' ? 'text-error' : 'text-text'}`}>{node.title}</span>}
            {node.token && (
              <code className={`mr-1.5 font-mono text-[13px] break-all whitespace-pre-wrap ${tokenClass(node.kind, node.group)}`}>{node.token}</code>
            )}
            {node.text && <RichText text={node.text} />}
          </p>
        </div>
        {hasChildren && open && <ul className="ml-[9px] pl-2 border-l border-border">{node.children.map(renderNode)}</ul>}
      </li>
    );
  };

  return (
    <div ref={rootRef} className="p-2">
      <ul aria-label="Explanation">{nodes.map(renderNode)}</ul>
    </div>
  );
}
