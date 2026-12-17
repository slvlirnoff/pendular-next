import { useEffect, useState } from 'react';
import { api, type CataloguePass, type PassProduct } from '../api';
import { Link, useApp } from '../App';
import { addDays, Calendar, today } from '../components/Fields';
import { chf, day, zurichNow } from '../format';
import type { Key } from '../i18n';

/** Buy a mybuxi pass: the first day (weekly, monthly pass), then the basket asks for the holder and the payment. */
export function PassPage({ product }: { product: string }) {
  const { t, lang, go } = useApp();
  const [pass, setPass] = useState<CataloguePass | null>(null);
  const [date, setDate] = useState(zurichNow().date);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.catalogue().then((c) => setPass(c.passes.find((p) => p.product === product) ?? null)).catch((e: Error) => setErr(e.message));
  }, [product]);

  if (err) return <div className="notice warn">{t('error', { msg: err })}</div>;
  if (!pass) return <p className="muted">{t('loading')}</p>;

  async function buy() {
    setBusy(true);
    setErr('');
    try {
      const b = await api.buyPass({ product: pass!.product as PassProduct, ...(pass!.days ? { date } : {}), lang });
      go(`/basket/${b.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="stack-4">
        <Link to="/#passes" className="small">{t('passesTitle')}</Link>
        <h1>{t(`pass_${pass.product}` as Key)}</h1>
        <p className="muted" style={{ margin: 0 }}>{t(`passText_${pass.product}` as Key)}</p>
      </div>
      <div className="cols">
        <section className="col-main card card-pad">
          {pass.days ? (
            <div className="field">
              <span>{t('passStart')}</span>
              <div className="passcal"><Calendar labels={{ prev: t('prevMonth'), next: t('nextMonth') }} value={date} onChange={setDate} lang={lang} min={today()} max={addDays(today(), 59)} range={pass.days} /></div>
              <span className="small" style={{ color: 'var(--text)' }}>{t('passValid', { from: day(`${date}T12:00:00Z`, lang), to: day(`${addDays(date, pass.days - 1)}T12:00:00Z`, lang) })}</span>
            </div>
          ) : null}
          <span className="small">{pass.personal ? t('passHolderHint') : t('pass10Hint')}</span>
          <span className="small muted">{t(pass.product === 'MYBUXI_10' ? 'passRefundRule10' : 'passRefundRuleDays')}</span>
          <span className="small muted">{t('fareNoSbb')}</span>
        </section>
        <aside className="col-side card card-pad">
          <h2>{t('summary')}</h2>
          <div className="sumline"><span>{t(`kind_${pass.product === 'MYBUXI_WEEK' ? 'mybuxi-week' : pass.product === 'MYBUXI_MONTH' ? 'mybuxi-month' : 'mybuxi-10'}` as Key)}</span><span className="tab">{chf(pass.price).replace('CHF ', '')}</span></div>
          <div className="sumtotal"><span>{t('total')}</span><span className="tab">{chf(pass.price)}</span></div>
          <button type="button" className="cta wide" disabled={busy} onClick={() => void buy()}>{t('passContinue')}</button>
        </aside>
      </div>
    </>
  );
}
