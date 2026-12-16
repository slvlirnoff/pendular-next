import { postgresStore } from '../src/store/postgres.js';
const s = await postgresStore(process.argv[2]!, { external: false });
await s.close();
console.log('migrated');
