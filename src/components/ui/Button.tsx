import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'active';
  icon?: ReactNode;
}

export function Button({ variant = 'default', icon, className = '', children, ...rest }: ButtonProps) {
  const styles = {
    default: 'bg-white/[0.06] hover:bg-white/10 text-zinc-200',
    primary: 'bg-sky-500 hover:bg-sky-400 text-white shadow-sm shadow-sky-500/20',
    ghost: 'bg-transparent hover:bg-white/[0.06] text-zinc-300',
    active: 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-400/40',
  }[variant];
  return (
    <button
      className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors active:scale-[0.98] disabled:pointer-events-none disabled:opacity-35 ${styles} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
