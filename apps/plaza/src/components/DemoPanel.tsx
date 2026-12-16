/**
 * Behind the scenes, on the demo dashboard (pages/Demo.tsx): the partners' panel (custom element
 * <plaza-demo-panel> served by the partners' hub, apps/partners). Without the hub, Plaza shows its own timeline.
 */
import { createElement, useEffect, useState } from 'react';
import { useApp } from '../App';
import { hm } from '../format';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'plaza-demo-panel': { basket?: string; hub?: string; 'plaza-events'?: string; lang?: string };
    }
  }
}

let loading: Promise<boolean> | null = null;
function loadPanel(hub: string): Promise<boolean> {
  if (customElements.get('plaza-demo-panel')) return Promise.resolve(true);
  loading ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.type = 'module';
    s.src = `${hub.replace(/\/$/, '')}/panel.js`;
    s.onload = () => void customElements.whenDefined('plaza-demo-panel').then(() => resolve(true));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
    setTimeout(() => resolve(!!customElements.get('plaza-demo-panel')), 4000);
  });
  return loading;
}

interface Line { id: string; ts: string; partner: string; summary: string; method?: string; path?: string; status?: number }

function Fallback({ basket }: { basket: string | null }) {
  const { t } = useApp();
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    setLines([]);
    if (!basket) return;
    const es = new EventSource(`/api/demo/events?basket=${encodeURIComponent(basket)}`);
    es.onmessage = (m) => {
      try {
        const e = JSON.parse(m.data) as Line;
        setLines((x) => (x.some((y) => y.id === e.id) ? x : [...x, e]));
      } catch {
        /* ping */
      }
    };
    return () => es.close();
  }, [basket]);
  return (
    <div className="panel-fallback">
      <div className="spread">
        <h2>{t('demoShow')}</h2>
        {basket && <span className="chip">{basket}</span>}
      </div>
      {basket ? (
        <ol>
          {lines.map((l) => (
            <li key={l.id}>
              <span className="tab subtle">{hm(l.ts)}</span>
              <b>{l.partner === 'plaza' ? 'Plaza' : l.partner}</b>
              <span>{l.summary}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">{t('demoStart')}</p>
      )}
    </div>
  );
}

export function DemoPanel({ basket }: { basket: string | null }) {
  const { config, lang } = useApp();
  const hub = config?.partners.hub;
  const [ready, setReady] = useState<boolean | null>(hub ? null : false);
  useEffect(() => {
    if (!hub) return setReady(false);
    let live = true;
    void loadPanel(hub).then((ok) => live && setReady(ok));
    return () => {
      live = false;
    };
  }, [hub]);
  if (ready && hub) {
    return createElement('plaza-demo-panel', { ...(basket ? { basket } : {}), hub, 'plaza-events': `${location.origin}/api/demo/events`, lang });
  }
  return <Fallback basket={basket} />;
}
