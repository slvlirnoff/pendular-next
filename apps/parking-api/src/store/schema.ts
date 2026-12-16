/**
 * ST10a (storage review, 15 Dec 2026): the typed tables of the collections that grow (Drizzle schema).
 * Each keeps the whole document in `doc` (jsonb) and adds the columns the screens and the engine filter
 * on, generated from the document by Postgres (`generated always as … stored`): a write stays one
 * upsert of the document, and a column can never disagree with it. Indexes on those columns let the
 * repositories (./repos.ts) read "bookings of E-0412 in December", "requests of round X", "grants
 * running on a day" without loading the company.
 *
 * Migration 015 in ./postgres.ts adds these columns to the tables of migration 001 (same names); this
 * file is what the typed queries read. `test/store-schema.test.ts` checks both agree.
 */
import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import type { Booking, Employee, Grant, Notification, ParkingRequest, Round } from '@pareto/parking/types';

const g = (expr: string) => sql.raw(expr);

export const employees = pgTable(
  'employees',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id'),
    doc: jsonb('doc').$type<Employee>().notNull(),
    siteId: text('site_id').generatedAlwaysAs(g(`doc->>'siteId'`)),
    email: text('email').generatedAlwaysAs(g(`lower(doc->>'email')`)),
    leavesOn: text('leaves_on').generatedAlwaysAs(g(`doc->'employment'->>'to'`)),
  },
  (t) => [index('employees_site').on(t.siteId), index('employees_email').on(t.email)],
);

export const bookings = pgTable(
  'bookings',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id'),
    doc: jsonb('doc').$type<Booking>().notNull(),
    date: text('date').generatedAlwaysAs(g(`doc->>'date'`)),
    carParkId: text('car_park_id').generatedAlwaysAs(g(`doc->>'carParkId'`)),
    poolId: text('pool_id').generatedAlwaysAs(g(`doc->>'poolId'`)),
    status: text('status').generatedAlwaysAs(g(`doc->>'status'`)),
    requestId: text('request_id').generatedAlwaysAs(g(`doc->>'requestId'`)),
    roundId: text('round_id').generatedAlwaysAs(g(`doc->>'roundId'`)),
    visitor: boolean('visitor').generatedAlwaysAs(g(`(doc ? 'visitor')`)),
  },
  (t) => [index('bookings_employee_date').on(t.employeeId, t.date), index('bookings_date_car_park').on(t.date, t.carParkId), index('bookings_request').on(t.requestId), index('bookings_round').on(t.roundId)],
);

export const requests = pgTable(
  'requests',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id'),
    doc: jsonb('doc').$type<ParkingRequest>().notNull(),
    offerId: text('offer_id').generatedAlwaysAs(g(`doc->>'offerId'`)),
    roundId: text('round_id').generatedAlwaysAs(g(`doc->>'roundId'`)),
    status: text('status').generatedAlwaysAs(g(`doc->>'status'`)),
    createdAt: text('created_at').generatedAlwaysAs(g(`doc->>'createdAt'`)),
    carParkId: text('car_park_id').generatedAlwaysAs(g(`doc->>'carParkId'`)),
    /** First and last day asked: a period, else the days. */
    firstDay: text('first_day').generatedAlwaysAs(g(`coalesce(doc->'period'->>'from', doc->'dates'->>0)`)),
    lastDay: text('last_day').generatedAlwaysAs(g(`coalesce(doc->'period'->>'to', doc->'dates'->>-1)`)),
  },
  (t) => [index('requests_employee').on(t.employeeId), index('requests_round').on(t.roundId), index('requests_status').on(t.status), index('requests_days').on(t.firstDay, t.lastDay), index('requests_created').on(t.createdAt)],
);

export const grants = pgTable(
  'grants',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id'),
    doc: jsonb('doc').$type<Grant>().notNull(),
    kind: text('kind').generatedAlwaysAs(g(`doc->>'kind'`)),
    offerId: text('offer_id').generatedAlwaysAs(g(`doc->>'offerId'`)),
    carParkId: text('car_park_id').generatedAlwaysAs(g(`doc->>'carParkId'`)),
    poolId: text('pool_id').generatedAlwaysAs(g(`doc->>'poolId'`)),
    requestId: text('request_id').generatedAlwaysAs(g(`doc->>'requestId'`)),
    fromDay: text('from_day').generatedAlwaysAs(g(`doc->>'from'`)),
    /** The last day it runs: an earlier end wins over the planned one. */
    toDay: text('to_day').generatedAlwaysAs(g(`least(doc->>'to', coalesce(doc->>'endedOn', doc->>'to'))`)),
  },
  (t) => [index('grants_employee').on(t.employeeId), index('grants_days').on(t.fromDay, t.toDay), index('grants_request').on(t.requestId), index('grants_car_park').on(t.carParkId)],
);

