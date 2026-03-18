/**
 * Validation mode — compares app output against expected CSV output and runs determinism checks.
 * Validates that imported → exported CSV round-trips produce consistent results.
 */

import { getItemCosts } from './item-cost.js';
import { itemCostsToCSV } from './item-cost.js';
import { getConstructConnectData, getConstructConnectMeta } from './construct-connect.js';
import { constructConnectToCSV } from './construct-connect.js';
import { getProjects } from './projects.js';

/**
 * @typedef {Object} ValidationResult
 * @property {string} projectName
 * @property {string} projectId
 * @property {boolean} itemCostDeterministic
 * @property {boolean} ccDeterministic
 * @property {number} itemCostRowCount
 * @property {number} ccRowCount
 * @property {Array<string>} itemCostDiscrepancies
 * @property {Array<string>} ccDiscrepancies
 * @property {boolean} passed
 */

/**
 * Normalize a CSV string for comparison: trim trailing whitespace per line,
 * normalize line endings to \n, and trim trailing newlines.
 * @param {string} csv
 * @returns {string}
 */
function normalizeCSV(csv) {
  return csv
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');
}

/**
 * Compare two CSV strings line by line and return discrepancies.
 * @param {string} expected
 * @param {string} actual
 * @param {number} [maxDiscrepancies]
 * @returns {Array<string>}
 */
function compareCSVs(expected, actual, maxDiscrepancies = 20) {
  const expLines = normalizeCSV(expected).split('\n');
  const actLines = normalizeCSV(actual).split('\n');
  /** @type {Array<string>} */
  const diffs = [];

  if (expLines.length !== actLines.length) {
    diffs.push(`Row count mismatch: expected ${expLines.length}, got ${actLines.length}`);
  }

  const maxLines = Math.max(expLines.length, actLines.length);
  for (let i = 0; i < maxLines && diffs.length < maxDiscrepancies; i++) {
    const expLine = expLines[i] || '';
    const actLine = actLines[i] || '';
    if (expLine !== actLine) {
      // Find first differing field
      const expFields = expLine.split(',');
      const actFields = actLine.split(',');
      /** @type {Array<string>} */
      const fieldDiffs = [];
      const maxFields = Math.max(expFields.length, actFields.length);
      for (let f = 0; f < maxFields; f++) {
        if ((expFields[f] || '') !== (actFields[f] || '')) {
          fieldDiffs.push(`col ${f}: "${expFields[f] || ''}" vs "${actFields[f] || ''}"`);
          if (fieldDiffs.length >= 3) break;
        }
      }
      diffs.push(`Row ${i + 1}: ${fieldDiffs.join('; ')}`);
    }
  }

  return diffs;
}

/**
 * Fetch the original CSV file for comparison.
 * @param {string} dirName
 * @param {string} fileName
 * @returns {Promise<string|null>}
 */
