/**
 * A MatrixMarket matrix as a matrix with a droplet a row (`../droplets.js`
 * `DropletMatrix`): the raw matrix of a capture, whose 6.8 million barcodes
 * hold a cell in some thousands. Its three files are read as they are, each
 * from its start and none of it kept: a pass over the matrix adds up a
 * number a droplet, where the store of every droplet
 * (`matrix-market.js`) would first write them all.
 *
 * @module data/anndata/transcode/matrix-market-droplets
 */

import { textPieces } from '../../../formats/text/lines.js';
import { readMatrixMarket } from '../../../formats/text/matrix-market.js';
import { defaultModality } from '../../data-mapping.js';
import { modalityRole } from '../../modality-roles.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { NAMES_TOLD_BY, areBinsOfSlide, mostStoreFew, namedByBarcodes, storesFewOnAverage } from '../droplets.js';
import { LayoutRefusal } from '../views/refusal.js';
import { MAYBE_CELL_TABLE, datasetsOfFolder, featureGroups, featuresOf, startsOf, headRows, isCellTable, matrixFailure, matrixMarketSets, readListColumn } from './matrix-market-lists.js';
import { RObjectRefusal } from './refusals.js';

/** Lists of another number of names than the matrix has rows and columns. */
export function listsOfAnotherMatrix({ matrix, features, cells }, { rows, columns }, nFeatures, nCells) {
  return new RObjectRefusal(
    `${matrix} is ${rows} × ${columns}, but ${features} names ${formatCountOf(nFeatures, 'feature')} and ${cells} names ${formatCountOf(nCells, 'cell')}: they are of another matrix, or one of the three is cut short. ` +
      'Download or copy the three files again from one place into a folder, then open it with Open… › Folder….',
    { reason: 'mismatched-lists' }
  );
}

/**
 * Where a cell list says its barcodes: the lines before the first and the
 * column, by its first lines; null where they hold none.
 *
 * @param {string[][]} head
 * @returns {{skip: number, column: number}|null}
 */
function barcodesAt(head) {
  for (const at of [{ skip: 0, column: 0 }, { skip: 1, column: 0 }, { skip: 1, column: 1 }]) {
    if (namedByBarcodes(head.slice(at.skip, at.skip + NAMES_TOLD_BY).map(row => row[at.column] ?? ''))) return at;
  }
  return null;
}

/** How many values each of a matrix's first droplets stores, as far as its first entries say; empty where they do not lie one after another. */
function firstStored(droplets) {
  const stored = /** @type {number[]} */ ([]);
  for (let entry = 0; entry < droplets.length; entry++) {
    if (entry > 0 && droplets[entry] < droplets[entry - 1]) return [];
    while (stored.length <= droplets[entry]) stored.push(0);
    stored[droplets[entry]]++;
  }
  // The last goes on past what was read.
  return stored.slice(0, -1);
}

/**
 * @param {{matrix: string, features: string, cells: string, cellsByFeatures: boolean|null}} set - Its files (`matrixMarketSets`)
 * @param {{name: string, ofSlide: boolean, readerOf: (path: string) => Object, starts?: ReturnType<typeof startsOf>, signal?: AbortSignal|null}} ask -
 *   `name`: what a refusal calls it; `ofSlide`: whether the places of a slide's spots lie beside it; `starts`: its first reads, where
 *   another makes them too
 * @returns {Promise<import('../droplets.js').DropletMatrix & {isTable: boolean, cellsByFeatures: boolean,
 *   barcodes: {skip: number, column: number}|null}>} `isTable`: whether its cell list says more of each than a name;
 *   `barcodes`: where that list says the barcodes
 */
