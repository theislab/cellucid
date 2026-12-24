/**
 * @fileoverview What the methods over a tissue declare the same way, each
 * said once: the coordinates and the sections they read, the refusals and
 * notes of cells that have no place, and the lines that name the sections
 * to squidpy. Their numbers begin the same way too (`../kernels/tissue.js`).
 *
 * @module app/compute/methods/tissue
 */

import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { pythonLiteral } from './define-method.js';

/** The array of a tissue's coordinates squidpy reads, for lines said before one is known. */
const USUAL_PLACES = 'spatial';

/** The three options every method over a tissue begins with, in form order. */
export const TISSUE_OPTIONS = Object.freeze([
  Object.freeze({
    key: 'section_key', kind: 'labeling', automatic: 'section', label: 'Section', default: null, scanpy: 'library_key',
    explicitNone: Object.freeze({ label: 'One section', means: 'every cell is in one section' }),
    defaultText: 'The section field, else the samples, else one section',
    means: 'The categorical obs key that names each cell\'s section (null: the one found by its name; false: one section).',
    help: 'The field that names the section of each cell: a slice, a slide, a sample with one section each. Cells of two sections are never neighbors, wherever their coordinates put them. Left to Automatic, the field the last tissue result read, else one named like a section, else the samples.',
  }),
  Object.freeze({
    key: 'within_key', kind: 'labeling', automatic: Object.freeze({ withinSectionsOf: 'section_key' }), label: 'Counted within', default: null, advanced: true, scanpy: null,
    explicitNone: Object.freeze({ label: 'No other field', means: 'each name is one section' }),
    defaultText: 'The donors, where the sections are numbered',
    means: 'A categorical obs key the section names are counted within (null: found by its name; false: none).',
    help: 'Where the names of the sections repeat (slice 1 of every donor), the field they are counted within. Left to Automatic, the donor field when the section field numbers its sections, and none when it names samples.',
    when: params => params.section_key !== false,
  }),
  Object.freeze({
    key: 'basis', kind: 'embedding', automatic: Object.freeze({ tissue: true }), label: 'Coordinates', default: null, advanced: true, scanpy: 'spatial_key',
    defaultText: 'The tissue the view in focus shows, else the first',
    means: 'The obsm key of a tissue\'s coordinates (null: the tissue the view shows, else the first).',
    help: 'Where the cells lie in the tissue. An embedding counts as a tissue by its name (spatial) or as marked in the data mapping: distances in a UMAP say nothing of a tissue.',
  }),
]);

/** The inputs those options name, by the roles the kernels read. */
export const TISSUE_INPUTS = Object.freeze([
  Object.freeze({ role: 'places', kind: 'embedding', option: 'basis' }),
  Object.freeze({ role: 'sections', kind: 'labeling', option: 'section_key', none: 'one section' }),
  Object.freeze({ role: 'within', kind: 'labeling', option: 'within_key', none: 'no other field' }),
]);

/** The cell types a method counts by, what each of its rows says of. */
export const TISSUE_TYPES_OPTION = Object.freeze({
  key: 'groupby', kind: 'labeling', automatic: 'identity', label: 'Cell types', default: null, scanpy: 'cluster_key',
  defaultText: 'The cell types, else a clustering',
  means: 'A categorical obs key (null: the cell types by their name, else a clustering).',
  help: 'The categorical field whose categories are the types: cell types, clusters, or a field of your own. Left to Automatic, a field named as cell types are, else a clustering.',
});

/** The graph of a tissue a method counts over, and the option that names one. */
export const TISSUE_GRAPH_OPTION = Object.freeze({
  key: 'graph', kind: 'graph', label: 'Tissue neighbors', default: null, advanced: true, scanpy: 'connectivity_key',
  defaultText: 'The newest of these cells and sections',
  means: 'The obsp graph of which cells lie beside which (null: the newest tissue neighbors of these cells and sections, else the file\'s spatial_connectivities, else made first).',
  help: 'Which cells count as beside a cell. Left to Automatic, the newest tissue neighbors of these cells and sections, else the graph squidpy left in the file; when there is none, they are made first with their defaults: the 6 nearest cells, or the grid of a dataset of spots.',
});
export const TISSUE_GRAPH_INPUT = Object.freeze({
  role: 'graph', kind: 'graph', option: 'graph', tissue: true,
  makes: { method: 'tissue-neighbors', output: 'connectivities', pass: ['cells', 'section_key', 'within_key'] },
});

/** What squidpy names the graph it reads when it is told none, and how it ends the name of every graph. */
const USUAL_GRAPH = 'spatial_connectivities';
const GRAPH_SUFFIX = '_connectivities';

/**
 * How the lines of a method name the graph of a tissue to squidpy, which
 * finds a graph only by a name of its own ending.
 *
 * @param {Object} params
 * @param {Record<string, {key: string|null}>} read - What the run read (`lines.js` `inputsRead`)
 * @param {string} data - The object the lines run on
 * @returns {{before: string[], args: string[]}}
 */
