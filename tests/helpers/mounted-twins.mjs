/**
 * Twin datasets for the contract of mounted elements
 * (`tests/mounted-elements-contract.test.mjs`): the same dataset twice,
 * once with a set of elements stored in the file, once without them and
 * with the same elements computed (kept in the computed store on their
 * scope's rows) and mounted. Whatever the reader answers about an element
 * of the first, it must answer about the second.
 *
 * The elements are said once, by original position (`ELEMENT_VALUES`), and
 * each twin is made from that: the stored one places them on the file's
 * rows, with what a cell outside the scope holds (the missing category,
 * NaN, a masked value, no edge); the computed one puts the scope's cells in
 * ascending original position, as a kernel hands them over. Of every form a
 * slot takes: a data frame of the cells and one of the genes (the stored
 * one indexed by the names of their rows), one cell (stored as its row,
 * as scanpy's `iroot`) and cells (stored as their names, as Palantir's
 * waypoints), the computed ones as original positions; and a table of rows
 * of its own (stored as text and numbers, its index counting the rows, as
 * pandas writes one), its text as codes in the computed one.
 */

import { priorityPositions } from '../../assets/js/data/anndata/priority-layout.js';
import { SUBSAMPLE_SPEC_VERSION } from '../../assets/js/data/subsample.js';
import { annData, array, categorical, dataFrame, dense, group, mapping, nullable, sparse, strings, zarrEntries } from './anndata-store.mjs';

/** The genes of every twin, and of a MuData twin's second modality. */
export const GENES = Object.freeze(['G0', 'G1', 'G2', 'G3', 'G4', 'G5']);
export const PROTEINS = Object.freeze(['P0', 'P1', 'P2']);

/** The seed a priority-ordered twin is ordered by. */
export const PRIORITY_SEED = 11;

/** Categories of the computed clustering. */
export const CLUSTERS = Object.freeze(['c0', 'c1', 'c2', 'c3', 'c4']);

/**
 * The elements, each a function of a cell's original position (or of a
 * gene): what the stored twin holds at the file row of that cell and the
 * computed twin at its scope row.
 */
export const ELEMENT_VALUES = Object.freeze({
  leiden: p => (p % 7 === 3 ? -1 : (p * 3) % CLUSTERS.length),
  pseudotime: p => (p % 11 === 5 ? NaN : Math.fround(p / 1000)),
  n_neighbors: p => (p * 13) % 97,
  is_root: p => (p % 5 === 0 ? 1 : 0),
  umap: (p, column) => Math.fround(Math.sin(p * (column + 1)) * 10),
  pca: (p, column) => Math.fround(Math.cos(p + column * 0.7)),
  variable: gene => (gene % 2 === 0 ? 1 : 0),
  loading: (gene, column) => Math.fround(gene - column * 0.5),
  fates: (p, column) => Math.fround(((p * (column + 3)) % 17) / 17),
  trends: (gene, column) => (gene === 1 ? NaN : Math.fround(gene * 0.25 + column)),
});

/** The columns of the data frame of the cells (named as fates are: one with a space) and of the genes (a grid). */
export const FATE_COLUMNS = Object.freeze(['Alpha', 'Beta cells', 'Delta']);
export const TREND_COLUMNS = Object.freeze(['0.0', '0.5']);

/** The rows of the table: a pair of clusters, the ligand between them (one of `LIGANDS`) and its rank. */
export const LIGANDS = Object.freeze(['CCL5', 'MIF', 'LGALS9 & Zellen']);
export const PAIRS = Object.freeze([[0, 1, 1, 0.01], [3, 1, 0, 0.5], [0, 0, 2, NaN], [4, 2, 1, 1]]);

