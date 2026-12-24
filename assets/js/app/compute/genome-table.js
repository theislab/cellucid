/**
 * @fileoverview What the table of a copy number result says
 * (`methods/copy-number.js`, `uns['cnv']`): the mean of every window along
 * the genome in each group of cells, its chromosomes and their arms.
 *
 * Pure (importable in Node).
 *
 * @module app/compute/genome-table
 */

/** The method whose results hold one. */
export const COPY_NUMBER_METHOD = 'copy-number';

/**
 * A stretch of windows that follow each other.
 *
 * @typedef {{name: string, from: number, to: number}} Stretch - Its windows, `[from, to)`
 */

/**
 * @typedef {Object} GenomeTable
 * @property {string[]} groups - The groups with cells, as they are called now, in their field's order
 * @property {number} windows
 * @property {Int32Array} spans - How many windows of the run each stands for: one, but in the table of the arms in another field's groups (`analysis/copy-number/arms-by-field.js`)
 * @property {ReadonlyArray<Stretch>} chromosomes - In the genome's order
 * @property {ReadonlyArray<Stretch & {chromosome: string}>} arms
 * @property {Float64Array} starts - The first base of each window
 * @property {Float64Array} ends - Its last
 * @property {Int32Array|null} genes - How many genes it averages; null where a window stands for several
 * @property {Float64Array} means - A row of the windows a group
 * @property {Float64Array} armMeans - A row of the arms a group: the mean of the arm's windows
 */

/** The runs of one code in `codes`, each by its text. @returns {Stretch[]} */
function stretchesOf({ codes, texts }, windows) {
  /** @type {Stretch[]} */
  const found = [];
  for (let from = 0, to = 1; from < windows; from = to++) {
    while (to < windows && codes[to] === codes[from]) to++;
    found.push({ name: String(texts[codes[from]]), from, to });
  }
  return found;
}

/**
 * The table as it is asked, from what was read of it (`computed-format.js`
 * `specOfRead`): a row a group and window, a group's together.
 *
 * @param {{table: {columns: Array<Object>}}} spec
 * @param {ReadonlyArray<string>} names - What the categories its groups are codes of are called now
 * @returns {GenomeTable}
 */
export function genomeTable({ table }, names) {
  const at = new Map(table.columns.map(column => [column.name, column]));
  const codes = at.get('group').codes;
  const rows = codes.length;
  let windows = rows === 0 ? 0 : 1;
  while (windows < rows && codes[windows] === codes[0]) windows++;
  const count = windows === 0 ? 0 : rows / windows;
  const groups = Array.from({ length: count }, (_, group) => String(names[codes[group * windows]]));
  const chromosomes = stretchesOf(at.get('chromosome'), windows);
  const arms = stretchesOf(at.get('arm'), windows).map(arm => ({ ...arm, chromosome: chromosomes.find(({ to }) => arm.from < to).name }));
  const means = Float64Array.from(at.get('mean').values);
  const armMeans = new Float64Array(count * arms.length);
  for (let group = 0; group < count; group++) {
    arms.forEach(({ from, to }, arm) => {
      let sum = 0;
      for (let window = from; window < to; window++) sum += means[group * windows + window];
      armMeans[group * arms.length + arm] = sum / (to - from);
    });
  }
  return {
    groups, windows, spans: new Int32Array(windows).fill(1), chromosomes, arms, means, armMeans,
    starts: Float64Array.from(at.get('start').values.subarray(0, windows)), ends: Float64Array.from(at.get('end').values.subarray(0, windows)),
    genes: Int32Array.from(at.get('genes').values.subarray(0, windows)),
  };
}

/**
 * Every arm of the groups at `places`, the one furthest from the normal
 * cells first.
 *
 * @param {GenomeTable} table
 * @param {Iterable<number>} [places] - Of `table.groups`; left out: every one
 * @returns {Array<{group: number, arm: number, mean: number}>}
 */
export function armsListed({ groups, arms, armMeans }, places = groups.keys()) {
  return [...places].flatMap(group => arms.map((_, arm) => ({ group, arm, mean: armMeans[group * arms.length + arm] })))
    .sort((a, b) => Math.abs(b.mean) - Math.abs(a.mean) || a.group - b.group || a.arm - b.arm);
}
