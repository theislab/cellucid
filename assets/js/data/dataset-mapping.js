/**
 * The data mapping a loaded dataset is shown with, and the embedding
 * references a session uses to name one of its layouts.
 *
 * A data mapping (see `data-mapping.js`) names, for one dataset, the embeddings
 * it can be shown with and each dimension's default, the vector fields bound
 * to embeddings, the neighbor graph, gene names, expression matrix, each
 * matrix's log1p, the highly variable genes, the latent space and, for a
 * multimodal dataset, the modality. It is
 * recorded in every session fingerprint, so a session is restored only onto
 * the same mapping.
 *
 * Every dataset is read as an AnnData store -- an `.h5ad`, a Zarr store, or
 * any other input format presented as one -- opened here, from a link or a
 * catalog, or served by Python or R, and states the mapping it is shown with
 * as the `defaults` of its candidate catalog (its `candidates` route),
 * because the graph and expression matrix in use are not visible in the
 * identity.
 *
 * An embedding reference names one layout: an AnnData `obsm` key with the
 * 0-based columns plotted.
 *
 * @module data/dataset-mapping
 */

import {
  ANNDATA_KIND,
  DIMENSION_SLOTS,
  expressionMatrixName,
  requireMappingModality,
  validateDataMapping,
  validateEmbeddingRef,
} from './data-mapping.js';
import { isObjectRecord } from '../utils/exact-record.js';
import { formatCount, formatSignificant } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';

/**
 * The clause a mapping-choice refusal gives for a group the open dataset
 * cannot change ("This session was saved with ..., which cannot be changed
 * for this dataset").
 */
export const UNCHANGEABLE_GROUP_CLAUSE = 'cannot be changed for this dataset';

/** The words every mapping group is named with in a sentence. */
export const MAPPING_GROUP_LABELS = Object.freeze({
  knn: 'neighbor graph',
  modality: 'modality',
  geneNames: 'gene names',
  expression: 'expression matrix',
  log1p: 'expression transform',
  highlyVariable: 'highly variable genes',
  latent: 'latent space',
  vectorFields: 'vector fields',
});

/**
 * One group value as a sentence names it: `obsp['connectivities']`, `the var
 * index`, `var column 'gene_symbols'`, `layers['counts']`, `obsm['X_scVI']`,
 * `obsm['velocity_umap'] on X_umap[0,1]`, `none`.
 *
 * @param {string} group
 * @param {*} value
 * @returns {string}
 */
export function describeMappingGroupValue(group, value) {
  if (group === 'modality') return value === undefined ? 'no modality' : `'${value}'`;
  if (value === null) return 'none';
  if (group === 'vectorFields') {
    if (value.length === 0) return 'none';
    return value.map(binding => (
      `obsm['${binding.key}'] on ${binding.embedding.key}[${binding.embedding.columns.join(',')}]`
    )).join(', ');
  }
  if (group === 'knn') return `obsp['${value}']`;
  if (group === 'latent') return `obsm['${value}']`;
  if (group === 'geneNames') {
    return value === 'index' ? 'the var index' : `var column '${value.slice('column:'.length)}'`;
  }
  if (group === 'expression') {
    return expressionMatrixName(value);
  }
  if (group === 'highlyVariable') return `var column '${value}'`;
  if (group === 'log1p') {
    const matrices = Object.keys(value);
    if (matrices.length === 0) return 'values as stored';
    return `log1p of ${matrices.map(matrix => (
      `${expressionMatrixName(matrix)} (${describeLog1pBase(value[matrix].base)})`
    )).join(', ')}`;
  }
  return JSON.stringify(value);
}

/**
 * What is said of how matrices are read, as a step names it: "log1p of X
 * (base 2)", "X as stored", and "X as the file says" where a word is taken
 * back (null).
 *
 * @param {Record<string, {base: number|null}|false|null>} words
 * @returns {string}
 */
export function describeLog1pSaid(words) {
  return Object.entries(words).map(([matrix, word]) => {
    const name = expressionMatrixName(matrix);
    if (word === null) return `${name} as the file says`;
    return word === false ? `${name} as stored` : `log1p of ${name} (${describeLog1pBase(word.base)})`;
  }).join(', ');
}

function describeLog1pBase(base) {
  return base === null ? 'base e' : `base ${base}`;
}

/**
 * The matrices read as stored although the file records `uns['log1p']`,
 * their values refuting it (`defaultLog1p`'s `refuted`), said in one short
 * line (`text`) and why (`detail`, behind it): '' for none.
 *
 * @param {ReadonlyArray<{matrix: string, value: number|null, total: number|null}>} refuted - `value` null: the
 *   values show it by themselves, no size of one
 * @returns {{text: string, detail: string}}
 */
