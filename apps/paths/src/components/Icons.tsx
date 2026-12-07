/** Line glyphs for the controls; the pictograms of vehicles and lines are SBB's (see LineBadge). */
const base = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const Search = () => (
  <svg {...base}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </svg>
);
export const Close = () => (
  <svg {...base}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const Locate = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="6" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5" />
  </svg>
);
export const Swap = () => (
  <svg {...base}>
    <path d="M8 4v15M4.5 15.5 8 19l3.5-3.5M16 20V5M12.5 8.5 16 5l3.5 3.5" />
  </svg>
);
export const Clock = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
export const Sliders = () => (
  <svg {...base}>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </svg>
);
export const Back = () => (
  <svg {...base}>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </svg>
);
export const Forward = () => (
  <svg {...base}>
    <path d="M9.5 5.5 16 12l-6.5 6.5" />
  </svg>
);
export const Down = () => (
  <svg {...base} width={16} height={16}>
    <path d="M5.5 9.5 12 16l6.5-6.5" />
  </svg>
);
export const Share = () => (
  <svg {...base}>
    <path d="M12 15V4M8 7.5 12 3.5l4 4M5 12.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6.5" />
  </svg>
);
export const Warning = () => (
  <svg {...base} width={18} height={18}>
    <path d="M12 4 2.8 19.5h18.4L12 4Z" />
    <path d="M12 10v4.5M12 17.2v.1" />
  </svg>
);
/** Real time, and on time: a signal, as of a live feed. */
export const LiveSignal = () => (
  <svg width={13} height={13} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
    <circle cx="3.2" cy="12.8" r="1.6" fill="currentColor" stroke="none" />
    <path d="M2.6 8.2a5.2 5.2 0 0 1 5.2 5.2" />
    <path d="M2.6 3.6a9.8 9.8 0 0 1 9.8 9.8" />
  </svg>
);
/** Where a trip starts: a ring. */
export const FromDot = () => (
  <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="5" fill="#fff" stroke="currentColor" strokeWidth="2.5" />
  </svg>
);
/** Where it ends: a pin. */
export const ToPin = () => (
  <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 15s5-4.6 5-8.6A5 5 0 0 0 3 6.4C3 10.400 8 15 8 15Z" fill="currentColor" />
    <circle cx="8" cy="6.4" r="1.8" fill="#fff" />
  </svg>
);
