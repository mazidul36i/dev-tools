import { ArrowLeft, ArrowUp } from 'lucide-react';

interface UseAsInputButtonProps {
  onClick: () => void;
  disabled?: boolean;
}

/**
 * Copies the output into the input. Made for SplitPane's `gutterAction`, so the
 * arrow points from the output to the input: left side by side, up when stacked.
 */
export default function UseAsInputButton({ onClick, disabled = false }: UseAsInputButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label="Use output as input"
      title="Use output as input"
      className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-primary/50 bg-surface text-primary shadow-soft
        hover:bg-primary-subtle hover:border-primary transition-colors focus-ring
        disabled:border-border disabled:text-text-muted disabled:shadow-none disabled:cursor-not-allowed disabled:hover:bg-surface"
    >
      <ArrowLeft size={16} aria-hidden="true" className="hidden lg:block" />
      <ArrowUp size={16} aria-hidden="true" className="lg:hidden" />
    </button>
  );
}
