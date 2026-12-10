/** Travel policy (F9, A19): preview a trip under a policy being edited. Rules in `@pareto/parking/contract` (travelPolicy.ts), shared with mock mode. */
import { policyPreview, TravelPolicyError, type PolicyPreviewBody } from '@pareto/parking/contract';
import { HttpError } from '../service.js';
import type { Handlers } from './router.js';

export const travelRoutes: Handlers = {
  'POST /api/travel/policy/preview': ({ svc, who, body }) => {
    svc.deskRead(who);
    try {
      return policyPreview(body as PolicyPreviewBody, {
        trips: () => svc.db.all('businessTrips'),
        employee: (id) => svc.db.get('employees', id),
        config: () => svc.config,
      });
    } catch (e) {
      if (e instanceof TravelPolicyError) throw new HttpError(e.status, e.status === 404 ? 'notFound' : 'badRequest', e.message);
      throw e;
    }
  },
};
