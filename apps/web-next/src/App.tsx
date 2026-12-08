import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CompareResult } from '@pareto/engine/types';
import { LeftOutList } from '@web/components/LeftOutList.js';
import { MethodPage } from '@web/components/MethodPage.js';
import { PlaceInput } from '@web/components/PlaceInput.js';
import { compareCommute } from '@web/lib/api.js';
import { groupKey, groupRoute, ticketGroups } from '@web/lib/groups.js';
import { fromQuery, toQuery, toRequest, type SearchState, searchStats } from '@web/lib/state.js';
import { page as countPage, seconds, track } from '@web/lib/track.js';
import { asBase, I18n, LANGS, translator, type K, type Lang } from './i18n/index.js';
import { families, familyOf, groupOf, type FamilyId, type SortKey } from './lib/families.js';
import { classicHref, langFromPath, pageFromPath, pageHref, type Page } from './lib/route.js';
import { answer } from './lib/verdict.js';
import { AnswerBlock } from './components/Answer.js';
import { Detail, type Tab } from './components/Detail.js';
import { Swap } from './components/Icons.js';
import { SharedBikeTip } from './components/SharedBikeTip.js';
import { Situation } from './components/Situation.js';
import { Start } from './components/Start.js';
import { WaysTable } from './components/WaysTable.js';

const EXAMPLES = [
  { label: 'Lucens → Lausanne', query: 'h=46.70777,6.84215,Lucens&w=46.51679,6.62909,Lausanne%2C%20gare&a=0700-0900&d=12345' },
  { label: 'Echallens → Lausanne-Flon', query: 'h=46.64120,6.63390,Echallens&w=46.52080,6.63030,Lausanne%2C%20Flon&a=0700-0900&d=12345' },
  { label: 'Lovatens → EPFL', query: 'h=46.69181,6.86419,Lovatens&w=46.52034,6.56847,EPFL%2C%20Ecublens&a=0700-0900&d=12345' },
];
const FAMILY_LABEL: Record<FamilyId, K> = { transit: 'cat.transit', bikeRide: 'cat.bikeRide', parkRide: 'fam.parkRide', active: 'cat.active', car: 'cat.car' };

type Status = 'idle' | 'loading' | 'done' | 'error';
/** A setting changed by hand (a number being typed) waits this long before the comparison runs again. */
const SETTLE_MS = 350;
/** The detail of a way is a page of its own below this width, and one step of history. */
const NARROW = '(max-width: 900px)';
const DETAIL_HASH = '#way';
const complete = (s: SearchState) => !!s.home && !!s.work && s.weekdays.length > 0;

