import { href, ScreenHead, Show, Stat, useI18n, useRoute } from '@pareto/parking-ui';

/** A1: today's numbers and the requests that need a person. W4 builds the full screen. */
export function Inbox() {
  const { t, l, lang } = useI18n();
  const res = useRoute('GET /api/desk/inbox', {});
  return (
    <Show res={res}>
      {(inbox) => (
        <>
          <ScreenHead id="A1" title={t('d.inbox.title')} sub={new Date(`${inbox.today}T12:00:00`).toLocaleDateString(`${lang}-CH`, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} owner="W4" />
          <div className="pd-stats">
            <Stat label={t('d.inbox.occupancy')} value={`${Math.round((inbox.stats.occupancyToday.used / Math.max(1, inbox.stats.occupancyToday.capacity)) * 100)}%`} sub={`${inbox.stats.occupancyToday.used} / ${inbox.stats.occupancyToday.capacity}`} />
            <Stat label={t('d.inbox.open')} value={inbox.stats.openRequests.total} sub={`${inbox.stats.openRequests.needCheck} · ${inbox.stats.openRequests.waitingForRound}`} />
            {inbox.stats.nextRound ? <Stat label={t('d.inbox.next')} value={`${inbox.stats.nextRound.requests} / ${inbox.stats.nextRound.spaces}`} sub={l(inbox.stats.nextRound.name)} /> : null}
            {inbox.stats.yearly ? <Stat label={t('d.inbox.yearly')} value={inbox.stats.yearly.granted} sub={`${inbox.stats.yearly.waitlisted} · ${inbox.stats.yearly.appealsOpen}`} /> : null}
          </div>
          <section className="pd-card" style={{ padding: 0 }}>
            <h2 style={{ padding: '14px 16px' }}>
              {t('d.inbox.needs')} {inbox.items.length}
            </h2>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('d.col.employee')}</th>
                  <th>{t('d.col.request')}</th>
                  <th>{t('d.col.why')}</th>
                  <th>{t('d.col.standing')}</th>
                  <th>{t('d.col.due')}</th>
                </tr>
              </thead>
              <tbody>
                {inbox.items.map((i) => (
                  <tr key={i.requestId}>
                    <td>
                      <a href={href('requests', i.requestId)}>{i.employee.name}</a>
                      <div className="pd-k">{i.employee.department}</div>
                    </td>
                    <td>{l(i.offer.name)}</td>
                    <td>
                      <span className="pd-pill" style={{ background: 'var(--signal-tint)', color: 'var(--signal)' }}>
                        {i.reasons.join(', ')}
                      </span>{' '}
                      {i.why}
                    </td>
                    <td>{i.standing}</td>
                    <td>{i.dueOn}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </Show>
  );
}
