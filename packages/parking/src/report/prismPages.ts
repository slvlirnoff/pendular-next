/**
 * H3: a site's access pages in the climate report, the way Prism's report draws them (its
 * counting from @pareto/reach, its colours, its charts), with the staff homes as the points
 * analysed: reach by minutes and by way, the best way, public transport (duration, changes,
 * frequency), public transport against the car, fare zones, station and city car parks.
 * Maps are the hectares of the field drawn in the Swiss grid: the staff as dots in the colour of
 * their hectare, the working-age residents behind them, paler. No base map (no tiles here).
 */
import { BIKE_MAX_MIN, FIELD_MAX_MIN, WALK_MAX_MIN } from '@pareto/reach/types';
import { wgs84ToLv95 } from '@pareto/reach/geo';
import { PALETTE, type Swatch } from '@pareto/reach/palette';
import { DUR_STEPS, FAINT, OTHER, SEL, WAYS, layerSwatches, limitOf, waysOf, type Layer } from '@pareto/reach/stats';
import { parkName, parkRows, topParks } from '@pareto/reach/figures';
import type { PrismSite } from './data.js';
import { C, PAGE, W, nf, pct, type Writer } from './pdf.js';

const WAY_NAME: Record<(typeof WAYS)[number], string> = { walk: 'On foot', bike: 'Bike', ebike: 'E-bike', pt: 'Public transport', rail: 'P+Rail', ride: 'P+Ride', car: 'Car' };
const WAY_SW: Record<(typeof WAYS)[number], Swatch> = { walk: 'm-walk', bike: 'm-bike', ebike: 'm-ebike', pt: 'm-pt', rail: 'm-pr', ride: 'm-pk', car: 'm-car' };
const col = (s: Swatch) => PALETTE[s];
const share = (n: number, of: number) => (of > 0 ? (n / of < 0.01 && n > 0 ? '<1%' : pct((n / of) * 100)) : '–');

/** The legend of each map: label of class 1, 2, … (index 0 is "outside the count"). */
function legendOf(layer: Layer, ps: PrismSite): string[] {
  const D = ps.view.D;
  // Ways that do not count as best way (bike, e-bike off) keep their place but get no legend.
  if (layer === 'best') return WAYS.map((x) => (waysOf(ps.view).includes(x) ? WAY_NAME[x] : ''));
  if (layer === 'time') {
    // Prism's bands (stats band()), only those the minutes allowed leave on the map.
    const ends = [15, 30, 45, 60, 90, 120].filter((x, i, xs) => i === 0 || xs[i - 1]! < D);
    return ends.map((x, i) => (i === 0 ? `up to ${Math.min(x, D)}` : `${ends[i - 1]} to ${Math.min(x, D)}`));
  }
  if (layer === 'ratio') return ['Faster than the car', 'Up to 1.5 times the car', 'Up to twice', 'More than twice', 'None within 2 h'];
  if (layer === 'zones') return ['up to 2 zones', '3', '4', '5', '6', '7', '8', '9 or more'];
  if (layer === 'rail' || layer === 'ride') return ['Faster than the car', 'Faster than PT, not the car'];
  return [];
}

