import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FIELD_MAX_MIN, type Field, type FieldRequest } from '@pareto/reach/types';
import { streamField } from './lib/api.js';
import { cellIndex, placeOnField } from './lib/dataset.js';
import { parkRows } from './lib/figures.js';
import type { GridFrame } from './lib/hectareLayer.js';
import { PALETTE, rgba } from './lib/palette.js';
import { CLASSES, DIM_LAYER, FAINT, OTHER, SEL, WAYS, band, count, layerSwatches, limitOf, sliced, waysOf, type Dim, type Layer, type Slices, type Weight } from './lib/stats.js';
import { readLang, readSetup, readSlices, readView, writeUrl } from './lib/url.js';
import { I18n, LANGS, low, words, type Key, type Lang } from './i18n/index.js';
import { CellTip } from './components/CellTip.js';
import { ParkTip } from './components/Charts.js';
import { Computing, type Progress } from './components/Computing.js';
import { Legend } from './components/Legend.js';
import { MapView, type Hover, type MapHandle, type Shot } from './components/MapView.js';
import { TONE2, zoneShapes, type ZoneShapes } from './lib/zoneMap.js';
import { OwnDialog, type OwnData } from './components/OwnData.js';
import { Panel } from './components/Panel.js';
import { Seg } from './components/Seg.js';
import { Setup, type SetupValue } from './components/Setup.js';
import { SliceChips } from './components/Slices.js';
import { TipProvider, useTip } from './components/Tip.js';
import { page as countPage, range, seconds, track, trackSettled } from '@web/lib/track.js';

// The report and the workbook are read when asked for.
const Report = lazy(() => import('./components/Report.js').then((m) => ({ default: m.Report })));

type Phase = 'setup' | 'computing' | 'result';
/** The map layers, by what they are about: one button per group, and its layers beside it. */
const GROUPS: { id: 'best' | 'pt' | 'park' | 'car' | 'active'; layers: Layer[] }[] = [
  { id: 'best', layers: ['best'] },
  { id: 'pt', layers: ['time', 'zones', 'zones2', 'ratio'] },
  { id: 'park', layers: ['rail', 'ride'] },
  { id: 'car', layers: ['car'] },
  { id: 'active', layers: ['walk', 'bike', 'ebike'] },
];

/** The colours of the map classes of a layer: 0 outside the count, then its classes, OTHER set apart, FAINT where nothing is counted. */
function mapPalette(layer: Layer, alpha = 1): [number, number, number, number][] {
  const out: [number, number, number, number][] = Array.from({ length: CLASSES + 8 }, () => [0, 0, 0, 0]);
  layerSwatches(layer).forEach((s, i) => (out[i] = rgba(s, alpha)));
  out[SEL] = rgba('cell-sel', alpha);
  out[OTHER] = rgba('cell-dim', 0.5 * alpha);
  out[FAINT] = rgba('cell-base', 0.45 * alpha);
  // The fare zones: each colour in a second tone too (lib/zoneMap.ts), lighter, or darker for the light ones.
  if (layer === 'zones' || layer === 'zones2') {
    layerSwatches(layer).forEach((sw, k) => {
      if (k === 0) return;
      const h = PALETTE[sw];
      const rgb = [1, 3, 5].map((j) => parseInt(h.slice(j, j + 2), 16) / 255);
      const light = 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]! > 0.45;
      const [r, g, b] = rgb.map((v) => (light ? v * 0.78 : v + (1 - v) * 0.38));
      out[TONE2 + k] = [r! * alpha, g! * alpha, b! * alpha, alpha];
    });
  }
  return out;
}

