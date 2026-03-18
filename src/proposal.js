/**
 * Proposal module.
 * Implements 'Proposal' sheet: 199 rows × 85 columns, 138 formulas, 84 cross-refs.
 *
 * Pulls from all upstream cost data to generate a client-facing proposal.
 * Provides a formatted, printable proposal view.
 *
 * Stored in the 'estimates' IndexedDB store keyed by `proposal_{projectId}`.
 */

import {
  generateId,
  putRecord,
  getRecord,
  logAuditEvent,
} from './db.js';
import {
  createGraph,
  addNode,
  constantNode,
  arithmeticNode,
  compute,
  createCatalogCache,
  excelRound,
} from './engine.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} ProposalLineItem
 * @property {string} id
 * @property {number} rowIndex
 * @property {string} section
 * @property {string} scope
 * @property {string} division
 * @property {string} accountingCode
 * @property {string} description
 * @property {string} costType
 * @property {string} laborOrMaterial
 * @property {number} quantity
 * @property {string} unit
 * @property {number} unitPrice
 * @property {number} amount
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} equipmentCost
 * @property {number} otherCost
 * @property {number} subtotal
 * @property {number} markupPct
 * @property {number} markupAmount
 * @property {number} contingencyPct
 * @property {number} contingencyAmount
 * @property {number} overheadPct
 * @property {number} overheadAmount
 * @property {number} proposalPrice
 * @property {number} taxRate
 * @property {number} taxAmount
 * @property {number} totalWithTax
 * @property {string} notes
 * @property {string} exclusions
 * @property {string} inclusions
 * @property {string} areaDesignation1
 * @property {string} areaDesignation2
 * @property {string} areaDesignation3
 * @property {string} itemName
 * @property {number} divisionSubtotal
 * @property {number} divisionMarkup
 * @property {number} divisionTotal
 * @property {number} sectionSubtotal
 * @property {number} sectionTotal
 * @property {number} laborPct
 * @property {number} materialPct
 * @property {number} marginPct
 * @property {number} proposalRevenue
 * @property {number} proposalMargin
 */

/**
 * @typedef {Object} ProposalSectionSummary
 * @property {string} section
 * @property {number} subtotal
 * @property {number} markup
 * @property {number} contingency
 * @property {number} overhead
 * @property {number} total
 * @property {number} itemCount
 */

/**
 * @typedef {Object} ProposalDivisionSummary
 * @property {string} division
 * @property {number} laborCost
 * @property {number} materialCost
 * @property {number} subtotal
 * @property {number} proposalPrice
 * @property {number} marginPct
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const ESTIMATES_STORE = 'estimates';

/** All columns for Proposal. */
export const PROPOSAL_COLUMNS = [
  'rowIndex',
  'section',
  'scope',
  'division',
  'accountingCode',
  'description',
  'costType',
  'laborOrMaterial',
  'quantity',
  'unit',
  'unitPrice',
  'amount',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'subtotal',
  'markupPct',
  'markupAmount',
  'contingencyPct',
  'contingencyAmount',
  'overheadPct',
  'overheadAmount',
  'proposalPrice',
  'taxRate',
  'taxAmount',
  'totalWithTax',
  'notes',
  'exclusions',
  'inclusions',
  'areaDesignation1',
  'areaDesignation2',
  'areaDesignation3',
  'itemName',
  'divisionSubtotal',
  'divisionMarkup',
  'divisionTotal',
  'sectionSubtotal',
  'sectionTotal',
  'laborPct',
  'materialPct',
  'marginPct',
  'proposalRevenue',
  'proposalMargin',
];

/** Key columns shown by default. */
export const PROPOSAL_KEY_COLUMNS = [
  'rowIndex',
  'section',
  'division',
  'description',
  'quantity',
  'unit',
  'unitPrice',
  'amount',
  'proposalPrice',
  'notes',
];

