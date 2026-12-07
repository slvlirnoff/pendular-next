import type { Notice } from '@pareto/paths/types';
import { useI18n } from '../i18n/index.js';
import { Warning } from './Icons.js';

/** Messages about a disruption or a change, the gravest first; the long text opens on demand. */
export function Notices({ notices }: { notices: Notice[] }) {
  const { t } = useI18n();
  const rank = { severe: 0, warning: 1, info: 2 };
  const sorted = [...notices].sort((a, b) => rank[a.severity] - rank[b.severity]);
  return (
    <ul className="notices">
      {sorted.map((n, i) => (
        <li key={i} className={`notice is-${n.severity}`}>
          <Warning />
          <div>
            {n.text ? (
              <details>
                <summary>{n.title}</summary>
                <p>{n.text}</p>
              </details>
            ) : (
              <p className="notice-title">{n.title}</p>
            )}
            {n.url && (
              <a href={n.url} target="_blank" rel="noreferrer">
                {t('p.trip.more')}
              </a>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
