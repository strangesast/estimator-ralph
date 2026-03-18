/**
 * Estimate templates and cloning module.
 * Templates capture scope structure, material line items, cost code selections,
 * equipment/travel defaults, and catalog version pins from finalized estimates.
 * Cloning copies all data from a specific estimate version into a new project.
 *
 * Templates stored in 'estimates' store keyed by 'templates' (single record with array).
 */

import {
  generateId,
  putRecord,
  getRecord,
  getAllRecords,
  logAuditEvent,
  ESTIMATE_KEY_PREFIXES,
  getLatestCatalogVersion,
} from './db.js';
import { createProject, getProject } from './projects.js';

const TEMPLATES_KEY = 'templates';
const TEMPLATES_STORE = 'estimates';

/**
 * @typedef {Object} EstimateTemplate
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} jobType - tag for categorization
 * @property {string} sourceProjectId
 * @property {string} sourceProjectName
 * @property {string} author
 * @property {string} createdAt
 * @property {{ costCodeVersionId: string|null, materialCodeVersionId: string|null, wageVersionId: string|null }} catalogPins
 * @property {Record<string, any>} snapshotData - captured estimate data keyed by prefix
 */

/**
 * Get all templates.
 * @returns {Promise<EstimateTemplate[]>}
 */
export async function getTemplates() {
  const record = await getRecord(TEMPLATES_STORE, TEMPLATES_KEY);
  if (!record || !Array.isArray(record.data)) return [];
  return record.data;
}

/**
 * Get a single template by ID.
 * @param {string} templateId
 * @returns {Promise<EstimateTemplate|undefined>}
 */
export async function getTemplate(templateId) {
  const templates = await getTemplates();
  return templates.find((t) => t.id === templateId);
}

/**
 * Save the templates array.
 * @param {EstimateTemplate[]} templates
 * @returns {Promise<void>}
 */
async function saveTemplates(templates) {
  await putRecord(TEMPLATES_STORE, {
    id: TEMPLATES_KEY,
    data: templates,
  });
}

/**
 * Create a template from a finalized estimate.
 * Captures all current estimate data for the project.
 * @param {string} projectId
 * @param {string} name
 * @param {string} description
 * @param {string} jobType
 * @param {string} author
 * @returns {Promise<EstimateTemplate>}
 */
export async function createTemplate(projectId, name, description, jobType, author) {
  const project = await getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  // Capture all estimate data for this project
  const allEstimates = await getAllRecords('estimates');
  /** @type {Record<string, any>} */
  const snapshotData = {};
  for (const prefix of ESTIMATE_KEY_PREFIXES) {
    const key = `${prefix}_${projectId}`;
    const record = allEstimates.find((r) => r.id === key);
    if (record) {
      // Store data without project-specific ID
      const { id: _id, ...rest } = record;
      snapshotData[prefix] = rest;
    }
  }

  /** @type {EstimateTemplate} */
  const template = {
    id: generateId(),
    name,
    description,
    jobType,
    sourceProjectId: projectId,
    sourceProjectName: project.name || '',
    author,
    createdAt: new Date().toISOString(),
    catalogPins: {
      costCodeVersionId: project.costCodeVersionId || null,
      materialCodeVersionId: project.materialCodeVersionId || null,
      wageVersionId: project.wageVersionId || null,
    },
    snapshotData,
  };

  const templates = await getTemplates();
  templates.push(template);
  await saveTemplates(templates);

  await logAuditEvent(
    'create_template',
    'template',
    template.id,
    null,
    author,
    { name, sourceProjectId: projectId, jobType }
  );

  return template;
}

/**
 * Delete a template.
 * @param {string} templateId
 * @param {string} userId
 * @returns {Promise<void>}
 */
export async function deleteTemplate(templateId, userId) {
  const templates = await getTemplates();
  const idx = templates.findIndex((t) => t.id === templateId);
  if (idx === -1) return;
  templates.splice(idx, 1);
  await saveTemplates(templates);

  await logAuditEvent('delete_template', 'template', templateId, null, userId, null);
}

/**
 * Create a new project from a template.
 * Pre-populates all template fields into the new project's estimate data.
 * @param {string} templateId
 * @param {{ name: string, company: string, bidDate: string, estimator: string }} projectData
 * @param {string} userId
 * @returns {Promise<Record<string, any>>}
 */
export async function createProjectFromTemplate(templateId, projectData, userId) {
  const template = await getTemplate(templateId);
  if (!template) throw new Error(`Template not found: ${templateId}`);

  const project = await createProject(projectData, userId);

  // Write template estimate data into new project's estimate store
  for (const [prefix, record] of Object.entries(template.snapshotData)) {
    const newKey = `${prefix}_${project.id}`;
    await putRecord('estimates', {
      ...record,
      id: newKey,
      createdAt: undefined,
      updatedAt: undefined,
    });
  }

  await logAuditEvent(
    'create_from_template',
    'project',
    project.id,
    null,
    userId,
    { templateId, templateName: template.name }
  );

  return project;
}

/**
 * Clone an existing project — copies all estimate data into a new project.
 * @param {string} sourceProjectId
 * @param {{ name: string, company: string, bidDate: string, estimator: string }} projectData
 * @param {string} userId
 * @returns {Promise<Record<string, any>>}
 */
export async function cloneProject(sourceProjectId, projectData, userId) {
  const sourceProject = await getProject(sourceProjectId);
  if (!sourceProject) throw new Error(`Source project not found: ${sourceProjectId}`);

  const project = await createProject(projectData, userId);

  // Copy all estimate data from source to new project
  const allEstimates = await getAllRecords('estimates');
  for (const prefix of ESTIMATE_KEY_PREFIXES) {
    const sourceKey = `${prefix}_${sourceProjectId}`;
    const record = allEstimates.find((r) => r.id === sourceKey);
    if (record) {
      const newKey = `${prefix}_${project.id}`;
      const { id: _id, createdAt: _ca, updatedAt: _ua, ...rest } = record;
      await putRecord('estimates', {
        ...rest,
        id: newKey,
      });
    }
  }

  await logAuditEvent(
    'clone_project',
    'project',
    project.id,
    null,
    userId,
    { sourceProjectId, sourceProjectName: sourceProject.name }
  );

  return project;
}
