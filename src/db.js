/**
 * IndexedDB wrapper for ExcelEstimates.
 * Provides async CRUD operations for all data stores.
 */

const DB_NAME = 'ExcelEstimates';
const DB_VERSION = 1;

/** @type {IDBDatabase|null} */
let dbInstance = null;

const STORES = {
  projects: 'projects',
  scopeDefinitions: 'scopeDefinitions',
  calculationTemplates: 'calculationTemplates',
  costCodes: 'costCodes',
  materialCodes: 'materialCodes',
  wageRates: 'wageRates',
  estimates: 'estimates',
  auditLog: 'auditLog',
};

/**
 * Open (or create) the database.
 * @returns {Promise<IDBDatabase>}
 */
export function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = /** @type {IDBRequest} */ (event.target).result;

      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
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

/**
 * Get all records from a store.
 * @param {string} storeName
 * @returns {Promise<any[]>}
 */
export async function getAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Get a single record by id.
 * @param {string} storeName
 * @param {string} id
 * @returns {Promise<any>}
 */
export async function getById(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Put (insert or update) a record.
 * @param {string} storeName
 * @param {any} record - Must have an `id` property
 * @returns {Promise<string>}
 */
export async function put(storeName, record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.put(record);
    request.onsuccess = () => resolve(/** @type {string} */ (request.result));
    request.onerror = () => reject(request.error);
  });
}

/**
 * Delete a record by id.
 * @param {string} storeName
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function remove(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Clear all records from a store.
 * @param {string} storeName
 * @returns {Promise<void>}
 */
export async function clear(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

export { STORES };
