/**
 * A link that opens a stored file (receipt, proof) in a new tab. A plain link cannot: the API needs
 * the demo user's header, and mock mode serves `data:` URLs that browsers refuse to open as a page.
 * So the file is fetched with the header and opened as a blob: URL.
 */
import { useState, type ReactNode } from 'react';
import { DEMO_USER_HEADER } from '@pareto/parking/contract';
import { useApi, useI18n } from '@pareto/parking-ui';

export function FileLink({ url, children }: { url: string; children: ReactNode }) {
  const { user } = useApi();
  const { t } = useI18n();
  const [error, setError] = useState<'blocked' | 'failed' | null>(null);
  const open = async () => {
    setError(null);
    // Open the tab now (inside the click), fill it once the file is here: popup blockers allow that.
    // Never leave the desk page when the tab is refused: say so instead.
    const tab = window.open('', '_blank');
    if (!tab) return setError('blocked');
    tab.opener = null;
    try {
      const r = await fetch(url, url.startsWith('data:') ? {} : { headers: { [DEMO_USER_HEADER]: user } });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      const href = URL.createObjectURL(blob);
      tab.location.href = href;
      setTimeout(() => URL.revokeObjectURL(href), 10 * 60_000);
    } catch {
      tab.close();
      setError('failed');
    }
  };
  return (
    <>
      <a
        href={url.startsWith('data:') ? '#' : url}
        onClick={(e) => {
          e.preventDefault();
          void open();
        }}
      >
        {children}
      </a>
      {error ? (
        <span className="pd-error" role="alert">
          {' '}
          {t(error === 'blocked' ? 'd.fx.file.blocked' : 'd.fx.file.failed')}
        </span>
      ) : null}
    </>
  );
}
