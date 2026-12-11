interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  onChange: (v: number) => void;
  /** degradado CSS para la pista (p. ej. temperatura frío→cálido) */
  track?: string;
  disabled?: boolean;
  unit?: string;
}

/** Slider compacto. Doble clic/toque en la etiqueta = restablecer. */
export function Slider({ label, value, min, max, step = 1, defaultValue, onChange, track, disabled, unit }: SliderProps) {
  const pct = ((value - min) / (max - min)) * 100;
  const changed = defaultValue !== undefined && Math.abs(value - defaultValue) > 1e-6;
  const shown = Number.isInteger(step) ? Math.round(value) : value.toFixed(2);
  return (
    <div className={`space-y-1.5 ${disabled ? 'pointer-events-none opacity-35' : ''}`}>
      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          className={`select-none text-left ${changed ? 'text-zinc-200' : 'text-zinc-400'}`}
          title={defaultValue !== undefined ? 'Doble clic para restablecer' : undefined}
          onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
        >
          {label}
        </button>
        <span className="flex items-center gap-1.5">
          {changed && (
            <button type="button" className="text-[10px] text-zinc-500 hover:text-sky-300" onClick={() => onChange(defaultValue!)}>
              ↺
            </button>
          )}
          <input
            type="number"
            inputMode="decimal"
            className="w-12 rounded bg-transparent text-right tabular-nums text-zinc-300 outline-none focus:bg-white/5"
            value={shown}
            min={min}
            max={max}
            step={step}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) onChange(Math.min(max, Math.max(min, v)));
            }}
          />
          {unit && <span className="-ml-1 text-zinc-500">{unit}</span>}
        </span>
      </div>
      <input
        type="range"
        className="editor-range w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        style={{
          background: track ?? `linear-gradient(to right, var(--color-sky-500) 0%, var(--color-sky-400) ${pct}%, var(--color-zinc-700) ${pct}%, var(--color-zinc-700) 100%)`,
        }}
        aria-label={label}
      />
    </div>
  );
}
