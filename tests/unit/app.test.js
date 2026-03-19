/**
 * Unit tests for app.js — router and navigation sidebar.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock all view modules so the router doesn't trigger real renders with DB calls
const mockRender = () => vi.fn((container) => {
  container.textContent = 'rendered';
});

vi.mock('../../src/cost-codes.js', () => ({ renderCostCodes: mockRender() }));
vi.mock('../../src/material-codes.js', () => ({
  renderMaterialCodes: mockRender(),
  loadSampleMaterialCodes: vi.fn(),
}));
vi.mock('../../src/wage-rates.js', () => ({
  renderWageRates: mockRender(),
  loadSampleWageRates: vi.fn(),
}));
vi.mock('../../src/scope-definitions.js', () => ({
  renderScopeDefinitions: mockRender(),
  loadSampleScopeDefinitions: vi.fn(),
}));
vi.mock('../../src/calculation-templates.js', () => ({
  renderCalculationTemplates: mockRender(),
  loadSampleCalculationTemplates: vi.fn(),
}));
vi.mock('../../src/calculation-dependencies.js', () => ({
  renderCalculationDependencies: mockRender(),
}));
vi.mock('../../src/projects.js', () => ({
  renderProjects: mockRender(),
  renderProjectOverview: mockRender(),
  renderScopeSelection: mockRender(),
  renderStagePlaceholder: mockRender(),
}));
vi.mock('../../src/takeoff-import.js', () => ({ renderTakeoffImport: mockRender() }));
vi.mock('../../src/scope-configuration.js', () => ({ renderScopeConfiguration: mockRender() }));
vi.mock('../../src/line-item-views.js', () => ({
  renderMaterialLineItems: mockRender(),
  renderLaborLineItems: mockRender(),
  renderEquipmentLineItems: mockRender(),
}));
vi.mock('../../src/cost-budget.js', () => ({ renderCostBudget: mockRender() }));
vi.mock('../../src/revenue-budget.js', () => ({ renderRevenueBudget: mockRender() }));
vi.mock('../../src/overhead-profit.js', () => ({ renderOverheadProfit: mockRender() }));
vi.mock('../../src/dashboard.js', () => ({ renderDashboard: mockRender() }));
vi.mock('../../src/estimate-versions.js', () => ({ renderEstimateVersions: mockRender() }));
vi.mock('../../src/catalog-upgrade.js', () => ({ renderCatalogUpgrade: mockRender() }));
vi.mock('../../src/proposal.js', () => ({ renderProposal: mockRender() }));
vi.mock('../../src/change-orders.js', () => ({ renderChangeOrders: mockRender() }));
vi.mock('../../src/tasks.js', () => ({ renderTasks: mockRender() }));
vi.mock('../../src/review.js', () => ({ renderReview: mockRender() }));
vi.mock('../../src/audit-log.js', () => ({ renderAuditLog: mockRender() }));
vi.mock('../../src/estimate-templates.js', () => ({ renderEstimateTemplates: mockRender() }));
vi.mock('../../src/validation.js', () => ({ renderValidation: mockRender() }));
vi.mock('../../src/divisions.js', () => ({
  renderDivisions: mockRender(),
  loadSampleDivisions: vi.fn(),
}));
vi.mock('../../src/cost-categories.js', () => ({
  renderCostCategories: mockRender(),
  loadDefaultCostCategories: vi.fn(),
}));
vi.mock('../../src/workflow.js', () => ({
  loadProjectWorkflowStages: vi.fn(async () => []),
  buildWorkflowLayout: vi.fn((id, stages, active, content) => content),
  getActiveStageCode: vi.fn(() => null),
}));

// Import after mocks are set up
const { init } = await import('../../src/app.js');

function setupDOM() {
  document.body.innerHTML = `
    <nav id="sidebar"></nav>
    <main id="main-content"></main>
  `;
}

describe('app.js — sidebar navigation', () => {
  beforeEach(() => {
    setupDOM();
    window.location.hash = '#/';
    init();
  });

  it('renders sidebar with expected navigation links', () => {
    const links = document.querySelectorAll('.sidebar__link');
    const labels = Array.from(links).map((l) => l.textContent);

    // Key sidebar entries from the acceptance criteria
    expect(labels).toContain('Projects');
    expect(labels).toContain('Scope Definitions');
    expect(labels).toContain('Calculation Templates');
    expect(labels).toContain('Audit Log');
  });

  it('renders catalog section links', () => {
    const links = document.querySelectorAll('.sidebar__link');
    const labels = Array.from(links).map((l) => l.textContent);

    expect(labels).toContain('Cost Codes');
    expect(labels).toContain('Material Codes');
    expect(labels).toContain('Wage Calculator');
  });

  it('renders section group headers', () => {
    const sections = document.querySelectorAll('.sidebar__section');
    const labels = Array.from(sections).map((s) => s.textContent);

    expect(labels).toContain('Estimation');
    expect(labels).toContain('Catalogs');
    expect(labels).toContain('Tools');
  });

  it('includes Home link', () => {
    const links = document.querySelectorAll('.sidebar__link');
    const homeLink = Array.from(links).find((l) => l.textContent === 'Home');
    expect(homeLink).toBeTruthy();
    expect(homeLink.getAttribute('href')).toBe('#/');
  });
});

describe('app.js — router', () => {
  beforeEach(() => {
    setupDOM();
    window.location.hash = '#/';
    init();
  });

  it('resolves known routes without showing 404', () => {
    const knownPaths = [
      '#/projects',
      '#/scope-definitions',
      '#/calculation-templates',
      '#/cost-codes',
      '#/materials',
      '#/wages',
      '#/audit-log',
    ];

    for (const hash of knownPaths) {
      window.location.hash = hash;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      const main = document.getElementById('main-content');
      expect(main.textContent).not.toContain('Page not found');
    }
  });

  it('shows 404 / fallback for unknown routes', () => {
    window.location.hash = '#/nonexistent-page';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const main = document.getElementById('main-content');
    expect(main.textContent).toContain('Page not found');
  });

  it('renders home view for root hash', () => {
    window.location.hash = '#/';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const main = document.getElementById('main-content');
    // Home page contains the welcome heading
    expect(main.textContent).toContain('ExcelEstimates');
  });

  it('highlights active sidebar link on route change', () => {
    window.location.hash = '#/projects';
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    const links = document.querySelectorAll('.sidebar__link');
    const activeLinks = Array.from(links).filter((l) =>
      l.classList.contains('sidebar__link--active'),
    );
    expect(activeLinks.length).toBe(1);
    expect(activeLinks[0].textContent).toBe('Projects');
  });
});
