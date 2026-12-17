/**
 * A name from the feed as Paths shows it: the operator writes itself "mybuxi" (the national feed
 * still says "myBuxi Gotthardregion", "myBuxi-Gotthard"). Only for display: services stay keys as in the feed.
 * In a module of its own, with no import: ticket.ts runs in the browser and must not pull in
 * flex.ts, which imports @pareto/engine (node:fs).
 */
export const operatorName = (s: string): string => s.replace(/\bmyBuxi/g, 'mybuxi');
