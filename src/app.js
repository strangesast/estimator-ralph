/**
 * Main application entry point.
 * Hash-based router swaps views in the main content area.
 */

import { openDatabase, getRecord, getAllRecords } from './db.js';

const ESTIMATES_STORE = 'estimates';
import { renderMain, buildTable, escapeHtml, formatDate } from './ui.js';
import {
  openDrillDown,
  closePanel as closeDrillDown,
  createDrillDownEntry,
  buildFormulaProvider,
  attachDrillDownHandler,
} from './drill-down.js';
import {
  getCostCodes,
  getCostCodeVersion,
  createCostCode,
  updateCostCode,
  deleteCostCode,
  importCostCodesFromCSV,
  COST_CODE_COLUMNS,
  COST_CODE_HEADERS,
} from './cost-codes.js';
import {
  getMaterialCodes,
  getMaterialCodeVersion,
  createMaterialCode,
  updateMaterialCode,
  deleteMaterialCode,
  importMaterialCodesFromCSV,
  MATERIAL_CODE_COLUMNS,
  MATERIAL_CODE_KEY_COLUMNS,
  MATERIAL_CODE_HEADERS,
} from './material-codes.js';
import {
  getWageEntries,
  getWageVersion,
  createWageEntry,
  updateWageEntry,
  deleteWageEntry,
  importWageDataFromCSV,
  computeBurdenedRate,
  getBurdenBreakdown,
  WAGE_COLUMNS,
  WAGE_KEY_COLUMNS,
  WAGE_HEADERS,
  BURDEN_COLUMNS,
} from './wage-calculator.js';
import {
  getProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
} from './projects.js';
import {
  getScopes,
  createScope,
  updateScope,
  deleteScope,
  importScopesFromCSV,
  SCOPE_COLUMNS,
  SCOPE_KEY_COLUMNS,
  SCOPE_HEADERS,
} from './scopes.js';
import {
  getItemCosts,
  getItemCostMeta,
  importItemCostsFromCSV,
  exportItemCostsCSV,
  ITEM_COST_COLUMNS,
  ITEM_COST_KEY_COLUMNS,
  ITEM_COST_HEADERS,
} from './item-cost.js';
import {
  getConstructConnectData,
  getConstructConnectMeta,
  importConstructConnectFromCSV,
  exportConstructConnectCSV,
  CC_COLUMNS,
  CC_KEY_COLUMNS,
  CC_HEADERS,
} from './construct-connect.js';
import {
  getItemCostSetupData,
  getItemCostSetupMeta,
  transformItemCosts,
  getFieldSources,
  ITEM_COST_SETUP_COLUMNS,
  ITEM_COST_SETUP_KEY_COLUMNS,
  ITEM_COST_SETUP_HEADERS,
} from './item-cost-setup.js';
import {
  getMaterialCostEntries,
  getMaterialCostMeta,
  initFromItemCostSetup,
  updateCell as updateMceCell,
  addRow as addMceRow,
  deleteRow as deleteMceRow,
  mountVirtualGrid,
  MCE_COLUMNS,
  MCE_KEY_COLUMNS,
  MCE_HEADERS,
  getCellType,
  isEditable,
  evaluateFormulas,
  getFormulaInfo,
} from './material-cost-entry.js';
import {
  getFloorEstData,
  getFloorEstMeta,
  saveFloorEstData,
  addFloorEstRow,
  updateFloorEstRow,
  deleteFloorEstRow,
  importFloorEstFromCSV,
  needsFloorBreakdown,
  computeRow as computeFloorRow,
  evaluateFormulas as evaluateFloorFormulas,
  getFloorSummary,
  getFormulaInfo as getFloorFormulaInfo,
  isEditable as isFloorEditable,
  isComputed as isFloorComputed,
  createBlankRow as createBlankFloorRow,
  FLOOR_EST_COLUMNS,
  FLOOR_EST_KEY_COLUMNS,
  FLOOR_EST_HEADERS,
  CALC_TYPES,
} from './floor-estimating.js';
import {
  getFloorQtyCalcData,
  getFloorQtyCalcMeta,
  computeFloorQtyCalc,
  getFloorQtySummary,
  getFormulaInfo as getFloorQtyFormulaInfo,
  mountFQCGrid,
  FQC_COLUMNS,
  FQC_KEY_COLUMNS,
  FQC_HEADERS,
} from './floor-qty-calc.js';
import {
  getConsolidatedLMData,
  getConsolidatedLMMeta,
  computeAndSave as computeConsolidatedLM,
  getSummary as getConsolidatedSummary,
  getConsolidatedFormulaInfo,
  CLM_COLUMNS,
  CLM_KEY_COLUMNS,
  CLM_HEADERS,
  isNumeric as isClmNumeric,
} from './consolidated-lm.js';
import {
  getLaborMaterialCostData,
  getLaborMaterialCostMeta,
  computeAndSave as computeLaborMaterialCost,
  getSummary as getLMCSummary,
  getLMCFormulaInfo,
  LMC_COLUMNS,
  LMC_KEY_COLUMNS,
  LMC_HEADERS,
  isNumeric as isLmcNumeric,
} from './labor-material-cost.js';
import {
  getEquipTravelData,
  getEquipTravelMeta,
  computeAndSave as computeEquipTravel,
  getSummary as getETSummary,
  addRow as addETRow,
  updateCell as updateETCell,
  deleteRow as deleteETRow,
  computeRow as computeETRow,
  isNumeric as isEtNumeric,
  isEditable as isEtEditable,
  ET_COLUMNS,
  ET_KEY_COLUMNS,
  ET_HEADERS,
  EQUIPMENT_CATEGORIES,
  TRAVEL_CATEGORIES,
  getEquipmentCategories,
  getTravelCategories,
} from './equip-travel.js';
import {
  getAllOtherCostData,
  getAllOtherCostMeta,
  computeAndSave as computeAllOtherCost,
  getSummary as getAOCSummary,
  addRow as addAOCRow,
  updateCell as updateAOCCell,
  deleteRow as deleteAOCRow,
  isNumeric as isAocNumeric,
  isEditable as isAocEditable,
  AOC_COLUMNS,
  AOC_KEY_COLUMNS,
  AOC_HEADERS,
  COST_CATEGORIES,
  getOtherCostCategories,
} from './all-other-cost.js';
import {
  getCostBudgetData,
  getCostBudgetMeta,
  computeAndSave as computeCostBudget,
  getSummary as getCostBudgetSummary,
  getCostBudgetFormulaInfo,
  CBA_COLUMNS,
  CBA_KEY_COLUMNS,
  CBA_HEADERS,
  CB_COLUMNS,
  CB_HEADERS,
  isNumeric as isCbNumeric,
} from './cost-budget.js';
import {
  getRevenueBudgetData,
  getRevenueBudgetMeta,
  computeAndSave as computeRevenueBudget,
  getSummary as getRevenueBudgetSummary,
  getRevenueBudgetFormulaInfo,
  CRB_COLUMNS,
  CRB_KEY_COLUMNS,
  CRB_HEADERS,
  RBA_COLUMNS,
  RBA_KEY_COLUMNS,
  RBA_HEADERS,
  RB_COLUMNS,
  RB_HEADERS,
  isNumeric as isRbNumeric,
} from './revenue-budget.js';
import {
  getDREstimateData,
  getDREstimateMeta,
  computeAndSave as computeDREstimate,
  getSummary as getDRSummary,
  getDivisionSummary as getDRDivisionSummary,
  getDRFormulaInfo,
  DR_COLUMNS,
  DR_KEY_COLUMNS,
  DR_HEADERS,
  isNumeric as isDrNumeric,
} from './dr-estimate.js';
import {
  getFPEstimateData,
  getFPEstimateMeta,
  computeAndSave as computeFPEstimate,
  getSummary as getFPSummary,
  getDivisionSummary as getFPDivisionSummary,
  getFPFormulaInfo,
  FP_COLUMNS,
  FP_KEY_COLUMNS,
  FP_HEADERS,
  isNumeric as isFpNumeric,
  isPctColumn as isFpPctColumn,
} from './fp-estimate.js';
import {
  getEFEstimateData,
  getEFEstimateMeta,
  computeAndSave as computeEFEstimate,
  getSummary as getEFSummary,
  getDivisionSummary as getEFDivisionSummary,
  getEFFormulaInfo,
  EF_COLUMNS,
  EF_KEY_COLUMNS,
  EF_HEADERS,
  isNumeric as isEfNumeric,
  isPctColumn as isEfPctColumn,
  mountEFVirtualGrid,
} from './ef-estimate.js';
import {
  getProposalData,
  getProposalMeta,
  computeAndSave as computeProposal,
  getSummary as getProposalSummary,
  getSectionSummary as getProposalSectionSummary,
  getDivisionSummary as getProposalDivisionSummary,
  PROPOSAL_COLUMNS,
  PROPOSAL_KEY_COLUMNS,
  PROPOSAL_HEADERS,
  isNumeric as isProposalNumeric,
  isPctColumn as isProposalPctColumn,
} from './proposal.js';
import {
  getChangeOrderData,
  getChangeOrderMeta,
  getCOCostBudgetData,
  computeAndSave as computeChangeOrders,
  getSummary as getCOSummary,
  getBudgetSummary as getCOBudgetSummary,
  addRow as addCORow,
  updateCell as updateCOCell,
  deleteRow as deleteCORow,
  createBlankRow as createBlankCORow,
  computeRow as computeCORow,
  isNumeric as isCoNumeric,
  isEditable as isCoEditable,
  CO_COLUMNS,
  CO_KEY_COLUMNS,
  CO_HEADERS,
  COCB_COLUMNS,
  COCB_HEADERS,
  CO_STATUSES,
} from './change-order.js';
import {
  createVersion,
  listVersions,
  getVersionDetail,
  getVersionDataSummary,
  getTypeLabel,
} from './estimate-versions.js';
import {
  restoreEstimateVersion,
  logAuditEvent,
} from './db.js';
import {
  getTaskData,
  getTaskMeta,
  computeAndSave as computeTasks,
  getSummary as getTaskSummary,
  addRow as addTaskRow,
  updateCell as updateTaskCell,
  deleteRow as deleteTaskRow,
  isNumeric as isTaskNumeric,
  isEditable as isTaskEditable,
  TASK_COLUMNS,
  TASK_KEY_COLUMNS,
  TASK_HEADERS,
  TASK_STATUSES,
  TASK_PRIORITIES,
  TASK_CATEGORIES,
} from './tasks.js';
import { recomputeFromVersion } from './recompute.js';
import { diffVersions, exportDiffAsCSV } from './estimate-diff.js';
import {
  checkUpgrades,
  getCatalogVersionList,
  buildUpgradedPins,
  previewUpgrade,
  applyUpgrade,
} from './catalog-upgrade.js';
import {
  SAMPLE_PROJECTS,
  loadAllSampleProjects,
  loadSampleProject,
} from './sample-data.js';
import {
  validateAllProjects,
  validateProject,
} from './validation.js';
import {
  getTemplates,
  getTemplate,
  createTemplate,
  deleteTemplate,
  createProjectFromTemplate,
  cloneProject,
} from './templates.js';
import {
  getDivisions,
  getDivisionVersion,
  createDivision,
  updateDivision,
  deleteDivision,
  getScopeTypes,
  getScopeTypeVersion,
  createScopeType,
  updateScopeType,
  deleteScopeType,
  getCostCategories,
  getCostCategoryVersion,
  createCostCategory,
  updateCostCategory,
  deleteCostCategory,
  getCategoriesByGroup,
  resolveAggregationRule,
  classifyCostType,
  validateCustomFormula,
} from './configurer.js';

/** Route definitions: hash path → render function
 * @type {Record<string, (params?: string[]) => void>}
 */
const routes = {
  '/projects': renderProjects,
  '/project': renderProjectDetail,
  '/cost-codes': renderCostCodesView,
  '/material-codes': renderMaterialCodes,
  '/wage-calculator': renderWageCalculator,
  '/audit-log': renderAuditLog,
  '/templates': renderTemplates,
  '/configurer': renderConfigurer,
  '/sample-data': renderSampleData,
  '/validation': renderValidation,
};

/**
 * Parse the current hash into a route path and params.
 * @returns {{ path: string, params: string[] }}
 */
function parseHash() {
  const hash = window.location.hash.slice(1) || '/projects';
  const segments = hash.split('/').filter(Boolean);
  const path = '/' + segments[0];
  const params = segments.slice(1);
  return { path, params };
}

/**
 * Update the active nav link.
 * @param {string} path
 */
function updateActiveNav(path) {
  document.querySelectorAll('.nav-link').forEach((link) => {
    const route = link.getAttribute('data-route');
    if (route === path) {
      link.classList.add('active');
    } else {
      link.classList.remove('active');
    }
  });
}

/**
 * Route to the correct view based on current hash.
 */
function handleRoute() {
  const { path, params } = parseHash();
  updateActiveNav(path);
  closeDrillDown();

  const renderer = routes[path];
  if (renderer) {
    renderer(params);
  } else {
    renderMain(`<div class="empty-state"><h2>Page not found</h2><p>Navigate using the sidebar.</p></div>`);
  }
}

// --- View renderers ---

async function renderProjects() {
  renderMain(`<h2 class="view-title">Projects</h2><div class="card"><p>Loading...</p></div>`);

  const projects = await getProjects();

  let tableHtml = '';
  if (projects.length === 0) {
    tableHtml = `<div class="empty-state"><p>No projects yet. Create your first estimate project.</p></div>`;
  } else {
    const headerRow = '<th>Name</th><th>Company</th><th>Bid Date</th><th>Estimator</th><th>Status</th><th>Created</th><th>Actions</th>';
    const bodyRows = projects
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map(
        (p) =>
          `<tr class="project-row" data-id="${escapeHtml(p.id)}" style="cursor:pointer">` +
          `<td><strong>${escapeHtml(p.name || '')}</strong></td>` +
          `<td>${escapeHtml(p.company || '')}</td>` +
          `<td>${escapeHtml(p.bidDate || '')}</td>` +
          `<td>${escapeHtml(p.estimator || '')}</td>` +
          `<td><span class="status-badge status-${escapeHtml(p.status || 'draft')}">${escapeHtml(p.status || 'draft')}</span></td>` +
          `<td>${escapeHtml(formatDate(p.createdAt || ''))}</td>` +
          `<td class="action-cell">` +
          `<button class="btn btn-secondary btn-sm" data-action="proj-edit" data-id="${escapeHtml(p.id)}">Edit</button>` +
          `<button class="btn btn-danger btn-sm" data-action="proj-delete" data-id="${escapeHtml(p.id)}">Delete</button>` +
          `</td></tr>`
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Projects</h2>
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-new-project">New Project</button>
      <span class="record-count">${projects.length} projects</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="project-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="proj-modal-title">New Project</h3>
        <form id="project-form">
          <input type="hidden" id="proj-id" value="">
          <input type="hidden" id="proj-create-mode" value="blank">
          <input type="hidden" id="proj-source-id" value="">
          <div id="proj-start-section" class="form-group">
            <label class="form-label">Starting Point</label>
            <div style="display:flex;gap:var(--spacing-sm);flex-wrap:wrap">
              <button type="button" class="btn btn-primary btn-sm proj-start-btn" data-mode="blank">Blank</button>
              <button type="button" class="btn btn-secondary btn-sm proj-start-btn" data-mode="template">From Template</button>
              <button type="button" class="btn btn-secondary btn-sm proj-start-btn" data-mode="clone">Clone Existing</button>
            </div>
          </div>
          <div id="proj-template-picker" class="form-group" style="display:none">
            <label class="form-label" for="proj-template-select">Template</label>
            <select class="form-input" id="proj-template-select"></select>
          </div>
          <div id="proj-clone-picker" class="form-group" style="display:none">
            <label class="form-label" for="proj-clone-select">Clone From</label>
            <select class="form-input" id="proj-clone-select"></select>
          </div>
          <div class="form-group">
            <label class="form-label" for="proj-name">Project Name</label>
            <input class="form-input" type="text" id="proj-name" name="name" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="proj-company">Company</label>
            <input class="form-input" type="text" id="proj-company" name="company">
          </div>
          <div class="form-group">
            <label class="form-label" for="proj-bidDate">Bid Date</label>
            <input class="form-input" type="date" id="proj-bidDate" name="bidDate">
          </div>
          <div class="form-group">
            <label class="form-label" for="proj-estimator">Estimator</label>
            <input class="form-input" type="text" id="proj-estimator" name="estimator">
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-proj-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  setupProjectListListeners(projects);
}

/**
 * Set up event listeners for the project list view.
 * @param {Record<string, any>[]} projects
 */
function setupProjectListListeners(projects) {
  const newBtn = document.getElementById('btn-new-project');
  const modal = document.getElementById('project-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('project-form'));
  const cancelBtn = document.getElementById('btn-cancel-proj-modal');
  const modalTitle = document.getElementById('proj-modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-id'));

  const createModeField = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-create-mode'));
  const sourceIdField = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-source-id'));
  const startSection = document.getElementById('proj-start-section');
  const templatePicker = document.getElementById('proj-template-picker');
  const clonePicker = document.getElementById('proj-clone-picker');
  const templateSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('proj-template-select'));
  const cloneSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('proj-clone-select'));

  /** @param {string} mode */
  function setCreateMode(mode) {
    if (createModeField) createModeField.value = mode;
    if (sourceIdField) sourceIdField.value = '';
    document.querySelectorAll('.proj-start-btn').forEach((b) => {
      b.classList.toggle('btn-primary', b.getAttribute('data-mode') === mode);
      b.classList.toggle('btn-secondary', b.getAttribute('data-mode') !== mode);
    });
    if (templatePicker) templatePicker.style.display = mode === 'template' ? '' : 'none';
    if (clonePicker) clonePicker.style.display = mode === 'clone' ? '' : 'none';
  }

  document.querySelectorAll('.proj-start-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCreateMode(btn.getAttribute('data-mode') || 'blank');
    });
  });

  if (newBtn && modal && modalTitle && idField) {
    newBtn.addEventListener('click', async () => {
      modalTitle.textContent = 'New Project';
      idField.value = '';
      if (form) form.reset();
      setCreateMode('blank');
      if (startSection) startSection.style.display = '';
      // Populate template options
      if (templateSelect) {
        const templates = await getTemplates();
        templateSelect.innerHTML = templates.length === 0
          ? '<option value="">No templates available</option>'
          : templates.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${escapeHtml(t.jobType || 'general')})</option>`).join('');
      }
      // Populate clone options
      if (cloneSelect) {
        cloneSelect.innerHTML = projects.length === 0
          ? '<option value="">No projects available</option>'
          : projects.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
      }
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      const data = {
        name: /** @type {string} */ (formData.get('name')) || '',
        company: /** @type {string} */ (formData.get('company')) || '',
        bidDate: /** @type {string} */ (formData.get('bidDate')) || '',
        estimator: /** @type {string} */ (formData.get('estimator')) || '',
      };

      if (idField.value) {
        // Editing existing project
        await updateProject(idField.value, data, 'user');
      } else {
        const mode = createModeField ? createModeField.value : 'blank';
        if (mode === 'template' && templateSelect && templateSelect.value) {
          await createProjectFromTemplate(templateSelect.value, data, 'user');
        } else if (mode === 'clone' && cloneSelect && cloneSelect.value) {
          await cloneProject(cloneSelect.value, data, 'user');
        } else {
          await createProject(data, 'user');
        }
      }
      modal.style.display = 'none';
      renderProjects();
    });
  }

  // Click row to navigate to project detail
  document.querySelectorAll('.project-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      // Don't navigate if clicking action buttons
      if (target.closest('.action-cell')) return;
      const id = row.getAttribute('data-id');
      if (id) window.location.hash = `#/project/${id}`;
    });
  });

  // Edit buttons
  document.querySelectorAll('[data-action="proj-edit"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-id');
      const proj = projects.find((p) => p.id === id);
      if (!proj || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Project';
      idField.value = id || '';
      if (startSection) startSection.style.display = 'none';
      if (templatePicker) templatePicker.style.display = 'none';
      if (clonePicker) clonePicker.style.display = 'none';
      const nameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-name'));
      const companyInput = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-company'));
      const bidDateInput = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-bidDate'));
      const estimatorInput = /** @type {HTMLInputElement|null} */ (document.getElementById('proj-estimator'));
      if (nameInput) nameInput.value = proj.name || '';
      if (companyInput) companyInput.value = proj.company || '';
      if (bidDateInput) bidDateInput.value = proj.bidDate || '';
      if (estimatorInput) estimatorInput.value = proj.estimator || '';
      modal.style.display = 'flex';
    });
  });

  // Delete buttons
  document.querySelectorAll('[data-action="proj-delete"]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const proj = projects.find((p) => p.id === id);
      if (proj && confirm(`Delete project "${proj.name}"?`)) {
        await deleteProject(id, 'user');
        renderProjects();
      }
    });
  });
}

/**
 * Render the project detail/summary view, or dispatch to a sub-view.
 * @param {string[]} [params]
 */
async function renderProjectDetail(params) {
  const projectId = params && params[0];
  if (!projectId) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // Check for sub-routes like /project/{id}/scopes
  const subRoute = params && params[1];
  if (subRoute === 'scopes') {
    renderProjectScopes(projectId);
    return;
  }
  if (subRoute === 'item-costs') {
    renderProjectItemCosts(projectId);
    return;
  }
  if (subRoute === 'construct-connect') {
    renderProjectConstructConnect(projectId);
    return;
  }
  if (subRoute === 'item-cost-setup') {
    renderProjectItemCostSetup(projectId);
    return;
  }
  if (subRoute === 'material-costs') {
    renderProjectMaterialCosts(projectId);
    return;
  }
  if (subRoute === 'floor-estimating') {
    renderProjectFloorEstimating(projectId);
    return;
  }
  if (subRoute === 'floor-qty-calc') {
    renderProjectFloorQtyCalc(projectId);
    return;
  }
  if (subRoute === 'consolidated-lm') {
    renderProjectConsolidatedLM(projectId);
    return;
  }
  if (subRoute === 'labor-material-cost') {
    renderProjectLaborMaterialCost(projectId);
    return;
  }
  if (subRoute === 'other-costs') {
    renderProjectOtherCosts(projectId);
    return;
  }
  if (subRoute === 'cost-budget') {
    renderProjectCostBudget(projectId);
    return;
  }
  if (subRoute === 'revenue-budget') {
    renderProjectRevenueBudget(projectId);
    return;
  }
  if (subRoute === 'dr-estimate') {
    renderProjectDREstimate(projectId);
    return;
  }
  if (subRoute === 'fp-estimate') {
    renderProjectFPEstimate(projectId);
    return;
  }
  if (subRoute === 'ef-estimate') {
    renderProjectEFEstimate(projectId);
    return;
  }
  if (subRoute === 'proposal') {
    renderProjectProposal(projectId);
    return;
  }
  if (subRoute === 'change-orders') {
    renderProjectChangeOrders(projectId);
    return;
  }
  if (subRoute === 'tasks') {
    renderProjectTasks(projectId);
    return;
  }
  if (subRoute === 'dashboard') {
    renderProjectDashboard(projectId);
    return;
  }
  if (subRoute === 'versions') {
    renderProjectVersions(projectId);
    return;
  }
  if (subRoute === 'version') {
    const versionId = params && params[2];
    if (versionId) {
      renderVersionDetail(projectId, versionId);
    } else {
      renderProjectVersions(projectId);
    }
    return;
  }
  if (subRoute === 'version-diff') {
    renderVersionDiff(projectId);
    return;
  }
  if (subRoute === 'catalog-pins') {
    renderCatalogPins(projectId);
    return;
  }
  if (subRoute === 'audit') {
    renderAuditLog(projectId);
    return;
  }

  renderMain(`<h2 class="view-title">Loading project...</h2>`);

  const project = await getProject(projectId);
  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const catalogInfo = [
    { label: 'Cost Codes', versionId: project.costCodeVersionId },
    { label: 'Material Codes', versionId: project.materialCodeVersionId },
    { label: 'Wage Table', versionId: project.wageVersionId },
  ];
  const catalogRows = catalogInfo
    .map(
      (c) =>
        `<tr><td>${escapeHtml(c.label)}</td><td>${c.versionId ? `<span class="version-badge">${escapeHtml(c.versionId.slice(0, 8))}...</span>` : '<span class="text-muted">Not set</span>'}</td></tr>`
    )
    .join('');

  renderMain(`
    <div class="view-header">
      <a href="#/projects" class="btn btn-secondary">&larr; Projects</a>
      <h2 class="view-title">${escapeHtml(project.name)}</h2>
      <span class="status-badge status-${escapeHtml(project.status || 'draft')}">${escapeHtml(project.status || 'draft')}</span>
      <span class="version-badge">v${project.version || 1}</span>
    </div>
    <div class="project-nav" style="margin-bottom:var(--spacing-md)">
      <a href="#/project/${escapeHtml(projectId)}/dashboard" class="btn btn-primary">Dashboard</a>
      <a href="#/project/${escapeHtml(projectId)}/scopes" class="btn btn-secondary">Scopes &amp; Alternates</a>
      <a href="#/project/${escapeHtml(projectId)}/item-costs" class="btn btn-secondary">Item Cost Data</a>
      <a href="#/project/${escapeHtml(projectId)}/construct-connect" class="btn btn-secondary">Construct Connect Data</a>
      <a href="#/project/${escapeHtml(projectId)}/item-cost-setup" class="btn btn-secondary">Item Cost with Setup</a>
      <a href="#/project/${escapeHtml(projectId)}/material-costs" class="btn btn-secondary">Material Cost Entry</a>
      <a href="#/project/${escapeHtml(projectId)}/floor-estimating" class="btn btn-secondary">Floor Estimating</a>
      <a href="#/project/${escapeHtml(projectId)}/floor-qty-calc" class="btn btn-secondary">Floor Qty Calc</a>
      <a href="#/project/${escapeHtml(projectId)}/consolidated-lm" class="btn btn-secondary">Consolidated L&amp;M</a>
      <a href="#/project/${escapeHtml(projectId)}/labor-material-cost" class="btn btn-secondary">L&amp;M Cost</a>
      <a href="#/project/${escapeHtml(projectId)}/other-costs" class="btn btn-secondary">Equip, Travel &amp; Other</a>
      <a href="#/project/${escapeHtml(projectId)}/cost-budget" class="btn btn-secondary">Cost Budget</a>
      <a href="#/project/${escapeHtml(projectId)}/revenue-budget" class="btn btn-secondary">Revenue Budget</a>
      <a href="#/project/${escapeHtml(projectId)}/dr-estimate" class="btn btn-secondary">DR Estimate</a>
      <a href="#/project/${escapeHtml(projectId)}/fp-estimate" class="btn btn-secondary">FP Estimate</a>
      <a href="#/project/${escapeHtml(projectId)}/ef-estimate" class="btn btn-secondary">EF Estimate</a>
      <a href="#/project/${escapeHtml(projectId)}/proposal" class="btn btn-secondary">Proposal</a>
      <a href="#/project/${escapeHtml(projectId)}/change-orders" class="btn btn-secondary">Change Orders</a>
      <a href="#/project/${escapeHtml(projectId)}/tasks" class="btn btn-secondary">Tasks</a>
      <a href="#/project/${escapeHtml(projectId)}/versions" class="btn btn-secondary">Versions</a>
      <a href="#/project/${escapeHtml(projectId)}/catalog-pins" class="btn btn-secondary">Catalog Pins</a>
      <a href="#/project/${escapeHtml(projectId)}/audit" class="btn btn-secondary">Audit Log</a>
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="btn-import-itemcost-csv">Import Item Cost CSV</button>
      <input type="file" id="itemcost-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-primary" id="btn-import-cc-csv">Import Construct Connect CSV</button>
      <input type="file" id="cc-csv-file-input" accept=".csv" style="display:none">
    </div>
    <div class="project-summary-grid">
      <div class="card">
        <h3 class="card-title">Project Details</h3>
        <table class="detail-table">
          <tr><td class="detail-label">Company</td><td>${escapeHtml(project.company || '-')}</td></tr>
          <tr><td class="detail-label">Bid Date</td><td>${escapeHtml(project.bidDate || '-')}</td></tr>
          <tr><td class="detail-label">Estimator</td><td>${escapeHtml(project.estimator || '-')}</td></tr>
          <tr><td class="detail-label">Created By</td><td>${escapeHtml(project.createdBy || '-')}</td></tr>
          <tr><td class="detail-label">Created</td><td>${escapeHtml(formatDate(project.createdAt || ''))}</td></tr>
          <tr><td class="detail-label">Last Updated</td><td>${escapeHtml(formatDate(project.updatedAt || ''))}</td></tr>
        </table>
      </div>
      <div class="card">
        <h3 class="card-title">Catalog Versions</h3>
        <table class="detail-table">
          <tr><th>Catalog</th><th>Version</th></tr>
          ${catalogRows}
        </table>
        <p class="text-muted" style="margin-top:var(--spacing-sm);font-size:var(--font-size-sm)">Catalog versions pinned at project creation.</p>
      </div>
    </div>
  `);

  // Item cost CSV import button
  const importItemCostBtn = document.getElementById('btn-import-itemcost-csv');
  const itemCostFileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('itemcost-csv-file-input'));
  if (importItemCostBtn && itemCostFileInput) {
    importItemCostBtn.addEventListener('click', () => itemCostFileInput.click());
    itemCostFileInput.addEventListener('change', async () => {
      const file = itemCostFileInput.files && itemCostFileInput.files[0];
      if (!file) return;
      const text = await file.text();
      const result = await importItemCostsFromCSV(projectId, text, file.name, 'user');
      // Auto-run Item Cost with Setup transformation
      const [costCodes, wageEntries] = await Promise.all([
        getCostCodes(),
        getWageEntries(),
      ]);
      const icMeta = await getItemCostMeta(projectId);
      await transformItemCosts(projectId, result.rows, costCodes, wageEntries, icMeta ? icMeta.version : '', 'user');
      if (result.warnings.length > 0) {
        alert(`Imported ${result.imported} rows with ${result.warnings.length} warning(s). Transformation applied.\n\n` +
          result.warnings.slice(0, 10).map((w) => `Row ${w.row}: ${w.message}`).join('\n') +
          (result.warnings.length > 10 ? `\n...and ${result.warnings.length - 10} more` : ''));
      } else {
        alert(`Successfully imported ${result.imported} rows. Transformation applied.`);
      }
      renderProjectDetail(params);
    });
  }

  // Construct Connect CSV import button
  const importCCBtn = document.getElementById('btn-import-cc-csv');
  const ccFileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('cc-csv-file-input'));
  if (importCCBtn && ccFileInput) {
    importCCBtn.addEventListener('click', () => ccFileInput.click());
    ccFileInput.addEventListener('change', async () => {
      const file = ccFileInput.files && ccFileInput.files[0];
      if (!file) return;
      const text = await file.text();
      const result = await importConstructConnectFromCSV(projectId, text, file.name, 'user');
      if (result.warnings.length > 0) {
        alert(`Imported ${result.imported} rows (${result.hasTier2 ? '2-tier' : '1-tier'}) with ${result.warnings.length} warning(s).\n\n` +
          result.warnings.slice(0, 10).map((/** @type {any} */ w) => `Row ${w.row}: ${w.message}`).join('\n') +
          (result.warnings.length > 10 ? `\n...and ${result.warnings.length - 10} more` : ''));
      } else {
        alert(`Successfully imported ${result.imported} rows (${result.hasTier2 ? '2-tier' : '1-tier'}).`);
      }
      renderProjectDetail(params);
    });
  }
}

