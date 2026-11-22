/**
 * @fileoverview The names of the places in the sidebar that a message sends
 * someone to: its panels and the blocks in them, as their headings write
 * them.
 *
 * A message names a place from here, never in words of its own, and
 * `tests/ui-place-names-contract.test.mjs` holds every name to its heading
 * in `index.html` (a panel's `<summary>`, a block's `.section-title`), so a
 * renamed heading cannot leave a message naming what is no longer there.
 * A place the page builds itself (the legend's Visible range) takes its
 * heading from here too.
 *
 * @module words/place-names
 */

/**
 * @param {string} name - The heading's text
 * @param {{panel?: string, heading?: string}} where - `panel`: the id of the
 *   panel's `<details>`; `heading`: the id of a block's heading
 */
function place(name, where) {
  return Object.freeze({ name, ...where });
}

export const PLACES = Object.freeze({
  // Panels.
  session: place('Session', { panel: 'session-section' }),
  state: place('State', { panel: 'state-section' }),
  visualization: place('Visualization', { panel: 'visualization-section' }),
  navigation: place('Navigation', { panel: 'navigation-section' }),
  compareViews: place('Compare views', { panel: 'compare-views-section' }),
  coloringFiltering: place('Coloring & filtering', { panel: 'coloring-filtering-section' }),
  highlighting: place('Highlighting', { panel: 'highlighted-cells-section' }),
  benchmark: place('Benchmark', { panel: 'benchmark-section' }),
  analysis: place('Analysis', { panel: 'page-analysis-section' }),
  // Blocks of the Session panel.
  dataset: place('Dataset', { heading: 'dataset-facts-title' }),
  openData: place('Open data', { heading: 'open-data-title' }),
  myDatasets: place('My datasets', { heading: 'my-datasets-title' }),
  stored: place('Stored', { heading: 'kept-stores-title' }),
  subsampling: place('Subsampling', { heading: 'reading-title' }),
  dataMapping: place('Data mapping', { heading: 'data-mapping-title' }),
  // Blocks of the State panel.
  sessionFile: place('Session', { heading: 'session-state-title' }),
  history: place('History', { heading: 'history-title' }),
  // The Agents panel and its block.
  agents: place('Agents', { panel: 'agents-section' }),
  agentConnect: place('Claude and ChatGPT', { heading: 'agent-connect-title' }),
  // Blocks of the Visualization panel.
  performance: place('Performance', { heading: 'renderer-settings-title' }),
  vectorField: place('Vector field', { heading: 'vector-field-title' }),
  // Places the page builds itself, headed with these names: the legend's
  // range of a continuous field (`legend-renderer.js`), the community
  // annotation panel's columns (`community-annotation/controls-panel.js`),
  // Data mapping's expression transform (`data-mapping/expression-values.js`).
  // The Analysis panel's Compute section, its row of embeddings and its row
  // of what was computed (`analysis/options/analysis-rows.js`; the row's
  // title is its method family's, `compute/methods/define-method.js`).
  compute: place('Compute', {}),
  embeddingsRow: place('Neighbors and embeddings', {}),
  computed: place('Computed', {}),
  visibleRange: place('Visible range', {}),
  expressionValues: place('Expression values', {}),
  annotatedColumns: place('Annotated columns', {}),
});

/**
 * A path to a place, as `Session › Data mapping`.
 *
 * @param {...{name: string}} places - Outermost first
 * @returns {string}
 */
export function placePath(...places) {
  return places.map(entry => entry.name).join(' › ');
}
