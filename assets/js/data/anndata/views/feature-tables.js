/**
 * An AnnData that keeps its surface proteins (or hashtags) as a table beside
 * the genes, presented as one of several modalities in MuData's layout
 * (`modalities.js`): the genes are the modality `rna`, the table `prot`
 * (hashtags `hto`), every array read in place.
 *
 * AnnData has one feature axis, so tools keep the proteins of the same
 * cells elsewhere, and the table is found by what it is named
 * (`../../modality-roles.js`):
 *
 * | Kept as | By | Its proteins' names |
 * | --- | --- | --- |
 * | an `obsm` data frame (`obsm['protein_expression']`) | muon, CiteFuse, hand | its columns |
 * | an `obsm` array, dense or sparse | scvi-tools (totalVI) | the list in `uns` its columns are named in (`../../obsm-column-fields.js`) |
 * | a matrix in `uns` (`antibody_X`, `antibody_raw.X`) | curated CITE-seq files on CELLxGENE | the index of `uns['antibody_features']` |
 *
 * One table of each kind is a modality: the first of the `obsm` keys in
 * alphabetical order whose values are measured (a store lists its keys in an
 * order of its own), else the `uns` one. Of the `uns` matrices the raw one
 * is the modality's `X`, and the other its layer under its own name. An
 * `obsm` array whose columns nothing names is left where it is: its columns
 * could not be told apart. What is presented as a modality is not presented
 * in `obsm` or `uns` as well; the embeddings, the graphs, `obs` and the rest
 * of `uns` stay the dataset's.
 *
 * An AnnData has no axis of the table's features, so what the packages write
 * of them (their loadings, their background, their values by dsb) is beside
 * the table: `uns['prot_var']`, a data frame indexed by the features' names,
 * `uns['prot_varm']`, arrays of a row a feature in that order, and
 * `uns['prot_layers']`, matrices of the cells by them. They are the modality's
 * `var`, `varm` and `layers` while that index is the table's features.
 *
 * @module data/anndata/views/feature-tables
 */

import { isArrayNode, isGroup, stringDtype } from '../../../formats/store.js';
import { isAnnDataNumericValueKind } from '../../anndata-value-kinds.js';
import { GENES_MODALITY, TABLE_MODALITIES, tableRole } from '../../modality-roles.js';
import { obsmNameLists } from '../../obsm-column-fields.js';
import { loadFrameStructure, readText } from '../dataframe.js';
import { attributeValue, child, encodingType, frameIndexNode, frameRows, textArrayOf, valueKind } from '../elements.js';
import { isOlderAnnDataLayout } from '../older-layouts.js';
import { modalityList } from './modalities.js';
import { columnsArray, dataFrameView, encodingAttrs, frameIndex, joinPath, valueArray, viewGroup } from './view-nodes.js';

/** Where the proteins of a curated CITE-seq AnnData are in `uns`: their names, the counts, and the values made from them. */
const ANTIBODY_FEATURES = 'antibody_features';
const ANTIBODY_COUNTS = Object.freeze(['antibody_raw.X', 'antibody.raw.X']);
const ANTIBODY_VALUES = Object.freeze(['antibody_X', 'antibody.X']);

/** What of a store the view looks at before it presents it: every element's own node. */
const TABLE_PATHS = Object.freeze([Object.freeze({ path: '', depth: 2 })]);

/**
 * A table as a modality.
 *
 * @typedef {Object} FeatureTable
 * @property {string} name
 * @property {Object} X
 * @property {string[]} features - Their names, in the table's order
 * @property {() => Object} var
 * @property {Object|null} [varm]
 * @property {Map<string, () => Object>} layers
 * @property {{slot: 'obsm'|'uns', keys: string[], own?: string[]}} from - Where the file keeps it (`own`: what of it is
 *   beside it in `uns`), presented nowhere else
 */

