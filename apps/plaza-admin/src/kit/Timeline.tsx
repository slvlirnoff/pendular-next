/** The partner calls behind a basket or an order, oldest first, each with its raw payload. */
import { useI18n } from '../i18n.js';
import { dateTime, eventName } from '../format.js';
import type { Ev } from '../types.js';
import { Badge } from './Kit.js';

export function Timeline({ events }: { events: Ev[] }) {
  const { t } = useI18n();
  return (
    <ol className="tl">
      {events.map((e) => (
        <li key={e.id}>
          <span className="t">{dateTime(e.ts)}</span>
          <span className="dot"><i className={e.status !== 'ok' ? 'bad' : e.source === 'admin' ? 'admin' : ''} /></span>
          <div className="what">
            <div className="row">
              <b>{eventName(e)}</b>
              <Badge tone="plain">{t(`esrc.${e.source}`)}</Badge>
              <span className="subtle">{t(`edir.${e.direction}`)}{e.duration_ms != null ? ` · ${e.duration_ms} ms` : ''}</span>
              {e.status !== 'ok' && <Badge tone="bad">{e.status}</Badge>}
            </div>
            {Object.keys(e.payload ?? {}).length > 0 && (
              <details>
                <summary>{t('od.raw')}</summary>
                <pre>{JSON.stringify(e.payload, null, 2)}</pre>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
