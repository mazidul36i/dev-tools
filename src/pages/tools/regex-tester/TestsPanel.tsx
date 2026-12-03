import { CircleCheck, CircleX, Plus, Trash2 } from 'lucide-react';
import Badge from '@components/ui/Badge';
import { Panel } from '@components/workspace';
import type { TestCase, TestExpectation, TestResult } from '@lib/regex-utils';

interface TestsPanelProps {
  tests: TestCase[];
  onChange: (tests: TestCase[]) => void;
  /** Results by test id; missing while the pattern is invalid or still running. */
  results: Map<string, TestResult>;
  /** Adds a test with this text (the current test string). */
  currentText: string;
  className?: string;
}

const EXPECTATIONS: { value: TestExpectation; label: string }[] = [
  { value: 'match', label: 'Should match' },
  { value: 'no-match', label: 'Should not match' },
  { value: 'full', label: 'Should match fully' },
];

/** Most tests kept, so a shared link can't create an enormous list. */
export const MAX_TESTS = 200;

let nextId = 0;
export const newTestId = () => `t${Date.now().toString(36)}${(nextId++).toString(36)}`;

const button =
  'inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs text-text-secondary hover:text-text hover:bg-surface-hover transition-colors focus-ring disabled:opacity-40 disabled:pointer-events-none';

/** Unit tests for the pattern: strings that should (fully) match or should not match. */
export default function TestsPanel({ tests, onChange, results, currentText, className = '' }: TestsPanelProps) {
  const passing = tests.filter((t) => results.get(t.id)?.pass).length;
  const update = (id: string, patch: Partial<TestCase>) => onChange(tests.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const add = (text: string) => onChange([...tests, { id: newTestId(), text, expect: 'match' }]);
  const full = tests.length >= MAX_TESTS;

  return (
    <Panel
      title="Tests"
      className={className}
      bodyClassName="flex flex-col overflow-y-auto"
      actions={
        <>
          <button type="button" onClick={() => add('')} disabled={full} className={button}>
            <Plus size={13} aria-hidden="true" /> Add test
          </button>
          <button type="button" onClick={() => add(currentText)} disabled={full || !currentText} className={button}>
            <Plus size={13} aria-hidden="true" /> Add test string
          </button>
        </>
      }
      footer={
        <span role="status">
          {tests.length > 0 && (
            <Badge tone={passing === tests.length ? 'success' : 'error'}>
              {passing}/{tests.length} passing
            </Badge>
          )}
        </span>
      }
    >
      {tests.length === 0 ? (
        <p className="p-4 text-sm text-text-muted">
          Add strings the pattern should match, match in full or not match at all. They are checked on every change, and a share link includes them.
        </p>
      ) : (
        <ol aria-label="Tests" className="divide-y divide-border">
          {tests.map((t, i) => {
            const r = results.get(t.id);
            const label = `Test ${i + 1}`;
            return (
              <li key={t.id} className="flex items-start gap-2 px-3 py-2">
                <span className="pt-1.5 shrink-0">
                  {r ? (
                    r.pass
                      ? <CircleCheck size={16} className="text-success" role="img" aria-label="Passing" />
                      : <CircleX size={16} className="text-error" role="img" aria-label="Failing" />
                  ) : <span className="block w-4 h-4" aria-hidden="true" />}
                </span>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`${label} expectation`}
                      value={t.expect}
                      onChange={(e) => update(t.id, { expect: e.target.value as TestExpectation })}
                      className="h-7 pl-2 pr-7 rounded-md bg-surface-alt border border-border-strong text-xs text-text focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
                    >
                      {EXPECTATIONS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                    </select>
                    {r && (
                      <span className="min-w-0 text-xs text-text-muted truncate">
                        {r.match !== undefined
                          ? <>Matched <code className="font-mono text-text-secondary">{r.match.length > 60 ? `${r.match.slice(0, 60)}…` : r.match || '(empty)'}</code> at {r.index}</>
                          : t.expect === 'full' ? 'Does not match in full' : 'No match'}
                      </span>
                    )}
                  </div>
                  <textarea
                    aria-label={`${label} text`}
                    value={t.text}
                    onChange={(e) => update(t.id, { text: e.target.value })}
                    rows={Math.min(6, t.text.split('\n').length)}
                    spellCheck={false}
                    placeholder="Text to test"
                    className="block w-full px-2 py-1.5 rounded-md bg-surface-alt border border-border-strong font-mono text-[13px] leading-5 text-text resize-y placeholder:text-text-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onChange(tests.filter((x) => x.id !== t.id))}
                  aria-label={`Delete ${label.toLowerCase()}`}
                  title="Delete test"
                  className="grid place-items-center w-7 h-7 shrink-0 rounded-md text-text-muted hover:text-error hover:bg-surface-hover focus-ring"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
