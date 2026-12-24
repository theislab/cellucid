/**
 * @fileoverview The numbers of the method `dsb`: surface protein counts
 * normalized by the droplets with no cell in them, as `DSBNormalizeProtein`
 * of the R package dsb (Mulè, Martins & Tsang 2022).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:dsb`): a change here makes every kept result of the method
 * again. Its words are `../methods/dsb.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * **The background of a protein** (`backgroundOf`): the mean and the
 * standard deviation of `log(count + 10)` over the empty droplets, those of
 * the raw file of `droplet_min` to `droplet_max` molecules of RNA, but for
 * those with the barcode of one of the cells. The captures of the file are
 * taken together, as dsb's authors do for cells stained in one pool. It is
 * worked out from the file and the cells' barcodes before the chain
 * (`sizedBy`).
 *
 * The chain is one step (`numerics/programs/dsb.js`): each cell's own noise,
 * read from its proteins of low count and its isotype controls, and how far
 * each protein follows it.
 *
 * `elements`, all small: the noise of each cell and the slope of each protein
 * on it (float32: sums over the cells, the same in whatever order those
 * come; the slope 0 where the noise is left in), and each protein's
 * background, its mean and standard deviation (float64), of which
 * `numerics/dsb-values.js` makes every value. A cell with no protein count
 * has no noise and a protein with no background no slope (NaN): neither has
 * a value.
 *
 * @module app/compute/kernels/dsb
 */

import { NO_BARCODE } from '../../../data/barcodes.js';
import { dropletGenes, EMPTY_MOST } from '../../../data/library/droplets.js';
import { ISOTYPE_CONTROLS } from '../../../data/modality-roles.js';
import { DSB_PSEUDOCOUNT, dsbAbove, dsbBackground } from '../../../numerics/dsb-values.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { DSB } from '../../../numerics/programs/dsb.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { estimatedOf, notCountsOf } from './counts.js';
import { placesNamed } from './facts/panel-names.js';

/** The input the droplets are, a library file's (`data/library/droplets.js`). */
const DROPLETS = 'droplets';

/** The part of the cells named by a barcode that the raw file has the barcodes of where it is of these cells. */
const OF_CELLS = 0.9;

/** A background's standard deviation under which a protein's values are blown up: dsb's own bound to say so. */
const FLAT_SPREAD = 0.05;

/** When a cell's mixture is settled, and the most rounds it takes: mclust's own tolerance, and more rounds than any cell of a real panel needs. */
const TOLERANCE = 1e-5;
const ROUNDS = 1000;

/** What sizing takes a cell before this page measured one: its barcode sorted among the others and looked for. */
const SIZING_CELL_NS = 120;

/** The barcodes, or the droplets' counts, a step of the sizing reads before the page draws. */
const SIZING_READ = 1 << 20;

/**
 * The background the empty droplets say, on the matrix's proteins.
 *
 * @typedef {Object} Background
 * @property {ReadonlyArray<string>} names - The proteins'
 * @property {Float64Array} mean - By protein, NaN for one the raw file does not hold
 * @property {Float64Array} sd - By protein, 0 where the droplets have it alike
 * @property {Int32Array} isotypes - The isotype controls with a background, by protein, ascending
 * @property {number} droplets - The empty droplets read
 * @property {boolean} checked - Whether the barcodes said the file is of these cells
 * @property {{code: string, facts: Object}|null} refusal - Why no value can be told by them
 */

/**
 * The isotype controls among `names`: those `asked` names, whatever their
 * case, or by what they are called. Refuses a name no protein has.
 *
 * @param {ReadonlyArray<string>} names
 * @param {string|null} asked
 * @returns {number[]} Ascending
 */
function isotypesAmong(names, asked) {
  if (asked === null) return names.flatMap((name, at) => (ISOTYPE_CONTROLS.pattern.test(name) ? [at] : []));
  const { places, unknown } = placesNamed(asked, names);
  if (unknown.length > 0) throw new KernelRefusal('isotypes-unknown', { names: unknown });
  return places;
}

