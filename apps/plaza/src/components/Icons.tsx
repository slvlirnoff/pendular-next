/** Small line icons for basket and order lines: train, shuttle (van), pass. 20 px, current colour. */
const P = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export function SegIcon({ kind }: { kind: 'train' | 'od' | 'pass' }) {
  if (kind === 'train') {
    return (
      <svg {...P}>
        <rect x="5" y="3" width="14" height="14" rx="3" />
        <path d="M5 11h14M9 21l1.5-4M15 21l-1.5-4" />
        <circle cx="9" cy="14" r=".6" fill="currentColor" />
        <circle cx="15" cy="14" r=".6" fill="currentColor" />
      </svg>
    );
  }
  if (kind === 'pass') {
    return (
      <svg {...P}>
        <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4Z" />
        <path d="M10 5v12" strokeDasharray="2 2" />
      </svg>
    );
  }
  return (
    <svg {...P}>
      <path d="M3 16V8a2 2 0 0 1 2-2h9l4 4h1a2 2 0 0 1 2 2v4h-2" />
      <path d="M3 16h2M10 16h4M3 10h11" />
      <circle cx="7.5" cy="16.5" r="2" />
      <circle cx="16.5" cy="16.5" r="2" />
    </svg>
  );
}
