/**
 * Reports and exports (T10): the XLSX writer and the desk's workbooks (browser-safe), and the
 * report's figures. The PDF renderer is node only: import it from `@pareto/parking/report/pdf`.
 */
export * from './xlsx.js';
export * from './data.js';
export * from './workbooks.js';
export * from './fleetWorkbook.js';
export * from './climateWorkbook.js';
export * from './parkingUseWorkbook.js';
