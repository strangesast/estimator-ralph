/**
 * Sample data loader — loads all 17 sample projects from example-estimates/ CSV exports.
 * Pre-seeds catalog data (cost codes) from the imported item cost data.
 */

import { generateId, putRecord, getRecord, logAuditEvent, createCatalogVersion, getLatestCatalogVersion } from './db.js';
import { importItemCostsFromCSV } from './item-cost.js';
import { importConstructConnectFromCSV } from './construct-connect.js';
import { createProject } from './projects.js';

/**
 * @typedef {Object} SampleProject
 * @property {string} dirName
 * @property {string} name
 * @property {boolean} hasConstructConnect
 */

/** All 17 sample projects with their directory names and display names. */
export const SAMPLE_PROJECTS = [
  { dirName: 'allegra-at-shreveport-pre-pour', name: 'Allegra at Shreveport Pre-Pour', hasConstructConnect: true },
  { dirName: 'allegra-at-shreveport-rebid-2-17-2025', name: 'Allegra at Shreveport Rebid 2-17-2025', hasConstructConnect: true },
  { dirName: 'bailey-at-berkman', name: 'Bailey at Berkman', hasConstructConnect: true },
  { dirName: 'douglas-county-public-safety-building', name: 'Douglas County Public Safety Building', hasConstructConnect: false },
  { dirName: 'frenship-isd-north-elementary-school', name: 'Frenship ISD North Elementary School', hasConstructConnect: false },
  { dirName: 'highlands-middle-school-includes-concessions-kiln', name: 'Highlands Middle School (Includes Concessions Kiln)', hasConstructConnect: false },
  { dirName: 'home2-suites-fredericksburg', name: 'Home2 Suites Fredericksburg', hasConstructConnect: true },
  { dirName: 'independence-heights-phase-ii', name: 'Independence Heights Phase II', hasConstructConnect: true },
  { dirName: 'independence-heights-phase-ii-tub-pour', name: 'Independence Heights Phase II Tub Pour', hasConstructConnect: true },
  { dirName: 'kck-cehwc', name: 'KCK CEHWC', hasConstructConnect: false },
  { dirName: 'nte-capacity-imp-seg-1-allowance-cost', name: 'NTE Capacity Imp Seg 1 Allowance Cost', hasConstructConnect: false },
  { dirName: 'pinnacle-springs-village', name: 'Pinnacle Springs Village', hasConstructConnect: true },
  { dirName: 'residences-at-blackwell-excluding-tax', name: 'Residences at Blackwell (Excluding Tax)', hasConstructConnect: false },
  { dirName: 'sacred-heart-church-dodge-city', name: 'Sacred Heart Church Dodge City', hasConstructConnect: false },
  { dirName: 'toler-road-apartments-phase-2', name: 'Toler Road Apartments Phase 2', hasConstructConnect: true },
  { dirName: 'waller-elementary-school-9', name: 'Waller Elementary School 9', hasConstructConnect: false },
  { dirName: 'whcrwa-swsp-seg-a1-a2-rev3', name: 'WHCRWA SWSP Seg A1 & A2 Rev3', hasConstructConnect: false },
];

/**
 * Fetch a text file from the example-estimates directory.
 * @param {string} dirName
 * @param {string} fileName
 * @returns {Promise<string|null>}
 */
