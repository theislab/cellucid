/**
 * @fileoverview The units of a test across samples: a sample's cells of one
 * group make one observation, and a run that tests each category of a field
 * by itself has such units for each of them.
 *
 * Units are ordered by category, then by group, then by the sample's place
 * among its field's categories, so the units of one category are neighbors
 * and a category's numbers are the same whether it is tested alone or with
 * others.
 *
 * Every sample weighs the same in a fit, so one with a few cells of a group
 * would count as much as one with thousands while its value is mostly noise:
 * a unit with fewer cells than a minimum is left out, and counted.
 *
 * Pure (importable in Node): cells and codes, no sentence.
 *
 * @module analysis/stats/sample-units
 */

import { formatCountOf } from '../../../utils/format-units.js';

/**
 * What became of one group's cells in one category.
 *
 * @typedef {Object} GroupUnits
 * @property {number} cells - Its cells
 * @property {number} units - Its samples with enough of them
 * @property {number} withoutSample - Cells of no sample
 * @property {number} smallUnits - Samples left out for having too few
 * @property {number} cellsInSmallUnits
 */

/**
 * @typedef {Object} SampleUnits
 * @property {Int32Array} cellUnit - Each cell's unit, -1 for none
 * @property {number} unitCount
 * @property {Int32Array} unitGroup - Each unit's group, its place among those given
 * @property {Int32Array} unitSample - Each unit's sample code
 * @property {Uint32Array} unitCells - Each unit's cells
 * @property {Int32Array} firstUnit - Category `c` has the units from `firstUnit[c]` up to `firstUnit[c + 1]`
 * @property {GroupUnits[][]} groups - By category, then by group
 * @property {{ofUnit: Int32Array, valueOf: Float64Array}} [atValues] - Of units that are samples at a value of a number
 *   (`samplesAtValues`): each unit's place among those, and the value each has
 */

/**
 * @param {Object} input
 * @param {ReadonlyArray<Uint32Array>} input.groups - Each group's cells, no cell in two of them
 * @param {{codes: ArrayLike<number>, missingCode: number}} input.samples - Each cell's sample
 * @param {{codes: ArrayLike<number>, count: number}|null} [input.categories] - Each cell's category, tested by itself (−1:
 *   none, so in no unit); null: every cell in one
 * @param {number} input.pointCount
 * @param {number} input.minCellsPerSample - A sample's cells of a group below this make no unit
 * @returns {SampleUnits}
 */
export function sampleUnits({ groups, samples: { codes, missingCode }, categories = null, pointCount, minCellsPerSample }) {
  if (codes.length !== pointCount) {
    throw Object.assign(new RangeError(`The sample field has ${formatCountOf(codes.length, 'cell')}; the dataset has ${pointCount}`), { code: 'sample-units-samples' });
  }
  if (categories !== null && categories.codes.length !== pointCount) {
    throw Object.assign(new RangeError(`The categories cover ${formatCountOf(categories.codes.length, 'cell')}; the dataset has ${pointCount}`), { code: 'sample-units-categories' });
  }
  if (!Number.isSafeInteger(minCellsPerSample) || minCellsPerSample < 1) {
    throw Object.assign(new RangeError('The minimum cells per sample must be a positive integer'), { code: 'sample-units-minimum' });
  }
  const categoryCount = categories === null ? 1 : categories.count;
  const byCategory = groups.map(cells => (categories === null ? { cells, from: Uint32Array.of(0, cells.length) } : cellsInCategories(cells, categories)));
  let sampleCount = 0;
  for (const cells of groups) {
    for (let i = 0; i < cells.length; i++) {
      const code = codes[cells[i]];
      if (code !== missingCode && code >= sampleCount) sampleCount = code + 1;
    }
  }
  const cellUnit = new Int32Array(pointCount).fill(-1);
  const unitGroup = [];
  const unitSample = [];
  const unitCells = [];
  const firstUnit = new Int32Array(categoryCount + 1);
  const told = [];
  const cellsOfSample = new Uint32Array(sampleCount);
  const unitOfSample = new Int32Array(sampleCount);
  for (let category = 0; category < categoryCount; category++) {
    firstUnit[category] = unitSample.length;
    told.push(byCategory.map(({ cells, from }, group) => {
      const [start, end] = [from[category], from[category + 1]];
      const said = { cells: end - start, units: 0, withoutSample: 0, smallUnits: 0, cellsInSmallUnits: 0 };
      cellsOfSample.fill(0);
      for (let i = start; i < end; i++) {
        const code = codes[cells[i]];
        if (code === missingCode) said.withoutSample += 1;
        else cellsOfSample[code] += 1;
      }
      for (let sample = 0; sample < sampleCount; sample++) {
        const held = cellsOfSample[sample];
        unitOfSample[sample] = -1;
        if (held === 0) continue;
        if (held < minCellsPerSample) {
          said.smallUnits += 1;
          said.cellsInSmallUnits += held;
          continue;
        }
        unitOfSample[sample] = unitSample.length;
        unitGroup.push(group);
        unitSample.push(sample);
        unitCells.push(held);
        said.units += 1;
      }
      for (let i = start; i < end; i++) {
        const code = codes[cells[i]];
        if (code !== missingCode) cellUnit[cells[i]] = unitOfSample[code];
      }
      return said;
    }));
  }
  firstUnit[categoryCount] = unitSample.length;
  return {
    cellUnit,
    unitCount: unitSample.length,
    unitGroup: Int32Array.from(unitGroup),
    unitSample: Int32Array.from(unitSample),
    unitCells: Uint32Array.from(unitCells),
    firstUnit,
    groups: told,
  };
}

