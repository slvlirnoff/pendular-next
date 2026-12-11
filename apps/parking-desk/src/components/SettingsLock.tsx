/**
 * Q11 settings lock (Cyprien 10 Dec): on the settings screens, says whether the settings are open
 * or frozen, since when, by whom and why. Open asks for a reason (several changes then go without
 * asking, each carrying it); Freeze closes them, and each later change asks for its own reason.
 */
import { useState } from 'react';
import { useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { useAskReason } from './ReasonPrompt.js';
import { useCanWrite } from '../lib/roles.js';
import { fmtDateTime } from '../lib/format.js';

export function SettingsLock() {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const lock = useRoute('GET /api/settings/lock', {});
  const users = useRoute('GET /api/demo/users', {});
  const canWrite = useCanWrite('config');
  const askReason = useAskReason();
  const [error, setError] = useState<string | null>(null);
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
        if (!window.confirm(t('d.lock.freezeConfirm'))) return;
        await client.call('POST /api/settings/freeze', { body: {} });
      }
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="pd-card" data-testid="settings-lock" data-state={l.state} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '10px 14px', marginBottom: 12, background: open ? 'var(--signal-tint)' : undefined }}>
      <strong>{open ? t('d.lock.open') : t('d.lock.frozen')}</strong>
      <span className="pd-k" style={{ flex: 1, minWidth: 200 }}>
        {[l.at && by ? t('d.lock.since', { when: fmtDateTime(l.at, lang), by }) : open ? t('d.lock.firstSetup') : null, open && l.reason ? `« ${l.reason} »` : null, open ? t('d.lock.openNote') : t('d.lock.frozenNote')].filter(Boolean).join(' · ')}
      </span>
      {canWrite ? (
        <button type="button" className={open ? 'pd-btn pri' : 'pd-btn'} onClick={() => act(open ? 'freeze' : 'open')} data-testid="settings-lock-toggle">
          {open ? t('d.lock.freeze') : t('d.lock.openFor')}
        </button>
      ) : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </div>
  );
}