export function tissueGraphCode(params, read, data) {
  const key = read.graph?.key ?? params.graph ?? USUAL_GRAPH;
  if (key === USUAL_GRAPH) return { before: [], args: [] };
  if (key.endsWith(GRAPH_SUFFIX)) return { before: [], args: [`connectivity_key=${pythonLiteral(key)}`] };
  const named = `${key}${GRAPH_SUFFIX}`;
  return { before: [`${data}.obsp[${pythonLiteral(named)}] = ${data}.obsp[${pythonLiteral(key)}]`], args: [`connectivity_key=${pythonLiteral(named)}`] };
}

/** The paper of squidpy, whose functions the methods over a tissue are. */
export const SQUIDPY_CITE = Object.freeze({
  text: 'Palla, G. et al. Squidpy: a scalable framework for spatial omics analysis. Nat. Methods 19, 171-178 (2022).', doi: '10.1038/s41592-021-01358-2',
});

/** The refusals of cells none of which has a place. */
export const TISSUE_REFUSALS = Object.freeze({
  'no-cell-placed': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has a place: each is in no section, or has a coordinate that is not finite. Choose another section field (Section), or other cells (Cells).`,
  'sections-at-one-point': ({ cells, sections }) => `Each section lies at one point (${formatCountOf(cells, 'cell')} with a place, ${formatCountOf(sections, 'section')}), so nothing says which cells lie beside which: choose more cells (Cells), another section field (Section) or other coordinates (Coordinates).`,
  'needs-section': ({ within }) => `No field names the sections, and ${quoteName(within)} only says what their names are counted within: choose the field of the sections (Section), or No other field (Counted within).`,
});

/** The few words a status line says them in. */
export const TISSUE_REFUSAL_LINES = Object.freeze({
  'no-cell-placed': () => 'No cell has a place',
  'sections-at-one-point': () => 'Each section is one point',
  'needs-section': () => 'No section field chosen',
});

/** The note of the cells a run left out for having no place; null for none. @param {number} count @returns {string|null} */
export const withoutPlaceNote = count => (count > 0
  ? `${formatCountOf(count, 'cell')} ${countNoun(count, 'has', 'have')} no place: no section, or a coordinate that is not finite.`
  : null);

/** What a count of neighbors means where a place is a spot of several cells. */
export const SPOTS_NOTE = 'A spot holds several cells: this says which spots lie together, not which cells.';

/** A length as a result says it: in micrometers where the tissue's scale is known, else in the coordinates' own units. */
export const lengthWords = (units, micrometers) => (typeof micrometers === 'number' ? `${formatSignificant(micrometers)} µm` : `${formatSignificant(units)} units`);

/** The coordinates a step measured on, as its sentence names them: " in spatial"; nothing before the run found them. */
export const placesWords = ({ basis }, quote = PLAIN_QUOTE) => (typeof basis === 'string' ? ` in ${quote.bare(basis)}` : '');

/** The sections a step's sentence names: "within each section of slice (counted within donor_id)", or nothing of one. */
export function sectionsWords(params, quote = PLAIN_QUOTE) {
  if (typeof params.section_key !== 'string') return '';
  const within = typeof params.within_key === 'string' ? ` (counted within ${quote.bare(params.within_key)})` : '';
  return ` within each section of ${quote.bare(params.section_key)}${within}`;
}

/** The obs column the lines join a section's name and what it is counted within in. */
const JOINED = 'tissue_section';

/**
 * How the lines of a method name the sections to squidpy, which takes one
 * column (`library_key`): the field itself, or, of names counted within
 * another field, a column of both joined first.
 *
 * @param {Object} params
 * @param {Record<string, {key: string|null}>} read - What the run read (`lines.js` `inputsRead`)
 * @param {string} data - The object the lines run on
 * @returns {{before: string[], args: string[], column: string|null, places: string}} `column`: the obs column that
 *   names them (null: one section); `places`: the key of the coordinates
 */
export function sectionCode(params, read, data) {
  const keyOf = (role, value) => (read[role] === undefined ? (typeof value === 'string' ? value : null) : read[role].key);
  const places = keyOf('places', params.basis) ?? USUAL_PLACES;
  const section = keyOf('sections', params.section_key);
  const within = keyOf('within', params.within_key);
  const of = key => `${data}.obs[${pythonLiteral(key)}]`;
  if (section === null) return { before: [], args: [], column: null, places };
  if (within === null) return { before: [], args: [`library_key=${pythonLiteral(section)}`], column: section, places };
  return {
    before: [`${of(JOINED)} = (${of(within)}.astype(str) + " | " + ${of(section)}.astype(str)).astype("category")`],
    args: [`library_key=${pythonLiteral(JOINED)}`],
    column: JOINED,
    places,
  };
}
