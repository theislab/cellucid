/**
 * @fileoverview The fixed units every sum of a matrix pass is cut into, so
 * that no float depends on how the pass is cut, on how many workers run it
 * or on whether the matrix is read by cells or by genes.
 *
 * - A **grain** is `CELL_GRAIN` consecutive pass rows (the last one
 *   shorter): a float summed over cells is summed one grain at a time,
 *   ascending pass row, and the grains' sums are folded in grain order.
 *   Every per-cell unit of a pass holds whole grains: by cells a grain is a
 *   unit, by genes a row unit is a whole number of grains. `grainFirst` and
 *   `grainEnd` are a grain's pass rows.
 * - A **gene group** is `GENE_GROUP` consecutive selected genes: a float
 *   summed over genes is summed one group at a time, ascending gene, and the
 *   groups' sums are merged in group order (`groupFirst`, `groupEnd`: a
 *   group's genes).
 * - A **gene run** (`geneRunsOf`) is the run of genes one unit of a
 *   by-cells call that owns genes holds: as many runs as genes up to
 *   `GENE_RUNS_MOST`, of equal length but the last, none empty
 *   (`geneRunFirst`, `geneRunEnd`: a run's genes). A scheduling choice
 *   only: no float depends on it.
 * - A **row unit** (`rowUnitOf`) is how many pass rows one per-cell unit of
 *   a by-genes traversal owns. It follows the density of the matrix, so a
 *   unit holds about the same work on every dataset; it is a scheduling
 *   choice only, and no float depends on it. `rowUnitFirst` and
 *   `rowUnitEnd` are a row unit's pass rows.
 * - `grainsOf` and `groupsOf` count the grains of some pass rows and the
 *   groups of some genes.
 *
 * Every range is answered as two numbers, its first and past its last
 * (`…First`, `…End`): a unit, and what its phase declares of it, reads them
 * so and makes nothing (`../engine/README.md`, the rules a unit obeys).
 *
 * @module numerics/pass/grain
 */

/** Pass rows of a grain. A power of two no larger than the smallest row unit, so a row unit holds whole grains. */
export const CELL_GRAIN = 64;

/** Selected genes of a gene group. */
export const GENE_GROUP = 256;

/** The most units a by-cells call that owns runs of genes is cut into: enough to keep every worker busy. */
export const GENE_RUNS_MOST = 64;

/**
 * How `genes` genes are cut into runs, one a unit: the genes of a run, and
 * as many runs as that leaves genes for, so no run is empty (a run of 5 of
 * 300 genes is 60 runs, not 64 with the last four past the end). Zero genes
 * are one empty run.
 *
 * @param {number} genes
 * @returns {{units: number, genesAUnit: number}}
 */
export function geneRunsOf(genes) {
  const genesAUnit = Math.ceil(genes / Math.max(1, Math.min(genes, GENE_RUNS_MOST)));
  return { units: genes === 0 ? 1 : Math.ceil(genes / genesAUnit), genesAUnit };
}

/** The first gene of run `u` of `S.G` genes cut by `geneRunsOf`. @param {{G: number, genesAUnit: number}} S @param {number} u */
export const geneRunFirst = (S, u) => Math.min(S.G, u * S.genesAUnit);

/** Past the last gene of run `u` (`geneRunFirst`). @param {{G: number, genesAUnit: number}} S @param {number} u */
export const geneRunEnd = (S, u) => Math.min(S.G, (u + 1) * S.genesAUnit);

/** The first pass row of grain `g` of `S.n` pass rows. @param {{n: number}} S @param {number} g */
export const grainFirst = (S, g) => g * CELL_GRAIN;

/** Past the last pass row of grain `g` (`grainFirst`). @param {{n: number}} S @param {number} g */
export const grainEnd = (S, g) => Math.min(S.n, (g + 1) * CELL_GRAIN);

/** The first selected gene of gene group `u` of `S.G` genes. @param {{G: number}} S @param {number} u */
export const groupFirst = (S, u) => u * GENE_GROUP;

/** Past the last selected gene of gene group `u` (`groupFirst`). @param {{G: number}} S @param {number} u */
export const groupEnd = (S, u) => Math.min(S.G, (u + 1) * GENE_GROUP);

/**
 * The first pass row row unit `u` owns in a by-genes traversal of `S.n`
 * pass rows, `S.rowUnit` a unit (`rowUnitOf`).
 *
 * @param {{rowUnit: number}} S - A program's shape
 * @param {number} u
 * @returns {number}
 */
export const rowUnitFirst = (S, u) => u * S.rowUnit;

/** Past the last pass row row unit `u` owns (`rowUnitFirst`). @param {{n: number, rowUnit: number}} S @param {number} u */
export const rowUnitEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);

/** The smallest and the largest row unit: whole grains, and few enough units that a by-genes call is not all calls. */
const ROW_UNIT_LEAST = CELL_GRAIN;
const ROW_UNIT_MOST = 4096;

/** The entries a row unit is sized to hold. */
const ROW_UNIT_ENTRIES = 2 ** 18;

/** The row units a by-genes call has at least, where its rows make them: enough to keep every worker busy. */
const ROW_UNITS_LEAST = 64;

/**
 * The grains of `rows` pass rows.
 *
 * @param {number} rows
 * @returns {number}
 */
export const grainsOf = rows => Math.ceil(rows / CELL_GRAIN);

/**
 * The gene groups of `genes` selected genes.
 *
 * @param {number} genes
 * @returns {number}
 */
export const groupsOf = genes => Math.ceil(genes / GENE_GROUP);

/**
 * The pass rows a row unit owns in a by-genes traversal: the largest power
 * of two of pass rows whose stored entries come to about 2^18 at the
 * matrix's density, at least a grain and at most 4,096 rows, and no more
 * than leaves 64 units of them.
 *
 * @param {number} entries - Stored entries of the matrix read
 * @param {number} rows - Its stored rows
 * @returns {number}
 */
export function rowUnitOf(entries, rows) {
  const density = rows > 0 ? entries / rows : 0;
  const fits = ROW_UNIT_ENTRIES / (density > 1 ? density : 1);
  let unit = ROW_UNIT_LEAST;
  while (unit < ROW_UNIT_MOST && unit * 2 <= fits && unit * 2 * ROW_UNITS_LEAST <= rows) unit *= 2;
  return unit;
}
