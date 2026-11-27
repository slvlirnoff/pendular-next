/** Small line glyphs for controls; the pictograms of vehicles and lines are SBB's (see LegBadge). */
const base = { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const ChevronDown = () => (
  <svg {...base}>
    <path d="M2.5 4.5 6 8l3.5-3.5" />
  </svg>
);
export const ChevronLeft = () => (
  <svg {...base}>
    <path d="M7.5 2.5 4 6l3.5 3.5" />
  </svg>
);
export const ChevronRight = () => (
  <svg {...base}>
    <path d="M4.5 2.5 8 6l-3.5 3.5" />
  </svg>
);
export const ArrowDown = () => (
  <svg {...base}>
    <path d="M6 2.5v7M3 6.5l3 3 3-3" />
  </svg>
);
export const Swap = () => (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" />
  </svg>
);
