/** T11: proof files. Upload, who may open them, sample files for seeded proofs, the desk's facts. */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { textPdf, toBase64 } from '@pareto/parking/proofs';
import { openApp } from '../src/app.js';
import { diskBlobs } from '../src/files/disk.js';
import type { FileBlobs } from '../src/files/blobs.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const NINA = fx.employees.personas.cyclist;
const INES = fx.employees.personas.badPt;
const pdf = textPdf([{ text: 'Invoice CHF 3200', size: 12 }]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function client(files?: FileBlobs) {
  const { app, service } = await openApp(fx, files ? { files } : {});
  const send = (method: string, path: string, user: string | null, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    return app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  };
  const call = async <T = any>(method: string, path: string, user: string | null = DESK, body?: unknown) => {
    const res = await send(method, path, user, body);
    return { status: res.status, body: (await res.json()) as T };
  };
  const upload = (user: string, bytes: Uint8Array = pdf, mimeType = 'application/pdf', fileName = 'facture.pdf') => call('POST', '/api/files', user, { fileName, mimeType, dataBase64: toBase64(bytes) });
  return { app, service, send, call, upload };
}

describe('POST /api/files', () => {
  it('stores a PDF or a PNG from an employee and gives a link', async () => {
    const { upload } = await client();
    const f = await upload(NINA);
    expect(f.status).toBe(200);
    expect(f.body).toMatchObject({ fileName: 'facture.pdf', mimeType: 'application/pdf', sizeBytes: pdf.length });
    expect(f.body.fileUrl).toBe(`/api/files/${f.body.fileId}`);
    expect((await upload(NINA, PNG, 'image/png', 'card.png')).status).toBe(200);
  });

  it('refuses the desk, other types, files that lie about their type, and files over 5 MB', async () => {
    const { upload, call } = await client();
    expect((await upload(DESK)).status).toBe(401);
    expect((await call('POST', '/api/files', NINA, { fileName: 'x.exe', mimeType: 'application/x-msdownload', dataBase64: 'TVqQ' })).status).toBe(415);
    expect((await upload(NINA, PNG, 'application/pdf')).status).toBe(415);
    expect((await call('POST', '/api/files', NINA, { fileName: 'a.pdf', mimeType: 'application/pdf', dataBase64: 'not base64!' })).status).toBe(400);
    const big = new Uint8Array(5 * 1024 * 1024 + 10);
    big.set(pdf.subarray(0, 8));
    expect((await upload(NINA, big)).status).toBe(413);
  });
});

describe('GET /api/files/:id: the desk and the owner only', () => {
  it('serves the bytes to the owner and to every desk user, nobody else', async () => {
    const { upload, send } = await client();
    const f = (await upload(NINA)).body;
    const ok = await send('GET', f.fileUrl, NINA);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('application/pdf');
    expect(ok.headers.get('cache-control')).toContain('no-store');
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(pdf);
    for (const d of ['desk-mobility', 'desk-hr', 'desk-finance']) expect((await send('GET', f.fileUrl, d)).status).toBe(200);
    expect((await send('GET', f.fileUrl, INES)).status).toBe(404);
    expect((await send('GET', f.fileUrl, null)).status).toBe(401);
    expect((await send('GET', '/api/files/F-nope', DESK)).status).toBe(404);
    expect((await send('GET', '/api/files/..%2F..%2Fetc%2Fpasswd', DESK)).status).toBe(404);
  });

  it('takes the user from ?as= so a link opens in a new tab', async () => {
    const { upload, send } = await client();
    const f = (await upload(NINA)).body;
    expect((await send('GET', `${f.fileUrl}?as=${DESK}`, null)).status).toBe(200);
    expect((await send('GET', `${f.fileUrl}?as=${INES}`, null)).status).toBe(404);
  });
});

describe('proofs on requests and appeals', () => {
  it('a request carries the uploaded file; someone else’s file is refused', async () => {
    const { upload, call, send } = await client();
    const LEA = fx.employees.personas.couldSwitch;
    const f = (await upload(LEA)).body;
    const r = await call('POST', '/api/me/requests', LEA, { offerId: 'bike-subsidy', proofs: [{ kind: 'bikeInvoice', fileName: 'x.pdf', fileId: f.fileId }] });
    expect(r.status).toBe(200);
    expect(r.body.proofs[0]).toMatchObject({ fileId: f.fileId, fileUrl: f.fileUrl, mimeType: 'application/pdf', fileName: 'facture.pdf' });
    expect((await send('GET', r.body.proofs[0].fileUrl, DESK)).status).toBe(200);
    const stolen = await call('POST', '/api/me/requests', INES, { offerId: 'bike-subsidy', proofs: [{ kind: 'bikeInvoice', fileName: 'x.pdf', fileId: f.fileId }] });
    expect(stolen.status).toBe(400);
  });

  it('an appeal accepts attachments the desk can open', async () => {
    const { upload, call, send, service } = await client();
    // A published refusal to appeal: the desk refuses Marco's permit request first.
    const refused = service.db.all('requests').find((r) => r.employeeId === fx.employees.personas.reducedMobility && r.status === 'needsCheck' && !r.appeal)!;
    expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [refused.id], decision: 'refuse', reason: 'Card not readable' })).status).toBe(200);
    const f = (await upload(refused.employeeId)).body;
    const ap = await call('POST', `/api/me/requests/${refused.id}/appeal`, refused.employeeId, { text: 'My new shift plan', proofs: [{ kind: 'shiftSchedule', fileName: 'plan.pdf', fileId: f.fileId }] });
    expect(ap.status).toBe(200);
    expect(ap.body.appeal.proofs[0].fileUrl).toBe(f.fileUrl);
    expect((await send('GET', ap.body.appeal.proofs[0].fileUrl, DESK)).status).toBe(200);
  });
});

