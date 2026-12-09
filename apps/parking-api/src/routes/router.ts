/** Typed handlers: one per contract route, with its params, body and response from `Api`. */
import type { Api, RouteKey } from '@pareto/parking/contract';
import type { Service, Who } from '../service.js';

type Params<K extends RouteKey> = [Api[K]['params']] extends [never] ? Record<string, never> : Api[K]['params'];
type Body<K extends RouteKey> = [Api[K]['body']] extends [never] ? undefined : Api[K]['body'];

export interface Call<K extends RouteKey> {
  svc: Service;
  who: Who;
  params: Params<K>;
  query: URLSearchParams;
  body: Body<K>;
  /**
   * Runs a few store writes as one short transaction (T9). In a write route it runs at once (the
   * route is its transaction); in a GET or a fetch route it waits its turn behind the writes, so
   * a slow live fetch is done outside and only its save is serialized. Absent = run at once.
   */
  save?: Saver;
}

export type Saver = (writes: () => void) => Promise<void>;

export type Handlers = { [K in RouteKey]?: (c: Call<K>) => Api[K]['res'] | Promise<Api[K]['res']> };