/** Display headers. */
export const PROPOSAL_HEADERS = {
  rowIndex: '#',
  section: 'Section',
  scope: 'Scope',
  division: 'Division',
  accountingCode: 'Acct Code',
  description: 'Description',
  costType: 'Cost Type',
  laborOrMaterial: 'Labor/Material',
  quantity: 'Quantity',
  unit: 'Unit',
  unitPrice: 'Unit Price',
  amount: 'Amount',
  laborCost: 'Labor Cost',
  materialCost: 'Material Cost',
  equipmentCost: 'Equipment Cost',
  otherCost: 'Other Cost',
  subtotal: 'Subtotal',
  markupPct: 'Markup %',
  markupAmount: 'Markup $',
  contingencyPct: 'Contingency %',
  contingencyAmount: 'Contingency $',
  overheadPct: 'Overhead %',
  overheadAmount: 'Overhead $',
  proposalPrice: 'Proposal Price',
  taxRate: 'Tax Rate',
  taxAmount: 'Tax $',
  totalWithTax: 'Total w/ Tax',
  notes: 'Notes',
  exclusions: 'Exclusions',
  inclusions: 'Inclusions',
  areaDesignation1: 'Area Desig 1',
  areaDesignation2: 'Area Desig 2',
  areaDesignation3: 'Area Desig 3',
  itemName: 'Item Name',
  divisionSubtotal: 'Div Subtotal',
  divisionMarkup: 'Div Markup',
  divisionTotal: 'Div Total',
  sectionSubtotal: 'Section Subtotal',
  sectionTotal: 'Section Total',
  laborPct: 'Labor %',
  materialPct: 'Material %',
  marginPct: 'Margin %',
  proposalRevenue: 'Revenue',
  proposalMargin: 'Margin',
};

/** Numeric columns for formatting. */
const NUMERIC_COLUMNS = new Set([
  'quantity',
  'unitPrice',
  'amount',
  'laborCost',
  'materialCost',
  'equipmentCost',
  'otherCost',
  'subtotal',
  'markupPct',
  'markupAmount',
  'contingencyPct',
  'contingencyAmount',
  'overheadPct',
  'overheadAmount',
  'proposalPrice',
  'taxRate',
  'taxAmount',
  'totalWithTax',
  'divisionSubtotal',
  'divisionMarkup',
  'divisionTotal',
  'sectionSubtotal',
  'sectionTotal',
  'laborPct',
  'materialPct',
  'marginPct',
  'proposalRevenue',
  'proposalMargin',
]);

/** Percentage columns for display. */
const PCT_COLUMNS = new Set([
  'markupPct',
  'contingencyPct',
  'overheadPct',
  'taxRate',
  'laborPct',
  'materialPct',
  'marginPct',
]);

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * @param {string} projectId
 * @returns {string}
 */
function storeKey(projectId) {
  return `proposal_${projectId}`;
}

/**
 * @param {any} val
 * @returns {number}
 */
function num(val) {
  const n = parseFloat(String(val));
  return isNaN(n) ? 0 : n;
}

/**
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return excelRound(value, 2);
}

/**
 * Classify a scope/division into a proposal section.
 * Groups related items for the client-facing view.
 * @param {string} division
 * @param {string} costType
 * @param {Array<Record<string, any>>} [scopeTypes]
 * @returns {string}
 */
function classifySection(division, costType, scopeTypes) {
  // Use configurer's classifyCostType when scopeTypes are available (data-driven)
  try {
    // Dynamic import would be async, so we use inline logic with fallback
    if (scopeTypes && scopeTypes.length > 0) {
      const ct = (costType || '').toUpperCase().trim();
      const match = scopeTypes.find((/** @type {Record<string, any>} */ s) => (s.code || '').toUpperCase() === ct);
      if (match) return match.name;
    }
  } catch (_e) { /* fallback */ }
  const ct = costType.toUpperCase();
  if (ct === 'LABOR' || ct === 'PRODUCTION QUANTITY') return 'Labor';
  if (ct === 'MATERIAL') return 'Materials';
  if (ct === 'EQUIPMENT') return 'Equipment';
  if (ct === 'TRAVEL') return 'Travel';
  if (division) return division;
  return 'Other';
}

// ─── Computation ────────────────────────────────────────────────────────────

/**
 * Build proposal line items from upstream data.
 *
 * Pulls from: FP Estimate (primary), Cost Budget, Revenue Budget, scopes, project info.
 * Consolidates line items into a client-facing proposal format.
 *
 * @param {Record<string, any>[]} fpRows - FP Estimate rows
 * @param {Record<string, any>[]} costBudgetRows - Cost Budget accumulation rows
 * @param {Record<string, any>[]} revenueBudgetRows - Revenue Budget rows
 * @param {Record<string, any>[]} scopeRows - Scopes data
 * @param {{ markupPct?: number, contingencyPct?: number, overheadPct?: number, taxRate?: number }} [options]
 * @returns {ProposalLineItem[]}
 */