/** Whether the ascending `sorted` holds `value`. */
function holds(sorted, value) {
  let from = 0;
  let to = sorted.length;
  while (from < to) {
    const middle = (from + to) >>> 1;
    if (sorted[middle] < value) from = middle + 1;
    else to = middle;
  }
  return from < sorted.length && sorted[from] === value;
}

/**
 * The background of each protein (`Background`), of the droplets read and
 * the cells' barcodes, in steps a page runs one a task.
 *
 * @param {{names: ReadonlyArray<string>, captures: ReadonlyArray<{barcodes: Uint32Array, proteins: import('../../../data/library/droplets.js').CaptureProteins}>,
 *   rowOf: Int32Array, width: number, isotypes: number[], least: number, most: number, barcodes: Uint32Array}} read - `rowOf`: by protein of the matrix, its place in the
 *   file, -1 for one it does not hold; `width`: the file's proteins; `least`, `most`: the molecules of RNA of an empty droplet; `barcodes`: each cell's
 * @returns {Generator<undefined, Background, void>}
 */
function* backgroundOf({ names, captures, rowOf, width, isotypes, least, most, barcodes }) {
  const cells = barcodes.filter(code => code !== NO_BARCODE).sort();
  yield;
  // Whether the file is of these cells: a droplet with a cell has more than EMPTY_MOST molecules, so its barcode is listed.
  let shared = 0;
  const droplets = captures.reduce((sum, capture) => sum + capture.barcodes.length, 0);
  const checked = cells.length > 0 && droplets > 0;
  if (checked) {
    const all = new Uint32Array(droplets);
    let at = 0;
    for (const capture of captures) {
      all.set(capture.barcodes, at);
      at += capture.barcodes.length;
    }
    yield;
    all.sort();
    yield;
    for (let cell = 0; cell < cells.length; cell++) {
      if (cell > 0 && cell % SIZING_READ === 0) yield;
      if (holds(all, cells[cell])) shared++;
    }
  }
  let empty = 0;
  const sums = new Float64Array(width);
  const squares = new Float64Array(width);
  for (const { proteins } of captures) {
    for (let molecules = least; molecules <= Math.min(most, EMPTY_MOST); molecules++) {
      empty += proteins.droplets[molecules - 1];
      const from = (molecules - 1) * width;
      for (let row = 0; row < width; row++) {
        sums[row] += proteins.sums[from + row];
        squares[row] += proteins.squares[from + row];
      }
    }
    const { near } = proteins;
    const turn = Math.ceil(SIZING_READ / width);
    for (let droplet = 0; droplet < near.molecules.length; droplet++) {
      if (droplet % turn === 0) yield;
      if (near.molecules[droplet] < least || near.molecules[droplet] > most || holds(cells, near.barcodes[droplet])) continue;
      empty++;
      for (let row = 0; row < width; row++) {
        const above = dsbAbove(near.counts[droplet * width + row]);
        sums[row] += above;
        squares[row] += above * above;
      }
    }
  }
  const mean = new Float64Array(rowOf.length).fill(Number.NaN);
  const sd = new Float64Array(rowOf.length).fill(Number.NaN);
  if (empty >= 2) {
    for (let protein = 0; protein < rowOf.length; protein++) {
      const row = rowOf[protein];
      if (row >= 0) ({ mean: mean[protein], sd: sd[protein] } = dsbBackground(sums[row], squares[row], empty));
    }
  }
  const known = sd.reduce((count, spread) => count + (spread > 0 ? 1 : 0), 0);
  const nearest = checked ? shared / cells.length : 0;
  const refusal = checked && nearest < OF_CELLS ? { code: 'droplets-other', facts: { nearest } }
    : empty < 2 ? { code: 'no-empty-droplets', facts: { least, most } }
      : known < 2 ? { code: 'no-background', facts: { proteins: rowOf.length } } : null;
  return { names, mean, sd, isotypes: Int32Array.from(isotypes.filter(protein => sd[protein] > 0)), droplets: empty, checked, refusal };
}

/** How many of a background's proteins `holds` is true for. */
const proteinsOf = ({ sd }, is) => sd.reduce((count, spread) => count + (is(spread) ? 1 : 0), 0);

