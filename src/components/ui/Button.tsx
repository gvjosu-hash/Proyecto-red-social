import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'active';
  icon?: ReactNode;
}

export function Button({ variant = 'default', icon, className = '', children, ...rest }: ButtonProps) {
  const styles = {
    default: 'bg-white/[0.05] hover:bg-white/[0.09] text-zinc-200 ring-1 ring-inset ring-white/[0.06]',
    primary: 'btn-brand text-white',
    ghost: 'bg-transparent hover:bg-white/[0.06] text-zinc-300',
    active: 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-400/40',
  }[variant];
  return (
    <button
      className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-all active:scale-[0.98] disabled:pointer-events-none disabled:opacity-35 ${styles} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