export function computeProposal(fpRows, costBudgetRows, revenueBudgetRows, scopeRows, options = {}) {
  const markupPct = options.markupPct != null ? num(options.markupPct) : 15;
  const contingencyPct = options.contingencyPct != null ? num(options.contingencyPct) : 5;
  const overheadPct = options.overheadPct != null ? num(options.overheadPct) : 8;
  const taxRate = options.taxRate != null ? num(options.taxRate) : 0;

  // Build scope lookup for inclusions/exclusions
  /** @type {Map<string, Record<string, any>>} */
  const scopeMap = new Map();
  for (const s of scopeRows) {
    if (s.scopeCode) scopeMap.set(String(s.scopeCode).trim(), s);
  }

  // Build revenue budget lookup by division
  /** @type {Map<string, Record<string, any>>} */
  const revBudgetMap = new Map();
  for (const rb of revenueBudgetRows) {
    const div = String(rb.division || '').trim();
    if (div) revBudgetMap.set(div, rb);
  }

  // Build cost budget lookup by division for cross-ref
  /** @type {Map<string, { laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, totalCost: number }>} */
  const cbDivMap = new Map();
  for (const cb of costBudgetRows) {
    const div = String(cb.division || '').trim();
    if (!div) continue;
    if (!cbDivMap.has(div)) {
      cbDivMap.set(div, { laborCost: 0, materialCost: 0, equipmentCost: 0, otherCost: 0, totalCost: 0 });
    }
    const entry = /** @type {{ laborCost: number, materialCost: number, equipmentCost: number, otherCost: number, totalCost: number }} */ (cbDivMap.get(div));
    entry.laborCost += num(cb.laborCost);
    entry.materialCost += num(cb.materialCost);
    entry.equipmentCost += num(cb.equipmentCost);
    entry.otherCost += num(cb.otherCost);
    entry.totalCost += num(cb.totalCost);
  }

  /** @type {ProposalLineItem[]} */
  const rows = [];

  for (let i = 0; i < fpRows.length; i++) {
    const fp = fpRows[i];
    const scope = String(fp.scope || '').trim();
    const division = String(fp.division || '').trim();
    const costType = String(fp.costType || '');
    const lm = String(fp.laborOrMaterial || '').toUpperCase();

    const section = classifySection(division, costType);

    const quantity = num(fp.takeoffQuantity);
    const unitPrice = num(fp.unitCost);
    const amount = round2(quantity * unitPrice);

    const laborCost = num(fp.laborCost);
    const materialCost = num(fp.materialCost);
    const equipmentCost = lm !== 'LABOR' && lm !== 'MATERIAL' && costType.toUpperCase() === 'EQUIPMENT' ? num(fp.extendedCost) : 0;
    const otherCost = lm !== 'LABOR' && lm !== 'MATERIAL' && costType.toUpperCase() !== 'EQUIPMENT' ? num(fp.extendedCost) : 0;
    const subtotal = round2(laborCost + materialCost + equipmentCost + otherCost);

    // Markup, contingency, overhead
    const lineMarkupPct = num(fp.markupPct) || markupPct;
    const markupAmount = round2(subtotal * lineMarkupPct / 100);
    const lineContingencyPct = num(fp.contingencyPct) || contingencyPct;
    const contingencyAmount = round2((subtotal + markupAmount) * lineContingencyPct / 100);
    const lineOverheadPct = num(fp.overheadPct) || overheadPct;
    const overheadAmount = round2(subtotal * lineOverheadPct / 100);

    // Proposal price
    const proposalPrice = round2(subtotal + markupAmount + contingencyAmount + overheadAmount);

    // Tax
    const taxAmount = round2(proposalPrice * taxRate / 100);
    const totalWithTax = round2(proposalPrice + taxAmount);

    // Revenue/margin from revenue budget cross-ref
    const revEntry = revBudgetMap.get(division);
    const revMultiplier = revEntry ? num(revEntry.totalRevenue) / Math.max(num(revEntry.totalCost), 1) : 1;
    const proposalRevenue = round2(subtotal * Math.max(revMultiplier, 1));
    const proposalMargin = round2(proposalRevenue - subtotal);
    const marginPct = proposalRevenue > 0 ? round2((proposalMargin / proposalRevenue) * 100) : 0;

    // Scope metadata
    const scopeEntry = scopeMap.get(scope);
    const inclusions = scopeEntry ? String(scopeEntry.inclusions || scopeEntry.description || '') : '';
    const exclusions = scopeEntry ? String(scopeEntry.exclusions || '') : '';

    rows.push({
      id: generateId(),
      rowIndex: rows.length + 1,
      section,
      scope,
      division,
      accountingCode: String(fp.accountingCode || ''),
      description: String(fp.description || fp.itemName || ''),
      costType,
      laborOrMaterial: String(fp.laborOrMaterial || ''),
      quantity: round2(quantity),
      unit: String(fp.purchaseUnit || ''),
      unitPrice: round2(unitPrice),
      amount: round2(amount),
      laborCost: round2(laborCost),
      materialCost: round2(materialCost),
      equipmentCost: round2(equipmentCost),
      otherCost: round2(otherCost),
      subtotal,
      markupPct: round2(lineMarkupPct),
      markupAmount,
      contingencyPct: round2(lineContingencyPct),
      contingencyAmount,
      overheadPct: round2(lineOverheadPct),
      overheadAmount,
      proposalPrice,
      taxRate: round2(taxRate),
      taxAmount,
      totalWithTax,
      notes: String(fp.notes || fp.proposalNotes || ''),
      exclusions,
      inclusions,
      areaDesignation1: String(fp.areaDesignation1 || ''),
      areaDesignation2: String(fp.areaDesignation2 || ''),
      areaDesignation3: String(fp.areaDesignation3 || ''),
      itemName: String(fp.itemName || ''),
      // Aggregates — computed after loop
      divisionSubtotal: 0,
      divisionMarkup: 0,
      divisionTotal: 0,
      sectionSubtotal: 0,
      sectionTotal: 0,
      laborPct: 0,
      materialPct: 0,
      marginPct,
      proposalRevenue,
      proposalMargin,
    });
  }

  // Compute division-level and section-level aggregates
  /** @type {Map<string, { subtotal: number, markup: number, total: number }>} */
  const divAgg = new Map();
  /** @type {Map<string, { subtotal: number, total: number }>} */
  const secAgg = new Map();

  let grandSubtotal = 0;
  let grandLabor = 0;
  let grandMaterial = 0;

  for (const row of rows) {
    const dk = row.division || 'Unassigned';
    if (!divAgg.has(dk)) divAgg.set(dk, { subtotal: 0, markup: 0, total: 0 });
    const da = /** @type {{ subtotal: number, markup: number, total: number }} */ (divAgg.get(dk));
    da.subtotal += row.subtotal;
    da.markup += row.markupAmount;
    da.total += row.proposalPrice;

    const sk = row.section || 'Other';
    if (!secAgg.has(sk)) secAgg.set(sk, { subtotal: 0, total: 0 });
    const sa = /** @type {{ subtotal: number, total: number }} */ (secAgg.get(sk));
    sa.subtotal += row.subtotal;
    sa.total += row.proposalPrice;

    grandSubtotal += row.subtotal;
    grandLabor += row.laborCost;
    grandMaterial += row.materialCost;
  }

  for (const row of rows) {
    const dk = row.division || 'Unassigned';
    const sk = row.section || 'Other';
    const da = /** @type {{ subtotal: number, markup: number, total: number }} */ (divAgg.get(dk));
    const sa = /** @type {{ subtotal: number, total: number }} */ (secAgg.get(sk));

    row.divisionSubtotal = round2(da.subtotal);
    row.divisionMarkup = round2(da.markup);
    row.divisionTotal = round2(da.total);
    row.sectionSubtotal = round2(sa.subtotal);
    row.sectionTotal = round2(sa.total);

    row.laborPct = grandSubtotal > 0 ? round2((row.laborCost / grandSubtotal) * 100) : 0;
    row.materialPct = grandSubtotal > 0 ? round2((row.materialCost / grandSubtotal) * 100) : 0;
  }

  return rows;
}