/** True in a narrow window, and kept up to date when the window changes. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function App() {
  const [lang, setLang] = useState<Lang>(() => langFromPath(location.pathname));
  const t = useMemo(() => translator(lang), [lang]);
  const [page, setPage] = useState<Page>(() => pageFromPath(location.pathname));
  // What the form holds, and the search whose results are on screen.
  const [state, setState] = useState<SearchState>(() => fromQuery(location.search));
  const [searched, setSearched] = useState<SearchState | null>(null);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [selected, setSelected] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('cost');
  const [tab, setTab] = useState<Tab>('trip');
  const [detailOpen, setDetailOpen] = useState(() => location.hash === DETAIL_HASH);
  const abort = useRef<AbortController | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>();
  const lastQuery = useRef('');
  const shown = useRef<{ result: CompareResult; selected: string | null; places: string } | null>(null);
  const firstPage = useRef(true);
  const narrow = useNarrow();

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = page === 'method' ? `${t('method.title')} · Pareto` : 'Pareto';
    countPage();
  }, [lang, page, t]);

  // After a move between pages, focus goes to the new page's heading (not on first load).
  useEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [page]);

  const run = useCallback(
    (s: SearchState, record: 'push' | 'replace' | 'none') => {
      const req = toRequest(s);
      if (!req || !complete(s)) return;
      const query = toQuery(s);
      if (record !== 'none') history[record === 'push' ? 'pushState' : 'replaceState'](null, '', pageHref(langFromPath(location.pathname), 'search', query));
      lastQuery.current = query;
      clearTimeout(settle.current);
      abort.current?.abort();
      const ctl = (abort.current = new AbortController());
      setStatus('loading');
      const asked = performance.now();
      // The settings of the comparison, nothing of its places; `by`: what asked for it, the
      // form or a new place (search), a change of setting, or a link opened.
      const about = { ...searchStats(s), by: record === 'push' ? 'search' : record === 'replace' ? 'setting' : 'link' };
      compareCommute(req, ctl.signal)
        .then((r) => {
          const kind = (id?: string) => r.options.find((o) => o.id === id)?.kind;
          track('compare', { ...about, ok: true, wait: seconds(performance.now() - asked), options: r.options.length, cheapest: kind(r.verdict.cheapest), fastest: kind(r.verdict.fastest) });
          const places = `${query.split('&a=')[0]}`;
          const groups = ticketGroups(r.options);
          // A change of setting keeps the way that was open, when the new results still have it.
          const before = shown.current;
          const was = before && before.places === places ? before.result.options.find((o) => o.id === before.selected) : undefined;
          const kept = was && groups.find((g) => g.key === groupKey(was));
          // Otherwise the cheapest ticket opens on its best route (fewest changes, then fastest).
          const cheapest = groups.find((g) => g.routes.some((o) => o.id === r.verdict.cheapest));
          const next = (kept ?? cheapest)?.routes[0]?.id ?? r.verdict.cheapest ?? null;
          shown.current = { result: r, selected: next, places };
          setResult(r);
          setSearched(s);
          setSelected(next);
          setStatus('done');
        })
        .catch((e: unknown) => {
          if ((e as Error).name === 'AbortError') return;
          setStatus('error');
          track('compare', { ...about, ok: false, wait: seconds(performance.now() - asked) });
        });
    },
    [],
  );

  // A shared or bookmarked link runs its search on load; back/forward restores a search.
  useEffect(() => {
    const initial = pageFromPath(location.pathname) === 'search' ? fromQuery(location.search) : null;
    if (initial && complete(initial)) run(initial, 'none');
    const onPop = () => {
      const p = pageFromPath(location.pathname);
      setLang(langFromPath(location.pathname));
      setPage(p);
      setDetailOpen(location.hash === DETAIL_HASH);
      if (p !== 'search') return;
      const s = fromQuery(location.search);
      setState(s);
      if (!complete(s)) {
        // Back to the first page.
        abort.current?.abort();
        lastQuery.current = '';
        shown.current = null;
        setResult(null);
        setSearched(null);
        setStatus('idle');
      } else if (toQuery(s) !== lastQuery.current) run(s, 'none');
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, [run]);

  const started = status !== 'idle';
  /** A change in the header or in a panel: the comparison follows by itself. */
  const update = (next: SearchState, what: 'place' | 'setting') => {
    setState(next);
    if (!started || !complete(next)) return;
    clearTimeout(settle.current);
    if (what === 'place') run(next, 'push');
    else settle.current = setTimeout(() => run(next, 'replace'), SETTLE_MS);
  };

  const switchLang = (l: Lang) => {
    track('lang', { to: l });
    setLang(l);
    history.replaceState(null, '', `${pageHref(l, page, location.search.slice(1))}${location.hash}`);
  };
  const searchHref = pageHref(lang, 'search', searched ? toQuery(searched) : '');
  const go = (to: Page) => {
    if (to === page) return;
    history.pushState(null, '', to === 'method' ? pageHref(lang, 'method') : searchHref);
    setPage(to);
    setDetailOpen(false);
  };
  const plain = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0);
  const link = (to: Page) => (e: React.MouseEvent) => {
    if (!plain(e)) return;
    e.preventDefault();
    go(to);
  };
  /** The wordmark leads back to the first page, with the form as it is. */
  const restart = (e: React.MouseEvent) => {
    if (!plain(e)) return;
    e.preventDefault();
    abort.current?.abort();
    clearTimeout(settle.current);
    history.pushState(null, '', pageHref(lang, 'search'));
    lastQuery.current = '';
    shown.current = null;
    setPage('search');
    setResult(null);
    setSearched(null);
    setStatus('idle');
    setDetailOpen(false);
  };

  const fams = useMemo(() => (result ? families(result.options, sort) : []), [result, sort]);
  const verdict = useMemo(() => (result ? answer(result) : null), [result]);
  const group = groupOf(fams, selected);

  /** Choosing a line shows its way beside the table; on a phone it opens as a page of its own. */
  const select = (id: string) => {
    track('option_open', { kind: result?.options.find((o) => o.id === id)?.kind, sort });
    setSelected(id);
    if (shown.current) shown.current.selected = id;
    if (!narrow) return;
    if (location.hash !== DETAIL_HASH) history.pushState(null, '', `${location.pathname}${location.search}${DETAIL_HASH}`);
    setDetailOpen(true);
    scrollTo({ top: 0 });
    requestAnimationFrame(() => document.getElementById('detail-h')?.focus({ preventScroll: true }));
  };
  const closeDetail = () => (location.hash === DETAIL_HASH ? history.back() : setDetailOpen(false));

  const stamp = result?.stamp;
  // The search stays in the header with its results; a way open as a page of its own has the header to itself.
  const search = started && page === 'search' && !(narrow && detailOpen && group);
  const hasResults = status !== 'error' && !!result && !!searched?.home && !!searched.work && result.options.length > 0;
  const query = searched ? toQuery(searched) : '';
  return (
    <I18n.Provider value={{ lang, t: asBase(t) }}>
      <a className="skip-link" href="#main">
        {t('a11y.skip')}
      </a>
      <header className={search ? 'site-head has-search' : 'site-head'}>
        <div className="head-row">
          <a className="wordmark" href={pageHref(lang, 'search')} onClick={restart}>
            Pareto
          </a>
          {search && (
            <form className="head-search" role="search" onSubmit={(e) => e.preventDefault()}>
              <PlaceInput label={t('form.home')} value={state.home} onChange={(p) => update({ ...state, home: p }, 'place')} />
              <button type="button" className="icon-button" aria-label={t('form.swap')} title={t('form.swap')} onClick={() => update({ ...state, home: state.work, work: state.home }, 'place')}>
                <Swap />
              </button>
              <PlaceInput label={t('form.work')} value={state.work} onChange={(p) => update({ ...state, work: p }, 'place')} />
            </form>
          )}
          <nav className="head-nav">
            <a href={pageHref(lang, 'method')} onClick={link('method')} aria-current={page === 'method' ? 'page' : undefined}>
              {t('method.title')}
            </a>
            <span className="langs" role="group" aria-label={t('nav.lang')}>
              {LANGS.map((l) => (
                <button key={l} type="button" lang={l} aria-pressed={l === lang} onClick={() => switchLang(l)}>
                  {l.toUpperCase()}
                </button>
              ))}
            </span>
          </nav>
        </div>
        {search && (
          <div className="head-row">
            <Situation label={t('next.situation')} state={state} onChange={(s) => update(s, 'setting')} />
          </div>
        )}
      </header>

      <main id="main" tabIndex={-1}>
        {page === 'method' ? (
          <MethodPage searchHref={searchHref} onBack={() => go('search')} />
        ) : !started ? (
          <Start state={state} onChange={setState} onSubmit={() => run(state, 'push')} examples={EXAMPLES.map((e) => ({ label: e.label, href: pageHref(lang, 'search', e.query) }))} />
        ) : (
          <>
            <div role="status" aria-live="polite" aria-atomic="true">
              {status === 'loading' && !result && <p className="hint is-busy">{t('state.loading')}</p>}
              {status === 'loading' && result && <p className="sr-only">{t('state.loading')}</p>}
              {status === 'error' && (
                <p className="hint is-error" role="alert">
                  {t('state.error')}{' '}
                  <button type="button" className="link-button" onClick={() => run(state, 'none')}>
                    {t('state.retry')}
                  </button>
                </p>
              )}
              {status === 'done' && result && result.options.length === 0 && <p className="hint">{t('state.none')}</p>}
              {status === 'done' && result && result.options.length > 0 && <p className="sr-only">{t('state.found', { n: result.options.length })}</p>}
            </div>

            {hasResults && (
              <div className={status === 'loading' ? 'results is-stale' : 'results'} aria-busy={status === 'loading'}>
                {/* In a narrow window the table and the way in full take turns. */}
                {!(narrow && detailOpen && group) && (
                <div className="results-main">
                  {verdict && <AnswerBlock answer={verdict} />}
                  <WaysTable families={fams} sort={sort} onSort={(k) => {
                    track('sort', { by: k });
                    setSort(k);
                  }} selected={selected} onSelect={select} car={stamp?.car} />
                  {result!.sharedBike && <SharedBikeTip bike={result!.sharedBike} against={result!.options.find((o) => o.id === result!.sharedBike!.against?.optionId)} />}
                  <LeftOutList items={result!.leftOut} />
                  {stamp && (
                    <p className="footnote">
                      {t('method.trips', { trips: stamp.tripsPerYear, days: stamp.workingDaysPerYear })}{' '}
                      <a href={pageHref(lang, 'method')} onClick={link('method')}>
                        {t('method.link')}
                      </a>
                    </p>
                  )}
                </div>
                )}
                {group && (!narrow || detailOpen) && (
                  <Detail
                    result={result!}
                    group={group}
                    shown={groupRoute(group, selected)}
                    family={{ id: familyOf(group), label: FAMILY_LABEL[familyOf(group)] }}
                    home={searched!.home!}
                    work={searched!.work!}
                    arrival={{ from: searched!.from, to: searched!.to }}
                    daysSearched={searched!.weekdays.length}
                    tab={tab}
                    onTab={(k) => {
                      if (k !== tab) track('tab', { to: k });
                      setTab(k);
                    }}
                    onBack={closeDetail}
                  />
                )}
              </div>
            )}
          </>
        )}
      </main>

      <footer className="site-foot">
        <p>{t('app.estimate')}</p>
        <p>
          <a href={pageHref(lang, 'method')} onClick={link('method')}>
            {t('method.title')}
          </a>
          {' · '}
          <a href={classicHref(lang, query)} onClick={() => track('to_classic')}>{t('next.classic')}</a>
        </p>
        <p>{t('credits')}</p>
        <p>{t('privacy')}</p>
      </footer>
    </I18n.Provider>
  );
}