/** Whether to show all 16 columns or just key columns in the item costs view. */
let itemCostsShowAll = false;

/**
 * Render the item cost data view for a project.
 * @param {string} projectId
 */
async function renderProjectItemCosts(projectId) {
  renderMain(`<h2 class="view-title">Loading item costs...</h2>`);

  const [project, rows, meta] = await Promise.all([
    getProject(projectId),
    getItemCosts(projectId),
    getItemCostMeta(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const metaInfo = meta
    ? `<span class="version-badge">Imported ${escapeHtml(formatDate(meta.timestamp))}${meta.sourceFilename ? ` from ${escapeHtml(meta.sourceFilename)}` : ''}</span>` +
      (meta.warningCount > 0 ? ` <span class="status-badge status-draft">${meta.warningCount} warning(s)</span>` : '')
    : '';

  const tableColumns = itemCostsShowAll ? ITEM_COST_COLUMNS : ITEM_COST_KEY_COLUMNS;

  let tableHtml = '';
  if (rows.length === 0) {
    tableHtml = `<div class="empty-state"><p>No item cost data imported. Upload an item cost CSV to get started.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => `<th>${/** @type {Record<string, any>} */ (ITEM_COST_HEADERS)[col] || col}</th>`)
      .join('');
    const bodyRows = rows
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = itemCostsShowAll ? 'Show Key Columns' : 'Show All Columns';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; ${escapeHtml(project.name)}</a>
      <h2 class="view-title">Item Cost Data</h2>
      ${metaInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-import-ic-csv">Import Item Cost CSV</button>
      <input type="file" id="ic-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="btn-export-ic-csv"${rows.length === 0 ? ' disabled' : ''}>Export CSV</button>
      <button class="btn btn-secondary" id="btn-toggle-ic-columns">${toggleLabel}</button>
      <span class="record-count">${rows.length} rows</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
  `);

  // Event listeners
  const importBtn = document.getElementById('btn-import-ic-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('ic-csv-file-input'));
  const toggleBtn = document.getElementById('btn-toggle-ic-columns');

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      const result = await importItemCostsFromCSV(projectId, text, file.name, 'user');
      // Auto-run Item Cost with Setup transformation
      const [costCodesIC, wageEntriesIC] = await Promise.all([
        getCostCodes(),
        getWageEntries(),
      ]);
      const icMetaSub = await getItemCostMeta(projectId);
      await transformItemCosts(projectId, result.rows, costCodesIC, wageEntriesIC, icMetaSub ? icMetaSub.version : '', 'user');
      if (result.warnings.length > 0) {
        alert(`Imported ${result.imported} rows with ${result.warnings.length} warning(s). Transformation applied.\n\n` +
          result.warnings.slice(0, 10).map((w) => `Row ${w.row}: ${w.message}`).join('\n') +
          (result.warnings.length > 10 ? `\n...and ${result.warnings.length - 10} more` : ''));
      } else {
        alert(`Successfully imported ${result.imported} rows. Transformation applied.`);
      }
      renderProjectItemCosts(projectId);
    });
  }

  const exportBtn = document.getElementById('btn-export-ic-csv');
  if (exportBtn) {
    exportBtn.addEventListener('click', async () => {
      try {
        const result = await exportItemCostsCSV(projectId, 'user');
        alert(`Exported ${result.rowCount} rows to CSV.`);
      } catch (err) {
        alert('Export failed: ' + (err instanceof Error ? err.message : String(err)));
      }
    });
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      itemCostsShowAll = !itemCostsShowAll;
      renderProjectItemCosts(projectId);
    });
  }
}

/** Whether to show all 9 columns or just key columns in the construct connect view. */
let ccShowAll = false;

/**
 * Render the construct connect data view for a project.
 * @param {string} projectId
 */
async function renderProjectConstructConnect(projectId) {
  renderMain(`<h2 class="view-title">Loading construct connect data...</h2>`);

  const [project, rows, meta] = await Promise.all([
    getProject(projectId),
    getConstructConnectData(projectId),
    getConstructConnectMeta(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const hasTier2 = meta ? !!meta.hasTier2 : false;
  const metaInfo = meta
    ? `<span class="version-badge">Imported ${escapeHtml(formatDate(meta.timestamp))}${meta.sourceFilename ? ` from ${escapeHtml(meta.sourceFilename)}` : ''}</span>` +
      (meta.warningCount > 0 ? ` <span class="status-badge status-draft">${meta.warningCount} warning(s)</span>` : '') +
      ` <span class="version-badge">${hasTier2 ? '2-tier' : '1-tier'}</span>`
    : '';

  // If not showing all columns and no tier2, use key columns (without bidAreaTier2)
  const tableColumns = ccShowAll ? CC_COLUMNS : (hasTier2 ? CC_COLUMNS : CC_KEY_COLUMNS);

  let tableHtml = '';
  if (rows.length === 0) {
    tableHtml = `<div class="empty-state"><p>No Construct Connect data imported. Upload a Construct Connect CSV to get started.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => `<th>${/** @type {Record<string, any>} */ (CC_HEADERS)[col] || col}</th>`)
      .join('');
    const bodyRows = rows
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = ccShowAll ? 'Show Key Columns' : 'Show All Columns';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; ${escapeHtml(project.name)}</a>
      <h2 class="view-title">Construct Connect Data</h2>
      ${metaInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-import-cc-view-csv">Import Construct Connect CSV</button>
      <input type="file" id="cc-view-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="btn-export-cc-csv" ${rows.length === 0 ? 'disabled' : ''}>Export CSV</button>
      <button class="btn btn-secondary" id="btn-toggle-cc-columns">${toggleLabel}</button>
      <span class="record-count">${rows.length} rows</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
  `);

  // Event listeners
  const importBtn = document.getElementById('btn-import-cc-view-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('cc-view-csv-file-input'));
  const toggleBtn = document.getElementById('btn-toggle-cc-columns');

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      const result = await importConstructConnectFromCSV(projectId, text, file.name, 'user');
      if (result.warnings.length > 0) {
        alert(`Imported ${result.imported} rows (${result.hasTier2 ? '2-tier' : '1-tier'}) with ${result.warnings.length} warning(s).\n\n` +
          result.warnings.slice(0, 10).map((/** @type {any} */ w) => `Row ${w.row}: ${w.message}`).join('\n') +
          (result.warnings.length > 10 ? `\n...and ${result.warnings.length - 10} more` : ''));
      } else {
        alert(`Successfully imported ${result.imported} rows (${result.hasTier2 ? '2-tier' : '1-tier'}).`);
      }
      renderProjectConstructConnect(projectId);
    });
  }

  const exportBtn = document.getElementById('btn-export-cc-csv');
  if (exportBtn) {
    exportBtn.addEventListener('click', async () => {
      try {
        const result = await exportConstructConnectCSV(projectId);
        alert(`Exported ${result.rowCount} rows. Content hash: ${result.contentHash}`);
      } catch (/** @type {any} */ err) {
        alert('Export failed: ' + (err.message || err));
      }
    });
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      ccShowAll = !ccShowAll;
      renderProjectConstructConnect(projectId);
    });
  }
}

/** Whether to show all 30 columns or just key columns in the item cost setup view. */
let icsShowAll = false;

/**
 * Render the Item Cost with Setup view for a project.
 * @param {string} projectId
 */
async function renderProjectItemCostSetup(projectId) {
  renderMain(`<h2 class="view-title">Loading item cost setup...</h2>`);

  const [project, rows, meta, itemCostRows, costCodes, wageEntries] = await Promise.all([
    getProject(projectId),
    getItemCostSetupData(projectId),
    getItemCostSetupMeta(projectId),
    getItemCosts(projectId),
    getCostCodes(),
    getWageEntries(),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // If no setup data but item cost data exists, run transformation automatically
  let displayRows = rows;
  let displayMeta = meta;
  if (displayRows.length === 0 && itemCostRows.length > 0) {
    const icMeta = await getItemCostMeta(projectId);
    const result = await transformItemCosts(projectId, itemCostRows, costCodes, wageEntries, icMeta ? icMeta.version : '', 'system');
    displayRows = result.rows;
    displayMeta = await getItemCostSetupMeta(projectId);
  }

  const metaInfo = displayMeta
    ? `<span class="version-badge">Transformed ${escapeHtml(formatDate(displayMeta.timestamp))}</span>` +
      ` <span class="record-count">${displayMeta.rowCount || displayRows.length} rows</span>`
    : '';

  const tableColumns = icsShowAll ? ITEM_COST_SETUP_COLUMNS : ITEM_COST_SETUP_KEY_COLUMNS;
  const fieldSources = getFieldSources();

  let tableHtml = '';
  if (displayRows.length === 0) {
    tableHtml = `<div class="empty-state"><p>No item cost data to transform. Import an Item Cost CSV first.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => {
        const header = /** @type {Record<string, any>} */ (ITEM_COST_SETUP_HEADERS)[col] || col;
        const source = fieldSources[col] || '';
        return `<th title="${escapeHtml(source)}">${escapeHtml(String(header))}</th>`;
      })
      .join('');
    const bodyRows = displayRows
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => {
            const val = /** @type {Record<string, any>} */ (row)[col];
            const formatted = typeof val === 'number' ? (Number.isInteger(val) ? String(val) : val.toFixed(2)) : String(val ?? '');
            return `<td>${escapeHtml(formatted)}</td>`;
          }).join('') +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = icsShowAll ? 'Show Key Columns' : 'Show All Columns';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; ${escapeHtml(project.name)}</a>
      <h2 class="view-title">Item Cost with Setup</h2>
      ${metaInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-retransform-ics">Re-transform</button>
      <button class="btn btn-secondary" id="btn-toggle-ics-columns">${toggleLabel}</button>
      <button class="btn btn-secondary" id="btn-show-ics-sources">Show Field Sources</button>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="ics-sources-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3>Field Source Mapping</h3>
        <p class="text-muted">Shows which source field produced each working field.</p>
        <table class="detail-table">
          <tr><th>Working Field</th><th>Source</th></tr>
          ${ITEM_COST_SETUP_COLUMNS.map((col) =>
            `<tr><td><strong>${escapeHtml(String(/** @type {Record<string, any>} */ (ITEM_COST_SETUP_HEADERS)[col] || col))}</strong></td><td>${escapeHtml(fieldSources[col] || '')}</td></tr>`
          ).join('')}
        </table>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="btn-close-ics-sources">Close</button>
        </div>
      </div>
    </div>
  `);

  // Event listeners
  const retransformBtn = document.getElementById('btn-retransform-ics');
  const toggleBtn = document.getElementById('btn-toggle-ics-columns');
  const showSourcesBtn = document.getElementById('btn-show-ics-sources');
  const sourcesModal = document.getElementById('ics-sources-modal');
  const closeSourcesBtn = document.getElementById('btn-close-ics-sources');

  if (retransformBtn) {
    retransformBtn.addEventListener('click', async () => {
      const freshItemCosts = await getItemCosts(projectId);
      if (freshItemCosts.length === 0) {
        alert('No item cost data to transform. Import an Item Cost CSV first.');
        return;
      }
      const icMeta = await getItemCostMeta(projectId);
      await transformItemCosts(projectId, freshItemCosts, costCodes, wageEntries, icMeta ? icMeta.version : '', 'user');
      alert('Transformation complete.');
      renderProjectItemCostSetup(projectId);
    });
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      icsShowAll = !icsShowAll;
      renderProjectItemCostSetup(projectId);
    });
  }

  if (showSourcesBtn && sourcesModal) {
    showSourcesBtn.addEventListener('click', () => {
      sourcesModal.style.display = 'flex';
    });
  }

  if (closeSourcesBtn && sourcesModal) {
    closeSourcesBtn.addEventListener('click', () => {
      sourcesModal.style.display = 'none';
    });
    const backdrop = sourcesModal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        sourcesModal.style.display = 'none';
      });
    }
  }
}

/** Module-level toggle for material cost entry column view. */
let mceShowAll = false;

/**
 * Render the Material Cost Entry view with virtualized grid.
 * @param {string} projectId
 */
async function renderProjectMaterialCosts(projectId) {
  renderMain(`<h2 class="view-title">Material Cost Entry</h2><div class="card"><p>Loading...</p></div>`);

  const [rows, meta, costCodes, materialCodes, wageEntries, itemCostSetupData] = await Promise.all([
    getMaterialCostEntries(projectId),
    getMaterialCostMeta(projectId),
    getCostCodes(),
    getMaterialCodes(),
    getWageEntries(),
    getItemCostSetupData(projectId),
  ]);

  const columns = mceShowAll ? MCE_COLUMNS : MCE_KEY_COLUMNS;
  const rowCountLabel = rows.length > 0 ? `${rows.length} rows` : 'No data';
  const metaInfo = meta
    ? `<span class="version-badge">${escapeHtml(formatDate(meta.timestamp || ''))}</span>`
    : '';

  // Legend for cell types
  const legendHtml = `<span style="font-size:var(--font-size-sm);margin-left:var(--spacing-md)">
    <span class="cell-user-input" style="font-weight:500">Editable</span> |
    <span class="cell-computed" style="font-weight:500">Computed</span> |
    <span class="cell-catalog" style="font-weight:500">Catalog Lookup</span>
  </span>`;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Material Cost Entry</h2>
      ${metaInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="mce-btn-init">Initialize from Item Cost Setup</button>
      <button class="btn btn-primary" id="mce-btn-add">Add Row</button>
      <button class="btn btn-secondary" id="mce-btn-toggle">${mceShowAll ? 'Show Key Columns' : 'Show All Columns'}</button>
      <button class="btn btn-secondary" id="mce-btn-columns">Column Picker</button>
      ${legendHtml}
      <span class="record-count">${rowCountLabel}</span>
    </div>
    <div id="mce-grid-mount" class="card" style="padding:0;overflow:hidden"></div>
    <div id="mce-column-picker-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card" style="width:600px">
        <h3>Column Picker</h3>
        <p class="text-muted" style="margin-bottom:var(--spacing-md)">Select columns to display in the grid.</p>
        <div id="mce-column-checkboxes" style="max-height:400px;overflow-y:auto;columns:2;gap:var(--spacing-md)">
          ${MCE_COLUMNS.map((col) => `
            <label style="display:block;padding:2px 0;font-size:var(--font-size-sm)">
              <input type="checkbox" value="${col}" ${columns.includes(col) ? 'checked' : ''}>
              ${/** @type {Record<string, any>} */ (MCE_HEADERS)[col] || col}
            </label>
          `).join('')}
        </div>
        <div class="modal-actions">
          <button class="btn btn-primary" id="mce-btn-apply-columns">Apply</button>
          <button class="btn btn-secondary" id="mce-btn-close-columns">Cancel</button>
        </div>
      </div>
    </div>
  `);

  // Build and evaluate formula graph for the grid
  if (rows.length > 0) {
    evaluateFormulas(rows, costCodes, materialCodes, wageEntries);
  }

  // Mount the virtualized grid
  const gridMount = document.getElementById('mce-grid-mount');
  if (gridMount && rows.length > 0) {
    const viewportHeight = Math.min(600, Math.max(300, window.innerHeight - 280));
    mountVirtualGrid(gridMount, {
      rows,
      columns,
      scrollTop: 0,
      viewportHeight,
      projectId,
      costCodes,
      materialCodes,
      wageEntries,
      onUpdate: null,
    });
  } else if (gridMount) {
    gridMount.innerHTML = `<div class="empty-state" style="padding:var(--spacing-xl)"><p>No material cost data. Click "Initialize from Item Cost Setup" to populate from imported data.</p></div>`;
  }

  // Init button — populate from Item Cost with Setup data
  const initBtn = document.getElementById('mce-btn-init');
  if (initBtn) {
    initBtn.addEventListener('click', async () => {
      if (itemCostSetupData.length === 0) {
        alert('No Item Cost with Setup data available. Import Item Cost CSV first.');
        return;
      }
      if (rows.length > 0 && !confirm('This will replace existing material cost entries. Continue?')) {
        return;
      }
      await initFromItemCostSetup(projectId, itemCostSetupData, costCodes, materialCodes, wageEntries, 'user');
      alert(`Initialized ${itemCostSetupData.length} rows from Item Cost with Setup.`);
      renderProjectMaterialCosts(projectId);
    });
  }

  // Add row button
  const addBtn = document.getElementById('mce-btn-add');
  if (addBtn) {
    addBtn.addEventListener('click', async () => {
      await addMceRow(projectId, costCodes, materialCodes, wageEntries);
      renderProjectMaterialCosts(projectId);
    });
  }

  // Toggle columns button
  const toggleBtn = document.getElementById('mce-btn-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      mceShowAll = !mceShowAll;
      renderProjectMaterialCosts(projectId);
    });
  }

  // Column picker modal
  const colPickerBtn = document.getElementById('mce-btn-columns');
  const colPickerModal = document.getElementById('mce-column-picker-modal');
  const applyColsBtn = document.getElementById('mce-btn-apply-columns');
  const closeColsBtn = document.getElementById('mce-btn-close-columns');

  if (colPickerBtn && colPickerModal) {
    colPickerBtn.addEventListener('click', () => {
      colPickerModal.style.display = 'flex';
    });
  }
  if (closeColsBtn && colPickerModal) {
    closeColsBtn.addEventListener('click', () => {
      colPickerModal.style.display = 'none';
    });
    const backdrop = colPickerModal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        colPickerModal.style.display = 'none';
      });
    }
  }
  if (applyColsBtn && colPickerModal) {
    applyColsBtn.addEventListener('click', () => {
      // Column picker is informational for now — toggle between key/all
      colPickerModal.style.display = 'none';
      renderProjectMaterialCosts(projectId);
    });
  }
}

/** Whether to show all columns or just key columns in floor estimating view. */
let feShowAll = false;

/**
 * Render the floor estimating view for a project.
 * @param {string} projectId
 */
async function renderProjectFloorEstimating(projectId) {
  renderMain(`<h2 class="view-title">Loading floor estimating...</h2>`);

  const [project, rows, meta, hasFloors] = await Promise.all([
    getProject(projectId),
    getFloorEstData(projectId),
    getFloorEstMeta(projectId),
    needsFloorBreakdown(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // Evaluate formulas on all rows
  let displayRows = rows.map((r) => computeFloorRow(r));

  const metaInfo = meta
    ? `<span class="version-badge">${escapeHtml(formatDate(meta.timestamp))}</span>` +
      ` <span class="record-count">${displayRows.length} rows</span>`
    : `<span class="record-count">${displayRows.length} rows</span>`;

  const tableColumns = feShowAll ? FLOOR_EST_COLUMNS : FLOOR_EST_KEY_COLUMNS;

  // Floor summary
  const summary = getFloorSummary(displayRows);
  let summaryHtml = '';
  if (summary.length > 0) {
    const summaryRows = summary.map((s) =>
      `<tr><td>${escapeHtml(s.floor)}</td><td>${s.rowCount}</td><td>${s.totalArea.toLocaleString()}</td><td>${s.totalVolume.toFixed(4)}</td><td>${s.adjustedVolume.toFixed(4)}</td></tr>`
    ).join('');
    summaryHtml = `
      <div class="card" style="margin-bottom:var(--spacing-md)">
        <h3 class="card-title">Floor Summary</h3>
        <table class="data-table">
          <thead><tr><th>Floor</th><th>Rows</th><th>Total Area (SF)</th><th>Total Volume (CY)</th><th>Adj. Volume (CY)</th></tr></thead>
          <tbody>${summaryRows}</tbody>
        </table>
      </div>`;
  }

  // Main table
  let tableHtml = '';
  if (displayRows.length === 0) {
    const emptyMsg = hasFloors
      ? 'No floor estimating data yet. Add rows or import a CSV.'
      : 'This project may not need floor-level breakdown. Add rows if needed.';
    tableHtml = `<div class="empty-state"><p>${emptyMsg}</p></div>`;
  } else {
    const headerRow = tableColumns.map((col) => {
      const header = /** @type {Record<string, any>} */ (FLOOR_EST_HEADERS)[col] || col;
      const cls = isFloorComputed(col) ? ' class="computed-col"' : (isFloorEditable(col) ? ' class="editable-col"' : '');
      return `<th${cls}>${escapeHtml(String(header))}</th>`;
    }).join('') + '<th>Actions</th>';

    const bodyRows = displayRows.map((row, rowIdx) => {
      const cells = tableColumns.map((col) => {
        const val = /** @type {Record<string, any>} */ (row)[col];
        let formatted = '';
        if (typeof val === 'number') {
          formatted = Number.isInteger(val) ? String(val) : val.toFixed(col === 'volumeCY' || col === 'totalVolume' || col === 'adjustedVolume' || col === 'cylinderVolumeCY' ? 4 : 2);
        } else {
          formatted = String(val ?? '');
        }
        const isComp = isFloorComputed(col);
        const isEdit = isFloorEditable(col);
        const cls = isComp ? 'cell-computed dd-clickable' : (isEdit ? 'cell-editable' : '');
        const title = isComp ? ' title="Computed (click for formula)"' : '';
        const ddAttr = isComp ? ` data-dd-row="${rowIdx}" data-dd-col="${escapeHtml(col)}"` : '';
        return `<td class="${cls}" data-row="${escapeHtml(row.id)}" data-col="${escapeHtml(col)}"${title}${ddAttr}>${escapeHtml(formatted)}</td>`;
      }).join('');
      return `<tr>${cells}<td><button class="btn btn-sm btn-danger" data-action="fe-delete" data-id="${escapeHtml(row.id)}">Delete</button></td></tr>`;
    }).join('');

    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = feShowAll ? 'Show Key Columns' : 'Show All Columns';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; ${escapeHtml(project.name)}</a>
      <h2 class="view-title">Floor Estimating</h2>
      ${metaInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="fe-btn-add">Add Row</button>
      <button class="btn btn-primary" id="fe-btn-import">Import CSV</button>
      <input type="file" id="fe-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="fe-btn-toggle">${toggleLabel}</button>
    </div>
    ${summaryHtml}
    <div class="card">
      ${tableHtml}
    </div>
    <div id="fe-add-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3>Add Floor Estimating Row</h3>
        <form id="fe-add-form">
          <div class="form-row">
            <label>Floor<input type="text" name="floor" placeholder="e.g. 1st Floor"></label>
            <label>Area<input type="text" name="area" placeholder="e.g. Building A"></label>
          </div>
          <div class="form-row">
            <label>Description<input type="text" name="description" placeholder="e.g. Slab on grade"></label>
            <label>Calc Type
              <select name="calculationType">
                ${CALC_TYPES.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="form-row">
            <label>Length (ft)<input type="number" name="length" step="any" value="0"></label>
            <label>Width (ft)<input type="number" name="width" step="any" value="0"></label>
            <label>Height (ft)<input type="number" name="height" step="any" value="0"></label>
          </div>
          <div class="form-row">
            <label>Depth (in)<input type="number" name="depth" step="any" value="0"></label>
            <label>Diameter (in)<input type="number" name="diameter" step="any" value="0"></label>
            <label>Count<input type="number" name="count" step="1" value="1"></label>
          </div>
          <div class="form-row">
            <label>Waste %<input type="number" name="wasteFactor" step="any" value="0"></label>
            <label>Scope Code<input type="text" name="scopeCode"></label>
          </div>
          <div class="form-row">
            <label style="flex:1">Notes<input type="text" name="notes"></label>
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Add</button>
            <button type="button" class="btn btn-secondary" id="fe-btn-cancel-add">Cancel</button>
          </div>
        </form>
      </div>
    </div>
    <div id="fe-formula-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3>Formula Derivation</h3>
        <div id="fe-formula-content"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="fe-btn-close-formula">Close</button>
        </div>
      </div>
    </div>
  `);

  // Event listeners
  const addBtn = document.getElementById('fe-btn-add');
  const addModal = document.getElementById('fe-add-modal');
  const addForm = /** @type {HTMLFormElement|null} */ (document.getElementById('fe-add-form'));
  const cancelAddBtn = document.getElementById('fe-btn-cancel-add');
  const toggleBtn = document.getElementById('fe-btn-toggle');
  const importBtn = document.getElementById('fe-btn-import');
  const csvInput = /** @type {HTMLInputElement|null} */ (document.getElementById('fe-csv-file-input'));
  const formulaModal = document.getElementById('fe-formula-modal');
  const formulaContent = document.getElementById('fe-formula-content');
  const closeFormulaBtn = document.getElementById('fe-btn-close-formula');

  if (addBtn && addModal) {
    addBtn.addEventListener('click', () => { addModal.style.display = 'flex'; });
  }

  if (cancelAddBtn && addModal) {
    cancelAddBtn.addEventListener('click', () => { addModal.style.display = 'none'; });
    const backdrop = addModal.querySelector('.modal-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => { addModal.style.display = 'none'; });
  }

  if (addForm && addModal) {
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(addForm);
      await addFloorEstRow(projectId, {
        floor: /** @type {string} */ (fd.get('floor')) || '',
        area: /** @type {string} */ (fd.get('area')) || '',
        description: /** @type {string} */ (fd.get('description')) || '',
        calculationType: /** @type {string} */ (fd.get('calculationType')) || 'rectangular',
        length: parseFloat(/** @type {string} */ (fd.get('length'))) || 0,
        width: parseFloat(/** @type {string} */ (fd.get('width'))) || 0,
        height: parseFloat(/** @type {string} */ (fd.get('height'))) || 0,
        depth: parseFloat(/** @type {string} */ (fd.get('depth'))) || 0,
        diameter: parseFloat(/** @type {string} */ (fd.get('diameter'))) || 0,
        count: parseInt(/** @type {string} */ (fd.get('count')), 10) || 1,
        wasteFactor: parseFloat(/** @type {string} */ (fd.get('wasteFactor'))) || 0,
        scopeCode: /** @type {string} */ (fd.get('scopeCode')) || '',
        notes: /** @type {string} */ (fd.get('notes')) || '',
      }, 'user');
      addModal.style.display = 'none';
      renderProjectFloorEstimating(projectId);
    });
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      feShowAll = !feShowAll;
      renderProjectFloorEstimating(projectId);
    });
  }

  if (importBtn && csvInput) {
    importBtn.addEventListener('click', () => csvInput.click());
    csvInput.addEventListener('change', async () => {
      const file = csvInput.files && csvInput.files[0];
      if (!file) return;
      const text = await file.text();
      const result = await importFloorEstFromCSV(projectId, text, 'user');
      alert(`Imported ${result.imported} floor estimating rows.`);
      renderProjectFloorEstimating(projectId);
    });
  }

  // Inline cell editing for editable cells
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    mainContent.addEventListener('click', async (e) => {
      const target = /** @type {HTMLElement} */ (e.target);

      // Delete button
      if (target.dataset.action === 'fe-delete') {
        const rowId = target.dataset.id;
        if (rowId && confirm('Delete this row?')) {
          await deleteFloorEstRow(projectId, rowId, 'user');
          renderProjectFloorEstimating(projectId);
        }
        return;
      }

      // Computed cell click — open drill-down panel
      if (target.tagName === 'TD' && target.classList.contains('cell-computed')) {
        const ddRowStr = target.dataset.ddRow;
        const col = target.dataset.ddCol || target.dataset.col;
        if (ddRowStr && col) {
          const rowIdx = parseInt(ddRowStr, 10);
          const row = displayRows[rowIdx];
          if (row) {
            const info = getFloorFormulaInfo(row, col);
            const val = /** @type {Record<string, any>} */ (row)[col];
            const entry = createDrillDownEntry(col, val, 'computed', info);
            entry.sources = ['Floor Estimating'];
            const feProvider = buildFormulaProvider(
              'Floor Estimating',
              (ri, f) => {
                const r = displayRows[ri];
                return r ? getFloorFormulaInfo(r, f) : null;
              },
              (f) => isFloorComputed(f) ? 'computed' : (isFloorEditable(f) ? 'user' : 'catalog'),
              (ri, f) => {
                const r = displayRows[ri];
                return r ? /** @type {Record<string, any>} */ (r)[f] : undefined;
              }
            );
            openDrillDown(entry, feProvider);
          }
        }
        return;
      }

      // Editable cell click — inline edit
      if (target.tagName === 'TD' && target.classList.contains('cell-editable')) {
        const rowId = target.dataset.row;
        const col = target.dataset.col;
        if (!rowId || !col) return;
        if (target.querySelector('input, select')) return; // already editing

        const currentVal = target.textContent || '';

        if (col === 'calculationType') {
          const select = document.createElement('select');
          CALC_TYPES.forEach((t) => {
            const opt = document.createElement('option');
            opt.value = t;
            opt.textContent = t;
            if (t === currentVal) opt.selected = true;
            select.appendChild(opt);
          });
          select.style.width = '100%';
          target.textContent = '';
          target.appendChild(select);
          select.focus();

          const save = async () => {
            await updateFloorEstRow(projectId, rowId, { calculationType: select.value }, 'user');
            renderProjectFloorEstimating(projectId);
          };
          select.addEventListener('change', save);
          select.addEventListener('blur', save);
        } else {
          const input = document.createElement('input');
          input.type = 'text';
          input.value = currentVal;
          input.style.width = '100%';
          input.style.boxSizing = 'border-box';
          target.textContent = '';
          target.appendChild(input);
          input.focus();
          input.select();

          const save = async () => {
            const newVal = input.value;
            /** @type {Record<string, any>} */
            const update = {};
            const numCols = new Set(['length', 'width', 'height', 'depth', 'diameter', 'count', 'wasteFactor']);
            if (numCols.has(col)) {
              update[col] = parseFloat(newVal) || 0;
            } else {
              update[col] = newVal;
            }
            await updateFloorEstRow(projectId, rowId, update, 'user');
            renderProjectFloorEstimating(projectId);
          };

          input.addEventListener('blur', save);
          input.addEventListener('keydown', (ke) => {
            if (ke.key === 'Enter') { ke.preventDefault(); save(); }
            if (ke.key === 'Escape') { renderProjectFloorEstimating(projectId); }
          });
        }
      }
    });
  }

  // Formula modal close
  if (closeFormulaBtn && formulaModal) {
    closeFormulaBtn.addEventListener('click', () => { formulaModal.style.display = 'none'; });
    const backdrop = formulaModal.querySelector('.modal-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => { formulaModal.style.display = 'none'; });
  }
}