async function fetchSampleCSV(dirName, fileName) {
  try {
    const resp = await fetch(`example-estimates/${dirName}/${fileName}`);
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

/**
 * Extract unique cost codes from item cost CSV rows.
 * @param {string} csvText
 * @returns {Array<{code: string, description: string, division: string}>}
 */
function extractCostCodes(csvText) {
  /** @type {Map<string, {code: string, description: string, division: string}>} */
  const codeMap = new Map();
  const lines = csvText.split('\n');
  // Skip header
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // Simple parse — accounting code is column index 4, item name is 5
    const parts = line.split(',');
    const code = (parts[4] || '').replace(/"/g, '').trim();
    const itemName = (parts[5] || '').replace(/"/g, '').trim();
    if (code && !codeMap.has(code)) {
      const division = code.split('-')[0] || '';
      codeMap.set(code, {
        code,
        description: itemName,
        division,
      });
    }
  }
  return Array.from(codeMap.values());
}

/**
 * Pre-seed catalog data from all sample project CSVs.
 * Collects unique cost codes across all projects.
 * @param {Array<{dirName: string}>} projects
 * @param {function(string): void} [onProgress]
 * @returns {Promise<{costCodeCount: number}>}
 */
export async function seedCatalogs(projects, onProgress) {
  /** @type {Map<string, {code: string, description: string, division: string}>} */
  const allCostCodes = new Map();

  for (const proj of projects) {
    if (onProgress) onProgress(`Scanning ${proj.dirName} for catalog data...`);
    const csv = await fetchSampleCSV(proj.dirName, 'item-cost-csv.csv');
    if (csv) {
      const codes = extractCostCodes(csv);
      for (const c of codes) {
        if (!allCostCodes.has(c.code)) {
          allCostCodes.set(c.code, c);
        }
      }
    }
  }

  // Create cost code catalog version
  const costCodesArray = Array.from(allCostCodes.values()).sort((a, b) => a.code.localeCompare(b.code));
  // Add required fields for cost code schema (id, createdAt, updatedAt)
  const costCodesWithIds = costCodesArray.map((c) => ({
    id: generateId(),
    code: c.code,
    description: c.description,
    division: c.division,
    subdivisionCode: '',
    subdivisionDescription: '',
    laborCategory: '',
    unitOfMeasure: '',
    productionRate: '',
    wastePercent: '',
    overheadPercent: '',
    profitPercent: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));

  if (costCodesWithIds.length > 0) {
    await createCatalogVersion('cost_codes', costCodesWithIds, 'sample-data-loader', `Pre-seeded ${costCodesWithIds.length} cost codes from sample estimates`);
  }

  // Create minimal material code and wage catalog versions so projects get valid catalog pins
  const existingMaterial = await getLatestCatalogVersion('material_codes');
  if (!existingMaterial) {
    await createCatalogVersion('material_codes', [], 'sample-data-loader', 'Initial empty material codes catalog');
  }
  const existingWage = await getLatestCatalogVersion('wages');
  if (!existingWage) {
    await createCatalogVersion('wages', [], 'sample-data-loader', 'Initial empty wage catalog');
  }

  return { costCodeCount: costCodesWithIds.length };
}

/**
 * Load a single sample project: create project + import CSVs.
 * @param {SampleProject} sample
 * @param {function(string): void} [onProgress]
 * @returns {Promise<{projectId: string, itemCostRows: number, ccRows: number, warnings: number}>}
 */
export async function loadSampleProject(sample, onProgress) {
  if (onProgress) onProgress(`Creating project: ${sample.name}...`);

  const project = await createProject({
    name: sample.name,
    company: 'Sample Data',
    bidDate: '',
    estimator: 'Sample',
  }, 'sample-data-loader');

  let itemCostRows = 0;
  let ccRows = 0;
  let totalWarnings = 0;

  // Import item cost CSV
  if (onProgress) onProgress(`Importing item cost CSV for ${sample.name}...`);
  const itemCostCSV = await fetchSampleCSV(sample.dirName, 'item-cost-csv.csv');
  if (itemCostCSV) {
    const result = await importItemCostsFromCSV(project.id, itemCostCSV, 'item-cost-csv.csv', 'sample-data-loader');
    itemCostRows = result.imported;
    totalWarnings += result.warnings.length;
  }

  // Import construct connect CSV if available
  if (sample.hasConstructConnect) {
    if (onProgress) onProgress(`Importing Construct Connect CSV for ${sample.name}...`);
    const ccCSV = await fetchSampleCSV(sample.dirName, 'construct-connect-export.csv');
    if (ccCSV) {
      const result = await importConstructConnectFromCSV(project.id, ccCSV, 'construct-connect-export.csv', 'sample-data-loader');
      ccRows = result.imported;
      totalWarnings += result.warnings.length;
    }
  }

  return { projectId: project.id, itemCostRows, ccRows, warnings: totalWarnings };
}

/**
 * Load all 17 sample projects.
 * @param {function(string): void} [onProgress]
 * @returns {Promise<{projects: Array<{name: string, projectId: string, itemCostRows: number, ccRows: number, warnings: number}>, catalogInfo: {costCodeCount: number}}>}
 */
export async function loadAllSampleProjects(onProgress) {
  // Seed catalogs first
  if (onProgress) onProgress('Seeding catalog data from sample CSVs...');
  const catalogInfo = await seedCatalogs(SAMPLE_PROJECTS, onProgress);

  /** @type {Array<{name: string, projectId: string, itemCostRows: number, ccRows: number, warnings: number}>} */
  const results = [];

  for (let i = 0; i < SAMPLE_PROJECTS.length; i++) {
    const sample = SAMPLE_PROJECTS[i];
    if (onProgress) onProgress(`Loading project ${i + 1}/${SAMPLE_PROJECTS.length}: ${sample.name}...`);
    const result = await loadSampleProject(sample, onProgress);
    results.push({ name: sample.name, ...result });
  }

  return { projects: results, catalogInfo };
}
