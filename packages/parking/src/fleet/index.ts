/**
 * F2: fleet and business trip rules (pure). The API (apps/parking-api) and the fixture API use the
 * same functions, so mock mode answers like the API.
 */
export * from './availability.js';
export * from './blocks.js';
export * from './policy.js';
export * from './refund.js';
export * from './usage.js';
export { licenceValid, licenceCheckDue, licenceCheckPolicyOf, licenceNeededOf, licenceNoShowsDue, licenceNoShowNews, licenceDeadline, coversCategory, addMonths, KEY_WINDOW_AFTER_MIN, type LicenceCheckDue, type LicenceCheckReason } from './licence.js';
export * from './preview.js';
