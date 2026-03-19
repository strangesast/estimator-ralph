/**
 * Unit test helper — initializes a fresh fake-indexeddb with the app schema.
 * Import this in unit tests that need IndexedDB access.
 */

import 'fake-indexeddb/auto';
import { openDatabase, _resetForTesting } from '../../src/db.js';

/**
 * Reset the IndexedDB state and open a fresh database.
 * Call in beforeEach() to ensure test isolation.
 * @returns {Promise<IDBDatabase>}
 */
export async function setupTestDb() {
  // Close and clear the cached db instance in db.js
  _resetForTesting();

  // Replace globalThis.indexedDB with a fresh instance for full isolation
  const { IDBFactory } = await import('fake-indexeddb');
  globalThis.indexedDB = new IDBFactory();

  // Open a fresh database with the app schema
  return openDatabase();
}