let fqcShowAll = false;

/**
 * Render the Floor Quantity Calc view for a project.
 * Uses a Web Worker for computation and virtualized grid for display.
 * @param {string} projectId
 */
async function renderProjectFloorQtyCalc(projectId) {
  renderMain(`<h2 class="view-title">Loading Floor Quantity Calc...</h2>`);

  const [project, costCodes, wageEntries] = await Promise.all([
    getProject(projectId),
    getCostCodes(),
    getWageEntries(),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // Check if this project needs floor-level breakdown
  const needsFloor = await needsFloorBreakdown(projectId);
  if (!needsFloor) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">Floor Quantity Calc — ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>Floor-level breakdown not needed</h3>
        <p>This project does not have multi-building or floor-level data.</p>
        <p>Import Construct Connect data with multiple bid areas or add floor estimating rows to enable this view.</p>
      </div>
    `);
    return;
  }

  // Load cross-sheet data
  const [scopes, floorEstRows, ccRecord] = await Promise.all([
    getScopes(projectId),
    getFloorEstData(projectId),
    getRecord(ESTIMATES_STORE, `constructconnect_${projectId}`),
  ]);
  const ccRows = (ccRecord && ccRecord.data) ? ccRecord.data : [];

  // Show loading state while worker computes
  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Floor Quantity Calc — ${escapeHtml(project.name)}</h2>
    </div>
    <div class="card"><p>Computing floor quantities in background...</p></div>
  `);

  // Run computation in Web Worker
  const result = await computeFloorQtyCalc(projectId, costCodes, scopes, floorEstRows, ccRows, 'user');
  const rows = result.rows;

  // Floor summary
  const summary = getFloorQtySummary(rows);
  const summaryRows = summary.map((s) =>
    `<tr>
      <td>${escapeHtml(s.floor)}</td>
      <td>${s.rowCount}</td>
      <td>${s.totalQty.toFixed(2)}</td>
      <td>$${s.laborCost.toFixed(2)}</td>
      <td>$${s.materialCost.toFixed(2)}</td>
      <td>$${s.totalCost.toFixed(2)}</td>
    </tr>`
  ).join('');

  const columns = fqcShowAll ? FQC_COLUMNS : FQC_KEY_COLUMNS;

  const meta = await getFloorQtyCalcMeta(projectId);
  const metaInfo = meta ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${rows.length} rows | Computed in ${result.duration}ms${result.cached ? ' (cached)' : ''} | ${formatDate(meta.timestamp || '')}</span>` : '';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Floor Quantity Calc — ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="fqc-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="fqc-toggle-cols">${fqcShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    ${summary.length > 0 ? `
      <div class="card" style="margin-bottom:var(--spacing-md)">
        <h3 class="card-title">Floor Summary</h3>
        <table class="data-table">
          <thead><tr><th>Floor</th><th>Rows</th><th>Total Qty</th><th>Labor Cost</th><th>Material Cost</th><th>Total Cost</th></tr></thead>
          <tbody>${summaryRows}</tbody>
        </table>
      </div>
    ` : ''}
    <div class="card">
      <h3 class="card-title">Floor Quantity Detail (${rows.length} rows)</h3>
      <div id="fqc-grid-container"></div>
    </div>
  `);

  // Mount virtualized grid
  const gridContainer = document.getElementById('fqc-grid-container');
  if (gridContainer && rows.length > 0) {
    mountFQCGrid(gridContainer, {
      rows,
      columns,
      scrollTop: 0,
      viewportHeight: 500,
      projectId,
    });
  } else if (gridContainer) {
    gridContainer.innerHTML = '<p class="text-muted">No floor quantity data computed. Ensure floor estimating or construct connect data is present.</p>';
  }

  // Button handlers
  const recalcBtn = document.getElementById('fqc-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      // Force fresh computation by reloading data
      const [freshScopes, freshFeRows, freshCcRecord] = await Promise.all([
        getScopes(projectId),
        getFloorEstData(projectId),
        getRecord(ESTIMATES_STORE, `constructconnect_${projectId}`),
      ]);
      const freshCcRows = (freshCcRecord && freshCcRecord.data) ? freshCcRecord.data : [];
      await computeFloorQtyCalc(projectId, costCodes, freshScopes, freshFeRows, freshCcRows, 'user');
      renderProjectFloorQtyCalc(projectId);
    });
  }

  const toggleBtn = document.getElementById('fqc-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      fqcShowAll = !fqcShowAll;
      renderProjectFloorQtyCalc(projectId);
    });
  }
}

let clmShowAll = false;

/**
 * Render the Consolidated L&M Quantity view.
 * @param {string} projectId
 */
async function renderProjectConsolidatedLM(projectId) {
  renderMain(`<h2 class="view-title">Loading Consolidated L&amp;M Quantities...</h2>`);

  const [project, costCodes, mceRows, icsRows] = await Promise.all([
    getProject(projectId),
    getCostCodes(),
    getMaterialCostEntries(projectId),
    getItemCostSetupData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // Check if we have source data
  if (mceRows.length === 0 && icsRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">Consolidated L&amp;M — ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No source data available</h3>
        <p>Import Item Cost CSV data and/or set up Material Cost Entry to generate consolidated quantities.</p>
      </div>
    `);
    return;
  }

  // Compute consolidated data
  const rows = await computeConsolidatedLM(projectId, mceRows, icsRows, costCodes, 'user');
  const summary = getConsolidatedSummary(rows);
  const meta = await getConsolidatedLMMeta(projectId);

  const columns = clmShowAll ? CLM_COLUMNS : CLM_KEY_COLUMNS;

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${rows.length} rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Build table
  const headerCells = columns
    .map((col) => `<th>${/** @type {Record<string, any>} */ (CLM_HEADERS)[col] || col}</th>`)
    .join('');

  let bodyHtml = '';
  for (let clmi = 0; clmi < rows.length; clmi++) {
    const row = rows[clmi];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = columns.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isClmNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isClmNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isClmNumeric(col) ? ` class="dd-clickable" data-dd-row="${clmi}" data-dd-col="${col}"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    bodyHtml += `<tr>${cells}</tr>`;
  }

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Consolidated L&amp;M — ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="clm-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="clm-toggle-cols">${clmShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Extended Cost</td><td>$${summary.totalExtendedCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Total Labor Hours</td><td>${summary.totalLaborHours.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Total Labor Cost</td><td>$${summary.totalLaborCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Labor Rows</td><td>${summary.laborRows}</td></tr>
        <tr><td class="detail-label">Material Rows</td><td>${summary.materialRows}</td></tr>
        <tr><td class="detail-label">Other Rows</td><td>${summary.otherRows}</td></tr>
      </table>
    </div>
    <div class="card">
      <h3 class="card-title">Consolidated Quantities (${rows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('clm-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectConsolidatedLM(projectId);
    });
  }

  const toggleBtn = document.getElementById('clm-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      clmShowAll = !clmShowAll;
      renderProjectConsolidatedLM(projectId);
    });
  }

  // Drill-down handler for consolidated L&M
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    const clmProvider = buildFormulaProvider(
      'Consolidated L&M',
      (ri, f) => getConsolidatedFormulaInfo(ri, f),
      (f) => isClmNumeric(f) ? 'computed' : 'user',
      (ri, f) => {
        const r = rows[ri];
        return r ? /** @type {Record<string, any>} */ (r)[f] : undefined;
      }
    );
    attachDrillDownHandler(mainContent, clmProvider);
  }
}

/** Whether to show all columns or just key columns in labor & material cost view. */
let lmcShowAll = false;

/**
 * Render the labor & material cost view for a project.
 * @param {string} projectId
 */
async function renderProjectLaborMaterialCost(projectId) {
  renderMain(`<h2 class="view-title">Loading Labor &amp; Material Cost...</h2>`);

  const [project, costCodes, materialCodes, wageEntries, clmRows, mceRows] = await Promise.all([
    getProject(projectId),
    getCostCodes(),
    getMaterialCodes(),
    getWageEntries(),
    getConsolidatedLMData(projectId),
    getMaterialCostEntries(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // Check if we have source data
  if (clmRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">L&amp;M Cost &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No consolidated data available</h3>
        <p>Generate Consolidated L&amp;M Quantity data first, then return here to view the cost breakdown.</p>
        <a href="#/project/${escapeHtml(projectId)}/consolidated-lm" class="btn btn-primary">Go to Consolidated L&amp;M</a>
      </div>
    `);
    return;
  }

  // Compute labor & material cost
  const rows = await computeLaborMaterialCost(projectId, clmRows, mceRows, costCodes, materialCodes, wageEntries, 'user');
  const summary = getLMCSummary(rows);
  const meta = await getLaborMaterialCostMeta(projectId);

  const columns = lmcShowAll ? LMC_COLUMNS : LMC_KEY_COLUMNS;

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${rows.length} rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Build table
  const headerCells = columns
    .map((col) => `<th>${/** @type {Record<string, any>} */ (LMC_HEADERS)[col] || col}</th>`)
    .join('');

  let bodyHtml = '';
  for (let lmci = 0; lmci < rows.length; lmci++) {
    const row = rows[lmci];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = columns.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isLmcNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isLmcNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isLmcNumeric(col) ? ` class="dd-clickable" data-dd-row="${lmci}" data-dd-col="${col}"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    bodyHtml += `<tr>${cells}</tr>`;
  }

  const laborPct = summary.grandTotal > 0 ? round2((summary.totalLaborCost / summary.grandTotal) * 100) : 0;
  const materialPct = summary.grandTotal > 0 ? round2((summary.totalMaterialCost / summary.grandTotal) * 100) : 0;
  const otherPct = summary.grandTotal > 0 ? round2((summary.totalOtherCost / summary.grandTotal) * 100) : 0;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">L&amp;M Cost &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="lmc-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="lmc-toggle-cols">${lmcShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Cost Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Labor Cost</td><td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td><td style="text-align:right">${laborPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Total Material Cost</td><td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td><td style="text-align:right">${materialPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Total Other Cost</td><td style="text-align:right">$${summary.totalOtherCost.toFixed(2)}</td><td style="text-align:right">${otherPct.toFixed(1)}%</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Grand Total</td><td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td><td style="text-align:right">100%</td></tr>
        <tr><td class="detail-label">Total Labor Hours</td><td style="text-align:right">${summary.totalLaborHours.toFixed(2)}</td><td></td></tr>
        <tr><td class="detail-label">Labor Rows</td><td style="text-align:right">${summary.laborRows}</td><td></td></tr>
        <tr><td class="detail-label">Material Rows</td><td style="text-align:right">${summary.materialRows}</td><td></td></tr>
        <tr><td class="detail-label">Other Rows</td><td style="text-align:right">${summary.otherRows}</td><td></td></tr>
      </table>
    </div>
    <div class="card">
      <h3 class="card-title">Labor &amp; Material Cost Breakdown (${rows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('lmc-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectLaborMaterialCost(projectId);
    });
  }

  const toggleBtn = document.getElementById('lmc-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      lmcShowAll = !lmcShowAll;
      renderProjectLaborMaterialCost(projectId);
    });
  }

  // Drill-down handler for L&M Cost
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    const lmcProvider = buildFormulaProvider(
      'Labor & Material Cost',
      (ri, f) => getLMCFormulaInfo(ri, f),
      (f) => isLmcNumeric(f) ? 'computed' : 'user',
      (ri, f) => {
        const r = rows[ri];
        return r ? /** @type {Record<string, any>} */ (r)[f] : undefined;
      }
    );
    attachDrillDownHandler(mainContent, lmcProvider);
  }
}

/** Whether to show all columns or just key columns in equip/travel view. */
let etShowAll = false;
/** Whether to show all columns or just key columns in all other cost view. */
let aocShowAll = false;

/**
 * Render the combined Equipment, Travel & Other Costs view.
 * @param {string} projectId
 */
async function renderProjectOtherCosts(projectId) {
  renderMain(`<h2 class="view-title">Loading Equipment, Travel &amp; Other Costs...</h2>`);

  const [project, scopeRows, costCodes, etRows, aocRows] = await Promise.all([
    getProject(projectId),
    getScopes(projectId),
    getCostCodes(),
    getEquipTravelData(projectId),
    getAllOtherCostData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const etMeta = await getEquipTravelMeta(projectId);
  const aocMeta = await getAllOtherCostMeta(projectId);

  const etSummary = getETSummary(etRows);
  const aocSummary = getAOCSummary(aocRows);
  const grandTotal = round2(etSummary.grandTotal + aocSummary.totalCost);

  // Equipment & Travel table
  const etCols = etShowAll ? ET_COLUMNS : ET_KEY_COLUMNS;
  const etHeaderCells = etCols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (ET_HEADERS)[col] || col}</th>`)
    .join('') + '<th>Actions</th>';

  let etBodyHtml = '';
  for (const row of etRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = etCols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isEtNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isEtNumeric(col) ? ' style="text-align:right"' : '';
      const editAttr = isEtEditable(col) ? ` class="editable" data-action="et-edit-cell" data-row-id="${escapeHtml(row.id)}" data-field="${col}"` : '';
      return `<td${cls}${editAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    etBodyHtml += `<tr>${cells}<td><button class="btn btn-sm" data-action="et-delete" data-row-id="${escapeHtml(row.id)}">&times;</button></td></tr>`;
  }

  // All Other Cost table
  const aocCols = aocShowAll ? AOC_COLUMNS : AOC_KEY_COLUMNS;
  const aocHeaderCells = aocCols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (AOC_HEADERS)[col] || col}</th>`)
    .join('') + '<th>Actions</th>';

  let aocBodyHtml = '';
  for (const row of aocRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = aocCols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isAocNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isAocNumeric(col) ? ' style="text-align:right"' : '';
      const editAttr = isAocEditable(col) ? ` class="editable" data-action="aoc-edit-cell" data-row-id="${escapeHtml(row.id)}" data-field="${col}"` : '';
      return `<td${cls}${editAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    aocBodyHtml += `<tr>${cells}<td><button class="btn btn-sm" data-action="aoc-delete" data-row-id="${escapeHtml(row.id)}">&times;</button></td></tr>`;
  }

  // Category summary for All Other Cost
  let catSummaryHtml = '';
  for (const [cat, val] of Object.entries(aocSummary.byCategory)) {
    catSummaryHtml += `<tr><td class="detail-label">${escapeHtml(cat)}</td><td style="text-align:right">$${round2(/** @type {number} */ (val)).toFixed(2)}</td></tr>`;
  }

  const etMetaInfo = etMeta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${etRows.length} rows | ${formatDate(etMeta.timestamp || '')}</span>`
    : '';
  const aocMetaInfo = aocMeta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${aocRows.length} rows | ${formatDate(aocMeta.timestamp || '')}</span>`
    : '';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Equip, Travel &amp; Other &mdash; ${escapeHtml(project.name)}</h2>
    </div>

    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Combined Cost Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Equipment Cost</td><td style="text-align:right">$${etSummary.totalEquipCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Travel Cost</td><td style="text-align:right">$${etSummary.totalTravelCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">All Other Cost</td><td style="text-align:right">$${aocSummary.totalCost.toFixed(2)}</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Grand Total</td><td style="text-align:right">$${grandTotal.toFixed(2)}</td></tr>
      </table>
    </div>

    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Equipment &amp; Travel (${etRows.length} rows) ${etMetaInfo}</h3>
      <div class="toolbar" style="margin-bottom:var(--spacing-sm)">
        <button class="btn btn-primary" id="et-add-btn">Add Row</button>
        <button class="btn btn-secondary" id="et-recalc-btn">Recalculate</button>
        <button class="btn btn-secondary" id="et-toggle-cols">${etShowAll ? 'Key Columns' : 'All Columns'}</button>
      </div>
      ${etRows.length === 0
        ? `<div class="empty-state"><p>No equipment &amp; travel entries. Click "Add Row" or "Recalculate" to generate from scopes.</p></div>`
        : `<div class="table-scroll"><table class="data-table"><thead><tr>${etHeaderCells}</tr></thead><tbody>${etBodyHtml}</tbody></table></div>`
      }
    </div>

    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">All Other Costs (${aocRows.length} rows) ${aocMetaInfo}</h3>
      <div class="toolbar" style="margin-bottom:var(--spacing-sm)">
        <button class="btn btn-primary" id="aoc-add-btn">Add Row</button>
        <button class="btn btn-secondary" id="aoc-recalc-btn">Recalculate</button>
        <button class="btn btn-secondary" id="aoc-toggle-cols">${aocShowAll ? 'Key Columns' : 'All Columns'}</button>
      </div>
      ${aocRows.length === 0
        ? `<div class="empty-state"><p>No other cost entries. Click "Add Row" or "Recalculate" to generate from scopes.</p></div>`
        : `<div class="table-scroll"><table class="data-table"><thead><tr>${aocHeaderCells}</tr></thead><tbody>${aocBodyHtml}</tbody></table></div>`
      }
      ${catSummaryHtml ? `<details style="margin-top:var(--spacing-sm)"><summary>Cost by Category</summary><table class="detail-table">${catSummaryHtml}</table></details>` : ''}
    </div>
  `);

  // ─── Event Handlers ─────────────────────────────────────────────────────

  // Equipment & Travel: add row
  const etAddBtn = document.getElementById('et-add-btn');
  if (etAddBtn) {
    etAddBtn.addEventListener('click', async () => {
      await addETRow(projectId);
      renderProjectOtherCosts(projectId);
    });
  }

  // Equipment & Travel: recalculate from scopes
  const etRecalcBtn = document.getElementById('et-recalc-btn');
  if (etRecalcBtn) {
    etRecalcBtn.addEventListener('click', async () => {
      etRecalcBtn.textContent = 'Recalculating...';
      etRecalcBtn.setAttribute('disabled', 'true');
      await computeEquipTravel(projectId, scopeRows, costCodes, 'user');
      renderProjectOtherCosts(projectId);
    });
  }

  // Equipment & Travel: toggle columns
  const etToggleBtn = document.getElementById('et-toggle-cols');
  if (etToggleBtn) {
    etToggleBtn.addEventListener('click', () => {
      etShowAll = !etShowAll;
      renderProjectOtherCosts(projectId);
    });
  }

  // All Other Cost: add row
  const aocAddBtn = document.getElementById('aoc-add-btn');
  if (aocAddBtn) {
    aocAddBtn.addEventListener('click', async () => {
      await addAOCRow(projectId);
      renderProjectOtherCosts(projectId);
    });
  }

  // All Other Cost: recalculate from scopes
  const aocRecalcBtn = document.getElementById('aoc-recalc-btn');
  if (aocRecalcBtn) {
    aocRecalcBtn.addEventListener('click', async () => {
      aocRecalcBtn.textContent = 'Recalculating...';
      aocRecalcBtn.setAttribute('disabled', 'true');
      await computeAllOtherCost(projectId, scopeRows, costCodes, 'user');
      renderProjectOtherCosts(projectId);
    });
  }

  // All Other Cost: toggle columns
  const aocToggleBtn = document.getElementById('aoc-toggle-cols');
  if (aocToggleBtn) {
    aocToggleBtn.addEventListener('click', () => {
      aocShowAll = !aocShowAll;
      renderProjectOtherCosts(projectId);
    });
  }

  // Inline editing + deletion via event delegation on document
  document.addEventListener('click', /** @param {MouseEvent} e */ async function otherCostsClickHandler(e) {
    const target = /** @type {HTMLElement} */ (e.target);
    const action = target.getAttribute('data-action');
    if (!action) return;

    // Equipment & Travel: delete row
    if (action === 'et-delete') {
      const rowId = target.getAttribute('data-row-id');
      if (rowId && confirm('Delete this equipment/travel row?')) {
        document.removeEventListener('click', otherCostsClickHandler);
        await deleteETRow(projectId, rowId);
        renderProjectOtherCosts(projectId);
      }
      return;
    }

    // All Other Cost: delete row
    if (action === 'aoc-delete') {
      const rowId = target.getAttribute('data-row-id');
      if (rowId && confirm('Delete this other cost row?')) {
        document.removeEventListener('click', otherCostsClickHandler);
        await deleteAOCRow(projectId, rowId);
        renderProjectOtherCosts(projectId);
      }
      return;
    }

    // Equipment & Travel: inline edit
    if (action === 'et-edit-cell') {
      const rowId = target.getAttribute('data-row-id') || '';
      const field = target.getAttribute('data-field') || '';
      const currentVal = target.textContent || '';
      const input = document.createElement('input');
      input.type = isEtNumeric(field) ? 'number' : 'text';
      input.value = currentVal;
      input.style.width = '100%';
      input.style.boxSizing = 'border-box';
      target.textContent = '';
      target.appendChild(input);
      input.focus();
      const save = async () => {
        document.removeEventListener('click', otherCostsClickHandler);
        await updateETCell(projectId, rowId, field, input.value);
        renderProjectOtherCosts(projectId);
      };
      input.addEventListener('blur', save);
      input.addEventListener('keydown', (ke) => {
        if (ke.key === 'Enter') { input.blur(); }
        if (ke.key === 'Escape') {
          target.textContent = currentVal;
        }
      });
      e.stopPropagation();
      return;
    }

    // All Other Cost: inline edit
    if (action === 'aoc-edit-cell') {
      const rowId = target.getAttribute('data-row-id') || '';
      const field = target.getAttribute('data-field') || '';
      const currentVal = target.textContent || '';
      const input = document.createElement('input');
      input.type = isAocNumeric(field) ? 'number' : 'text';
      input.value = currentVal;
      input.style.width = '100%';
      input.style.boxSizing = 'border-box';
      target.textContent = '';
      target.appendChild(input);
      input.focus();
      const save = async () => {
        document.removeEventListener('click', otherCostsClickHandler);
        await updateAOCCell(projectId, rowId, field, input.value);
        renderProjectOtherCosts(projectId);
      };
      input.addEventListener('blur', save);
      input.addEventListener('keydown', (ke) => {
        if (ke.key === 'Enter') { input.blur(); }
        if (ke.key === 'Escape') {
          target.textContent = currentVal;
        }
      });
      e.stopPropagation();
      return;
    }
  });
}

/** Whether to show all columns or just key columns in cost budget accumulation view. */
let cbaShowAll = false;

/**
 * Render the cost budget view for a project.
 * @param {string} projectId
 */
async function renderProjectCostBudget(projectId) {
  renderMain(`<h2 class="view-title">Loading Cost Budget...</h2>`);

  const [project, lmcRows, etRows, aocRows] = await Promise.all([
    getProject(projectId),
    getLaborMaterialCostData(projectId),
    getEquipTravelData(projectId),
    getAllOtherCostData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  // Check for upstream data
  if (lmcRows.length === 0 && etRows.length === 0 && aocRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">Cost Budget &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No cost data available</h3>
        <p>Generate upstream cost data first (L&amp;M Cost, Equipment &amp; Travel, or Other Costs), then return here.</p>
        <a href="#/project/${escapeHtml(projectId)}/labor-material-cost" class="btn btn-primary">Go to L&amp;M Cost</a>
      </div>
    `);
    return;
  }

  // Compute cost budget
  const { accumRows, budgetRows } = await computeCostBudget(projectId, lmcRows, etRows, aocRows, 'user');
  const summary = getCostBudgetSummary(budgetRows);
  const meta = await getCostBudgetMeta(projectId);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${accumRows.length} accum rows → ${budgetRows.length} budget rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Cost Budget Summary table (by division)
  const cbHeaderCells = CB_COLUMNS
    .map((col) => `<th>${/** @type {Record<string, any>} */ (CB_HEADERS)[col] || col}</th>`)
    .join('');

  let cbBodyHtml = '';
  for (let cbi = 0; cbi < budgetRows.length; cbi++) {
    const row = budgetRows[cbi];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = CB_COLUMNS.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isCbNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isCbNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isCbNumeric(col) ? ` class="dd-clickable" data-dd-row="${cbi}" data-dd-col="${col}" data-dd-sheet="budget"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    cbBodyHtml += `<tr>${cells}</tr>`;
  }

  // Totals row
  cbBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
    <td></td><td>TOTAL</td><td></td>
    <td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalEquipmentCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalOtherCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td>
  </tr>`;

  // Cost Budget Accumulation table (detail)
  const cbaCols = cbaShowAll ? CBA_COLUMNS : CBA_KEY_COLUMNS;
  const cbaHeaderCells = cbaCols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (CBA_HEADERS)[col] || col}</th>`)
    .join('');

  let cbaBodyHtml = '';
  for (let cbai = 0; cbai < accumRows.length; cbai++) {
    const row = accumRows[cbai];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = cbaCols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isCbNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isCbNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isCbNumeric(col) ? ` class="dd-clickable" data-dd-row="${cbai}" data-dd-col="${col}" data-dd-sheet="accumulation"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    cbaBodyHtml += `<tr>${cells}</tr>`;
  }

  // Percentages
  const laborPct = summary.grandTotal > 0 ? round2((summary.totalLaborCost / summary.grandTotal) * 100) : 0;
  const materialPct = summary.grandTotal > 0 ? round2((summary.totalMaterialCost / summary.grandTotal) * 100) : 0;
  const equipPct = summary.grandTotal > 0 ? round2((summary.totalEquipmentCost / summary.grandTotal) * 100) : 0;
  const otherPct = summary.grandTotal > 0 ? round2((summary.totalOtherCost / summary.grandTotal) * 100) : 0;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Cost Budget &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="cb-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="cb-toggle-cols">${cbaShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Cost Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Labor</td><td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td><td style="text-align:right">${laborPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Material</td><td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td><td style="text-align:right">${materialPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Equipment</td><td style="text-align:right">$${summary.totalEquipmentCost.toFixed(2)}</td><td style="text-align:right">${equipPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Other</td><td style="text-align:right">$${summary.totalOtherCost.toFixed(2)}</td><td style="text-align:right">${otherPct.toFixed(1)}%</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Grand Total</td><td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td><td style="text-align:right">100%</td></tr>
        <tr><td class="detail-label">Divisions</td><td style="text-align:right">${summary.divisionCount}</td><td></td></tr>
      </table>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Cost Budget by Division (${budgetRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${cbHeaderCells}</tr></thead>
          <tbody>${cbBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h3 class="card-title">Cost Budget Accumulation (${accumRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${cbaHeaderCells}</tr></thead>
          <tbody>${cbaBodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('cb-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectCostBudget(projectId);
    });
  }

  const toggleBtn = document.getElementById('cb-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      cbaShowAll = !cbaShowAll;
      renderProjectCostBudget(projectId);
    });
  }

  // Drill-down handler for cost budget
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    mainContent.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      const cell = target.closest('[data-dd-row][data-dd-col]');
      if (!cell) return;
      const el = /** @type {HTMLElement} */ (cell);
      const rowIdx = parseInt(el.dataset.ddRow || '-1', 10);
      const field = el.dataset.ddCol || '';
      const sheet = el.dataset.ddSheet || 'budget';
      if (rowIdx < 0 || !field) return;
      const info = getCostBudgetFormulaInfo(sheet, rowIdx, field);
      const sourceRows = sheet === 'accumulation' ? accumRows : budgetRows;
      const rd = sourceRows[rowIdx];
      const val = rd ? /** @type {Record<string, any>} */ (rd)[field] : undefined;
      const entry = createDrillDownEntry(field, val, 'computed', info);
      const provider = buildFormulaProvider(
        'Cost Budget',
        (ri, f) => getCostBudgetFormulaInfo('budget', ri, f),
        (f) => isCbNumeric(f) ? 'computed' : 'user',
        (ri, f) => {
          const r = budgetRows[ri];
          return r ? /** @type {Record<string, any>} */ (r)[f] : undefined;
        }
      );
      openDrillDown(entry, provider);
    });
  }
}

/** Whether to show all columns or just key columns in revenue budget views. */
let crbShowAll = false;
let rbaShowAll = false;

/**
 * Render the Revenue Budget view for a project.
 * @param {string} projectId
 */
async function renderProjectRevenueBudget(projectId) {
  renderMain(`<h2 class="view-title">Loading Revenue Budget...</h2>`);

  const [project, costBudgetData] = await Promise.all([
    getProject(projectId),
    getCostBudgetData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const accumRows = costBudgetData.accumRows || [];

  // Check for upstream data
  if (accumRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">Revenue Budget &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No cost data available</h3>
        <p>Generate the Cost Budget first, then return here to calculate revenue.</p>
        <a href="#/project/${escapeHtml(projectId)}/cost-budget" class="btn btn-primary">Go to Cost Budget</a>
      </div>
    `);
    return;
  }

  // Compute revenue budget
  const { crbRows, rbaRows, rbRows } = await computeRevenueBudget(projectId, accumRows, {}, 'user');
  const summary = getRevenueBudgetSummary(rbRows);
  const meta = await getRevenueBudgetMeta(projectId);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${crbRows.length} cost-for-rev → ${rbaRows.length} accum → ${rbRows.length} budget rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Revenue Budget Summary table
  const rbHeaderCells = RB_COLUMNS
    .map((col) => `<th>${/** @type {Record<string, any>} */ (RB_HEADERS)[col] || col}</th>`)
    .join('');

  let rbBodyHtml = '';
  for (let rbi = 0; rbi < rbRows.length; rbi++) {
    const row = rbRows[rbi];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = RB_COLUMNS.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isRbNumeric(col) && typeof val === 'number'
        ? (col === 'marginPct' ? val.toFixed(1) + '%' : val.toFixed(2))
        : String(val);
      const cls = isRbNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isRbNumeric(col) ? ` class="dd-clickable" data-dd-row="${rbi}" data-dd-col="${col}" data-dd-sheet="rb"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    rbBodyHtml += `<tr>${cells}</tr>`;
  }

  // Totals row
  rbBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
    <td></td><td>TOTAL</td>
    <td style="text-align:right">$${summary.totalCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalRevenue.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMargin.toFixed(2)}</td>
    <td style="text-align:right">${summary.marginPct.toFixed(1)}%</td>
  </tr>`;

  // Revenue Budget Accumulation table
  const rbaCols = rbaShowAll ? RBA_COLUMNS : RBA_KEY_COLUMNS;
  const rbaHeaderCells = rbaCols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (RBA_HEADERS)[col] || col}</th>`)
    .join('');

  let rbaBodyHtml = '';
  for (const row of rbaRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = rbaCols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isRbNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isRbNumeric(col) ? ' style="text-align:right"' : '';
      return `<td${cls}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    rbaBodyHtml += `<tr>${cells}</tr>`;
  }

  // Cost for Revenue Budget table
  const crbCols = crbShowAll ? CRB_COLUMNS : CRB_KEY_COLUMNS;
  const crbHeaderCells = crbCols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (CRB_HEADERS)[col] || col}</th>`)
    .join('');

  let crbBodyHtml = '';
  for (const row of crbRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = crbCols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isRbNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isRbNumeric(col) ? ' style="text-align:right"' : '';
      return `<td${cls}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    crbBodyHtml += `<tr>${cells}</tr>`;
  }

  // Percentages
  const costPct = summary.totalRevenue > 0 ? round2((summary.totalCost / summary.totalRevenue) * 100) : 0;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Revenue Budget &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="rb-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="rb-toggle-crb-cols">${crbShowAll ? 'Key Columns' : 'All Columns'} (Cost for Rev)</button>
      <button class="btn btn-secondary" id="rb-toggle-rba-cols">${rbaShowAll ? 'Key Columns' : 'All Columns'} (Accum)</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Revenue Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Cost</td><td style="text-align:right">$${summary.totalCost.toFixed(2)}</td><td style="text-align:right">${costPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Total Revenue</td><td style="text-align:right">$${summary.totalRevenue.toFixed(2)}</td><td style="text-align:right">100%</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Margin</td><td style="text-align:right">$${summary.totalMargin.toFixed(2)}</td><td style="text-align:right">${summary.marginPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Divisions</td><td style="text-align:right">${summary.divisionCount}</td><td></td></tr>
      </table>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Revenue Budget by Division (${rbRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${rbHeaderCells}</tr></thead>
          <tbody>${rbBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Revenue Budget Accumulation (${rbaRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${rbaHeaderCells}</tr></thead>
          <tbody>${rbaBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h3 class="card-title">Cost for Revenue Budget (${crbRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${crbHeaderCells}</tr></thead>
          <tbody>${crbBodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('rb-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectRevenueBudget(projectId);
    });
  }

  const toggleCrbBtn = document.getElementById('rb-toggle-crb-cols');
  if (toggleCrbBtn) {
    toggleCrbBtn.addEventListener('click', () => {
      crbShowAll = !crbShowAll;
      renderProjectRevenueBudget(projectId);
    });
  }

  const toggleRbaBtn = document.getElementById('rb-toggle-rba-cols');
  if (toggleRbaBtn) {
    toggleRbaBtn.addEventListener('click', () => {
      rbaShowAll = !rbaShowAll;
      renderProjectRevenueBudget(projectId);
    });
  }

  // Drill-down handler for revenue budget
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    const rbProvider = buildFormulaProvider(
      'Revenue Budget',
      (ri, f) => getRevenueBudgetFormulaInfo('rb', ri, f),
      (f) => isRbNumeric(f) ? 'computed' : 'user',
      (ri, f) => {
        const r = rbRows[ri];
        return r ? /** @type {Record<string, any>} */ (r)[f] : undefined;
      }
    );
    attachDrillDownHandler(mainContent, rbProvider);
  }
}

// ─── DR Estimate ────────────────────────────────────────────────────────────

let drShowAll = false;
let fpShowAll = false;
let efShowAll = false;
let proposalShowAll = false;

/**
 * @param {string} projectId
 */
async function renderProjectDREstimate(projectId) {
  renderMain(`<h2 class="view-title">Loading DR Estimate...</h2>`);

  const [project, mceRows, scopeRows, wageRows] = await Promise.all([
    getProject(projectId),
    getMaterialCostEntries(projectId),
    getScopes(projectId),
    getWageEntries(),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  if (!mceRows || mceRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">DR Estimate &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No material cost data available</h3>
        <p>Complete the Material Cost Entry first, then return here to generate the DR Estimate.</p>
        <a href="#/project/${escapeHtml(projectId)}/material-costs" class="btn btn-primary">Go to Material Cost Entry</a>
      </div>
    `);
    return;
  }

  // Compute DR estimate
  const drRows = await computeDREstimate(projectId, mceRows, scopeRows, wageRows, {}, 'user');
  const summary = getDRSummary(drRows);
  const divSummary = getDRDivisionSummary(drRows);
  const meta = await getDREstimateMeta(projectId);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${drRows.length} rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Division summary table
  let divBodyHtml = '';
  for (const ds of divSummary) {
    divBodyHtml += `<tr>
      <td>${escapeHtml(ds.division)}</td>
      <td style="text-align:right">${ds.laborCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.materialCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.totalCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.grandTotal.toFixed(2)}</td>
    </tr>`;
  }
  divBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
    <td>TOTAL</td>
    <td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalBaseCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td>
  </tr>`;

  // Detail table
  const cols = drShowAll ? DR_COLUMNS : DR_KEY_COLUMNS;
  const headerCells = cols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (DR_HEADERS)[col] || col}</th>`)
    .join('');

  let bodyHtml = '';
  for (let di = 0; di < drRows.length; di++) {
    const row = drRows[di];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = cols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isDrNumeric(col) && typeof val === 'number'
        ? (col === 'laborPct' || col === 'materialPct' || col === 'markupPct' || col === 'contingencyPct'
          ? val.toFixed(1) + '%'
          : val.toFixed(2))
        : String(val);
      const cls = isDrNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isDrNumeric(col) ? ` class="dd-clickable" data-dd-row="${di}" data-dd-col="${col}"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    bodyHtml += `<tr>${cells}</tr>`;
  }

  // Markup and contingency percentages for display
  const markupPct = drRows.length > 0 ? drRows[0].markupPct : 10;
  const contingencyPct = drRows.length > 0 ? drRows[0].contingencyPct : 5;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">DR Estimate &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="dr-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="dr-toggle-cols">${drShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">DR Estimate Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Labor Cost</td><td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Total Material Cost</td><td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Base Cost</td><td style="text-align:right">$${summary.totalBaseCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Markup (${markupPct}%)</td><td style="text-align:right">$${summary.totalMarkup.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Contingency (${contingencyPct}%)</td><td style="text-align:right">$${summary.totalContingency.toFixed(2)}</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Grand Total</td><td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Rows</td><td style="text-align:right">${summary.rowCount}</td></tr>
        <tr><td class="detail-label">Scopes</td><td style="text-align:right">${summary.scopeCount}</td></tr>
        <tr><td class="detail-label">Divisions</td><td style="text-align:right">${summary.divisionCount}</td></tr>
      </table>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">By Division (${divSummary.length} divisions)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Division</th><th>Labor $</th><th>Material $</th><th>Base Cost</th><th>Grand Total</th></tr></thead>
          <tbody>${divBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h3 class="card-title">DR Estimate Detail (${drRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('dr-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectDREstimate(projectId);
    });
  }

  const toggleBtn = document.getElementById('dr-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      drShowAll = !drShowAll;
      renderProjectDREstimate(projectId);
    });
  }

  // Drill-down handler for DR estimate
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    const drProvider = buildFormulaProvider(
      'DR Estimate',
      (ri, f) => getDRFormulaInfo(ri, f),
      (f) => isDrNumeric(f) ? 'computed' : 'user',
      (ri, f) => {
        const rd = drRows[ri];
        return rd ? /** @type {Record<string, any>} */ (rd)[f] : undefined;
      }
    );
    attachDrillDownHandler(mainContent, drProvider);
  }
}

// ─── FP Estimate ────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 */
async function renderProjectFPEstimate(projectId) {
  renderMain(`<h2 class="view-title">Loading FP Estimate...</h2>`);

  const [project, mceRows, scopeRows, wageRows, costBudgetData, revenueBudgetData] = await Promise.all([
    getProject(projectId),
    getMaterialCostEntries(projectId),
    getScopes(projectId),
    getWageEntries(),
    getCostBudgetData(projectId),
    getRevenueBudgetData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  if (!mceRows || mceRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">FP Estimate &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No material cost data available</h3>
        <p>Complete the Material Cost Entry first, then return here to generate the FP Estimate.</p>
        <a href="#/project/${escapeHtml(projectId)}/material-costs" class="btn btn-primary">Go to Material Cost Entry</a>
      </div>
    `);
    return;
  }

  // Compute FP estimate
  const costBudgetRows = costBudgetData.accumRows || [];
  const revenueBudgetRows = revenueBudgetData.rbRows || [];
  const fpRows = await computeFPEstimate(projectId, mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, {}, 'user');
  const summary = getFPSummary(fpRows);
  const divSummary = getFPDivisionSummary(fpRows);
  const meta = await getFPEstimateMeta(projectId);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${fpRows.length} rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Division summary table
  let divBodyHtml = '';
  for (const ds of divSummary) {
    divBodyHtml += `<tr>
      <td>${escapeHtml(ds.division)}</td>
      <td style="text-align:right">${ds.laborCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.materialCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.totalCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.bidPrice.toFixed(2)}</td>
      <td style="text-align:right">${ds.revenue.toFixed(2)}</td>
      <td style="text-align:right">${ds.margin.toFixed(2)}</td>
      <td style="text-align:right">${ds.marginPct.toFixed(1)}%</td>
    </tr>`;
  }
  divBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
    <td>TOTAL</td>
    <td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalBaseCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalBidPrice.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalRevenue.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMargin.toFixed(2)}</td>
    <td style="text-align:right">${summary.marginPct.toFixed(1)}%</td>
  </tr>`;

  // Detail table
  const cols = fpShowAll ? FP_COLUMNS : FP_KEY_COLUMNS;
  const headerCells = cols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (FP_HEADERS)[col] || col}</th>`)
    .join('');

  let bodyHtml = '';
  for (let fi = 0; fi < fpRows.length; fi++) {
    const row = fpRows[fi];
    /** @type {Record<string, any>} */
    const r = row;
    const cells = cols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isFpNumeric(col) && typeof val === 'number'
        ? (isFpPctColumn(col)
          ? val.toFixed(1) + '%'
          : val.toFixed(2))
        : String(val);
      const cls = isFpNumeric(col) ? ' style="text-align:right"' : '';
      const ddAttr = isFpNumeric(col) ? ` class="dd-clickable" data-dd-row="${fi}" data-dd-col="${col}"` : '';
      return `<td${cls}${ddAttr}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    bodyHtml += `<tr>${cells}</tr>`;
  }

  // Markup, contingency, overhead percentages for display
  const markupPct = fpRows.length > 0 ? fpRows[0].markupPct : 15;
  const contingencyPct = fpRows.length > 0 ? fpRows[0].contingencyPct : 5;
  const overheadPct = fpRows.length > 0 ? fpRows[0].overheadPct : 8;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">FP Estimate &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="fp-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="fp-toggle-cols">${fpShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">FP Estimate Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Labor Cost</td><td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Total Material Cost</td><td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Base Cost</td><td style="text-align:right">$${summary.totalBaseCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Markup (${markupPct}%)</td><td style="text-align:right">$${summary.totalMarkup.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Contingency (${contingencyPct}%)</td><td style="text-align:right">$${summary.totalContingency.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Overhead (${overheadPct}%)</td><td style="text-align:right">$${summary.totalOverhead.toFixed(2)}</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Bid Price</td><td style="text-align:right">$${summary.totalBidPrice.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Revenue</td><td style="text-align:right">$${summary.totalRevenue.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Margin</td><td style="text-align:right">$${summary.totalMargin.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Margin %</td><td style="text-align:right">${summary.marginPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Rows</td><td style="text-align:right">${summary.rowCount}</td></tr>
        <tr><td class="detail-label">Scopes</td><td style="text-align:right">${summary.scopeCount}</td></tr>
        <tr><td class="detail-label">Divisions</td><td style="text-align:right">${summary.divisionCount}</td></tr>
      </table>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">By Division (${divSummary.length} divisions)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Division</th><th>Labor $</th><th>Material $</th><th>Base Cost</th><th>Bid Price</th><th>Revenue</th><th>Margin</th><th>Margin %</th></tr></thead>
          <tbody>${divBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h3 class="card-title">FP Estimate Detail (${fpRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('fp-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectFPEstimate(projectId);
    });
  }

  const fpToggleBtn = document.getElementById('fp-toggle-cols');
  if (fpToggleBtn) {
    fpToggleBtn.addEventListener('click', () => {
      fpShowAll = !fpShowAll;
      renderProjectFPEstimate(projectId);
    });
  }

  // Drill-down handler for FP estimate
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    const fpProvider = buildFormulaProvider(
      'FP Estimate',
      (ri, f) => getFPFormulaInfo(ri, f),
      (f) => isFpNumeric(f) ? 'computed' : 'user',
      (ri, f) => {
        const rd = fpRows[ri];
        return rd ? /** @type {Record<string, any>} */ (rd)[f] : undefined;
      }
    );
    attachDrillDownHandler(mainContent, fpProvider);
  }
}

// ─── EF Estimate ────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 */
async function renderProjectEFEstimate(projectId) {
  renderMain(`<h2 class="view-title">Loading EF Estimate...</h2>`);

  const [project, mceRows, scopeRows, wageRows, costBudgetData, revenueBudgetData, drRows, fpRows] = await Promise.all([
    getProject(projectId),
    getMaterialCostEntries(projectId),
    getScopes(projectId),
    getWageEntries(),
    getCostBudgetData(projectId),
    getRevenueBudgetData(projectId),
    getDREstimateData(projectId),
    getFPEstimateData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  if (!mceRows || mceRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">EF Estimate &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No material cost data available</h3>
        <p>Complete the Material Cost Entry first, then return here to generate the EF Estimate.</p>
        <a href="#/project/${escapeHtml(projectId)}/material-costs" class="btn btn-primary">Go to Material Cost Entry</a>
      </div>
    `);
    return;
  }

  // Compute EF estimate
  const costBudgetRows = costBudgetData.accumRows || [];
  const revenueBudgetRows = revenueBudgetData.rbRows || [];
  const efRows = await computeEFEstimate(projectId, mceRows, scopeRows, wageRows, costBudgetRows, revenueBudgetRows, drRows, fpRows, {}, 'user');
  const summary = getEFSummary(efRows);
  const divSummary = getEFDivisionSummary(efRows);
  const meta = await getEFEstimateMeta(projectId);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${efRows.length} rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Division summary table
  let divBodyHtml = '';
  for (const ds of divSummary) {
    divBodyHtml += `<tr>
      <td>${escapeHtml(ds.division)}</td>
      <td style="text-align:right">${ds.laborCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.materialCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.totalCost.toFixed(2)}</td>
      <td style="text-align:right">${ds.bidPrice.toFixed(2)}</td>
      <td style="text-align:right">${ds.revenue.toFixed(2)}</td>
      <td style="text-align:right">${ds.margin.toFixed(2)}</td>
      <td style="text-align:right">${ds.marginPct.toFixed(1)}%</td>
      <td style="text-align:right">${ds.finalEstimate.toFixed(2)}</td>
    </tr>`;
  }
  divBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
    <td>TOTAL</td>
    <td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalBaseCost.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalBidPrice.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalRevenue.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMargin.toFixed(2)}</td>
    <td style="text-align:right">${summary.marginPct.toFixed(1)}%</td>
    <td style="text-align:right">$${summary.totalFinalEstimate.toFixed(2)}</td>
  </tr>`;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">EF Estimate &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="ef-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="ef-toggle-cols">${efShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">EF Estimate Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Labor Cost</td><td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Total Material Cost</td><td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Base Cost</td><td style="text-align:right">$${summary.totalBaseCost.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Markup</td><td style="text-align:right">$${summary.totalMarkup.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Contingency</td><td style="text-align:right">$${summary.totalContingency.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Overhead</td><td style="text-align:right">$${summary.totalOverhead.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Bid Price</td><td style="text-align:right">$${summary.totalBidPrice.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Revenue</td><td style="text-align:right">$${summary.totalRevenue.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Margin</td><td style="text-align:right">$${summary.totalMargin.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Margin %</td><td style="text-align:right">${summary.marginPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Escalation</td><td style="text-align:right">$${summary.totalEscalation.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Risk</td><td style="text-align:right">$${summary.totalRisk.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Mgmt Reserve</td><td style="text-align:right">$${summary.totalManagementReserve.toFixed(2)}</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Final Estimate</td><td style="text-align:right">$${summary.totalFinalEstimate.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Rows</td><td style="text-align:right">${summary.rowCount}</td></tr>
        <tr><td class="detail-label">Scopes</td><td style="text-align:right">${summary.scopeCount}</td></tr>
        <tr><td class="detail-label">Divisions</td><td style="text-align:right">${summary.divisionCount}</td></tr>
      </table>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">By Division (${divSummary.length} divisions)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Division</th><th>Labor $</th><th>Material $</th><th>Base Cost</th><th>Bid Price</th><th>Revenue</th><th>Margin</th><th>Margin %</th><th>Final Est</th></tr></thead>
          <tbody>${divBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h3 class="card-title">EF Estimate Detail (${efRows.length} rows) &mdash; Virtualized</h3>
      <div id="ef-vgrid-container"></div>
    </div>
  `);

  // Mount virtualized grid for detail
  const vgridContainer = document.getElementById('ef-vgrid-container');
  if (vgridContainer) {
    const cols = efShowAll ? EF_COLUMNS : EF_KEY_COLUMNS;
    mountEFVirtualGrid(vgridContainer, efRows, cols, /** @type {Record<string, string>} */ (EF_HEADERS));
  }

  // Button handlers
  const recalcBtn = document.getElementById('ef-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectEFEstimate(projectId);
    });
  }

  const efToggleBtn = document.getElementById('ef-toggle-cols');
  if (efToggleBtn) {
    efToggleBtn.addEventListener('click', () => {
      efShowAll = !efShowAll;
      renderProjectEFEstimate(projectId);
    });
  }
}

