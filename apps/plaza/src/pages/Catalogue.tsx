import { useEffect, useState } from 'react';
import { api, type Zone } from '../api';
import { Link, useApp } from '../App';
import type { Key } from '../i18n';

const howKey: Record<Zone['booking'], Key> = { plaza: 'bookHere', phone: 'byPhone', app: 'byApp', web: 'byWeb' };

export function Catalogue() {
  const { t } = useApp();
  const [zones, setZones] = useState<Zone[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.catalogue().then((c) => setZones(c.zones)).catch((e: Error) => setErr(e.message));
  }, []);
  return (
    <>
      <div className="stack-4">
        <h1>{t('catTitle')}</h1>
        <p className="muted" style={{ margin: 0 }}>{t('catSub')}</p>
      </div>

      <section className="card hero">
        <div className="l">
          <span className="lbl">{t('featured')}</span>
          <h2>{t('gotthardTitle')}</h2>
          <p className="muted small" style={{ margin: 0 }}>{t('gotthardText')}</p>
          <div><Link to="/ride/gotthard" className="cta">{t('bookRide')}</Link></div>
        </div>
        <div className="r">
          <div className="prod"><span>{t('singleRide')}</span><span><b className="tab">CHF 8.00</b> <span className="xs subtle">{t('perSeat')}</span></span></div>
        </div>
      </section>

      <section className="card">
        <div className="card-pad" style={{ paddingBottom: 0 }}><h2>{t('allZones')}</h2></div>
        {err && <div className="card-pad"><div className="notice warn">{t('error', { msg: err })}</div></div>}
        <div className="tablebox">
          <table className="list">
            <thead>
              <tr><th>{t('colZone')}</th><th>{t('colOperator')}</th><th>{t('colRuns')}</th><th>{t('colBooking')}</th><th /></tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.id}>
                  <td><b>{z.name}</b></td>
                  <td>{z.operator}</td>
                  <td className="muted">{z.runs}</td>
                  <td>{t(howKey[z.booking])}{z.bookingNote ? <span className="subtle"> · {z.bookingNote}</span> : null}</td>
                  <td>{z.booking === 'plaza' ? <Link to="/ride/gotthard" className="cta2 cta-s">{t('book')}</Link> : <span className="xs subtle">{t('shownInPaths')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

    </>
  );
}
