/**
 * The reader's description of the open dataset for the data mapping and the
 * page: what each element is (`probeMapping`, `probe.js`), what the default
 * expression matrix holds (`_probeExpression`), and the dataset metadata the
 * page shows before any value is read.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes no field.
 *
 * @module data/anndata/reader/mapping-probe
 */

import { defaultGraph, expressionRuleInputs } from '../../data-mapping.js';
import { correctingTool } from '../corrected-layers.js';
import { child, requireMapping, storedElement, validateDataFrame } from '../elements.js';
import { probeColumns, readDataFrameIndex } from '../dataframe.js';
import { readLog1pRecord } from '../uns.js';
import { storedMatrix, regionReader, storedValueFacts, probeElement } from '../probe.js';
import { Hdf5UnsupportedError } from '../../../formats/hdf5/errors.js';
import { ZarrUnsupportedError } from '../../../formats/zarr/errors.js';
import { isCalledCounts } from '../../../utils/field-names.js';
import { SharedWorks, isCancellation } from '../../../utils/abort.js';

/**
 * What each stored matrix's first values say (`matrixValueFacts`), by the
 * matrix as stored and by the base of the log1p they are checked against.
 * @type {WeakMap<Object, SharedWorks>}
 */
const valueFacts = new WeakMap();

/**
 * Whether a matrix holds counts, all whole or some of them estimates,
 * and what its first values say of a log1p,
 * for or against it, in `log1pBase` (`probe.js` `storedValueFacts`): the one
 * home of these facts. Values that do not tell are what the file calls them
 * (`calledCounts`), or none. The data-mapping catalog (`probeMapping`, what the form
 * says) and a matrix pass (`matrix-pass.js` `matrixPassFacts`, what a run
 * is planned and priced by) both ask it of the matrix as stored (a column
 * window's whole matrix), so they read one answer.
 *
 * Read once a matrix and a base by every asker together, each waiting on
 * its own signal (`SharedWorks`), and kept once read. A read that fails is
 * kept by no one: it says which matrix could not be read, and the next ask
 * reads again; nothing is guessed in its place. Null for a matrix whose
 * values are neither integers nor floats.
 *
 * `corrected`: the counts are without their ambient RNA. So is every matrix a
 * result makes of counts (`corrected.js`), of which nothing is read, and a
 * stored layer a tool names so (`corrected-layers.js`). Proteins a result
 * normalizes (`normalized.js`) are no counts, and none of them is read either.
 *
 * @param {Object} stored - The matrix as stored
 * @param {{label: string, cellucid: Object|null, log1pBase?: number|null, read?: (region: Array<[number, number]>) => Promise<ArrayLike<number>>,
 *   signal?: AbortSignal|null}} options - `label`: how a person reads the matrix's path; `cellucid`: the file's `uns['cellucid']`; `read`: the regions of a dense
 *   matrix read already (the opening's), for the first asker
 * @returns {Promise<{counts: boolean, negative: boolean, estimated: boolean, notLog1p: Object|null, log1p: import('../log1p-evidence.js').ShownLog1p, corrected: boolean, mixed?: import('../probe.js').MixedValues}|null>}
 */
export function matrixValueFacts(stored, { label, cellucid, log1pBase = null, read = undefined, signal = null }) {
  if (stored.corrected === true) return Promise.resolve({ counts: true, negative: false, estimated: true, notLog1p: null, log1p: null, corrected: true });
  if (stored.normalized === true) return Promise.resolve({ counts: false, negative: true, estimated: false, notLog1p: null, log1p: false, corrected: false });
  const matrix = stored.columnWindow?.matrix ?? stored;
  const [name, slot] = matrix.path.split('/').reverse();
  const corrected = slot === 'layers' && correctingTool(name) !== null;
  let works = valueFacts.get(matrix);
  if (works === undefined) {
    works = new SharedWorks({ keep: true });
    valueFacts.set(matrix, works);
  }
  return works.run(String(log1pBase), async own => {
    try {
      // The one chunk read on the work's own signal: it stops once every asker left.
      const facts = await storedValueFacts(matrix, { ...(read === undefined ? {} : { read }), log1pBase, corrected }, own);
      if (facts === null) return null;
      if (facts.counts !== null) return { ...facts, corrected: corrected && facts.counts };
      const called = calledCounts(matrix.path ?? '', cellucid);
      return { ...facts, counts: called, estimated: called, corrected: false };
    } catch (error) {
      if (isCancellation(error)) throw error;
      // Stored as this browser never reads it: said as such, with the next step (`open.js` `explainFormatError`).
      if (error instanceof Hdf5UnsupportedError || error instanceof ZarrUnsupportedError) throw error;
      throw Object.assign(new Error(`The first values of ${label} could not be read (${error?.message ?? String(error)}), so whether it holds counts is not known.`, { cause: error }), { code: 'mapping-probe-unread' });
    }
  }, { signal });
}

