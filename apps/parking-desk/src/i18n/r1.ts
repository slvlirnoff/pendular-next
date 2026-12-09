import type { Dicts } from '@pareto/parking-ui';

/** R1 words: each quota day with its own state on the task card (A2). Same keys in the four languages (test). */
export const R1: Dicts = {
  en: {
    'd.task.quotaState': 'Decision',
    'd.task.quota.waiting': 'Waiting',
    'd.task.quota.allowed': 'Allowed',
    'd.task.quota.refused': 'Refused',
    'd.task.quota.cancelled': 'Withdrawn by the employee',
    'd.task.quota.byWhen': '{by}, {when}',
    'd.task.quotaOnlyWaiting': 'Ticks and Allow / Refuse apply to waiting days only. To take back an allowed day, use Withdraw with a reason.',
  },
  fr: {
    'd.task.quotaState': 'Décision',
    'd.task.quota.waiting': 'En attente',
    'd.task.quota.allowed': 'Accordé',
    'd.task.quota.refused': 'Refusé',
    'd.task.quota.cancelled': 'Retiré par l’employé·e',
    'd.task.quota.byWhen': '{by}, {when}',
    'd.task.quotaOnlyWaiting': 'Les coches et Accorder / Refuser ne portent que sur les jours en attente. Pour reprendre un jour accordé, utilisez Retirer avec un motif.',
  },
  de: {
    'd.task.quotaState': 'Entscheid',
    'd.task.quota.waiting': 'Offen',
    'd.task.quota.allowed': 'Erlaubt',
    'd.task.quota.refused': 'Abgelehnt',
    'd.task.quota.cancelled': 'Von der Person zurückgezogen',
    'd.task.quota.byWhen': '{by}, {when}',
    'd.task.quotaOnlyWaiting': 'Häkchen und Erlauben / Ablehnen gelten nur für offene Tage. Einen erlaubten Tag nehmen Sie mit Entziehen und einer Begründung zurück.',
  },
  it: {
    'd.task.quotaState': 'Decisione',
    'd.task.quota.waiting': 'In attesa',
    'd.task.quota.allowed': 'Concesso',
    'd.task.quota.refused': 'Rifiutato',
    'd.task.quota.cancelled': 'Ritirato dalla persona',
    'd.task.quota.byWhen': '{by}, {when}',
    'd.task.quotaOnlyWaiting': 'Le spunte e Concedere / Rifiutare valgono solo per i giorni in attesa. Per ritirare un giorno concesso, usare Ritirare con un motivo.',
  },
};
