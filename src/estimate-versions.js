/**
 * Estimate versioning module — create, list, view, and manage estimate versions.
 * Each version is an immutable snapshot of all estimate data for a project.
 * The 'working' version is the live data in the 'estimates' store.
 *
 * Stored in the 'estimate_versions' IndexedDB store.
 */

import {
  generateId,
  createEstimateVersion,
  getEstimateVersions,
  getEstimateVersion,
  restoreEstimateVersion,
  logAuditEvent,
  ESTIMATE_KEY_PREFIXES,
  getAllRecords,
} from './db.js';

/**
 * @typedef {Object} EstimateVersionSummary
 * @property {string} versionId
 * @property {string} versionName
 * @property {string} author
 * @property {string} timestamp
 * @property {string} changeSummary
 * @property {string|null} parentVersionId
 * @property {{ costCodeVersionId: string|null, materialCodeVersionId: string|null, wageVersionId: string|null }} catalogPins
 * @property {number} dataKeyCount - number of estimate data keys captured
 */

/**
 * Create a new estimate version snapshot.
 * @param {string} projectId
 * @param {string} versionName
 * @param {string} author
 * @param {string} changeSummary
 * @param {{ costCodeVersionId: string|null, materialCodeVersionId: string|null, wageVersionId: string|null }} catalogPins
 * @returns {Promise<Record<string, any>>}
 */
export async function createVersion(projectId, versionName, author, changeSummary, catalogPins) {
  const version = await createEstimateVersion(projectId, versionName, author, changeSummary, catalogPins);

  await logAuditEvent(
    'create_version',
    'estimate_version',
    projectId,
    version.versionId,
    author,
    { versionName, changeSummary }
  );

  return version;
}

/**
 * List all versions for a project (newest first).
 * @param {string} projectId
 * @returns {Promise<EstimateVersionSummary[]>}
 */
export async function listVersions(projectId) {
  const versions = await getEstimateVersions(projectId);
  return versions.map((v) => ({
    versionId: v.versionId,
    versionName: v.versionName,
    author: v.author,
    timestamp: v.timestamp,
    changeSummary: v.changeSummary,
    parentVersionId: v.parentVersionId,
    catalogPins: v.catalogPins,
    dataKeyCount: v.data ? Object.keys(v.data).length : 0,
  }));
}

/**
 * Get full version data (for read-only viewing).
 * @param {string} projectId
 * @param {string} versionId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getVersionDetail(projectId, versionId) {
  return getEstimateVersion(projectId, versionId);
}

/**
 * Get a summary of what data is in a version snapshot.
 * @param {string} projectId
 * @param {string} versionId
 * @returns {Promise<Array<{type: string, rowCount: number}>|null>}
 */
export async function getVersionDataSummary(projectId, versionId) {
  const version = await getEstimateVersion(projectId, versionId);
  if (!version) return null;

  /** @type {Array<{type: string, rowCount: number}>} */
  const summary = [];
  for (const [type, record] of Object.entries(version.data)) {
    const rows = record && /** @type {Record<string, any>} */ (record).data;
    summary.push({
      type,
      rowCount: Array.isArray(rows) ? rows.length : 0,
    });
  }
  return summary;
}

/**
 * Check if the project currently has a "working" version (live estimate data).
 * @param {string} projectId
 * @returns {Promise<boolean>}
 */
export async function hasWorkingData(projectId) {
  const allEstimates = await getAllRecords('estimates');
  return allEstimates.some((r) => {
    const id = /** @type {string} */ (r.id);
    return ESTIMATE_KEY_PREFIXES.some((p) => id === `${p}_${projectId}`);
  });
}

/** Friendly labels for estimate data types */
const TYPE_LABELS = /** @type {Record<string, string>} */ ({
  scopes: 'Scopes & Alternates',
  itemcost: 'Item Cost Data',
  constructconnect: 'Construct Connect',
  itemcostsetup: 'Item Cost with Setup',
  materialcost: 'Material Cost Entry',
  floorest: 'Floor Estimating',
  floorqtycalc: 'Floor Qty Calc',
  consolidatedlm: 'Consolidated L&M',
  labormaterialcost: 'Labor & Material Cost',
  equiptravel: 'Equipment & Travel',
  allothercost: 'All Other Cost',
  costbudget: 'Cost Budget',
  revenuebudget: 'Revenue Budget',
  drestimate: 'DR Estimate',
  fpestimate: 'FP Estimate',
  efestimate: 'EF Estimate',
  proposal: 'Proposal',
  changeorder: 'Change Orders',
  tasks: 'Tasks',
});

/**
 * Get a human-readable label for an estimate data type.
 * @param {string} type
 * @returns {string}
 */
export function getTypeLabel(type) {
  return TYPE_LABELS[type] || type;
}
