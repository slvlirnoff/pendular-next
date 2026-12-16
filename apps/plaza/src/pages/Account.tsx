import { useEffect, useState } from 'react';
import { api, type OrderLine } from '../api';
import { Link, useApp } from '../App';
import { chf, ddmmyyyy } from '../format';
import type { Key } from '../i18n';

/** The signed-in customer's orders (SwissPass account), newest first. */
export function AccountPage() {
  const { t, customer, lang } = useApp();
  const [orders, setOrders] = useState<OrderLine[] | null>(null);
  useEffect(() => {
    if (!customer) return;
    api.orders().then((r) => setOrders(r.orders)).catch(() => setOrders([]));
  }, [customer]);

  if (!customer) {
    return (
      <div className="card card-pad">
        <h1>{t('accountTitle')}</h1>
        <p className="muted" style={{ margin: 0 }}>{t('accountSignIn')}</p>
        <div><a className="cta" href={api.loginUrl('/account', undefined, lang)}>{t('signIn')}</a></div>
      </div>
    );
  }
  return (
    <section className="card card-pad">
      <h1>{t('accountTitle')}</h1>
      <span className="small muted">{customer.firstName} {customer.lastName} · {customer.email}</span>
      {orders === null && <p className="muted">{t('loading')}</p>}
      {orders?.length === 0 && <p className="muted">{t('accountEmpty')}</p>}
      {!!orders?.length && (
        <table className="orders">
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
                <td>{o.from} → {o.to}</td>
                <td>{o.departure ? ddmmyyyy(o.departure) : ''}</td>
                <td className="tab">{o.travellers}</td>
                <td>{t(`order_${o.status}` as Key)}</td>
                <td className="tab">{chf(o.paid - o.refunded)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
