import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface TipApi {
  show: (content: ReactNode, x: number, y: number) => void;
  hide: () => void;
}
const Ctx = createContext<TipApi>({ show: () => undefined, hide: () => undefined });
export const useTip = (): TipApi => useContext(Ctx);

/** One floating box for the whole page: what is under the pointer, on the map or in a chart. */
export function TipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ content: ReactNode; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const show = useCallback((content: ReactNode, x: number, y: number) => setTip({ content, x, y }), []);
  const hide = useCallback(() => setTip(null), []);
  const api = useMemo(() => ({ show, hide }), [show, hide]);
  // Beside the pointer, kept inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = tip.x + 14 + w > window.innerWidth - 8 ? tip.x - 14 - w : tip.x + 14;
    const top = Math.min(window.innerHeight - h - 8, Math.max(8, tip.y + 14));
    el.style.left = `${Math.max(8, left)}px`;
    el.style.top = `${top}px`;
  }, [tip]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div ref={box} className="tip" role="status" hidden={!tip}>
        {tip?.content}
      </div>
    </Ctx.Provider>
  );
}

/** A line of a tip: a pictogram, then what it says. */
export function TipRow({ icon, label, children }: { icon: string; label: string; children: ReactNode }) {
  return (
    <div className="tip-row">
      <img src={`/icons/sbb/${icon}.svg`} alt={label} title={label} width={18} height={18} />
      <span>{children}</span>
    </div>
  );
}
