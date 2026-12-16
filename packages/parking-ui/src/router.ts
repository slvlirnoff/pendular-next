/** A tiny hash router: "#/rounds/round-yearly-2027-lhq" → ["rounds", "round-yearly-2027-lhq"]. */
import { useEffect, useState } from 'react';

export function useHashPath(): string[] {
  const read = () => location.hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean).map(decodeURIComponent);
  const [path, setPath] = useState(read);
  useEffect(() => {
    const on = () => setPath(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return path;
}

export const href = (...parts: string[]) => '#/' + parts.map(encodeURIComponent).join('/');