/** The shape of a matrix of numbers, dense or sparse, or null for any other element. */
function numbersShape(node) {
  if (isArrayNode(node)) return isAnnDataNumericValueKind(valueKind(node)) && node.shape.length === 2 ? node.shape : null;
  if (!isGroup(node) || !['csr_matrix', 'csc_matrix'].includes(encodingType(node))) return null;
  const shape = attributeValue(node, 'shape');
  return Array.isArray(shape) && shape.length === 2 ? shape.map(Number) : null;
}

/** The columns of a data frame of numbers, one row a cell; null for a frame with a column of anything else. */
function numberColumns(frame, nObs) {
  const order = attributeValue(frame, 'column-order');
  if (!Array.isArray(order) || order.length === 0 || frameRows(frame) !== nObs) return null;
  const names = order.map(String);
  return names.every(name => isArrayNode(frame.get(name)) && isAnnDataNumericValueKind(valueKind(frame.get(name)))) ? names : null;
}

/** The node in `uns` that names the `width` columns of the `obsm` array `key`, or null. */
async function namesNode(uns, key, width, options) {
  for (const list of obsmNameLists(key)) {
    const node = child(uns, list);
    if (encodingType(node) === 'nullable-string-array') await node.load([''], options);
    const text = textArrayOf(node);
    if (text !== null && text.shape.length === 1 && text.shape[0] === width) return node;
  }
  return null;
}

/** A data frame with its columns and its index known (an index of nullable text is a group of its own). */
async function loadFrame(frame, options) {
  await frame.load([{ path: '', depth: 1 }], options);
  await loadFrameStructure(frame, options);
}

/** A frame of the features' names alone. */
const namesFrame = (path, index) => dataFrameView({ path, index, columns: [] });

/** The table `obsm[key]` as a modality `name`, or null when it is no matrix of named features. */
async function obsmTable(root, key, name, nObs, options) {
  const node = root.get('obsm').get(key);
  const from = { slot: /** @type {'obsm'} */ ('obsm'), keys: [key] };
  const varPath = `/mod/${name}/var`;
  if (encodingType(node) === 'dataframe') {
    await loadFrame(node, options);
    const columns = numberColumns(node, nObs);
    if (columns === null) return null;
    const index = () => valueArray({ path: `${varPath}/_index`, dtype: stringDtype({ variable: true, encoding: 'utf-8' }), shape: [columns.length], values: columns, attrs: encodingAttrs('string-array') });
    return { name, X: columnsArray(node, columns), features: columns, var: () => namesFrame(varPath, index()), layers: new Map(), from };
  }
  const shape = numbersShape(node);
  if (shape === null || shape[0] !== nObs || shape[1] === 0) return null;
  const names = await namesNode(child(root, 'uns'), key, shape[1], options);
  return names === null ? null : {
    name, X: node, features: await readText(names, `uns names of obsm['${key}']`, options), var: () => namesFrame(varPath, names), layers: new Map(), from,
  };
}

/** The proteins a file keeps in `uns` as a modality `name`, or null. */
async function unsTable(root, name, nObs, options) {
  const uns = child(root, 'uns');
  const features = child(uns, ANTIBODY_FEATURES);
  if (encodingType(features) !== 'dataframe') return null;
  await loadFrame(features, options);
  const width = frameRows(features);
  const matrixOf = keys => keys.find(key => {
    const shape = numbersShape(child(uns, key));
    return shape !== null && shape[0] === nObs && shape[1] === width;
  });
  const [counts, values] = [matrixOf(ANTIBODY_COUNTS), matrixOf(ANTIBODY_VALUES)];
  const main = counts ?? values;
  if (main === undefined) return null;
  return {
    name,
    X: uns.get(main),
    features: await readText(frameIndexNode(features), `uns['${ANTIBODY_FEATURES}'] index`, options),
    var: () => features,
    layers: new Map(counts === undefined || values === undefined ? [] : [[values, () => uns.get(values)]]),
    from: { slot: /** @type {'uns'} */ ('uns'), keys: [ANTIBODY_FEATURES, ...[counts, values].filter(key => key !== undefined)] },
  };
}