/** Cells ordered by their category, each category's in the order given (from `from[c]` up to `from[c + 1]`); those of none left out. */
function cellsInCategories(cells, { codes, count }) {
  const from = new Uint32Array(count + 1);
  for (let i = 0; i < cells.length; i++) {
    const code = codes[cells[i]];
    if (code >= 0) from[code + 1] += 1;
  }
  for (let category = 0; category < count; category++) from[category + 1] += from[category];
  const next = from.slice(0, count);
  const ordered = new Uint32Array(from[count]);
  for (let i = 0; i < cells.length; i++) {
    const code = codes[cells[i]];
    if (code >= 0) ordered[next[code]++] = cells[i];
  }
  return { cells: ordered, from };
}

/**
 * Each unit's library size: the sum of its cells' stored totals (an obs
 * column such as `total_counts`, over the whole transcriptome), a cell with
 * no total adding nothing.
 *
 * @param {{cellUnit: Int32Array, unitCount: number}} units
 * @param {ArrayLike<number>} totals - Each cell's total (NaN: none)
 * @returns {Float64Array}
 */
export function unitLibrarySizes(units, totals) {
  if (totals.length !== units.cellUnit.length) {
    throw Object.assign(new RangeError(`The cells' totals cover ${formatCountOf(totals.length, 'cell')}; the units ${units.cellUnit.length}`), { code: 'sample-units-totals' });
  }
  const libraries = new Float64Array(units.unitCount);
  for (let cell = 0; cell < units.cellUnit.length; cell++) {
    const unit = units.cellUnit[cell];
    if (unit >= 0 && Number.isFinite(totals[cell])) libraries[unit] += totals[cell];
  }
  return libraries;
}

/**
 * Each sample's cells at each value of a number as a sample of their own: a
 * donor seen on days 0, 7 and 28 is three, which a paired test follows within
 * the donor. Its cells without a value are one more, with none (NaN).
 *
 * A number measured on cells (their genes, a score) has no such samples: it
 * changes from one cell to the next. It is told by most of the samples having
 * more values of it than cells of a value, over every cell of the data, so
 * the answer is the same whichever cells are tested.
 *
 * @param {{codes: ArrayLike<number>, missingCode: number}} samples - Each cell's sample
 * @param {ArrayLike<number>} values - The number, a cell (NaN: none)
 * @returns {{codes: Uint32Array, missingCode: number, sampleOf: Int32Array, valueOf: Float64Array}|null} Each cell's place among
 *   the samples at a value, in the samples' order, then the number's, and what each is of; null: a number of the cells
 */
