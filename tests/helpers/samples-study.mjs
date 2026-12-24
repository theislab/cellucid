/** A study whose donors a site sets apart, and the Samples analysis run on it as the page runs it. */

import { executeOperation } from '../../assets/js/app/analysis/operations/operation-handlers.js';
import { mapSamples } from '../../assets/js/app/analysis/stats/samples-run.js';

/**
 * A study of twelve donors, 40 cells each, half of them T cells and half B
 * cells but for donor 10, who has no B cell, and donor 11, who has four. A
 * site doubles half the genes of the T cells; the collection says the same of
 * the donors under other names. `deep`: how many times the counts each donor was measured.
 */
export const DONORS = 12;
export const EACH = 40;
export const siteOf = donor => donor % 2;
export function study({ deep = () => 1 } = {}) {
  const donorOf = cell => Math.floor(cell / EACH);
  const pointCount = DONORS * EACH;
  const every = valueOf => Array.from({ length: pointCount }, (_, cell) => valueOf(cell));
  const typeOf = cell => {
    const [donor, at] = [donorOf(cell), cell % EACH];
    return donor === 10 ? 0 : donor === 11 ? Number(at >= 36) : at % 2;
  };
  // A noise of the donor and the gene, the same each time.
  const noise = (donor, gene) => ((donor * 7 + gene * 13 + donor * gene * 5) % 9) - 4;
  const genes = Array.from({ length: 30 }, (_, gene) => `g${gene}`);
  const columns = Object.fromEntries(genes.map((name, gene) => [name, Float32Array.from(every(cell => {
    const donor = donorOf(cell);
    return deep(donor) * (20 + noise(donor, gene)) * (typeOf(cell) === 0 && gene < 15 && siteOf(donor) === 1 ? 2 : 1);
  }))]));
  const category = (codeOf, categories) => ({ codes: Uint8Array.from(every(codeOf)), missingCode: 255, categories, colors: categories.map((_, at) => `#00000${at % 10}`) });
  return {
    pointCount, genes, columns,
    fields: {
      site: category(cell => siteOf(donorOf(cell)), ['north', 'south']),
      collection_id: category(cell => 1 - siteOf(donorOf(cell)), ['c0', 'c1']),
      sex: category(cell => (donorOf(cell) >> 1) % 2, ['f', 'm']),
      age: { values: Float64Array.from(every(cell => 20 + 3 * donorOf(cell))) },
      phase: category(cell => cell % 3, ['G1', 'S', 'G2']),
      organ: category(() => 0, ['heart']),
      plate: category(cell => donorOf(cell), Array.from({ length: DONORS }, (_, at) => `p${at}`)),
    },
    donors: { name: 'donor', codes: Uint8Array.from(every(donorOf)), missingCode: 255, categories: Array.from({ length: DONORS }, (_, at) => `D${at}`) },
    types: { field: 'cell_type', names: ['T cell', 'B cell'], codes: Int32Array.from(every(typeOf)) },
  };
}

/** The analysis run on a study; `read`: how many of its first cells genes are read for (null: every one); `workers`: the answers come in another order than asked. */
export function samplesOf(data, { fields = null, types = data.types, matrix = 'X', read = null, workers = 0, ...more } = {}) {
  let asked = 0;
  return mapSamples({
    dataLayer: {
      state: { pointCount: data.pointCount },
      resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
      geneCellsOf: async () => (read === null ? null : { cells: read, of: data.pointCount }), matrixHoldsCounts: () => true, getGeneKeys: async () => data.genes, getAvailableVariables: () => data.genes.map(key => ({ key })),
      readGeneColumn: async gene => ({ fieldIndex: 0, values: data.columns[gene], owned: false }),
    },
    computeManager: {
      init: async () => {}, selectBackend: () => (workers === 0 ? 'cpu' : 'worker'), getStatus: () => ({ worker: { stats: { poolSize: workers } } }), workerPool: () => null,
      broadcast: async (operation, payloadFor) => [executeOperation(operation, payloadFor(0))],
      async execute(operation, payload) {
        for (let turns = workers === 0 ? 0 : 5 - (asked++ % 5); turns > 0; turns--) await null;
        return executeOperation(operation, payload);
      },
    },
  }, {
    samples: data.donors, cells: Uint32Array.from({ length: data.pointCount }, (_, cell) => cell), types, matrix, minCellsPerSample: 10, genesTaken: 500, components: 5,
    fields: { names: fields ?? Object.keys(data.fields), asked: fields !== null }, readField: async name => ({ name, ...data.fields[name] }), ...more,
  });
}
