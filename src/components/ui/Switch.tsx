interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Tooltip with more detail than the label. */
  title?: string;
  className?: string;
}

/** On/off toggle (role="switch") with its label as the accessible name. */
export default function Switch({ checked, onChange, label, title, className = '' }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      title={title}
      className={`group inline-flex items-center gap-2 h-7 px-1 -mx-1 rounded-md text-xs text-text-secondary hover:text-text whitespace-nowrap focus-ring ${className}`}
    >
      <span
        aria-hidden="true"
        className={`relative inline-block w-8 h-[18px] shrink-0 rounded-full border motion-safe:transition-colors ${
          checked ? 'bg-primary border-primary' : 'bg-surface-alt border-border-strong group-hover:border-text-muted'
        }`}
      >
        <span
          className={`absolute top-1/2 left-0.5 w-3 h-3 -translate-y-1/2 rounded-full motion-safe:transition-transform ${
            checked ? 'translate-x-3.5 bg-on-primary' : 'bg-text-muted'
          }`}
        />
      </span>
      {label}
    </button>
  );
}
