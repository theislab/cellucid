/**
 * @fileoverview What of the dataset a panel of the figure page was drawn
 * from, and whether that is what the dataset holds now.
 *
 * A panel keeps its picture. How it looks is its author's: another camera,
 * another filter, another setting of the analysis since leaves it as it is.
 * What it says of the data is not: a field computed again, other open cells,
 * a category renamed or drawn in another color makes the picture say
 * something the dataset no longer does, and beside a panel drawn since, two
 * things of one group. So a panel holds what it read (`reads`: the stored
 * arrays, the fields, the categories it shows in their colors, the highlight
 * pages, whether genes) and a hash of each kind as it was (`data`), taken from
 * the state the history shows, by the same parts the history compares its own
 * steps by (`app/actions/domains.js` `part`), and from the legends. The same
 * hashes taken now (`dataNow`) say what changed (`changesSince`).
 *
 * @module app/figure-page/data-record
 */

import { arraysRunOn } from '../actions/definitions/analysis.js';
import { GENE_VALUE_ROLES } from '../actions/definitions/params.js';
import { ANALYSIS_MODES } from '../analysis/options/analysis-modes.js';
import { computedPart, pageKey } from '../compute/computed-value.js';
import { hashShape } from '../history/value-pool.js';
import { ANALYSIS_PARTS, genesValuesRead, heldRecord, pagesTaken } from '../state/domains/analysis.js';
import { fieldNamesPart, fieldOverlaysPart, fieldsOfArrays } from '../state/domains/field-overlays.js';
import { highlightsPart } from '../state/domains/highlights.js';
import { mappingPart } from '../state/domains/mapping.js';

/**
 * What a panel read: `arrays`, the stored arrays by the name the page finds
 * them by (`obs/leiden`, `obsm/X_umap`); `fields`, the fields its groups and
 * colors are of, with which categories of one it read some of alone;
 * `colors`, the categories it shows in the colors of a view's legend, by
 * their places in the field (`ColorsRead`); `pages`, the highlight pages, by id (null: every page);
 * `genes`, whether it shows gene values; `result`, the analysis whose
 * result it was read from (Enrichment's), as the history names what a run
 * read of the analyses (`state/domains/analysis.js` `ANALYSIS_PARTS`), null
 * for none.
 * @typedef {{arrays: string[], fields: import('../state/domains/field-overlays.js').FieldRead[], colors: ColorsRead[], pages: string[]|null, genes: boolean, result: object|null}} PanelReads
 */

/** @typedef {{source: string, key?: string, user?: string}} FieldRef - A field as the state names it (`state/domains/fields.js`) */

/** @typedef {{field: FieldRef, view: string, categories: number[]}} ColorsRead - `view`: whose legend, by name (`viewNameOf`) */

/**
 * The colors a view's legend shows a field's categories in now, by their
 * places in the field; null for a field without any.
 * @typedef {(field: FieldRef, view: string) => string[]|null} LegendColors
 */

/** @typedef {(domain: string) => any} Shape - A domain's value as the history shows it, its arrays named by digest (`history.js` `shownShape`) */

/**
 * Each kind of data a panel can be drawn from: its part of the state
 * (undefined where the panel reads none), and what is said when it is another;
 * `with`: the kinds that must be as they were for it to be compared.
 */
const KINDS = Object.freeze({
  cells: { of: (reads, shape) => shape('cells'), says: 'other cells are open' },
  computed: {
    of: (reads, shape) => (reads.arrays.length === 0 ? undefined : computedPart(shape('computed'), { results: [], keys: reads.arrays })),
    says: 'a result it shows was computed again',
  },
  fields: {
    of: (reads, shape) => (reads.fields.length === 0 ? undefined : fieldOverlaysPart(shape('field-overlays'), { fields: reads.fields })),
    says: 'a field it shows has other values',
  },
  names: {
    of: (reads, shape) => (reads.fields.length === 0 ? undefined : fieldNamesPart(shape('field-overlays'), reads.fields)),
    says: 'a field or a category was renamed, or its order changed',
  },
  colors: {
    of: ({ colors }, _shape, legend) => (colors.length === 0 ? undefined : colors.map(({ field, view, categories }) => {
      const now = legend(field, view);
      return categories.map(category => now?.[category] ?? null);
    })),
    says: 'a category it shows has another color now',
    // Other values are other categories at the same places.
    with: ['computed', 'fields'],
  },
  pages: {
    of: (reads, shape) => (reads.pages !== null && reads.pages.length === 0 ? undefined : highlightsPart(shape('highlights'), { pages: reads.pages, cells: true })),
    says: 'a highlight page it shows holds other cells',
  },
  result: {
    of: (reads, shape) => (reads.result === null ? undefined : ANALYSIS_PARTS.part(shape('analysis'), reads.result) ?? null),
    says: 'the result it was read from is another now',
  },
  genes: {
    of: (reads, shape) => (reads.genes ? [mappingPart(shape('mapping'), { roles: GENE_VALUE_ROLES }), shape('expression')] : undefined),
    says: 'gene values are read differently',
  },
});

