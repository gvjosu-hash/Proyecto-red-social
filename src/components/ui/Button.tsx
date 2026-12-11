import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'active';
  icon?: ReactNode;
}

export function Button({ variant = 'default', icon, className = '', children, ...rest }: ButtonProps) {
  const styles = {
    default: 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border-white/10',
    primary: 'bg-sky-600 hover:bg-sky-500 text-white border-sky-400/30',
    ghost: 'bg-transparent hover:bg-white/5 text-neutral-300 border-transparent',
    active: 'bg-sky-600/20 text-sky-300 border-sky-500/50',
  }[variant];
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