/**
 * Helper for rounding in the render context.
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function renderCostCodesView() {
  renderMain(`<h2 class="view-title">Cost Codes</h2><div class="card"><p>Loading...</p></div>`);

  const [codes, version] = await Promise.all([getCostCodes(), getCostCodeVersion()]);

  const versionInfo = version
    ? `<span class="version-badge">v${version.parentVersionId ? '...' : '1'} &mdash; ${escapeHtml(formatDate(version.timestamp))}</span>`
    : '<span class="version-badge">No version</span>';

  const tableColumns = ['code', 'description', 'division', 'costType', 'unit', 'laborType'];

  let tableHtml = '';
  if (codes.length === 0) {
    tableHtml = `<div class="empty-state"><p>No cost codes loaded. Import from CSV to get started.</p></div>`;
  } else {
    // Build table with action column
    const headerRow = tableColumns
      .map((col) => `<th>${COST_CODE_HEADERS[col] || col}</th>`)
      .join('') + '<th>Actions</th>';
    const bodyRows = codes
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          `<td class="action-cell">
            <button class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHtml(row.id)}">Delete</button>
          </td>` +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Cost Codes</h2>
      ${versionInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-add-cost-code">Add Cost Code</button>
      <button class="btn btn-secondary" id="btn-import-csv">Import CSV</button>
      <input type="file" id="csv-file-input" accept=".csv" style="display:none">
      <span class="record-count">${codes.length} records</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="cost-code-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="modal-title">Add Cost Code</h3>
        <form id="cost-code-form">
          <input type="hidden" id="cc-id" value="">
          ${COST_CODE_COLUMNS.map(
            (col) => `
            <div class="form-group">
              <label class="form-label" for="cc-${col}">${COST_CODE_HEADERS[col] || col}</label>
              <input class="form-input" type="text" id="cc-${col}" name="${col}">
            </div>`
          ).join('')}
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // Wire up event listeners
  setupCostCodeListeners(codes);
}

/**
 * Set up event listeners for the cost codes view.
 * @param {Record<string, any>[]} codes
 */
function setupCostCodeListeners(codes) {
  const addBtn = document.getElementById('btn-add-cost-code');
  const importBtn = document.getElementById('btn-import-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('csv-file-input'));
  const modal = document.getElementById('cost-code-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('cost-code-form'));
  const cancelBtn = document.getElementById('btn-cancel-modal');
  const modalTitle = document.getElementById('modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('cc-id'));

  if (addBtn && modal && modalTitle && idField) {
    addBtn.addEventListener('click', () => {
      modalTitle.textContent = 'Add Cost Code';
      idField.value = '';
      if (form) form.reset();
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      await importCostCodesFromCSV(text, 'user');
      renderCostCodesView();
    });
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      /** @type {Record<string, any>} */
      const data = {};
      for (const col of COST_CODE_COLUMNS) {
        data[col] = /** @type {string} */ (formData.get(col)) || '';
      }

      if (idField.value) {
        await updateCostCode(idField.value, data, 'user');
      } else {
        await createCostCode(/** @type {any} */ (data), 'user');
      }
      modal.style.display = 'none';
      renderCostCodesView();
    });
  }

  // Edit and delete buttons
  document.querySelectorAll('[data-action="edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const code = codes.find((c) => c.id === id);
      if (!code || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Cost Code';
      idField.value = id || '';
      for (const col of COST_CODE_COLUMNS) {
        const input = /** @type {HTMLInputElement|null} */ (document.getElementById(`cc-${col}`));
        if (input) input.value = /** @type {Record<string, any>} */ (code)[col] || '';
      }
      modal.style.display = 'flex';
    });
  });

  document.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const code = codes.find((c) => c.id === id);
      if (code && confirm(`Delete cost code ${code.code}?`)) {
        await deleteCostCode(id, 'user');
        renderCostCodesView();
      }
    });
  });
}

/** Whether to show all 79 columns or just key columns in the material codes view. */
let materialCodesShowAll = false;

