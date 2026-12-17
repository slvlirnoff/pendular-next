import { useEffect, useState } from 'react';
import { api, type Catalogue as CatalogueData, type Zone } from '../api';
import { chf } from '../format';
import { Link, PATHS_URL, useApp } from '../App';
import type { Key } from '../i18n';
import { SbbProducts } from '../components/SbbProducts';
import { bookingNote, zoneRuns } from '../zoneRuns';

const howKey: Record<Zone['booking'], Key> = { plaza: 'bookHere', phone: 'byPhone', app: 'byApp', web: 'byWeb' };

export function Catalogue() {
  const { t, lang } = useApp();
  const [zones, setZones] = useState<Zone[]>([]);
  const [cat, setCat] = useState<CatalogueData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.catalogue().then((c) => { setZones(c.zones); setCat(c); }).catch((e: Error) => setErr(e.message));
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
          <div className="prod"><span>{t('singleRide')}</span><span><b className="tab">{chf(cat?.fare.price ?? 800)}</b> <span className="xs subtle">{t('perSeat')}</span></span></div>
          {cat?.passes.map((p) => (
            <Link key={p.product} to={`/pass/${p.product}`} className="prod"><span>{t(`pass_${p.product}` as Key)}</span><b className="tab">{chf(p.price)}</b></Link>
          ))}
        </div>
      </section>

      {cat && <Passes cat={cat} />}
      {cat && <SbbProducts cat={cat} />}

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
                  <td>{z.operator === 'mybuxi' ? 'myBuxi' : z.operator}</td>
                  <td className="muted">{zoneRuns(z.runs, lang)}</td>
                  <td>{t(howKey[z.booking])}{z.bookingNote ? <span className="subtle"> · {bookingNote(z.bookingNote, lang)}</span> : null}</td>
                  <td>{z.booking === 'plaza' ? <Link to="/ride/gotthard" className="cta2 cta-s">{t('book')}</Link> : <a href={PATHS_URL} className="xs">{t('shownInPaths')}</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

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
            <span className="lbl">myBuxi · Gotthard</span>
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
