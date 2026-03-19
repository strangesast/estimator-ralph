/**
 * IndexedDB wrapper for ExcelEstimates.
 * Provides async CRUD operations, catalog versioning, recalculation tracking,
 * content-addressed line items, and an append-only audit log.
 */

const DB_NAME = 'ExcelEstimates';
const DB_VERSION = 11;

/** @type {IDBDatabase|null} */
let dbInstance = null;

const STORES = {
  projects: 'projects',
  catalogVersions: 'catalogVersions',
  scopeDefinitions: 'scopeDefinitions',
  calculationTemplates: 'calculationTemplates',
  calculationTemplateVersions: 'calculationTemplateVersions',
  estimates: 'estimates',
  estimateVersions: 'estimateVersions',
  scopeSelections: 'scopeSelections',
  activeCalculations: 'activeCalculations',
  lineItems: 'lineItems',
  takeoffFiles: 'takeoffFiles',
  recordPartitions: 'recordPartitions',
  records: 'records',
  costCodes: 'costCodes',
  materialCodes: 'materialCodes',
  wageRates: 'wageRates',
  auditLog: 'auditLog',
  calculationDependencies: 'calculationDependencies',
  workflowStageCompletions: 'workflowStageCompletions',
  revenuePricing: 'revenuePricing',
  overheadProfitRates: 'overheadProfitRates',
  estimateSnapshots: 'estimateSnapshots',
  changeOrders: 'changeOrders',
  estimateTemplates: 'estimateTemplates',
  divisions: 'divisions',
  costCategories: 'costCategories',
  tasks: 'tasks',
};

// ===== UUID Generation =====

/**
 * Generate a v4 UUID.
 * @returns {string}
 */
function generateId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback for environments without crypto.randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ===== Database Open =====

/**
 * Open (or create) the database.
 * @returns {Promise<IDBDatabase>}
 */
export function openDatabase() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = /** @type {IDBRequest} */ (event.target).result;

      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: 'id' });
          // Add indexes for common query patterns
          if (name === STORES.auditLog) {
            store.createIndex('entityType_entityId', ['entityType', 'entityId'], { unique: false });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
          if (name === STORES.catalogVersions) {
            store.createIndex('type', 'type', { unique: false });
          }
          if (name === STORES.lineItems) {
            store.createIndex('hash', 'hash', { unique: false });
          }
        }
      }
    };

    request.onsuccess = (event) => {
      dbInstance = /** @type {IDBOpenDBRequest} */ (event.target).result;
      resolve(/** @type {IDBDatabase} */ (dbInstance));
    };

    request.onerror = (event) => {
      reject(/** @type {IDBRequest} */ (event.target).error);
    };
  });
}

/** @deprecated Use openDatabase() instead */
export const openDB = openDatabase;

// ===== Generic CRUD =====

/**
 * Put (insert or update) a record. Automatically sets id, createdAt, updatedAt.
 * @param {string} storeName
 * @param {Record<string, any>} record
 * @returns {Promise<Record<string, any>>} The stored record (with generated fields)
 */