describe('sample files for the seeded proofs', () => {
  it('every seeded proof opens a PDF for the desk and its owner only', async () => {
    const { call, send } = await client();
    for (const seeded of fx.seed.requests.filter((r) => r.proofs.length || r.appeal?.proofs.length)) {
      const r = (await call('GET', `/api/requests/${seeded.id}`)).body.request;
      for (const p of [...r.proofs, ...(r.appeal?.proofs ?? [])]) {
        expect(p.fileUrl, p.id).toMatch(/^\/api\/files\/S-/);
        expect(p.fileName).toMatch(/\.pdf$/);
        // A5 (Q11): a person with no open request: the desk says why first.
        const first = await send('GET', p.fileUrl, DESK);
        const res = first.status === 400 ? await send('GET', `${p.fileUrl}?reason=check`, DESK) : first;
        if (first.status === 400) expect((await first.json()).error).toBe('reasonRequired');
        expect(res.status).toBe(200);
        const text = new TextDecoder('latin1').decode(await res.arrayBuffer());
        expect(text.startsWith('%PDF-1.4')).toBe(true);
        expect(text).toContain('DEMO SAMPLE');
        expect((await send('GET', p.fileUrl, r.employeeId)).status).toBe(200);
        expect((await send('GET', p.fileUrl, r.employeeId === INES ? NINA : INES)).status).toBe(404);
      }
    }
  });

  it('Nina’s bike invoice shows her name and an amount', async () => {
    const { call, send } = await client();
    const r = (await call('GET', '/api/desk/inbox')).body.items.find((i: any) => i.employee?.id === NINA || i.employeeId === NINA);
    const id = r?.requestId ?? fx.seed.requests.find((x) => x.employeeId === NINA && x.offerId === 'bike-subsidy' && x.proofs.length > 0)!.id;
    const req = (await call('GET', `/api/requests/${id}`)).body.request;
    const text = new TextDecoder('latin1').decode(await (await send('GET', req.proofs[0].fileUrl, DESK)).arrayBuffer());
    expect(text).toContain('Nina');
    expect(text).toMatch(/CHF \d/);
  });
});

describe('PUT /api/requests/:id/proofs/:proofId: the desk types what the document says', () => {
  const bike = fx.seed.requests.find((x) => x.employeeId === NINA && x.offerId === 'bike-subsidy' && x.proofs.length > 0)!;
  const proofId = bike.proofs[0]!.id;
  const path = `/api/requests/${bike.id}/proofs/${proofId}`;

  it('saves amount, date and item; null clears; history says it', async () => {
    const { call } = await client();
    const r = await call('PUT', path, DESK, { amountChf: 3290, documentDate: '2026-12-03', item: 'ebike' });
    expect(r.status).toBe(200);
    expect(r.body.proofs[0]).toMatchObject({ amountChf: 3290, documentDate: '2026-12-03', item: 'ebike' });
    expect(r.body.history.at(-1).text).toContain('CHF 3’290');
    const cleared = await call('PUT', path, DESK, { item: null });
    expect(cleared.body.proofs[0].item).toBeUndefined();
    expect(cleared.body.proofs[0].amountChf).toBe(3290);
  });

  it('only the mobility desk may type; bad values are refused', async () => {
    const { call } = await client();
    expect((await call('PUT', path, 'desk-hr', { amountChf: 1 })).status).toBe(403);
    expect((await call('PUT', path, NINA, { amountChf: 1 })).status).toBe(403);
    expect((await call('PUT', path, null, { amountChf: 1 })).status).toBe(401);
    expect((await call('PUT', path, DESK, { amountChf: -5 })).status).toBe(400);
    expect((await call('PUT', path, DESK, { documentDate: '3 Dec' })).status).toBe(400);
    expect((await call('PUT', path, DESK, { item: 'car' })).status).toBe(400);
    expect((await call('PUT', `/api/requests/${bike.id}/proofs/nope`, DESK, { amountChf: 1 })).status).toBe(404);
  });

  it('works on an appeal proof too', async () => {
    const { call } = await client();
    const camille = fx.seed.requests.find((x) => x.appeal?.proofs.length)!;
    const r = await call('PUT', `/api/requests/${camille.id}/proofs/${camille.appeal!.proofs[0]!.id}`, DESK, { documentDate: '2026-11-30' });
    expect(r.status).toBe(200);
    expect(r.body.appeal.proofs[0].documentDate).toBe('2026-11-30');
  });
});

describe('disk store', () => {
  let dir = '';
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('keeps the bytes on disk and serves them back', async () => {
    dir = await mkdtemp(join(tmpdir(), 'parking-files-'));
    const blobs = await diskBlobs(dir);
    const { upload, send } = await client(blobs);
    const f = (await upload(NINA)).body;
    expect(await readdir(dir)).toEqual([f.fileId]);
    expect(new Uint8Array(await (await send('GET', f.fileUrl, DESK)).arrayBuffer())).toEqual(pdf);
    expect(await blobs.get('../x')).toBeNull();
  });
});