/** The neighbors of the cell at scope row `row` among `n` scope rows: a ring, symmetric, with one long edge a row. */
function ringLines(n) {
  const lines = Array.from({ length: n }, () => new Map());
  const join = (a, b, weight) => {
    if (a === b) return;
    lines[a].set(b, weight);
    lines[b].set(a, weight);
  };
  for (let row = 0; row < n; row++) {
    join(row, (row + 1) % n, Math.fround(0.5 + (row % 4) * 0.125));
    join(row, (row * 7 + 3) % n, Math.fround(0.25));
  }
  return lines.map(line => [...line].sort((a, b) => a[0] - b[0]));
}

/** A symmetric graph as CSR arrays over `n` rows, from lines named by `rowOf(i)` (the row of line `i`'s cell; -1: none). */
function csrOf(n, lines, rowOf) {
  const placed = Array.from({ length: n }, () => []);
  lines.forEach((line, i) => {
    const row = rowOf(i);
    for (const [j, weight] of line) placed[row].push([rowOf(j), weight]);
  });
  const indptr = new Int32Array(n + 1);
  const indices = [];
  const data = [];
  placed.forEach((line, row) => {
    for (const [column, weight] of line.sort((a, b) => a[0] - b[0])) {
      indices.push(column);
      data.push(weight);
    }
    indptr[row + 1] = indices.length;
  });
  return { indptr, indices: Int32Array.from(indices), data: Float32Array.from(data) };
}

/** The genes of raw's axis in a twin whose gene-axis elements are raw's: more than `var`'s, as `adata.raw = adata` keeps them. */
export const RAW_GENES = Object.freeze([...GENES, 'G6', 'G7']);

/**
 * The description of a pair of twins.
 *
 * @param {{n?: number, order?: 'original'|'priority', scope?: Uint32Array|null, modalities?: boolean,
 *   own?: 'rna'|'prot'|null, raw?: boolean, nullableText?: boolean}} [options] -
 *   `n`: cells; `order`: the file's row order; `scope`: the cells the elements were computed on (ascending
 *   original positions; null: every cell); `modalities`: a MuData store of two modalities (`rna` measured every
 *   cell, `prot` every other one), whose gene-axis elements are `own`'s, else `rna`'s; `own`: the modality every
 *   element is the own of but the graph (its per-cell ones on its rows, presented on the cells as
 *   `<own>:<key>`), computed on the cells of the scope it measured; `raw`: the gene-axis elements are on raw's
 *   axis (`raw.var`, `raw.varm`), whose genes are more than `var`'s; `nullableText`: text is stored in pandas' own
 *   string type (`nullable-string-array`), as anndata writes every index with pandas 3: the index of every frame, and
 *   the categories of the file's own column (what a computed element is written as, the stored twin holds so)
 * @returns {{n: number, originals: Uint32Array, scope: Uint32Array|null, stored: Object, base: Object,
 *   elements: Array<Object>, refs: Array<{slot: string, key: string, modality: string|null}>,
 *   presented: Array<{slot: string, key: string, modality: string|null}>, at: (key: string) => string,
 *   own: string|null, raw: boolean}}
 *   `stored`, `base`: the two trees (`anndata-store.mjs`); `elements`: the element specs the computed
 *   store takes (`computed-format.js` `ElementSpec`); `originals`: the original position of each file row;
 *   `scope`: the cells computed on (null: every cell); `presented`: each element as the root presents it;
 *   `at(key)`: the name the cells are shown an element under
 */
