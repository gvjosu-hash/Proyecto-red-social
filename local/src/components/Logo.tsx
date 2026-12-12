// Logotipo de Mueca: una cara con media sonrisa torcida.
export function LogoMark({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="mueca-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff6a4d" />
          <stop offset="1" stopColor="#ffc457" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill="url(#mueca-g)" />
      <circle cx="17" cy="19" r="3.2" fill="#100e0d" />
      <path d="M28 18.5h6" stroke="#100e0d" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M14 30c4 4.5 13 5.5 20-2" fill="none" stroke="#100e0d" strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  );
}
