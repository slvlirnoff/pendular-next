import { resolve } from 'node:path';
import { loadDensity, parkingByDensity } from '../../packages/engine/src/index.js';
import { MotisValhallaRouting, computeField, loadCommuting, loadGrid, loadParkSites, loadZoning, encodeEvent } from '../../packages/reach/src/index.js';
import { readFileSync } from 'node:fs';
const root = '/home/user/pendular-next';
const t0 = Date.now();
const grid = loadGrid();
const density = loadDensity();
const drives = JSON.parse(readFileSync(resolve(root, 'data/build/prisme-drives.json'), 'utf8'));
console.log('loaded in', Date.now() - t0, 'ms');
const deps = { zoning: loadZoning(), commuting: loadCommuting(grid), grid, routing: new MotisValhallaRouting({ motisUrl: 'http://127.0.0.1:8080', valhallaUrl: process.env.VALHALLA_URL ?? 'http://127.0.0.1:8002' }), ...loadParkSites(resolve(root, 'data/build/parking.json')), drives, parkingMinutes: (p: { lat: number; lon: number }) => parkingByDensity(density.around(p)).minutes };
const [lat, lon] = (process.argv[2] ?? '46.5253,6.6422').split(',').map(Number);
const dir = (process.argv[3] ?? 'to') as 'to' | 'from';
const s = Date.now();
let first = 0, cells = 0, chunks = 0, bytes = 0;
const f = await computeField({ lat: lat!, lon: lon!, dir, day: 'weekday', from: dir === 'to' ? '07:00' : '16:30', to: dir === 'to' ? '09:00' : '18:30' }, deps, (e) => {
  bytes += encodeEvent(e).length;
  if (e.t === 'cells') { if (!first) first = Date.now() - s; cells += e.x.length; chunks++; }
});
console.log('total', Date.now() - s, 'ms; first cells at', first, 'ms;', chunks, 'chunks,', cells, 'cells; stream', Math.round(bytes / 1e6 * 10) / 10, 'MB');
console.log(f.n, 'hectares', f.meta.timingsMs, 'parkMin', f.meta.parkMin, 'rail parks', f.railParks.length, 'ride parks', f.rideParks.map((p) => p.name), 'missing', f.meta.missingDrives);
const sum = (pred: (i: number) => boolean) => { let t = 0; for (let i = 0; i < f.n; i++) if (pred(i)) t += f.wa[i]!; return t; };
console.log('pt<=45', sum((i) => f.pt[i]! <= 45), 'car<=45', sum((i) => f.car[i]! <= 45), 'bike<=45', sum((i) => f.bike[i]! <= 45), 'rail gain@60', sum((i) => f.car[i]! <= 60 && f.rail[i]! !== 255 && f.rail[i]! <= f.pt[i]!), 'ride gain@60', sum((i) => f.car[i]! <= 60 && f.ride[i]! !== 255 && f.ride[i]! <= f.pt[i]!));
const byZones: Record<string, number> = {};
for (let i = 0; i < f.n; i++) if (f.pt[i]! <= 60) byZones[f.zones[i]!] = (byZones[f.zones[i]!] ?? 0) + f.wa[i]!;
console.log('zones', f.meta.zones?.label, f.meta.zones?.yearly.slice(0, 8), 'working age within 60 min by zones', byZones);
console.log('walk<=15', sum((i) => f.walk[i]! <= 15), 'bike<=20', sum((i) => f.bike[i]! <= 20), 'e-bike<=30', sum((i) => f.bike[i]! !== 255 && Math.round(f.bike[i]! / 1.35) <= 30));
