/**
 * @fileoverview The provenance record embedded into every exported figure.
 *
 * WHY THIS IS SHARED:
 * A figure's provenance is a scientific claim: it tells a reader which view,
 * which color field, and which filters produced what they are looking at. A
 * multi-panel figure makes that claim once for the whole file, so the record
 * must describe *every* panel. Describing only the active view attributes one
 * panel's field and filters to all of them — a false statement in a published
 * figure.
 *
 * SVG (RDF/Dublin Core) and PNG (iTXt) are served by one builder, so the
 * description a reader finds in an SVG is byte-identical to the one in the
 * PNG of the same export.
 *
 * @module ui/modules/figure-export/utils/figure-provenance
 */

import { panelLetter } from './panel-label.js';
import { formatCount, formatCountOf, formatPercent } from '../../../../../utils/format-units.js';
import { edgesDrawnText, pagaEdgesText } from '../../../../exports/figure/overlay-fidelity.js';
import { ContractError } from '../../../../../utils/errors.js';

/**
 * @typedef {object} ProvenanceView
 * @property {string} id
 * @property {string} label
 * @property {string|null} name - The name the view was given (`view.rename`), its panel's title
 * @property {string|null} fieldKey
 * @property {string|null} fieldKind
 * @property {string[]} filters
 * @property {string|null} vectorField - the vector field the panel draws as arrows, or null
 * @property {{name: string, groups: string, edges: string, threshold: number, nodes: number, drawnEdges: number}|null} paga -
 *   the PAGA graph the panel draws (`components/paga-figure.js` `pagaProvenance`), or null
 * @property {{drawn: number, visible: number|null, total: number}|null} edges - the connectivity edges the
 *   panel draws (`components/connectivity-figure.js` `edgesProvenance`), or null
 * @property {boolean} smoke - whether the panel shows the smoke cloud in place of its points
 * @property {number|null} tissueImage - how strong the image of the tissue is drawn under its cells, 0 to 1; null where none is
 */

/**
 * The placeholder DataState publishes when a view has no active filter. It is
 * a UI sentence, not a filter, so it never enters the provenance record.
 */
const NO_FILTER_PLACEHOLDER = /No filters active/i;

/**
 * Filter lines that actually describe a restriction.
 *
 * @param {unknown} filters
 * @returns {string[]}
 */
function meaningfulFilterLines(filters) {
  if (!Array.isArray(filters)) return [];
  return filters
    .filter((line) => typeof line === 'string' && line.length > 0)
    .filter((line) => !NO_FILTER_PLACEHOLDER.test(line));
}

/**
 * Read the exact per-view provenance records out of an export payload's meta.
 *
 * @param {any} meta
 * @returns {ProvenanceView[]}
 */
export function readProvenanceViews(meta) {
  const views = meta?.views;
  if (!Array.isArray(views) || views.length === 0) {
    throw new ContractError('figure-provenance-per-view',
      'Figure export metadata must publish one provenance record per exported view.'
    );
  }
  return views.map((view, index) => {
    const context = `Figure export provenance view ${index}`;
    if (
      view === null ||
      typeof view !== 'object' ||
      typeof view.id !== 'string' ||
      view.id.length === 0 ||
      typeof view.label !== 'string' ||
      view.label.length === 0 ||
      (view.name !== null && (typeof view.name !== 'string' || view.name.length === 0)) ||
      (view.fieldKey !== null && typeof view.fieldKey !== 'string') ||
      (view.fieldKind !== null && typeof view.fieldKind !== 'string') ||
      !Array.isArray(view.filters) ||
      view.filters.some((line) => typeof line !== 'string') ||
      (view.vectorField !== null && (typeof view.vectorField !== 'string' || view.vectorField.length === 0))
      || (view.paga !== null && !isPagaRecord(view.paga))
      || (view.edges !== null && !isEdgesRecord(view.edges))
      || typeof view.smoke !== 'boolean'
      || !(view.tissueImage === null || (view.tissueImage > 0 && view.tissueImage <= 1))
    ) {
      throw new ContractError('figure-provenance-incomplete', `${context} is incomplete.`);
    }
    return {
      id: view.id,
      label: view.label,
      name: view.name,
      fieldKey: view.fieldKey,
      fieldKind: view.fieldKind,
      filters: [...view.filters],
      vectorField: view.vectorField,
      paga: view.paga === null ? null : { ...view.paga },
      edges: view.edges === null ? null : { ...view.edges },
      smoke: view.smoke,
      tissueImage: view.tissueImage,
    };
  });
}