/**
 * Whether a file calls a matrix's values counts: a layer by its name
 * (`counts` corrected for ambient reads: SoupX, DecontX), `X` by the record
 * of its cells' total counts (`uns['cellucid']['totalCounts']`, by modality
 * in a MuData), which a writer makes of a matrix of counts only. It saw every
 * value, where the reader looks at the first ones.
 */
function calledCounts(path, cellucid) {
  const layer = /(?:^|\/)layers\/([^/]+)$/.exec(path);
  if (layer !== null) return isCalledCounts(layer[1]);
  const X = /^\/?(?:mod\/([^/]+)\/)?X$/.exec(path);
  const totals = X === null ? null : cellucid?.totalCounts;
  return totals !== null && typeof totals === 'object' && typeof (X[1] === undefined ? totals : totals[X[1]])?.field === 'string';
}

export class AnnDataReaderMappingProbeMethods {
  /**
   * Describe, from metadata alone, every element the data-mapping catalog
   * lists: the `obsm` and `obsp` entries, the var columns, `X`, the layers
   * and `raw`, and, for a multimodal store, the same for each modality
   * (`modalities`, null for a store of one feature space). No array value
   * is read but `uns['log1p']` and, for a group with `raw`, the first chunk
   * of a dense float `X` (whether it is scaled, `defaultExpression`, the
   * read the opening made: `_openCells`), and, with `counts`, each matrix's
   * first stored values (`storedValueFacts`: whether it holds counts, and
   * what they say for and against a log1p; null for each without). The opening describes the file without them
   * (`getDatasetMetadata`): the first view reads no matrix value, and a
   * served store's matrix being laid out in the background never holds it
   * back; the data-mapping catalog is completed with them after it.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{counts?: boolean, signal?: AbortSignal|null}} [options] - `signal`
   *   stops this description: its reads, and its wait for the matrices' first
   *   values (read once for every asker, `matrixValueFacts`)
   */
  async probeMapping({ counts = true, signal = null } = {}) {
    this._ensureOpen();
    const root = this._root;
    const format = this._format;
    // What the catalog describes beyond what opening loaded: the graphs, an
    // `obsm` entry that is a group (a dataframe, a sparse matrix), and
    // `uns['log1p']`, of the root and of each modality.
    const probed = ['obsp', 'obsm', 'uns/log1p'];
    await root.load([...probed, ...[...(this._modalities?.keys() ?? [])].flatMap(name => probed.map(path => `mod/${name}/${path}`))], { signal });
    const mappingProbes = name => {
      if (!root.has(name)) return [];
      const group = requireMapping(root.get(name), format, `${format.file} ${name} mapping`);
      return group.keys().map(key => probeElement(key, group.get(key)));
    };
    // Sparse matrices' stored values are probed in the store as it is held,
    // before a subsample's view (`storedValueFacts`).
    const stored = this._fullRoot ?? root;
    const expression = await this._probeExpression(root, format.file, stored, counts, signal);
    let modalities = null;
    if (this._modalities !== null) {
      modalities = await Promise.all([...this._modalities.values()].map(async ({ modality }) => {
        const group = this._root.get(`mod/${modality.name}`);
        const probe = await this._probeExpression(group, `${format.file} modality '${modality.name}'`, stored.get(`mod/${modality.name}`), counts, signal);
        return { name: modality.name, nCells: modality.nCells, ...probe };
      }));
    }
    // A subsample's graphs are stored on every cell and read as their induced
    // subgraph on the open cells (`graph-lines.js` `graphLinesOn`): listed as that graph,
    // its stored entries unknown until it is read.
    const subsetRows = this._cellSubset?.rows ?? null;
    const openGraph = probe => (
      subsetRows !== null && probe.shape?.length === 2
        && probe.shape[0] === subsetRows.nOriginal && probe.shape[1] === subsetRows.nOriginal
        ? { ...probe, shape: [this._nObs, this._nObs], nnz: null }
        : probe
    );
    return {
      nObs: this._nObs,
      nVars: this._nVars,
      // An array whose columns the file names is a table (`reader/obsm-fields.js`).
      obsm: mappingProbes('obsm').map(probe => ({ ...probe, named: this._obsmColumnNames(probe.key) !== null })),
      obsp: mappingProbes('obsp').map(openGraph),
      varColumns: expression.varColumns,
      X: expression.X,
      layers: expression.layers,
      raw: expression.raw,
      log1p: expression.log1p,
      modalities,
      defaultModality: this._defaultModality,
    };
  }

