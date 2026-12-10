/**
 * A link that opens a stored file (receipt, proof) in a new tab. A plain link cannot: the API needs
 * the demo user's header, and mock mode serves `data:` URLs that browsers refuse to open as a page.
 * So the file is fetched with the header and opened as a blob: URL.
 */
import { useState, type ReactNode } from 'react';
import { DEMO_USER_HEADER } from '@pareto/parking/contract';
import { useApi } from '@pareto/parking-ui';

export function FileLink({ url, children }: { url: string; children: ReactNode }) {
  const { user } = useApi();
  const [error, setError] = useState(false);
  const open = async () => {
    setError(false);
    // Open the tab now (inside the click), fill it once the file is here: popup blockers allow that.
    const tab = window.open('', '_blank');
    try {
      const r = await fetch(url, url.startsWith('data:') ? {} : { headers: { [DEMO_USER_HEADER]: user } });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      const href = URL.createObjectURL(blob);
      if (tab) tab.location.href = href;
      else window.location.assign(href);
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch {
      tab?.close();
      setError(true);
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
      {error ? <span className="pd-error"> ✕</span> : null}
    </>
  );
}