// ─── Graph-based computation ────────────────────────────────────────────────

/**
 * Compute with dependency graph for formula traceability.
 *
 * @param {Record<string, any>[]} fpRows
 * @param {Record<string, any>[]} costBudgetRows
 * @param {Record<string, any>[]} revenueBudgetRows
 * @param {Record<string, any>[]} scopeRows
 * @param {{ markupPct?: number, contingencyPct?: number, overheadPct?: number, taxRate?: number }} [options]
 * @returns {{ rows: ProposalLineItem[], graphValues: Record<string, any> }}
 */
export function computeWithGraph(fpRows, costBudgetRows, revenueBudgetRows, scopeRows, options = {}) {
  const rows = computeProposal(fpRows, costBudgetRows, revenueBudgetRows, scopeRows, options);

  const graph = createGraph();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prefix = `prop.${i}`;

    addNode(graph, constantNode(`${prefix}.subtotal`, row.subtotal));
    addNode(graph, constantNode(`${prefix}.markupPct`, row.markupPct));
    addNode(graph, constantNode(`${prefix}.contingencyPct`, row.contingencyPct));
    addNode(graph, constantNode(`${prefix}.overheadPct`, row.overheadPct));
    addNode(graph, constantNode(`${prefix}.taxRate`, row.taxRate));

    addNode(graph, arithmeticNode(
      `${prefix}.markupAmount`,
      [`${prefix}.subtotal`, `${prefix}.markupPct`],
      (v) => round2(num(v[`${prefix}.subtotal`]) * num(v[`${prefix}.markupPct`]) / 100),
      'subtotal × markupPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.contingencyAmount`,
      [`${prefix}.subtotal`, `${prefix}.markupAmount`, `${prefix}.contingencyPct`],
      (v) => round2((num(v[`${prefix}.subtotal`]) + num(v[`${prefix}.markupAmount`])) * num(v[`${prefix}.contingencyPct`]) / 100),
      '(subtotal + markup) × contingencyPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.overheadAmount`,
      [`${prefix}.subtotal`, `${prefix}.overheadPct`],
      (v) => round2(num(v[`${prefix}.subtotal`]) * num(v[`${prefix}.overheadPct`]) / 100),
      'subtotal × overheadPct / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.proposalPrice`,
      [`${prefix}.subtotal`, `${prefix}.markupAmount`, `${prefix}.contingencyAmount`, `${prefix}.overheadAmount`],
      (v) => round2(
        num(v[`${prefix}.subtotal`]) +
        num(v[`${prefix}.markupAmount`]) +
        num(v[`${prefix}.contingencyAmount`]) +
        num(v[`${prefix}.overheadAmount`])
      ),
      'subtotal + markup + contingency + overhead'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.taxAmount`,
      [`${prefix}.proposalPrice`, `${prefix}.taxRate`],
      (v) => round2(num(v[`${prefix}.proposalPrice`]) * num(v[`${prefix}.taxRate`]) / 100),
      'proposalPrice × taxRate / 100'
    ));

    addNode(graph, arithmeticNode(
      `${prefix}.totalWithTax`,
      [`${prefix}.proposalPrice`, `${prefix}.taxAmount`],
      (v) => round2(num(v[`${prefix}.proposalPrice`]) + num(v[`${prefix}.taxAmount`])),
      'proposalPrice + taxAmount'
    ));
  }

  const catalogCache = createCatalogCache();
  const result = compute({}, {}, graph, catalogCache);

  return { rows, graphValues: result.values };
}

// ─── Formula Info ───────────────────────────────────────────────────────────

/**
 * Get formula info for a proposal field.
 *
 * @param {number} rowIdx
 * @param {string} field
 * @returns {{ formula: string, sources: string[], type: string }}
 */
export function getProposalFormulaInfo(rowIdx, field) {
  switch (field) {
    case 'amount':
      return { formula: 'quantity × unitPrice', sources: ['FP Estimate'], type: 'arithmetic' };
    case 'subtotal':
      return { formula: 'laborCost + materialCost + equipmentCost + otherCost', sources: ['FP Estimate', 'Cost Budget'], type: 'arithmetic' };
    case 'markupAmount':
      return { formula: 'subtotal × markupPct / 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'contingencyAmount':
      return { formula: '(subtotal + markupAmount) × contingencyPct / 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'overheadAmount':
      return { formula: 'subtotal × overheadPct / 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'proposalPrice':
      return { formula: 'subtotal + markupAmount + contingencyAmount + overheadAmount', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'taxAmount':
      return { formula: 'proposalPrice × taxRate / 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'totalWithTax':
      return { formula: 'proposalPrice + taxAmount', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'proposalRevenue':
      return { formula: 'subtotal × revenueMultiplier (from Revenue Budget by division)', sources: ['Revenue Budget'], type: 'xlookup' };
    case 'proposalMargin':
      return { formula: 'proposalRevenue - subtotal', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'marginPct':
      return { formula: '(proposalMargin / proposalRevenue) × 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'divisionSubtotal':
    case 'divisionMarkup':
    case 'divisionTotal':
      return { formula: `SUMIFS(${field.replace('division', '')}, division=thisDivision)`, sources: ['Proposal (self)'], type: 'sumifs' };
    case 'sectionSubtotal':
    case 'sectionTotal':
      return { formula: `SUMIFS(${field.replace('section', '')}, section=thisSection)`, sources: ['Proposal (self)'], type: 'sumifs' };
    case 'laborPct':
      return { formula: 'laborCost / grandSubtotal × 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    case 'materialPct':
      return { formula: 'materialCost / grandSubtotal × 100', sources: ['Proposal (self)'], type: 'arithmetic' };
    default:
      return { formula: `From FP Estimate[${field}]`, sources: ['FP Estimate'], type: 'reference' };
  }
}

// ─── Summary ────────────────────────────────────────────────────────────────

/**
 * Get summary totals from proposal data.
 * @param {ProposalLineItem[]} rows
 * @returns {{ totalSubtotal: number, totalMarkup: number, totalContingency: number, totalOverhead: number, totalProposalPrice: number, totalTax: number, grandTotal: number, totalLaborCost: number, totalMaterialCost: number, totalEquipmentCost: number, totalOtherCost: number, totalRevenue: number, totalMargin: number, marginPct: number, rowCount: number, sectionCount: number, divisionCount: number }}
 */
export function getSummary(rows) {
  let totalSubtotal = 0;
  let totalMarkup = 0;
  let totalContingency = 0;
  let totalOverhead = 0;
  let totalProposalPrice = 0;
  let totalTax = 0;
  let grandTotal = 0;
  let totalLaborCost = 0;
  let totalMaterialCost = 0;
  let totalEquipmentCost = 0;
  let totalOtherCost = 0;
  let totalRevenue = 0;
  let totalMargin = 0;
  const sections = new Set();
  const divisions = new Set();

  for (const row of rows) {
    totalSubtotal += row.subtotal;
    totalMarkup += row.markupAmount;
    totalContingency += row.contingencyAmount;
    totalOverhead += row.overheadAmount;
    totalProposalPrice += row.proposalPrice;
    totalTax += row.taxAmount;
    grandTotal += row.totalWithTax;
    totalLaborCost += row.laborCost;
    totalMaterialCost += row.materialCost;
    totalEquipmentCost += row.equipmentCost;
    totalOtherCost += row.otherCost;
    totalRevenue += row.proposalRevenue;
    totalMargin += row.proposalMargin;
    if (row.section) sections.add(row.section);
    if (row.division) divisions.add(row.division);
  }

  const marginPct = totalRevenue > 0 ? round2((totalMargin / totalRevenue) * 100) : 0;

  return {
    totalSubtotal: round2(totalSubtotal),
    totalMarkup: round2(totalMarkup),
    totalContingency: round2(totalContingency),
    totalOverhead: round2(totalOverhead),
    totalProposalPrice: round2(totalProposalPrice),
    totalTax: round2(totalTax),
    grandTotal: round2(grandTotal),
    totalLaborCost: round2(totalLaborCost),
    totalMaterialCost: round2(totalMaterialCost),
    totalEquipmentCost: round2(totalEquipmentCost),
    totalOtherCost: round2(totalOtherCost),
    totalRevenue: round2(totalRevenue),
    totalMargin: round2(totalMargin),
    marginPct,
    rowCount: rows.length,
    sectionCount: sections.size,
    divisionCount: divisions.size,
  };
}

/**
 * Get summary by section (for proposal sections).
 * @param {ProposalLineItem[]} rows
 * @returns {ProposalSectionSummary[]}
 */
export function getSectionSummary(rows) {
  /** @type {Map<string, { subtotal: number, markup: number, contingency: number, overhead: number, total: number, itemCount: number }>} */
  const secMap = new Map();

  for (const row of rows) {
    const sec = row.section || 'Other';
    if (!secMap.has(sec)) secMap.set(sec, { subtotal: 0, markup: 0, contingency: 0, overhead: 0, total: 0, itemCount: 0 });
    const entry = /** @type {{ subtotal: number, markup: number, contingency: number, overhead: number, total: number, itemCount: number }} */ (secMap.get(sec));
    entry.subtotal += row.subtotal;
    entry.markup += row.markupAmount;
    entry.contingency += row.contingencyAmount;
    entry.overhead += row.overheadAmount;
    entry.total += row.proposalPrice;
    entry.itemCount += 1;
  }

  return Array.from(secMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([section, entry]) => ({
      section,
      subtotal: round2(entry.subtotal),
      markup: round2(entry.markup),
      contingency: round2(entry.contingency),
      overhead: round2(entry.overhead),
      total: round2(entry.total),
      itemCount: entry.itemCount,
    }));
}

/**
 * Get summary by division.
 * @param {ProposalLineItem[]} rows
 * @returns {ProposalDivisionSummary[]}
 */
export function getDivisionSummary(rows) {
  /** @type {Map<string, { laborCost: number, materialCost: number, subtotal: number, proposalPrice: number, revenue: number }>} */
  const divMap = new Map();

  for (const row of rows) {
    const div = row.division || 'Unassigned';
    if (!divMap.has(div)) divMap.set(div, { laborCost: 0, materialCost: 0, subtotal: 0, proposalPrice: 0, revenue: 0 });
    const entry = /** @type {{ laborCost: number, materialCost: number, subtotal: number, proposalPrice: number, revenue: number }} */ (divMap.get(div));
    entry.laborCost += row.laborCost;
    entry.materialCost += row.materialCost;
    entry.subtotal += row.subtotal;
    entry.proposalPrice += row.proposalPrice;
    entry.revenue += row.proposalRevenue;
  }

  return Array.from(divMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([division, entry]) => ({
      division,
      laborCost: round2(entry.laborCost),
      materialCost: round2(entry.materialCost),
      subtotal: round2(entry.subtotal),
      proposalPrice: round2(entry.proposalPrice),
      marginPct: entry.revenue > 0 ? round2(((entry.revenue - entry.subtotal) / entry.revenue) * 100) : 0,
    }));
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Get proposal data for a project.
 * @param {string} projectId
 * @returns {Promise<ProposalLineItem[]>}
 */
export async function getProposalData(projectId) {
  const record = await getRecord(ESTIMATES_STORE, storeKey(projectId));
  if (!record) return [];
  return /** @type {ProposalLineItem[]} */ (record.data || []);
}

/**
 * Get proposal metadata.
 * @param {string} projectId
 * @returns {Promise<Record<string, any>|undefined>}
 */
export async function getProposalMeta(projectId) {
  return getRecord(ESTIMATES_STORE, storeKey(projectId));
}

/**
 * Compute and save proposal for a project.
 *
 * @param {string} projectId
 * @param {Record<string, any>[]} fpRows
 * @param {Record<string, any>[]} costBudgetRows
 * @param {Record<string, any>[]} revenueBudgetRows
 * @param {Record<string, any>[]} scopeRows
 * @param {{ markupPct?: number, contingencyPct?: number, overheadPct?: number, taxRate?: number }} [options]
 * @param {string} [author]
 * @returns {Promise<ProposalLineItem[]>}
 */
export async function computeAndSave(projectId, fpRows, costBudgetRows, revenueBudgetRows, scopeRows, options = {}, author = 'system') {
  const { rows } = computeWithGraph(fpRows, costBudgetRows, revenueBudgetRows, scopeRows, options);

  /** @type {Record<string, any>} */
  const record = {
    id: storeKey(projectId),
    projectId,
    type: 'proposal',
    data: rows,
    version: generateId(),
    timestamp: new Date().toISOString(),
    rowCount: rows.length,
    author,
    changeSummary: `Proposal: ${rows.length} line items from FP Estimate data`,
  };

  await putRecord(ESTIMATES_STORE, record);
  await logAuditEvent(
    'compute_proposal',
    'project',
    projectId,
    record.version,
    author,
    { changeSummary: record.changeSummary, rowCount: rows.length }
  );

  return rows;
}

/**
 * Check if a column is numeric (for formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isNumeric(col) {
  return NUMERIC_COLUMNS.has(col);
}

/**
 * Check if a column is a percentage (for display formatting).
 * @param {string} col
 * @returns {boolean}
 */
export function isPctColumn(col) {
  return PCT_COLUMNS.has(col);
}
