/** A ticket's status line, for the shop and Pocket. */
import type { Key } from './i18n';

/** "Active", or who cancelled it and why. */
export function statusLine(k: { status?: string; cancelledBy?: string; cancelReason?: string; provider?: { name: string } }, t: (k: Key, v?: Record<string, string | number>) => string, provider = k.provider?.name ?? '') {
  if (!k.status || k.status === 'active') return t('ticketActive');
  if (k.status === 'cancelled' && k.cancelledBy === 'operator') {
    return `${t('ticketCancelledBy', { provider })}${k.cancelReason ? ` · ${t(`cancelReason_${k.cancelReason}` as Key)}` : ''}`;
  }
  if (k.status === 'used') return t('ticketUsed');
  return t('ticketRefunded');
}
