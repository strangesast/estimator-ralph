/**
 * UI helper utilities for rendering views.
 */

/**
 * Set innerHTML of the main content area.
 * @param {string} html
 */
export function renderMain(html) {
  const el = document.getElementById('main-content');
  if (el) el.innerHTML = html;
}

/**
 * Create an HTML table from an array of objects.
 * @param {Record<string, any>[]} rows
 * @param {string[]} columns - keys to display
 * @param {Record<string, string>} [headers] - optional display names for columns
 * @returns {string} HTML string
 */
export function buildTable(rows, columns, headers) {
  if (rows.length === 0) {
    return '<div class="empty-state">No data available.</div>';
  }
  const headerRow = columns
    .map((col) => `<th>${headers && headers[col] ? headers[col] : col}</th>`)
    .join('');
  const bodyRows = rows
    .map(
      (row) =>
        '<tr>' +
        columns.map((col) => `<td>${row[col] != null ? row[col] : ''}</td>`).join('') +
        '</tr>'
    )
    .join('');
  return `<table class="data-table"><thead><tr>${headerRow}</tr></thead><tbody>${bodyRows}</tbody></table>`;
}

/**
 * Escape HTML to prevent XSS.
 * @param {string} str
 * @returns {string}
 */
export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * Format a date string for display.
 * @param {string} isoString
 * @returns {string}
 */
export function formatDate(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
