/** Plaza's e-mails, in the basket's language. Times in Europe/Zurich. */
import { isPdf } from './partners/pdf.js';
import type { Basket, Lang } from './domain/types.js';
import { zurichParts } from './time.js';

type Strings = Record<'subject' | 'booked' | 'order' | 'train' | 'ride' | 'pass' | 'passNo' | 'validTo' | 'pickup' | 'total' | 'open' | 'demo' | 'failSubject' | 'fail', string>;
const T: Record<Lang, Strings> = {
  en: { subject: 'Your Plaza booking', booked: 'Your trip is booked', order: 'Order', train: 'Train ticket', ride: 'mybuxi ride', pass: 'Pass', passNo: 'pass number', validTo: 'to', pickup: 'Pick-up', total: 'Paid', open: 'Show tickets and manage the booking', demo: 'Demo: these tickets are not valid for travel.', failSubject: 'Booking failed, refunded', fail: 'An operator could not confirm your booking. We refunded the full amount to your card.' },
  de: { subject: 'Ihre Plaza-Buchung', booked: 'Ihre Reise ist gebucht', order: 'Bestellung', train: 'Zugbillett', ride: 'mybuxi-Fahrt', pass: 'Abo', passNo: 'Abonummer', validTo: 'bis', pickup: 'Abholung', total: 'Bezahlt', open: 'Billette anzeigen und Buchung verwalten', demo: 'Demo: Diese Billette gelten nicht für die Reise.', failSubject: 'Buchung fehlgeschlagen, erstattet', fail: 'Ein Anbieter konnte Ihre Buchung nicht bestätigen. Wir haben den ganzen Betrag auf Ihre Karte erstattet.' },
  fr: { subject: 'Votre réservation Plaza', booked: 'Votre voyage est réservé', order: 'Commande', train: 'Billet de train', ride: 'Course mybuxi', pass: 'Abonnement', passNo: 'numéro', validTo: 'au', pickup: 'Prise en charge', total: 'Payé', open: 'Voir les billets et gérer la réservation', demo: 'Démo : ces billets ne sont pas valables pour voyager.', failSubject: 'Réservation échouée, remboursée', fail: "Un opérateur n'a pas pu confirmer votre réservation. Nous avons remboursé le montant total sur votre carte." },
  it: { subject: 'La sua prenotazione Plaza', booked: 'Il suo viaggio è prenotato', order: 'Ordine', train: 'Biglietto del treno', ride: 'Corsa mybuxi', pass: 'Abbonamento', passNo: 'numero', validTo: 'al', pickup: 'Partenza', total: 'Pagato', open: 'Mostra i biglietti e gestisci la prenotazione', demo: 'Demo: questi biglietti non sono validi per viaggiare.', failSubject: 'Prenotazione non riuscita, rimborsata', fail: "Un operatore non ha potuto confermare la prenotazione. Abbiamo rimborsato l'importo intero sulla sua carta." },
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const day = (iso: string) => {
  const p = zurichParts(iso);
  return `${p.date.slice(8, 10)}.${p.date.slice(5, 7)}.${p.date.slice(0, 4)} ${p.time}`;
};
const hm = (iso: string) => zurichParts(iso).time;
const date = (iso: string) => day(iso).slice(0, 10);
const chf = (c: number) => `CHF ${(c / 100).toFixed(2)}`;

export function orderMail(b: Basket, web: string) {
  const t = T[b.lang] ?? T.en;
  const link = `${web}/order/${b.id}?t=${b.token}`;
  const rows = b.segments.map((s) => {
    if (s.kind === 'pass') {
      const v = s.pass ?? s.product;
      // A day pass runs to 05:00 the next morning: its last day is the one before.
      const last = (until: string) => date(new Date(Date.parse(until) - (s.product ? 6 * 3600_000 : 1)).toISOString());
      const lastDay = v?.validUntil ? last(v.validUntil) : null;
      const valid = `${date(v?.validFrom ?? s.departure)}${lastDay && lastDay !== date(v!.validFrom) ? ` ${t.validTo} ${lastDay}` : ''}`;
      const no = s.pass?.number ? `, ${t.passNo} ${s.pass.number}` : '';
      return { text: `${t.pass}: ${s.from.name}, ${valid}${no}, ${chf(s.offer?.price.amount ?? 0)}`, html: `<tr><td style="padding:6px 0">${esc(t.pass)}: ${esc(s.from.name)}<br><span style="color:#4b5563">${esc(valid)}${esc(no)}</span></td><td style="text-align:right">${chf(s.offer?.price.amount ?? 0)}</td></tr>` };
    }
    const what = s.kind === 'train' ? t.train : t.ride;
    const when = s.kind === 'ondemand' && s.window ? `${t.pickup} ${hm(s.window.start)}–${hm(s.window.end)}` : day(s.departure);
    return { text: `${what}: ${s.from.name} → ${s.to.name}, ${when}, ${chf(s.offer?.price.amount ?? 0)}`, html: `<tr><td style="padding:6px 0">${esc(what)}<br><span style="color:#4b5563">${esc(s.from.name)} → ${esc(s.to.name)} · ${esc(when)}</span></td><td style="text-align:right">${chf(s.offer?.price.amount ?? 0)}</td></tr>` };
  });
  const paid = b.payment?.amount.amount ?? 0;
  const pdfs = b.segments.flatMap((s, i) =>
    (s.tickets ?? []).flatMap((k, j) => k.documents.filter((d) => isPdf(d.format) && d.content).map((d) => ({ filename: `plaza-${b.orderNo}-${i + 1}-${j + 1}.pdf`, content: Buffer.from(d.content!, 'base64'), contentType: 'application/pdf' }))),
  );
  return {
    subject: `${t.subject} ${b.orderNo}`,
    text: [`${t.booked}.`, `${t.order} ${b.orderNo}`, ...rows.map((r) => r.text), `${t.total}: ${chf(paid)}`, `${t.open}: ${link}`, t.demo].join('\n'),
    html: `<div style="font-family:Inter,Arial,sans-serif;color:#14171a;max-width:560px">
<p style="font-size:20px;font-weight:600;margin:0 0 4px"><span style="color:#1d4ed8">P</span>laza</p>
<h1 style="font-size:22px;margin:16px 0 4px">${esc(t.booked)}</h1>
<p style="color:#4b5563;margin:0 0 16px">${esc(t.order)} ${esc(b.orderNo ?? '')}</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map((r) => r.html).join('')}
<tr><td style="padding-top:8px;border-top:1px solid #e4e7ec;font-weight:600">${esc(t.total)}</td><td style="padding-top:8px;border-top:1px solid #e4e7ec;text-align:right;font-weight:600">${chf(paid)}</td></tr></table>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${esc(t.open)}</a></p>
<p style="color:#636b78;font-size:12px">${esc(t.demo)}</p></div>`,
    ...(pdfs.length ? { attachments: pdfs } : {}),
  };
}

export function failedMail(b: Basket, web: string) {
  const t = T[b.lang] ?? T.en;
  const link = `${web}/order/${b.id}?t=${b.token}`;
  return {
    subject: `Plaza: ${t.failSubject}`,
    text: `${t.fail}\n${link}`,
    html: `<div style="font-family:Inter,Arial,sans-serif"><p>${esc(t.fail)}</p><p><a href="${esc(link)}">${esc(link)}</a></p></div>`,
  };
}

const CANCEL: Record<Lang, { subject: (who: string) => string; body: (who: string, op: string, trip: string, owed: string) => string; open: string }> = {
  en: { subject: (w) => `${w}'s ride was cancelled`, body: (w, op, trip, owed) => `${op} cancelled ${w}'s ride (${trip}). The other tickets stay valid. We owe you ${owed}: Plaza support pays it back to your card.`, open: 'Show the booking' },
  de: { subject: (w) => `Fahrt von ${w} annulliert`, body: (w, op, trip, owed) => `${op} hat die Fahrt von ${w} annulliert (${trip}). Die anderen Billette bleiben gültig. Wir schulden Ihnen ${owed}: der Plaza-Support erstattet den Betrag auf Ihre Karte.`, open: 'Buchung anzeigen' },
  fr: { subject: (w) => `Course de ${w} annulée`, body: (w, op, trip, owed) => `${op} a annulé la course de ${w} (${trip}). Les autres billets restent valables. Nous vous devons ${owed} : le support Plaza les rembourse sur votre carte.`, open: 'Voir la réservation' },
  it: { subject: (w) => `Corsa di ${w} annullata`, body: (w, op, trip, owed) => `${op} ha annullato la corsa di ${w} (${trip}). Gli altri biglietti restano validi. Le dobbiamo ${owed}: il supporto Plaza li rimborsa sulla sua carta.`, open: 'Mostra la prenotazione' },
};

/** The same for a pass (mybuxi withdrew it): the pass's name and number instead of the trip. */
const CANCEL_PASS: typeof CANCEL = {
  en: { subject: (w) => `${w}'s pass was cancelled`, body: (w, op, pass, owed) => `${op} cancelled ${w}'s pass (${pass}). We owe you ${owed}: Plaza support pays it back to your card.`, open: 'Show the order' },
  de: { subject: (w) => `Abo von ${w} storniert`, body: (w, op, pass, owed) => `${op} hat das Abo von ${w} storniert (${pass}). Wir schulden Ihnen ${owed}: der Plaza-Support erstattet den Betrag auf Ihre Karte.`, open: 'Bestellung anzeigen' },
  fr: { subject: (w) => `Abonnement de ${w} annulé`, body: (w, op, pass, owed) => `${op} a annulé l'abonnement de ${w} (${pass}). Nous vous devons ${owed} : le support Plaza les rembourse sur votre carte.`, open: 'Voir la commande' },
  it: { subject: (w) => `Abbonamento di ${w} annullato`, body: (w, op, pass, owed) => `${op} ha annullato l'abbonamento di ${w} (${pass}). Le dobbiamo ${owed}: il supporto Plaza li rimborsa sulla sua carta.`, open: "Mostra l'ordine" },
};

/** The operator cancelled one traveller's ticket: the purchaser is told, and that the money is owed back. */
export function operatorCancelMail(b: Basket, s: Basket['segments'][number], who: string, k: { refundPending?: { amount: number } }, web: string) {
  const pass = s.kind === 'pass';
  const t = (pass ? CANCEL_PASS : CANCEL)[b.lang] ?? (pass ? CANCEL_PASS : CANCEL).en;
  const op = s.gateway === 'smapi' ? 'SBB' : 'mybuxi';
  const trip = pass
    ? `${s.from.name}${s.pass?.number ? ` ${s.pass.number}` : ''}`
    : `${s.from.name} → ${s.to.name}, ${s.window ? `${day(s.window.start)}–${hm(s.window.end)}` : day(s.departure)}`;
  const owed = chf(k.refundPending?.amount ?? 0);
  const link = `${web}/order/${b.id}?t=${b.token}`;
  const text = t.body(who, op, trip, owed);
  return {
    subject: `Plaza ${b.orderNo ?? ''}: ${t.subject(who)}`.replace('Plaza : ', 'Plaza: '),
    text: `${text}\n\n${t.open}: ${link}\n\n${T[b.lang]?.demo ?? T.en.demo}`,
    html: `<p>${esc(text)}</p><p><a href="${esc(link)}">${esc(t.open)}</a></p><p style="color:#6b7280">${esc(T[b.lang]?.demo ?? T.en.demo)}</p>`,
  };
}