export const rounds = pgTable(
  'rounds',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id'),
    doc: jsonb('doc').$type<Round>().notNull(),
    kind: text('kind').generatedAlwaysAs(g(`doc->>'kind'`)),
    status: text('status').generatedAlwaysAs(g(`doc->>'status'`)),
    offerId: text('offer_id').generatedAlwaysAs(g(`doc->>'offerId'`)),
    carParkId: text('car_park_id').generatedAlwaysAs(g(`doc->>'carParkId'`)),
    runsAt: text('runs_at').generatedAlwaysAs(g(`doc->>'runsAt'`)),
    coversFrom: text('covers_from').generatedAlwaysAs(g(`doc->'covers'->>'from'`)),
    coversTo: text('covers_to').generatedAlwaysAs(g(`doc->'covers'->>'to'`)),
  },
  (t) => [index('rounds_kind_status').on(t.kind, t.status), index('rounds_covers').on(t.coversFrom, t.coversTo)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id'),
    doc: jsonb('doc').$type<Notification>().notNull(),
    at: text('at').generatedAlwaysAs(g(`doc->>'at'`)),
    readAt: text('read_at').generatedAlwaysAs(g(`doc->>'readAt'`)),
    requestId: text('request_id').generatedAlwaysAs(g(`doc->>'requestId'`)),
  },
  (t) => [index('notifications_employee_at').on(t.employeeId, t.at)],
);

export const TYPED = { employees, bookings, requests, grants, rounds, notifications } as const;
export type TypedName = keyof typeof TYPED;

/**
 * The SQL of migration 015, from the table definitions above: the generated columns and their indexes,
 * added to the tables of migration 001. Kept here so the schema and the migration cannot drift.
 */
export function typedColumnsSql(): string {
  const out: string[] = [];
  const cols: Record<TypedName, [string, string, string][]> = {
    employees: [
      ['site_id', 'text', `doc->>'siteId'`],
      ['email', 'text', `lower(doc->>'email')`],
      ['leaves_on', 'text', `doc->'employment'->>'to'`],
    ],
    bookings: [
      ['date', 'text', `doc->>'date'`],
      ['car_park_id', 'text', `doc->>'carParkId'`],
      ['pool_id', 'text', `doc->>'poolId'`],
      ['status', 'text', `doc->>'status'`],
      ['request_id', 'text', `doc->>'requestId'`],
      ['round_id', 'text', `doc->>'roundId'`],
      ['visitor', 'boolean', `(doc ? 'visitor')`],
    ],
    requests: [
      ['offer_id', 'text', `doc->>'offerId'`],
      ['round_id', 'text', `doc->>'roundId'`],
      ['status', 'text', `doc->>'status'`],
      ['created_at', 'text', `doc->>'createdAt'`],
      ['car_park_id', 'text', `doc->>'carParkId'`],
      ['first_day', 'text', `coalesce(doc->'period'->>'from', doc->'dates'->>0)`],
      ['last_day', 'text', `coalesce(doc->'period'->>'to', doc->'dates'->>-1)`],
    ],
    grants: [
      ['kind', 'text', `doc->>'kind'`],
      ['offer_id', 'text', `doc->>'offerId'`],
      ['car_park_id', 'text', `doc->>'carParkId'`],
      ['pool_id', 'text', `doc->>'poolId'`],
      ['request_id', 'text', `doc->>'requestId'`],
      ['from_day', 'text', `doc->>'from'`],
      ['to_day', 'text', `least(doc->>'to', coalesce(doc->>'endedOn', doc->>'to'))`],
    ],
    rounds: [
      ['kind', 'text', `doc->>'kind'`],
      ['status', 'text', `doc->>'status'`],
      ['offer_id', 'text', `doc->>'offerId'`],
      ['car_park_id', 'text', `doc->>'carParkId'`],
      ['runs_at', 'text', `doc->>'runsAt'`],
      ['covers_from', 'text', `doc->'covers'->>'from'`],
      ['covers_to', 'text', `doc->'covers'->>'to'`],
    ],
    notifications: [
      ['at', 'text', `doc->>'at'`],
      ['read_at', 'text', `doc->>'readAt'`],
      ['request_id', 'text', `doc->>'requestId'`],
    ],
  };
  for (const [table, list] of Object.entries(cols)) for (const [c, type, expr] of list) out.push(`alter table parking.${table} add column if not exists ${c} ${type} generated always as (${expr}) stored`);
  const idx: [string, string, string][] = [
    ['employees_site', 'employees', 'site_id'],
    ['employees_email', 'employees', 'email'],
    ['bookings_employee_date', 'bookings', 'employee_id, date'],
    ['bookings_date_car_park', 'bookings', 'date, car_park_id'],
    ['bookings_request', 'bookings', 'request_id'],
    ['bookings_round', 'bookings', 'round_id'],
    ['requests_employee', 'requests', 'employee_id'],
    ['requests_round', 'requests', 'round_id'],
    ['requests_status', 'requests', 'status'],
    ['requests_days', 'requests', 'first_day, last_day'],
    ['requests_created', 'requests', 'created_at'],
    ['grants_employee', 'grants', 'employee_id'],
    ['grants_days', 'grants', 'from_day, to_day'],
    ['grants_request', 'grants', 'request_id'],
    ['grants_car_park', 'grants', 'car_park_id'],
    ['rounds_kind_status', 'rounds', 'kind, status'],
    ['rounds_covers', 'rounds', 'covers_from, covers_to'],
    ['notifications_employee_at', 'notifications', 'employee_id, at'],
  ];
  for (const [name, table, on] of idx) out.push(`create index if not exists ${name} on parking.${table} (${on})`);
  return out.join(';\n');
}
