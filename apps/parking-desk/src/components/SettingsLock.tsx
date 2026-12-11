/**
 * Q11 settings lock (Cyprien 10 Dec): on the settings screens, says whether the settings are open
 * or frozen, since when, by whom and why. Open asks for a reason (several changes then go without
 * asking, each carrying it); Freeze closes them, and each later change asks for its own reason.
 */
import { useState } from 'react';
import { Notice, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAskReason, useConfirm } from './ReasonPrompt.js';
import { useCanWrite } from '../lib/roles.js';
import { fmtDateTime } from '../lib/format.js';
import { useReadOnly } from '../lib/data.js';

export function SettingsLock({ greyed = false, writersOnly = false }: { greyed?: boolean; writersOnly?: boolean } = {}) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const lock = useRoute('GET /api/settings/lock', {});
  const users = useRoute('GET /api/demo/users', {});
  const canWrite = useCanWrite('config');
  const askReason = useAskReason();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  // Layout round 2 (M3): the note keeps its place while it loads.
  const me = useRoute('GET /api/me', {});
  const readOnly = useReadOnly();
  if (lock.state === 'loading' || (writersOnly && me.state === 'loading')) return <div className="dk-lock-ph" aria-hidden="true" />;
  if (writersOnly && readOnly) return null;
  if (lock.state !== 'ok') return null;
  const l = lock.data;
  const open = l.state === 'open';
  const by = l.by ? ((users.state === 'ok' ? users.data.desk.find((u) => u.id === l.by)?.name : undefined) ?? l.by) : null;
  const act = async (what: 'open' | 'freeze') => {
    setError(null);
    try {
      if (what === 'open') {
        // R2 (run 5 A-09): its own words, not "Reason for the change".
        const reason = await askReason({ title: t('d.lock.openTitle'), note: t('d.lock.openWhy'), go: t('d.lock.openGo') });
        if (!reason) return;
        await client.call('POST /api/settings/open', { body: { reason } });
      } else {
        if (!(await confirm({ title: t('d.lock.freezeConfirm'), go: t('d.lock.freeze') }))) return;
        await client.call('POST /api/settings/freeze', { body: {} });
      }
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="dk-lock" data-state={l.state}>
      <Notice
        tone={open ? 'warn' : 'locked'}
        testId="settings-lock"
        title={open ? t('d.lock.open') : t('d.lock.frozen')}
        action={
          canWrite ? (
            <button type="button" className={open ? 'pd-btn pri' : 'pd-btn'} onClick={() => act(open ? 'freeze' : 'open')} data-testid="settings-lock-toggle">
              {open ? t('d.lock.freeze') : t('d.lock.openFor')}
            </button>
          ) : null
        }
      >
        {[l.at && by ? t('d.lock.since', { when: fmtDateTime(l.at, lang), by }) : open ? t('d.lock.firstSetup') : null, open && l.reason ? `« ${l.reason} »` : null, open ? t('d.lock.openNote') : t(greyed ? 'd.lock.frozenGreyed' : 'd.lock.frozenNote')].filter(Boolean).join(' · ')}
        {error ? <span className="pd-error"> {error}</span> : null}
      </Notice>
    </div>
  );
}
