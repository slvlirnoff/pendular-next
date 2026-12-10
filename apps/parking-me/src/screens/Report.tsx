/**
 * B5 (QW1, QW6): "Space taken or car park full" on Today: logs an incident for the desk with the
 * plate and the place, then offers today's nearest free day space (no charge). The site's help
 * line (barrier or reception phone, Company configuration) shows here, under Today and in Messages.
 */
import { useState } from 'react';
import type { CompanySetup, MeIncidentResult } from '@pareto/parking/contract';
import { useI18n, useRoute } from '@pareto/parking-ui';
import { useAct } from '../lib/ui.js';

/** The help line of a site: "Barrier or badge not working? 021 555 44 12 (07:00–19:00)". */
export function HelpLine({ co, siteId, compact }: { co: CompanySetup; siteId: string; compact?: boolean }) {
  const { t } = useI18n();
  const h = co.sites.find((s) => s.id === siteId)?.helpLine;
  if (!h) return null;
  const tel = h.phone.replace(/[^\d+]/g, '');
  return (
    <p className={compact ? 'pd-k me-help' : 'pd-card me-help'} data-testid="help-line" style={{ margin: compact ? 0 : undefined }}>
      {t('m.b5.help')}{' '}
      <a href={`tel:${tel}`}>{h.phone}</a>
      {h.hours ? ` · ${h.hours}` : ''}
    </p>
  );
}

/** The help line of the signed-in employee's site (Messages). */
export function MyHelpLine() {
  const co = useRoute('GET /api/company', {});
  const me = useRoute('GET /api/me', {});
  if (co.state !== 'ok' || me.state !== 'ok' || me.data.kind !== 'employee') return null;
  return <HelpLine co={co.data} siteId={me.data.employee.siteId} />;
}

/** Today: report a taken space or a full car park; then park on the space offered. */
export function ReportProblem({ co, siteId, carParkId, space }: { co: CompanySetup; siteId: string; carParkId?: string; space?: string }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const parks = co.carParks.filter((c) => c.siteId === siteId && c.kind !== 'rented');
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'spaceTaken' | 'full'>(space ? 'spaceTaken' : 'full');
  const [park, setPark] = useState(carParkId ?? parks[0]?.id ?? '');
  const [plate, setPlate] = useState('');
  const [where, setWhere] = useState(space ?? '');
  const [text, setText] = useState('');
  const [sent, setSent] = useState<MeIncidentResult | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const name = (id: string) => co.carParks.find((c) => c.id === id)?.name ?? id;
  if (!parks.length) return null;
  if (!open)
    return (
      <section className="me-stack" style={{ gap: 6 }}>
        <button type="button" className="pd-btn" onClick={() => setOpen(true)} data-testid="report-open">
          {t('m.b5.report')}
        </button>
        <HelpLine co={co} siteId={siteId} compact />
      </section>
    );
  return (
    <section className="pd-card me-stack" aria-labelledby="report-h" data-testid="report">
      <h2 id="report-h" className="me-h2" style={{ marginTop: 0 }}>
        {t('m.b5.report')}
      </h2>
      {sent ? (
        <>
          <p role="status" className="me-ok" style={{ margin: 0 }}>
            {t('m.b5.sent')}
          </p>
          {taken ? (
            <p role="status" style={{ margin: 0 }}>
              <b>{taken}</b>
            </p>
          ) : sent.nearest ? (
            <>
              <p style={{ margin: 0 }}>{t(sent.nearest.sameCarPark ? 'm.b5.nearSame' : 'm.b5.nearOther', { carPark: name(sent.nearest.carParkId), n: sent.nearest.free })}</p>
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/incidents/:id/take', { params: { id: sent.incident.id } }), () => setTaken(t('m.b5.taken', { carPark: name(sent.nearest!.carParkId) })))}>
                {t('m.b5.take', { carPark: name(sent.nearest.carParkId) })}
              </button>
            </>
          ) : (
            <p style={{ margin: 0 }}>{t(sent.noRightToday ? 'm.b5.noRight' : 'm.b5.noneFree')}</p>
          )}
        </>
      ) : (
        <form
          className="me-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              async (c) => setSent(await c.call('POST /api/me/incidents', { body: { kind, carParkId: park, ...(kind === 'spaceTaken' && plate.trim() ? { plate: plate.trim() } : {}), ...(kind === 'spaceTaken' && where.trim() ? { space: where.trim() } : {}), ...(text.trim() ? { text: text.trim() } : {}) } })),
            );
          }}
        >
          <fieldset className="me-row" style={{ border: 0, padding: 0, margin: 0, gap: 12, flexWrap: 'wrap' }}>
            <legend className="pd-k">{t('m.b5.what')}</legend>
            <label>
              <input type="radio" name="b5-kind" checked={kind === 'spaceTaken'} onChange={() => setKind('spaceTaken')} /> {t('m.b5.kind.spaceTaken')}
            </label>
            <label>
              <input type="radio" name="b5-kind" checked={kind === 'full'} onChange={() => setKind('full')} /> {t('m.b5.kind.full')}
            </label>
          </fieldset>
          {parks.length > 1 ? (
            <label>
              <span>{t('m.b5.carPark')}</span>
              <select className="pd-select" value={park} onChange={(e) => setPark(e.target.value)}>
                {parks.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {kind === 'spaceTaken' ? (
            <>
              <label>
                <span>{t('m.b5.plate')}</span>
                <input className="dk-input" value={plate} maxLength={20} placeholder="VD 000 000" onChange={(e) => setPlate(e.target.value)} />
              </label>
              <label>
                <span>{t('m.b5.space')}</span>
                <input className="dk-input" value={where} maxLength={40} onChange={(e) => setWhere(e.target.value)} />
              </label>
            </>
          ) : null}
          <label>
            <span>{t('m.b5.note')}</span>
            <input className="dk-input" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} />
          </label>
          <span className="me-row" style={{ gap: 8 }}>
            <button type="submit" className="pd-btn pri" disabled={busy || !park}>
              {t('m.b5.send')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setOpen(false)}>
              {t('m.b5.cancel')}
            </button>
          </span>
        </form>
      )}
      {error ? <p className="pd-error">{error}</p> : null}
      <HelpLine co={co} siteId={siteId} compact />
    </section>
  );
}
