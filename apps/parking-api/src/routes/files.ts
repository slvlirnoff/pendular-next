/**
 * Proof files (T11): upload (POST /api/files), what the desk read on a document
 * (PUT /api/requests/:id/proofs/:proofId), and the bytes for GET /api/files/:id (app.ts serves
 * them, outside the JSON contract).
 *
 * Who sees a file: the mobility desk (any desk user, HR and finance included) and the employee who
 * uploaded it; nobody else, not even a carpool partner. Seeded proofs open a sample PDF made on the
 * fly from the proof (`@pareto/parking/proofs`), so a reset never loses them.
 */
import { sampleReceiptPdf, type ProofInput } from '@pareto/parking/contract';
import type { Employee, ParkingRequest, Proof } from '@pareto/parking/types';
import { MAX_PROOF_BYTES, PROOF_MIMES, applyProofFacts, base64Size, fromBase64, proofFactsProblem, samplePdf, samplePdfName, sniffMime, type ProofMime } from '@pareto/parking/proofs';
import { HttpError, badRequest, notFound, type Service } from '../service.js';
import { safeFileId } from '../files/blobs.js';
import type { FileRecord } from '../state.js';
import type { Handlers } from './router.js';
import { fmtChf } from '@pareto/parking';

export const fileUrl = (fileId: string) => `/api/files/${fileId}`;

/** Proofs of a request or an appeal from what the form sent; a file must be the caller's own upload. */
export function proofsFrom(svc: Service, e: Employee, inputs: ProofInput[] | undefined, idOf: (i: number) => string): Proof[] {
  return (inputs ?? []).map((p, i): Proof => {
    if (!p || typeof p.fileName !== 'string' || !p.fileName.trim()) badRequest('Each proof needs a file name');
    let file: FileRecord | undefined;
    if (p.fileId !== undefined) {
      file = svc.db.get('files', p.fileId);
      if (!file || file.employeeId !== e.id) badRequest(`File ${p.fileId} is not one of your uploads`);
    }
    return {
      id: idOf(i),
      kind: p.kind,
      fileName: file?.fileName ?? p.fileName,
      uploadedAt: svc.now,
      ...(file ? { fileId: file.id, fileUrl: fileUrl(file.id), mimeType: file.mimeType } : {}),
      ...(typeof p.amountChf === 'number' && Number.isFinite(p.amountChf) ? { amountChf: p.amountChf } : {}),
      ...(p.documentDate ? { documentDate: p.documentDate } : {}),
      ...(p.item ? { item: p.item } : {}),
      ...(p.coversPeriod ? { coversPeriod: p.coversPeriod } : {}),
    };
  });
}

/** The request (or logged contact, P2) and proof a sample file id belongs to. */
function sampleOf(svc: Service, fileId: string): { r: Pick<ParkingRequest, 'employeeId' | 'period'>; p: Proof } | null {
  for (const r of svc.db.all('requests')) {
    const p = r.proofs.find((x) => x.fileId === fileId) ?? r.appeal?.proofs.find((x) => x.fileId === fileId);
    if (p) return { r, p };
  }
  for (const c of svc.db.all('contacts')) {
    const p = c.files?.find((x) => x.fileId === fileId);
    if (p) return { r: { employeeId: c.employeeId }, p };
  }
  return null;
}

