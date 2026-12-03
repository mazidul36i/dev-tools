import { useMemo } from 'react';
import { Code, TriangleAlert } from 'lucide-react';
import CodeBlock from '@components/ui/CodeBlock';
import { EmptyState, ToolbarSelect } from '@components/workspace';
import { CODE_LANGS, CODE_LANG_LABELS, generateCode, type CodeGenInput, type CodeLang } from '@lib/regex-codegen';
import { RichText } from './shared';

interface CodeViewProps extends CodeGenInput {
  lang: CodeLang;
  onLangChange: (lang: CodeLang) => void;
}

const LANG_OPTIONS = CODE_LANGS.map((l) => ({ value: l, label: CODE_LANG_LABELS[l] }));

/** The current pattern as a snippet in another language, with portability notes. */
export default function CodeView({ lang, onLangChange, ...input }: CodeViewProps) {
  const { pattern, flags, mode, replacement, text } = input;
  const { code, warnings } = useMemo(
    () => generateCode(lang, { pattern, flags, mode, replacement, text }),
    [lang, pattern, flags, mode, replacement, text],
  );

  if (!pattern) {
    return (
      <EmptyState icon={Code} title="No pattern yet">
        Enter a pattern to get it as code for JavaScript, Python, Java, Go, PHP, C# or Rust.
      </EmptyState>
    );
  }

  return (
    <div className="p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <ToolbarSelect label="Language" value={lang} onChange={(v) => onLangChange(v as CodeLang)} options={LANG_OPTIONS} />
        <span className="text-xs text-text-muted">{mode === 'replace' ? 'Replaces matches' : 'Finds matches'} in the test string</span>
      </div>
      {warnings.length > 0 && (
        <div className="rounded-md border border-warning/30 bg-warning/10 p-3">
          <p className="flex items-center gap-1.5 mb-1 text-xs font-semibold text-warning">
            <TriangleAlert size={14} aria-hidden="true" /> Differences from JavaScript
          </p>
          <ul className="list-disc pl-5 space-y-1 text-[13px] text-text-secondary">
            {warnings.map((w) => <li key={w}><RichText text={w} /></li>)}
          </ul>
        </div>
      )}
      <CodeBlock title={CODE_LANG_LABELS[lang]} code={code} placeholder="Enter a pattern to generate code" />
    </div>
  );
}