/** A map of one layer: the staff hectares as dots, the residents behind, the site, a scale. */
function map(w: Writer, ps: PrismSite, layer: Layer, h = 300) {
  const m = ps.maps[layer];
  if (!m) return;
  const f = ps.field;
  const { cellM, e0, n0, site } = f.meta;
  const sw = layerSwatches(layer);
  // The extent: the staff hectares (2nd to 98th percentile each way) and the site, padded.
  const es: number[] = [];
  const ns: number[] = [];
  for (let i = 0; i < f.n; i++)
    if (ps.w[i]! > 0) {
      es.push(e0 + (f.x[i]! + 0.5) * cellM);
      ns.push(n0 + (f.y[i]! + 0.5) * cellM);
    }
  if (!es.length) return;
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;
  let [ea, eb, na, nb] = [Math.min(q(es, 0.02), site.e), Math.max(q(es, 0.98), site.e), Math.min(q(ns, 0.02), site.n), Math.max(q(ns, 0.98), site.n)];
  const pad = 0.08 * Math.max(eb - ea, nb - na, 4000);
  [ea, eb, na, nb] = [ea - pad, eb + pad, na - pad, nb + pad];
  // Same scale both ways: widen the narrow side to the box.
  const k = Math.min(W / (eb - ea), h / (nb - na));
  const ec = (ea + eb) / 2;
  const nc = (na + nb) / 2;
  w.need(h + 60);
  const { doc } = w;
  const x0 = PAGE.m;
  const y0 = w.y;
  const X = (e: number) => x0 + W / 2 + (e - ec) * k;
  const Y = (n: number) => y0 + h / 2 - (n - nc) * k;
  doc.rect(x0, y0, W, h).fill('#f6f7f9');
  doc.save();
  doc.rect(x0, y0, W, h).clip();
  const cs = Math.max(0.7, cellM * k);
  // Residents behind: their class, pale.
  for (let i = 0; i < f.n; i++) {
    const e = e0 + f.x[i]! * cellM;
    const n = n0 + (f.y[i]! + 1) * cellM;
    const x = X(e);
    const y = Y(n);
    if (x < x0 - cs || x > x0 + W || y < y0 - cs || y > y0 + h) continue;
    const c = m.back[i]!;
    if (c === FAINT) continue;
    const s: Swatch = c === 0 || c === SEL ? 'cell-base' : c === OTHER ? 'cell-dim' : sw[c] ?? 'cell-base';
    doc.rect(x, y, cs, cs).fillOpacity(c === 0 ? 0.55 : 0.32).fill(col(s));
  }
  doc.fillOpacity(1);
  // Staff: a dot per hectare, sized by how many live there.
  const maxW = Math.max(1, ...Array.from(ps.w));
  for (let i = 0; i < f.n; i++) {
    const n = ps.w[i]!;
    if (!n) continue;
    const c = m.staff[i]!;
    const s: Swatch = c === 0 || c === FAINT || c === SEL ? 'cell-dim' : c === OTHER ? 'cell-sel' : sw[c] ?? 'cell-dim';
    const x = X(e0 + (f.x[i]! + 0.5) * cellM);
    const y = Y(n0 + (f.y[i]! + 0.5) * cellM);
    doc.circle(x, y, 1.4 + 2.4 * Math.sqrt(n / maxW)).fillOpacity(0.9).fillAndStroke(col(s), '#ffffff');
  }
  doc.fillOpacity(1);
  // Car parks of the layer, sized by the staff they serve.
  if (layer === 'rail' || layer === 'ride') {
    const rows = topParks(parkRows(f, ps.stats)[layer], [], 12);
    const most = Math.max(1, ...rows.map((r) => r.car + r.pt));
    for (const r of rows) {
      const { e, n } = wgs84ToLv95(r.park.lat, r.park.lon);
      doc.circle(X(e), Y(n), 3 + 9 * Math.sqrt((r.car + r.pt) / most)).lineWidth(1.2).strokeOpacity(0.9).stroke(col(layer === 'rail' ? 'a1' : 'k1'));
    }
    doc.strokeOpacity(1);
  }
  doc.restore();
  doc.circle(X(site.e), Y(site.n), 4.5).lineWidth(1.5).fillAndStroke(C.ink, '#ffffff');
  // Scale bar: a round number of km near a fifth of the width.
  const kmPer = W / 5 / k / 1000;
  const km = [1, 2, 5, 10, 20, 50].find((x) => x >= kmPer) ?? 50;
  const bw = km * 1000 * k;
  doc.rect(x0 + W - bw - 10, y0 + h - 14, bw, 3).fill(C.ink);
  doc.font('R').fontSize(7.5).fillColor(C.ink).text(`${km} km`, x0 + W - bw - 10, y0 + h - 25, { width: bw, align: 'center', lineBreak: false });
  doc.rect(x0, y0, W, h).lineWidth(0.5).stroke(C.line);
  w.y = y0 + h + 6;
  // Legend: the classes, then what the dots are.
  const names = legendOf(layer, ps);
  let x = x0;
  let ly = w.y;
  doc.font('R').fontSize(7.5);
  const item = (label: string, colour: string, dot = false) => {
    const tw = doc.widthOfString(label) + 22;
    if (x + tw > x0 + W) {
      x = x0;
      ly += 12;
    }
    if (dot) doc.circle(x + 4, ly + 4, 3.5).fill(colour);
    else doc.rect(x, ly, 9, 8).fill(colour);
    doc.fillColor(C.text).text(label, x + 13, ly, { lineBreak: false });
    x += tw;
  };
  names.forEach((label, i) => label && item(label, col(sw[i + 1] ?? 'cell-dim')));
  item(layer === 'zones' ? 'outside the network or beyond' : 'beyond the limits', col('cell-dim'), true);
  w.y = ly + 14;
  w.note(`Dots: hectares where staff live (${nf(ps.placed)} of ${nf(ps.staff)} placed), in the colour of their class. Behind, paler: the working-age residents. Dark dot: the site.`);
}

