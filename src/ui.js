/**
 * UI helper utilities for ExcelEstimates.
 * DOM creation, rendering helpers, and common UI patterns.
 */

/**
 * Create a DOM element with attributes and children.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param  {...(string|Node)} children
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);

  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'className') {
      element.className = value;
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(element.style, value);
    } else if (key.startsWith('on') && typeof value === 'function') {
      element.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'dataset' && typeof value === 'object') {
      Object.assign(element.dataset, value);
    } else {
      element.setAttribute(key, value);
    }
  }

  for (const child of children) {
    if (typeof child === 'string') {
      element.appendChild(document.createTextNode(child));
    } else if (child instanceof Node) {
      element.appendChild(child);
    }
  }

  return element;
}

/**
 * Render a page header with title and description.
 * @param {string} title
 * @param {string} description
 * @returns {HTMLElement}
 */
export function pageHeader(title, description) {
  return el('div', { className: 'page-header' },
    el('h1', { className: 'page-header__title' }, title),
    el('p', { className: 'page-header__description' }, description),
  );
}

/**
 * Render an empty state message with optional action.
 * @param {string} title
 * @param {string} description
 * @param {HTMLElement} [action]
 * @returns {HTMLElement}
 */
export function emptyState(title, description, action) {
  const container = el('div', { className: 'empty-state card' },
    el('h2', { className: 'empty-state__title' }, title),
    el('p', { className: 'empty-state__description' }, description),
  );
  if (action) container.appendChild(action);
  return container;
}

/**
 * Generate a unique ID.
 * @param {string} [prefix]
 * @returns {string}
 */
export function uid(prefix = '') {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  return prefix ? `${prefix}_${id}` : id;
}

/**
 * Format a number as currency.
 * @param {number} value
 * @returns {string}
 */
export function formatCurrency(value) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(value);
}

/**
 * Format a number with commas and optional decimal places.
 * @param {number} value
 * @param {number} [decimals=2]
 * @returns {string}
 */
export function formatNumber(value, decimals = 2) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}