export function describeLog1pRefuted(refuted) {
  if (refuted.length === 0) return { text: '', detail: '' };
  const namesOf = entries => entries.map(entry => expressionMatrixName(entry.matrix)).join(', ');
  const [tooLarge, unlogged] = [refuted.filter(({ value }) => value !== null), refuted.filter(({ value }) => value === null)];
  const why = [];
  let holds = '';
  if (tooLarge.length > 0) {
    const largest = tooLarge.reduce((a, b) => (b.value > a.value ? b : a));
    const shown = largest.value >= 1000 ? formatCount(Math.round(largest.value)) : formatSignificant(largest.value, 4);
    const total = largest.total === null ? 'more than any number' : `about ${largest.total.toExponential(1)}, more than any cell’s`;
    holds = ` (holds ${shown})`;
    why.push(`the first stored values of ${namesOf(tooLarge)} reach ${shown}: undoing log1p would give one cell a total of ${total}, so they were never log1p`);
  }
  if (unlogged.length > 0) why.push(`the first stored values of ${namesOf(unlogged)} are counts scaled in each cell, as they stand`);
  return {
    text: `Values: as stored — ${namesOf(refuted)} not log1p${holds}.`,
    detail: `The file records uns['log1p'], but ${why.join('; and ')}. ` +
      'Fold changes use the values as stored; choose log1p under Values to read them as log1p anyway.',
  };
}

/**
 * The matrices read as log1p for what their values show, the file recording
 * none of it (`defaultLog1p`'s `shown`): how that was guessed, in a few words
 * (`text`), and why (`detail`, behind it); '' for none.
 *
 * @param {ReadonlyArray<{matrix: string, base: number|null}>} shown
 * @returns {{text: string, detail: string}}
 */
export function describeLog1pShown(shown) {
  if (shown.length === 0) return { text: '', detail: '' };
  const said = [...new Set(shown.map(({ base }) => base))].map(base => `${shown.filter(entry => entry.base === base).map(({ matrix }) => expressionMatrixName(matrix)).join(', ')} (${describeLog1pBase(base)})`).join(', ');
  return {
    text: 'from the values',
    detail: `The file does not record it, but the first stored values of ${said} show it: undone in that base, and in no other, ` +
      'each cell’s are whole multiples of one number, its one count, or add up to the same total in every cell. ' +
      'Fold changes undo it; choose As stored under Values to read them as they stand.',
  };
}

/**
 * That a matrix is taken for counts by first values a log1p could have too,
 * in a few words (`text`), and what a person who knows better does
 * (`detail`, in its tooltip); '' where it is not.
 *
 * @param {boolean} likeCounts
 * @param {string|null} matrix
 * @returns {{text: string, detail: string}}
 */
export function describeLikeCounts(likeCounts, matrix) {
  if (!likeCounts || matrix === null) return { text: '', detail: '' };
  return {
    text: 'Values: whole, read as counts.',
    detail: `The first stored values of ${expressionMatrixName(matrix)} are whole numbers, as counts are, but few are past 1, and log1p of small counts in base 2 can look the same. ` +
      'If they are log1p, choose it under Values.',
  };
}

/**
 * The matrices read as log1p though neither the file nor their values say it
 * (`defaultLog1p`'s `assumed`): how that was guessed, in a few words
 * (`text`), and why (`detail`, behind it); '' for none.
 *
 * @param {ReadonlyArray<string>} assumed
 * @returns {{text: string, detail: string}}
 */
export function describeLog1pAssumed(assumed) {
  if (assumed.length === 0) return { text: '', detail: '' };
  const names = assumed.map(expressionMatrixName).join(', ');
  return {
    text: 'assumed',
    detail: `Neither the file nor the first stored values say whether ${names} is logged. The values are not counts, so they are taken for ` +
      'log1p ones in base e, as scanpy takes them, and fold changes undo it. If you know which it is, choose log1p or As stored under Values.',
  };
}

/** The menu value of what the file says of a matrix's values, nobody having said it, in the Values menu. */
export const LOG1P_AUTOMATIC = 'automatic';
/** The menu value of "as stored" there. */
export const LOG1P_AS_STORED = 'as-stored';

/**
 * The menu value of what is said of one matrix's values (`Log1pSaid`, of the
 * matrix): `automatic` where nothing is, `as-stored`, `e`, or the base as
 * text (`2`).
 *
 * @param {{base: number|null}|false|null|undefined} word
 * @returns {string}
 */
export function log1pChoiceOf(word) {
  if (word === null || word === undefined) return LOG1P_AUTOMATIC;
  if (word === false) return LOG1P_AS_STORED;
  return word.base === null ? 'e' : String(word.base);
}

/**
 * What a menu value says of a matrix's values (`log1pChoiceOf`): null takes
 * a word back.
 *
 * @param {string} choice
 * @returns {{base: number|null}|false|null}
 */
export function log1pWordOf(choice) {
  if (choice === LOG1P_AUTOMATIC) return null;
  if (choice === LOG1P_AS_STORED) return false;
  const base = choice === 'e' ? null : Number(choice);
  if (base !== null && !(Number.isFinite(base) && base > 0 && base !== 1)) {
    throw Object.assign(new RangeError(`A log1p base is e or a positive number other than 1, not ${choice}.`), { code: 'log1p-base' });
  }
  return { base };
}