async function fetchOriginalCSV(dirName, fileName) {
  try {
    const resp = await fetch(`example-estimates/${dirName}/${fileName}`);
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

/**
 * Run determinism check: export twice and compare byte-for-byte.
 * @param {string} projectId
 * @returns {Promise<{itemCostDeterministic: boolean, ccDeterministic: boolean}>}
 */
async function checkDeterminism(projectId) {
  // Item cost: export twice
  const rows1 = await getItemCosts(projectId);
  const csv1a = itemCostsToCSV(rows1);
  const rows2 = await getItemCosts(projectId);
  const csv1b = itemCostsToCSV(rows2);
  const itemCostDeterministic = csv1a === csv1b;

  // Construct connect: export twice
  const ccRows1 = await getConstructConnectData(projectId);
  const ccMeta = await getConstructConnectMeta(projectId);
  const hasTier2 = ccMeta ? !!ccMeta.hasTier2 : false;
  let ccDeterministic = true;
  if (ccRows1.length > 0) {
    const ccCsv1 = constructConnectToCSV(ccRows1, hasTier2);
    const ccRows2 = await getConstructConnectData(projectId);
    const ccCsv2 = constructConnectToCSV(ccRows2, hasTier2);
    ccDeterministic = ccCsv1 === ccCsv2;
  }

  return { itemCostDeterministic, ccDeterministic };
}

/**
 * Find the sample project directory name from the project name.
 * @param {string} projectName
 * @returns {string|null}
 */
function findDirName(projectName) {
  // Convert project name to directory slug
  const slug = projectName
    .toLowerCase()
    .replace(/[()&]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug;
}

/**
 * Validate a single project: compare exports against original CSVs and run determinism check.
 * @param {Record<string, any>} project
 * @param {function(string): void} [onProgress]
 * @returns {Promise<ValidationResult>}
 */
export async function validateProject(project, onProgress) {
  const projectId = project.id;
  const projectName = project.name || '';

  if (onProgress) onProgress(`Validating: ${projectName}...`);

  // Get item cost data and export
  const itemCostRows = await getItemCosts(projectId);
  const exportedItemCostCSV = itemCostsToCSV(itemCostRows);

  // Get construct connect data and export
  const ccRows = await getConstructConnectData(projectId);
  const ccMeta = await getConstructConnectMeta(projectId);
  const hasTier2 = ccMeta ? !!ccMeta.hasTier2 : false;
  const exportedCCCSV = ccRows.length > 0 ? constructConnectToCSV(ccRows, hasTier2) : '';

  // Find original CSVs
  const dirName = findDirName(projectName);
  /** @type {Array<string>} */
  let itemCostDiscrepancies = [];
  /** @type {Array<string>} */
  let ccDiscrepancies = [];

  if (dirName) {
    // Compare item cost CSV
    const originalItemCost = await fetchOriginalCSV(dirName, 'item-cost-csv.csv');
    if (originalItemCost) {
      itemCostDiscrepancies = compareCSVs(originalItemCost, exportedItemCostCSV);
    } else {
      itemCostDiscrepancies = ['Could not fetch original item-cost-csv.csv for comparison'];
    }

    // Compare construct connect CSV
    if (ccRows.length > 0) {
      const originalCC = await fetchOriginalCSV(dirName, 'construct-connect-export.csv');
      if (originalCC) {
        ccDiscrepancies = compareCSVs(originalCC, exportedCCCSV);
      } else {
        ccDiscrepancies = ['Could not fetch original construct-connect-export.csv for comparison'];
      }
    }
  } else {
    itemCostDiscrepancies = ['Could not determine sample directory for project'];
  }

  // Determinism check
  if (onProgress) onProgress(`Determinism check: ${projectName}...`);
  const determinism = await checkDeterminism(projectId);

  const passed = itemCostDiscrepancies.length === 0 &&
    ccDiscrepancies.length === 0 &&
    determinism.itemCostDeterministic &&
    determinism.ccDeterministic;

  return {
    projectName,
    projectId,
    itemCostDeterministic: determinism.itemCostDeterministic,
    ccDeterministic: determinism.ccDeterministic,
    itemCostRowCount: itemCostRows.length,
    ccRowCount: ccRows.length,
    itemCostDiscrepancies,
    ccDiscrepancies,
    passed,
  };
}

/**
 * Validate all sample projects. Only validates projects with company='Sample Data'.
 * @param {function(string): void} [onProgress]
 * @returns {Promise<{results: ValidationResult[], allPassed: boolean, deterministicAll: boolean}>}
 */
export async function validateAllProjects(onProgress) {
  const allProjects = await getProjects();
  const sampleProjects = allProjects.filter((p) => p.company === 'Sample Data');

  /** @type {ValidationResult[]} */
  const results = [];
  let deterministicAll = true;

  for (let i = 0; i < sampleProjects.length; i++) {
    const proj = sampleProjects[i];
    if (onProgress) onProgress(`Validating ${i + 1}/${sampleProjects.length}: ${proj.name}...`);
    const result = await validateProject(proj, onProgress);
    results.push(result);
    if (!result.itemCostDeterministic || !result.ccDeterministic) {
      deterministicAll = false;
    }
  }

  const allPassed = results.every((r) => r.passed);

  return { results, allPassed, deterministicAll };
}
