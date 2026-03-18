/**
 * IndexedDB data layer for ExcelEstimates.
 * Provides generic CRUD, catalog versioning, and audit logging.
 */

const DB_NAME = 'excel-estimates';
const DB_VERSION = 1;

const STORES = [
  'projects',
  'catalogs',
  'catalog_versions',
  'estimates',
  'estimate_versions',
  'audit_log',
];

/** @type {IDBDatabase|null} */
let dbInstance = null;

/**
 * Generate a UUID v4.
 * @returns {string}
 */
export function generateId() {
  return crypto.randomUUID();
}

/**
 * Open (or return cached) database connection.
 * @returns {Promise<IDBDatabase>}
 */
export function openDatabase() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = /** @type {IDBOpenDBRequest} */ (event.target).result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };

    request.onsuccess = (event) => {
      dbInstance = /** @type {IDBOpenDBRequest} */ (event.target).result;
      resolve(dbInstance);
    };

    request.onerror = (event) => {
      reject(/** @type {IDBOpenDBRequest} */ (event.target).error);
    };
  });
}

/**
 * Get an object store transaction.
 * @param {string} storeName
 * @param {'readonly'|'readwrite'} mode
 * @returns {Promise<IDBObjectStore>}
 */
export async function getStore(storeName, mode = 'readonly') {
  const db = await openDatabase();
  const tx = db.transaction(storeName, mode);
  return tx.objectStore(storeName);
}

/**
 * Put a record into a store. Adds id, createdAt, updatedAt if missing.
 * @param {string} storeName
 * @param {Record<string, any>} record
 * @returns {Promise<Record<string, any>>}
 */
