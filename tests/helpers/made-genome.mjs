/**
 * A made copy number along a genome, as the genome heatmap draws it
 * (`GenomePicture`): 22 chromosomes of two arms each and `windows` windows an
 * arm, a row for each of `groups` with a gain and a loss of an arm of its
 * own, the last group the normal cells.
 *
 * Importable in the page (`/tests/helpers/made-genome.mjs`) and in Node.
 */
import { genomeTable } from '../../assets/js/app/compute/genome-table.js';
import { genomePicture } from '../../assets/js/app/analysis/copy-number/genome-picture.js';

const CHROMOSOMES = 22;
const ARMS = 2 * CHROMOSOMES;

/**
 * @param {string[]} groups
 * @param {number} windows - An arm's
 */
export function madeGenome(groups, windows) {
  const wide = ARMS * windows;
  const count = groups.length * wide;
  const normal = groups.length - 1;
  const eachRow = value => Float64Array.from({ length: count }, (_, row) => value(row % wide, Math.floor(row / wide)));
  const text = (name, texts, of) => ({ name, kind: 'text', codes: Uint32Array.from(eachRow(of)), texts });
  const numbers = (name, of) => ({ name, kind: 'numbers', values: eachRow(of) });
  const armOf = window => Math.floor(window / windows);
  const chromosomes = Array.from({ length: CHROMOSOMES }, (_, at) => String(at + 1));
  const table = genomeTable({ table: { columns: [
    { name: 'group', kind: 'labels', codes: Int32Array.from(eachRow((_, group) => group)) },
    text('chromosome', chromosomes, window => armOf(window) >> 1),
    text('arm', chromosomes.flatMap(name => [`${name}p`, `${name}q`]), armOf),
    numbers('start', window => (window % (2 * windows)) * 1e6 + 1), numbers('end', window => (window % (2 * windows)) * 1e6 + 5e6), numbers('genes', () => 100),
    numbers('mean', (window, group) => Math.sin(window * 0.37 + group) * 0.01
      + (group === normal ? 0 : armOf(window) === (7 * group) % ARMS ? 0.2 : armOf(window) === (11 * group + 5) % ARMS ? -0.2 : 0)),
  ] } }, groups);
  return genomePicture({ table, field: 'cell_type', normal: { field: 'cell_type', categories: [groups[normal]] } },
    { rows: { mode: 'all' }, chromosomes: { mode: 'all' }, order: 'field', limit: null });
}
