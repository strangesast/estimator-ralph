/**
 * Unit test helper — initializes a fresh fake-indexeddb with the app schema.
 * Import this in unit tests that need IndexedDB access.
 */

import 'fake-indexeddb/auto';
import { openDatabase } from '../../src/db.js';

/**
 * Reset the IndexedDB state and open a fresh database.
 * Call in beforeEach() to ensure test isolation.
 * @returns {Promise<IDBDatabase>}
 */
export async function setupTestDb() {
  // Clear all databases by replacing the global indexedDB with a fresh instance
  const { indexedDB: FDBFactory } = await import('fake-indexeddb');
  const fakeIdb = new FDBFactory();
  globalThis.indexedDB = fakeIdb;

  // Reset the cached db instance in db.js by deleting the database first
  const delReq = globalThis.indexedDB.deleteDatabase('ExcelEstimates');
  await new Promise((resolve, reject) => {
    delReq.onsuccess = resolve;
    delReq.onerror = reject;
  });

  // Force db.js to re-open by clearing its cached instance
  // We do this by importing the module — the openDatabase function checks for null
  // Since we replaced indexedDB, it will create a new connection
  return openDatabase();
}
