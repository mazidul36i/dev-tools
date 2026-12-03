import { type Ref } from 'react';
import SegmentedControl from '@components/ui/SegmentedControl';
import Switch from '@components/ui/Switch';
import { OutputPanel } from '@components/workspace';
import type { ListFormat } from '@lib/regex-utils';

interface ListPanelProps {
  format: ListFormat;
  onFormatChange: (format: ListFormat) => void;
  template: string;
  onTemplateChange: (value: string) => void;
  unique: boolean;
  onUniqueChange: (value: boolean) => void;
  sort: boolean;
  onSortChange: (value: boolean) => void;
  output: string | undefined;
  status: string;
  inputRef: Ref<HTMLInputElement>;
  className?: string;
}

const FORMATS = [
  { id: 'template', label: 'Template' },
  { id: 'json', label: 'JSON' },
  { id: 'csv', label: 'CSV' },
];

const FILES: Record<ListFormat, [string, string]> = {
  template: ['matches.txt', 'text/plain'],
  json: ['matches.json', 'application/json'],
  csv: ['matches.csv', 'text/csv'],
};

const inputClass =
  'w-full h-8 px-2.5 rounded-md bg-surface-alt border border-border-strong font-mono text-[13px] text-text focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25';

/** Every match (not just the first 1,000) as text, JSON or CSV. */
export default function ListPanel({
  format, onFormatChange, template, onTemplateChange, unique, onUniqueChange, sort, onSortChange, output, status, inputRef, className = '',
}: ListPanelProps) {
  const [name, mime] = FILES[format];
  return (
    <OutputPanel label="List" value={output ?? ''} status={status} downloadName={name} downloadMime={mime} className={className}>
      <div className="flex flex-col h-full">
        <div className="px-3 py-2 border-b border-border bg-surface space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <SegmentedControl ariaLabel="List format" options={FORMATS} value={format} onChange={(v) => onFormatChange(v as ListFormat)} />
            {format === 'template' && <Switch checked={unique} onChange={onUniqueChange} label="Unique" title="Drop repeated lines" />}
            {format === 'template' && <Switch checked={sort} onChange={onSortChange} label="Sort" title="Sort the lines alphabetically" />}
          </div>
          {format === 'template' && (
            <div>
              <label htmlFor="regex-list-template" className="block mb-1 text-xs font-medium text-text-secondary">Template for each match</label>
              <input
                id="regex-list-template"
                ref={inputRef}
                value={template}
                onChange={(e) => onTemplateChange(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                aria-describedby="regex-list-hint"
                className={inputClass}
              />
              <p id="regex-list-hint" className="mt-1 text-xs text-text-muted">
                $&amp; is the match, $1 or $&lt;name&gt; a group; \n is a new line and \t a tab.
              </p>
            </div>
          )}
        </div>
        <textarea
          readOnly
          aria-label="List output"
          value={output ?? ''}
          placeholder="Matches appear here"
          spellCheck={false}
          className="flex-1 w-full min-h-28 p-3 resize-none bg-surface-alt font-mono text-[13px] leading-relaxed text-text placeholder:text-text-muted focus:outline-none [tab-size:2]"
        />
      </div>
    </OutputPanel>
  );
}
