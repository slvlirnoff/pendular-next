import { useEffect, useState } from 'react';
import { api, type Catalogue as CatalogueData, type Zone } from '../api';
import { chf } from '../format';
import { Link, useApp } from '../App';
import type { Key } from '../i18n';

const howKey: Record<Zone['booking'], Key> = { plaza: 'bookHere', phone: 'byPhone', app: 'byApp', web: 'byWeb' };

export function Catalogue() {
  const { t, config } = useApp();
  const [zones, setZones] = useState<Zone[]>([]);
  const [cat, setCat] = useState<CatalogueData | null>(null);
  const [err, setErr] = useState('');
  const [reset, setReset] = useState('');
  useEffect(() => {
    api.catalogue().then((c) => { setZones(c.zones); setCat(c); }).catch((e: Error) => setErr(e.message));
  }, []);
  const p = config?.partners ?? {};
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

      {cat && <Passes cat={cat} />}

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

      {config?.demo !== false && (
        <section id="demo" className="card card-pad">
          <h2>{t('demoTitle')}</h2>
          <p style={{ margin: 0 }}>{t('demoReal')}</p>
          <p style={{ margin: 0 }}>{t('demoMock')}</p>
          <p className="muted" style={{ margin: 0 }}>{t('demoStart')}</p>
          <div className="row">
            <span className="lbl">{t('demoConsoles')}</span>
            {p.swisspass && <a href={p.swisspass} target="_blank" rel="noreferrer">SwissPass</a>}
            {p.stripe && <a href={p.stripe} target="_blank" rel="noreferrer">Stripe</a>}
            {p.smapi && <a href={p.smapi} target="_blank" rel="noreferrer">SBB SMAPI</a>}
            {p.ondemand && <a href={p.ondemand} target="_blank" rel="noreferrer">myBuxi</a>}
            {p.mail && <a href={p.mail} target="_blank" rel="noreferrer">{t('demoInbox')}</a>}
          </div>
          <span className="small muted">{config?.publicDemo ? t('demoResetMine') : t('demoResetAll')}</span>
          <div className="row">
            <button
              type="button"
              className="cta2"
              onClick={() =>
                void api.reset().then(() => {
                  sessionStorage.clear();
                  setReset(t('demoResetDone'));
                })
              }
            >
              {t('demoReset')}
            </button>
            {reset && <span className="chip ok">{reset}</span>}
          </div>
        </section>
      )}
    </>
  );
}

/** myBuxi Gotthard passes to buy, the cards that give a discount, and the fare rules as published. */
function Passes({ cat }: { cat: CatalogueData }) {
  const { t } = useApp();
  return (
    <section className="card card-pad" id="passes">
      <div className="stack-4">
        <h2>{t('passesTitle')}</h2>
        <span className="small muted">{t('passesSub')}</span>
      </div>
      <div className="passes">
        {cat.passes.map((p) => (
          <div key={p.product} className="passcard">
            <span className="lbl">mybuxi · Gotthard</span>
            <b>{t(`pass_${p.product}` as Key)}</b>
            <span className="small muted">{t(`passText_${p.product}` as Key)}</span>
            <div className="spread">
              <b className="tab">{chf(p.price)}</b>
              <Link to={`/pass/${p.product}`} className="cta2 cta-s">{t('passBuy')}</Link>
            </div>
          </div>
        ))}
      </div>
      <div className="grid2">
        <div className="stack-4">
          <span className="lbl">{t('fareTitle')}</span>
          <span className="small">{t('fareSingle', { price: chf(cat.fare.price), extra: chf(cat.fare.extraZone) })}</span>
          <span className="small">{t('fareChildren', { free: cat.fare.freeUnder, half: cat.fare.halfUnder - 1 })}</span>
          <span className="small">{t('fareNoSbb')}</span>
        </div>
        <div className="stack-4">
          <span className="lbl">{t('cardsTitle')}</span>
          {cat.cards.map((c) => (
            <span key={c.kind} className="small"><b>{t(`kind_${c.kind}` as Key)}</b> · {t(`cardText_${c.kind}` as Key, { percent: c.percent })}</span>
          ))}
        </div>
      </div>
      <span className="xs subtle">{t('passSource')}</span>
    </section>
  );
}
