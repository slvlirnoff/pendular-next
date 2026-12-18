import { useEffect, useState } from 'react';
import { api, type OrderLine, type OwnedPass, type Traveller } from '../api';
import { Link, useApp } from '../App';
import { chf, ddmmyyyy, isoDate } from '../format';
import type { Key } from '../i18n';

/** "Me" (/me, also /account): the signed-in customer's orders (newest first), travel cards, passes, saved travellers, Pocket. */
export function AccountPage({ pocketUrl }: { pocketUrl: string }) {
  const { t, customer, lang, go, refreshMe } = useApp();
  const [orders, setOrders] = useState<OrderLine[] | null>(null);
  const [passes, setPasses] = useState<OwnedPass[]>([]);
  const [people, setPeople] = useState<Traveller[]>([]);
  useEffect(() => {
    if (!customer) return;
    api.orders().then((r) => setOrders(r.orders)).catch(() => setOrders([]));
    api.myPasses().then((r) => setPasses(r.passes)).catch(() => setPasses([]));
    api.companions().then((r) => setPeople(r.companions)).catch(() => setPeople([]));
  }, [customer]);

  if (!customer) {
    return (
      <div className="card card-pad">
        <h1>{t('meTitle')}</h1>
        <p className="muted" style={{ margin: 0 }}>{t('meSignIn')}</p>
        <div><a className="cta" href={api.loginUrl('/me', undefined, lang)}>{t('signIn')}</a></div>
      </div>
    );
  }
  return (
    <>
    <div className="spread mehead">
      <div className="stack-4">
        <h1>{t('meTitle')}</h1>
        <span className="small muted">{customer.firstName} {customer.lastName} · {customer.email}</span>
      </div>
      <button
        type="button"
        className="cta2 cta-s"
        onClick={() => void api.logout().then((r) => {
          if (r.logoutUrl) location.href = r.logoutUrl;
          else {
            refreshMe();
            go('/');
          }
        })}
      >
        {t('signOut')}
      </button>
    </div>
    <section className="card card-pad mepocket">
      <div className="stack-4">
        <h2>{t('mePocketTitle')}</h2>
        <span className="small muted">{t('mePocketText')}</span>
      </div>
      <div><a className="cta" href={pocketUrl}>{t('meOpenPocket')}</a></div>
    </section>
    <section className="card card-pad">
      <h2>{t('meOrders')}</h2>
      {orders === null && <p className="muted loading">{t('loading')}</p>}
      {orders?.length === 0 && <p className="muted">{t('accountEmpty')}</p>}
      {!!orders?.length && (
        <div className="tablebox"><table className="list orders">
          <thead>
            <tr>
              <th>{t('colOrder')}</th>
              <th>{t('colTrip')}</th>
              <th>{t('colDate')}</th>
              <th>{t('travellers')}</th>
              <th>{t('colStatus')}</th>
              <th className="tab">{t('total')}</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td><Link to={`/order/${o.id}`}>{o.orderNo ?? o.id}</Link></td>
                <td>{o.segments.every((k) => k === 'pass') ? o.from : `${o.from} → ${o.to}`}</td>
                <td>{o.departure ? ddmmyyyy(o.departure) : ''}</td>
                <td className="tab">{o.travellers}</td>
                <td>{t(`order_${o.status}` as Key)}</td>
                <td className="tab">{chf(o.paid - o.refunded)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </section>
    {!!customer.cards?.length && (
      <section className="card card-pad">
        <h2>{t('swissPassCards')}</h2>
        {customer.cards.map((p) => (
          <div key={`${p.kind}-${p.number ?? ''}`} className="passline">
            <b>{p.kind === 'ga' ? (p.travelClass === 1 ? t('cardGa1') : t('cardGa')) : p.kind === 'half-fare' ? t('cardHalf') : p.name ?? p.kind}</b>
            <span className="tab">{p.number ?? ''}</span>
            <span className="small muted">
              {p.status === 'active' ? (p.validUntil ? t('cardValidUntil', { date: isoDate(p.validUntil.slice(0, 10)) }) : '') : t('cardRevoked')}
            </span>
          </div>
        ))}
        <span className="xs subtle">{t('swissPassCardsHint')}</span>
      </section>
    )}
    {passes.length > 0 && (
      <section className="card card-pad">
        <h2>{t('myPasses')}</h2>
        {passes.map((p) => (
          <div key={p.number} className="passline">
            <b>{t(`kind_${p.kind}` as Key)}</b>
            <Link to={`/order/${p.orderId}`} className="tab">{p.number}</Link>
            <span className="small muted">
              {p.holder ? `${p.holder.firstName} ${p.holder.lastName} · ` : ''}
              {typeof p.left === 'number' ? t('passLeft', { n: p.left }) : p.validUntil ? t('passValid', { from: ddmmyyyy(p.validFrom), to: ddmmyyyy(new Date(Date.parse(p.validUntil) - 1).toISOString()) }) : ''}
            </span>
          </div>
        ))}
        <div><Link to="/ride/gotthard" className="cta2 cta-s">{t('passBookRide')}</Link></div>
      </section>
    )}
    {people.length > 0 && (
      <section className="card card-pad">
        <h2>{t('savedPeople')}</h2>
        <span className="small muted">{t('savedPeopleHint')}</span>
        <div className="tablebox">
          <table className="list">
            <tbody>
              {people.map((x) => (
                <tr key={`${x.firstName}-${x.lastName}-${x.birthDate}`}>
                  <td>{x.firstName} {x.lastName}</td>
                  <td className="tab">{ddmmyyyy(`${x.birthDate}T12:00:00Z`)}</td>
                  <td>{x.card === 'half-fare' ? t('cardHalf') : x.card === 'ga' ? t('cardGa') : x.card === 'junior' ? t('cardJunior') : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    )}
    </>
  );
}
