/**
 * Dashboard (Cyprien 10 Dec): a phone and an envelope beside a person's name. The phone link dials
 * (work mobile, else the internal extension), the envelope opens the mail app with the request in
 * the subject; either one then opens "Log a call or e-mail" already filled in (person, channel,
 * outgoing, the request), so "Last contact" fills in without anyone remembering to log.
 */
import { useState } from 'react';
import type { ContactDetails } from '@pareto/parking/contract';
import { useI18n } from '@pareto/parking-ui';
import { useCanWrite } from '../lib/roles.js';
import { LogContact, type ContactStart } from './LogContact.js';

/** "079 555 12 34" → "+41795551234"; an extension stays as it is (the desk phone dials it). */
export function telHref(n: string): string {
  const d = n.replace(/[^\d+]/g, '');
  return `tel:${d.startsWith('0') && d.length === 10 ? `+41${d.slice(1)}` : d}`;
}

export function mailHref(email: string, subject?: string): string {
  return `mailto:${email}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
}

const PHONE = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
  </svg>
);
const MAIL = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </svg>
);

export function ContactLinks({ employeeId, name, contact, requestId }: { employeeId: string; name: string; contact: ContactDetails | undefined; requestId?: string }) {
  const { t } = useI18n();
  // Logging a contact changes the person's history: only the roles that change people (not HR, finance, fleet).
  const canLog = useCanWrite('people');
  const [log, setLog] = useState<ContactStart | null>(null);
  if (!contact) return null;
  const phone = contact.mobilePhone ?? contact.internalPhone;
  const subject = requestId ? t('d.dash.mailSubject', { id: requestId }) : undefined;
  const summary = subject ? `${subject}: ` : '';
  // The log opens once the phone or mail app has the click (a role that cannot log only gets the link).
  const after = (s: ContactStart) => () => {
    if (canLog) setTimeout(() => setLog(s), 0);
  };
  return (
    <span className="dk-contact" data-testid="contact-links">
      {phone ? (
        <a className="dk-contact-ic" href={telHref(phone)} title={t('d.dash.callNumber', { name, number: phone })} aria-label={t('d.dash.call', { name })} onClick={after({ channel: 'phone', direction: 'out', summary })}>
          {PHONE}
        </a>
      ) : null}
      {contact.email ? (
        <a className="dk-contact-ic" href={mailHref(contact.email, subject)} title={contact.email} aria-label={t('d.dash.mail', { name })} onClick={after({ channel: 'email', direction: 'out', summary })}>
          {MAIL}
        </a>
      ) : null}
      {log ? <LogContact employeeId={employeeId} turn="note" start={log} onClose={() => setLog(null)} /> : null}
    </span>
  );
}

/** "mobile 079 555 12 34 · internal 4412", for the person block. */
export function phoneLine(c: ContactDetails | undefined, t: (k: string, p?: Record<string, string | number>) => string): string {
  if (!c) return '';
  return [c.mobilePhone ? t('d.dash.mobile', { n: c.mobilePhone }) : '', c.internalPhone ? t('d.dash.internal', { n: c.internalPhone }) : ''].filter(Boolean).join(' · ');
}