export function describeTwins({ n = 240, order = 'original', scope: asked = null, modalities = false, own = null, raw = false, nullableText = false } = {}) {
  if (own !== null && !modalities) throw new TypeError('An element is a modality\'s own in a MuData twin.');
  const originals = order === 'priority' ? priorityPositions(PRIORITY_SEED, n) : Uint32Array.from({ length: n }, (_, i) => i);
  const fileRowOf = new Int32Array(n);
  originals.forEach((position, row) => { fileRowOf[position] = row; });
  // The file rows each modality has a row for, in its row order: RNA every cell, the proteins every other one.
  const modalityRows = { rna: Uint32Array.from({ length: n }, (_, row) => row), prot: Uint32Array.from({ length: Math.ceil(n / 2) }, (_, i) => i * 2) };
  // The rows the per-cell elements are on (the file's, or the modality's), by the original position of each one's cell.
  const rowOriginals = own === null ? originals : Uint32Array.from(modalityRows[own], row => originals[row]);
  // The scope: the cells asked for that the modality measured (a computation on a modality's matrix runs on those).
  const measured = new Set(rowOriginals);
  const chosen = asked === null ? Uint32Array.from({ length: n }, (_, i) => i) : asked;
  const cells = Uint32Array.from([...chosen].filter(position => measured.has(position)));
  const scope = cells.length === n ? null : cells;
  const inScope = new Int32Array(n).fill(-1);
  cells.forEach((position, row) => { inScope[position] = row; });
  const nRows = rowOriginals.length;
  const whole = rowOriginals.every(position => inScope[position] >= 0);
  // Each row's value of a per-cell element, or `outside` where its cell is not in scope.
  const byRow = (Type, value, outside, width = 1) => {
    const out = new Type(nRows * width);
    for (let row = 0; row < nRows; row++) {
      for (let column = 0; column < width; column++) out[row * width + column] = inScope[rowOriginals[row]] < 0 ? outside : value(rowOriginals[row], column);
    }
    return out;
  };
  const byScope = (Type, value, width = 1) => {
    const out = new Type(cells.length * width);
    cells.forEach((position, row) => {
      for (let column = 0; column < width; column++) out[row * width + column] = value(position, column);
    });
    return out;
  };
  const outsideMask = Uint8Array.from({ length: nRows }, (_, row) => (inScope[rowOriginals[row]] < 0 ? 1 : 0));
  const lines = ringLines(cells.length);
  const storedGraph = csrOf(n, lines, i => fileRowOf[cells[i]]);
  const scopeGraph = csrOf(cells.length, lines, i => i);
  const genes = own === 'prot' ? PROTEINS : raw ? RAW_GENES : GENES;
  const names = Array.from({ length: n }, (_, row) => `cell-${originals[row]}`);
  // One cell of the scope and some others in an order of their own (a root, its waypoints): their rows are not their
  // original positions in a priority-ordered file, nor on a modality's rows.
  const root = cells[Math.floor((cells.length * 2) / 3)];
  const waypoints = Uint32Array.from([cells[cells.length - 1], cells[0], cells[Math.floor(cells.length / 2)], root]);
  const rowOfCell = position => rowOriginals.indexOf(position);

  const text = values => (nullableText ? nullable('nullable-string-array', values, new Uint8Array(values.length)) : strings(values));
  const textFrame = (frameNames, columns = {}) => dataFrame({ _index: text(frameNames), ...columns }, { columnOrder: Object.keys(columns) });

  // What every twin holds of its own: one stored column of each kind, an embedding, a graph.
  const ownObs = () => ({
    batch: categorical(Int8Array.from({ length: n }, (_, row) => originals[row] % 3), text(['a', 'b', 'c'])),
    depth: array(Float32Array.from({ length: n }, (_, row) => originals[row] / 10), { dtype: '<f4' }),
    ...(order === 'priority' ? { cellucid_original_position: array(originals, { dtype: '<u4' }) } : {}),
  });
  const ownObsm = () => ({
    X_draw: dense(Float32Array.from({ length: n * 2 }, (_, i) => Math.cos(originals[i >> 1] + (i & 1))), [n, 2]),
  });
  const expression = (rows, count, seedOf) => dense(Float32Array.from({ length: rows * count }, (_, i) => (seedOf(i) % 5 === 0 ? (i % 9) : 0)), [rows, count]);
  const priority = order !== 'priority' ? {} : {
    cellucid: mapping({
      priority: mapping({
        seed: array([BigInt(PRIORITY_SEED)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
        specVersion: array([BigInt(SUBSAMPLE_SPEC_VERSION)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
        nObs: array([BigInt(n)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
      }),
    }),
  };

  // The elements as the file stores them, on its rows (a modality's own on the modality's rows).
  const storedColumns = {
    leiden: categorical(byRow(Int8Array, ELEMENT_VALUES.leiden, -1), [...CLUSTERS]),
    pseudotime: array(byRow(Float32Array, ELEMENT_VALUES.pseudotime, NaN), { dtype: '<f4' }),
    n_neighbors: whole
      ? array(byRow(Int32Array, ELEMENT_VALUES.n_neighbors, 0), { dtype: '<i4' })
      : nullable('nullable-integer', byRow(Int32Array, ELEMENT_VALUES.n_neighbors, 0), outsideMask, { valuesDtype: '<i4' }),
    is_root: whole
      ? array(Array.from(byRow(Uint8Array, ELEMENT_VALUES.is_root, 0), Boolean), { dtype: '|b1' })
      : nullable('nullable-boolean', Array.from(byRow(Uint8Array, ELEMENT_VALUES.is_root, 0), Boolean), outsideMask),
  };
  // A data frame's columns, each of its rows: column `j` of rows of `width` values.
  const frameColumns = (values, width, columns) => Object.fromEntries(columns.map((name, j) => [name, array(Float32Array.from({ length: values.length / width }, (_, row) => values[row * width + j]), { dtype: '<f4' })]));
  const rowNames = Array.from(rowOriginals, position => `cell-${position}`);
  const storedObsm = {
    X_umap: dense(byRow(Float32Array, ELEMENT_VALUES.umap, NaN, 2), [nRows, 2]),
    X_zpca: dense(byRow(Float32Array, ELEMENT_VALUES.pca, NaN, 4), [nRows, 4]),
    zfates: dataFrame({ _index: text(rowNames), ...frameColumns(byRow(Float32Array, ELEMENT_VALUES.fates, NaN, 3), 3, FATE_COLUMNS) }, { columnOrder: [...FATE_COLUMNS] }),
  };
  const storedObsp = {
    neighbors_graph: sparse({ ...storedGraph, shape: [n, n] }),
  };
  const storedVar = { z_variable: array(Array.from(genes, (_, gene) => Boolean(ELEMENT_VALUES.variable(gene))), { dtype: '|b1' }) };
  const trends = Float32Array.from({ length: genes.length * 2 }, (_, i) => ELEMENT_VALUES.trends(i >> 1, i & 1));
  const storedVarm = {
    zPCs: dense(Float32Array.from({ length: genes.length * 2 }, (_, i) => ELEMENT_VALUES.loading(i >> 1, i & 1)), [genes.length, 2]),
    zTrends: dataFrame({ _index: text([...genes]), ...frameColumns(trends, 2, TREND_COLUMNS) }, { columnOrder: [...TREND_COLUMNS] }),
  };
  const unsValue = { params: { n_neighbors: 15, method: 'ring' }, connectivities_key: 'neighbors_graph' };
  const storedUns = {
    zneighbors: mapping({
      connectivities_key: array(['neighbors_graph'], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } }),
      params: mapping({
        method: array(['ring'], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } }),
        n_neighbors: array([15n], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
      }),
    }),
    // The cell as its row (the file's, or its modality's), and the cells as the names of theirs.
    zroot: array([BigInt(rowOfCell(root))], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } }),
    zwaypoints: strings(Array.from(waypoints, position => rowNames[rowOfCell(position)])),
    zz_pairs: dataFrame({
      _index: array(Array.from(PAIRS, (_, row) => BigInt(row)), { dtype: '<i8' }),
      source: strings(PAIRS.map(([source]) => CLUSTERS[source])),
      target: strings(PAIRS.map(([, target]) => CLUSTERS[target])),
      ligand: strings(PAIRS.map(([,, ligand]) => LIGANDS[ligand])),
      rank: array(Float32Array.from(PAIRS, ([,,, rank]) => rank), { dtype: '<f4' }),
    }, { columnOrder: ['source', 'target', 'ligand', 'rank'] }),
  };

  // The same elements as a computation hands them over, on the scope's rows.
  const features = modalities ? own ?? 'rna' : null;
  const [varSlot, varmSlot] = raw ? ['raw.var', 'raw.varm'] : ['var', 'varm'];
  const elements = [
    { slot: 'obs', key: 'leiden', modality: own, role: 'final', column: { kind: 'categorical', codes: byScope(Int32Array, ELEMENT_VALUES.leiden), categories: [...CLUSTERS], ordered: false } },
    { slot: 'obs', key: 'pseudotime', modality: own, role: 'final', column: { kind: 'numbers', values: byScope(Float32Array, ELEMENT_VALUES.pseudotime) } },
    { slot: 'obs', key: 'n_neighbors', modality: own, role: 'intermediate', column: { kind: 'numbers', values: byScope(Int32Array, ELEMENT_VALUES.n_neighbors) } },
    { slot: 'obs', key: 'is_root', modality: own, role: 'final', column: { kind: 'booleans', values: byScope(Uint8Array, ELEMENT_VALUES.is_root) } },
    { slot: 'obsm', key: 'X_umap', modality: own, role: 'final', array: { values: byScope(Float32Array, ELEMENT_VALUES.umap, 2), shape: [cells.length, 2] } },
    { slot: 'obsm', key: 'X_zpca', modality: own, role: 'intermediate', array: { values: byScope(Float32Array, ELEMENT_VALUES.pca, 4), shape: [cells.length, 4] } },
    { slot: 'obsp', key: 'neighbors_graph', role: 'intermediate', sparse: { format: 'csr', shape: [cells.length, cells.length], ...scopeGraph } },
    { slot: varSlot, key: 'z_variable', modality: features, role: 'final', column: { kind: 'booleans', values: Uint8Array.from(genes, (_, gene) => ELEMENT_VALUES.variable(gene)) } },
    { slot: varmSlot, key: 'zPCs', modality: features, role: 'intermediate', array: { values: Float32Array.from({ length: genes.length * 2 }, (_, i) => ELEMENT_VALUES.loading(i >> 1, i & 1)), shape: [genes.length, 2] } },
    { slot: 'uns', key: 'zneighbors', modality: own, role: 'intermediate', value: unsValue },
    { slot: 'obsm', key: 'zfates', modality: own, role: 'final', frame: { values: byScope(Float32Array, ELEMENT_VALUES.fates, 3), shape: [cells.length, 3], columns: [...FATE_COLUMNS] } },
    { slot: varmSlot, key: 'zTrends', modality: features, role: 'final', frame: { values: trends, shape: [genes.length, 2], columns: [...TREND_COLUMNS] } },
    { slot: 'uns', key: 'zroot', modality: own, role: 'final', cell: root },
    { slot: 'uns', key: 'zwaypoints', modality: own, role: 'final', cells: waypoints },
    {
      slot: 'uns', key: 'zz_pairs', modality: own, role: 'final', labeling: { key: 'leiden', categories: [...CLUSTERS] },
      table: {
        columns: [
          { name: 'source', kind: 'labels', codes: Int32Array.from(PAIRS, ([source]) => source) },
          { name: 'target', kind: 'labels', codes: Int32Array.from(PAIRS, ([, target]) => target) },
          { name: 'ligand', kind: 'text', codes: Int32Array.from(PAIRS, ([,, ligand]) => ligand), texts: [...LIGANDS] },
          { name: 'rank', kind: 'numbers', values: Float32Array.from(PAIRS, ([,,, rank]) => rank) },
        ],
      },
    },
  ];
  const refs = elements.map(element => ({ slot: element.slot, key: element.key, modality: element.modality ?? null }));
  const onCells = ref => ref.slot === 'obs' || ref.slot === 'obsm';
  const presented = refs.map(ref => (ref.modality !== null && onCells(ref) ? { slot: ref.slot, key: `${ref.modality}:${ref.key}`, modality: null } : ref));
  const elementKeys = new Set(refs.filter(onCells).map(ref => ref.key));
  const at = key => (own !== null && elementKeys.has(key) ? `${own}:${key}` : key);

  const tree = withElements => {
    const globalCells = own === null && withElements;
    const ownCells = own !== null && withElements;
    const obs = { ...ownObs(), ...(globalCells ? storedColumns : {}) };
    const obsFrame = dataFrame({ _index: text(names), ...obs }, { columnOrder: Object.keys(obs) });
    const obsm = mapping({ ...ownObsm(), ...(globalCells ? storedObsm : {}) });
    const obsp = mapping(withElements ? storedObsp : {});
    const uns = mapping({ ...priority, ...(globalCells ? storedUns : {}) });
    const varm = mapping(withElements && !raw ? storedVarm : {});
    if (!modalities) {
      const rawGroup = !raw ? {} : {
        raw: group({ X: expression(n, RAW_GENES.length, i => i + 1), var: textFrame([...RAW_GENES], withElements ? storedVar : {}), varm: mapping(withElements ? storedVarm : {}) }),
      };
      return annData({ X: expression(n, GENES.length, i => i), obs: obsFrame, var: textFrame([...GENES], withElements && !raw ? storedVar : {}), obsm, obsp, uns, varm, ...rawGroup });
    }
    // A MuData store: the RNA measured on every cell, the proteins on every other one.
    const obsmap = row => (row % 2 === 0 ? row / 2 + 1 : 0);
    const modality = name => {
      const rows = modalityRows[name];
      const mine = ownCells && own === name;
      const columns = mine ? storedColumns : {};
      const frame = dataFrame({ _index: text(Array.from(rows, row => names[row])), ...columns }, { columnOrder: Object.keys(columns) });
      const featureNames = name === 'prot' ? PROTEINS : GENES;
      const holds = withElements && features === name;
      return annData({
        X: name === 'prot'
          ? dense(Float32Array.from({ length: rows.length * PROTEINS.length }, (_, i) => i % 4), [rows.length, PROTEINS.length])
          : expression(n, GENES.length, i => i),
        obs: frame,
        var: textFrame([...featureNames], holds ? storedVar : {}),
        ...(holds || name === 'rna' ? { varm: mapping(holds ? storedVarm : {}) } : {}),
        ...(mine ? { obsm: mapping(storedObsm), uns: mapping(storedUns) } : {}),
      });
    };
    return group({
      obs: obsFrame,
      obsm,
      obsp,
      uns,
      obsmap: group({ rna: array(Uint32Array.from({ length: n }, (_, row) => row + 1), { dtype: '<u4' }), prot: array(Uint32Array.from({ length: n }, (_, row) => obsmap(row)), { dtype: '<u4' }) }, {}),
      mod: group({ rna: modality('rna'), prot: modality('prot') }, { 'mod-order': ['rna', 'prot'] }),
    }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0', axis: 0 });
  };
  return { n, originals, scope, stored: tree(true), base: tree(false), elements, refs, presented, at, own, raw };
}

/**
 * A described tree as a folder of files a person picked (a Zarr store's
 * keys, each a `File`): what the reader worker opens.
 *
 * @param {Object} tree
 * @param {string} rootName
 * @returns {{files: Map<string, File>, rootName: string}}
 */
export function pickedFolder(tree, rootName) {
  const files = new Map();
  for (const [key, bytes] of zarrEntries(tree)) files.set(key, new File([bytes], key.slice(key.lastIndexOf('/') + 1), { lastModified: 1_700_000_000_000 }));
  return { files, rootName };
}
