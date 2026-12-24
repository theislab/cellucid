/**
 * @fileoverview The method `arrange-sections`: the sections of a dataset,
 * which a file often keeps each at an origin of its own and so on top of
 * each other, laid side by side as one embedding. Its words; its numbers are
 * `../kernels/arrange-sections.js`.
 *
 * @module app/compute/methods/arrange-sections
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { obsmNamespace } from '../../../data/data-mapping.js';
import { SECTIONS_SUFFIX } from '../../../data/tissue.js';
import { portableElementName } from '../../../data/anndata/write/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { placesWords } from './tissue.js';

/** The embedding a usual name is made of before one is known (an Automatic one not yet read). */
const UNNAMED_BASIS = 'spatial';

/** The usual name of the sections of an embedding (`spatial_sections`), as a store can hold it. */
const usualName = params => portableElementName(`${typeof params.basis === 'string' ? obsmNamespace(params.basis).local : UNNAMED_BASIS}${SECTIONS_SUFFIX}`, new Set());

export const ARRANGE_SECTIONS_METHOD = defineMethod({
  id: 'arrange-sections',
  family: 'tissue',
  scanpy: null,
  // No package lays them out as one function: its lines are NumPy and pandas.
  reference: () => ({ package: 'numpy', function: 'divmod' }),
  version: 2,
  title: 'sections in a grid',
  does: 'the sections of a spatial dataset laid side by side in one embedding, each moved as a whole, on one scale',
  writes: 'obsm <basis>_sections, uns <basis>_sections',
  tip: 'A file of several sections often gives each its own origin, so they lie on top of each other. This moves each section as a whole into a grid: distances within a section, the scale and the way up stay as they are. The result is an embedding like any other; the coordinates of the file are not changed.',
  options: [
    {
      key: 'section_key', kind: 'labeling', required: true, label: 'Section', default: null, scanpy: null,
      defaultText: 'Not chosen: a field is needed',
      means: 'The categorical obs key that names the section of each cell; required.',
      help: 'The categorical field that names each cell\'s section: a slice, a slide, a sample with one section each. The sections stand in the order its legend lists them when you press Run: to change it, set the legend\'s Order first.',
    },
    {
      key: 'section_order', kind: 'order', orderOf: 'section_key', label: 'Order of the sections', default: null, scanpy: null,
      defaultText: 'As the legend lists them',
      means: 'The categories of section_key laid first, in this order; the others follow as the file stores them. null: as the legend lists them, which the step records.',
      help: 'The order the sections stand in, row by row. It is the one the legend of the field lists when it runs, and the step keeps it: run again after the legend changed, it gives the same grid. A script or an agent may give another: the sections that come first; the others follow as the dataset stores them.',
    },
    {
      key: 'within_key', kind: 'labeling', automatic: 'none', label: 'Within', default: null, scanpy: null,
      defaultText: 'None: each name is one section',
      means: 'A categorical obs key the section names are counted within, where they repeat (slice 1 of every donor); null: each name is one section.',
      help: 'Where the names of the sections repeat (slice 1 of every donor), the field they are counted within. Left to None, each name is one section.',
    },
    {
      key: 'within_order', kind: 'order', orderOf: 'within_key', label: 'Order of what they are within', default: null, scanpy: null,
      defaultText: 'As the legend lists them', when: record => record.within_key !== null,
      means: 'The same for within_key.',
      help: 'The order of the donors, or whatever the sections are counted within: the sections of the first stand first. It is taken and kept as the order of the sections is.',
    },
    {
      key: 'basis', kind: 'embedding', automatic: { beforeSections: true }, label: 'Coordinates', default: null, scanpy: null,
      defaultText: 'The embedding the view in focus shows',
      means: 'An obsm key of 2 or 3 columns (null: the embedding the view in focus shows).',
      help: 'The coordinates that are moved, usually the tissue\'s (spatial). Left to Automatic, the embedding the view in focus shows; where its sections are side by side already, the one they are of.',
    },
  ],
  inputs: [
    { role: 'embedding', kind: 'embedding', option: 'basis' },
    { role: 'sections', kind: 'labeling', option: 'section_key', order: 'section_order' },
    { role: 'within', kind: 'labeling', option: 'within_key', order: 'within_order', none: 'no other field' },
  ],
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'record', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: usualName,
    keys: base => ({ embedding: base, record: base }),
  },
  refusals: {
    'no-cell-placed': ({ cells }) => `None of the ${formatCountOf(cells, 'cell')} has both a section and finite coordinates, so there is nothing to lay side by side: choose another field (Section) or other coordinates (Coordinates).`,
    'sections-at-one-point': ({ cells, sections }) => `Each section lies at one point (${formatCountOf(cells, 'cell')} with a place, ${formatCountOf(sections, 'section')}), so side by side they would still lie on top of each other: choose more cells (Cells), another field (Section) or other coordinates (Coordinates).`,
  },
  refusalLines: {
    'no-cell-placed': () => 'No cell has a place',
    'sections-at-one-point': () => 'Each section is one point',
  },
  recorded: { dimensions: 'Dimensions', gap: 'Apart, of the largest section\'s longer side' },
  summary: [
    { key: 'cells', label: 'Cells placed', type: 'integer' },
    { key: 'without', label: 'Cells with no place', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'grid_columns', label: 'Columns of the grid', type: 'integer' },
    { key: 'grid_rows', label: 'Rows of the grid', type: 'integer' },
  ],
  notes: summary => {
    const notes = [];
    if (summary.without > 0) {
      notes.push(`${formatCountOf(summary.without, 'cell')} ${countNoun(summary.without, 'has', 'have')} no place: no section, or coordinates that are not finite.`);
    }
    return notes;
  },
  diagnostics: [],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof outcome?.sections === 'number'
    ? `${formatCountOf(outcome.sections, 'section')} side by side`
    : typeof params.section_key === 'string' ? `Side by side: ${quote.bare(params.section_key)}` : 'Laid sections side by side'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const count = typeof outcome?.sections === 'number' ? formatCountOf(outcome.sections, 'section') : 'the sections';
    const of = typeof params.section_key === 'string' ? ` of ${quote.bare(params.section_key)}` : '';
    const within = typeof params.within_key === 'string' ? ` within ${quote.bare(params.within_key)}` : '';
    return `Laid ${count}${of}${within} side by side${placesWords(params, quote)}${cellsWords(params.cells, quote)}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const basis = read.embedding?.key ?? params.basis ?? UNNAMED_BASIS;
    const sectionKey = read.sections?.key ?? params.section_key ?? 'section';
    const withinKey = read.within === undefined ? params.within_key ?? null : read.within.key;
    const key = pythonLiteral(params.key_added ?? usualName({ basis }));
    // The categories in the order they were taken in, where it is not the file's own.
    const ordered = [];
    const codesOf = (field, name, order) => {
      const column = `${data}.obs[${pythonLiteral(field)}].cat`;
      const first = order?.categories ?? [];
      if (first.length === 0) return `${column}.codes.to_numpy()`;
      ordered.push(
        `first = ${pythonLiteral(first)}`,
        `${name} = sorted(${column}.categories, key=lambda each: first.index(each) if each in first else len(first))`,
      );
      return `${column}.reorder_categories(${name}).cat.codes.to_numpy()`;
    };
    const sectionCodes = codesOf(sectionKey, 'sections', params.section_order);
    const withinCodes = withinKey === null ? null : codesOf(withinKey, 'withins', params.within_order);
    const gap = params.gap ?? 0.05;
    return [
      ...before,
      `places = np.asarray(${data}.obsm[${pythonLiteral(basis)}], dtype=np.float32).astype(np.float64)`,
      ...ordered,
      `section = ${sectionCodes}.astype(np.int64)`,
      ...(withinKey === null ? [] : [
        `within = ${withinCodes}`,
        `section = np.where((section >= 0) & (within >= 0), within * ${data}.obs[${pythonLiteral(sectionKey)}].cat.categories.size + section, -1)`,
      ]),
      'placed = (section >= 0) & np.isfinite(places).all(axis=1)',
      'places[~placed] = np.nan',
      'boxes = pd.DataFrame(places[placed, :2]).groupby(section[placed])',
      'low, high = boxes.min(), boxes.max()',
      'size = (high - low).max().to_numpy()',
      `field = size + ${gap} * size.max()`,
      'columns = min(range(1, len(low) + 1), key=lambda n: max(n * field[0], -(-len(low) // n) * field[1]))',
      'row, column = np.divmod(np.arange(len(low)), columns)',
      'shift = np.column_stack([column, row]) * field + (size - (high - low).to_numpy()) / 2 - low.to_numpy()',
      'places[placed, :2] += shift[low.index.get_indexer(section[placed])]',
      `${data}.obsm[${key}] = places.astype(np.float32)`,
      `${data}.uns[${key}] = {"basis": ${pythonLiteral(basis)}, "section_key": ${pythonLiteral(sectionKey)}, "shift": shift, "columns": columns}`,
    ].join('\n');
  },
  cite: [],
  differsFromReference: [
    'It is no function of scanpy or another package: its lines in NumPy and pandas compute the same numbers.',
    'Each section stands in the middle of a field as large as the widest and the tallest section, 5% of the longer side apart, in a grid as near a square as it goes; the third coordinate, where there is one, stays as it is.',
    'A cell of no section, or with a coordinate that is not finite, has NaN as its place.',
    'The coordinates are float32, moved by a shift summed as float64.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
