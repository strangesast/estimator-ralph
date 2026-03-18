/**
 * Main application entry point.
 * Hash-based router swaps views in the main content area.
 */

import { openDatabase } from './db.js';
import { renderMain } from './ui.js';

/** Route definitions: hash path → render function
 * @type {Record<string, (params?: string[]) => void>}
 */
const routes = {
  '/projects': renderProjects,
  '/cost-codes': renderCostCodes,
  '/material-codes': renderMaterialCodes,
  '/wage-calculator': renderWageCalculator,
  '/audit-log': renderAuditLog,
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

  const renderer = routes[path];
  if (renderer) {
    renderer(params);
  } else {
    renderMain(`<div class="empty-state"><h2>Page not found</h2><p>Navigate using the sidebar.</p></div>`);
  }
}

// --- Placeholder view renderers ---

function renderProjects() {
  renderMain(`
    <h2 class="view-title">Projects</h2>
    <div class="card">
      <div class="empty-state">
        <p>No projects yet. Create your first estimate project.</p>
        <button class="btn btn-primary" style="margin-top: var(--spacing-md)">New Project</button>
      </div>
    </div>
  `);
}

function renderCostCodes() {
  renderMain(`
    <h2 class="view-title">Cost Codes</h2>
    <div class="card">
      <div class="empty-state">
        <p>No cost codes loaded. Import from CSV to get started.</p>
        <button class="btn btn-primary" style="margin-top: var(--spacing-md)">Import CSV</button>
      </div>
    </div>
  `);
}

function renderMaterialCodes() {
  renderMain(`
    <h2 class="view-title">Material Codes</h2>
    <div class="card">
      <div class="empty-state">
        <p>No material codes loaded. Import from CSV to get started.</p>
        <button class="btn btn-primary" style="margin-top: var(--spacing-md)">Import CSV</button>
      </div>
    </div>
  `);
}

function renderWageCalculator() {
  renderMain(`
    <h2 class="view-title">Wage Calculator</h2>
    <div class="card">
      <div class="empty-state">
        <p>No wage data loaded. Import from CSV to get started.</p>
        <button class="btn btn-primary" style="margin-top: var(--spacing-md)">Import CSV</button>
      </div>
    </div>
  `);
}

function renderAuditLog() {
  renderMain(`
    <h2 class="view-title">Audit Log</h2>
    <div class="card">
      <div class="empty-state">
        <p>No audit events recorded yet.</p>
      </div>
    </div>
  `);
}

// --- Init ---

async function init() {
  await openDatabase();
  window.addEventListener('hashchange', handleRoute);
  handleRoute();
}

init();