export async function matrixMarketDroplets(set, { name, ofSlide, readerOf, signal = null, starts = startsOf(readerOf, { signal }) }) {
  const options = { signal };
  const [head, cellHead, listed] = await Promise.all([
    starts.headOf(set.matrix).catch(error => { throw matrixFailure(set.matrix, error); }),
    headRows(readerOf(set.cells), { signal, most: NAMES_TOLD_BY + 1 }),
    starts.listOf(set.features),
  ]);
  const features = featuresOf(listed, [head.rows, head.columns]);
  const nFeatures = features.ids.length;
  const cellsByFeatures = set.cellsByFeatures ?? head.rows !== nFeatures;
  const [nCells, named] = cellsByFeatures ? [head.rows, head.columns] : [head.columns, head.rows];
  if (named !== nFeatures) throw listsOfAnotherMatrix(set, head, nFeatures, nCells);
  const barcodes = barcodesAt(cellHead);
  const isTable = MAYBE_CELL_TABLE.test(set.cells) && isCellTable(cellHead);
  const { groups, groupOf, local } = featureGroups(features.types, nFeatures);
  const genes = groups.length === 1 ? 0 : groups.findIndex(({ type }) => type === defaultModality(groups.map(group => group.type)));
  const { members, count } = groups[genes];
  // The surface proteins counted in the same droplets lie among the genes.
  const panel = groups.findIndex(({ type }, group) => group !== genes && modalityRole(type) === 'proteins');
  const picked = (values, of = members) => (of === null ? values : of.map(feature => values[feature]));
  const reader = readerOf(set.matrix);
  return {
    name, ofSlide: ofSlide || areBinsOfSlide(cellHead.map(row => row[0] ?? '')), rows: nCells, genes: count, isTable, cellsByFeatures, barcodes,
    readGenes: async () => ({ ids: picked(features.ids), names: picked(features.names) }),
    proteins: panel < 0 ? null : {
      count: groups[panel].count,
      readFeatures: async () => ({ ids: picked(features.ids, groups[panel].members), names: picked(features.names, groups[panel].members) }),
      readEntries: null,
    },
    async readNames(onNames) {
      // A list without barcodes has a header where it is a table.
      const found = await readListColumn(readerOf(set.cells), barcodes ?? { skip: isTable ? 1 : 0, column: 0 }, options, onNames);
      if (found !== nCells) throw listsOfAnotherMatrix(set, head, nFeatures, found);
    },
    async readEntries(onEntries, { proteins = false, onProgress = null, activity = null }) {
      activity?.expect(reader.size);
      const pieces = await textPieces(reader, { signal, activity, onBytes: onProgress === null ? null : read => onProgress(Math.min(1, read / reader.size)) });
      let own = null;
      try {
        await readMatrixMarket(pieces, {
          signal,
          valueType: 'float32',
          onSize() {},
          onEntries(rowsOf, columnsOf, values, entries) {
            const [cells, featuresAt] = cellsByFeatures ? [rowsOf, columnsOf] : [columnsOf, rowsOf];
            if (groupOf === null) {
              onEntries(cells, featuresAt, values, entries);
              return;
            }
            if (own === null || own.cells.length < entries) {
              own = {
                cells: allocateTypedArray(Uint32Array, entries, 'The droplets of the values read'),
                genes: allocateTypedArray(Uint32Array, entries, 'The genes of the values read'),
                values: allocateTypedArray(Float32Array, entries, 'The values read'),
              };
            }
            let kept = 0;
            for (let entry = 0; entry < entries; entry++) {
              const group = groupOf[featuresAt[entry]];
              if (group !== genes && !(proteins && group === panel)) continue;
              own.cells[kept] = cells[entry];
              own.genes[kept] = local[featuresAt[entry]] + (group === genes ? 0 : count);
              own.values[kept++] = values[entry];
            }
            onEntries(own.cells, own.genes, own.values, kept);
          },
        });
      } catch (error) {
        throw matrixFailure(set.matrix, error);
      }
    },
    async mayHoldEveryDroplet() {
      if (this.ofSlide || barcodes === null || !storesFewOnAverage(head.entries, nCells)) return false;
      const stored = firstStored(cellsByFeatures ? head.rowsOf : head.columnsOf);
      return stored.length === 0 || mostStoreFew(stored);
    },
  };
}

/**
 * The droplets of the one matrix some files are; refused where its lists are
 * not among them.
 *
 * @param {Map<string, File>} files
 * @param {{name: string, ofSlide: boolean, readerOf: (path: string) => Object, signal?: AbortSignal|null}} ask
 * @returns {ReturnType<typeof matrixMarketDroplets>}
 */
export async function matrixMarketDropletsOf(files, ask) {
  const sets = matrixMarketSets(files);
  const [set] = datasetsOfFolder(sets);
  if (set !== undefined) return matrixMarketDroplets(set, ask);
  const lacks = [...(sets[0].features === null ? ['features'] : []), ...(sets[0].cells === null ? ['barcodes'] : [])];
  throw new LayoutRefusal(`${sets[0].matrix} came without its list of ${lacks.join(' and its list of ')} (${lacks.map(list => `${list}.tsv.gz`).join(', ')}). Choose the matrix and both lists together, or the folder that holds them.`, { reason: 'droplets-no-lists' });
}
