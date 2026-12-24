/**
 * Export Components
 *
 * UI components for exporting analysis results:
 * - Export toolbar with PNG, SVG, PDF, CSV buttons
 * - The printed size a plot's file is saved at
 * - Expand button for popup view
 *
 * Both are built by the shared control kit, so they are the same buttons the
 * rest of the sidebar draws.
 */

import { createButton, createDecimalInput, createSelect, readDecimalInput, writeDecimalInput } from '../../../ui/components/controls.js';
import { keepsRefused, refuseEntry } from '../../../ui/core/focus-field.js';
import { FIGURE_EXPORT_DPIS } from '../../../exports/figure/session-settings.js';
import { onPlotFileSize, plotFileSize, setPlotFileSize } from '../../shared/plot-file-size.js';

// =============================================================================
// EXPORT TOOLBAR
// =============================================================================

/**
 * Create export toolbar - compact buttons (for inline use)
 * @param {Object} options
 * @param {Function} [options.onExportPNG] - Export PNG callback; without it there is no PNG button
 * @param {Function} [options.onExportSVG] - Export SVG callback; without it there is no SVG button
 * @param {Function} [options.onExportPDF] - Export PDF callback; without it there is no PDF button
 * @param {Function} [options.onExportCSV] - Export CSV callback; without it there is no CSV button
 * @returns {HTMLElement}
 */
export function createExportToolbar(options = {}) {
  const { onExportPNG, onExportSVG, onExportPDF, onExportCSV } = options;

  const container = document.createElement('div');
  container.className = 'analysis-export-toolbar';

  for (const [label, title, onClick] of [
    ['PNG', 'Download as PNG', onExportPNG],
    ['SVG', 'Download as SVG', onExportSVG],
    ['PDF', 'Download as PDF', onExportPDF],
    ['CSV', 'Download data as CSV', onExportCSV]
  ]) {
    if (!onClick) continue;
    container.appendChild(createButton({
      label,
      title,
      className: 'btn-compact',
      onClick
    }));
  }

  return container;
}

// =============================================================================
// PLOT FILE SIZE
// =============================================================================

/**
 * The size a plot's file is saved at (`shared/plot-file-size.js`):
 * "183 × 122 mm" and the PNG's resolution, on one line. A side that is not a
 * positive number is refused on its box, and the files keep the one before.
 *
 * @returns {{root: HTMLDivElement, stop: () => void}} `stop` ends its listening for the size set elsewhere
 */
export function createPlotFileSize() {
  const root = document.createElement('div');
  root.className = 'plot-file-size';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Printed size of the plot\'s file');

  const side = (key, name) => {
    const input = createDecimalInput({ value: plotFileSize()[key], ariaLabel: `${name} in mm`, title: `${name} of the file in mm; text prints at 5 to 7 pt at any size` });
    input.addEventListener('change', () => {
      const value = readDecimalInput(input);
      if (Number.isFinite(value) && value > 0) setPlotFileSize({ ...plotFileSize(), [key]: value });
      else refuseEntry(input, `The ${key} must be a number of mm over 0; the files keep ${plotFileSize()[key]} mm.`);
    });
    return input;
  };
  const unit = text => Object.assign(document.createElement('span'), { textContent: text });
  const width = side('width', 'Width');
  const height = side('height', 'Height');
  const dpi = createSelect({
    options: FIGURE_EXPORT_DPIS.map(value => ({ value: String(value), label: `${value} dpi`, selected: value === plotFileSize().dpi })),
    onChange: value => setPlotFileSize({ ...plotFileSize(), dpi: Number(value) }),
  });
  dpi.setAttribute('aria-label', 'Resolution of the PNG');
  dpi.title = 'Resolution of the PNG';
  for (const part of [width, unit('×'), height, unit('mm'), dpi]) root.appendChild(part);

  const stop = onPlotFileSize(size => {
    if (!keepsRefused(width, size.width)) writeDecimalInput(width, size.width);
    if (!keepsRefused(height, size.height)) writeDecimalInput(height, size.height);
    dpi.value = String(size.dpi);
  });
  return { root, stop };
}

// =============================================================================
// EXPAND BUTTON
// =============================================================================

/**
 * Create the button that opens the analysis in its expanded window.
 * @param {Function} onClick - Click handler
 * @returns {HTMLButtonElement}
 */
export function createExpandButton(onClick) {
  return createButton({
    label: 'Expand',
    title: 'Open in a larger window with more options',
    className: 'analysis-expand-btn',
    onClick
  });
}