async function renderMaterialCodes() {
  renderMain(`<h2 class="view-title">Material Codes</h2><div class="card"><p>Loading...</p></div>`);

  const [codes, version] = await Promise.all([getMaterialCodes(), getMaterialCodeVersion()]);

  const versionInfo = version
    ? `<span class="version-badge">v${version.parentVersionId ? '...' : '1'} &mdash; ${escapeHtml(formatDate(version.timestamp))}</span>`
    : '<span class="version-badge">No version</span>';

  const tableColumns = materialCodesShowAll ? MATERIAL_CODE_COLUMNS : MATERIAL_CODE_KEY_COLUMNS;

  let tableHtml = '';
  if (codes.length === 0) {
    tableHtml = `<div class="empty-state"><p>No material codes loaded. Import from CSV to get started.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => `<th>${MATERIAL_CODE_HEADERS[col] || col}</th>`)
      .join('') + '<th>Actions</th>';
    const bodyRows = codes
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          `<td class="action-cell">
            <button class="btn btn-secondary btn-sm" data-action="mc-edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-action="mc-delete" data-id="${escapeHtml(row.id)}">Delete</button>
          </td>` +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = materialCodesShowAll ? 'Show Key Columns' : 'Show All 79 Columns';

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Material Codes</h2>
      ${versionInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-add-material-code">Add Material Code</button>
      <button class="btn btn-secondary" id="btn-import-mc-csv">Import CSV</button>
      <input type="file" id="mc-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="btn-toggle-mc-columns">${toggleLabel}</button>
      <span class="record-count">${codes.length} records</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="material-code-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="mc-modal-title">Add Material Code</h3>
        <form id="material-code-form">
          <input type="hidden" id="mc-id" value="">
          ${MATERIAL_CODE_KEY_COLUMNS.filter((c) => c !== 'status').map(
            (col) => `
            <div class="form-group">
              <label class="form-label" for="mc-${col}">${MATERIAL_CODE_HEADERS[col] || col}</label>
              <input class="form-input" type="text" id="mc-${col}" name="${col}">
            </div>`
          ).join('')}
          <details class="form-details">
            <summary class="form-details-summary">Additional Fields</summary>
            ${MATERIAL_CODE_COLUMNS.filter((c) => !MATERIAL_CODE_KEY_COLUMNS.includes(c) && c !== 'status').map(
              (col) => `
              <div class="form-group">
                <label class="form-label" for="mc-${col}">${MATERIAL_CODE_HEADERS[col] || col}</label>
                <input class="form-input" type="text" id="mc-${col}" name="${col}">
              </div>`
            ).join('')}
          </details>
          <div class="form-group">
            <label class="form-label" for="mc-status">Status</label>
            <input class="form-input" type="text" id="mc-status" name="status" value="active">
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-mc-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  setupMaterialCodeListeners(codes);
}

/**
 * Set up event listeners for the material codes view.
 * @param {Record<string, any>[]} codes
 */
function setupMaterialCodeListeners(codes) {
  const addBtn = document.getElementById('btn-add-material-code');
  const importBtn = document.getElementById('btn-import-mc-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mc-csv-file-input'));
  const toggleBtn = document.getElementById('btn-toggle-mc-columns');
  const modal = document.getElementById('material-code-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('material-code-form'));
  const cancelBtn = document.getElementById('btn-cancel-mc-modal');
  const modalTitle = document.getElementById('mc-modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('mc-id'));

  if (addBtn && modal && modalTitle && idField) {
    addBtn.addEventListener('click', () => {
      modalTitle.textContent = 'Add Material Code';
      idField.value = '';
      if (form) form.reset();
      // Restore default status value after reset
      const statusInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mc-status'));
      if (statusInput) statusInput.value = 'active';
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      materialCodesShowAll = !materialCodesShowAll;
      renderMaterialCodes();
    });
  }

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      await importMaterialCodesFromCSV(text, 'user');
      renderMaterialCodes();
    });
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      /** @type {Record<string, any>} */
      const data = {};
      for (const col of MATERIAL_CODE_COLUMNS) {
        data[col] = /** @type {string} */ (formData.get(col)) || '';
      }

      if (idField.value) {
        await updateMaterialCode(idField.value, data, 'user');
      } else {
        await createMaterialCode(/** @type {any} */ (data), 'user');
      }
      modal.style.display = 'none';
      renderMaterialCodes();
    });
  }

  // Edit and delete buttons
  document.querySelectorAll('[data-action="mc-edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const code = codes.find((c) => c.id === id);
      if (!code || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Material Code';
      idField.value = id || '';
      for (const col of MATERIAL_CODE_COLUMNS) {
        const input = /** @type {HTMLInputElement|null} */ (document.getElementById(`mc-${col}`));
        if (input) input.value = /** @type {Record<string, any>} */ (code)[col] || '';
      }
      modal.style.display = 'flex';
    });
  });

  document.querySelectorAll('[data-action="mc-delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const code = codes.find((c) => c.id === id);
      if (code && confirm(`Delete material code ${code.code}?`)) {
        await deleteMaterialCode(id, 'user');
        renderMaterialCodes();
      }
    });
  });
}

/** Whether to show all 26 columns or just key columns in the wage calculator view. */
let wageShowAll = false;

async function renderWageCalculator() {
  renderMain(`<h2 class="view-title">Wage Calculator</h2><div class="card"><p>Loading...</p></div>`);

  const [entries, version] = await Promise.all([getWageEntries(), getWageVersion()]);

  const versionInfo = version
    ? `<span class="version-badge">v${version.parentVersionId ? '...' : '1'} &mdash; ${escapeHtml(formatDate(version.timestamp))}</span>`
    : '<span class="version-badge">No version</span>';

  const tableColumns = wageShowAll ? WAGE_COLUMNS : WAGE_KEY_COLUMNS;

  let tableHtml = '';
  if (entries.length === 0) {
    tableHtml = `<div class="empty-state"><p>No wage data loaded. Import from CSV to get started.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => `<th>${WAGE_HEADERS[col] || col}</th>`)
      .join('') + '<th>Actions</th>';
    const bodyRows = entries
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => {
            const val = /** @type {Record<string, any>} */ (row)[col] ?? '';
            const isComputed = col === 'totalBurden' || col === 'burdenedRate' || col === 'overtimeRate';
            const cls = isComputed ? ' class="cell-computed"' : '';
            return `<td${cls}>${escapeHtml(String(val))}</td>`;
          }).join('') +
          `<td class="action-cell">
            <button class="btn btn-secondary btn-sm" data-action="wc-breakdown" data-id="${escapeHtml(row.id)}">Breakdown</button>
            <button class="btn btn-secondary btn-sm" data-action="wc-edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-action="wc-delete" data-id="${escapeHtml(row.id)}">Delete</button>
          </td>` +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = wageShowAll ? 'Show Key Columns' : 'Show All 26 Columns';

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Wage Calculator</h2>
      ${versionInfo}
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-add-wage">Add Wage Entry</button>
      <button class="btn btn-secondary" id="btn-import-wc-csv">Import CSV</button>
      <input type="file" id="wc-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="btn-toggle-wc-columns">${toggleLabel}</button>
      <span class="record-count">${entries.length} records</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="wage-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="wc-modal-title">Add Wage Entry</h3>
        <form id="wage-form">
          <input type="hidden" id="wc-id" value="">
          ${WAGE_KEY_COLUMNS.filter((c) => c !== 'status' && c !== 'totalBurden' && c !== 'burdenedRate').map(
            (col) => `
            <div class="form-group">
              <label class="form-label" for="wc-${col}">${WAGE_HEADERS[col] || col}</label>
              <input class="form-input" type="text" id="wc-${col}" name="${col}">
            </div>`
          ).join('')}
          <details class="form-details">
            <summary class="form-details-summary">Burden Components &amp; Additional Fields</summary>
            ${WAGE_COLUMNS.filter((c) => !WAGE_KEY_COLUMNS.includes(c) && c !== 'status' && c !== 'totalBurden' && c !== 'burdenedRate' && c !== 'overtimeRate').map(
              (col) => `
              <div class="form-group">
                <label class="form-label" for="wc-${col}">${WAGE_HEADERS[col] || col}</label>
                <input class="form-input" type="text" id="wc-${col}" name="${col}">
              </div>`
            ).join('')}
          </details>
          <div class="form-group">
            <label class="form-label" for="wc-status">Status</label>
            <input class="form-input" type="text" id="wc-status" name="status" value="active">
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-wc-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
    <div id="burden-breakdown-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3>Burdened Rate Breakdown</h3>
        <div id="breakdown-content"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="btn-close-breakdown">Close</button>
        </div>
      </div>
    </div>
  `);

  setupWageListeners(entries);
}

/**
 * Set up event listeners for the wage calculator view.
 * @param {Record<string, any>[]} entries
 */
function setupWageListeners(entries) {
  const addBtn = document.getElementById('btn-add-wage');
  const importBtn = document.getElementById('btn-import-wc-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('wc-csv-file-input'));
  const toggleBtn = document.getElementById('btn-toggle-wc-columns');
  const modal = document.getElementById('wage-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('wage-form'));
  const cancelBtn = document.getElementById('btn-cancel-wc-modal');
  const modalTitle = document.getElementById('wc-modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('wc-id'));
  const breakdownModal = document.getElementById('burden-breakdown-modal');
  const breakdownContent = document.getElementById('breakdown-content');
  const closeBreakdownBtn = document.getElementById('btn-close-breakdown');

  if (addBtn && modal && modalTitle && idField) {
    addBtn.addEventListener('click', () => {
      modalTitle.textContent = 'Add Wage Entry';
      idField.value = '';
      if (form) form.reset();
      const statusInput = /** @type {HTMLInputElement|null} */ (document.getElementById('wc-status'));
      if (statusInput) statusInput.value = 'active';
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      wageShowAll = !wageShowAll;
      renderWageCalculator();
    });
  }

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      await importWageDataFromCSV(text, 'user');
      renderWageCalculator();
    });
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      /** @type {Record<string, any>} */
      const data = {};
      for (const col of WAGE_COLUMNS) {
        // Skip computed fields — they're recalculated
        if (col === 'totalBurden' || col === 'burdenedRate' || col === 'overtimeRate') continue;
        data[col] = /** @type {string} */ (formData.get(col)) || '';
      }

      if (idField.value) {
        await updateWageEntry(idField.value, data, 'user');
      } else {
        await createWageEntry(/** @type {any} */ (data), 'user');
      }
      modal.style.display = 'none';
      renderWageCalculator();
    });
  }

  // Breakdown button
  document.querySelectorAll('[data-action="wc-breakdown"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const entry = entries.find((e) => e.id === id);
      if (!entry || !breakdownModal || !breakdownContent) return;

      const breakdown = getBurdenBreakdown(/** @type {any} */ (entry));
      const totalBurden = parseFloat(entry.totalBurden) || 0;
      const burdenedRate = parseFloat(entry.burdenedRate) || 0;

      let html = `<table class="data-table"><thead><tr><th>Component</th><th style="text-align:right">Amount</th></tr></thead><tbody>`;
      for (const item of breakdown) {
        html += `<tr><td>${escapeHtml(item.label)}</td><td style="text-align:right">$${item.value.toFixed(2)}</td></tr>`;
      }
      html += `</tbody><tfoot>`;
      html += `<tr style="font-weight:600;border-top:2px solid var(--color-border)"><td>Total Burden</td><td style="text-align:right">$${totalBurden.toFixed(2)}</td></tr>`;
      html += `<tr style="font-weight:600"><td>Burdened Rate</td><td style="text-align:right" class="cell-computed">$${burdenedRate.toFixed(2)}</td></tr>`;
      html += `</tfoot></table>`;
      html += `<p style="margin-top:var(--spacing-md);font-size:var(--font-size-sm);color:var(--color-text-muted)">Burdened Rate = Base Rate + Sum of Burden Components = $${(parseFloat(entry.baseRate) || 0).toFixed(2)} + $${totalBurden.toFixed(2)} = $${burdenedRate.toFixed(2)}</p>`;

      breakdownContent.innerHTML = html;
      breakdownModal.style.display = 'flex';
    });
  });

  if (closeBreakdownBtn && breakdownModal) {
    closeBreakdownBtn.addEventListener('click', () => {
      breakdownModal.style.display = 'none';
    });
    const backdrop = breakdownModal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        breakdownModal.style.display = 'none';
      });
    }
  }

  // Edit and delete buttons
  document.querySelectorAll('[data-action="wc-edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const entry = entries.find((e) => e.id === id);
      if (!entry || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Wage Entry';
      idField.value = id || '';
      for (const col of WAGE_COLUMNS) {
        if (col === 'totalBurden' || col === 'burdenedRate' || col === 'overtimeRate') continue;
        const input = /** @type {HTMLInputElement|null} */ (document.getElementById(`wc-${col}`));
        if (input) input.value = /** @type {Record<string, any>} */ (entry)[col] || '';
      }
      modal.style.display = 'flex';
    });
  });

  document.querySelectorAll('[data-action="wc-delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const entry = entries.find((e) => e.id === id);
      if (entry && confirm(`Delete wage entry ${entry.tradeCode}?`)) {
        await deleteWageEntry(id, 'user');
        renderWageCalculator();
      }
    });
  });
}

/** Whether to show all 55 columns or just key columns in the scopes view. */
let scopesShowAll = false;

/**
 * Render the scopes & alternates view for a project.
 * @param {string} projectId
 */
async function renderProjectScopes(projectId) {
  renderMain(`<h2 class="view-title">Loading scopes...</h2>`);

  const [project, scopes] = await Promise.all([getProject(projectId), getScopes(projectId)]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const tableColumns = scopesShowAll ? SCOPE_COLUMNS : SCOPE_KEY_COLUMNS;

  let tableHtml = '';
  if (scopes.length === 0) {
    tableHtml = `<div class="empty-state"><p>No scopes defined. Add scopes or import from CSV.</p></div>`;
  } else {
    const headerRow = tableColumns
      .map((col) => `<th>${SCOPE_HEADERS[col] || col}</th>`)
      .join('') + '<th>Actions</th>';
    const bodyRows = scopes
      .map(
        (row) =>
          '<tr>' +
          tableColumns.map((col) => `<td>${escapeHtml(String(/** @type {Record<string, any>} */ (row)[col] ?? ''))}</td>`).join('') +
          `<td class="action-cell">
            <button class="btn btn-secondary btn-sm" data-action="scope-edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="btn btn-danger btn-sm" data-action="scope-delete" data-id="${escapeHtml(row.id)}">Delete</button>
          </td>` +
          '</tr>'
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const toggleLabel = scopesShowAll ? 'Show Key Columns' : 'Show All Columns';

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; ${escapeHtml(project.name)}</a>
      <h2 class="view-title">Scopes &amp; Alternates</h2>
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-add-scope">Add Scope</button>
      <button class="btn btn-secondary" id="btn-import-scope-csv">Import CSV</button>
      <input type="file" id="scope-csv-file-input" accept=".csv" style="display:none">
      <button class="btn btn-secondary" id="btn-toggle-scope-columns">${toggleLabel}</button>
      <span class="record-count">${scopes.length} scope entries</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <div id="scope-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="scope-modal-title">Add Scope</h3>
        <form id="scope-form">
          <input type="hidden" id="scope-id" value="">
          ${SCOPE_KEY_COLUMNS.filter((c) => c !== 'status').map(
            (col) => `
            <div class="form-group">
              <label class="form-label" for="scope-${col}">${SCOPE_HEADERS[col] || col}</label>
              <input class="form-input" type="text" id="scope-${col}" name="${col}">
            </div>`
          ).join('')}
          <details class="form-details">
            <summary class="form-details-summary">Additional Fields</summary>
            ${SCOPE_COLUMNS.filter((c) => !SCOPE_KEY_COLUMNS.includes(c) && c !== 'status').map(
              (col) => `
              <div class="form-group">
                <label class="form-label" for="scope-${col}">${SCOPE_HEADERS[col] || col}</label>
                <input class="form-input" type="text" id="scope-${col}" name="${col}">
              </div>`
            ).join('')}
          </details>
          <div class="form-group">
            <label class="form-label" for="scope-status">Status</label>
            <input class="form-input" type="text" id="scope-status" name="status" value="active">
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-scope-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  setupScopeListeners(projectId, scopes);
}

/**
 * Set up event listeners for the scopes view.
 * @param {string} projectId
 * @param {Record<string, any>[]} scopes
 */
function setupScopeListeners(projectId, scopes) {
  const addBtn = document.getElementById('btn-add-scope');
  const importBtn = document.getElementById('btn-import-scope-csv');
  const fileInput = /** @type {HTMLInputElement|null} */ (document.getElementById('scope-csv-file-input'));
  const toggleBtn = document.getElementById('btn-toggle-scope-columns');
  const modal = document.getElementById('scope-modal');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('scope-form'));
  const cancelBtn = document.getElementById('btn-cancel-scope-modal');
  const modalTitle = document.getElementById('scope-modal-title');
  const idField = /** @type {HTMLInputElement|null} */ (document.getElementById('scope-id'));

  if (addBtn && modal && modalTitle && idField) {
    addBtn.addEventListener('click', () => {
      modalTitle.textContent = 'Add Scope';
      idField.value = '';
      if (form) form.reset();
      const statusInput = /** @type {HTMLInputElement|null} */ (document.getElementById('scope-status'));
      if (statusInput) statusInput.value = 'active';
      modal.style.display = 'flex';
    });
  }

  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      scopesShowAll = !scopesShowAll;
      renderProjectScopes(projectId);
    });
  }

  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const text = await file.text();
      await importScopesFromCSV(projectId, text, 'user');
      renderProjectScopes(projectId);
    });
  }

  if (form && modal && idField) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(form);
      /** @type {Record<string, any>} */
      const data = {};
      for (const col of SCOPE_COLUMNS) {
        data[col] = /** @type {string} */ (formData.get(col)) || '';
      }

      if (idField.value) {
        await updateScope(projectId, idField.value, data, 'user');
      } else {
        await createScope(projectId, /** @type {any} */ (data), 'user');
      }
      modal.style.display = 'none';
      renderProjectScopes(projectId);
    });
  }

  // Edit buttons
  document.querySelectorAll('[data-action="scope-edit"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const scope = scopes.find((s) => s.id === id);
      if (!scope || !modal || !modalTitle || !idField) return;
      modalTitle.textContent = 'Edit Scope';
      idField.value = id || '';
      for (const col of SCOPE_COLUMNS) {
        const input = /** @type {HTMLInputElement|null} */ (document.getElementById(`scope-${col}`));
        if (input) input.value = /** @type {Record<string, any>} */ (scope)[col] || '';
      }
      modal.style.display = 'flex';
    });
  });

  // Delete buttons
  document.querySelectorAll('[data-action="scope-delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const scope = scopes.find((s) => s.id === id);
      if (scope && confirm(`Delete scope "${scope.scopeCode}"?`)) {
        await deleteScope(projectId, id, 'user');
        renderProjectScopes(projectId);
      }
    });
  });
}

/**
 * Render the audit log view with filters.
 * @param {string|string[]} [scopeEntityIdOrParams] - optional project ID to scope audit trail, or route params array
 */
async function renderAuditLog(scopeEntityIdOrParams) {
  // When called from the route table, scopeEntityIdOrParams is an array; from project sub-route, it's a string
  const scopeEntityId = typeof scopeEntityIdOrParams === 'string' ? scopeEntityIdOrParams : undefined;
  renderMain(`<h2 class="view-title">Loading Audit Log...</h2>`);

  const allEvents = await getAllRecords('audit_log');
  // Sort newest first
  allEvents.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

  // Collect unique values for filter dropdowns
  const users = /** @type {Set<string>} */ (new Set());
  const actions = /** @type {Set<string>} */ (new Set());
  const entityTypes = /** @type {Set<string>} */ (new Set());
  for (const ev of allEvents) {
    if (ev.userId) users.add(ev.userId);
    if (ev.action) actions.add(ev.action);
    if (ev.entityType) entityTypes.add(ev.entityType);
  }

  const scopeLabel = scopeEntityId ? ` (Project)` : ' (All)';
  const backLink = scopeEntityId
    ? `<a href="#/project/${escapeHtml(scopeEntityId)}" class="btn btn-secondary">&larr; Back to Project</a>`
    : '';

  const userOptions = [...users].sort().map((u) => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('');
  const actionOptions = [...actions].sort().map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
  const entityTypeOptions = [...entityTypes].sort().map((e) => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join('');

  renderMain(`
    <div class="view-header">
      ${backLink}
      <h2 class="view-title">Audit Log${scopeLabel}</h2>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <div class="toolbar" style="display:flex;gap:var(--spacing-sm);flex-wrap:wrap;align-items:flex-end">
        <label style="display:flex;flex-direction:column;font-size:0.85rem">
          Date From
          <input type="date" id="audit-date-from" class="form-control" style="width:160px">
        </label>
        <label style="display:flex;flex-direction:column;font-size:0.85rem">
          Date To
          <input type="date" id="audit-date-to" class="form-control" style="width:160px">
        </label>
        <label style="display:flex;flex-direction:column;font-size:0.85rem">
          User
          <select id="audit-filter-user" class="form-control" style="width:150px">
            <option value="">All Users</option>
            ${userOptions}
          </select>
        </label>
        <label style="display:flex;flex-direction:column;font-size:0.85rem">
          Action
          <select id="audit-filter-action" class="form-control" style="width:180px">
            <option value="">All Actions</option>
            ${actionOptions}
          </select>
        </label>
        <label style="display:flex;flex-direction:column;font-size:0.85rem">
          Entity Type
          <select id="audit-filter-entity" class="form-control" style="width:180px">
            <option value="">All Entities</option>
            ${entityTypeOptions}
          </select>
        </label>
        <button class="btn btn-primary" id="audit-apply-filters">Apply Filters</button>
        <button class="btn btn-secondary" id="audit-clear-filters">Clear</button>
      </div>
    </div>
    <div class="card">
      <div id="audit-result-count" style="margin-bottom:var(--spacing-sm);font-size:0.85rem;color:var(--color-text-muted)"></div>
      <div id="audit-table-container"></div>
    </div>
  `);

  /**
   * @param {Record<string, any>[]} events
   */
  function renderAuditTable(events) {
    const countEl = document.getElementById('audit-result-count');
    const container = document.getElementById('audit-table-container');
    if (!container || !countEl) return;

    countEl.textContent = `${events.length} event${events.length !== 1 ? 's' : ''} found`;

    if (events.length === 0) {
      container.innerHTML = '<div class="empty-state">No audit events match the current filters.</div>';
      return;
    }

    const rows = events.map((ev) => {
      const diffStr = ev.diff ? JSON.stringify(ev.diff) : '';
      const truncDiff = diffStr.length > 120 ? diffStr.slice(0, 120) + '...' : diffStr;
      return `<tr>
        <td style="white-space:nowrap">${escapeHtml(formatDate(ev.timestamp || ''))}</td>
        <td>${escapeHtml(ev.userId || '-')}</td>
        <td><span class="action-badge action-${escapeHtml(ev.action || '')}">${escapeHtml(ev.action || '-')}</span></td>
        <td>${escapeHtml(ev.entityType || '-')}</td>
        <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(ev.entityId || '')}">${escapeHtml(ev.entityId ? ev.entityId.slice(0, 12) + (ev.entityId.length > 12 ? '...' : '') : '-')}</td>
        <td style="max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(ev.versionId || '')}">${escapeHtml(ev.versionId ? ev.versionId.slice(0, 10) + (ev.versionId.length > 10 ? '...' : '') : '-')}</td>
        <td style="max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.8rem;color:var(--color-text-muted)" title="${escapeHtml(diffStr)}">${escapeHtml(truncDiff || '-')}</td>
      </tr>`;
    });

    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Timestamp</th>
            <th>User</th>
            <th>Action</th>
            <th>Entity Type</th>
            <th>Entity ID</th>
            <th>Version</th>
            <th>Changes</th>
          </tr>
        </thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    `;
  }

  function getFilteredEvents() {
    const dateFrom = /** @type {HTMLInputElement|null} */ (document.getElementById('audit-date-from'));
    const dateTo = /** @type {HTMLInputElement|null} */ (document.getElementById('audit-date-to'));
    const filterUser = /** @type {HTMLSelectElement|null} */ (document.getElementById('audit-filter-user'));
    const filterAction = /** @type {HTMLSelectElement|null} */ (document.getElementById('audit-filter-action'));
    const filterEntity = /** @type {HTMLSelectElement|null} */ (document.getElementById('audit-filter-entity'));

    const fromVal = dateFrom ? dateFrom.value : '';
    const toVal = dateTo ? dateTo.value : '';
    const userVal = filterUser ? filterUser.value : '';
    const actionVal = filterAction ? filterAction.value : '';
    const entityVal = filterEntity ? filterEntity.value : '';

    return allEvents.filter((ev) => {
      // Scope filter: if viewing project-scoped, only show events for this entity
      if (scopeEntityId && ev.entityId !== scopeEntityId) return false;

      if (fromVal) {
        const evDate = (ev.timestamp || '').slice(0, 10);
        if (evDate < fromVal) return false;
      }
      if (toVal) {
        const evDate = (ev.timestamp || '').slice(0, 10);
        if (evDate > toVal) return false;
      }
      if (userVal && ev.userId !== userVal) return false;
      if (actionVal && ev.action !== actionVal) return false;
      if (entityVal && ev.entityType !== entityVal) return false;
      return true;
    });
  }

  // Initial render with scope filter applied
  renderAuditTable(getFilteredEvents());

  // Wire up filter buttons
  const applyBtn = document.getElementById('audit-apply-filters');
  if (applyBtn) {
    applyBtn.addEventListener('click', () => {
      renderAuditTable(getFilteredEvents());
    });
  }

  const clearBtn = document.getElementById('audit-clear-filters');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      const dateFrom = /** @type {HTMLInputElement|null} */ (document.getElementById('audit-date-from'));
      const dateTo = /** @type {HTMLInputElement|null} */ (document.getElementById('audit-date-to'));
      const filterUser = /** @type {HTMLSelectElement|null} */ (document.getElementById('audit-filter-user'));
      const filterAction = /** @type {HTMLSelectElement|null} */ (document.getElementById('audit-filter-action'));
      const filterEntity = /** @type {HTMLSelectElement|null} */ (document.getElementById('audit-filter-entity'));
      if (dateFrom) dateFrom.value = '';
      if (dateTo) dateTo.value = '';
      if (filterUser) filterUser.value = '';
      if (filterAction) filterAction.value = '';
      if (filterEntity) filterEntity.value = '';
      renderAuditTable(getFilteredEvents());
    });
  }
}

