import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../../parking-api/src/app.js';
const api = await openApp(loadFixtures(), { startState: '/tmp/wq1/state.json', startAudit: '/tmp/wq1/audit.json.gz' });
const r = await api.app.request('/api/audit?limit=3', { headers: { 'X-Demo-User': 'desk-audit' } });
console.log(r.status, (await r.text()).slice(0, 800));
