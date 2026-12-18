import type { ReactNode } from 'react';

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="row">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row" role="group" aria-label={label}>
      <span aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  title,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`row toggle${disabled ? ' disabled' : ''}`} title={title}>
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Slider({
  label,
  min,
  max,
  step,
  value,
  onChange,
  format,
  disabled = false,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  disabled?: boolean;
}) {
  return (
    <label className={`row slider${disabled ? ' disabled' : ''}`}>
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output>{format ? format(value) : value.toFixed(2)}</output>
    </label>
  );
}
