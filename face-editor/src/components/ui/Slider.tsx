interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  /** degradado CSS para la pista (p. ej. temperatura frío→cálido) */
  track?: string;
  disabled?: boolean;
}

/** Slider compacto estilo editor. Doble clic en la etiqueta = restablecer. */
export function Slider({ label, value, min, max, step = 1, defaultValue, onChange, format, track, disabled }: SliderProps) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className={`group space-y-1 ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
      <div className="flex items-center justify-between text-[11px]">
        <span
          className="cursor-default select-none text-neutral-400"
          title={defaultValue !== undefined ? 'Doble clic para restablecer' : undefined}
          onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
        >
          {label}
        </span>
        <input
          type="number"
          className="w-14 rounded bg-transparent px-1 text-right tabular-nums text-neutral-200 outline-none focus:bg-neutral-800"
          value={Number.isInteger(step) ? Math.round(value) : value.toFixed(2)}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (!Number.isNaN(v)) onChange(Math.min(max, Math.max(min, v)));
          }}
        />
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
          background:
            track ?? `linear-gradient(to right, #0ea5e9 0%, #0ea5e9 ${pct}%, #3f3f46 ${pct}%, #3f3f46 100%)`,
        }}
        aria-label={label}
        title={format ? format(value) : undefined}
      />
    </div>
  );
}
