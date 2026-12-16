/**
 * N5: the E-mails screen (sent e-mails, the demo's outbox). One title; the filter picks a person
 * by name (not a raw employee id) and the list under it says whose e-mails it shows.
 */
import { useMemo, useState } from 'react';
import { FilterBar, ScreenHead, useI18n } from '@pareto/parking-ui';
import { useStaff } from '../lib/data.js';
import { Outbox } from './Campaign.js';

export function OutboxScreen() {
  const { t } = useI18n();
  const staff = useStaff();
  const [text, setText] = useState('');
  // "Camille Rochat · E-0004" from the list, a typed id, or a full name.
  const id = useMemo(() => {
    const s = text.trim();
    const m = /E-\d+/i.exec(s);
    if (m) return m[0].toUpperCase();
    const hit = Object.entries(staff.names).find(([, n]) => n.toLowerCase() === s.toLowerCase());
    return hit?.[0];
  }, [text, staff.names]);
  const options = useMemo(() => Object.entries(staff.names).sort((a, b) => a[1].localeCompare(b[1])), [staff.names]);
  return (
    <>
      <ScreenHead id="A15" title={t('d.outbox.title')} sub={t('d.outbox.demo')} />
      <Outbox {...(id ? { employeeId: id } : {})} title={id ? t('d.b3.outbox.for', { name: staff.names[id] ?? id }) : t('d.b3.outbox.all')} hideNote filters={<FilterBar>
      <label className="dk-field">
        <span className="pd-k">{t('d.b3.outbox.who')}</span>
        <input className="dk-input" type="search" list="b3-outbox-people" value={text} placeholder={t('d.b3.outbox.whoPh')} onChange={(e) => setText(e.target.value)} data-testid="outbox-person" />
        <datalist id="b3-outbox-people">
          {options.map(([eid, n]) => (
            <option key={eid} value={`${n} · ${eid}`} />
          ))}
        </datalist>
      </label>
      </FilterBar>} />
    </>
  );
}
