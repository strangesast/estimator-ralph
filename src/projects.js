/**
 * Projects module — CRUD operations for estimate projects.
 * Projects are stored in the 'projects' IndexedDB store.
 */

import {
  generateId,
  putRecord,
  getRecord,
  getAllRecords,
  deleteRecord,
  logAuditEvent,
  getLatestCatalogVersion,
} from './db.js';

/**
 * @typedef {Object} Project
 * @property {string} id
 * @property {string} name
 * @property {string} company
 * @property {string} bidDate
 * @property {string} estimator
 * @property {string} status
 * @property {number} version
 * @property {string|null} costCodeVersionId
 * @property {string|null} materialCodeVersionId
 * @property {string|null} wageVersionId
 * @property {string} createdBy
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * Get all projects.
 * @returns {Promise<Record<string, any>[]>}
 */
export async function getProjects() {
  return getAllRecords('projects');
}

/**
 * Get a single project by ID.
 * @param {string} id
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getProject(id) {
  return getRecord('projects', id);
}

/**
 * Create a new project. Captures current catalog version references and logs an audit event.
 * @param {Object} data
 * @param {string} data.name
 * @param {string} data.company
 * @param {string} data.bidDate
 * @param {string} data.estimator
 * @param {string} userId
 * @returns {Promise<Record<string, any>>}
 */
export async function createProject(data, userId) {
  const [costCodeVer, materialCodeVer, wageVer] = await Promise.all([
    getLatestCatalogVersion('cost_codes'),
    getLatestCatalogVersion('material_codes'),
    getLatestCatalogVersion('wages'),
  ]);

  const project = {
    id: generateId(),
    name: data.name,
    company: data.company,
    bidDate: data.bidDate,
    estimator: data.estimator,
    status: 'draft',
    version: 1,
    costCodeVersionId: costCodeVer ? costCodeVer.versionId : null,
    materialCodeVersionId: materialCodeVer ? materialCodeVer.versionId : null,
    wageVersionId: wageVer ? wageVer.versionId : null,
    createdBy: userId,
  };

  const saved = await putRecord('projects', project);

  await logAuditEvent(
    'create',
    'project',
    saved.id,
    null,
    userId,
    { name: data.name, company: data.company, bidDate: data.bidDate, estimator: data.estimator }
  );

  return saved;
}

/**
 * Update an existing project.
 * @param {string} id
 * @param {Record<string, any>} updates
 * @param {string} userId
 * @returns {Promise<Record<string, any>>}
 */
export async function updateProject(id, updates, userId) {
  const existing = await getRecord('projects', id);
  if (!existing) throw new Error(`Project not found: ${id}`);

  const updated = { ...existing, ...updates };
  const saved = await putRecord('projects', updated);

  await logAuditEvent('update', 'project', id, null, userId, updates);

  return saved;
}

/**
 * Delete a project.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<void>}
 */
export async function deleteProject(id, userId) {
  await deleteRecord('projects', id);
  await logAuditEvent('delete', 'project', id, null, userId, null);
}
