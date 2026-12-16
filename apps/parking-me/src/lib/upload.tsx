/**
 * Proof upload (T11): the employee picks a PDF or a photo; it goes to POST /api/files at once
 * and the form keeps the file id. The desk (and only the desk, and the employee) can open it.
 */
import { useState } from 'react';
import { ApiCallError, type ProofInput, type StoredFile } from '@pareto/parking/contract';
import type { DocumentKind } from '@pareto/parking';
import { MAX_PROOF_BYTES, PROOF_ACCEPT, PROOF_MIMES, type ProofMime } from '@pareto/parking/proofs';
import { useApi, useI18n, FileInput } from '@pareto/parking-ui';

export { PROOF_ACCEPT };

/** Why a picked file cannot be sent (a translator key), or null. */
export function fileProblem(f: { type: string; size: number; name: string }): string | null {
  const type = f.type || (/\.pdf$/i.test(f.name) ? 'application/pdf' : /\.jpe?g$/i.test(f.name) ? 'image/jpeg' : /\.png$/i.test(f.name) ? 'image/png' : '');
  if (!PROOF_MIMES.includes(type as ProofMime)) return 'm.up.badType';
  if (f.size > MAX_PROOF_BYTES) return 'm.up.tooBig';
  return null;
}

/** "1.2 MB", "340 kB". */
export const fmtSize = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} kB`);

async function readBase64(file: File): Promise<string> {
  const url = await new Promise<string>((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => ko(r.error);
    r.readAsDataURL(file);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** Sends one file; the stored file, or throws with a translator key. */
export function useUpload() {
  const { client } = useApi();
  return async (file: File): Promise<StoredFile> => {
    const problem = fileProblem(file);
    if (problem) throw new Error(problem);
    const mimeType = (PROOF_MIMES.includes(file.type as ProofMime) ? file.type : /\.pdf$/i.test(file.name) ? 'application/pdf' : /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg') as ProofMime;
    try {
      return await client.call('POST /api/files', { body: { fileName: file.name, mimeType, dataBase64: await readBase64(file) } });
    } catch (e) {
      const status = e instanceof ApiCallError ? e.status : 0;
      throw new Error(status === 415 ? 'm.up.badType' : status === 413 ? 'm.up.tooBig' : 'm.up.failed');
    }
  };
}

type Up = { state: 'idle' } | { state: 'busy'; name: string } | { state: 'error'; key: string };

/**
 * One document of a kind: pick, upload, show what was sent. `value` is the proof the form holds;
 * `onChange(undefined)` when removed.
 */
export function ProofField({ kind, label, value, onChange }: { kind: DocumentKind; label: string; value: ProofInput | undefined; onChange(p: ProofInput | undefined): void }) {
  const { t } = useI18n();
  const upload = useUpload();
  const [up, setUp] = useState<Up>({ state: 'idle' });
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setUp({ state: 'busy', name: file.name });
    try {
      const f = await upload(file);
      onChange({ kind, fileName: f.fileName, fileId: f.fileId });
      setUp({ state: 'idle' });
    } catch (e) {
      onChange(undefined);
      setUp({ state: 'error', key: (e as Error).message });
    }
  };
  return (
    <div className="me-file">
      <span>{label}</span>
      <FileInput accept={PROOF_ACCEPT} onFiles={(f) => void pick(f[0])} disabled={up.state === 'busy'} />
      {up.state === 'busy' ? <small className="pd-k">{t('m.up.sending', { name: up.name })}</small> : null}
      {up.state === 'error' ? <small className="pd-error" role="alert">{t(up.key)}</small> : null}
      {up.state === 'idle' && value?.fileId ? <small className="me-up-ok">✓ {t('m.up.sent', { name: value.fileName })}</small> : null}
      <small className="pd-k">{t('m.form.docHelp')}</small>
    </div>
  );
}

/** Several attachments (appeal): each uploaded as it is picked, listed with a remove button. */
export function Attachments({ kind, value, onChange }: { kind: DocumentKind; value: ProofInput[]; onChange(p: ProofInput[]): void }) {
  const { t } = useI18n();
  const upload = useUpload();
  const [up, setUp] = useState<Up>({ state: 'idle' });
  const pick = async (files: File[] | FileList | null) => {
    let next = value;
    for (const file of Array.from(files ?? [])) {
      setUp({ state: 'busy', name: file.name });
      try {
        const f = await upload(file);
        next = [...next, { kind, fileName: f.fileName, fileId: f.fileId }];
        onChange(next);
        setUp({ state: 'idle' });
      } catch (e) {
        setUp({ state: 'error', key: (e as Error).message });
        return;
      }
    }
  };
  return (
    <div className="me-file">
      <span>{t('m.up.attach')}</span>
      <FileInput multiple accept={PROOF_ACCEPT} onFiles={(f) => void pick(f)} disabled={up.state === 'busy'} />
      {up.state === 'busy' ? <small className="pd-k">{t('m.up.sending', { name: up.name })}</small> : null}
      {up.state === 'error' ? <small className="pd-error" role="alert">{t(up.key)}</small> : null}
      {value.map((p) => (
        <span key={p.fileId ?? p.fileName} className="me-opt-head">
          <small className="me-up-ok">✓ {p.fileName}</small>
          <button type="button" className="pd-btn" onClick={() => onChange(value.filter((x) => x !== p))}>
            {t('m.form.remove')}
          </button>
        </span>
      ))}
      <small className="pd-k">{t('m.up.attachHelp')}</small>
    </div>
  );
}