/** Lines of people within reach by minutes allowed, one per way. */
function reachChart(w: Writer, ps: PrismSite) {
  const r = ps.stats;
  const series = [
    { name: WAY_NAME.walk, sw: WAY_SW.walk, cum: r.cumWalk, until: WALK_MAX_MIN },
    { name: WAY_NAME.bike, sw: WAY_SW.bike, cum: r.cumBike, until: BIKE_MAX_MIN },
    { name: WAY_NAME.ebike, sw: WAY_SW.ebike, cum: r.cumEbike, until: BIKE_MAX_MIN },
    { name: 'Good PT', sw: WAY_SW.pt, cum: r.cumPt, until: FIELD_MAX_MIN },
    { name: 'PT or P+Rail', sw: WAY_SW.rail, cum: r.cumRail, until: FIELD_MAX_MIN },
    ...(ps.field.rideParks.length ? [{ name: 'PT or P+Ride', sw: WAY_SW.ride, cum: r.cumRide, until: FIELD_MAX_MIN }] : []),
    { name: WAY_NAME.car, sw: WAY_SW.car, cum: r.cumCar, until: FIELD_MAX_MIN },
  ];
  const h = 150;
  const cw = W * 0.6;
  w.need(h + 30);
  const { doc } = w;
  const x0 = PAGE.m + 28;
  const y0 = w.y + 6;
  const top = Math.max(1, ps.placed);
  const X = (t: number) => x0 + (t / FIELD_MAX_MIN) * (cw - 28);
  const Y = (v: number) => y0 + h - (v / top) * h;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    doc.moveTo(x0, Y(v * top)).lineTo(x0 + cw - 28, Y(v * top)).lineWidth(0.4).stroke(col('grid'));
    doc.font('R').fontSize(7).fillColor(C.muted).text(pct(v * 100), PAGE.m, Y(v * top) - 4, { width: 24, align: 'right', lineBreak: false });
  }
  for (let t = 0; t <= FIELD_MAX_MIN; t += 15) doc.font('R').fontSize(7).fillColor(C.muted).text(String(t), X(t) - 10, y0 + h + 4, { width: 20, align: 'center', lineBreak: false });
  // The limit chosen.
  doc.moveTo(X(ps.view.D), y0).lineTo(X(ps.view.D), y0 + h).lineWidth(0.6).dash(2, { space: 2 }).stroke(C.muted).undash();
  for (const s of series) {
    doc.moveTo(X(0), Y(s.cum[0] ?? 0));
    for (let t = 1; t <= s.until; t++) doc.lineTo(X(t), Y(s.cum[t] ?? 0));
    doc.lineWidth(1.4).stroke(col(s.sw));
  }
  // Legend on the right, with the staff within the limit.
  let ly = y0;
  doc.font('M').fontSize(8.5).fillColor(C.ink).text(`Within ${ps.view.D} minutes`, PAGE.m + cw + 10, ly, { lineBreak: false });
  ly += 14;
  const D = ps.view.D;
  const at = (cum: Float64Array, until: number) => cum[Math.min(D, until)] ?? 0;
  for (const s of series) {
    doc.rect(PAGE.m + cw + 10, ly + 2, 9, 3).fill(col(s.sw));
    doc.font('R').fontSize(8).fillColor(C.text).text(s.name, PAGE.m + cw + 24, ly, { width: W - cw - 80, lineBreak: false });
    doc.font('M').fontSize(8).fillColor(C.ink).text(nf(at(s.cum, s.until)), PAGE.m + W - 50, ly, { width: 50, align: 'right', lineBreak: false });
    ly += 13;
  }
  doc.font('R').fontSize(7).fillColor(C.muted).text(`Staff (share of those placed) within the minutes on the axis, door to door. On foot and by bike the field stops at 60 minutes. Dashed line: ${D} minutes.`, PAGE.m + cw + 10, ly + 4, { width: W - cw - 10, lineGap: 1.5 });
  w.y = Math.max(y0 + h + 20, ly + 40);
}