// ─── Proposal ─────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 */
async function renderProjectProposal(projectId) {
  renderMain(`<h2 class="view-title">Loading Proposal...</h2>`);

  const [project, fpRows, costBudgetData, revenueBudgetData, scopeRows] = await Promise.all([
    getProject(projectId),
    getFPEstimateData(projectId),
    getCostBudgetData(projectId),
    getRevenueBudgetData(projectId),
    getScopes(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  if (!fpRows || fpRows.length === 0) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">Proposal &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No FP Estimate data available</h3>
        <p>Complete the FP Estimate first, then return here to generate the Proposal.</p>
        <a href="#/project/${escapeHtml(projectId)}/fp-estimate" class="btn btn-primary">Go to FP Estimate</a>
      </div>
    `);
    return;
  }

  // Compute proposal
  const costBudgetRows = costBudgetData.accumRows || [];
  const revenueBudgetRows = revenueBudgetData.rbRows || [];
  const proposalRows = await computeProposal(projectId, fpRows, costBudgetRows, revenueBudgetRows, scopeRows, {}, 'user');
  const summary = getProposalSummary(proposalRows);
  const sectionSummary = getProposalSectionSummary(proposalRows);
  const divSummary = getProposalDivisionSummary(proposalRows);
  const meta = await getProposalMeta(projectId);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${proposalRows.length} items | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Section summary table
  let secBodyHtml = '';
  for (const ss of sectionSummary) {
    secBodyHtml += `<tr>
      <td>${escapeHtml(ss.section)}</td>
      <td style="text-align:right">${ss.itemCount}</td>
      <td style="text-align:right">$${ss.subtotal.toFixed(2)}</td>
      <td style="text-align:right">$${ss.markup.toFixed(2)}</td>
      <td style="text-align:right">$${ss.contingency.toFixed(2)}</td>
      <td style="text-align:right">$${ss.overhead.toFixed(2)}</td>
      <td style="text-align:right">$${ss.total.toFixed(2)}</td>
    </tr>`;
  }
  secBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
    <td>TOTAL</td>
    <td style="text-align:right">${summary.rowCount}</td>
    <td style="text-align:right">$${summary.totalSubtotal.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalMarkup.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalContingency.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalOverhead.toFixed(2)}</td>
    <td style="text-align:right">$${summary.totalProposalPrice.toFixed(2)}</td>
  </tr>`;

  // Division summary table
  let divBodyHtml = '';
  for (const ds of divSummary) {
    divBodyHtml += `<tr>
      <td>${escapeHtml(ds.division)}</td>
      <td style="text-align:right">$${ds.laborCost.toFixed(2)}</td>
      <td style="text-align:right">$${ds.materialCost.toFixed(2)}</td>
      <td style="text-align:right">$${ds.subtotal.toFixed(2)}</td>
      <td style="text-align:right">$${ds.proposalPrice.toFixed(2)}</td>
      <td style="text-align:right">${ds.marginPct.toFixed(1)}%</td>
    </tr>`;
  }

  // Detail table
  const cols = proposalShowAll ? PROPOSAL_COLUMNS : PROPOSAL_KEY_COLUMNS;
  const headerCells = cols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (PROPOSAL_HEADERS)[col] || col}</th>`)
    .join('');

  let bodyHtml = '';
  for (const row of proposalRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = cols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isProposalNumeric(col) && typeof val === 'number'
        ? (isProposalPctColumn(col)
          ? val.toFixed(1) + '%'
          : val.toFixed(2))
        : String(val);
      const cls = isProposalNumeric(col) ? ' style="text-align:right"' : '';
      return `<td${cls}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    bodyHtml += `<tr>${cells}</tr>`;
  }

  // Printable proposal section
  let printableSections = '';
  for (const ss of sectionSummary) {
    const sectionRows = proposalRows.filter((r) => r.section === ss.section);
    let sectionLinesHtml = '';
    for (const row of sectionRows) {
      sectionLinesHtml += `<tr>
        <td>${escapeHtml(row.description)}</td>
        <td style="text-align:right">${row.quantity.toFixed(2)}</td>
        <td>${escapeHtml(row.unit)}</td>
        <td style="text-align:right">$${row.unitPrice.toFixed(2)}</td>
        <td style="text-align:right">$${row.proposalPrice.toFixed(2)}</td>
      </tr>`;
    }
    printableSections += `
      <div class="proposal-section">
        <h3 class="proposal-section-title">${escapeHtml(ss.section)}</h3>
        <table class="proposal-table">
          <thead>
            <tr><th>Description</th><th>Qty</th><th>Unit</th><th>Unit Price</th><th>Total</th></tr>
          </thead>
          <tbody>
            ${sectionLinesHtml}
            <tr class="proposal-section-total">
              <td colspan="4"><strong>${escapeHtml(ss.section)} Total</strong></td>
              <td style="text-align:right"><strong>$${ss.total.toFixed(2)}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  renderMain(`
    <div class="view-header no-print">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Proposal &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar no-print" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="prop-recalc-btn">Recalculate</button>
      <button class="btn btn-secondary" id="prop-toggle-cols">${proposalShowAll ? 'Key Columns' : 'All Columns'}</button>
      <button class="btn btn-primary" id="prop-print-btn">Print Proposal</button>
    </div>
    <div class="card no-print" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Proposal Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Subtotal (Base Costs)</td><td style="text-align:right">$${summary.totalSubtotal.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Markup</td><td style="text-align:right">$${summary.totalMarkup.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Contingency</td><td style="text-align:right">$${summary.totalContingency.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Overhead</td><td style="text-align:right">$${summary.totalOverhead.toFixed(2)}</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Proposal Price</td><td style="text-align:right">$${summary.totalProposalPrice.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Tax</td><td style="text-align:right">$${summary.totalTax.toFixed(2)}</td></tr>
        <tr style="font-weight:bold"><td class="detail-label">Grand Total</td><td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td></tr>
        <tr><td class="detail-label">Items</td><td style="text-align:right">${summary.rowCount}</td></tr>
        <tr><td class="detail-label">Sections</td><td style="text-align:right">${summary.sectionCount}</td></tr>
        <tr><td class="detail-label">Divisions</td><td style="text-align:right">${summary.divisionCount}</td></tr>
      </table>
    </div>
    <div class="card no-print" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">By Section (${sectionSummary.length} sections)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Section</th><th>Items</th><th>Subtotal</th><th>Markup</th><th>Contingency</th><th>Overhead</th><th>Total</th></tr></thead>
          <tbody>${secBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card no-print" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">By Division (${divSummary.length} divisions)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Division</th><th>Labor $</th><th>Material $</th><th>Subtotal</th><th>Proposal Price</th><th>Margin %</th></tr></thead>
          <tbody>${divBodyHtml}</tbody>
        </table>
      </div>
    </div>
    <div class="card no-print" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Proposal Detail (${proposalRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>
    </div>

    <div id="proposal-printable" class="proposal-printable">
      <div class="proposal-header">
        <h1>Proposal</h1>
        <div class="proposal-meta">
          <table class="proposal-meta-table">
            <tr><td><strong>Project:</strong></td><td>${escapeHtml(project.name)}</td></tr>
            <tr><td><strong>Company:</strong></td><td>${escapeHtml(project.company || '-')}</td></tr>
            <tr><td><strong>Bid Date:</strong></td><td>${escapeHtml(project.bidDate || '-')}</td></tr>
            <tr><td><strong>Estimator:</strong></td><td>${escapeHtml(project.estimator || '-')}</td></tr>
            <tr><td><strong>Date:</strong></td><td>${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</td></tr>
          </table>
        </div>
      </div>

      ${printableSections}

      <div class="proposal-totals">
        <table class="proposal-totals-table">
          <tr><td>Subtotal</td><td style="text-align:right">$${summary.totalSubtotal.toFixed(2)}</td></tr>
          <tr><td>Markup &amp; Contingency</td><td style="text-align:right">$${(summary.totalMarkup + summary.totalContingency).toFixed(2)}</td></tr>
          <tr><td>Overhead</td><td style="text-align:right">$${summary.totalOverhead.toFixed(2)}</td></tr>
          ${summary.totalTax > 0 ? `<tr><td>Tax</td><td style="text-align:right">$${summary.totalTax.toFixed(2)}</td></tr>` : ''}
          <tr class="proposal-grand-total"><td><strong>Total Proposal Price</strong></td><td style="text-align:right"><strong>$${summary.grandTotal.toFixed(2)}</strong></td></tr>
        </table>
      </div>

      <div class="proposal-footer">
        <p>This proposal is valid for 30 days from the date above.</p>
        <div class="proposal-signature">
          <div class="proposal-sig-line">
            <div class="sig-line"></div>
            <p>Authorized Signature</p>
          </div>
          <div class="proposal-sig-line">
            <div class="sig-line"></div>
            <p>Date</p>
          </div>
        </div>
      </div>
    </div>
  `);

  // Button handlers
  const recalcBtn = document.getElementById('prop-recalc-btn');
  if (recalcBtn) {
    recalcBtn.addEventListener('click', async () => {
      recalcBtn.textContent = 'Recalculating...';
      recalcBtn.setAttribute('disabled', 'true');
      renderProjectProposal(projectId);
    });
  }

  const toggleBtn = document.getElementById('prop-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      proposalShowAll = !proposalShowAll;
      renderProjectProposal(projectId);
    });
  }

  const printBtn = document.getElementById('prop-print-btn');
  if (printBtn) {
    printBtn.addEventListener('click', () => {
      window.print();
    });
  }
}

// --- Change Orders ---

/** Whether to show all columns or just key columns in change order detail view. */
let coShowAll = false;
/** Whether to show the CO Cost Budget section. */
let cocbShow = false;

/**
 * Render the Change Orders view for a project.
 * @param {string} projectId
 */
async function renderProjectChangeOrders(projectId) {
  renderMain(`<h2 class="view-title">Loading Change Orders...</h2>`);

  const [project, coRows, budgetRows, meta] = await Promise.all([
    getProject(projectId),
    getChangeOrderData(projectId),
    getCOCostBudgetData(projectId),
    getChangeOrderMeta(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const summary = getCOSummary(coRows);
  const budgetSummary = getCOBudgetSummary(budgetRows);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${coRows.length} rows | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // CO Cost Budget table (by division)
  const cocbHeaderCells = COCB_COLUMNS
    .map((col) => `<th>${/** @type {Record<string, any>} */ (COCB_HEADERS)[col] || col}</th>`)
    .join('');

  let cocbBodyHtml = '';
  for (const row of budgetRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = COCB_COLUMNS.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isCoNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isCoNumeric(col) ? ' style="text-align:right"' : '';
      return `<td${cls}>${escapeHtml(displayVal)}</td>`;
    }).join('');
    cocbBodyHtml += `<tr>${cells}</tr>`;
  }

  // Budget totals row
  if (budgetRows.length > 0) {
    cocbBodyHtml += `<tr style="font-weight:bold;border-top:2px solid var(--color-border)">
      <td></td><td>TOTAL</td><td></td>
      <td style="text-align:right">$${budgetSummary.totalLaborCost.toFixed(2)}</td>
      <td style="text-align:right">$${budgetSummary.totalMaterialCost.toFixed(2)}</td>
      <td style="text-align:right">$${budgetSummary.totalEquipmentCost.toFixed(2)}</td>
      <td style="text-align:right">$${budgetSummary.totalOtherCost.toFixed(2)}</td>
      <td style="text-align:right">$${budgetSummary.grandTotal.toFixed(2)}</td>
    </tr>`;
  }

  // Change Order detail table
  const coCols = coShowAll ? CO_COLUMNS : CO_KEY_COLUMNS;
  const coHeaderCells = coCols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (CO_HEADERS)[col] || col}</th>`)
    .join('');

  let coBodyHtml = '';
  for (const row of coRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const cells = coCols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isCoNumeric(col) && typeof val === 'number' ? val.toFixed(2) : String(val);
      const cls = isCoNumeric(col) ? ' style="text-align:right"' : '';
      const editable = isCoEditable(col) ? ' class="cell-editable"' : '';
      return `<td${cls}${editable} data-action="co-edit-cell" data-row="${r.rowIndex}" data-col="${col}">${escapeHtml(displayVal)}</td>`;
    }).join('');
    coBodyHtml += `<tr>${cells}<td><button class="btn btn-danger btn-sm" data-action="co-delete" data-row="${r.rowIndex}">Delete</button></td></tr>`;
  }

  // Summary percentages
  const laborPct = summary.grandTotal !== 0 ? round2((summary.totalLaborCost / summary.grandTotal) * 100) : 0;
  const materialPct = summary.grandTotal !== 0 ? round2((summary.totalMaterialCost / summary.grandTotal) * 100) : 0;
  const equipPct = summary.grandTotal !== 0 ? round2((summary.totalEquipmentCost / summary.grandTotal) * 100) : 0;
  const otherPct = summary.grandTotal !== 0 ? round2((summary.totalOtherCost / summary.grandTotal) * 100) : 0;

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Change Orders &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="co-add-btn">Add Change Order</button>
      <button class="btn btn-secondary" id="co-toggle-cols">${coShowAll ? 'Key Columns' : 'All Columns'}</button>
      <button class="btn btn-secondary" id="co-toggle-budget">${cocbShow ? 'Hide CO Budget' : 'Show CO Budget'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Change Order Summary</h3>
      <table class="detail-table">
        <tr><td class="detail-label">Total Change Orders</td><td style="text-align:right">${summary.rowCount}</td><td></td></tr>
        <tr><td class="detail-label">Draft</td><td style="text-align:right">${summary.draftCount}</td><td></td></tr>
        <tr><td class="detail-label">Pending</td><td style="text-align:right">${summary.pendingCount}</td><td></td></tr>
        <tr><td class="detail-label">Approved</td><td style="text-align:right">${summary.approvedCount}</td><td></td></tr>
        <tr style="border-top:1px solid var(--color-border)"><td class="detail-label">Labor</td><td style="text-align:right">$${summary.totalLaborCost.toFixed(2)}</td><td style="text-align:right">${laborPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Material</td><td style="text-align:right">$${summary.totalMaterialCost.toFixed(2)}</td><td style="text-align:right">${materialPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Equipment</td><td style="text-align:right">$${summary.totalEquipmentCost.toFixed(2)}</td><td style="text-align:right">${equipPct.toFixed(1)}%</td></tr>
        <tr><td class="detail-label">Other</td><td style="text-align:right">$${summary.totalOtherCost.toFixed(2)}</td><td style="text-align:right">${otherPct.toFixed(1)}%</td></tr>
        <tr style="font-weight:bold;border-top:2px solid var(--color-border)"><td class="detail-label">Grand Total</td><td style="text-align:right">$${summary.grandTotal.toFixed(2)}</td><td style="text-align:right">100%</td></tr>
        <tr><td class="detail-label">Total Delta Cost</td><td style="text-align:right">$${summary.totalDeltaCost.toFixed(2)}</td><td></td></tr>
      </table>
    </div>
    ${cocbShow ? `
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">CO Cost Budget by Division (${budgetRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${cocbHeaderCells}</tr></thead>
          <tbody>${cocbBodyHtml}</tbody>
        </table>
      </div>
    </div>` : ''}
    <div class="card">
      <h3 class="card-title">Change Orders (${coRows.length} rows)</h3>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr>${coHeaderCells}<th>Actions</th></tr></thead>
          <tbody>${coBodyHtml}</tbody>
        </table>
      </div>
    </div>
  `);

  // Event handlers
  const addBtn = document.getElementById('co-add-btn');
  if (addBtn) {
    addBtn.addEventListener('click', async () => {
      await addCORow(projectId);
      renderProjectChangeOrders(projectId);
    });
  }

  const toggleBtn = document.getElementById('co-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      coShowAll = !coShowAll;
      renderProjectChangeOrders(projectId);
    });
  }

  const budgetBtn = document.getElementById('co-toggle-budget');
  if (budgetBtn) {
    budgetBtn.addEventListener('click', () => {
      cocbShow = !cocbShow;
      renderProjectChangeOrders(projectId);
    });
  }

  // Inline cell editing and delete via event delegation
  document.addEventListener('click', /** @param {Event} e */ async function coHandler(e) {
    const target = /** @type {HTMLElement} */ (e.target);

    // Delete row
    if (target.getAttribute('data-action') === 'co-delete') {
      const rowIndex = parseInt(target.getAttribute('data-row') || '0', 10);
      if (rowIndex > 0) {
        document.removeEventListener('click', coHandler);
        await deleteCORow(projectId, rowIndex);
        renderProjectChangeOrders(projectId);
      }
      return;
    }

    // Inline cell edit
    if (target.getAttribute('data-action') === 'co-edit-cell') {
      const col = target.getAttribute('data-col') || '';
      if (!isCoEditable(col)) return;

      const rowIndex = parseInt(target.getAttribute('data-row') || '0', 10);
      const currentVal = target.textContent || '';

      // Replace cell content with input
      let inputEl;
      if (col === 'status') {
        inputEl = document.createElement('select');
        for (const s of CO_STATUSES) {
          const opt = document.createElement('option');
          opt.value = s;
          opt.textContent = s;
          if (s === currentVal) opt.selected = true;
          inputEl.appendChild(opt);
        }
      } else {
        inputEl = document.createElement('input');
        inputEl.type = isCoNumeric(col) ? 'number' : 'text';
        inputEl.value = currentVal;
        inputEl.step = 'any';
      }
      inputEl.style.width = '100%';
      inputEl.style.boxSizing = 'border-box';

      target.textContent = '';
      target.removeAttribute('data-action');
      target.appendChild(inputEl);
      inputEl.focus();

      const save = async () => {
        const newVal = inputEl.value;
        document.removeEventListener('click', coHandler);
        await updateCOCell(projectId, rowIndex, col, isCoNumeric(col) ? parseFloat(newVal) || 0 : newVal);
        renderProjectChangeOrders(projectId);
      };

      const cancel = () => {
        target.textContent = currentVal;
        target.setAttribute('data-action', 'co-edit-cell');
      };

      inputEl.addEventListener('blur', save);
      inputEl.addEventListener('keydown', (ke) => {
        const kev = /** @type {KeyboardEvent} */ (ke);
        if (kev.key === 'Enter') { kev.preventDefault(); inputEl.blur(); }
        if (kev.key === 'Escape') { kev.preventDefault(); inputEl.removeEventListener('blur', save); cancel(); }
      });
    }
  });
}

// --- Tasks ---

/** Whether to show all columns or just key columns in task view. */
let taskShowAll = false;

/**
 * Render the Tasks view for a project.
 * @param {string} projectId
 */
async function renderProjectTasks(projectId) {
  renderMain(`<h2 class="view-title">Loading Tasks...</h2>`);

  const [project, taskRows, meta] = await Promise.all([
    getProject(projectId),
    getTaskData(projectId),
    getTaskMeta(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const summary = getTaskSummary(taskRows);

  const metaInfo = meta
    ? `<span class="text-muted" style="font-size:var(--font-size-sm)">${taskRows.length} tasks | ${formatDate(meta.timestamp || '')}</span>`
    : '';

  // Build task table
  const cols = taskShowAll ? TASK_COLUMNS : TASK_KEY_COLUMNS;
  const headerCells = cols
    .map((col) => `<th>${/** @type {Record<string, any>} */ (TASK_HEADERS)[col] || col}</th>`)
    .join('');

  let bodyHtml = '';
  for (const row of taskRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const statusClass = String(row.status || '').toLowerCase().replace(/\s+/g, '-');
    const cells = cols.map((col) => {
      const val = r[col] != null ? r[col] : '';
      const displayVal = isTaskNumeric(col) && typeof val === 'number'
        ? (col === 'percentComplete' ? `${val.toFixed(1)}%` : val.toFixed(1))
        : String(val);
      const cls = isTaskNumeric(col) ? ' style="text-align:right"' : '';
      const editable = isTaskEditable(col) ? ' class="cell-editable"' : '';
      return `<td${cls}${editable} data-action="task-edit-cell" data-row="${r.rowIndex}" data-col="${col}">${escapeHtml(displayVal)}</td>`;
    }).join('');
    bodyHtml += `<tr class="task-status-${statusClass}">${cells}<td><button class="btn btn-danger btn-sm" data-action="task-delete" data-row="${r.rowIndex}">Delete</button></td></tr>`;
  }

  // Category breakdown
  const categoryHtml = Object.entries(summary.categoryCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, count]) => `<tr><td class="detail-label">${escapeHtml(cat)}</td><td style="text-align:right">${count}</td></tr>`)
    .join('');

  // Progress bar width
  const progressPct = Math.min(100, Math.max(0, summary.overallPercentComplete));

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Tasks &mdash; ${escapeHtml(project.name)}</h2>
      ${metaInfo}
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="task-add-btn">Add Task</button>
      <button class="btn btn-secondary" id="task-generate-btn">Generate from Project</button>
      <button class="btn btn-secondary" id="task-toggle-cols">${taskShowAll ? 'Key Columns' : 'All Columns'}</button>
    </div>
    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Task Summary</h3>
      <div style="margin-bottom:var(--spacing-sm)">
        <div style="background:var(--color-border);border-radius:4px;height:20px;overflow:hidden">
          <div style="background:var(--color-success);height:100%;width:${progressPct}%;transition:width 0.3s"></div>
        </div>
        <span class="text-muted" style="font-size:var(--font-size-sm)">${progressPct.toFixed(1)}% overall complete</span>
      </div>
      <table class="detail-table">
        <tr><td class="detail-label">Total Tasks</td><td style="text-align:right">${summary.totalTasks}</td></tr>
        <tr><td class="detail-label">Not Started</td><td style="text-align:right">${summary.notStarted}</td></tr>
        <tr><td class="detail-label">In Progress</td><td style="text-align:right">${summary.inProgress}</td></tr>
        <tr><td class="detail-label">On Hold</td><td style="text-align:right">${summary.onHold}</td></tr>
        <tr><td class="detail-label">Complete</td><td style="text-align:right">${summary.complete}</td></tr>
        <tr><td class="detail-label">Cancelled</td><td style="text-align:right">${summary.cancelled}</td></tr>
        ${summary.overdueCount > 0 ? `<tr style="color:var(--color-danger)"><td class="detail-label">Overdue</td><td style="text-align:right">${summary.overdueCount}</td></tr>` : ''}
        <tr style="border-top:1px solid var(--color-border)"><td class="detail-label">Estimated Hours</td><td style="text-align:right">${summary.totalEstimatedHours.toFixed(1)}</td></tr>
        <tr><td class="detail-label">Actual Hours</td><td style="text-align:right">${summary.totalActualHours.toFixed(1)}</td></tr>
        <tr><td class="detail-label">Remaining Hours</td><td style="text-align:right">${summary.totalRemainingHours.toFixed(1)}</td></tr>
        <tr style="border-top:1px solid var(--color-border)"><td class="detail-label">Critical</td><td style="text-align:right">${summary.criticalCount}</td></tr>
        <tr><td class="detail-label">High Priority</td><td style="text-align:right">${summary.highCount}</td></tr>
      </table>
      ${categoryHtml ? `
      <h4 style="margin-top:var(--spacing-sm);font-size:var(--font-size-sm)">By Category</h4>
      <table class="detail-table">${categoryHtml}</table>` : ''}
    </div>
    <div class="card">
      <h3 class="card-title">Tasks (${taskRows.length} rows)</h3>
      ${taskRows.length === 0
        ? '<div class="empty-state">No tasks yet. Click "Add Task" or "Generate from Project" to get started.</div>'
        : `<div class="table-scroll">
        <table class="data-table">
          <thead><tr>${headerCells}<th>Actions</th></tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>`}
    </div>
  `);

  // Event handlers
  const addBtn = document.getElementById('task-add-btn');
  if (addBtn) {
    addBtn.addEventListener('click', async () => {
      await addTaskRow(projectId);
      renderProjectTasks(projectId);
    });
  }

  const generateBtn = document.getElementById('task-generate-btn');
  if (generateBtn) {
    generateBtn.addEventListener('click', async () => {
      // Load cross-reference data from project
      const [scopeRows, costBudgetData, estimateData] = await Promise.all([
        (async () => {
          const rec = await getRecord(ESTIMATES_STORE, `scopes_${projectId}`);
          return rec ? /** @type {Record<string, any>[]} */ (rec.data || []) : [];
        })(),
        (async () => {
          const rec = await getRecord(ESTIMATES_STORE, `costbudget_${projectId}`);
          return rec ? /** @type {Record<string, any>[]} */ (rec.budgetData || []) : [];
        })(),
        (async () => {
          const rec = await getRecord(ESTIMATES_STORE, `drestimate_${projectId}`);
          return rec ? /** @type {Record<string, any>[]} */ (rec.data || []) : [];
        })(),
      ]);
      await computeTasks(projectId, [], scopeRows, costBudgetData, estimateData, 'user');
      renderProjectTasks(projectId);
    });
  }

  const toggleBtn = document.getElementById('task-toggle-cols');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      taskShowAll = !taskShowAll;
      renderProjectTasks(projectId);
    });
  }

  // Inline cell editing and delete via event delegation
  document.addEventListener('click', /** @param {Event} e */ async function taskHandler(e) {
    const target = /** @type {HTMLElement} */ (e.target);

    // Delete row
    if (target.getAttribute('data-action') === 'task-delete') {
      const rowIndex = parseInt(target.getAttribute('data-row') || '0', 10);
      if (rowIndex > 0) {
        document.removeEventListener('click', taskHandler);
        await deleteTaskRow(projectId, rowIndex);
        renderProjectTasks(projectId);
      }
      return;
    }

    // Inline cell edit
    if (target.getAttribute('data-action') === 'task-edit-cell') {
      const col = target.getAttribute('data-col') || '';
      if (!isTaskEditable(col)) return;

      const rowIndex = parseInt(target.getAttribute('data-row') || '0', 10);
      const currentVal = target.textContent || '';

      // Replace cell content with appropriate input
      let inputEl;
      if (col === 'status') {
        inputEl = document.createElement('select');
        for (const s of TASK_STATUSES) {
          const opt = document.createElement('option');
          opt.value = s;
          opt.textContent = s;
          if (s === currentVal) opt.selected = true;
          inputEl.appendChild(opt);
        }
      } else if (col === 'priority') {
        inputEl = document.createElement('select');
        for (const p of TASK_PRIORITIES) {
          const opt = document.createElement('option');
          opt.value = p;
          opt.textContent = p;
          if (p === currentVal) opt.selected = true;
          inputEl.appendChild(opt);
        }
      } else if (col === 'category') {
        inputEl = document.createElement('select');
        for (const c of TASK_CATEGORIES) {
          const opt = document.createElement('option');
          opt.value = c;
          opt.textContent = c;
          if (c === currentVal) opt.selected = true;
          inputEl.appendChild(opt);
        }
      } else if (col === 'dueDate') {
        inputEl = document.createElement('input');
        inputEl.type = 'date';
        inputEl.value = currentVal;
      } else {
        inputEl = document.createElement('input');
        inputEl.type = isTaskNumeric(col) ? 'number' : 'text';
        inputEl.value = currentVal.replace(/%$/, '');
        inputEl.step = 'any';
      }
      inputEl.style.width = '100%';
      inputEl.style.boxSizing = 'border-box';

      target.textContent = '';
      target.removeAttribute('data-action');
      target.appendChild(inputEl);
      inputEl.focus();

      const save = async () => {
        const newVal = inputEl.value;
        document.removeEventListener('click', taskHandler);
        await updateTaskCell(projectId, rowIndex, col, isTaskNumeric(col) ? parseFloat(newVal) || 0 : newVal);
        renderProjectTasks(projectId);
      };

      const cancel = () => {
        target.textContent = currentVal;
        target.setAttribute('data-action', 'task-edit-cell');
      };

      inputEl.addEventListener('blur', save);
      inputEl.addEventListener('keydown', (ke) => {
        const kev = /** @type {KeyboardEvent} */ (ke);
        if (kev.key === 'Enter') { kev.preventDefault(); inputEl.blur(); }
        if (kev.key === 'Escape') { kev.preventDefault(); inputEl.removeEventListener('blur', save); cancel(); }
      });
    }
  });
}

// --- Dashboard ---

/**
 * Format a number as USD currency string.
 * @param {number} value
 * @returns {string}
 */
function formatCurrency(value) {
  return '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Render the project dashboard view.
 * @param {string} projectId
 */
async function renderProjectDashboard(projectId) {
  renderMain(`<h2 class="view-title">Loading Dashboard...</h2>`);

  const startTime = performance.now();

  const [project, costBudgetResult, revBudgetResult] = await Promise.all([
    getProject(projectId),
    getCostBudgetData(projectId),
    getRevenueBudgetData(projectId),
  ]);

  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const costSummary = getCostBudgetSummary(costBudgetResult.budgetRows);
  const revSummary = getRevenueBudgetSummary(revBudgetResult.rbRows);

  const hasCostData = costBudgetResult.budgetRows.length > 0;
  const hasRevData = revBudgetResult.rbRows.length > 0;

  const loadTime = Math.round(performance.now() - startTime);

  if (!hasCostData && !hasRevData) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
        <h2 class="view-title">Dashboard &mdash; ${escapeHtml(project.name)}</h2>
      </div>
      <div class="empty-state">
        <h3>No budget data available</h3>
        <p>Generate upstream cost data first (Cost Budget and Revenue Budget), then return here.</p>
        <a href="#/project/${escapeHtml(projectId)}/cost-budget" class="btn btn-primary">Go to Cost Budget</a>
      </div>
    `);
    return;
  }

  const margin = revSummary.totalMargin;
  const marginClass = margin >= 0 ? 'positive' : 'negative';
  const marginPctDisplay = revSummary.marginPct.toFixed(1) + '%';

  // Build division-level breakdown from cost budget rows
  let breakdownHtml = '';
  for (const row of costBudgetResult.budgetRows) {
    /** @type {Record<string, any>} */
    const r = row;
    breakdownHtml += `<tr>
      <td>${escapeHtml(String(r.division || ''))}</td>
      <td>${escapeHtml(String(r.description || ''))}</td>
      <td class="numeric" data-dd-row="${costBudgetResult.budgetRows.indexOf(row)}" data-dd-col="laborCost" data-dd-sheet="budget">${formatCurrency(r.laborCost || 0)}</td>
      <td class="numeric" data-dd-row="${costBudgetResult.budgetRows.indexOf(row)}" data-dd-col="materialCost" data-dd-sheet="budget">${formatCurrency(r.materialCost || 0)}</td>
      <td class="numeric" data-dd-row="${costBudgetResult.budgetRows.indexOf(row)}" data-dd-col="equipmentCost" data-dd-sheet="budget">${formatCurrency(r.equipmentCost || 0)}</td>
      <td class="numeric" data-dd-row="${costBudgetResult.budgetRows.indexOf(row)}" data-dd-col="otherCost" data-dd-sheet="budget">${formatCurrency(r.otherCost || 0)}</td>
      <td class="numeric" style="font-weight:600">${formatCurrency((r.laborCost || 0) + (r.materialCost || 0) + (r.equipmentCost || 0) + (r.otherCost || 0))}</td>
    </tr>`;
  }

  // Revenue breakdown from revenue budget rows
  let revBreakdownHtml = '';
  for (const row of revBudgetResult.rbRows) {
    /** @type {Record<string, any>} */
    const r = row;
    const rowMargin = (r.totalRevenue || 0) - (r.totalCost || 0);
    const rowMarginPct = r.totalRevenue > 0 ? ((rowMargin / r.totalRevenue) * 100).toFixed(1) : '0.0';
    revBreakdownHtml += `<tr>
      <td>${escapeHtml(String(r.division || ''))}</td>
      <td>${escapeHtml(String(r.description || ''))}</td>
      <td class="numeric">${formatCurrency(r.totalCost || 0)}</td>
      <td class="numeric">${formatCurrency(r.totalRevenue || 0)}</td>
      <td class="numeric ${rowMargin >= 0 ? 'positive' : 'negative'}" style="color:${rowMargin >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}">${formatCurrency(rowMargin)}</td>
      <td class="numeric">${rowMarginPct}%</td>
    </tr>`;
  }

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Dashboard &mdash; ${escapeHtml(project.name)}</h2>
      <span class="text-muted" style="font-size:var(--font-size-sm)">Loaded in ${loadTime}ms</span>
    </div>

    <div class="dashboard-grid">
      <div class="dashboard-card" id="dash-material" data-section="cost-breakdown">
        <div class="dashboard-card-label">Total Material Cost</div>
        <div class="dashboard-card-value">${formatCurrency(costSummary.totalMaterialCost)}</div>
      </div>
      <div class="dashboard-card" id="dash-labor" data-section="cost-breakdown">
        <div class="dashboard-card-label">Total Labor Cost</div>
        <div class="dashboard-card-value">${formatCurrency(costSummary.totalLaborCost)}</div>
      </div>
      <div class="dashboard-card" id="dash-other" data-section="cost-breakdown">
        <div class="dashboard-card-label">Total Other Costs</div>
        <div class="dashboard-card-value">${formatCurrency(costSummary.totalEquipmentCost + costSummary.totalOtherCost)}</div>
      </div>
      <div class="dashboard-card" id="dash-grand" data-section="cost-breakdown">
        <div class="dashboard-card-label">Grand Total Cost</div>
        <div class="dashboard-card-value">${formatCurrency(costSummary.grandTotal)}</div>
      </div>
      <div class="dashboard-card" id="dash-revenue" data-section="revenue-breakdown">
        <div class="dashboard-card-label">Total Revenue</div>
        <div class="dashboard-card-value">${formatCurrency(revSummary.totalRevenue)}</div>
      </div>
      <div class="dashboard-card" id="dash-margin" data-section="revenue-breakdown">
        <div class="dashboard-card-label">Margin (${marginPctDisplay})</div>
        <div class="dashboard-card-value ${marginClass}">${formatCurrency(margin)}</div>
      </div>
    </div>

    <div class="dashboard-breakdown" id="cost-breakdown-section">
      <div class="card">
        <h3 class="card-title">Cost Breakdown by Division</h3>
        <table class="dashboard-breakdown-table" id="dash-cost-table">
          <thead>
            <tr>
              <th>Division</th>
              <th>Description</th>
              <th style="text-align:right">Labor</th>
              <th style="text-align:right">Material</th>
              <th style="text-align:right">Equipment</th>
              <th style="text-align:right">Other</th>
              <th style="text-align:right">Total</th>
            </tr>
          </thead>
          <tbody>
            ${breakdownHtml}
            <tr class="totals-row">
              <td></td>
              <td>TOTAL</td>
              <td class="numeric">${formatCurrency(costSummary.totalLaborCost)}</td>
              <td class="numeric">${formatCurrency(costSummary.totalMaterialCost)}</td>
              <td class="numeric">${formatCurrency(costSummary.totalEquipmentCost)}</td>
              <td class="numeric">${formatCurrency(costSummary.totalOtherCost)}</td>
              <td class="numeric">${formatCurrency(costSummary.grandTotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="dashboard-breakdown" id="revenue-breakdown-section" style="margin-top:var(--spacing-lg)">
      <div class="card">
        <h3 class="card-title">Revenue &amp; Margin by Division</h3>
        <table class="dashboard-breakdown-table" id="dash-rev-table">
          <thead>
            <tr>
              <th>Division</th>
              <th>Description</th>
              <th style="text-align:right">Cost</th>
              <th style="text-align:right">Revenue</th>
              <th style="text-align:right">Margin</th>
              <th style="text-align:right">Margin %</th>
            </tr>
          </thead>
          <tbody>
            ${revBreakdownHtml}
            <tr class="totals-row">
              <td></td>
              <td>TOTAL</td>
              <td class="numeric">${formatCurrency(revSummary.totalCost)}</td>
              <td class="numeric">${formatCurrency(revSummary.totalRevenue)}</td>
              <td class="numeric" style="color:${margin >= 0 ? 'var(--color-success)' : 'var(--color-danger)'}">${formatCurrency(margin)}</td>
              <td class="numeric">${marginPctDisplay}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `);

  // Drill-down: attach to cost breakdown table
  const costTable = document.getElementById('dash-cost-table');
  if (costTable) {
    const costProvider = buildFormulaProvider(
      'Cost Budget',
      (rowIdx, field) => getCostBudgetFormulaInfo('budget', rowIdx, field),
      (field) => 'computed',
      (rowIdx, field) => {
        const row = /** @type {Record<string, any>} */ (costBudgetResult.budgetRows[rowIdx]);
        return row ? row[field] : undefined;
      }
    );
    attachDrillDownHandler(costTable, costProvider);
  }

  // Drill-down: attach to revenue breakdown table
  const revTable = document.getElementById('dash-rev-table');
  if (revTable) {
    const revProvider = buildFormulaProvider(
      'Revenue Budget',
      (rowIdx, field) => getRevenueBudgetFormulaInfo('budget', rowIdx, field),
      (field) => 'computed',
      (rowIdx, field) => {
        const row = /** @type {Record<string, any>} */ (revBudgetResult.rbRows[rowIdx]);
        return row ? row[field] : undefined;
      }
    );
    attachDrillDownHandler(revTable, revProvider);
  }

  // Card click → scroll to breakdown section
  const cards = document.querySelectorAll('.dashboard-card[data-section]');
  cards.forEach((card) => {
    card.addEventListener('click', () => {
      const section = card.getAttribute('data-section');
      const target = document.getElementById(section + '-section');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });
}

// --- Estimate Versions ---

/**
 * Render the version management view for a project.
 * @param {string} projectId
 */
async function renderProjectVersions(projectId) {
  renderMain(`<h2 class="view-title">Loading versions...</h2>`);

  const project = await getProject(projectId);
  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const versions = await listVersions(projectId);

  const versionRows = versions.map((v) => `
    <tr>
      <td><a href="#/project/${escapeHtml(projectId)}/version/${escapeHtml(v.versionId)}" class="ev-view-link" data-vid="${escapeHtml(v.versionId)}">${escapeHtml(v.versionName)}</a></td>
      <td>${escapeHtml(v.author)}</td>
      <td>${escapeHtml(formatDate(v.timestamp))}</td>
      <td>${escapeHtml(v.changeSummary || '-')}</td>
      <td>${v.dataKeyCount} data sets</td>
      <td>${v.parentVersionId ? escapeHtml(v.parentVersionId.slice(0, 8)) + '...' : '<em>initial</em>'}</td>
    </tr>
  `).join('');

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Estimate Versions — ${escapeHtml(project.name)}</h2>
    </div>
    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="ev-create-btn">Create Version Snapshot</button>
      ${versions.length >= 2 ? `<a href="#/project/${escapeHtml(projectId)}/version-diff" class="btn btn-secondary">Compare Versions</a>` : ''}
      <span class="text-muted" style="margin-left:var(--spacing-sm)">Working version is the current live estimate data.</span>
    </div>
    ${versions.length > 0 ? `
      <table class="data-table">
        <thead>
          <tr>
            <th>Version Name</th>
            <th>Author</th>
            <th>Created</th>
            <th>Summary</th>
            <th>Data</th>
            <th>Parent</th>
          </tr>
        </thead>
        <tbody>
          ${versionRows}
        </tbody>
      </table>
    ` : `
      <div class="empty-state">
        <h3>No versions yet</h3>
        <p>Create a version snapshot to capture the current estimate state.</p>
      </div>
    `}

    <!-- Create version modal -->
    <div id="ev-modal-overlay" class="modal-overlay" style="display:none">
      <div class="modal" style="max-width:500px">
        <h3>Create Version Snapshot</h3>
        <p class="text-muted">This captures all current estimate data as an immutable snapshot.</p>
        <form id="ev-create-form">
          <div class="form-group">
            <label for="ev-version-name">Version Name *</label>
            <input type="text" id="ev-version-name" required placeholder="e.g. original bid, rebid 2-17-2025, VE option A">
          </div>
          <div class="form-group">
            <label for="ev-author">Author</label>
            <input type="text" id="ev-author" value="${escapeHtml(project.estimator || '')}" placeholder="Your name">
          </div>
          <div class="form-group">
            <label for="ev-summary">Change Summary</label>
            <textarea id="ev-summary" rows="3" placeholder="What changed since the last version?"></textarea>
          </div>
          <div class="form-group" style="margin-top:var(--spacing-sm)">
            <strong>Catalog Pins:</strong>
            <table class="detail-table" style="margin-top:var(--spacing-xs)">
              <tr><td>Cost Codes</td><td>${project.costCodeVersionId ? escapeHtml(project.costCodeVersionId.slice(0, 8)) + '...' : 'Not set'}</td></tr>
              <tr><td>Material Codes</td><td>${project.materialCodeVersionId ? escapeHtml(project.materialCodeVersionId.slice(0, 8)) + '...' : 'Not set'}</td></tr>
              <tr><td>Wage Table</td><td>${project.wageVersionId ? escapeHtml(project.wageVersionId.slice(0, 8)) + '...' : 'Not set'}</td></tr>
            </table>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">Create Snapshot</button>
            <button type="button" class="btn btn-secondary" id="ev-cancel-btn">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // Create version modal handlers
  const createBtn = document.getElementById('ev-create-btn');
  const modal = document.getElementById('ev-modal-overlay');
  const cancelBtn = document.getElementById('ev-cancel-btn');
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('ev-create-form'));

  if (createBtn && modal) {
    createBtn.addEventListener('click', () => {
      modal.style.display = 'flex';
    });
  }
  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
  }

  if (form && modal) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('ev-version-name'));
      const authorInput = /** @type {HTMLInputElement|null} */ (document.getElementById('ev-author'));
      const summaryInput = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('ev-summary'));
      if (!nameInput || !nameInput.value.trim()) return;

      const versionName = nameInput.value.trim();
      const author = authorInput ? authorInput.value.trim() || 'system' : 'system';
      const summary = summaryInput ? summaryInput.value.trim() : '';

      try {
        await createVersion(projectId, versionName, author, summary, {
          costCodeVersionId: project.costCodeVersionId || null,
          materialCodeVersionId: project.materialCodeVersionId || null,
          wageVersionId: project.wageVersionId || null,
        });
        modal.style.display = 'none';
        renderProjectVersions(projectId);
      } catch (err) {
        alert('Error creating version: ' + (err instanceof Error ? err.message : String(err)));
      }
    });
  }
}

/**
 * Render read-only detail view of a historical estimate version.
 * @param {string} projectId
 * @param {string} versionId
 */
async function renderVersionDetail(projectId, versionId) {
  renderMain(`<h2 class="view-title">Loading version...</h2>`);

  const project = await getProject(projectId);
  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2></div>`);
    return;
  }

  const version = await getVersionDetail(projectId, versionId);
  if (!version) {
    renderMain(`<div class="empty-state"><h2>Version not found</h2><p><a href="#/project/${escapeHtml(projectId)}/versions">Back to Versions</a></p></div>`);
    return;
  }

  const dataSummary = await getVersionDataSummary(projectId, versionId);
  const dataRows = dataSummary ? dataSummary.map((d) => `
    <tr>
      <td>${escapeHtml(getTypeLabel(d.type))}</td>
      <td>${d.rowCount}</td>
      <td><button class="btn btn-secondary btn-sm ev-preview-btn" data-type="${escapeHtml(d.type)}">Preview</button></td>
    </tr>
  `).join('') : '<tr><td colspan="3">No data</td></tr>';

  const pins = version.catalogPins || {};

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}/versions" class="btn btn-secondary">&larr; Versions</a>
      <h2 class="view-title">${escapeHtml(version.versionName)}</h2>
      <span class="version-badge">${escapeHtml(version.versionId.slice(0, 8))}...</span>
      <span class="status-badge status-draft">read-only</span>
    </div>

    <div class="project-summary-grid" style="margin-bottom:var(--spacing-md)">
      <div class="card">
        <h3 class="card-title">Version Info</h3>
        <table class="detail-table">
          <tr><td class="detail-label">Author</td><td>${escapeHtml(version.author || '-')}</td></tr>
          <tr><td class="detail-label">Created</td><td>${escapeHtml(formatDate(version.timestamp))}</td></tr>
          <tr><td class="detail-label">Summary</td><td>${escapeHtml(version.changeSummary || '-')}</td></tr>
          <tr><td class="detail-label">Parent Version</td><td>${version.parentVersionId ? escapeHtml(version.parentVersionId.slice(0, 8)) + '...' : '<em>initial</em>'}</td></tr>
        </table>
      </div>
      <div class="card">
        <h3 class="card-title">Catalog Pins</h3>
        <table class="detail-table">
          <tr><td class="detail-label">Cost Codes</td><td>${pins.costCodeVersionId ? escapeHtml(String(pins.costCodeVersionId).slice(0, 8)) + '...' : 'Not set'}</td></tr>
          <tr><td class="detail-label">Material Codes</td><td>${pins.materialCodeVersionId ? escapeHtml(String(pins.materialCodeVersionId).slice(0, 8)) + '...' : 'Not set'}</td></tr>
          <tr><td class="detail-label">Wage Table</td><td>${pins.wageVersionId ? escapeHtml(String(pins.wageVersionId).slice(0, 8)) + '...' : 'Not set'}</td></tr>
        </table>
      </div>
    </div>

    <div class="toolbar" style="margin-bottom:var(--spacing-md)">
      <button class="btn btn-primary" id="ev-restore-btn">Restore This Version</button>
      <button class="btn btn-secondary" id="ev-recompute-btn">Recompute</button>
      <span class="text-muted" style="margin-left:var(--spacing-sm)">Verify deterministic output by re-running the full calculation chain.</span>
    </div>

    <div id="ev-recompute-result" style="margin-bottom:var(--spacing-md)"></div>

    <h3>Snapshot Data</h3>
    <table class="data-table">
      <thead>
        <tr>
          <th>Data Type</th>
          <th>Rows</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${dataRows}
      </tbody>
    </table>

    <div id="ev-preview-container" style="margin-top:var(--spacing-md)"></div>
  `);

  // Restore button
  const restoreBtn = document.getElementById('ev-restore-btn');
  if (restoreBtn) {
    restoreBtn.addEventListener('click', async () => {
      if (!confirm(`Restore version "${version.versionName}"? This will overwrite all current working estimate data.`)) return;
      try {
        await restoreEstimateVersion(projectId, versionId);
        await logAuditEvent(
          'restore_version',
          'estimate_version',
          projectId,
          versionId,
          version.author || 'system',
          { versionName: version.versionName }
        );
        alert('Version restored successfully. Working data has been updated.');
        renderVersionDetail(projectId, versionId);
      } catch (err) {
        alert('Error restoring version: ' + (err instanceof Error ? err.message : String(err)));
      }
    });
  }

  // Recompute button
  const recomputeBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('ev-recompute-btn'));
  if (recomputeBtn) {
    recomputeBtn.addEventListener('click', async () => {
      const resultDiv = document.getElementById('ev-recompute-result');
      if (!resultDiv) return;

      recomputeBtn.disabled = true;
      recomputeBtn.textContent = 'Recomputing...';
      resultDiv.innerHTML = `<div class="card"><p>Re-running full calculation chain using pinned catalog versions...</p></div>`;

      try {
        const result = await recomputeFromVersion(version);

        if (result.identical) {
          resultDiv.innerHTML = `
            <div class="card" style="border-left:4px solid var(--color-success, #28a745)">
              <h3 class="card-title" style="color:var(--color-success, #28a745)">Recomputation: Identical</h3>
              <p>All ${result.totalCellsChecked.toLocaleString()} cells match. Output is byte-identical to the stored snapshot.</p>
              <p class="text-muted">Completed in ${result.durationMs}ms.</p>
            </div>`;
        } else {
          // Build summary table
          const summaryRows = Object.entries(result.summary)
            .filter(([, v]) => v.diffs > 0)
            .map(([type, v]) => `<tr><td>${escapeHtml(getTypeLabel(type) || type)}</td><td>${v.checked.toLocaleString()}</td><td style="color:var(--color-danger, #dc3545)">${v.diffs.toLocaleString()}</td></tr>`)
            .join('');

          // Build diff detail table (first 100 diffs)
          const diffSlice = result.diffs.slice(0, 100);
          const diffRows = diffSlice.map((d) => `
            <tr>
              <td>${escapeHtml(getTypeLabel(d.dataType) || d.dataType)}</td>
              <td>${d.rowIndex + 1}</td>
              <td>${escapeHtml(d.field)}</td>
              <td class="text-danger">${escapeHtml(d.originalValue != null ? String(d.originalValue) : '(empty)')}</td>
              <td class="text-success">${escapeHtml(d.recomputedValue != null ? String(d.recomputedValue) : '(empty)')}</td>
            </tr>`).join('');

          resultDiv.innerHTML = `
            <div class="card" style="border-left:4px solid var(--color-danger, #dc3545)">
              <h3 class="card-title" style="color:var(--color-danger, #dc3545)">Recomputation: ${result.diffCount.toLocaleString()} Differences Found</h3>
              <p>${result.totalCellsChecked.toLocaleString()} cells checked, ${result.diffCount.toLocaleString()} differ. Completed in ${result.durationMs}ms.</p>

              <h4>Summary by Data Type</h4>
              <table class="data-table">
                <thead><tr><th>Data Type</th><th>Cells Checked</th><th>Differences</th></tr></thead>
                <tbody>${summaryRows}</tbody>
              </table>

              <h4 style="margin-top:var(--spacing-md)">Differing Cells${result.diffCount > 100 ? ` (showing first 100 of ${result.diffCount.toLocaleString()})` : ''}</h4>
              <div style="overflow-x:auto;max-height:400px;overflow-y:auto">
                <table class="data-table">
                  <thead><tr><th>Data Type</th><th>Row</th><th>Field</th><th>Original</th><th>Recomputed</th></tr></thead>
                  <tbody>${diffRows}</tbody>
                </table>
              </div>
            </div>`;
        }

        // Log the recompute event
        await logAuditEvent(
          'recompute_version',
          'estimate_version',
          projectId,
          versionId,
          version.author || 'system',
          { identical: result.identical, diffCount: result.diffCount, durationMs: result.durationMs }
        );
      } catch (err) {
        resultDiv.innerHTML = `
          <div class="card" style="border-left:4px solid var(--color-danger, #dc3545)">
            <h3 class="card-title" style="color:var(--color-danger, #dc3545)">Recomputation Error</h3>
            <p>${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
          </div>`;
      } finally {
        recomputeBtn.disabled = false;
        recomputeBtn.textContent = 'Recompute';
      }
    });
  }

  // Preview buttons
  document.querySelectorAll('.ev-preview-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.getAttribute('data-type') || '';
      const container = document.getElementById('ev-preview-container');
      if (!container || !version.data[type]) return;

      const record = version.data[type];
      const data = record.data;
      if (!Array.isArray(data) || data.length === 0) {
        container.innerHTML = `<div class="card"><p>No row data for ${escapeHtml(getTypeLabel(type))}.</p></div>`;
        return;
      }

      // Show first 50 rows in a simple table
      const cols = Object.keys(data[0]);
      const previewRows = data.slice(0, 50);
      const headerCells = cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
      const bodyRows = previewRows.map((row) => {
        const cells = cols.map((c) => {
          const val = /** @type {Record<string, any>} */ (row)[c];
          return `<td>${escapeHtml(val != null ? String(val) : '')}</td>`;
        }).join('');
        return `<tr>${cells}</tr>`;
      }).join('');

      container.innerHTML = `
        <div class="card">
          <h3 class="card-title">${escapeHtml(getTypeLabel(type))} — Preview (first ${previewRows.length} of ${data.length} rows)</h3>
          <div style="overflow-x:auto;max-height:400px;overflow-y:auto">
            <table class="data-table">
              <thead><tr>${headerCells}</tr></thead>
              <tbody>${bodyRows}</tbody>
            </table>
          </div>
        </div>
      `;
    });
  });
}

