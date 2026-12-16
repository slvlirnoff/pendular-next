/**
 * Q11 (audit, Cyprien 10 Dec): a change that needs a reason (settings, roles, overrides, ending a
 * grant, refusing) and has none in its form asks for one here before it is sent; the reason goes
 * with the call (X-Audit-Reason) and into the audit log. `useAction` asks through this provider.
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { FormActions, Panel, useI18n } from '@pareto/parking-ui';

/** Words of the dialog when the default ("Reason for the change") does not fit: opening the settings, an export, an erasure. */
export interface AskWords {
  title?: string;
  note?: string;
  go?: string;
}
type Ask = (words?: AskWords) => Promise<string | null>;
const Ctx = createContext<Ask | null>(null);

/** Layout round 2 (M1): a yes/no question in the desk's own dialog, not the browser's. */
type Confirm = (words: { title: string; note?: string; go: string }) => Promise<boolean>;
const ConfirmCtx = createContext<Confirm | null>(null);

/** Asks a yes/no question; false when cancelled. Without the provider (tests), resolves false at once. */
export function useConfirm(): Confirm {
  return useContext(ConfirmCtx) ?? (async () => false);
}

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
  const [question, setQuestion] = useState<{ title: string; note?: string; go: string } | null>(null);
  const answer = useRef<((v: boolean) => void) | null>(null);
  const confirm = useCallback<Confirm>(
    (w) =>
      new Promise((resolve) => {
        answer.current = resolve;
        setQuestion(w);
      }),
    [],
  );
  const reply = (v: boolean) => {
    setQuestion(null);
    answer.current?.(v);
    answer.current = null;
  };
  const ok = text.trim().length >= 3;
  return (
    <Ctx.Provider value={ask}>
      <ConfirmCtx.Provider value={confirm}>
      {children}
      {question ? (
        <Panel
          kind="dialog"
          title={question.title}
          onClose={() => reply(false)}
          testId="confirm-prompt"
          footer={
            <FormActions onCancel={() => reply(false)} cancelLabel={t('d.reason.cancel')}>
              <button type="button" className="pd-btn pri" autoFocus onClick={() => reply(true)} data-testid="confirm-go">
                {question.go}
              </button>
            </FormActions>
          }
        >
          {question.note ? <p className="pd-k pd-m0">{question.note}</p> : null}
        </Panel>
      ) : null}
      {open ? (
        <Panel
          kind="dialog"
          title={words.title ?? t('d.reason.title')}
          onClose={() => close(null)}
          testId="reason-prompt"
          footer={
            <FormActions onCancel={() => close(null)} cancelLabel={t('d.reason.cancel')}>
              <button type="submit" form="q11-form" className="pd-btn pri" disabled={!ok}>
                {words.go ?? t('d.reason.go')}
              </button>
            </FormActions>
          }
        >
          <form
            id="q11-form"
            className="pd-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (ok) close(text.trim());
            }}
          >
            <p className="pd-k pd-m0">{words.note ?? t('d.reason.note')}</p>
            <label className="dk-field">
              <span className="pd-k">{t('d.reason.label')}</span>
              <input className="dk-input" autoFocus value={text} placeholder={t('d.reason.ph')} onChange={(e) => setText(e.target.value)} data-testid="reason-input" />
            </label>
          </form>
        </Panel>
      ) : null}
      </ConfirmCtx.Provider>
    </Ctx.Provider>
  );
}