/** Small vertical columns side by side: up to three charts across the page. */
function minis(w: Writer, charts: { title: string; sub: string; items: { label: string; value: number }[]; colour: string }[]) {
  const h = 70;
  w.need(h + 60);
  const { doc } = w;
  const gap = 18;
  const cw = (W - gap * (charts.length - 1)) / charts.length;
  const y0 = w.y;
  charts.forEach((c, k) => {
    const x0 = PAGE.m + k * (cw + gap);
    doc.font('M').fontSize(9).fillColor(C.ink).text(c.title, x0, y0, { width: cw, lineBreak: false });
    doc.font('R').fontSize(7.5).fillColor(C.muted).text(c.sub, x0, y0 + 12, { width: cw, lineBreak: false });
    const top = y0 + 36;
    const max = Math.max(1, ...c.items.map((i) => i.value));
    const slot = cw / c.items.length;
    const bw = Math.max(2, Math.min(22, slot * 0.7));
    doc.moveTo(x0, top + h).lineTo(x0 + cw, top + h).lineWidth(0.5).stroke(col('axis'));
    c.items.forEach((it, i) => {
      const bh = (it.value / max) * h;
      const x = x0 + i * slot + (slot - bw) / 2;
      if (bh > 0) doc.rect(x, top + h - bh, bw, bh).fill(c.colour);
      if (c.items.length <= 8) doc.font('M').fontSize(7).fillColor(C.ink).text(nf(it.value), x0 + i * slot, top + h - bh - 9, { width: slot, align: 'center', lineBreak: false });
      if (it.label) doc.font('R').fontSize(6.5).fillColor(C.muted).text(it.label, x0 + i * slot - 4, top + h + 3, { width: slot + 8, align: 'center', lineBreak: false });
    });
  });
  w.y = y0 + 36 + h + 20;
}

/** One row per class: swatch, label, count, share. */
function classRows(w: Writer, rows: { label: string; value: number; colour: string }[], of: number) {
  const { doc } = w;
  w.need(rows.length * 14 + 8);
  for (const r of rows) {
    const y = w.y;
    doc.rect(PAGE.m, y + 1, 9, 8).fill(r.colour);
    doc.font('R').fontSize(8.5).fillColor(C.text).text(r.label, PAGE.m + 14, y, { width: 200, lineBreak: false });
    doc.font('M').fontSize(8.5).fillColor(C.ink).text(nf(r.value), PAGE.m + 220, y, { width: 50, align: 'right', lineBreak: false });
    doc.font('R').fontSize(8.5).fillColor(C.muted).text(share(r.value, of), PAGE.m + 275, y, { width: 40, align: 'right', lineBreak: false });
    w.y = y + 14;
  }
  w.y += 4;
}

/** The limits of each way in words: "on foot up to 15 min, bike 20, e-bike 30, the others 45". */
function limitsText(ps: PrismSite): string {
  const v = ps.view;
  const parts = [`on foot up to ${limitOf(v, 'walk')} min`, ...(v.bikeOn ? [`bike ${limitOf(v, 'bike')}`] : []), ...(v.ebikeOn ? [`e-bike ${limitOf(v, 'ebike')}`] : [])];
  return `${parts.join(', ')}; good public transport, a car park or the car ${v.D}`;
}

function goodPtText(ps: PrismSite): string {
  const v = ps.view;
  const changes = v.cap === 3 ? 'any number of changes' : v.cap === 0 ? 'no change' : `at most ${v.cap} change${v.cap === 1 ? '' : 's'}`;
  return `${changes}${v.freq ? `, ${v.freq} connections an hour or more` : ''}`;
}