// ── Version Diff ────────────────────────────────────────────────────────────

/**
 * Render version diff selection and results page.
 * @param {string} projectId
 */
async function renderVersionDiff(projectId) {
  renderMain(`<h2 class="view-title">Loading versions...</h2>`);

  const project = await getProject(projectId);
  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2></div>`);
    return;
  }

  const versions = await listVersions(projectId);
  if (versions.length < 2) {
    renderMain(`
      <div class="view-header">
        <a href="#/project/${escapeHtml(projectId)}/versions" class="btn btn-secondary">&larr; Versions</a>
        <h2 class="view-title">Compare Versions</h2>
      </div>
      <div class="empty-state"><h3>Need at least 2 versions to compare</h3></div>
    `);
    return;
  }

  const versionOptions = versions.map((v) =>
    `<option value="${escapeHtml(v.versionId)}">${escapeHtml(v.versionName)} (${escapeHtml(formatDate(v.timestamp))})</option>`
  ).join('');

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}/versions" class="btn btn-secondary">&larr; Versions</a>
      <h2 class="view-title">Compare Versions — ${escapeHtml(project.name)}</h2>
    </div>

    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Select Versions</h3>
      <div style="display:flex;gap:var(--spacing-md);align-items:flex-end;flex-wrap:wrap">
        <div class="form-group" style="margin-bottom:0">
          <label for="diff-version-a">From (older)</label>
          <select id="diff-version-a" class="form-control">${versionOptions}</select>
        </div>
        <div class="form-group" style="margin-bottom:0">
          <label for="diff-version-b">To (newer)</label>
          <select id="diff-version-b" class="form-control">${versionOptions}</select>
        </div>
        <button class="btn btn-primary" id="diff-run-btn">Compare</button>
      </div>
    </div>

    <div id="diff-result-container"></div>
  `);

  // Pre-select: oldest first, newest second
  const selectA = /** @type {HTMLSelectElement|null} */ (document.getElementById('diff-version-a'));
  const selectB = /** @type {HTMLSelectElement|null} */ (document.getElementById('diff-version-b'));
  if (selectA && selectB && versions.length >= 2) {
    selectA.value = versions[versions.length - 1].versionId; // oldest
    selectB.value = versions[0].versionId; // newest
  }

  const runBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('diff-run-btn'));
  if (runBtn && selectA && selectB) {
    runBtn.addEventListener('click', async () => {
      const versionIdA = selectA.value;
      const versionIdB = selectB.value;
      if (versionIdA === versionIdB) {
        alert('Please select two different versions.');
        return;
      }

      const container = document.getElementById('diff-result-container');
      if (!container) return;

      runBtn.disabled = true;
      runBtn.textContent = 'Comparing...';
      container.innerHTML = `<div class="card"><p>Comparing versions...</p></div>`;

      try {
        const diff = await diffVersions(projectId, versionIdA, versionIdB);
        renderDiffResults(container, diff);
      } catch (err) {
        container.innerHTML = `
          <div class="card" style="border-left:4px solid var(--color-danger, #dc3545)">
            <h3 class="card-title" style="color:var(--color-danger, #dc3545)">Comparison Error</h3>
            <p>${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
          </div>`;
      } finally {
        runBtn.disabled = false;
        runBtn.textContent = 'Compare';
      }
    });
  }
}

/**
 * Render diff results into a container element.
 * @param {HTMLElement} container
 * @param {import('./estimate-diff.js').VersionDiffResult} diff
 */
function renderDiffResults(container, diff) {
  const s = diff.summary;
  const totalChanges = s.totalInputChanges + s.totalOutputChanges + s.totalCatalogChanges;
  const impactSign = s.dollarImpact >= 0 ? '+' : '';
  const impactColor = s.dollarImpact === 0 ? 'inherit' : (s.dollarImpact > 0 ? 'var(--color-success, #28a745)' : 'var(--color-danger, #dc3545)');

  // Summary cards
  let html = `
    <div class="project-summary-grid" style="margin-bottom:var(--spacing-md)">
      <div class="card">
        <h3 class="card-title">Summary</h3>
        <table class="detail-table">
          <tr><td class="detail-label">From</td><td>${escapeHtml(diff.versionNameA)}</td></tr>
          <tr><td class="detail-label">To</td><td>${escapeHtml(diff.versionNameB)}</td></tr>
          <tr><td class="detail-label">Total Changes</td><td>${totalChanges.toLocaleString()}</td></tr>
          <tr><td class="detail-label">Completed in</td><td>${diff.durationMs}ms</td></tr>
        </table>
      </div>
      <div class="card">
        <h3 class="card-title">Changes by Level</h3>
        <table class="detail-table">
          <tr><td class="detail-label">Input Changes</td><td>${s.totalInputChanges.toLocaleString()}</td></tr>
          <tr><td class="detail-label">Catalog Changes</td><td>${s.totalCatalogChanges.toLocaleString()}</td></tr>
          <tr><td class="detail-label">Output Changes</td><td>${s.totalOutputChanges.toLocaleString()}</td></tr>
          <tr><td class="detail-label">Dollar Impact</td><td style="color:${impactColor};font-weight:bold">${impactSign}$${Math.abs(s.dollarImpact).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
        </table>
      </div>
    </div>
  `;

  // Export button
  html += `<div class="toolbar" style="margin-bottom:var(--spacing-md)"><button class="btn btn-secondary" id="diff-export-btn">Export Diff as CSV</button></div>`;

  // Catalog changes section
  const catalogsWithChanges = diff.catalogChanges.filter((c) => c.changed);
  if (catalogsWithChanges.length > 0) {
    const catRows = catalogsWithChanges.map((c) => `
      <tr>
        <td>${escapeHtml(c.catalogType)}</td>
        <td>${c.versionA ? escapeHtml(c.versionA.slice(0, 8)) + '...' : '(none)'}</td>
        <td>${c.versionB ? escapeHtml(c.versionB.slice(0, 8)) + '...' : '(none)'}</td>
        <td>${c.addedCount}</td>
        <td>${c.removedCount}</td>
        <td>${c.modifiedCount}</td>
      </tr>
    `).join('');

    html += `
      <h3>Catalog Changes</h3>
      <table class="data-table" style="margin-bottom:var(--spacing-md)">
        <thead><tr><th>Catalog</th><th>Version A</th><th>Version B</th><th>Added</th><th>Removed</th><th>Modified</th></tr></thead>
        <tbody>${catRows}</tbody>
      </table>
    `;
  }

  // Changes by category
  const categoryEntries = Object.entries(s.byCategory).filter(([, v]) => v.inputs > 0 || v.outputs > 0);
  if (categoryEntries.length > 0) {
    const catSummaryRows = categoryEntries.map(([type, v]) => `
      <tr>
        <td>${escapeHtml(getTypeLabel(type) || type)}</td>
        <td>${v.inputs.toLocaleString()}</td>
        <td>${v.outputs.toLocaleString()}</td>
      </tr>
    `).join('');

    html += `
      <h3>Changes by Category</h3>
      <table class="data-table" style="margin-bottom:var(--spacing-md)">
        <thead><tr><th>Data Type</th><th>Input Changes</th><th>Output Changes</th></tr></thead>
        <tbody>${catSummaryRows}</tbody>
      </table>
    `;
  }

  // Detail view: input changes (first 200)
  if (diff.inputChanges.length > 0) {
    const inputSlice = diff.inputChanges.slice(0, 200);
    const inputRows = inputSlice.map((c) => `
      <tr>
        <td>${escapeHtml(getTypeLabel(c.dataType) || c.dataType)}</td>
        <td>${c.rowIndex + 1}</td>
        <td>${escapeHtml(c.field)}</td>
        <td><span class="status-badge status-${c.changeType === 'added' ? 'active' : c.changeType === 'removed' ? 'closed' : 'draft'}">${c.changeType}</span></td>
        <td>${escapeHtml(c.valueA != null ? String(c.valueA) : '(empty)')}</td>
        <td>${escapeHtml(c.valueB != null ? String(c.valueB) : '(empty)')}</td>
      </tr>
    `).join('');

    html += `
      <h3>Input Changes${diff.inputChanges.length > 200 ? ` (showing 200 of ${diff.inputChanges.length.toLocaleString()})` : ''}</h3>
      <div style="overflow-x:auto;max-height:400px;overflow-y:auto">
        <table class="data-table">
          <thead><tr><th>Data Type</th><th>Row</th><th>Field</th><th>Change</th><th>Value A</th><th>Value B</th></tr></thead>
          <tbody>${inputRows}</tbody>
        </table>
      </div>
    `;
  }

  // Detail view: output changes (first 200)
  if (diff.outputChanges.length > 0) {
    const outputSlice = diff.outputChanges.slice(0, 200);
    const outputRows = outputSlice.map((c) => `
      <tr>
        <td>${escapeHtml(getTypeLabel(c.dataType) || c.dataType)}</td>
        <td>${c.rowIndex + 1}</td>
        <td>${escapeHtml(c.field)}</td>
        <td><span class="status-badge status-${c.changeType === 'added' ? 'active' : c.changeType === 'removed' ? 'closed' : 'draft'}">${c.changeType}</span></td>
        <td>${escapeHtml(c.valueA != null ? String(c.valueA) : '(empty)')}</td>
        <td>${escapeHtml(c.valueB != null ? String(c.valueB) : '(empty)')}</td>
      </tr>
    `).join('');

    html += `
      <h3>Output Changes${diff.outputChanges.length > 200 ? ` (showing 200 of ${diff.outputChanges.length.toLocaleString()})` : ''}</h3>
      <div style="overflow-x:auto;max-height:400px;overflow-y:auto">
        <table class="data-table">
          <thead><tr><th>Data Type</th><th>Row</th><th>Field</th><th>Change</th><th>Value A</th><th>Value B</th></tr></thead>
          <tbody>${outputRows}</tbody>
        </table>
      </div>
    `;
  }

  if (totalChanges === 0) {
    html += `
      <div class="card" style="border-left:4px solid var(--color-success, #28a745)">
        <h3 class="card-title" style="color:var(--color-success, #28a745)">No Differences</h3>
        <p>These two versions are identical.</p>
      </div>
    `;
  }

  container.innerHTML = html;

  // Export button handler
  const exportBtn = document.getElementById('diff-export-btn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      const csv = exportDiffAsCSV(diff);
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `diff_${diff.versionNameA}_vs_${diff.versionNameB}.csv`.replace(/[^a-zA-Z0-9_.-]/g, '_');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  }
}

// ── Catalog Pins & Upgrade ───────────────────────────────────────────────────

/**
 * Render catalog version pinning and upgrade view.
 * @param {string} projectId
 */
async function renderCatalogPins(projectId) {
  renderMain(`<h2 class="view-title">Loading catalog pins...</h2>`);

  const project = await getProject(projectId);
  if (!project) {
    renderMain(`<div class="empty-state"><h2>Project not found</h2><p><a href="#/projects">Back to Projects</a></p></div>`);
    return;
  }

  const pins = {
    costCodeVersionId: project.costCodeVersionId || null,
    materialCodeVersionId: project.materialCodeVersionId || null,
    wageVersionId: project.wageVersionId || null,
  };

  const upgrades = await checkUpgrades(pins);
  const versions = await import('./estimate-versions.js').then((m) => m.listVersions(projectId));
  const hasUpgrades = upgrades.some((u) => u.upgradeAvailable);

  // Build catalog pin rows with upgrade indicators
  const pinRows = upgrades.map((u) => {
    const currentBadge = u.currentVersionId
      ? `<span class="version-badge">${escapeHtml(u.currentVersionId.slice(0, 8))}...</span>`
      : '<span class="text-muted">Not set</span>';
    const currentInfo = u.currentTimestamp
      ? `<br><span class="text-muted" style="font-size:var(--font-size-sm)">${escapeHtml(formatDate(u.currentTimestamp))}${u.currentAuthor ? ' by ' + escapeHtml(u.currentAuthor) : ''}</span>`
      : '';
    const latestBadge = u.latestVersionId
      ? `<span class="version-badge">${escapeHtml(u.latestVersionId.slice(0, 8))}...</span>`
      : '<span class="text-muted">None</span>';
    const latestInfo = u.latestTimestamp
      ? `<br><span class="text-muted" style="font-size:var(--font-size-sm)">${escapeHtml(formatDate(u.latestTimestamp))}${u.latestAuthor ? ' by ' + escapeHtml(u.latestAuthor) : ''}</span>`
      : '';
    const statusCell = u.upgradeAvailable
      ? `<span style="color:var(--color-warning, #ffc107);font-weight:bold">${u.versionsAhead} version${u.versionsAhead !== 1 ? 's' : ''} behind</span>`
      : '<span style="color:var(--color-success, #28a745)">Up to date</span>';

    return `<tr>
      <td>${escapeHtml(u.label)}</td>
      <td>${currentBadge}${currentInfo}</td>
      <td>${latestBadge}${latestInfo}</td>
      <td>${statusCell}</td>
    </tr>`;
  }).join('');

  // Build version list for upgrade source selection
  const versionOptions = versions.length > 0
    ? versions.map((v) =>
        `<option value="${escapeHtml(v.versionId)}">${escapeHtml(v.versionName)} (${escapeHtml(formatDate(v.timestamp))})</option>`
      ).join('')
    : '';

  // Build catalog version selectors for selective upgrade
  /** @type {string[]} */
  const catalogSelectors = [];
  for (const u of upgrades) {
    const allVersions = await getCatalogVersionList(u.catalogType);
    const options = allVersions.map((v) => {
      const selected = v.versionId === (/** @type {Record<string, any>} */ (pins)[
        u.catalogType === 'cost_codes' ? 'costCodeVersionId' :
        u.catalogType === 'material_codes' ? 'materialCodeVersionId' : 'wageVersionId'
      ]) ? ' selected' : '';
      return `<option value="${escapeHtml(v.versionId)}"${selected}>${escapeHtml(v.versionId.slice(0, 8))}... — ${escapeHtml(formatDate(v.timestamp))}${v.changeSummary ? ' — ' + escapeHtml(v.changeSummary) : ''}</option>`;
    }).join('');

    catalogSelectors.push(`
      <div class="form-group">
        <label>
          <input type="checkbox" class="cp-upgrade-check" data-catalog="${escapeHtml(u.catalogType)}" ${u.upgradeAvailable ? 'checked' : ''}>
          ${escapeHtml(u.label)}
        </label>
        <select class="form-control cp-version-select" data-catalog="${escapeHtml(u.catalogType)}" style="margin-top:var(--spacing-xs)">
          ${options || '<option value="">(no versions available)</option>'}
        </select>
      </div>
    `);
  }

  renderMain(`
    <div class="view-header">
      <a href="#/project/${escapeHtml(projectId)}" class="btn btn-secondary">&larr; Project</a>
      <h2 class="view-title">Catalog Pins — ${escapeHtml(project.name)}</h2>
    </div>

    <div class="card" style="margin-bottom:var(--spacing-md)">
      <h3 class="card-title">Current Catalog Pins</h3>
      <p class="text-muted">Each estimate uses specific catalog versions. These pins determine which cost codes, material codes, and wage rates are used in calculations.</p>
      <table class="data-table">
        <thead>
          <tr>
            <th>Catalog</th>
            <th>Pinned Version</th>
            <th>Latest Available</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${pinRows}</tbody>
      </table>
    </div>

    ${hasUpgrades || versions.length > 0 ? `
      <div class="card" style="margin-bottom:var(--spacing-md)">
        <h3 class="card-title">Upgrade Catalogs</h3>
        <p class="text-muted">Select which catalogs to upgrade and preview the impact before committing. You can selectively upgrade individual catalogs.</p>

        ${versions.length > 0 ? `
          <div class="form-group">
            <label for="cp-source-version">Source Estimate Version</label>
            <select id="cp-source-version" class="form-control">
              ${versionOptions}
            </select>
            <span class="text-muted" style="font-size:var(--font-size-sm)">Select which version to upgrade from. The upgrade creates a new version with updated catalog pins.</span>
          </div>
        ` : `
          <div class="empty-state" style="padding:var(--spacing-md)">
            <p>Create an estimate version snapshot first before upgrading catalogs.</p>
            <a href="#/project/${escapeHtml(projectId)}/versions" class="btn btn-primary">Go to Versions</a>
          </div>
        `}

        ${versions.length > 0 ? `
          <h4 style="margin-top:var(--spacing-md)">Select Catalogs to Upgrade</h4>
          ${catalogSelectors.join('')}

          <div class="form-group" style="margin-top:var(--spacing-md)">
            <label for="cp-author">Author</label>
            <input type="text" id="cp-author" class="form-control" value="${escapeHtml(project.estimator || '')}" placeholder="Your name">
          </div>

          <div class="form-actions" style="margin-top:var(--spacing-md)">
            <button class="btn btn-secondary" id="cp-preview-btn">Preview Upgrade</button>
            <button class="btn btn-primary" id="cp-apply-btn" disabled>Apply Upgrade</button>
          </div>
        ` : ''}
      </div>
    ` : `
      <div class="card" style="margin-bottom:var(--spacing-md);border-left:4px solid var(--color-success, #28a745)">
        <h3 class="card-title" style="color:var(--color-success, #28a745)">All Catalogs Up to Date</h3>
        <p>No newer catalog versions are available.</p>
      </div>
    `}

    <div id="cp-preview-result" style="margin-bottom:var(--spacing-md)"></div>
  `);

  if (versions.length === 0) return;

  // ── Wire up event handlers ──

  const previewBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('cp-preview-btn'));
  const applyBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('cp-apply-btn'));
  const sourceSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('cp-source-version'));
  const resultDiv = document.getElementById('cp-preview-result');

  /** @type {import('./catalog-upgrade.js').UpgradePreviewResult|null} */
  let lastPreview = null;
  /** @type {Record<string, any>|null} */
  let sourceVersion = null;

  /**
   * Build new pins from the current checkbox/select state.
   * @returns {import('./catalog-upgrade.js').CatalogPins}
   */
  function getSelectedPins() {
    /** @type {Record<string, string>} */
    const selectedUpgrades = {};
    document.querySelectorAll('.cp-upgrade-check').forEach((cb) => {
      const checkbox = /** @type {HTMLInputElement} */ (cb);
      const catalogType = checkbox.getAttribute('data-catalog') || '';
      if (checkbox.checked) {
        const select = /** @type {HTMLSelectElement|null} */ (
          document.querySelector(`.cp-version-select[data-catalog="${catalogType}"]`)
        );
        if (select && select.value) {
          selectedUpgrades[catalogType] = select.value;
        }
      }
    });
    return buildUpgradedPins(pins, selectedUpgrades);
  }

  // Preview button
  if (previewBtn && sourceSelect && resultDiv) {
    previewBtn.addEventListener('click', async () => {
      const versionId = sourceSelect.value;
      if (!versionId) return;

      previewBtn.disabled = true;
      previewBtn.textContent = 'Computing preview...';
      if (applyBtn) applyBtn.disabled = true;
      resultDiv.innerHTML = `<div class="card"><p>Recomputing with upgraded catalog versions...</p></div>`;

      try {
        const { getVersionDetail } = await import('./estimate-versions.js');
        sourceVersion = (await getVersionDetail(projectId, versionId)) || null;
        if (!sourceVersion) {
          resultDiv.innerHTML = `<div class="card" style="border-left:4px solid var(--color-danger, #dc3545)"><p>Version not found.</p></div>`;
          return;
        }

        const newPins = getSelectedPins();

        // Check if any catalogs actually changed
        const samePins =
          newPins.costCodeVersionId === sourceVersion.catalogPins.costCodeVersionId &&
          newPins.materialCodeVersionId === sourceVersion.catalogPins.materialCodeVersionId &&
          newPins.wageVersionId === sourceVersion.catalogPins.wageVersionId;

        if (samePins) {
          resultDiv.innerHTML = `
            <div class="card" style="border-left:4px solid var(--color-warning, #ffc107)">
              <h3 class="card-title">No Changes Selected</h3>
              <p>The selected catalog versions are the same as the source version. Check at least one catalog to upgrade, or select a different target version.</p>
            </div>`;
          return;
        }

        lastPreview = await previewUpgrade(sourceVersion, newPins);

        if (lastPreview.identical) {
          resultDiv.innerHTML = `
            <div class="card" style="border-left:4px solid var(--color-success, #28a745)">
              <h3 class="card-title" style="color:var(--color-success, #28a745)">Preview: No Output Changes</h3>
              <p>Upgrading the selected catalogs produces identical output. ${lastPreview.totalCellsChecked.toLocaleString()} cells checked in ${lastPreview.durationMs}ms.</p>
              <p class="text-muted">You can still apply the upgrade to update the catalog pins for this estimate.</p>
            </div>`;
        } else {
          const summaryRows = Object.entries(lastPreview.summary)
            .filter(([, v]) => v.diffs > 0)
            .map(([type, v]) => `<tr><td>${escapeHtml(getTypeLabel(type) || type)}</td><td>${v.checked.toLocaleString()}</td><td style="color:var(--color-danger, #dc3545)">${v.diffs.toLocaleString()}</td></tr>`)
            .join('');

          const diffSlice = lastPreview.diffs.slice(0, 100);
          const diffRows = diffSlice.map((d) => `
            <tr>
              <td>${escapeHtml(getTypeLabel(d.dataType) || d.dataType)}</td>
              <td>${d.rowIndex + 1}</td>
              <td>${escapeHtml(d.field)}</td>
              <td class="text-danger">${escapeHtml(d.originalValue != null ? String(d.originalValue) : '(empty)')}</td>
              <td class="text-success">${escapeHtml(d.recomputedValue != null ? String(d.recomputedValue) : '(empty)')}</td>
            </tr>`).join('');

          resultDiv.innerHTML = `
            <div class="card" style="border-left:4px solid var(--color-warning, #ffc107)">
              <h3 class="card-title" style="color:var(--color-warning, #ffc107)">Preview: ${lastPreview.diffCount.toLocaleString()} Differences Found</h3>
              <p>${lastPreview.totalCellsChecked.toLocaleString()} cells checked in ${lastPreview.durationMs}ms.</p>

              <h4>Summary by Data Type</h4>
              <table class="data-table">
                <thead><tr><th>Data Type</th><th>Cells Checked</th><th>Differences</th></tr></thead>
                <tbody>${summaryRows}</tbody>
              </table>

              <h4 style="margin-top:var(--spacing-md)">Differing Cells${lastPreview.diffCount > 100 ? ` (showing first 100 of ${lastPreview.diffCount.toLocaleString()})` : ''}</h4>
              <div style="overflow-x:auto;max-height:400px;overflow-y:auto">
                <table class="data-table">
                  <thead><tr><th>Data Type</th><th>Row</th><th>Field</th><th>Original</th><th>Upgraded</th></tr></thead>
                  <tbody>${diffRows}</tbody>
                </table>
              </div>
            </div>`;
        }

        if (applyBtn) applyBtn.disabled = false;
      } catch (err) {
        resultDiv.innerHTML = `
          <div class="card" style="border-left:4px solid var(--color-danger, #dc3545)">
            <h3 class="card-title" style="color:var(--color-danger, #dc3545)">Preview Error</h3>
            <p>${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
          </div>`;
      } finally {
        previewBtn.disabled = false;
        previewBtn.textContent = 'Preview Upgrade';
      }
    });
  }

  // Apply button
  if (applyBtn && sourceSelect && resultDiv) {
    applyBtn.addEventListener('click', async () => {
      if (!sourceVersion || !lastPreview) return;

      const authorInput = /** @type {HTMLInputElement|null} */ (document.getElementById('cp-author'));
      const author = authorInput ? authorInput.value.trim() || 'system' : 'system';

      const diffMsg = lastPreview.identical
        ? 'No output changes detected.'
        : `${lastPreview.diffCount} output differences will be introduced.`;

      if (!confirm(`Apply catalog upgrade?\n\n${diffMsg}\n\nThis creates a new estimate version with the upgraded catalog pins.`)) return;

      applyBtn.disabled = true;
      applyBtn.textContent = 'Applying...';

      try {
        const newVersion = await applyUpgrade(projectId, sourceVersion, lastPreview.newPins, author);
        alert(`Catalog upgrade applied. New version "${newVersion.versionName}" created.`);
        renderCatalogPins(projectId);
      } catch (err) {
        alert('Error applying upgrade: ' + (err instanceof Error ? err.message : String(err)));
      } finally {
        applyBtn.disabled = false;
        applyBtn.textContent = 'Apply Upgrade';
      }
    });
  }
}

