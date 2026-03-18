/**
 * Main entry point and router for ExcelEstimates.
 * Hash-based routing to swap views in the main content area.
 */

import { el, pageHeader, emptyState } from './ui.js';
import { renderCostCodes } from './cost-codes.js';
import { renderMaterialCodes, loadSampleMaterialCodes } from './material-codes.js';
import { renderWageRates, loadSampleWageRates } from './wage-rates.js';
import { renderScopeDefinitions, loadSampleScopeDefinitions } from './scope-definitions.js';
import { renderCalculationTemplates, loadSampleCalculationTemplates } from './calculation-templates.js';
import { renderCalculationDependencies } from './calculation-dependencies.js';
import { renderProjects, renderProjectOverview, renderScopeSelection, renderStagePlaceholder } from './projects.js';
import { renderTakeoffImport } from './takeoff-import.js';
import { renderScopeConfiguration } from './scope-configuration.js';
import { renderMaterialLineItems, renderLaborLineItems, renderEquipmentLineItems } from './line-item-views.js';
import { renderCostBudget } from './cost-budget.js';
import { renderRevenueBudget } from './revenue-budget.js';
import { renderOverheadProfit } from './overhead-profit.js';
import { renderDashboard } from './dashboard.js';
import { renderEstimateVersions } from './estimate-versions.js';
import { renderCatalogUpgrade } from './catalog-upgrade.js';
import { renderProposal } from './proposal.js';
import { renderChangeOrders } from './change-orders.js';
import { renderTasks } from './tasks.js';
import { renderReview } from './review.js';
import { renderAuditLog } from './audit-log.js';
import { renderEstimateTemplates } from './estimate-templates.js';
import { renderValidation } from './validation.js';
import { renderDivisions, loadSampleDivisions } from './divisions.js';
import { renderCostCategories, loadDefaultCostCategories } from './cost-categories.js';
import {
  loadProjectWorkflowStages,
  buildWorkflowLayout,
  getActiveStageCode,
} from './workflow.js';

/**
 * @typedef {Object} Route
 * @property {string} path
 * @property {string} label
 * @property {string} section
 * @property {(container: HTMLElement) => void} render
 */

// ===== Route Definitions =====
/** @type {Route[]} */
const routes = [
  { path: '',            label: 'Home',                   section: 'main',     render: renderHome },
  { path: 'projects',    label: 'Projects',               section: 'main',     render: renderProjects },
  { path: 'scope-definitions', label: 'Scope Definitions', section: 'main',     render: renderScopeDefinitions },
  { path: 'calculation-templates', label: 'Calculation Templates', section: 'main', render: renderCalculationTemplates },
  { path: 'calculation-dependencies', label: 'Dependencies', section: 'main', render: renderCalculationDependencies },
  { path: 'divisions',   label: 'Divisions',              section: 'catalogs', render: renderDivisions },
  { path: 'cost-codes',  label: 'Cost Codes',             section: 'catalogs', render: renderCostCodes },
  { path: 'materials',   label: 'Material Codes',         section: 'catalogs', render: renderMaterialCodes },
  { path: 'wages',       label: 'Wage Calculator',        section: 'catalogs', render: renderWageRates },
  { path: 'cost-categories', label: 'Cost Categories',    section: 'catalogs', render: renderCostCategories },
  { path: 'estimate-templates', label: 'Estimate Templates', section: 'tools', render: renderEstimateTemplates },
  { path: 'audit-log',   label: 'Audit Log',              section: 'tools',    render: renderAuditLog },
  { path: 'sample-data', label: 'Sample Data',            section: 'tools',    render: renderSampleData },
  { path: 'validation',  label: 'Validation',             section: 'tools',    render: renderValidation },
];

/** @type {Record<string, string>} */
const sectionLabels = {
  main: 'Estimation',
  catalogs: 'Catalogs',
  tools: 'Tools',
};

// ===== Initialization =====

