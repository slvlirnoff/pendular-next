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
}

export type Handlers = { [K in RouteKey]?: (c: Call<K>) => Api[K]['res'] | Promise<Api[K]['res']> };
