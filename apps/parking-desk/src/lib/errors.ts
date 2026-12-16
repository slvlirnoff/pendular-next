import { PlainApiError } from '@pareto/parking-ui';
import { ApiCallError } from '@pareto/parking/contract';

/**
 * The sentence for a failed call. Calls made through ApiProvider already carry a plain sentence in
 * the page's language (U4a, parking-ui errors.ts); other errors keep the API's own sentence,
 * without the route and status code in front.
 */
export function errorText(e: unknown): string {
  if (e instanceof PlainApiError) return e.message;
  if (e instanceof ApiCallError) return typeof e.body === 'string' ? e.body : e.body.message || e.body.error;
  if (e instanceof Error) {
    // A call error rebuilt elsewhere: "PUT /api/x: 400 badRequest: The message".
    const m = /^[A-Z]+ \S+: \d{3} \w+: (.*)$/s.exec(e.message);
    return m ? m[1]! : e.message;
  }
  return String(e);
}