/** Boot the application. */
export function init() {
  renderSidebar();
  window.addEventListener('hashchange', onRouteChange);
  onRouteChange();
}

// ===== Routing =====

/** Get the current route path from the hash. */
function currentPath() {
  return (window.location.hash || '#/').replace(/^#\/?/, '');
}

/**
 * Try to match a dynamic project route like project/{id}/overview or project/{id}/material-takeoff/{scopeId}.
 * @param {string} path
 * @returns {{projectId: string, subpage: string, scopeParam: string|null}|null}
 */
function matchProjectRoute(path) {
  // Match scope-based routes: project/{id}/{subpage}/{scopeId}
  const scopeMatch = path.match(/^project\/([^/]+)\/(scope-configuration|material-takeoff|labor)\/([^/]+)$/);
  if (scopeMatch) {
    return { projectId: scopeMatch[1], subpage: scopeMatch[2], scopeParam: scopeMatch[3] };
  }
  // Match simple routes: project/{id}/{subpage}
  const match = path.match(/^project\/([^/]+)\/(overview|scope-definition|material-takeoff|labor|equipment|cost-budget|revenue-budget|equipment-travel|overhead-profit|dashboard|versions|catalog-upgrade|proposal|change-orders|tasks|review)$/);
  if (!match) return null;
  return { projectId: match[1], subpage: match[2], scopeParam: null };
}

/** Handle route changes. */
function onRouteChange() {
  const path = currentPath();
  const route = routes.find((r) => r.path === path) || null;
  const projectMatch = !route ? matchProjectRoute(path) : null;

  // Update active sidebar link — highlight Projects for project sub-pages
  const activePath = projectMatch ? 'projects' : path;
  document.querySelectorAll('.sidebar__link').forEach((link) => {
    const href = link.getAttribute('href');
    const linkPath = href ? href.replace(/^#\/?/, '') : '';
    link.classList.toggle('sidebar__link--active', linkPath === activePath);
  });

  // Render view
  const main = document.getElementById('main-content');
  if (!main) return;
  main.innerHTML = '';

  if (route) {
    route.render(main);
  } else if (projectMatch) {
    renderProjectPage(main, projectMatch.projectId, projectMatch.subpage, projectMatch.scopeParam);
  } else {
    main.appendChild(
      emptyState(
        'Page not found',
        'The page you are looking for does not exist. Use the navigation sidebar to find what you need.',
      ),
    );
  }
}

// ===== Project Page with Workflow Sidebar =====

/**
 * Render a project sub-page wrapped in the workflow sidebar layout.
 * @param {HTMLElement} main
 * @param {string} projectId
 * @param {string} subpage
 * @param {string|null} scopeParam
 */
async function renderProjectPage(main, projectId, subpage, scopeParam) {
  const stages = await loadProjectWorkflowStages(projectId);
  const activeStageCode = getActiveStageCode(subpage, scopeParam);

  // Create a content container for the sub-page to render into
  const contentContainer = document.createElement('div');

  switch (subpage) {
    case 'overview':
      await renderProjectOverview(contentContainer, projectId);
      break;
    case 'scope-definition':
      await renderScopeSelection(contentContainer, projectId);
      break;
    case 'material-takeoff':
      if (scopeParam) {
        await renderTakeoffImport(contentContainer, projectId, scopeParam);
      } else {
        await renderMaterialLineItems(contentContainer, projectId);
      }
      break;
    case 'scope-configuration':
      if (scopeParam) {
        await renderScopeConfiguration(contentContainer, projectId, scopeParam);
      } else {
        renderStagePlaceholder(contentContainer, projectId, subpage, scopeParam);
      }
      break;
    case 'labor':
      if (scopeParam) {
        renderStagePlaceholder(contentContainer, projectId, subpage, scopeParam);
      } else {
        await renderLaborLineItems(contentContainer, projectId);
      }
      break;
    case 'equipment':
      await renderEquipmentLineItems(contentContainer, projectId);
      break;
    case 'cost-budget':
      await renderCostBudget(contentContainer, projectId);
      break;
    case 'revenue-budget':
      await renderRevenueBudget(contentContainer, projectId);
      break;
    case 'overhead-profit':
      await renderOverheadProfit(contentContainer, projectId);
      break;
    case 'dashboard':
      await renderDashboard(contentContainer, projectId);
      break;
    case 'versions':
      await renderEstimateVersions(contentContainer, projectId);
      break;
    case 'catalog-upgrade':
      await renderCatalogUpgrade(contentContainer, projectId);
      break;
    case 'proposal':
      await renderProposal(contentContainer, projectId);
      break;
    case 'change-orders':
      await renderChangeOrders(contentContainer, projectId);
      break;
    case 'tasks':
      await renderTasks(contentContainer, projectId);
      break;
    case 'review':
      await renderReview(contentContainer, projectId);
      break;
    case 'equipment-travel':
      renderStagePlaceholder(contentContainer, projectId, subpage, scopeParam);
      break;
    default:
      await renderProjectOverview(contentContainer, projectId);
      break;
  }

  const layout = buildWorkflowLayout(projectId, stages, activeStageCode, contentContainer);
  main.appendChild(layout);
}

// ===== Sidebar =====

/** Render the navigation sidebar. */
function renderSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;
  sidebar.innerHTML = '';

  // Group routes by section
  /** @type {Record<string, Route[]>} */
  const sections = {};
  for (const route of routes) {
    if (route.path === '') continue; // Home is not in sidebar nav list
    const sec = route.section || 'main';
    if (!sections[sec]) sections[sec] = [];
    sections[sec].push(route);
  }

  // Home link
  const homeLink = el('a', { className: 'sidebar__link', href: '#/' }, 'Home');
  sidebar.appendChild(homeLink);

  // Section groups
  for (const [section, sectionRoutes] of Object.entries(sections)) {
    const label = sectionLabels[section] || section;
    sidebar.appendChild(el('div', { className: 'sidebar__section' }, label));
    for (const route of sectionRoutes) {
      sidebar.appendChild(
        el('a', { className: 'sidebar__link', href: `#/${route.path}` }, route.label),
      );
    }
  }
}

// ===== Views =====

/**
 * Render the home / welcome page.
 * @param {HTMLElement} container
 */
function renderHome(container) {
  const welcome = el('div', { className: 'welcome' },
    el('h1', { className: 'welcome__heading' }, 'ExcelEstimates'),
    el('p', { className: 'welcome__text' },
      'A construction estimation tool built for estimators. Define scopes of work, configure calculation templates, and produce explainable cost estimates — all in your browser, no server required.',
    ),
    el('p', { className: 'welcome__text' },
      'Get started by loading sample data to explore a complete working estimate, or create a new project from scratch.',
    ),
    el('div', { className: 'welcome__actions' },
      el('button', {
        className: 'btn btn--primary btn--lg',
        id: 'load-sample-data',
        onClick: () => loadAllSampleData(container),
      }, 'Load Sample Data'),
      el('a', {
        className: 'btn btn--secondary btn--lg',
        href: '#/projects',
      }, 'View Projects'),
    ),
  );

  container.appendChild(welcome);
}

/**
 * Load all sample data — calculation templates, scope definitions, catalogs.
 * @param {HTMLElement} container - Parent container for status messages.
 */
async function loadAllSampleData(container) {
  const btn = document.getElementById('load-sample-data');
  if (btn) {
    btn.setAttribute('disabled', 'true');
    btn.textContent = 'Loading…';
  }
  try {
    await loadSampleCalculationTemplates();
    await loadSampleScopeDefinitions();
    await loadSampleMaterialCodes();
    await loadSampleWageRates();
    await loadSampleDivisions();
    await loadDefaultCostCategories();

    if (btn) {
      btn.textContent = 'Sample Data Loaded ✓';
    }
    const msg = el('p', { className: 'welcome__text', style: { color: 'var(--color-success)', marginTop: 'var(--space-sm)' } },
      'Sample data loaded successfully — 15 calculation templates, 7 scope definitions, material codes, wage rates, divisions, and cost categories. Explore Calculation Templates or create a project to get started.',
    );
    const actions = container.querySelector('.welcome__actions');
    if (actions && actions.parentNode) {
      actions.parentNode.insertBefore(msg, actions.nextSibling);
    }
  } catch (err) {
    if (btn) {
      btn.removeAttribute('disabled');
      btn.textContent = 'Load Sample Data';
    }
    const errMsg = el('p', { className: 'welcome__text', style: { color: 'var(--color-danger)' } },
      `Error loading sample data: ${err instanceof Error ? err.message : String(err)}`,
    );
    container.appendChild(errMsg);
  }
}

/**
 * Render the #/sample-data page with load button and template listing.
 * @param {HTMLElement} container
 */
function renderSampleData(container) {
  container.appendChild(
    pageHeader('Sample Data',
      'Load pre-built calculation templates, scope definitions, and catalog data. These seed templates let estimators start working immediately and serve as references for configurers building custom templates.',
    ),
  );

  const loadBtn = el('button', {
    className: 'btn btn--primary',
    onClick: async () => {
      loadBtn.setAttribute('disabled', 'true');
      loadBtn.textContent = 'Loading…';
      try {
        await loadSampleCalculationTemplates();
        await loadSampleScopeDefinitions();
        await loadSampleMaterialCodes();
        await loadSampleWageRates();
        await loadSampleDivisions();
        await loadDefaultCostCategories();
        loadBtn.textContent = 'Sample Data Loaded ✓';
        const note = el('p', { style: { color: 'var(--color-success)', marginTop: 'var(--space-sm)' } },
          'All sample data loaded successfully.',
        );
        if (loadBtn.parentNode) loadBtn.parentNode.appendChild(note);
      } catch (err) {
        loadBtn.removeAttribute('disabled');
        loadBtn.textContent = 'Load Sample Data';
        const note = el('p', { style: { color: 'var(--color-danger)', marginTop: 'var(--space-sm)' } },
          `Error: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (loadBtn.parentNode) loadBtn.parentNode.appendChild(note);
      }
    },
  }, 'Load All Sample Data');

  container.appendChild(
    el('div', { className: 'card', style: { padding: 'var(--space-lg)' } },
      el('h3', {}, 'What gets loaded'),
      el('ul', { style: { marginTop: 'var(--space-sm)' } },
        el('li', {}, '15 calculation templates — Gypsum Cladding, Metal Framing, Acoustical Ceiling Tiles, Interior Paint, Concrete Flatwork, Insulation, Interior Demolition, Drywall Finishing, Sound Mat, Wage Burden Calculator, Material Tax, Labor/Burden Split, Equipment Rental, Travel'),
        el('li', {}, '7 scope definitions — Gypsum Underlayment, Metal Framing, Drywall & Finishing, Acoustical Ceilings, Interior Demolition, Sound Mat, Equipment & Travel'),
        el('li', {}, 'Material codes catalog'),
        el('li', {}, 'Wage rates catalog'),
      ),
      el('div', { style: { marginTop: 'var(--space-md)' } }, loadBtn),
    ),
  );
}

/**
 * Render a placeholder view for routes not yet implemented.
 * @param {HTMLElement} container
 */
function renderPlaceholder(container) {
  const path = currentPath();
  const route = routes.find((r) => r.path === path);
  const title = route ? route.label : 'Unknown';

  container.appendChild(
    pageHeader(title, `Manage your ${title.toLowerCase()}. This view will be built in an upcoming iteration.`),
  );
  container.appendChild(
    emptyState(
      `No ${title.toLowerCase()} yet`,
      `${title} will appear here once created. Use the actions above to get started, or load sample data from the home page.`,
    ),
  );
}

// ===== Auto-init =====
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
