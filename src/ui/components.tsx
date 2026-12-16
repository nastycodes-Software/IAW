import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { IconLoader } from './icons';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'xs' | 'sm' | 'md';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg hover:brightness-[0.92] active:brightness-[0.85]',
  secondary: 'bg-fg text-bg hover:bg-fg/85',
  ghost: 'text-muted hover:text-fg hover:bg-fg/[0.06]',
  danger: 'bg-danger text-accent-fg hover:brightness-[0.92]',
  outline: 'border border-line-strong text-fg hover:border-fg hover:bg-fg/[0.04]',
};
const SIZES: Record<Size, string> = {
  xs: 'h-6 px-2.5 gap-1',
  sm: 'h-7 px-3 gap-1.5',
  md: 'h-9 px-5 gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={cx(
        'iaw-focus iaw-label inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-full transition-[background-color,border-color,filter,color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-40',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading ? <IconLoader className="animate-spin" size={size === 'md' ? 16 : 14} /> : icon}
      {children}
    </button>
  );
});

export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function IconButton({ label, size = 'sm', variant = 'ghost', className, children, ...rest }, ref) {
  const dim = size === 'xs' ? 'h-6 w-6' : size === 'sm' ? 'h-7 w-7' : 'h-9 w-9';
  return (
    <Button ref={ref} aria-label={label} title={label} variant={variant} size={size} className={cx(dim, '!px-0', className)} {...rest}>
      {children}
    </Button>
  );
});

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cx(
        'iaw-focus h-9 w-full rounded-md border border-line-strong bg-transparent px-3 text-sm text-fg placeholder:text-subtle transition-colors hover:border-fg/50 focus:border-accent disabled:opacity-60',
        className,
      )}
      {...rest}
    />
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      className={cx('iaw-focus iaw-scroll w-full resize-y rounded-md border border-line-strong bg-transparent px-3 py-2 text-sm text-fg placeholder:text-subtle transition-colors hover:border-fg/50 focus:border-accent', className)}
      {...rest}
    />
  );
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx('iaw-focus h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-sm text-fg transition-colors hover:border-fg/50 focus:border-accent', className)} {...rest}>
      {children}
    </select>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'iaw-focus relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-fg/20',
      )}
    >
      <span className={cx('inline-block h-4 w-4 rounded-full bg-accent-fg transition-transform duration-200 ease-spring', checked ? 'translate-x-[18px]' : 'translate-x-[2px]')} />
    </button>
  );
}

type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info';
const TONES: Record<Tone, string> = {
  neutral: 'border-line-strong text-muted',
  accent: 'border-accent/40 bg-accent/10 text-accent',
  success: 'border-success/40 bg-success/10 text-success',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  danger: 'border-danger/40 bg-danger/10 text-danger',
  info: 'border-info/40 bg-info/10 text-info',
};

export function Badge({ tone = 'neutral', children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cx('inline-flex h-5 items-center gap-1 rounded-full border px-2 font-mono text-[10px] font-medium uppercase tracking-wide', TONES[tone], className)}>{children}</span>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong px-1 font-mono text-2xs font-medium text-muted">{children}</kbd>;
}

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return <IconLoader size={size} className={cx('animate-spin text-accent', className)} />;
}

export function Field({ label, hint, children, htmlFor }: { label: ReactNode; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="iaw-label text-muted">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-subtle">{hint}</p>}
    </div>
  );
}

export function Row({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <div className="text-sm font-medium text-fg">{title}</div>
        {description && <div className="mt-0.5 text-xs text-subtle">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-full border border-line-strong p-0.5" id={id}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'iaw-focus iaw-label h-7 rounded-full px-3.5 transition-colors',
            value === o.value ? 'bg-fg text-bg' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-lg border border-line bg-surface', className)}>{children}</div>;
}