/**
 * The Values menu of one matrix: what the file says of it, named, then what
 * a person can say in its place: as stored, log1p base e (Scanpy's default),
 * base 2 and base 10, and any other base the file's `uns['log1p']` or the
 * mapping names. Saying what the file is only taken for is one choice, as
 * saying the opposite is.
 *
 * @param {Array<number|null>} knownBases
 * @param {import('./data-mapping.js').Log1pReading} reading - The rule's, of the matrix
 * @returns {Array<{value: string, label: string}>}
 */
export function log1pMenu(knownBases, { log1p, by }) {
  const bases = [2, 10];
  for (const base of knownBases) {
    if (base !== null && !bases.includes(base)) bases.push(base);
  }
  const logged = log1p === null || log1p === false ? 'as stored' : by === 'assumed' ? 'log1p (assumed)' : `log1p (${describeLog1pBase(log1p.base)})`;
  return [
    { value: LOG1P_AUTOMATIC, label: by === null ? 'Automatic' : `Automatic: ${logged}` },
    { value: LOG1P_AS_STORED, label: 'As stored (not logged)' },
    { value: 'e', label: 'log1p (base e)' },
    ...bases.sort((left, right) => left - right).map(base => ({
      value: String(base),
      label: `log1p (base ${base})`,
    })),
  ];
}

/** The route of the candidate catalog under a dataset base. */
export const MAPPING_CANDIDATES_ROUTE = 'candidates';

/**
 * The mapping an AnnData dataset is shown with, read from its candidate
 * catalog, and checked against the dataset identity published beside it.
 *
 * @param {unknown} candidates - The candidate catalog (`candidates`).
 * @param {Object} identity - The validated dataset identity.
 * @returns {Object} A canonical AnnData DataMapping.
 */
export function resolveAnnDataMapping(candidates, identity) {
  if (
    !isObjectRecord(candidates) ||
    candidates.kind !== ANNDATA_KIND ||
    !Object.hasOwn(candidates, 'defaults')
  ) {
    throw new ContractError('mapping-catalog-kind',
      'An AnnData data-mapping catalog must be of kind "anndata" and state its defaults.'
    );
  }
  const mapping = validateDataMapping(candidates.defaults, {
    label: 'AnnData data mapping',
  });
  requireMappingModality(
    mapping,
    Array.isArray(candidates.modalities) ? candidates.modalities.map(item => item.name) : null
  );
  const items = identity.embeddings.items;
  const defaults = identity.embeddings.defaults;
  for (const slot of DIMENSION_SLOTS) {
    const ref = mapping.embeddings.defaults[slot];
    const embeddingId = Object.hasOwn(defaults, slot) ? defaults[slot] : null;
    const source = embeddingId === null ? null : items[embeddingId].source;
    const agrees = ref === null
      ? source === null
      : source !== null &&
        source.key === ref.key &&
        source.columns.length === ref.columns.length &&
        source.columns.every((column, index) => column === ref.columns[index]);
    if (!agrees) {
      throw Object.assign(new Error(
        `The data mapping shows ${JSON.stringify(ref)} in ${slot}, ` +
        `but the dataset identity shows ${JSON.stringify(source)}.`
      ), { code: 'mapping-identity-differs' });
    }
  }
  return mapping;
}

/**
 * The embedding reference that names one registered layout: its AnnData
 * `obsm` key and the 0-based columns it plots.
 *
 * @param {{getLayout: Function}} dimensionManager
 * @param {string} layoutKey
 * @returns {{key: string, columns: number[]}}
 */
export function layoutEmbeddingRef(dimensionManager, layoutKey) {
  const layout = dimensionManager.getLayout(layoutKey);
  if (layout.provenance === null || layout.provenance.columns === null) {
    throw new ContractError('mapping-layout-no-obsm',
      `Layout "${layout.layoutKey}" has no AnnData obsm provenance to name it by.`
    );
  }
  return { key: layout.provenance.key, columns: [...layout.provenance.columns] };
}

/**
 * The registered layout an embedding reference names, or null when no
 * registered layout matches it and the dataset cannot register one (see the
 * DimensionManager's layout provider). The reference is validated first.
 *
 * @param {{getLayout: Function, resolveProvenanceLayout: Function}} dimensionManager
 * @param {unknown} ref
 * @param {number|null} dimension - Required dimension, or null for any.
 * @param {string} label
 * @returns {string|null} The layout key.
 */
export function resolveEmbeddingRefLayout(dimensionManager, ref, dimension, label) {
  const valid = validateEmbeddingRef(ref, { dimension, label });
  const layoutKey = dimensionManager.resolveProvenanceLayout(valid.key, valid.columns);
  if (layoutKey === null) return null;
  if (
    dimension !== null &&
    dimensionManager.getLayout(layoutKey).dimension !== dimension
  ) {
    return null;
  }
  return layoutKey;
}

/**
 * Describe one embedding reference the way the person reading a refusal
 * would recognize it.
 *
 * @param {{key: string, columns: number[]}} ref
 * @returns {string}
 */
export function describeEmbeddingRef(ref) {
  return `obsm['${ref.key}'] columns [${ref.columns.join(', ')}]`;
}