/** Whether `record` describes a panel's edges as `edgesProvenance` does. */
function isEdgesRecord(record) {
  return typeof record === 'object'
    && Number.isSafeInteger(record.drawn) && record.drawn > 0
    && (record.visible === null || (Number.isSafeInteger(record.visible) && record.visible >= record.drawn))
    && Number.isSafeInteger(record.total) && record.total >= record.drawn;
}

/** Whether `record` describes a PAGA graph as `pagaProvenance` does. */
function isPagaRecord(record) {
  return typeof record === 'object'
    && typeof record.name === 'string' && record.name.length > 0
    && typeof record.groups === 'string' && record.groups.length > 0
    && typeof record.edges === 'string'
    && Number.isFinite(record.threshold)
    && Number.isSafeInteger(record.nodes) && record.nodes >= 0
    && Number.isSafeInteger(record.drawnEdges) && record.drawnEdges >= 0;
}

/**
 * The color field of the figure as a whole, or null when the panels disagree.
 *
 * A single key is only claimed when every panel really carries it; otherwise
 * the per-panel record in the JSON blob is the only truthful answer.
 *
 * @param {ProvenanceView[]} views
 * @returns {string|null}
 */
export function unanimousFieldKey(views) {
  const first = views[0]?.fieldKey ?? null;
  if (first === null) return null;
  return views.every((view) => view.fieldKey === first) ? first : null;
}

/**
 * The source path or URL the dataset was loaded from, when known.
 *
 * @param {any} meta
 * @returns {string|null}
 */
export function readProvenanceSourceFile(meta) {
  return (
    meta?.datasetUserPath ||
    meta?.datasetSourceUrl ||
    meta?.datasetBaseUrl ||
    null
  );
}

/**
 * The cells a figure shows when they are a subsample of the dataset: a
 * figure of a share of the cells must say so, or it is read as the whole
 * dataset. Null when every cell is open.
 *
 * @param {any} meta
 * @returns {{open: number, of: number, method: string, digest: string}|null}
 */
function readProvenanceCells(meta) {
  const cells = meta?.datasetCells ?? null;
  if (cells === null) return null;
  const { open, of, method, digest } = cells;
  if (!(Number.isSafeInteger(open) && Number.isSafeInteger(of) && open >= 0 && open < of)
    || typeof method !== 'string' || typeof digest !== 'string') {
    throw new ContractError('figure-provenance-subsample', 'Figure export metadata must describe a subsample as {open, of, method, digest}.');
  }
  return { open, of, method, digest };
}

/**
 * Human-readable provenance summary embedded as the SVG `dc:description` and
 * the PNG `Description` chunk.
 *
 * Every panel appears with the letter it is drawn with, its color field, and
 * its own filters, so no panel's state can be read as another panel's.
 *
 * @param {any} meta
 * @returns {string}
 */
export function buildProvenanceDescription(meta) {
  const views = readProvenanceViews(meta);
  const multiPanel = views.length > 1;
  const clauses = views.map((view, index) => {
    // A view's panel is titled by the name it was given, else by its label.
    const title = view.name ?? view.label;
    const name = multiPanel
      ? `${panelLetter(index)}. ${title}`
      : title;
    const filters = meaningfulFilterLines(view.filters);
    const field = view.fieldKey === null ? 'none' : view.fieldKey;
    const filterText = filters.length === 0 ? 'none' : filters.join('; ');
    // The vector field it draws, as arrows on a grid (`components/vector-field-figure.js`).
    const vectors = view.vectorField === null
      ? ''
      : `; Vector field: ${view.vectorField} (arrows: Gaussian-weighted mean of nearby cells' vectors on a grid, as scVelo's velocity_embedding_grid)`;
    // The PAGA graph it draws (`components/paga-figure.js`).
    const paga = view.paga === null
      ? ''
      : `; PAGA graph: ${view.paga.name} of ${view.paga.groups} (${formatCountOf(view.paga.nodes, 'group')}, ${pagaEdgesText(view.paga, view.paga.drawnEdges)})`;
    // The connectivity edges it draws (`components/connectivity-figure.js`).
    const edges = view.edges === null ? '' : `; Connectivity edges: ${edgesDrawnText(view.edges)}`;
    // Cells drawn as a cloud are not one mark each (`components/smoke-figure.js`).
    const smoke = view.smoke ? '; Drawn as a volumetric smoke cloud (a density of the visible cells), as on screen' : '';
    const tissue = view.tissueImage === null ? '' : `; Tissue image under the cells${view.tissueImage < 1 ? ` at ${formatPercent(view.tissueImage * 100)}` : ''}, as on screen`;
    return `${name} (Field: ${field}${vectors}${paga}${edges}${smoke}${tissue}; Filters: ${filterText})`;
  });

  const parts = [`Views: ${clauses.join(' | ')}`];
  const cells = readProvenanceCells(meta);
  if (cells !== null) {
    parts.push(`Cells: a subsample, ${formatCount(cells.open)} of ${formatCount(cells.of)} (${cells.method}; cell set ${cells.digest})`);
  }
  const sourceFile = readProvenanceSourceFile(meta);
  if (sourceFile) parts.push(`Source: ${sourceFile}`);
  return parts.join(' • ');
}

