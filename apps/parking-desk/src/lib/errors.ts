import { ApiCallError } from '@pareto/parking/contract';

/**
 * The API's sentence for a failed call, without the route and status code in front
 * ("The pools hold 361 spaces, more than the car park's 340"), or the error's text.
 */
export function errorText(e: unknown): string {
  if (e instanceof ApiCallError) return typeof e.body === 'string' ? e.body : e.body.message || e.body.error;
  if (e instanceof Error) {
    // A call error rebuilt elsewhere: "PUT /api/x: 400 badRequest: The message".
    const m = /^[A-Z]+ \S+: \d{3} \w+: (.*)$/s.exec(e.message);
    return m ? m[1]! : e.message;
  }
  return String(e);
}
