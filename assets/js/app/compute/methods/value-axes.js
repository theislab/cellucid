/**
 * @fileoverview The method `value-axes`: two values of each cell as the two
 * axes of a map of the dataset, a gene, a protein or a number of the cells on
 * each: the plot cells are gated on by two surface proteins. Its words; its
 * numbers are `../kernels/value-axes.js`.
 *
 * What it writes is an `obsm` array of two columns, so it is a map as any
 * other: a view shows it, a lasso on it selects cells (a gate), and what is
 * selected is lit on every other map.
 *
 * @module app/compute/methods/value-axes
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { basisKey, basisName } from '../../../data/data-mapping.js';
import { portableElementName } from '../../../data/anndata/write/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { AXES, valuesKey } from '../kernels/facts/value-axes.js';
import { cellsWords, defineMethod, normalizeCode, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { CLR_CITE, loggedValuesCode } from './shared.js';

/** A gene or protein, as an option's value names one. */
const GENE = 'gene_expression';

/** How many times further one axis may range than the other before the cells lie on a line of a map drawn at one scale. */
const RANGES_APART = 10;

/** The name of a value without its modality (`CD4` of `prot:CD4`): what a map's own name says of it. */
const ownName = ({ type, key }) => (type === GENE ? key.slice(key.indexOf(':') + 1) : key);

/** The two values' names in a map's own name, each with its modality where the two would read alike. */
function axisNames({ x, y }) {
  if (x === null || y === null) return ['x', 'y'];
  const names = [ownName(x), ownName(y)];
  return names[0] === names[1] ? [x.key, y.key] : names;
}

/** The usual name of a map of two values: `X_CD4_CD8a`, as a store can hold it. */
const usualName = params => basisKey(portableElementName(axisNames(params).join('_'), new Set()));

/** An option of one axis. */
const axisOption = axis => ({
  key: axis, kind: 'variable', types: Object.freeze([GENE, 'continuous_obs']), required: true, label: `${axis.toUpperCase()} axis`, default: null, scanpy: null,
  defaultText: 'Not chosen: a gene, a protein or a numeric field is needed',
  means: 'A gene, a protein or a numeric field of the cells.',
  help: axis === 'x'
    ? `What each cell's place from left to right is: a gene, a protein or any number of the cells. A gene or protein is read as it is shown now (${placePath(PLACES.dataMapping, PLACES.expressionValues)}): choose CLR for proteins first, whose raw counts crowd most cells into a corner.`
    : 'What each cell\'s place from bottom to top is: a gene, a protein or any number of the cells, read as it is shown now.',
});

/** The lines that make a matrix's values, in place in `data`, what a record says they were (`ValuesRecord`); `cells`: the object whose obs holds the field it was divided by. */
function shownValuesCode(record, data, cells) {
  if (record === null) return [];
  const log1p = record.log1p ? [`sc.pp.log1p(${data})`] : [];
  if (!record.normalize) return log1p;
  if (record.target.rule === 'clr') return loggedValuesCode({ totals: { source: 'clr' } }, data);
  const totals = record.field === null ? { source: 'summed' } : { source: 'stored', key: record.field };
  return [...normalizeCode(data, { target_sum: record.target.sum, totals }, [], cells), ...log1p];
}

/**
 * The lines that read the two values of the cells of `data` into `x` and
 * `y`: a number from its obs field, a gene from its matrix as it was shown.
 * Two genes of one matrix are read of one object of it.
 */
function valuesCode(params, read, data) {
  /** @type {Map<string, string>} The object each matrix is held in, by the matrix and its values. */
  const held = new Map();
  return AXES.flatMap(axis => {
    const { type, key } = params[axis];
    if (type !== GENE) return [`${axis} = ${data}.obs[${pythonLiteral(key)}].to_numpy(dtype=float)`];
    const { slot = 'X', key: layer = null, modality = null, gene = ownName(params[axis]) } = read[axis] ?? {};
    const record = params[valuesKey(axis)] ?? null;
    const of = JSON.stringify([slot, layer, modality, record]);
    const lines = [];
    if (!held.has(of)) {
      const name = held.size === 0 ? 'shown' : 'shown_2';
      held.set(of, name);
      const from = modality === null ? data : `mdata.mod[${pythonLiteral(modality)}]`;
      if (slot === 'raw') lines.push(`${name} = ${from}.raw.to_adata()`);
      else lines.push(`${name} = ${from}${slot === 'X' && record === null ? '' : '.copy()'}`);
      if (slot === 'layers') lines.push(`${name}.X = ${name}.layers[${pythonLiteral(layer)}]`);
      // The field is on the cells of the whole object, and a modality may have measured some of them.
      const apart = modality !== null && typeof record?.field === 'string';
      if (apart) lines.push(`${name}.obs[${pythonLiteral(record.field)}] = adata.obs[${pythonLiteral(record.field)}]`);
      lines.push(...shownValuesCode(record, name, apart ? name : data));
    }
    const values = `${held.get(of)}.obs_vector(${pythonLiteral(gene)})`;
    // A cell the modality did not measure has no value of it.
    return [...lines, `${axis} = ${modality === null ? values : `pd.Series(${values}, ${held.get(of)}.obs_names).reindex(${data}.obs_names).to_numpy()`}`];
  });
}