/**
 * Structured provenance blob embedded as the SVG `cellucid:json` element and
 * the PNG `Comment` chunk.
 *
 * @param {any} meta
 * @param {any} payload
 * @param {'png'|'svg'} format
 * @returns {string} Compact JSON
 */
export function buildProvenanceJson(meta, payload, format) {
  const website = 'https://cellucid.com';
  const views = readProvenanceViews(meta);
  const multiPanel = views.length > 1;

  return JSON.stringify(
    {
      generator: website,
      exporter: meta?.exporter || { name: 'Cellucid', website },
      exportedAt: String(meta?.exportedAt || ''),
      dataset: {
        name: meta?.datasetName || null,
        id: meta?.datasetId || null,
        sourceType: meta?.sourceType || null,
        baseUrl: meta?.datasetBaseUrl || null,
        userPath: meta?.datasetUserPath || null,
        source: {
          name: meta?.datasetSourceName || null,
          url: meta?.datasetSourceUrl || null,
        },
        // How to cite the dataset (its metadata's citation as one line), or null.
        citation: meta?.datasetCitation || null,
        // A subsample's open cells, of the dataset's; null for every cell.
        cells: readProvenanceCells(meta),
      },
      views: views.map((view, index) => ({
        panel: multiPanel ? panelLetter(index) : null,
        id: view.id,
        label: view.label,
        // The name the view was given (`view.rename`), which titles its panel; null when it has none.
        name: view.name,
        field: {
          key: view.fieldKey,
          kind: view.fieldKind,
        },
        filters: meaningfulFilterLines(view.filters),
        // The vector field the panel draws as arrows on a grid, or null.
        vectorField: view.vectorField === null
          ? null
          : { name: view.vectorField, drawn: 'arrows on a grid: Gaussian-weighted mean of nearby cells\' vectors (scVelo velocity_embedding_grid)' },
        // The PAGA graph the panel draws; present only where a panel draws one.
        ...(view.paga === null ? {} : { paga: { ...view.paga } }),
        // The connectivity edges the panel draws; present only where a panel draws them.
        ...(view.edges === null ? {} : { edges: { ...view.edges } }),
        // How strong the image of the tissue is drawn, 0 to 1; present only where a panel draws one.
        ...(view.tissueImage === null ? {} : { tissueImage: view.tissueImage }),
        // Present only where a panel shows the smoke cloud in place of its points.
        ...(view.smoke ? { drawnAs: 'volumetric smoke cloud (a density of the visible cells), as on screen' } : {}),
      })),
      export: {
        format,
        width: Number.isFinite(payload?.width) ? payload.width : null,
        height: Number.isFinite(payload?.height) ? payload.height : null,
        dpi: Number.isFinite(payload?.dpi) ? payload.dpi : null,
        strategy: payload.options.strategy,
        includeAxes: payload.options.includeAxes,
        includeLegend: payload.options.includeLegend,
        legendPosition: payload.options.legendPosition,
        background: payload.options.background,
        backgroundColor: payload.options.backgroundColor,
        crop: payload.options.crop,
      },
    },
    null,
    0
  );
}
