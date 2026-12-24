/**
 * @fileoverview Figure export module entry point.
 *
 * This module is intentionally isolated from the render loop: it only touches
 * large arrays when the user requests an export (or preview, if enabled).
 *
 * @module ui/modules/figure-export
 */

import { initFigureExportUI } from './figure-export-ui.js';
import { createFigureExportEngine } from './figure-export-engine.js';

/**
 * Initialize the Figure Export UI + engine.
 *
 * @param {object} options
 * @param {import('../../../state/core/data-state.js').DataState} options.state
 * @param {object} options.viewer
 * @param {{ section?: HTMLElement|null; controls?: HTMLElement|null } | null} options.dom
 * @param {{planFor: Function}} options.pagaOverlay - the PAGA graph's controls: what a figure draws of the graph
 * @param {() => Promise<void>} options.vectorFieldDrawn - once the vector field's draw under way has ended
 * @param {() => void} options.settleSmoke - build the smoke cloud on screen again now when what it is made of changed
 * @param {import('../../../../data/data-source-manager.js').DataSourceManager | null} [options.dataSourceManager]
 * @param {() => string|null} [options.shownDatasetName] - the name the Dataset
 *   box shows: a figure's title and file name
 */
export function initFigureExport({ state, viewer, dom, pagaOverlay, vectorFieldDrawn, settleSmoke, dataSourceManager = null, shownDatasetName = () => null, openFigurePage }) {
  const container = dom?.controls || null;
  if (!container) return {};

  const engine = createFigureExportEngine({ state, viewer, pagaOverlay, vectorFieldDrawn, settleSmoke, dataSourceManager, shownDatasetName });
  const ui = initFigureExportUI({ state, viewer, container, engine, shownDatasetName, openFigurePage });

  // `renderFigure`: the same figure, returned instead of downloaded (a
  // picture an agent reads, `app/reads/views.js`).
  return { ...ui, exportFigure: engine.exportFigure, renderFigure: engine.renderFigure };
}