// --- Templates View ---

async function renderTemplates() {
  renderMain(`<h2 class="view-title">Templates</h2><div class="card"><p>Loading...</p></div>`);

  const templates = await getTemplates();
  const projects = await getProjects();

  let tableHtml = '';
  if (templates.length === 0) {
    tableHtml = `<div class="empty-state"><p>No templates yet. Create a template from a project's detail page.</p></div>`;
  } else {
    const headerRow = '<th>Name</th><th>Job Type</th><th>Source Project</th><th>Author</th><th>Created</th><th>Actions</th>';
    const bodyRows = templates
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map((t) =>
        `<tr>` +
        `<td><strong>${escapeHtml(t.name || '')}</strong></td>` +
        `<td>${escapeHtml(t.jobType || '')}</td>` +
        `<td>${escapeHtml(t.sourceProjectName || '')}</td>` +
        `<td>${escapeHtml(t.author || '')}</td>` +
        `<td>${escapeHtml(formatDate(t.createdAt || ''))}</td>` +
        `<td class="action-cell">` +
        `<button class="btn btn-danger btn-sm" data-action="tpl-delete" data-id="${escapeHtml(t.id)}">Delete</button>` +
        `</td></tr>`
      )
      .join('');
    tableHtml = `<div class="table-scroll"><table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  // Build project options for the create-template modal
  const projectOptions = projects
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
    .join('');

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Templates</h2>
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-new-template">Create Template</button>
      <span class="record-count">${templates.length} templates</span>
    </div>
    <div class="card">
      ${tableHtml}
    </div>
    <p class="text-muted" style="margin-top:var(--spacing-sm)">
      Templates capture scope structure, material line items, cost code selections, equipment/travel defaults, and catalog version pins from a project.
      Use them when creating a new project to pre-populate data.
    </p>
    <div id="tpl-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3>Create Template from Project</h3>
        <form id="tpl-form">
          <div class="form-group">
            <label class="form-label" for="tpl-source">Source Project</label>
            <select class="form-input" id="tpl-source" required>${projectOptions || '<option value="">No projects available</option>'}</select>
          </div>
          <div class="form-group">
            <label class="form-label" for="tpl-name">Template Name</label>
            <input class="form-input" type="text" id="tpl-name" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="tpl-desc">Description</label>
            <input class="form-input" type="text" id="tpl-desc">
          </div>
          <div class="form-group">
            <label class="form-label" for="tpl-jobtype">Job Type Tag</label>
            <input class="form-input" type="text" id="tpl-jobtype" placeholder="e.g. commercial, residential, industrial">
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Create Template</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-tpl-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // Event listeners
  const tplModal = document.getElementById('tpl-modal');
  const newTplBtn = document.getElementById('btn-new-template');
  const cancelTplBtn = document.getElementById('btn-cancel-tpl-modal');
  const tplForm = /** @type {HTMLFormElement|null} */ (document.getElementById('tpl-form'));

  if (newTplBtn && tplModal) {
    newTplBtn.addEventListener('click', () => {
      if (projects.length === 0) {
        alert('Create a project first before making a template.');
        return;
      }
      tplModal.style.display = 'flex';
    });
  }
  if (cancelTplBtn && tplModal) {
    cancelTplBtn.addEventListener('click', () => { tplModal.style.display = 'none'; });
    const backdrop = tplModal.querySelector('.modal-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => { tplModal.style.display = 'none'; });
  }
  if (tplForm && tplModal) {
    tplForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sourceSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('tpl-source'));
      const nameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('tpl-name'));
      const descInput = /** @type {HTMLInputElement|null} */ (document.getElementById('tpl-desc'));
      const jobTypeInput = /** @type {HTMLInputElement|null} */ (document.getElementById('tpl-jobtype'));
      const sourceId = sourceSelect ? sourceSelect.value : '';
      const name = nameInput ? nameInput.value : '';
      const desc = descInput ? descInput.value : '';
      const jobType = jobTypeInput ? jobTypeInput.value : '';
      if (!sourceId || !name) return;
      await createTemplate(sourceId, name, desc, jobType, 'user');
      tplModal.style.display = 'none';
      renderTemplates();
    });
  }

  // Delete template buttons
  document.querySelectorAll('[data-action="tpl-delete"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (id && confirm('Delete this template?')) {
        await deleteTemplate(id, 'user');
        renderTemplates();
      }
    });
  });
}

// --- Configurer View ---

async function renderConfigurer() {
  renderMain(`<h2 class="view-title">Configurer</h2><div class="card"><p>Loading...</p></div>`);

  const [divisions, scopeTypes, costCategories, divVersion, stVersion, ccVersion] = await Promise.all([
    getDivisions(),
    getScopeTypes(),
    getCostCategories(),
    getDivisionVersion(),
    getScopeTypeVersion(),
    getCostCategoryVersion(),
  ]);

  // --- Divisions table ---
  const divRows = divisions
    .filter((d) => d.status === 'active')
    .map((d) =>
      `<tr>` +
      `<td>${escapeHtml(d.code || '')}</td>` +
      `<td>${escapeHtml(d.name || '')}</td>` +
      `<td>${escapeHtml(d.description || '')}</td>` +
      `<td>${escapeHtml(d.costCodeRangeStart || '')} — ${escapeHtml(d.costCodeRangeEnd || '')}</td>` +
      `<td class="action-cell">` +
      `<button class="btn btn-secondary btn-sm" data-action="cfg-div-edit" data-id="${escapeHtml(d.id)}">Edit</button>` +
      `<button class="btn btn-danger btn-sm" data-action="cfg-div-delete" data-id="${escapeHtml(d.id)}">Retire</button>` +
      `</td></tr>`
    ).join('');

  // --- Scope Types table ---
  const stRows = scopeTypes
    .filter((s) => s.status === 'active')
    .map((s) =>
      `<tr>` +
      `<td>${escapeHtml(s.code || '')}</td>` +
      `<td>${escapeHtml(s.name || '')}</td>` +
      `<td>${escapeHtml(s.description || '')}</td>` +
      `<td>${escapeHtml(s.aggregationRule || '')}</td>` +
      `<td>${escapeHtml((s.customFields || []).join(', '))}</td>` +
      `<td class="action-cell">` +
      `<button class="btn btn-secondary btn-sm" data-action="cfg-st-edit" data-id="${escapeHtml(s.id)}">Edit</button>` +
      `<button class="btn btn-danger btn-sm" data-action="cfg-st-delete" data-id="${escapeHtml(s.id)}">Retire</button>` +
      `</td></tr>`
    ).join('');

  // --- Cost Categories table ---
  const ccRows = costCategories
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((c) =>
      `<tr>` +
      `<td>${escapeHtml(c.code || '')}</td>` +
      `<td>${escapeHtml(c.name || '')}</td>` +
      `<td>${escapeHtml(c.group || '')}</td>` +
      `<td>${escapeHtml(c.aggregationRule || '')}</td>` +
      `<td>${c.displayOrder}</td>` +
      `<td class="action-cell">` +
      `<button class="btn btn-secondary btn-sm" data-action="cfg-cc-edit" data-id="${escapeHtml(c.id)}">Edit</button>` +
      `<button class="btn btn-danger btn-sm" data-action="cfg-cc-delete" data-id="${escapeHtml(c.id)}">Retire</button>` +
      `</td></tr>`
    ).join('');

  renderMain(`
    <div class="view-header">
      <h2 class="view-title">Configurer</h2>
    </div>
    <p class="text-muted">Define divisions, scope types, and cost categories. All changes are versioned and audited. Existing estimates are not affected unless explicitly upgraded.</p>

    <h3 style="margin-top:var(--spacing-lg)">Divisions</h3>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-new-div">Add Division</button>
      <span class="record-count">${divisions.filter((d) => d.status === 'active').length} active divisions${divVersion ? ` — v${formatDate(divVersion.timestamp)}` : ''}</span>
    </div>
    <div class="card">
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>Code</th><th>Name</th><th>Description</th><th>Cost Code Range</th><th>Actions</th></tr></thead>
        <tbody>${divRows || '<tr><td colspan="5">No divisions defined.</td></tr>'}</tbody>
      </table></div>
    </div>

    <h3 style="margin-top:var(--spacing-lg)">Scope Types</h3>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-new-st">Add Scope Type</button>
      <span class="record-count">${scopeTypes.filter((s) => s.status === 'active').length} active scope types${stVersion ? ` — v${formatDate(stVersion.timestamp)}` : ''}</span>
    </div>
    <div class="card">
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>Code</th><th>Name</th><th>Description</th><th>Aggregation Rule</th><th>Custom Fields</th><th>Actions</th></tr></thead>
        <tbody>${stRows || '<tr><td colspan="6">No scope types defined.</td></tr>'}</tbody>
      </table></div>
    </div>

    <h3 style="margin-top:var(--spacing-lg)">Cost Categories</h3>
    <div class="toolbar">
      <button class="btn btn-primary" id="btn-new-cc">Add Cost Category</button>
      <span class="record-count">${costCategories.filter((c) => c.status === 'active').length} active categories${ccVersion ? ` — v${formatDate(ccVersion.timestamp)}` : ''}</span>
    </div>
    <div class="card">
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>Code</th><th>Name</th><th>Group</th><th>Aggregation</th><th>Order</th><th>Actions</th></tr></thead>
        <tbody>${ccRows || '<tr><td colspan="6">No cost categories defined.</td></tr>'}</tbody>
      </table></div>
    </div>

    <!-- Division Modal -->
    <div id="cfg-div-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="cfg-div-modal-title">Add Division</h3>
        <form id="cfg-div-form">
          <input type="hidden" id="cfg-div-id">
          <div class="form-group"><label class="form-label" for="cfg-div-code">Code</label><input class="form-input" type="text" id="cfg-div-code" required placeholder="e.g. 010"></div>
          <div class="form-group"><label class="form-label" for="cfg-div-name">Name</label><input class="form-input" type="text" id="cfg-div-name" required></div>
          <div class="form-group"><label class="form-label" for="cfg-div-desc">Description</label><input class="form-input" type="text" id="cfg-div-desc"></div>
          <div class="form-group"><label class="form-label" for="cfg-div-range-start">Cost Code Range Start</label><input class="form-input" type="text" id="cfg-div-range-start" placeholder="e.g. 010-000"></div>
          <div class="form-group"><label class="form-label" for="cfg-div-range-end">Cost Code Range End</label><input class="form-input" type="text" id="cfg-div-range-end" placeholder="e.g. 010-999"></div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-div-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>

    <!-- Scope Type Modal -->
    <div id="cfg-st-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="cfg-st-modal-title">Add Scope Type</h3>
        <form id="cfg-st-form">
          <input type="hidden" id="cfg-st-id">
          <div class="form-group"><label class="form-label" for="cfg-st-code">Code</label><input class="form-input" type="text" id="cfg-st-code" required placeholder="e.g. LABOR"></div>
          <div class="form-group"><label class="form-label" for="cfg-st-name">Name</label><input class="form-input" type="text" id="cfg-st-name" required></div>
          <div class="form-group"><label class="form-label" for="cfg-st-desc">Description</label><input class="form-input" type="text" id="cfg-st-desc"></div>
          <div class="form-group"><label class="form-label" for="cfg-st-agg">Aggregation Rule</label>
            <select class="form-input" id="cfg-st-agg" required>
              <option value="LABOR">LABOR</option>
              <option value="MATERIAL">MATERIAL</option>
              <option value="OTHER">OTHER</option>
            </select>
          </div>
          <div class="form-group"><label class="form-label" for="cfg-st-fields">Custom Fields (comma-separated)</label><input class="form-input" type="text" id="cfg-st-fields" placeholder="e.g. fieldA, fieldB"></div>
          <div class="form-group"><label class="form-label" for="cfg-st-pattern">Area Designation Pattern</label><input class="form-input" type="text" id="cfg-st-pattern" placeholder="e.g. .*" value=".*"></div>
          <div class="form-group">
            <label class="form-label"><input type="checkbox" id="cfg-st-inclusion" checked> Inclusion Default</label>
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-st-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>

    <!-- Cost Category Modal -->
    <div id="cfg-cc-modal" class="modal" style="display:none">
      <div class="modal-backdrop"></div>
      <div class="modal-content card">
        <h3 id="cfg-cc-modal-title">Add Cost Category</h3>
        <form id="cfg-cc-form">
          <input type="hidden" id="cfg-cc-id">
          <div class="form-group"><label class="form-label" for="cfg-cc-code">Code</label><input class="form-input" type="text" id="cfg-cc-code" required></div>
          <div class="form-group"><label class="form-label" for="cfg-cc-name">Name</label><input class="form-input" type="text" id="cfg-cc-name" required></div>
          <div class="form-group"><label class="form-label" for="cfg-cc-group">Group</label>
            <select class="form-input" id="cfg-cc-group" required>
              <option value="equipment">Equipment</option>
              <option value="travel">Travel</option>
              <option value="other">Other</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div class="form-group"><label class="form-label" for="cfg-cc-agg">Aggregation Rule</label>
            <select class="form-input" id="cfg-cc-agg" required>
              <option value="sum">Sum</option>
              <option value="average">Average</option>
              <option value="max">Max</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div class="form-group"><label class="form-label" for="cfg-cc-order">Display Order</label><input class="form-input" type="number" id="cfg-cc-order" required value="1"></div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <button type="button" class="btn btn-secondary" id="btn-cancel-cc-modal">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // --- Event Wiring ---
  configurerModalWiring('div', divisions);
  configurerModalWiring('st', scopeTypes);
  configurerModalWiring('cc', costCategories);
}

/**
 * Wire up modal open/close/submit and action buttons for a configurer section.
 * @param {'div'|'st'|'cc'} section
 * @param {Array<Record<string, any>>} items
 */
function configurerModalWiring(section, items) {
  const modal = document.getElementById(`cfg-${section}-modal`);
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById(`cfg-${section}-form`));
  const newBtn = document.getElementById(`btn-new-${section}`);
  const cancelBtn = document.getElementById(`btn-cancel-${section}-modal`);
  const titleEl = document.getElementById(`cfg-${section}-modal-title`);

  if (newBtn && modal) {
    newBtn.addEventListener('click', () => {
      if (titleEl) titleEl.textContent = section === 'div' ? 'Add Division' : section === 'st' ? 'Add Scope Type' : 'Add Cost Category';
      if (form) form.reset();
      const idInput = /** @type {HTMLInputElement|null} */ (document.getElementById(`cfg-${section}-id`));
      if (idInput) idInput.value = '';
      modal.style.display = 'flex';
    });
  }
  if (cancelBtn && modal) {
    cancelBtn.addEventListener('click', () => { modal.style.display = 'none'; });
    const backdrop = modal.querySelector('.modal-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => { modal.style.display = 'none'; });
  }

  if (form && modal) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const idInput = /** @type {HTMLInputElement|null} */ (document.getElementById(`cfg-${section}-id`));
      const editId = idInput ? idInput.value : '';

      if (section === 'div') {
        const code = /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-code')).value;
        const name = /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-name')).value;
        const desc = /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-desc')).value;
        const rangeStart = /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-range-start')).value;
        const rangeEnd = /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-range-end')).value;
        if (editId) {
          await updateDivision(editId, { code, name, description: desc, costCodeRangeStart: rangeStart, costCodeRangeEnd: rangeEnd });
        } else {
          await createDivision({ code, name, description: desc, costCodeRangeStart: rangeStart, costCodeRangeEnd: rangeEnd, status: 'active' });
        }
      } else if (section === 'st') {
        const code = /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-code')).value;
        const name = /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-name')).value;
        const desc = /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-desc')).value;
        const agg = /** @type {HTMLSelectElement} */ (document.getElementById('cfg-st-agg')).value;
        const fieldsStr = /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-fields')).value;
        const pattern = /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-pattern')).value;
        const inclusion = /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-inclusion')).checked;
        const customFields = fieldsStr ? fieldsStr.split(',').map((f) => f.trim()).filter(Boolean) : [];
        if (editId) {
          await updateScopeType(editId, { code, name, description: desc, aggregationRule: agg, customFields, areaDesignationPattern: pattern, inclusionDefault: inclusion });
        } else {
          await createScopeType({ code, name, description: desc, aggregationRule: agg, customFields, areaDesignationPattern: pattern, inclusionDefault: inclusion, status: 'active' });
        }
      } else if (section === 'cc') {
        const code = /** @type {HTMLInputElement} */ (document.getElementById('cfg-cc-code')).value;
        const name = /** @type {HTMLInputElement} */ (document.getElementById('cfg-cc-name')).value;
        const group = /** @type {HTMLSelectElement} */ (document.getElementById('cfg-cc-group')).value;
        const agg = /** @type {HTMLSelectElement} */ (document.getElementById('cfg-cc-agg')).value;
        const order = parseInt(/** @type {HTMLInputElement} */ (document.getElementById('cfg-cc-order')).value, 10) || 1;
        if (editId) {
          await updateCostCategory(editId, { code, name, group, aggregationRule: agg, displayOrder: order });
        } else {
          await createCostCategory({ code, name, group, aggregationRule: agg, displayOrder: order, status: 'active' });
        }
      }
      modal.style.display = 'none';
      renderConfigurer();
    });
  }

  // Edit buttons
  document.querySelectorAll(`[data-action="cfg-${section}-edit"]`).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id');
      const item = items.find((i) => i.id === id);
      if (!item || !modal) return;
      if (titleEl) titleEl.textContent = section === 'div' ? 'Edit Division' : section === 'st' ? 'Edit Scope Type' : 'Edit Cost Category';
      const idInput = /** @type {HTMLInputElement|null} */ (document.getElementById(`cfg-${section}-id`));
      if (idInput) idInput.value = id || '';

      if (section === 'div') {
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-code')).value = item.code || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-name')).value = item.name || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-desc')).value = item.description || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-range-start')).value = item.costCodeRangeStart || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-div-range-end')).value = item.costCodeRangeEnd || '';
      } else if (section === 'st') {
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-code')).value = item.code || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-name')).value = item.name || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-desc')).value = item.description || '';
        /** @type {HTMLSelectElement} */ (document.getElementById('cfg-st-agg')).value = item.aggregationRule || 'OTHER';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-fields')).value = (item.customFields || []).join(', ');
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-pattern')).value = item.areaDesignationPattern || '.*';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-st-inclusion')).checked = item.inclusionDefault !== false;
      } else if (section === 'cc') {
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-cc-code')).value = item.code || '';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-cc-name')).value = item.name || '';
        /** @type {HTMLSelectElement} */ (document.getElementById('cfg-cc-group')).value = item.group || 'other';
        /** @type {HTMLSelectElement} */ (document.getElementById('cfg-cc-agg')).value = item.aggregationRule || 'sum';
        /** @type {HTMLInputElement} */ (document.getElementById('cfg-cc-order')).value = String(item.displayOrder || 1);
      }
      modal.style.display = 'flex';
    });
  });

  // Delete/Retire buttons
  document.querySelectorAll(`[data-action="cfg-${section}-delete"]`).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      if (!id) return;
      const label = section === 'div' ? 'division' : section === 'st' ? 'scope type' : 'cost category';
      if (!confirm(`Retire this ${label}? It will no longer appear in new estimates.`)) return;
      if (section === 'div') await deleteDivision(id);
      else if (section === 'st') await deleteScopeType(id);
      else await deleteCostCategory(id);
      renderConfigurer();
    });
  });
}

// --- Sample Data View ---

async function renderSampleData() {
  renderMain(`
    <h2 class="view-title">Sample Data Loader</h2>
    <div class="card">
      <p>Load all 17 sample projects from the <code>example-estimates/</code> directory.
        This will create projects and import their CSV data into IndexedDB.</p>
      <p class="text-muted">Projects: ${SAMPLE_PROJECTS.map((p) => escapeHtml(p.name)).join(', ')}</p>
      <div class="toolbar" style="margin-top:var(--spacing-md)">
        <button class="btn btn-primary" id="sd-load-all">Load All Sample Projects</button>
      </div>
      <div id="sd-progress" style="margin-top:var(--spacing-md);display:none">
        <p id="sd-status" class="text-muted"></p>
        <div style="background:var(--color-border);border-radius:4px;height:8px;margin-top:var(--spacing-sm)">
          <div id="sd-bar" style="background:var(--color-primary);height:100%;border-radius:4px;width:0%;transition:width 0.3s"></div>
        </div>
      </div>
      <div id="sd-results" style="margin-top:var(--spacing-md)"></div>
    </div>
  `);

  const loadBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('sd-load-all'));
  const progressDiv = document.getElementById('sd-progress');
  const statusEl = document.getElementById('sd-status');
  const barEl = document.getElementById('sd-bar');
  const resultsDiv = document.getElementById('sd-results');

  if (loadBtn && progressDiv && statusEl && barEl && resultsDiv) {
    loadBtn.addEventListener('click', async () => {
      loadBtn.disabled = true;
      loadBtn.textContent = 'Loading...';
      progressDiv.style.display = 'block';

      let progress = 0;
      const total = SAMPLE_PROJECTS.length + 1; // +1 for catalog seeding

      try {
        const result = await loadAllSampleProjects((msg) => {
          statusEl.textContent = msg;
          if (msg.startsWith('Loading project')) {
            progress++;
            barEl.style.width = `${Math.round((progress / total) * 100)}%`;
          }
        });
        barEl.style.width = '100%';

        let html = `<h3 style="color:var(--color-success)">Loaded ${result.projects.length} projects</h3>`;
        html += `<p>Catalog: ${result.catalogInfo.costCodeCount} cost codes seeded</p>`;
        html += `<table class="data-table"><thead><tr><th>Project</th><th>Item Cost Rows</th><th>CC Rows</th><th>Warnings</th></tr></thead><tbody>`;
        for (const p of result.projects) {
          html += `<tr><td>${escapeHtml(p.name)}</td><td>${p.itemCostRows}</td><td>${p.ccRows}</td><td>${p.warnings > 0 ? `<span style="color:var(--color-warning)">${p.warnings}</span>` : '0'}</td></tr>`;
        }
        html += `</tbody></table>`;
        resultsDiv.innerHTML = html;
        statusEl.textContent = 'Done!';
      } catch (err) {
        statusEl.textContent = 'Error: ' + (err instanceof Error ? err.message : String(err));
        statusEl.style.color = 'var(--color-danger)';
      } finally {
        loadBtn.disabled = false;
        loadBtn.textContent = 'Load All Sample Projects';
      }
    });
  }
}

// --- Validation View ---

async function renderValidation() {
  renderMain(`
    <h2 class="view-title">Validation Mode</h2>
    <div class="card">
      <p>Validate that sample project data round-trips correctly through import/export
        and that exports are deterministic (byte-identical on repeated computation).</p>
      <div class="toolbar" style="margin-top:var(--spacing-md)">
        <button class="btn btn-primary" id="val-run">Run Validation</button>
      </div>
      <div id="val-progress" style="margin-top:var(--spacing-md);display:none">
        <p id="val-status" class="text-muted"></p>
        <div style="background:var(--color-border);border-radius:4px;height:8px;margin-top:var(--spacing-sm)">
          <div id="val-bar" style="background:var(--color-primary);height:100%;border-radius:4px;width:0%;transition:width 0.3s"></div>
        </div>
      </div>
      <div id="val-results" style="margin-top:var(--spacing-md)"></div>
    </div>
  `);

  const runBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('val-run'));
  const progressDiv = document.getElementById('val-progress');
  const statusEl = document.getElementById('val-status');
  const barEl = document.getElementById('val-bar');
  const resultsDiv = document.getElementById('val-results');

  if (runBtn && progressDiv && statusEl && barEl && resultsDiv) {
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      runBtn.textContent = 'Validating...';
      progressDiv.style.display = 'block';

      let count = 0;

      try {
        const { results, allPassed, deterministicAll } = await validateAllProjects((msg) => {
          statusEl.textContent = msg;
          const match = msg.match(/Validating (\d+)\//);
          if (match) {
            count = parseInt(match[1], 10);
            const total = results ? results.length : SAMPLE_PROJECTS.length;
            barEl.style.width = `${Math.round((count / Math.max(total, 1)) * 100)}%`;
          }
        });
        barEl.style.width = '100%';

        let html = '';
        if (results.length === 0) {
          html = `<div class="empty-state"><p>No sample projects found. Load sample data first.</p></div>`;
        } else {
          const summaryColor = allPassed ? 'var(--color-success)' : 'var(--color-danger)';
          html += `<h3 style="color:${summaryColor}">${allPassed ? 'All Validations Passed' : 'Some Validations Failed'}</h3>`;
          html += `<p>Determinism check: <strong style="color:${deterministicAll ? 'var(--color-success)' : 'var(--color-danger)'}">${deterministicAll ? 'PASS' : 'FAIL'}</strong></p>`;

          html += `<table class="data-table"><thead><tr>
            <th>Project</th>
            <th>IC Rows</th><th>CC Rows</th>
            <th>IC Deterministic</th><th>CC Deterministic</th>
            <th>IC Discrepancies</th><th>CC Discrepancies</th>
            <th>Status</th>
          </tr></thead><tbody>`;

          for (const r of results) {
            const statusClass = r.passed ? 'color:var(--color-success)' : 'color:var(--color-danger)';
            html += `<tr>
              <td>${escapeHtml(r.projectName)}</td>
              <td>${r.itemCostRowCount}</td>
              <td>${r.ccRowCount}</td>
              <td style="${r.itemCostDeterministic ? '' : 'color:var(--color-danger)'}">${r.itemCostDeterministic ? 'PASS' : 'FAIL'}</td>
              <td style="${r.ccDeterministic ? '' : 'color:var(--color-danger)'}">${r.ccDeterministic ? 'PASS' : 'FAIL'}</td>
              <td>${r.itemCostDiscrepancies.length === 0 ? '<span style="color:var(--color-success)">0</span>' : `<span style="color:var(--color-danger)">${r.itemCostDiscrepancies.length}</span>`}</td>
              <td>${r.ccDiscrepancies.length === 0 ? '<span style="color:var(--color-success)">0</span>' : `<span style="color:var(--color-danger)">${r.ccDiscrepancies.length}</span>`}</td>
              <td style="${statusClass}"><strong>${r.passed ? 'PASS' : 'FAIL'}</strong></td>
            </tr>`;
            // Show discrepancy details if any
            if (r.itemCostDiscrepancies.length > 0 || r.ccDiscrepancies.length > 0) {
              html += `<tr><td colspan="8" style="padding-left:2em;background:var(--color-bg-alt)">`;
              if (r.itemCostDiscrepancies.length > 0) {
                html += `<details><summary>Item Cost discrepancies (${r.itemCostDiscrepancies.length})</summary><ul>`;
                for (const d of r.itemCostDiscrepancies) {
                  html += `<li><code>${escapeHtml(d)}</code></li>`;
                }
                html += `</ul></details>`;
              }
              if (r.ccDiscrepancies.length > 0) {
                html += `<details><summary>Construct Connect discrepancies (${r.ccDiscrepancies.length})</summary><ul>`;
                for (const d of r.ccDiscrepancies) {
                  html += `<li><code>${escapeHtml(d)}</code></li>`;
                }
                html += `</ul></details>`;
              }
              html += `</td></tr>`;
            }
          }
          html += `</tbody></table>`;
        }

        resultsDiv.innerHTML = html;
        statusEl.textContent = 'Validation complete.';
      } catch (err) {
        statusEl.textContent = 'Error: ' + (err instanceof Error ? err.message : String(err));
        statusEl.style.color = 'var(--color-danger)';
      } finally {
        runBtn.disabled = false;
        runBtn.textContent = 'Run Validation';
      }
    });
  }
}

// --- Init ---

async function init() {
  await openDatabase();
  window.addEventListener('hashchange', handleRoute);
  handleRoute();
}

init();