export async function putRecord(storeName, record) {
  const now = new Date().toISOString();
  const doc = {
    ...record,
    id: record.id || generateId(),
    createdAt: record.createdAt || now,
    updatedAt: now,
  };
  const store = await getStore(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.put(doc);
    req.onsuccess = () => resolve(doc);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Get a single record by id.
 * @param {string} storeName
 * @param {string} id
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getRecord(storeName, id) {
  const store = await getStore(storeName);
  return new Promise((resolve, reject) => {
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Get all records from a store.
 * @param {string} storeName
 * @returns {Promise<Record<string, any>[]>}
 */
export async function getAllRecords(storeName) {
  const store = await getStore(storeName);
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Delete a record by id.
 * @param {string} storeName
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteRecord(storeName, id) {
  const store = await getStore(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Create an immutable catalog version snapshot.
 * @param {string} catalogType - e.g. 'cost_codes', 'material_codes', 'wages'
 * @param {any} data - the catalog data to snapshot
 * @param {string} author
 * @param {string} changeSummary
 * @returns {Promise<Record<string, any>>}
 */
export async function createCatalogVersion(catalogType, data, author, changeSummary) {
  const latest = await getLatestCatalogVersion(catalogType);
  const version = {
    id: generateId(),
    catalogType,
    versionId: generateId(),
    parentVersionId: latest ? latest.versionId : null,
    data,
    author,
    changeSummary,
    timestamp: new Date().toISOString(),
  };
  return putRecord('catalog_versions', version);
}

/**
 * Get a specific catalog version.
 * @param {string} catalogType
 * @param {string} versionId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getCatalogVersion(catalogType, versionId) {
  const all = await getAllRecords('catalog_versions');
  return all.find((v) => v.catalogType === catalogType && v.versionId === versionId);
}

/**
 * Get the most recent catalog version for a type.
 * @param {string} catalogType
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getLatestCatalogVersion(catalogType) {
  const all = await getAllRecords('catalog_versions');
  const filtered = all.filter((v) => v.catalogType === catalogType);
  if (filtered.length === 0) return undefined;
  filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return filtered[0];
}

// ── Estimate versioning helpers ──

/**
 * All estimate store key prefixes. Used to snapshot/restore entire estimate state.
 * @type {string[]}
 */
export const ESTIMATE_KEY_PREFIXES = [
  'scopes', 'itemcost', 'constructconnect', 'itemcostsetup',
  'materialcost', 'floorest', 'floorqtycalc', 'consolidatedlm',
  'labormaterialcost', 'equiptravel', 'allothercost', 'costbudget',
  'revenuebudget', 'drestimate', 'fpestimate', 'efestimate',
  'proposal', 'changeorder', 'tasks',
];

/**
 * Create an immutable estimate version snapshot.
 * Captures all estimate records for a project plus catalog version pins.
 * @param {string} projectId
 * @param {string} versionName - User-facing name (e.g. 'original bid', 'VE option A')
 * @param {string} author
 * @param {string} changeSummary
 * @param {{ costCodeVersionId: string|null, materialCodeVersionId: string|null, wageVersionId: string|null }} catalogPins
 * @returns {Promise<Record<string, any>>}
 */
export async function createEstimateVersion(projectId, versionName, author, changeSummary, catalogPins) {
  // Gather all estimate records for this project
  const allEstimates = await getAllRecords('estimates');
  /** @type {Record<string, any>} */
  const snapshotData = {};
  for (const prefix of ESTIMATE_KEY_PREFIXES) {
    const key = `${prefix}_${projectId}`;
    const record = allEstimates.find((r) => r.id === key);
    if (record) {
      snapshotData[prefix] = record;
    }
  }

  const latest = await getLatestEstimateVersion(projectId);
  const version = {
    id: generateId(),
    projectId,
    versionId: generateId(),
    parentVersionId: latest ? latest.versionId : null,
    versionName,
    author,
    changeSummary,
    catalogPins,
    data: snapshotData,
    timestamp: new Date().toISOString(),
  };
  return putRecord('estimate_versions', version);
}

/**
 * Get all estimate versions for a project, sorted newest-first.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>[]>}
 */
export async function getEstimateVersions(projectId) {
  const all = await getAllRecords('estimate_versions');
  const filtered = all.filter((v) => v.projectId === projectId);
  filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return filtered;
}

/**
 * Get a specific estimate version by versionId.
 * @param {string} projectId
 * @param {string} versionId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getEstimateVersion(projectId, versionId) {
  const all = await getAllRecords('estimate_versions');
  return all.find((v) => v.projectId === projectId && v.versionId === versionId);
}

/**
 * Get the most recent estimate version for a project.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getLatestEstimateVersion(projectId) {
  const versions = await getEstimateVersions(projectId);
  return versions.length > 0 ? versions[0] : undefined;
}

/**
 * Restore an estimate version — overwrites current working data with snapshot data.
 * Does NOT modify the version itself. Creates a new working copy from the snapshot.
 * @param {string} projectId
 * @param {string} versionId
 * @returns {Promise<void>}
 */
export async function restoreEstimateVersion(projectId, versionId) {
  const version = await getEstimateVersion(projectId, versionId);
  if (!version) throw new Error(`Estimate version not found: ${versionId}`);

  // Clear current estimate data for this project
  for (const prefix of ESTIMATE_KEY_PREFIXES) {
    const key = `${prefix}_${projectId}`;
    try {
      await deleteRecord('estimates', key);
    } catch (_e) { /* ignore if not found */ }
  }

  // Write snapshot data back
  for (const [_prefix, record] of Object.entries(version.data)) {
    await putRecord('estimates', record);
  }
}

/**
 * Get all catalog versions for a given type, sorted newest-first.
 * @param {string} catalogType
 * @returns {Promise<Record<string, any>[]>}
 */
export async function getCatalogVersionsForType(catalogType) {
  const all = await getAllRecords('catalog_versions');
  const filtered = all.filter((v) => v.catalogType === catalogType);
  filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return filtered;
}

/**
 * Append an audit log event.
 * @param {string} action
 * @param {string} entityType
 * @param {string} entityId
 * @param {string|null} versionId
 * @param {string} userId
 * @param {Record<string, any>|null} diff
 * @returns {Promise<Record<string, any>>}
 */
export async function logAuditEvent(action, entityType, entityId, versionId, userId, diff) {
  return putRecord('audit_log', {
    action,
    entityType,
    entityId,
    versionId,
    userId,
    diff,
    timestamp: new Date().toISOString(),
  });
}