export function samplesAtValues({ codes, missingCode }, values) {
  if (codes.length !== values.length) {
    throw Object.assign(new RangeError(`The number covers ${formatCountOf(values.length, 'cell')}; the samples ${codes.length}`), { code: 'sample-units-field' });
  }
  const valueAt = cell => (Number.isFinite(values[cell]) ? values[cell] : NaN);
  /** By sample: its cells with a value, and its values with the place each gets. @type {Map<number, {cells: number, places: Map<number, number>}>} */
  const held = new Map();
  for (let cell = 0; cell < codes.length; cell++) {
    if (codes[cell] === missingCode) continue;
    let sample = held.get(codes[cell]);
    if (sample === undefined) held.set(codes[cell], sample = { cells: 0, places: new Map() });
    const value = valueAt(cell);
    if (!Number.isNaN(value)) sample.cells += 1;
    sample.places.set(value, -1);
    // More of them than a sample of all the cells could have: whatever cells follow, it is one of the cells.
    if (sample.places.size ** 2 > 4 * codes.length) return null;
  }
  const measured = [...held.values()].filter(({ cells }) => cells > 0);
  if (2 * measured.filter(({ cells, places }) => (places.size - (places.has(NaN) ? 1 : 0)) ** 2 > cells).length > measured.length) return null;
  const [sampleOf, valueOf] = [[], []];
  for (const sample of [...held.keys()].sort((a, b) => a - b)) {
    const { places } = held.get(sample);
    for (const value of [...places.keys()].sort((a, b) => (Number.isNaN(a) ? 1 : Number.isNaN(b) ? -1 : a - b))) {
      places.set(value, sampleOf.length);
      sampleOf.push(sample);
      valueOf.push(value);
    }
  }
  const missing = 0xffffffff;
  const places = new Uint32Array(codes.length);
  for (let cell = 0; cell < codes.length; cell++) places[cell] = codes[cell] === missingCode ? missing : held.get(codes[cell]).places.get(valueAt(cell));
  return { codes: places, missingCode: missing, sampleOf: Int32Array.from(sampleOf), valueOf: Float64Array.from(valueOf) };
}

/**
 * What a field says of each unit: the one value its cells hold, those with
 * none left aside.
 *
 * @param {{cellUnit: Int32Array, unitCount: number}} units
 * @param {{codes: ArrayLike<number>, missingCode: number}|{values: ArrayLike<number>}} field - A code, or a number (NaN: none), a cell
 * @returns {{ofUnit: Int32Array|Float64Array, differsIn: number}} `ofUnit`: codes (-1: no cell holds one) or numbers (NaN);
 *   `differsIn`: the first unit whose cells hold two of them, so the field is not one of the samples; -1 for none
 */
export function fieldOfUnits(units, field) {
  const reader = unitFieldReader(units, field);
  reader.read(0, units.cellUnit.length);
  return reader.said();
}

/**
 * `fieldOfUnits` of the cells read so far, for what reads them a stretch a
 * task.
 *
 * @param {Parameters<typeof fieldOfUnits>[0]} units
 * @param {Parameters<typeof fieldOfUnits>[1]} field
 * @returns {{read: (from: number, to: number) => void, said: () => ReturnType<typeof fieldOfUnits>}}
 */
export function unitFieldReader({ cellUnit, unitCount }, field) {
  const codes = 'codes' in field ? field.codes : null;
  const values = 'codes' in field ? field.codes : field.values;
  if (values.length !== cellUnit.length) {
    throw Object.assign(new RangeError(`The field covers ${formatCountOf(values.length, 'cell')}; the units ${cellUnit.length}`), { code: 'sample-units-field' });
  }
  const none = codes === null ? NaN : -1;
  const missing = 'codes' in field ? field.missingCode : NaN;
  const ofUnit = codes === null ? new Float64Array(unitCount).fill(none) : new Int32Array(unitCount).fill(none);
  let differsIn = -1;
  const read = (from, to) => {
    for (let cell = from; cell < to; cell++) {
      const unit = cellUnit[cell];
      if (unit < 0) continue;
      const value = values[cell];
      if (codes === null ? !Number.isFinite(value) : value === missing) continue;
      const held = ofUnit[unit];
      if (codes === null ? Number.isNaN(held) : held === none) ofUnit[unit] = value;
      else if (held !== value && (differsIn < 0 || unit < differsIn)) differsIn = unit;
    }
  };
  return { read, said: () => ({ ofUnit, differsIn }) };
}
