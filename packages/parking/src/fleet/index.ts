/**
 * F2: fleet and business trip rules (pure). The API (apps/parking-api) and the fixture API use the
 * same functions, so mock mode answers like the API.
 */
export * from './availability.js';
export * from './blocks.js';
export * from './policy.js';
export * from './refund.js';
export * from './usage.js';
export { licenceValid } from './licence.js';
export * from './preview.js';
