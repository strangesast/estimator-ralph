/**
 * Catalog version pinning and upgrade module.
 * Allows users to see which catalog versions an estimate is pinned to,
 * check for newer versions, preview the impact of upgrading, and apply upgrades.
 */

import {
  getCatalogVersion,
  getLatestCatalogVersion,
  getCatalogVersionsForType,
  createEstimateVersion,
  getEstimateVersion,
  logAuditEvent,
} from './db.js';
import { recomputeFromVersion } from './recompute.js';
import { updateProject } from './projects.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} CatalogPins
 * @property {string|null} costCodeVersionId
 * @property {string|null} materialCodeVersionId
 * @property {string|null} wageVersionId
 */

/**
 * @typedef {Object} CatalogUpgradeInfo
 * @property {string} catalogType - 'cost_codes', 'material_codes', or 'wages'
 * @property {string} label - Human-readable label
 * @property {string|null} currentVersionId - Currently pinned version ID
 * @property {string|null} currentTimestamp - Timestamp of pinned version
 * @property {string|null} currentAuthor - Author of pinned version
 * @property {string|null} latestVersionId - Latest available version ID
 * @property {string|null} latestTimestamp - Timestamp of latest version
 * @property {string|null} latestAuthor - Author of latest version
 * @property {boolean} upgradeAvailable - Whether a newer version exists
 * @property {number} versionsAhead - How many versions behind the current pin is
 */

/**
 * @typedef {Object} UpgradePreviewResult
 * @property {boolean} identical - true if upgrade produces no output changes
 * @property {number} totalCellsChecked
 * @property {number} diffCount
 * @property {import('./recompute.js').CellDiff[]} diffs
 * @property {Record<string, { checked: number, diffs: number }>} summary
 * @property {number} durationMs
 * @property {CatalogPins} newPins - The new catalog pins used for preview
 */

// ─── Catalog type metadata ──────────────────────────────────────────────────

/** @type {Array<{ type: string, label: string, pinKey: string }>} */
const CATALOG_TYPES = [
  { type: 'cost_codes', label: 'Cost Codes', pinKey: 'costCodeVersionId' },
  { type: 'material_codes', label: 'Material Codes', pinKey: 'materialCodeVersionId' },
  { type: 'wages', label: 'Wage Table', pinKey: 'wageVersionId' },
];

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Check which catalog upgrades are available for a set of catalog pins.
 * @param {CatalogPins} pins - Current catalog version pins
 * @returns {Promise<CatalogUpgradeInfo[]>}
 */
export async function checkUpgrades(pins) {
  /** @type {CatalogUpgradeInfo[]} */
  const results = [];

  for (const ct of CATALOG_TYPES) {
    const currentId = /** @type {Record<string, any>} */ (pins)[ct.pinKey] || null;
    const latest = await getLatestCatalogVersion(ct.type);

    /** @type {CatalogUpgradeInfo} */
    const info = {
      catalogType: ct.type,
      label: ct.label,
      currentVersionId: currentId,
      currentTimestamp: null,
      currentAuthor: null,
      latestVersionId: latest ? latest.versionId : null,
      latestTimestamp: latest ? latest.timestamp : null,
      latestAuthor: latest ? latest.author : null,
      upgradeAvailable: false,
      versionsAhead: 0,
    };

    // Load current version metadata
    if (currentId) {
      const current = await getCatalogVersion(ct.type, currentId);
      if (current) {
        info.currentTimestamp = current.timestamp;
        info.currentAuthor = current.author;
      }
    }

    // Check if upgrade is available
    if (currentId && latest && currentId !== latest.versionId) {
      info.upgradeAvailable = true;
      // Count how many versions ahead the latest is
      const allVersions = await getCatalogVersionsForType(ct.type);
      const currentIdx = allVersions.findIndex((v) => v.versionId === currentId);
      if (currentIdx > 0) {
        info.versionsAhead = currentIdx;
      }
    } else if (!currentId && latest) {
      info.upgradeAvailable = true;
      info.versionsAhead = 1;
    }

    results.push(info);
  }

  return results;
}