  /**
   * The expression side of one AnnData group (the root, or a modality's):
   * its var count and columns, `X`, layers, `raw` and `uns['log1p']`;
   * whether each matrix holds counts with `counts` (else null).
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  async _probeExpression(group, label, stored = group, counts = true, signal = null) {
    // What each matrix's first stored values tell (`storedValueFacts`):
    // whether it holds counts, and what they say for and against a log1p.
    const log1p = await readLog1pRecord(group, { signal });
    // Of the matrix as stored (`matrixValueFacts`), the opening's reads of the same node reused. Of one a result makes,
    // nothing is read, so it is said whether or not values are asked for.
    const factsOf = async (node, read, storedNode, what) => {
      const facts = counts || storedNode.corrected === true
        ? await matrixValueFacts(storedNode, { label: `${label} ${what}`, cellucid: this._cellucid, log1pBase: log1p?.base ?? null, read: node === storedNode ? read : undefined, signal })
        : null;
      return { counts: facts?.counts ?? null, negative: facts?.negative ?? null, estimated: facts?.estimated ?? false, notLog1p: facts?.notLog1p ?? null, log1p: facts?.log1p ?? null, corrected: facts?.corrected ?? false, ...(facts?.mixed === undefined ? {} : { mixed: facts.mixed }) };
    };
    const format = this._format;
    let raw = null;
    let rawShape = null;
    const rawGroup = child(group, 'raw');
    const rawNode = storedElement(rawGroup, 'X');
    if (rawNode !== null) {
      const rawX = probeElement('X', rawNode);
      rawShape = rawX.shape?.length === 2 ? rawX.shape : [0, 0];
      raw = {
        nVars: rawX.shape?.length === 2 ? rawX.shape[1] : 0,
        X: { storage: rawX.storage, dtype: rawX.dtype, ...await factsOf(rawNode, undefined, child(child(stored, 'raw'), 'X'), 'raw.X') },
        varColumns: rawGroup.has('var') ? probeColumns(rawGroup.get('var'), format, `${label} raw.var`, rawX.shape?.length === 2 ? rawX.shape[1] : null) : [],
      };
    }
    let matrixX = null;
    let nVars = null;
    const node = storedElement(group, 'X');
    if (node !== null) {
      const probe = probeElement('X', node);
      // Whether X is scaled decides between it and raw (`defaultExpression`):
      // asked only when there is a raw to choose.
      const read = regionReader(node);
      const scaled = raw === null || probe.shape?.length !== 2
        ? null
        : (await expressionRuleInputs({ X: storedMatrix(node, probe.shape), rawX: { shape: rawShape }, read })).xScaled;
      matrixX = { storage: probe.storage, dtype: probe.dtype, scaled, ...await factsOf(node, read, stored.get('X'), 'X') };
      nVars = probe.shape?.[1] ?? null;
    }
    const layers = group.has('layers')
      ? await Promise.all(requireMapping(group.get('layers'), format, `${label} layers mapping`).keys()
        .map(async key => {
          const node = group.get('layers').get(key);
          return { ...probeElement(key, node), ...await factsOf(node, undefined, stored.get('layers').get(key), `layers['${key}']`) };
        }))
      : [];
    const varFrame = group.get('var');
    if (nVars === null) {
      const { indexKey } = validateDataFrame(varFrame, format, `${label} var`);
      nVars = (await readDataFrameIndex(varFrame.get(indexKey), format, `${label} var index`, null, false, { signal })).length;
    }
    return {
      nVars,
      varColumns: probeColumns(varFrame, format, `${label} var`, nVars),
      X: matrixX,
      layers,
      raw,
      log1p,
    };
  }

  /**
   * What the page shows of the dataset before any value is read: its title,
   * `uns['cellucid']`, its counts (cells, genes, fields by kind, whether the
   * default graph is there) and the data-mapping probes (`probeMapping`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @returns {Promise<{title: string|null, cellucid: Object|null, stats: Object, probes: Object,
   *   obs_fields: Array<{key: string, kind: string}>}>}
   */
  async getDatasetMetadata() {
    this._ensureOpen();
    const generation = this._generation;
    // No matrix value is read for the first view (`probeMapping`).
    const probes = await this.probeMapping({ counts: false });
    let nCategorical = 0;
    let nContinuous = 0;
    for (const key of this._obsKeys) {
      const info = await this._fieldInfo(key, { withCategories: false });
      if (info.dtype === 'categorical') nCategorical++;
      else if (info.dtype === 'float' || info.dtype === 'int' || info.dtype === 'uint') nContinuous++;
    }
    // The graph a file opens with is the data mapping's default
    // (`defaultGraph`); any other is read only when it is chosen.
    const graph = defaultGraph(probes.obsp.map(item => item.key), { modality: this._defaultModality ?? null });
    const hasConnectivity = graph !== null && await this.hasConnectivities(graph);
    const title = await this._title;
    this._assertGeneration(generation, 'building dataset metadata');
    return {
      title,
      cellucid: this._cellucid,
      stats: {
        n_cells: this._nObs,
        n_genes: this.hasExpressionMatrix ? this._nVars : 0,
        n_obs_fields: this._obsKeys.length,
        n_categorical_fields: nCategorical,
        n_continuous_fields: nContinuous,
        has_connectivity: hasConnectivity,
      },
      probes,
      obs_fields: this._obsKeys.map(key => ({ key, kind: 'unknown' })),
    };
  }
}