/** A file's bytes for whoever asks, or an HttpError: 401 without a user, 404 when missing or not theirs. */
export async function serveFile(svc: Service, user: string | undefined, fileId: string): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string; employeeId?: string }> {
  const who = svc.who(user);
  if (who.kind === 'anonymous') throw new HttpError(401, 'noUser', 'Say who you are (X-Demo-User or ?as=) to open a file');
  const missing = () => notFound(`file ${fileId}`);
  if (!safeFileId(fileId)) return missing();
  const mayOpen = (owner: string) => (who.kind === 'desk' && who.user.role !== 'reception') || (who.kind === 'employee' && who.employee.id === owner);

  const rec = svc.db.get('files', fileId);
  if (rec) {
    if (!mayOpen(rec.employeeId)) return missing();
    const bytes = await svc.opts.files.get(rec.id);
    if (!bytes) {
      // sim-world-1 T-002: a saved start state (the world's year run) keeps the file records, not their bytes:
      // its uploads open as the sample document of their proof, like the seed's S- files.
      const e = svc.opts.startState ? svc.db.get('employees', rec.employeeId) : undefined;
      if (e) {
        const s = sampleOf(svc, fileId);
        const proof = s?.p ?? { id: rec.id, kind: 'other' as const, fileName: rec.fileName, uploadedAt: rec.uploadedAt };
        return { bytes: samplePdf({ proof, employee: e, ...(s?.r.period ? { period: s.r.period } : {}) }), mimeType: 'application/pdf', fileName: samplePdfName(rec.fileName), employeeId: e.id };
      }
      throw new HttpError(410, 'gone', `The file ${rec.fileName} is no longer on the server`);
    }
    return { bytes, mimeType: rec.mimeType, fileName: rec.fileName, employeeId: rec.employeeId };
  }
  // F7: the demo's seeded claim receipts ("sample-receipt-EC-00439"), drawn from the claim.
  if (fileId.startsWith('sample-receipt-')) {
    const c = svc.db.get('expenseClaims', fileId.slice('sample-receipt-'.length));
    if (!c || c.receipt !== fileId || !mayOpen(c.employeeId)) return missing();
    return { bytes: sampleReceiptPdf(c, svc.db.get('employees', c.employeeId)), mimeType: 'application/pdf', fileName: `receipt-${c.id}.pdf`, employeeId: c.employeeId };
  }
  if (fileId.startsWith('S-')) {
    const s = sampleOf(svc, fileId);
    const e = s && svc.db.get('employees', s.r.employeeId);
    if (!s || !e || !mayOpen(e.id)) return missing();
    return { bytes: samplePdf({ proof: s.p, employee: e, ...(s.r.period ? { period: s.r.period } : {}) }), mimeType: 'application/pdf', fileName: s.p.fileName, employeeId: e.id };
  }
  return missing();
}

export const fileRoutes: Handlers = {
  'POST /api/files': async ({ svc, who, body }) => {
    // P2: the desk uploads a file for a person (a logged e-mail's attachment); it is then theirs, as an upload of their own.
    const e = who.kind === 'desk' && body?.employeeId ? (svc.deskWrite(who), svc.employee(body.employeeId)) : svc.employeeOf(who);
    if (!body || typeof body.fileName !== 'string' || !body.fileName.trim() || typeof body.dataBase64 !== 'string') badRequest('fileName, mimeType and dataBase64 are required');
    if (!PROOF_MIMES.includes(body.mimeType as ProofMime)) throw new HttpError(415, 'badType', 'PDF, JPG or PNG only');
    if (base64Size(body.dataBase64) > MAX_PROOF_BYTES) throw new HttpError(413, 'tooLarge', 'Files are limited to 5 MB');
    const bytes = fromBase64(body.dataBase64);
    if (!bytes || bytes.length === 0) badRequest('dataBase64 is not base64');
    if (bytes!.length > MAX_PROOF_BYTES) throw new HttpError(413, 'tooLarge', 'Files are limited to 5 MB');
    if (sniffMime(bytes!) !== body.mimeType) throw new HttpError(415, 'badType', 'The file is not the PDF, JPG or PNG it says it is');
    const id = svc.db.nextId(`F-${e.id}-`);
    const rec: FileRecord = { id, employeeId: e.id, fileName: body.fileName.trim().slice(0, 200), mimeType: body.mimeType, sizeBytes: bytes!.length, uploadedAt: svc.now };
    await svc.opts.files.put(id, bytes!);
    svc.db.put('files', rec);
    return { fileId: id, fileName: rec.fileName, mimeType: rec.mimeType, sizeBytes: rec.sizeBytes, fileUrl: fileUrl(id), uploadedAt: rec.uploadedAt };
  },

  'PUT /api/requests/:id/proofs/:proofId': ({ svc, who, params, body }) => {
    const by = svc.deskWrite(who);
    const r = svc.request(params.id);
    const problem = proofFactsProblem(body);
    if (problem) badRequest(problem);
    const pid = params.proofId;
    const p = r.proofs.find((x) => x.id === pid) ?? r.appeal?.proofs.find((x) => x.id === pid) ?? notFound(`proof ${pid}`);
    const next = applyProofFacts(p, body);
    const fix = (x: Proof) => (x.id === pid ? next : x);
    const facts = [next.amountChf !== undefined ? `${fmtChf(next.amountChf)}` : null, next.documentDate ?? null, next.item ?? null, next.coversPeriod ? `${next.coversPeriod.from}–${next.coversPeriod.to}` : null].filter(Boolean).join(', ');
    return svc.db.put('requests', {
      ...r,
      proofs: r.proofs.map(fix),
      ...(r.appeal ? { appeal: { ...r.appeal, proofs: r.appeal.proofs.map(fix) } } : {}),
      history: [...r.history, { at: svc.now, by, kind: 'note', status: r.status, text: `${p.fileName}: ${facts || 'cleared'}`, say: facts ? { key: 'proofChecked', params: { file: p.fileName, facts } } : { key: 'proofCleared', params: { file: p.fileName } } }],
    });
  },
};