/** How far each axis ranges over the cells placed, the further first; null where one of them ranges over nothing. */
function rangesOf({ x_min: xMin, x_max: xMax, y_min: yMin, y_max: yMax }) {
  const [x, y] = [xMax - xMin, yMax - yMin];
  return x > 0 && y > 0 ? { times: Math.max(x, y) / Math.min(x, y), narrow: x < y ? 'X axis' : 'Y axis' } : null;
}

export const VALUE_AXES = defineMethod({
  id: 'value-axes',
  family: 'neighbors',
  scanpy: null,
  reference: () => ({ package: 'numpy', function: 'column_stack' }),
  title: 'two values as axes',
  does: 'a map of the cells by two of their values, a gene, a protein or a numeric field on each axis, to gate cells on',
  writes: 'obsm X_<x>_<y>, uns <x>_<y>',
  tip: 'Draws every cell at two of its values, one on each axis: two surface proteins (CD4 against CD8a), a protein against its gene, a gene against a number of the cells. It is a map like any other: show it in a view, select cells on it with the lasso (a gate), and see them on every other map.',
  options: [
    axisOption('x'),
    axisOption('y'),
    {
      key: 'scale', kind: 'select', label: 'Scale', default: 'values', advanced: true, scanpy: null,
      choices: [{ value: 'values', label: 'As the values are' }, { value: 'unit', label: 'Each axis 0 to 1' }],
      help: 'A map is drawn at one scale on both axes, so two values of like ranges, such as two proteins, keep their own numbers. Where one ranges far further than the other (a gene against total counts), the cells would lie on a line: Each axis 0 to 1 takes each axis from its smallest to its largest value.',
    },
  ],
  inputs: AXES.map(axis => ({ role: axis, kind: 'value', option: axis })),
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: usualName,
    keys: (base, given) => ({ embedding: base, record: given ? base : basisName(base) }),
  },
  refusals: {
    'needs-value': ({ axis }) => `The ${axis} axis has no values: choose a gene, a protein or a numeric field for it.`,
    'same-value': ({ value }) => `Both axes are ${quoteName(value)}: choose another gene, protein or numeric field for one of them.`,
    'no-cell-placed': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has both values: choose another gene, protein or field, or other cells (Cells).`,
  },
  recorded: { x_values: 'Values on X', y_values: 'Values on Y' },
  summary: [
    { key: 'cells', label: 'Cells placed', type: 'integer' },
    { key: 'without', label: 'Cells without both values', type: 'integer' },
    { key: 'x_min', label: 'Least on X', type: 'number', cellValue: true },
    { key: 'x_max', label: 'Largest on X', type: 'number', cellValue: true },
    { key: 'y_min', label: 'Least on Y', type: 'number', cellValue: true },
    { key: 'y_max', label: 'Largest on Y', type: 'number', cellValue: true },
  ],
  axes: ({ x, y }) => [x.key, y.key],
  notes: summary => {
    const notes = [];
    const ranges = rangesOf(summary);
    if (ranges !== null && ranges.times > RANGES_APART) {
      notes.push(`The ${ranges.narrow} ranges ${formatCountOf(Math.round(ranges.times), 'time')} less far than the other, so the cells lie near a line: choose Scale › Each axis 0 to 1 (More options), or a transformed value.`);
    }
    if (summary.without > 0) {
      notes.push(`${formatCountOf(summary.without, 'cell')} ${countNoun(summary.without, 'is', 'are')} not placed: no finite value of one of the two, such as a cell the modality did not measure or one its genes are not read for yet.`);
    }
    return notes;
  },
  diagnostics: [],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (params.x === null || params.y === null ? 'Two values as axes' : `Axes: ${quote.bare(params.x.key)}, ${quote.bare(params.y.key)}`),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = params.x === null || params.y === null ? '' : ` of ${quote.bare(params.x.key)} (x) and ${quote.bare(params.y.key)} (y)`;
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.cells === 'number' ? `, ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Made a map${of}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const values = params.scale === 'unit' ? AXES.map(axis => `(${axis} - np.nanmin(${axis})) / np.ptp(${axis}[~np.isnan(${axis})])`) : [...AXES];
    const key = params.key_added ?? usualName(params);
    return [
      ...before, ...valuesCode(params, read, data),
      `${data}.obsm[${pythonLiteral(key)}] = np.column_stack([${values.join(', ')}])`,
    ].join('\n');
  },
  cite: [
    { text: 'Harris, C. R. et al. Array programming with NumPy. Nature 585, 357-362 (2020).', doi: '10.1038/s41586-020-2649-2' },
    { ...CLR_CITE, when: params => AXES.some(axis => params[valuesKey(axis)]?.target?.rule === 'clr') },
  ],
  differsFromReference: [
    'A cell without one of the two values has no place on either axis; numpy keeps the one it has.',
    'The coordinates are float32.',
  ],
});