/**
 * A table with what the packages wrote of its features beside it
 * (`uns['<name>_var']`, `uns['<name>_varm']`, `uns['<name>_layers']`), or as
 * it is when nothing is there or it is of other features.
 */
async function withOwnAxis(uns, table, nObs, options) {
  const [varKey, varmKey, layersKey] = [`${table.name}_var`, `${table.name}_varm`, `${table.name}_layers`];
  const own = child(uns, varKey);
  if (encodingType(own) !== 'dataframe') return table;
  await loadFrame(own, options);
  if (frameRows(own) !== table.features.length) return table;
  const names = await readText(frameIndexNode(own), `uns['${varKey}'] index`, options);
  if (table.features.some((name, j) => names[j] !== name)) return table;
  const varm = child(uns, varmKey);
  const layers = child(uns, layersKey);
  if (isGroup(layers)) await layers.load([{ path: '', depth: 1 }], options);
  const made = isGroup(layers) ? layers.keys().filter(key => {
    const shape = numbersShape(layers.get(key));
    return shape !== null && shape[0] === nObs && shape[1] === table.features.length;
  }) : [];
  const { var: kept } = table;
  return {
    ...table,
    var: () => {
      const frame = kept();
      const columnsOf = node => /** @type {string[]} */ (attributeValue(node, 'column-order') ?? []).map(String);
      return dataFrameView({
        path: `/mod/${table.name}/var`,
        index: frameIndex(frame),
        columns: [...columnsOf(frame).map(name => /** @type {[string, () => Object]} */ ([name, () => frame.get(name)])),
          ...columnsOf(own).filter(name => !frame.has(name)).map(name => /** @type {[string, () => Object]} */ ([name, () => own.get(name)]))],
      });
    },
    varm: isGroup(varm) ? varm : null,
    layers: new Map([...table.layers, ...made.map(key => /** @type {[string, () => Object]} */ ([key, () => layers.get(key)]))]),
    from: { ...table.from, own: [varKey, varmKey, layersKey] },
  };
}

/** The feature tables of an AnnData root, at most one a role, in the order MuData lists proteins and hashtags. */
async function featureTables(root, nObs, options) {
  const obsm = child(root, 'obsm');
  const keys = isGroup(obsm) ? [...obsm.keys()].sort() : [];
  /** @type {FeatureTable[]} */
  const tables = [];
  for (const [role, name] of Object.entries(TABLE_MODALITIES)) {
    let table = null;
    for (const key of keys) {
      if (tableRole(key) !== role) continue;
      table = await obsmTable(root, key, name, nObs, options);
      if (table !== null) break;
    }
    if (table === null && role === 'proteins') table = await unsTable(root, name, nObs, options);
    if (table !== null) tables.push(await withOwnAxis(child(root, 'uns'), table, nObs, options));
  }
  return tables;
}

/** Whether the names in a root's `obsm` and `uns` are such that a table of proteins or hashtags may be there. */
function mayKeepTables(root) {
  const obsm = child(root, 'obsm');
  return (isGroup(obsm) && [...obsm.keys()].some(key => tableRole(key) !== null)) || child(child(root, 'uns'), ANTIBODY_FEATURES) !== null;
}

/** A mapping group without some of its children. */
const without = (path, real, drop) => viewGroup({
  path, real, attrs: encodingAttrs('dict'), children: () => new Map(real.keys().filter(key => !drop.has(key)).map(key => [key, () => real.get(key)])),
});

/**
 * An AnnData root with its tables of proteins and hashtags as modalities,
 * or the root itself when it keeps none (or is presented as several
 * modalities already). Reads no value.
 *
 * @param {Object} root
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [options]
 * @returns {Promise<Object>}
 */