/** Car: the company's minutes to park, and Prism's own estimate when the field was recorded with it. */
function parkText(ps: PrismSite): string {
  const m = ps.field.meta.parkMin;
  return `${m} minute${m === 1 ? '' : 's'} from the company car park to the door${ps.recordedParkMin !== m ? ` (Prism's own estimate for the area, ${ps.recordedParkMin} min, replaced)` : ''}`;
}

/**
 * The site's access pages in section 4: reach by way and minutes, and the best way of each staff
 * hectare. `first`: the page is already open, under the section's heading.
 */
export function prismPages(w: Writer, ps: PrismSite, first = false) {
  const r = ps.stats;
  const D = ps.view.D;
  const f = ps.field;
  const pt = (t: number) => r.cumPt[t] ?? 0;
  // 1. Overview.
  if (!first) w.page();
  w.h2(`${ps.name}: reach (Prism)`);
  w.p(`${nf(r.any)} of the ${nf(ps.placed)} staff placed (${share(r.any, ps.placed)}) reach the site within the company's limit of at least one way: ${limitsText(ps)} minutes${ps.view.bikeOn || ps.view.ebikeOn ? '' : ' (bike and e-bike shown in the chart, not counted here)'}. Arriving ${f.meta.from}–${f.meta.to} on a weekday; good public transport: ${goodPtText(ps)}.`);
  reachChart(w, ps);
  const cut = [15, 30, 45, 60, 90, 120];
  const at = (cum: Float64Array, t: number, until: number) => (t > until ? '–' : nf(cum[t] ?? 0));
  w.table(
    [{ h: 'Staff within', w: 3 }, ...cut.map((t) => ({ h: `${t} min`, w: 1 }))],
    [
      [WAY_NAME.walk, ...cut.map((t) => at(r.cumWalk, t, WALK_MAX_MIN))],
      [WAY_NAME.bike, ...cut.map((t) => at(r.cumBike, t, BIKE_MAX_MIN))],
      [WAY_NAME.ebike, ...cut.map((t) => at(r.cumEbike, t, BIKE_MAX_MIN))],
      ['Good public transport', ...cut.map((t) => nf(pt(t)))],
      ['Good PT or P+Rail', ...cut.map((t) => nf(r.cumRail[t] ?? 0))],
      ...(f.rideParks.length ? [['Good PT or P+Ride', ...cut.map((t) => nf(r.cumRide[t] ?? 0))]] : []),
      [WAY_NAME.car, ...cut.map((t) => nf(r.cumCar[t] ?? 0))],
    ],
    { size: 8 },
  );
  w.note(`Each row counts one way on its own, by the minutes in the header, so a row can pass the figure above at ${D} minutes: on foot and by bike the limit is shorter, and a car park counts above only when the car itself reaches the site within ${D} minutes. Car times include rush-hour traffic and ${parkText(ps)}. On foot and by bike: along the paths, slopes counted.${ps.outside ? ` ${nf(ps.outside)} staff live outside the area Prism computed (beyond two hours) and are not on the maps.` : ''}`);

  // 2. Best way.
  w.page();
  w.h2(`${ps.name}: best way for each staff hectare`);
  map(w, ps, 'best', 380);
  classRows(
    w,
    WAYS.flatMap((x, i) => (waysOf(ps.view).includes(x) ? [{ label: x === 'walk' ? `${WAY_NAME.walk}, up to ${limitOf(ps.view, 'walk')} min` : x === 'bike' ? `Bike, up to ${limitOf(ps.view, 'bike')} min` : x === 'ebike' ? `E-bike, up to ${limitOf(ps.view, 'ebike')} min` : WAY_NAME[x], value: r.best[i] ?? 0, colour: col(WAY_SW[x]) }] : [])),
    ps.placed,
  );
  w.note(`The first possible way within its limit (${limitsText(ps)} minutes), in this order: on foot, ${ps.view.bikeOn || ps.view.ebikeOn ? 'bike, e-bike, ' : ''}good public transport, a car park (clearly faster than PT), then the car.${ps.view.bikeOn || ps.view.ebikeOn ? '' : ' The bike and the e-bike are left out here, as the company settings ask: they show in the reach chart only.'} Within no limit: ${nf(ps.placed - r.any)}. The commuting split of this section uses these classes as its "best option".`);
}

/** The annex pages of a site: public transport, against the car, fare zones, car parks. */
export function prismAnnexPages(w: Writer, ps: PrismSite, first = false) {
  const r = ps.stats;
  const D = ps.view.D;
  const f = ps.field;
  // 3. Public transport.
  if (!first) w.page();
  w.h2(`${ps.name}: public transport`);
  map(w, ps, 'time', 340);
  const dur = Array.from(r.dur).slice(0, Math.min(DUR_STEPS, 24));
  minis(w, [
    { title: 'By duration', sub: 'Minutes, 5-minute steps', items: dur.map((v, i) => ({ label: i % 3 === 0 ? String(i * 5) : '', value: v })), colour: col('t2') },
    { title: 'By changes', sub: `Fewest needed within ${D} min`, items: ['Direct', '1', '2', '3+'].map((label, i) => ({ label, value: r.chg[i] ?? 0 })), colour: col('t2') },
    { title: 'By frequency', sub: 'Connections an hour', items: ['<1', '1', '2-3', '4-5', '6+'].map((label, i) => ({ label, value: r.frq[i] ?? 0 })), colour: col('t2') },
  ]);

  w.note(`Good public transport: ${goodPtText(ps)}, arriving ${f.meta.from}–${f.meta.to}.`);

  // 4. Public transport compared to the car.
  w.page();
  w.h2(`${ps.name}: public transport compared to the car`);
  map(w, ps, 'ratio', 380);
  classRows(w, legendOf('ratio', ps).map((label, i) => ({ label, value: r.ratio[i] ?? 0, colour: col(layerSwatches('ratio')[i + 1]!) })), r.catch);
  w.note(`For the ${nf(r.catch)} staff within an hour by car. Public transport from the door, any number of changes; the car with rush-hour traffic and ${parkText(ps)}.`);

  // 5. Fare zones.
  const zones = f.meta.zones;
  if (zones && ps.maps.zones) {
    w.page();
    w.h2(`${ps.name}: fare zones (${zones.label})`);
    map(w, ps, 'zones', 330);
    let cum = 0;
    const rows: (string | number)[][] = [];
    for (let z = 1; z <= 9; z++) {
      const n = z < 9 ? (r.zone[z] ?? 0) : r.zone.slice(9).reduce((a, b) => a + b, 0);
      cum += n;
      if (n === 0 && (cum === 0 || z === 9)) continue;
      rows.push([z === 9 ? '9 or more' : String(z), nf(n), nf(cum), zones.yearly[z] != null ? nf(zones.yearly[z]!) : '–']);
    }
    rows.push([`Outside ${zones.label}`, nf(r.zone[0] ?? 0), '', '']);
    w.table([{ h: 'Zones', w: 2 }, { h: 'Staff', w: 1 }, { h: 'Cumulative', w: 1 }, { h: 'Yearly pass, CHF', w: 1.4 }], rows, { size: 8 });
    w.note(`Zones of the smallest pass to the site, for staff within ${D} minutes by good public transport. Adult 2nd-class yearly pass of ${zones.label}: what a PT subsidy pays a share of.`);
  }

  // 6. Car parks: P+Rail and P+Ride.
  w.page();
  w.h2(`${ps.name}: P+Rail and P+Ride`);
  map(w, ps, 'rail', 320);
  const rows = parkRows(f, ps.stats);
  const parkTable = (title: string, list: ReturnType<typeof topParks>) => {
    if (!list.length) return;
    w.table([{ h: title, w: 3 }, { h: 'Faster than the car', w: 1.3 }, { h: 'Faster than PT, not the car', w: 1.3 }, { h: 'Spaces', w: 0.8 }], list.map((p) => [parkName(p.park.name), nf(p.car), nf(p.pt), p.park.capacity != null ? nf(p.park.capacity) : '–']), { size: 8 });
  };
  parkTable('Station car park (P+Rail)', topParks(rows.rail, [], 8));
  parkTable('City car park (P+Ride)', topParks(rows.ride, [], 6));
  w.note(`A car park counts for a person when driving there, 5 minutes to change and the onward trip are at least 5 minutes faster than public transport from the door, within ${D} minutes by car. Staff counted for every car park that serves them (up to three stations).`);
}

