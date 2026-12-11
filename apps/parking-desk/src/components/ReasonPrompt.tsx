/**
 * Q11 (audit, Cyprien 10 Dec): a change that needs a reason (settings, roles, overrides, ending a
 * grant, refusing) and has none in its form asks for one here before it is sent; the reason goes
 * with the call (X-Audit-Reason) and into the audit log. `useAction` asks through this provider.
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@pareto/parking-ui';

/** Words of the dialog when the default ("Reason for the change") does not fit: opening the settings, an export, an erasure. */
export interface AskWords {
  title?: string;
  note?: string;
  go?: string;
}
type Ask = (words?: AskWords) => Promise<string | null>;
const Ctx = createContext<Ask | null>(null);

/** Asks for a reason; null when cancelled. Without the provider (tests), resolves null at once. */
export function useAskReason(): Ask {
  return useContext(Ctx) ?? (async () => null);
}

export function ReasonProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [words, setWords] = useState<AskWords>({});
  const done = useRef<((v: string | null) => void) | null>(null);
  const ask = useCallback<Ask>(
    (w) =>
      new Promise((resolve) => {
        done.current = resolve;
        setText('');
        setWords(w ?? {});
        setOpen(true);
      }),
    [],
  );
  const close = (v: string | null) => {
    setOpen(false);
    done.current?.(v);
    done.current = null;
  };
  const ok = text.trim().length >= 3;
  return (
    <Ctx.Provider value={ask}>
      {children}
      {open ? (
        <div className="dk-modal-back" role="presentation" onClick={(e) => e.target === e.currentTarget && close(null)}>
          <form
            className="dk-modal pd-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="q11-title"
            data-testid="reason-prompt"
            onKeyDown={(e) => e.key === 'Escape' && close(null)}
            onSubmit={(e) => {
              e.preventDefault();
              if (ok) close(text.trim());
            }}
          >
            <h2 id="q11-title" style={{ margin: 0, fontSize: 18 }}>
              {words.title ?? t('d.reason.title')}
            </h2>
            <p className="pd-k">{words.note ?? t('d.reason.note')}</p>
            <label className="dk-field">
              <span className="pd-k">{t('d.reason.label')}</span>
              <input className="dk-input" autoFocus value={text} placeholder={t('d.reason.ph')} onChange={(e) => setText(e.target.value)} data-testid="reason-input" />
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="pd-btn" onClick={() => close(null)}>
                {t('d.reason.cancel')}
              </button>
              <button type="submit" className="pd-btn pri" disabled={!ok}>
                {words.go ?? t('d.reason.go')}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </Ctx.Provider>
  );
}
