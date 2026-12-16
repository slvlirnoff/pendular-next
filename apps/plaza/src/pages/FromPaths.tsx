import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';

/** /basket/new?payload=…: the Book button in Paths. Creates the basket, then shows it. */
export function FromPaths({ payload }: { payload: string }) {
  const { t, lang, go } = useApp();
  const [err, setErr] = useState('');
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    api
      .fromPaths(payload, lang)
      .then((b) => {
        history.replaceState(null, '', `/basket/${b.id}`);
        go(`/basket/${b.id}`);
      })
      .catch((e: Error) => setErr(e.message));
  }, [payload, lang, go]);
  return err ? <div className="notice warn">{t('error', { msg: err })}</div> : <p className="muted">{t('newFromPaths')}</p>;
}
