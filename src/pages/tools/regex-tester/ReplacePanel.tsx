import { type Ref } from 'react';
import { OutputPanel } from '@components/workspace';

interface ReplacePanelProps {
  replacement: string;
  onReplacementChange: (value: string) => void;
  /** The test string with the replacement applied; undefined while the pattern is invalid. */
  output: string | undefined;
  /** Status line, e.g. "3 replacements". */
  status: string;
  inputRef: Ref<HTMLInputElement>;
  className?: string;
}

const inputClass =
  'w-full h-8 px-2.5 rounded-md bg-surface-alt border border-border-strong font-mono text-[13px] text-text focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25';

/** Replacement field and the resulting text. */
export default function ReplacePanel({ replacement, onReplacementChange, output, status, inputRef, className = '' }: ReplacePanelProps) {
  return (
    <OutputPanel label="Replace" value={output ?? ''} status={status} downloadName="replaced.txt" className={className}>
      <div className="flex flex-col h-full">
        <div className="px-3 py-2 border-b border-border bg-surface">
          <label htmlFor="regex-replacement" className="block mb-1 text-xs font-medium text-text-secondary">Replace with</label>
          <input
            id="regex-replacement"
            ref={inputRef}
            value={replacement}
            onChange={(e) => onReplacementChange(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-describedby="regex-replacement-hint"
            className={inputClass}
          />
          <p id="regex-replacement-hint" className="mt-1 text-xs text-text-muted">
            $1 or $&lt;name&gt; for groups, $&amp; for the whole match, $$ for a literal $. Without the g flag only the first match is replaced.
          </p>
        </div>
        <textarea
          readOnly
          aria-label="Replace result"
          value={output ?? ''}
          placeholder="The result appears here"
          spellCheck={false}
          className="flex-1 w-full min-h-28 p-3 resize-none bg-surface-alt font-mono text-[13px] leading-relaxed text-text placeholder:text-text-muted focus:outline-none [tab-size:2]"
        />
      </div>
    </OutputPanel>
  );
}