/** Hands a file made in the page to the browser, to be saved. */
function save(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

/** A name fit for a file: "CHUV, Lausanne" as "chuv-lausanne". */
const slug = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'site';

/** The classes of the map with the zones of `zones.second` in the second tone of their colour. */
function toned(cls: Uint8Array, zones: ZoneShapes | null, ids: Uint16Array): Uint8Array {
  if (!zones || zones.second.size === 0) return cls;
  const out = cls.slice();
  for (let i = 0; i < out.length; i++) if (out[i]! >= 1 && out[i]! <= 8 && zones.second.has(ids[i]!)) out[i] = TONE2 + out[i]!;
  return out;
}

export function App() {
  const [lang, setLang] = useState<Lang>(readLang);
  const w = useMemo(() => words(lang), [lang]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <I18n value={w}>
      <TipProvider>
        <Page
          lang={lang}
          onLang={(l) => {
            track('lang', { to: l });
            setLang(l);
          }}
        />
      </TipProvider>
    </I18n>
  );
}

function Page({ lang, onLang }: { lang: Lang; onLang: (l: Lang) => void }) {
  const w = useMemo(() => words(lang), [lang]);
  const { t } = w;
  const tip = useTip();
  const map = useRef<MapHandle>(null);
  const [setup, setSetup] = useState<SetupValue>(readSetup);
  const [phase, setPhase] = useState<Phase>('setup');
  const [progress, setProgress] = useState<Progress>({});
  const [error, setError] = useState<Key | null>(null);
  const [field, setField] = useState<Field | null>(null);
  const [{ view: asked, weight }, setViewState] = useState(readView);
  // Without fare zones at the site there is no zone layer.
  const view = useMemo(() => ((asked.layer === 'zones' && field && !field.meta.zones) || (asked.layer === 'zones2' && field && !field.meta.zones2) ? { ...asked, layer: 'time' as const } : asked), [asked, field]);
  const [own, setOwn] = useState<OwnData | null>(null);
  const [uploading, setUploading] = useState(false);
  // The selection made in the charts (and, for car parks, on the map): only its hectares are
  // counted and keep their colour. What no longer applies is left out: a way not counted, the
  // fare zones or the car parks of another site.
  const [askedSlices, setSlices] = useState<Slices>(readSlices);
  const slices = useMemo(() => {
    const out: Slices = {};
    if (!field) return out;
    const ways = waysOf(view);
    for (const d of Object.keys(askedSlices) as Dim[]) {
      const values = (askedSlices[d] ?? []).filter((x) => (d === 'best' ? ways.includes(WAYS[x]!) : d === 'zones' ? field.meta.zones != null : d === 'zones2' ? field.meta.zones2 != null : d === 'railPark' ? x < field.railParks.length : d === 'ridePark' ? x < field.rideParks.length : true));
      if (values.length > 0) out[d] = values;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedSlices, field, view.bikeOn, view.ebikeOn]);
  const run = useRef<{ abort: AbortController; timer: number; asked: number } | null>(null);

  const stop = useCallback(() => {
    if (!run.current) return;
    run.current.abort.abort();
    clearInterval(run.current.timer);
    run.current = null;
  }, []);

  const compute = useCallback(
    async (s: SetupValue, by: 'form' | 'link') => {
      if (!s.site) return setError('err.site');
      const span = Number(s.to.slice(0, 2)) * 60 + Number(s.to.slice(3)) - Number(s.from.slice(0, 2)) * 60 - Number(s.from.slice(3));
      if (!(span >= 15 && span <= 240)) return setError('err.window');
      stop();
      tip.hide();
      setError(null);
      setProgress({});
      setField(null);
      setPhase('computing');
      const m = map.current;
      m?.clearHectares();
      m?.setParks([], '#000000');
      m?.setOwn([]);
      m?.showSite(s.site, 10.2);

      // Hectares arrive in bursts, nearest first; they are put on the map a burst at a time, so
      // that the reach is seen growing outwards.
      const queue: { x: Uint16Array; y: Uint16Array; pt: Uint8Array }[] = [];
      const abort = new AbortController();
      const timer = window.setInterval(() => {
        const c = queue.shift();
        if (c) m?.addHectares(c.x, c.y, c.pt.map(band), true);
      }, 90);
      const mine = (run.current = { abort, timer, asked: performance.now() });
      // What was asked of the analysis, and its site: a work site is no private matter, and where
      // there is interest is worth knowing. Its place to about 100 m (three decimals): a hectare.
      const about = { dir: s.dir, day: s.day, window: `${s.from}-${s.to}`, by, site: s.site.name, siteKind: s.site.kind, at: `${s.site.lat.toFixed(3)},${s.site.lon.toFixed(3)}` };
      const req: FieldRequest = { lat: s.site.lat, lon: s.site.lon, dir: s.dir, day: s.day, from: s.from, to: s.to };
      let got: Field | null = null;
      let failed: Key | null = null;
      try {
        await streamField(
          req,
          (e) => {
            if (run.current !== mine) return;
            if (e.t === 'start') {
              m?.resetHectares({ e0: e.meta.e0, n0: e.meta.n0, cellM: e.meta.cellM, lat: e.meta.site.lat, lon: e.meta.site.lon });
              m?.setPalette(mapPalette('time'));
            } else if (e.t === 'progress') setProgress((p) => ({ ...p, [e.stage]: { done: e.done, total: e.total } }));
            else if (e.t === 'cells') queue.push(e);
            else if (e.t === 'field') got = e.field;
            else if (e.t === 'error') failed = e.message.startsWith('site') ? 'err.where' : e.message.startsWith('window') ? 'err.window' : e.message === 'server' ? 'err.server' : 'err.routing';
          },
          abort.signal,
        );
      } catch {
        if (abort.signal.aborted) return;
        failed = 'err.server';
      }
      if (run.current !== mine) return;
      clearInterval(timer);
      run.current = null;
      const wait = seconds(performance.now() - mine.asked);
      if (got) {
        const f = got as Field;
        track('field', { ...about, ok: true, wait, zones: f.meta.zones2 ? 2 : f.meta.zones ? 1 : 0, commuters: !!f.meta.commuters, railParks: f.railParks.length, rideParks: f.rideParks.length });
        setField(got);
        setPhase('result');
      } else {
        track('field', { ...about, ok: false, wait, error: (failed ?? 'err.routing').slice(4) });
        m?.clearHectares();
        setError(failed ?? 'err.routing');
        setPhase('setup');
      }
    },
    [stop, tip],
  );

  // An address that names a site is computed at once.
  useEffect(() => {
    if (setup.site) void compute(setup, 'link');
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    writeUrl(lang, phase === 'setup' ? null : setup, phase === 'result' ? view : undefined, weight, slices);
    countPage();
  }, [lang, phase, setup, view, weight, slices]);

  // --- The result: what is counted, the count, the map --------------------------------------------
  const index = useMemo(() => (field ? cellIndex(field) : null), [field]);
  const ownOn = useMemo(() => (field && index && own ? placeOnField(field, index, own.rows) : null), [field, index, own]);
  // A list not uploaded yet, or a site in no municipality with workers counted: working age.
  const counted: Weight = (weight === 'own' && !ownOn) || (weight === 'commuters' && field && !field.meta.commuters) ? 'wa' : weight;
  const result = useMemo(() => {
    if (!field) return null;
    const cls = new Uint8Array(field.n);
    return { cls, stats: count(field, counted === 'own' ? ownOn!.w : field[counted], view, cls, slices) };
  }, [field, counted, ownOn, view, slices]);
  const rows = useMemo(() => (field && result ? parkRows(field, result.stats) : null), [field, result]);
  // Behind the reader's own places, the hectares keep the classes of the people living there, paler.
  const backdrop = useMemo(() => {
    if (!field || counted !== 'own') return null;
    const cls = new Uint8Array(field.n);
    count(field, field.wa, view, cls, slices);
    return cls;
  }, [field, counted, view, slices]);

  const frame = useRef<GridFrame | null>(null);
  useEffect(() => {
    const m = map.current;
    if (!m || !field) return;
    frame.current = { e0: field.meta.e0, n0: field.meta.n0, cellM: field.meta.cellM, lat: field.meta.site.lat, lon: field.meta.site.lon };
    m.resetHectares(frame.current);
    m.addHectares(field.x, field.y, new Uint8Array(field.n).fill(FAINT), false);
    m.showSite(field.meta.site);
    m.recenter(field.meta.site);
  }, [field]);
  /** Puts a layer on the map: the classes of the hectares, its car parks, the reader's places. */
  const paint = (m: MapHandle, layer: Layer, cls: Uint8Array, back: Uint8Array | null): void => {
    if (!field || !rows) return;
    // On the layers of the fare zones, their borders and names, and every other zone of a colour in its second tone.
    const zones = layer === 'zones' || layer === 'zones2' ? zoneShapes(field, layer === 'zones2', cls) : null;
    m.setZones(zones);
    m.setPalette(mapPalette(layer, back ? 0.4 : 1));
    m.setClasses(back ?? toned(cls, zones, layer === 'zones2' ? field.zoneId2 : field.zoneId));
    // The car parks of the layer shown, sized by the people who gain through them.
    const list = layer === 'rail' ? rows.rail : layer === 'ride' ? rows.ride : [];
    m.setParks(
      list.map((x, i) => ({ index: i, lat: x.park.lat, lon: x.park.lon, people: x.car + x.pt })).filter((p) => p.people > 0),
      PALETTE[layer === 'rail' ? 'a1' : 'k1'],
      (layer === 'rail' ? slices.railPark : slices.ridePark) ?? [],
    );
    // The reader's own places, in the colour of their hectare; with a selection, only those in it.
    const sw = layerSwatches(layer);
    const cut = sliced(slices);
    m.setOwn(
      counted === 'own' && own && ownOn
        ? own.rows.flatMap((p, r) => {
            const cell = ownOn.cell[r]!;
            return !p.at || cell < 0 || (cut && cls[cell] === FAINT) ? [] : [{ lat: p.at.lat, lon: p.at.lon, color: PALETTE[cls[cell] === SEL ? 'cell-sel' : (sw[cls[cell]!] ?? 'cell-dim')] }];
          })
        : [],
    );
  };
  useEffect(() => {
    const m = map.current;
    if (!m || !field || !result || !rows) return;
    paint(m, view.layer, result.cls, backdrop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, result, rows, backdrop, view.layer, counted, own, ownOn, slices]);

  // --- The exports: a workbook of the figures, a report to print --------------------------------
  const [writing, setWriting] = useState<number | null>(null);
  const [exportError, setExportError] = useState(false);
  const [report, setReport] = useState<{ maps: Partial<Record<Layer, Shot & { selected: boolean }>> } | { n: number; total: number } | null>(null);
  /** The name of what is counted: "Working age (20–64)", or the reader's file. */
  const countedName = counted === 'own' ? t('dataset.ownName', { name: own?.name ?? '' }) : t(`dataset.${counted}`, { name: field?.meta.commuters?.name ?? '' });
  const siteName = setup.site?.name ?? '';

  const exportXlsx = async (): Promise<void> => {
    if (!field || !result || writing !== null) return;
    setExportError(false);
    setWriting(0);
    try {
      const [{ buildSheets }, { writeXlsx }] = await Promise.all([import('./lib/workbook.js'), import('./lib/xlsx.js')]);
      const now = new Date();
      const pad = (n: number): string => String(n).padStart(2, '0');
      const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const sheets = buildSheets({ field, stats: result.stats, view, weight: counted, counted: countedName, slices, own: counted === 'own' || ownOn ? own : null, ownOn, site: siteName, url: location.href, made: `${day} ${pad(now.getHours())}:${pad(now.getMinutes())}`, t });
      const rowsWritten = sheets.reduce((n, s) => n + s.n, 0);
      // A breath between batches of rows: the page shows how far the writing is.
      const parts = await writeXlsx(sheets, { onProgress: (done, total) => setWriting(done / Math.max(1, total)), pause: () => new Promise((r) => window.setTimeout(r)) });
      save(new Blob(parts as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `prism-${slug(siteName)}-${day}.xlsx`);
      track('export', { kind: 'xlsx', rows: range(rowsWritten), own: !!ownOn });
    } catch {
      setExportError(true);
    }
    setWriting(null);
  };

  /** The map of every layer the report shows, taken one after the other; then the report. */
  const openReport = async (): Promise<void> => {
    const m = map.current;
    if (!m || !field || !result || report) return;
    setExportError(false);
    tip.hide();
    const layers: Layer[] = ['best', 'time', 'ratio', ...(field.meta.zones ? ['zones' as const] : []), ...(field.meta.zones2 ? ['zones2' as const] : []), 'rail', ...(field.rideParks.length > 0 ? ['ride' as const] : [])];
    const maps: Partial<Record<Layer, Shot & { selected: boolean }>> = {};
    setReport({ n: 1, total: layers.length });
    m.printFrame(true);
    try {
      for (const [i, layer] of layers.entries()) {
        setReport({ n: i + 1, total: layers.length });
        const v = { ...view, layer };
        const cls = new Uint8Array(field.n);
        count(field, counted === 'own' ? ownOn!.w : field[counted], v, cls, slices);
        let back: Uint8Array | null = null;
        if (counted === 'own') {
          back = new Uint8Array(field.n);
          count(field, field.wa, v, back, slices);
        }
        paint(m, layer, cls, back);
        const shot = await m.capture();
        if (shot) maps[layer] = { ...shot, selected: sliced(slices) && (back ?? cls).includes(SEL) };
      }
      setReport({ maps });
      track('export', { kind: 'pdf', pages: layers.length + 3 });
    } catch {
      setReport(null);
      setExportError(true);
    }
    m.printFrame(false);
    paint(m, view.layer, result.cls, backdrop);
  };

  const onHover = (h: Hover): void => {
    if (phase !== 'result' || !field || !index || !result || !rows || !h) return tip.hide();
    if (h.kind === 'park') {
      const row = (view.layer === 'rail' ? rows.rail : rows.ride)[h.index];
      return row ? tip.show(<ParkTip row={row} />, h.cx, h.cy) : tip.hide();
    }
    // The hectare under the pointer, or an inhabited one beside it.
    let i = index.get(h.y * 65536 + h.x);
    for (let d = 1; i === undefined && d <= 2; d++)
      for (let dy = -d; dy <= d && i === undefined; dy++) for (let dx = -d; dx <= d && i === undefined; dx++) i = index.get((h.y + dy) * 65536 + (h.x + dx));
    if (i === undefined) return tip.hide();
    tip.show(<CellTip field={field} i={i} weight={counted} own={ownOn ? ownOn.w[i]! : null} view={view} />, h.cx, h.cy);
  };

  /** A bar, a row or a car park clicked: into the selection (and the map shows what its chart counts), or out of it. */
  const toggle = (dim: Dim, value: number): void => {
    const had = slices[dim]?.includes(value) ?? false;
    // Which chart or car-park list a selection is made in, not what is selected.
    if (!had) track('select', { in: dim });
    setSlices((all) => {
      const next = had ? (all[dim] ?? []).filter((x) => x !== value) : [...(all[dim] ?? []), value];
      const { [dim]: _, ...rest } = all;
      return next.length === 0 ? rest : dim in all ? { ...all, [dim]: next } : { ...rest, [dim]: next };
    });
    if (!had) setViewState((st) => ({ ...st, view: { ...st.view, layer: DIM_LAYER[dim] } }));
  };
  const drop = (dim: Dim): void =>
    setSlices((all) => {
      const { [dim]: _, ...rest } = all;
      return rest;
    });
  const groups = GROUPS.map((g) => ({ ...g, layers: g.layers.filter((l) => (l !== 'zones' || field?.meta.zones) && (l !== 'zones2' || field?.meta.zones2)) }));
  /** A layer's name in its menu: with two fare networks, each zone layer by its network. */
  const layerName = (l: Layer): string => (field?.meta.zones2 && (l === 'zones' || l === 'zones2') ? t('layer.zonesOf', { network: (l === 'zones' ? field.meta.zones : field.meta.zones2)?.label ?? '' }) : t(`layer.${l}`));
  const layer = view.layer;
  const group = groups.find((g) => g.layers.includes(layer)) ?? groups[0]!;
  const setLayer = (l: Layer): void => {
    if (l !== layer) track('layer', { to: l });
    setViewState((s) => ({ ...s, view: { ...s.view, layer: l } }));
  };
  /** A control of the panel moved: counted with its value once it rests (a slider is dragged through many). */
  const setView = (v: typeof view): void => {
    for (const k of ['D', 'cap', 'freq', 'walk', 'bike', 'ebike', 'bikeOn', 'ebikeOn'] as const) if (v[k] !== view[k]) trackSettled(`view.${k}`, 'view', { control: k, value: v[k] });
    setViewState((s) => ({ ...s, view: v }));
  };
  const day = t(`day.${setup.day}`);
  return (
    <div className={`app is-${phase}`}>
      <aside className="side">
        <header className="head">
          <h1>{t('title')}</h1>
          <Seg label={t('language')} className="lang" value={lang} options={LANGS.map((l) => ({ v: l, text: l.toUpperCase() }))} onChange={onLang} />
        </header>
        {phase === 'setup' && (
          <>
            <p className="lede">{t('lede')}</p>
            <Setup
              value={setup}
              onChange={setSetup}
              onGo={() => {
                // Another analysis: the selection was about the last one.
                setSlices({});
                void compute(setup, 'form');
              }}
              error={error}
            />
          </>
        )}
        {phase === 'computing' && (
          <Computing
            name={setup.site?.name ?? ''}
            progress={progress}
            onCancel={() => {
              if (run.current) track('field_cancel', { wait: seconds(performance.now() - run.current.asked) });
              stop();
              map.current?.clearHectares();
              setPhase('setup');
            }}
          />
        )}
        {phase === 'result' && field && result && (
          <>
            <div className="site-line">
              <div>
                <h2>{setup.site?.name}</h2>
                <p>{t(`summary.${setup.dir}`, { from: setup.from, to: setup.to, day: low(t, day) })}</p>
              </div>
              <button
                type="button"
                className="link"
                onClick={() => {
                  track('edit_setup');
                  tip.hide();
                  setPhase('setup');
                }}
              >
                {t('edit')}
              </button>
            </div>
            <div className="exports">
              <span>{t('export.label')}</span>
              <button type="button" className="link" onClick={() => void openReport()} disabled={report !== null}>
                {t('export.pdf')}
              </button>
              <button type="button" className="link" onClick={() => void exportXlsx()} disabled={writing !== null}>
                {t('export.xlsx')}
              </button>
              {writing !== null && (
                <span className="note" role="status">
                  {t('export.writing', { p: Math.round(writing * 100) })}
                </span>
              )}
              {exportError && (
                <span className="error" role="alert">
                  {t('export.err')}
                </span>
              )}
            </div>
            <Panel
              field={field}
              stats={result.stats}
              view={view}
              onView={setView}
              weight={counted}
              onWeight={(wt) => {
                if (wt !== counted) track('weight', { to: wt });
                setViewState((s) => ({ ...s, weight: wt }));
              }}
              own={own && ownOn ? { ...own, placed: ownOn.placed, outside: ownOn.outside } : null}
              onUpload={() => setUploading(true)}
              slices={slices}
              onSlice={toggle}
              onClear={() => setSlices({})}
            />
          </>
        )}
      </aside>
      <main className="stage">
        <MapView
          ref={map}
          lang={lang}
          home={phase !== 'result'}
          onHover={onHover}
          onPick={(i) => {
            // A car park of the layer shown: into the selection or out of it; beside them: none of them.
            if (phase !== 'result' || (layer !== 'rail' && layer !== 'ride')) return;
            const dim: Dim = layer === 'rail' ? 'railPark' : 'ridePark';
            if (i !== null) toggle(dim, i);
            else if (slices[dim]) drop(dim);
          }}
          label={t('map.label')}
        />
        {phase === 'result' && (
          <div className="map-top">
            <Seg label={t('layer')} value={group.id} options={groups.map((g) => ({ v: g.id, text: t(`group.${g.id}`) }))} onChange={(id) => setLayer(groups.find((g) => g.id === id)!.layers[0]!)} />
            {group.layers.length > 1 && <Seg label={t(`group.${group.id}`)} value={layer} options={group.layers.map((l) => ({ v: l, text: layerName(l) }))} onChange={setLayer} />}
            {field && <SliceChips slices={slices} field={field} onRemove={drop} onClear={() => setSlices({})} />}
          </div>
        )}
        {report && 'n' in report && (
          <div className="veil" role="status">
            {t('rep.preparing', { n: report.n, total: report.total })}
          </div>
        )}
        {phase !== 'setup' && (
          <Legend
            layer={phase === 'result' ? layer : 'time'}
            limit={phase !== 'result' ? FIELD_MAX_MIN : layer === 'walk' || layer === 'bike' || layer === 'ebike' ? limitOf(view, layer) : view.D}
            ways={waysOf(view)}
            network={(layer === 'zones2' ? field?.meta.zones2 : field?.meta.zones)?.label}
            own={phase === 'result' && counted === 'own'}
            beyond={phase === 'result'}
            selected={phase === 'result' && sliced(slices) && (backdrop ?? result?.cls)?.includes(SEL) === true}
          />
        )}
      </main>
      {report && 'maps' in report && field && result && (
        <Suspense fallback={null}>
          <Report
            field={field}
            stats={result.stats}
            view={view}
            weight={counted}
            counted={countedName}
            total={counted === 'commuters' && field.meta.commuters ? w.about(field.meta.commuters.total) : counted === 'own' && own ? w.num(own.total) : ''}
            slices={slices}
            site={siteName}
            summary={t(`summary.${setup.dir}`, { from: setup.from, to: setup.to, day: low(t, day) })}
            maps={report.maps}
            own={counted === 'own'}
            list={counted === 'own' && own && ownOn ? { name: own.name, total: own.total, placed: ownOn.placed } : null}
            url={location.href}
            onClose={() => setReport(null)}
          />
        </Suspense>
      )}
      {uploading && (
        <OwnDialog
          onClose={() => setUploading(false)}
          onDone={(d) => {
            // How big the list is and how much of it was found, as ranges: nothing of what it holds.
            track('own_data', { rows: range(d.total), missing: d.total > 0 ? `${Math.ceil((10 * d.missing) / d.total) * 10}%` : '0%' });
            setOwn(d);
            setViewState((s) => ({ ...s, weight: 'own' }));
            setUploading(false);
          }}
        />
      )}
    </div>
  );
}
