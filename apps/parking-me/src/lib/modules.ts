import { modulesOf, type CompanyModules } from '@pareto/parking';
import { useRoute } from '@pareto/parking-ui';

/**
 * The company's modules (fleet, travel expense, carpool): a switched-off module hides its screens
 * and links. While the company loads, everything counts as on (the default), so nothing flickers away
 * for the usual company.
 */
export function useModules(): CompanyModules {
  const company = useRoute('GET /api/company', {});
  return modulesOf(company.state === 'ok' ? company.data.company.config : null);
}