export const DSB_KERNEL = Object.freeze({
  programs: Object.freeze([DSB]),

  libraries: Object.freeze({
    [DROPLETS]: Object.freeze({
      ownGenes: true,
      barcodes: true,

      genes(data, dataset) {
        if (data.proteins === null) throw new KernelRefusal('droplets-no-proteins');
        return dropletGenes(data.proteins, dataset);
      },

      /** @type {import('../library-inputs.js').LibraryReading['place']} */
      place({ data, positionOf, genes, names }, params) {
        if (params.droplet_max < params.droplet_min) throw new KernelRefusal('droplet-range', { least: params.droplet_min, most: params.droplet_max });
        const { ids, names: called } = data.proteins;
        const rowOf = new Int32Array(genes).fill(-1);
        ids.forEach((id, row) => {
          // Looked for by one of the two (`dropletGenes`); of two of one name, the first.
          const position = positionOf.get(id) ?? positionOf.get(called[row]);
          if (position !== undefined && rowOf[position] < 0) rowOf[position] = row;
        });
        const isotypes = isotypesAmong(names, params.isotype_controls);
        return {
          parts: {}, sizes: { captures: data.captures.length }, said: {},
          sizing: {
            names, captures: data.captures.map(({ barcodes, proteins }) => ({ barcodes, proteins })), rowOf, width: ids.length, isotypes,
            least: params.droplet_min, most: params.droplet_max,
          },
        };
      },

      most: ({ counts }) => ({ captures: counts.captures }),
    }),
  }),

  /**
   * @param {{isotype_controls: string|null, denoise_counts: boolean, droplet_min: number, droplet_max: number}} params - The method's options
   * @param {{expression: {holdsCounts: boolean|null, estimated: boolean, varAxis: string}, libraries?: Record<string, Object>}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    if (shape.libraries?.[DROPLETS] === undefined) throw new KernelRefusal('needs-droplets');
    if (shape.expression.holdsCounts === false) throw new KernelRefusal('needs-counts');
    if (shape.expression.varAxis === 'raw') throw new KernelRefusal('counts-in-raw');
    const { isotype_controls, denoise_counts, droplet_min, droplet_max } = params;
    return { params: { isotype_controls, denoise_counts, droplet_min, droplet_max, ...estimatedOf(shape.expression) }, seed: null, columns: {} };
  },

  sizedBy: Object.freeze({
    roles: Object.freeze([DROPLETS]),
    *sizes(shape, read) {
      return read[DROPLETS] === null ? null : yield* backgroundOf(read[DROPLETS]);
    },
    measured: () => ({ series: 'droplets', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, expression: {genes: number}, sized?: Background|null}} shape
   */
  chain(resolved, { expression, sized = null }) {
    if (sized !== null && sized.refusal !== null) throw new KernelRefusal(sized.refusal.code, sized.refusal.facts);
    const { genes } = expression;
    const isotypes = sized?.isotypes ?? new Int32Array(0);
    return {
      steps: [{
        program: DSB, params: { tolerance: TOLERANCE, rounds: ROUNDS, estimated: resolved.params.estimated === true }, inputLengths: { mean: genes, sd: genes, isotypes: isotypes.length }, links: {},
        streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
      }],
      given: [
        { step: 0, input: 'mean', values: sized?.mean ?? null },
        { step: 0, input: 'sd', values: sized?.sd ?? null },
        { step: 0, input: 'isotypes', values: isotypes },
      ],
      takes: {},
      gives: { noise: { step: 0, parts: { values: 'noise' } } },
      reads: { slope: { step: 0, output: 'slope' } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: Background}, arrays: Record<string, Record<string, any>>, read: Record<string, any>, keys: Record<string, string>,
   *   inputs: Record<string, {key: string|null}>}} made
   */
  elements({ resolved, shape, arrays, read, keys, inputs }) {
    const { params } = resolved;
    const { names, mean, sd, isotypes, droplets } = shape.sized;
    // Left in, the noise is taken from no value; a protein with no background has none all the same.
    const slope = params.denoise_counts ? read.slope : read.slope.map(each => (Number.isNaN(each) ? each : 0));
    const numbers = values => ({ column: { kind: 'numbers', values } });
    return {
      values: { matrix: { of: { slot: inputs.matrix.key === null ? 'X' : 'layers', key: inputs.matrix.key }, mean: keys.mean, sd: keys.sd, slope: keys.slope, noise: keys.noise } },
      noise: numbers(arrays.noise.values), mean: numbers(mean), sd: numbers(sd), slope: numbers(slope),
      record: {
        value: {
          params: { denoise_counts: params.denoise_counts, use_isotype_control: isotypes.length > 0, pseudocount: DSB_PSEUDOCOUNT, droplet_min: params.droplet_min, droplet_max: params.droplet_max },
          isotype_controls: Array.from(isotypes, protein => names[protein]), empty_droplets: droplets,
          hardly_vary: names.filter((name, protein) => sd[protein] < FLAT_SPREAD), no_background: names.filter((name, protein) => !(sd[protein] > 0)),
        },
      },
    };
  },

  /**
   * @param {{shape: {cells: number, expression: {genes: number}, sized: Background}, summaries: Array<Record<string, number>>}} made
   */
  summary({ shape, summaries }) {
    const { sized } = shape;
    const { cells, empty, unsettled } = summaries[0];
    return {
      cells, no_counts: empty, proteins: proteinsOf(sized, spread => spread > 0), no_background: proteinsOf(sized, spread => !(spread > 0)), empty_droplets: sized.droplets,
      isotype_controls: sized.isotypes.length, hardly_vary: proteinsOf(sized, spread => spread > 0 && spread < FLAT_SPREAD), unsettled, unchecked: !sized.checked,
    };
  },

  /**
   * The values it read as counts that are not counts (`counts.js`), or null.
   *
   * @param {{resolved: {params: {estimated?: true}}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended: ({ resolved, summaries, filled }) => notCountsOf(summaries[0], filled.matrix?.matrix, true, resolved.params.estimated),

  examples: Object.freeze([
    {
      name: 'two isotype controls, a cell of no count, a protein the droplets do not hold, a droplet that is a cell',
      params: {},
      run: rng => exampleRun(rng, { cells: 150, proteins: 9, isotypes: [3, 6], unknown: 4, dropRows: [7] }),
    },
    {
      name: 'no isotype control, the noise left in, droplets of few molecules alone',
      params: { denoise_counts: false, droplet_min: 1, droplet_max: 60 },
      run: rng => exampleRun(rng, { cells: 90, proteins: 5, isotypes: [], unknown: -1, dropRows: [] }),
    },
  ]),
});

/** An example's shape and inputs: `cells` cells of `proteins` proteins, and droplets of one capture that hold every protein but `unknown`. */
function exampleRun(rng, { cells, proteins, isotypes, unknown, dropRows }) {
  const matrix = exampleCounts(rng, { rows: cells, genes: proteins, density: 0.8, dropRows });
  const width = proteins - (unknown < 0 ? 0 : 1);
  const rowOf = Int32Array.from({ length: proteins }, (_, protein) => (protein === unknown ? -1 : protein - (unknown >= 0 && protein > unknown ? 1 : 0)));
  const droplets = new Float64Array(EMPTY_MOST).fill(3);
  const sums = Float64Array.from({ length: EMPTY_MOST * width }, () => 0.1 + rng.below(40) / 100);
  const near = { barcodes: Uint32Array.of(2, 1000, 1001), molecules: Uint16Array.of(150, 200, 900), counts: Uint8Array.from({ length: 3 * width }, () => rng.below(6)) };
  const read = {
    names: Array.from({ length: proteins }, (_, at) => `P${at}`),
    captures: [{ barcodes: Uint32Array.from({ length: cells + 2 }, (_, at) => (at < cells ? at : 1000 + at - cells)), proteins: { droplets, sums, squares: sums.map(sum => sum * 0.9), near } }],
    rowOf, width, isotypes, least: 32, most: 316, barcodes: Uint32Array.from({ length: cells }, (_, cell) => cell),
  };
  const shape = {
    cells, expression: { genes: proteins, selected: proteins, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    libraries: { [DROPLETS]: { captures: 1 } },
  };
  const sizes = backgroundOf(read);
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: { matrix: { key: null, slot: 'X', parts: { matrix } }, [DROPLETS]: { key: null, parts: {}, sizing: read } },
  };
}