/**
 * What the picture of a view reads: the field or gene it is colored by, the
 * embedding it shows and the highlight page whose cells it draws highlighted.
 * @param {number} view - Its position (`view-list.js`)
 * @param {Shape} shape
 * @param {{highlighted: boolean, categories: number[], name: string}} picture - `highlighted`: whether it draws highlighted
 *   cells, those of the page that is active; `categories`: those of its field it draws in their colors; `name`: the view's
 * @returns {PanelReads}
 */
export function viewReads(view, shape, { highlighted, categories, name }) {
  const colored = shape('active-field')?.views?.[view] ?? null;
  const embedding = shape('views')?.views?.[view]?.embedding ?? null;
  const field = colored?.source === 'obs' ? colored : null;
  return {
    arrays: [
      ...(typeof field?.key === 'string' ? [pageKey({ slot: 'obs', key: field.key })] : []),
      ...(typeof embedding?.key === 'string' ? [pageKey({ slot: 'obsm', key: embedding.key })] : []),
    ],
    fields: field === null ? [] : [field],
    colors: field === null || categories.length === 0 ? [] : [{ field, view: name, categories }],
    pages: highlighted ? [shape('highlights').active] : [],
    genes: colored?.source === 'var',
    result: null,
  };
}

/**
 * What a plot reads: an analysis's, as its settings and its result say; a
 * diagnostic's, its result and the fields its groups are named by.
 * @param {{kind: string, analysis?: string, in?: 'panel'|number, result?: string, fields: string[]}} of - `reads/pictures.js` `PlotTarget`
 * @param {Shape} shape
 * @param {ColorsRead[]} colors - The categories it shows in their colors
 * @returns {PanelReads}
 */
export function plotReads(of, shape, colors) {
  const fieldsRead = arrays => fieldsOfArrays(shape('field-overlays'), [...of.fields.map(key => ({ slot: 'obs', key })), ...arrays]);
  if (of.kind === 'diagnostic') return { arrays: [String(of.result)], fields: fieldsRead([]), colors, pages: [], genes: false, result: null };
  const params = { analysis: String(of.analysis), in: of.in };
  const arrays = arraysRunOn(params, shape);
  const step = { type: 'analysis.run', params, outcome: null, found: shape, left: shape, get after() { return shape('analysis'); } };
  const read = ANALYSIS_PARTS.partRead(step);
  // An analysis with no Run of its own says by its settings whether what it follows is a gene.
  const mode = ANALYSIS_MODES.find(each => each.name === params.analysis);
  const held = heldRecord(shape('analysis'), params);
  const followsGene = (mode.follows ?? []).some(entry => entry.kind === 'variable' && held !== undefined && entry.held(held.settings)?.type === 'gene_expression');
  const taken = pagesTaken(step);
  return {
    arrays: [...new Set(arrays.map(pageKey))],
    fields: fieldsRead(arrays),
    colors,
    pages: taken === undefined ? null : taken.pages,
    genes: followsGene || (mode.options !== null && (genesValuesRead(step) ?? null) !== null),
    result: read === undefined || 'part' in read ? null : read,
  };
}

/**
 * The hash of each kind of data `reads` names, as the state is now.
 * @param {PanelReads} reads
 * @param {Shape} shape
 * @param {LegendColors} legend
 * @returns {Promise<Record<string, string>>}
 */
export async function dataNow(reads, shape, legend) {
  /** @type {Record<string, string>} */
  const data = {};
  for (const [kind, { of }] of Object.entries(KINDS)) {
    const part = of(reads, shape, legend);
    if (part !== undefined) data[kind] = await hashShape(part);
  }
  return data;
}

/**
 * What changed of the data between two records of it, in words that follow
 * "Out of date: "; empty when nothing did.
 * @param {Record<string, string>} then
 * @param {Record<string, string>} now
 * @returns {string[]}
 */
export function changesSince(then, now) {
  const same = kind => then[kind] === now[kind];
  return Object.entries(KINDS).filter(([kind, entry]) => !same(kind) && (entry.with ?? []).every(same)).map(([, { says }]) => says);
}