export async function putRecord(storeName, record) {
  const db = await openDatabase();
  const now = new Date().toISOString();
  const rec = /** @type {Record<string, any>} */ ({
    ...record,
    id: record.id || generateId(),
    updatedAt: now,
  });
  if (!record.createdAt) {
    rec.createdAt = now;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.put(rec);
    request.onsuccess = () => resolve(rec);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Get a single record by id.
 * @param {string} storeName
 * @param {string} id
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getRecord(storeName, id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Get all records from a store.
 * @param {string} storeName
 * @returns {Promise<Record<string, any>[]>}
 */
export async function getAllRecords(storeName) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Delete a record by id.
 * @param {string} storeName
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteRecord(storeName, id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

// ===== Legacy aliases (used by US-001 code) =====

/** @deprecated Use getAllRecords() */
export const getAll = getAllRecords;
/** @deprecated Use getRecord() */
export const getById = getRecord;
/** @deprecated Use putRecord() */
export const put = putRecord;
/** @deprecated Use deleteRecord() */
export const remove = deleteRecord;

/**
 * Clear all records from a store.
 * @param {string} storeName
 * @returns {Promise<void>}
 */
export async function clear(storeName) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

// ===== Catalog Versioning =====

/**
 * @typedef {Object} CatalogVersion
 * @property {string} id
 * @property {string} type - Catalog type (e.g., 'costCodes', 'materialCodes', 'wageRates')
 * @property {any} data - Immutable snapshot of catalog data
 * @property {string} author
 * @property {string} summary - Description of what changed
 * @property {string|null} parentVersionId - Previous version in the chain
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Create an immutable catalog version snapshot with a parentVersionId chain.
 * @param {string} type - Catalog type
 * @param {any} data - Snapshot of catalog data
 * @param {string} author
 * @param {string} summary
 * @returns {Promise<CatalogVersion>}
 */
export async function createCatalogVersion(type, data, author, summary) {
  // Find the latest version of this type to link as parent
  const allVersions = await getAllRecords(STORES.catalogVersions);
  const typeVersions = allVersions
    .filter((v) => v.type === type)
    .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  const parentVersionId = typeVersions.length > 0 ? typeVersions[0].id : null;

  const version = /** @type {CatalogVersion} */ (await putRecord(STORES.catalogVersions, {
    type,
    data,
    author,
    summary,
    parentVersionId,
  }));

  return version;
}

// ===== Recalculation Flags =====

/**
 * Mark an entity as needing recalculation by setting a flag on the record.
 * @param {string} entityType - Store name (e.g., 'activeCalculations', 'lineItems')
 * @param {string} id - Record id
 * @returns {Promise<void>}
 */
export async function markNeedsRecalculation(entityType, id) {
  const record = await getRecord(entityType, id);
  if (!record) {
    throw new Error(`Record not found: ${entityType}/${id}`);
  }
  await putRecord(entityType, { ...record, needsRecalculation: true });
}

/**
 * Clear the recalculation flag on an entity.
 * @param {string} entityType - Store name
 * @param {string} id - Record id
 * @returns {Promise<void>}
 */
export async function clearRecalculation(entityType, id) {
  const record = await getRecord(entityType, id);
  if (!record) {
    throw new Error(`Record not found: ${entityType}/${id}`);
  }
  await putRecord(entityType, { ...record, needsRecalculation: false });
}

/**
 * Get all entities of a given type that need recalculation.
 * @param {string} entityType - Store name
 * @returns {Promise<Record<string, any>[]>}
 */
export async function getEntitiesNeedingRecalculation(entityType) {
  const all = await getAllRecords(entityType);
  return all.filter((r) => r.needsRecalculation === true);
}

// ===== Content-Addressed Line Items =====

/**
 * Compute a stable hash for a line item based on its content fields.
 * Uses a simple string-based hash (FNV-1a) for browser compatibility.
 * @param {string} scopeId
 * @param {string} calculationId
 * @param {string} category
 * @param {string} description
 * @param {number} amount
 * @returns {string} Hex hash string
 */
export function computeLineItemHash(scopeId, calculationId, category, description, amount) {
  const input = JSON.stringify({ scopeId, calculationId, category, description, amount });
  // FNV-1a 32-bit hash
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // Convert to unsigned 32-bit then hex
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Put a line item, deduplicating by content hash.
 * If a line item with the same hash already exists, returns the existing one.
 * @param {Record<string, any>} lineItem - Must include scopeId, calculationId, category, description, amount
 * @returns {Promise<Record<string, any>>} The stored (or existing) line item
 */
export async function putLineItem(lineItem) {
  const hash = computeLineItemHash(
    lineItem.scopeId,
    lineItem.calculationId,
    lineItem.category,
    lineItem.description,
    lineItem.amount,
  );

  // Check for existing line item with same hash
  const all = await getAllRecords(STORES.lineItems);
  const existing = all.find((li) => li.hash === hash);
  if (existing) {
    return existing;
  }

  return putRecord(STORES.lineItems, { ...lineItem, hash });
}

// ===== Audit Log =====

/**
 * Append an audit event to the audit log. Append-only — audit records are never modified.
 * @param {string} action - What happened (e.g., 'created', 'updated', 'deleted')
 * @param {string} entityType - Store name of the affected entity
 * @param {string} entityId - Id of the affected entity
 * @param {string|null} versionId - Related version id, if applicable
 * @param {string} userId - Who performed the action
 * @param {Record<string, any>|null} diff - What changed
 * @returns {Promise<Record<string, any>>} The audit log entry
 */
export async function logAuditEvent(action, entityType, entityId, versionId, userId, diff) {
  return putRecord(STORES.auditLog, {
    action,
    entityType,
    entityId,
    versionId,
    userId,
    diff,
  });
}

/**
 * Reset the cached database instance. For testing only.
 */
export function _resetForTesting() {
  if (dbInstance) {
    dbInstance.close();
  }
  dbInstance = null;
}

export { STORES, generateId };