/**
 * Get all available versions for a catalog type (for selective upgrade UI).
 * @param {string} catalogType
 * @returns {Promise<Array<{ versionId: string, timestamp: string, author: string, changeSummary: string }>>}
 */
export async function getCatalogVersionList(catalogType) {
  const versions = await getCatalogVersionsForType(catalogType);
  return versions.map((v) => ({
    versionId: v.versionId,
    timestamp: v.timestamp,
    author: v.author || '',
    changeSummary: v.changeSummary || '',
  }));
}

/**
 * Build new catalog pins from selective upgrades.
 * Only upgrades the specified catalog types; keeps others at their current pin.
 * @param {CatalogPins} currentPins - Current catalog version pins
 * @param {Record<string, string>} upgrades - Map of catalogType → new versionId
 * @returns {CatalogPins}
 */
export function buildUpgradedPins(currentPins, upgrades) {
  return {
    costCodeVersionId: upgrades['cost_codes'] || currentPins.costCodeVersionId,
    materialCodeVersionId: upgrades['material_codes'] || currentPins.materialCodeVersionId,
    wageVersionId: upgrades['wages'] || currentPins.wageVersionId,
  };
}

/**
 * Preview the impact of upgrading catalog versions on an estimate version.
 * Recomputes with new catalog pins and compares against the original snapshot.
 * Does NOT commit any changes.
 * @param {Record<string, any>} version - Full estimate version record
 * @param {CatalogPins} newPins - New catalog pins to preview
 * @returns {Promise<UpgradePreviewResult>}
 */
export async function previewUpgrade(version, newPins) {
  // Create a temporary version-like object with the new pins
  const previewVersion = {
    ...version,
    catalogPins: newPins,
  };

  const result = await recomputeFromVersion(previewVersion);

  return {
    identical: result.identical,
    totalCellsChecked: result.totalCellsChecked,
    diffCount: result.diffCount,
    diffs: result.diffs,
    summary: result.summary,
    durationMs: result.durationMs,
    newPins,
  };
}

/**
 * Apply a catalog upgrade: creates a new estimate version with updated catalog pins
 * and recomputed outputs.
 * @param {string} projectId
 * @param {Record<string, any>} sourceVersion - The source estimate version to upgrade from
 * @param {CatalogPins} newPins - New catalog pins
 * @param {string} author
 * @returns {Promise<Record<string, any>>} The newly created estimate version
 */
export async function applyUpgrade(projectId, sourceVersion, newPins, author) {
  // Build a change summary describing what was upgraded
  const changes = [];
  if (newPins.costCodeVersionId !== sourceVersion.catalogPins.costCodeVersionId) {
    changes.push('Cost Codes');
  }
  if (newPins.materialCodeVersionId !== sourceVersion.catalogPins.materialCodeVersionId) {
    changes.push('Material Codes');
  }
  if (newPins.wageVersionId !== sourceVersion.catalogPins.wageVersionId) {
    changes.push('Wage Table');
  }
  const changeSummary = `Catalog upgrade: ${changes.join(', ')}`;
  const versionName = `${sourceVersion.versionName} (catalog upgrade)`;

  // Create a new estimate version with the upgraded pins
  const newVersion = await createEstimateVersion(
    projectId,
    versionName,
    author,
    changeSummary,
    newPins
  );

  // Update the project's catalog pins to match
  await updateProject(projectId, {
    costCodeVersionId: newPins.costCodeVersionId,
    materialCodeVersionId: newPins.materialCodeVersionId,
    wageVersionId: newPins.wageVersionId,
  }, author);

  // Log audit event
  await logAuditEvent(
    'catalog_upgrade',
    'estimate_version',
    projectId,
    newVersion.versionId,
    author,
    {
      sourceVersionId: sourceVersion.versionId,
      oldPins: sourceVersion.catalogPins,
      newPins,
      upgradedCatalogs: changes,
    }
  );

  return newVersion;
}