export async function withFeatureTables(root, options = {}) {
  if (!isGroup(root) || Array.isArray(root.modalities) || isOlderAnnDataLayout(root)) return root;
  await root.load(TABLE_PATHS, options);
  if (!mayKeepTables(root)) return root;
  const obs = child(root, 'obs');
  if (encodingType(obs) !== 'dataframe') return root;
  await loadFrame(obs, options);
  const nObs = frameRows(obs);
  // An AnnData without a frame of the genes is refused by the reader, which says what is missing.
  if (nObs === null || encodingType(child(root, 'var')) !== 'dataframe') return root;
  const tables = await featureTables(root, nObs, options);
  if (tables.length === 0) return root;
  // An opening knows every expression matrix whole, to price and choose its cells by (`ANNDATA_OPENING_PATHS`): a table's too.
  const matrices = tables.flatMap(({ X, layers }) => [X, ...[...layers.values()].map(make => make())]).filter(isGroup);
  await Promise.all(matrices.map(matrix => matrix.load([{ path: '', depth: Infinity }], options)));

  /** @param {'obsm'|'uns'} slot */
  const moved = slot => new Set(tables.flatMap(({ from }) => [...(from.slot === slot ? from.keys : []), ...(slot === 'uns' ? from.own ?? [] : [])]));
  const cellsFrame = name => namesFrame(`/mod/${name}/obs`, frameIndex(obs));
  const uns = child(root, 'uns');
  const genes = () => viewGroup({
    path: `/mod/${GENES_MODALITY}`,
    attrs: encodingAttrs('anndata'),
    children: new Map([
      ['obs', () => cellsFrame(GENES_MODALITY)],
      // The genes' own parts, and of `uns` what says how their matrix was made.
      ...['var', 'X', 'layers', 'raw', 'varm'].filter(key => root.has(key)).map(key => /** @type {[string, () => Object]} */ ([key, () => root.get(key)])),
      ...(child(uns, 'log1p') === null ? [] : [/** @type {[string, () => Object]} */ (['uns', () => viewGroup({
        path: `/mod/${GENES_MODALITY}/uns`, attrs: encodingAttrs('dict'), children: new Map([['log1p', () => uns.get('log1p')]]),
      })])]),
    ]),
  });
  const table = ({ name, X, var: frame, varm = null, layers }) => viewGroup({
    path: `/mod/${name}`,
    attrs: encodingAttrs('anndata'),
    children: new Map([
      ['obs', () => cellsFrame(name)],
      ['var', frame],
      ['X', () => X],
      ...(varm === null ? [] : [/** @type {[string, () => Object]} */ (['varm', () => varm])]),
      ...(layers.size === 0 ? [] : [/** @type {[string, () => Object]} */ (['layers', () => viewGroup({ path: `/mod/${name}/layers`, attrs: encodingAttrs('dict'), children: layers })])]),
    ]),
  });
  const children = new Map(root.keys().map(key => [key, () => root.get(key)]));
  for (const slot of /** @type {const} */ (['obsm', 'uns'])) {
    const drop = moved(slot);
    if (drop.size > 0) children.set(slot, () => without(joinPath('/', slot), root.get(slot), drop));
  }
  children.set('mod', () => viewGroup({
    path: '/mod',
    attrs: { 'mod-order': [GENES_MODALITY, ...tables.map(({ name }) => name)] },
    children: new Map([[GENES_MODALITY, genes], ...tables.map(each => /** @type {[string, () => Object]} */ ([each.name, () => table(each)]))]),
  }));
  return viewGroup({
    path: '/',
    real: root,
    attrs: encodingAttrs('anndata'),
    children,
    close: reason => root.close?.(reason),
    extra: { modalities: modalityList([GENES_MODALITY, ...tables.map(({ name }) => name)].map(name => ({ name, nCells: nObs }))), defaultModality: GENES_MODALITY },
  });
}
