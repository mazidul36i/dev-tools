import type { LucideIcon } from 'lucide-react';

interface SegmentedControlOption {
  id: string;
  label: string;
  /** Optional icon drawn before the label. */
  icon?: LucideIcon;
}

interface SegmentedControlProps {
  options: SegmentedControlOption[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
  /** Accessible name for the group, e.g. "Encoding". */
  ariaLabel?: string;
  /** "md" is a larger variant for a row of top-level modes. */
  size?: 'sm' | 'md';
}

const wrapper = 'inline-flex flex-wrap items-center gap-0.5 p-0.5 rounded-md bg-surface-alt border border-border';
const active = 'bg-primary text-on-primary';
const inactive = 'text-text-secondary hover:text-text hover:bg-surface-hover';
const sizes = {
  sm: { button: 'h-7 px-2.5 gap-1.5 text-xs', icon: 13 },
  md: { button: 'h-8 px-3 gap-2 text-[13px]', icon: 15 },
};

/** A row of mutually exclusive toggle buttons; the selected one has aria-pressed. */
export default function SegmentedControl({ options, value, onChange, className = '', ariaLabel, size = 'sm' }: SegmentedControlProps) {
  const s = sizes[size];
  return (
    <div role="group" aria-label={ariaLabel} className={`${wrapper} ${className}`}>
      {options.map((opt) => {
        const selected = value === opt.id;
        const Icon = opt.icon;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(opt.id)}
            className={`inline-flex items-center justify-center rounded-[5px] font-medium whitespace-nowrap transition-colors focus-ring focus-visible:relative focus-visible:z-10 ${s.button} ${
              selected ? active : inactive
            }`}
          >
            {Icon && <Icon size={s.icon} aria-hidden="true" className="shrink-0" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
