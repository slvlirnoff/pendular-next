/**
 * Behind the scenes: the partners' panel (custom element <plaza-demo-panel> served by the partners' hub,
 * apps/partners) beside the shop. Without the hub, Plaza shows its own timeline and the reset button.
 */
import { createElement, useEffect, useState } from 'react';
import { api } from '../api';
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
  const { t, config } = useApp();
  const [lines, setLines] = useState<Line[]>([]);
  const [done, setDone] = useState(false);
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
  const p = config?.partners ?? {};
  const consoles: [string, string | undefined][] = [['SwissPass', p.swisspass], ['Stripe', p.stripe], ['SBB SMAPI', p.smapi], ['myBuxi', p.ondemand]];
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
      <div className="stack-8">
        <span className="lbl">{t('demoConsoles')}</span>
        <div className="row">
          {consoles.filter(([, u]) => u).map(([n, u]) => (
            <a key={n} href={u} target="_blank" rel="noreferrer">{n}</a>
          ))}
          {p.mail && <a href={p.mail} target="_blank" rel="noreferrer">{t('demoInbox')}</a>}
        </div>
      </div>
      <button
        type="button"
        className="cta2 cta-s"
        onClick={() =>
          void api.reset().then(() => {
            setDone(true);
            sessionStorage.clear();
            location.href = '/';
          })
        }
      >
        {done ? t('demoResetDone') : t('demoReset')}
      </button>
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
