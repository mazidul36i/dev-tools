import { type ReactNode } from 'react';
import type { TokenKind } from '@lib/regex-parser';
import type { ExplainKind } from '@lib/regex-explain';

/*
 * Class names are written out in full so Tailwind generates them.
 * Capture group N uses colour (N - 1) % 4 everywhere: pattern, test string,
 * explanation and match info.
 */
const GROUP_TEXT = ['text-rx-g1', 'text-rx-g2', 'text-rx-g3', 'text-rx-g4'];
const GROUP_DECORATION = ['decoration-rx-g1', 'decoration-rx-g2', 'decoration-rx-g3', 'decoration-rx-g4'];
const GROUP_SWATCH = ['bg-rx-g1', 'bg-rx-g2', 'bg-rx-g3', 'bg-rx-g4'];

const slot = (group: number) => (group - 1) % 4;

export const groupText = (group: number) => GROUP_TEXT[slot(group)];
export const groupSwatch = (group: number) => GROUP_SWATCH[slot(group)];
export const groupUnderline = (group: number) => `underline decoration-2 underline-offset-[3px] ${GROUP_DECORATION[slot(group)]}`;

export const MATCH_BG = ['bg-rx-match-a', 'bg-rx-match-b'];
/** The match under the test-string caret (replaces the alternating tint). */
export const ACTIVE_MATCH = 'bg-rx-match-active';

/** Text colour for a pattern token. */
export function tokenClass(kind: TokenKind | ExplainKind, group = 0): string {
  switch (kind) {
    case 'group':
    case 'alternation':
      return group ? groupText(group) : kind === 'alternation' ? 'text-rx-anchor' : 'text-text-secondary';
    case 'lookaround':
    case 'anchor':
      return 'text-rx-anchor';
    case 'class':
      return 'text-rx-class';
    case 'set':
    case 'escape':
      return 'text-rx-escape';
    case 'quantifier':
      return 'text-rx-quant';
    case 'backref':
      return 'text-rx-backref';
    case 'error':
      return 'text-error';
    case 'flags':
      return 'text-primary';
    default:
      return 'text-text';
  }
}

/** Renders `code` spans for text wrapped in backticks. */
export function RichText({ text }: { text: string }): ReactNode {
  const parts = text.split('`');
  return parts.map((part, i) => (i % 2 === 1
    ? <code key={i} className="px-1 rounded bg-surface-alt border border-border font-mono text-[12px] text-text">{part}</code>
    : part));
}

export const formatMs = (ms: number) => `${ms < 1 ? ms.toFixed(2) : ms < 100 ? ms.toFixed(1) : Math.round(ms)} ms`;
