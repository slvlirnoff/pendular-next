/**
 * P1 (M1): one search box in the desk header. Ctrl K (or /) from any screen; finds people by
 * name, e-mail, employee id or plate, requests by id, and who parks on a space today. The result
 * line answers the call; Enter opens the first result, arrows move, Esc closes.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SearchResult } from '@pareto/parking/contract';
import { href, useApi, useI18n } from '@pareto/parking-ui';
import { say } from '../lib/person.js';
import { matchScreens, type MenuItem } from '../lib/menu.js';

type Row = { key: string; to: string; title: string; sub: string; tag?: string };

/** `screens`: the menu the role sees; Ctrl K also opens a screen by its name (N1). */
export function SearchBox({ screens = [] }: { screens?: MenuItem[] }) {
  const { client, user } = useApi();
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const [res, setRes] = useState<SearchResult | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // Ctrl K / Cmd K anywhere, "/" outside a field.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.closest('input, textarea, select, [contenteditable]') !== null);
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
        setOpen(true);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  // Close on a click outside, and when the page changes.
  useEffect(() => {
    const out = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    // A new page starts with an empty box (the result was opened).
    const nav = () => {
      setOpen(false);
      setQ('');
    };
    addEventListener('mousedown', out);
    addEventListener('hashchange', nav);
    return () => {
      removeEventListener('mousedown', out);
      removeEventListener('hashchange', nav);
    };
  }, []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setRes(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      client
        .call('GET /api/desk/search', { query: { q: text } })
        .then((r) => {
          if (live) {
            setRes(r);
            setAt(0);
          }
        })
        .catch(() => live && setRes({ q: text, people: [], requests: [], spaces: [] }));
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, client, user]);

  const groups = useMemo(() => {
    const screenRows: Row[] = matchScreens(screens, q, t).map((m) => ({ key: `n-${m.path}`, to: href(m.path), title: t(m.key), sub: '' }));
    const screenGroup = screenRows.length ? [{ title: t('d.b3.search.screens'), rows: screenRows }] : [];
    if (!res) return screenGroup;
    const people: Row[] = res.people.map((p) => ({
      key: `p-${p.employeeId}`,
      to: href('people', p.employeeId),
      title: `${p.name} · ${p.employeeId} · ${p.department}`,
      // Fleet manager: the line only repeats the department (no parking information for that role).
      sub: p.line.key === 'person.answer.basic' ? '' : say(t, lang, p.line),
      ...(p.matched === 'name' ? {} : { tag: `${t(`d.search.matched.${p.matched}`)}: ${p.matched === 'plate' ? p.plates.join(', ') : p.matched === 'email' ? p.email : p.employeeId}` }),
    }));
    const requests: Row[] = res.requests.map((r) => ({
      key: `r-${r.requestId}`,
      to: href('requests', r.requestId),
      title: `${r.requestId} · ${r.name} · ${r.offer.name[lang] ?? r.offer.name.fr}`,
      sub: say(t, lang, r.line),
    }));
    // R5 N-12: pool vehicles by plate or name open the vehicle page.
    const vehicles: Row[] = (res.vehicles ?? []).map((v) => ({
      key: `v-${v.vehicleId}`,
      to: href('fleet-vehicles', v.vehicleId),
      title: [v.name, v.plate, v.vehicleId].filter(Boolean).join(' · '),
      sub: v.status === 'retired' ? t('d.r5.retired') : '',
    }));
    const all = [
      { title: t('d.search.people'), rows: people },
      { title: t('d.r5.vehicles'), rows: vehicles },
      { title: t('d.search.requests'), rows: requests },
    ];
    // Named spaces are a todo (Cyprien, 10 Dec): the API's space matches are not listed.
    return [...all.filter((g) => g.rows.length), ...screenGroup];
  }, [res, t, lang, q, screens]);
  const flat = groups.flatMap((g) => g.rows);

  const go = (r: Row | undefined) => {
    if (!r) return;
    location.hash = r.to.slice(1);
    setOpen(false);
    input.current?.blur();
  };

  return (
    <div className="dk-search" ref={box}>
      <input
        ref={input}
        className="dk-input dk-search-input"
        type="search"
        role="combobox"
        aria-expanded={open && !!res}
        aria-controls="dk-search-results"
        aria-label={t('d.search.label')}
        placeholder={`⌕ ${t('d.search.placeholder')} · Ctrl K`}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            input.current?.blur();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAt((a) => Math.min(flat.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAt((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(flat[at]);
          }
        }}
      />
      {open && q.trim().length >= 2 && (res || flat.length) ? (
        <div className="dk-search-pop pd-card" id="dk-search-results" role="listbox">
          {flat.length === 0 ? (
            <div className="pd-k" style={{ padding: 8 }}>
              <div style={{ fontWeight: 600, color: 'var(--text)' }}>{t('d.search.none', { q: q.trim() })}</div>
              {t('d.search.hint')}
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.title}>
                <div className="pd-k dk-search-group">{g.title}</div>
                {g.rows.map((r) => {
                  const i = flat.indexOf(r);
                  return (
                    <a key={r.key} href={r.to} role="option" aria-selected={i === at} className="dk-search-row" onMouseEnter={() => setAt(i)} onClick={() => setOpen(false)}>
                      <span style={{ fontWeight: 600 }}>{r.title}</span>
                      {r.tag ? <span className="pd-pill" style={{ marginLeft: 6 }}>{r.tag}</span> : null}
                      <span className="pd-k" style={{ display: 'block' }}>
                          {r.sub}
                      </span>
                    </a>
                  );
                })}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
