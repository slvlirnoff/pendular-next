/** A row of buttons of which one is pressed. */
export function Seg<V extends string | number>({ label, value, options, onChange, className }: { label: string; value: V; options: { v: V; text: string }[]; onChange: (v: V) => void; className?: string }) {
  return (
    <div className={`seg${className ? ` ${className}` : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" aria-pressed={o.v === value} onClick={() => onChange(o.v)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}
