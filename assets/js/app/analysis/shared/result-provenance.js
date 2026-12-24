/**
 * @fileoverview What an analysis result was computed on, recorded with it.
 *
 * A result's provenance names its inputs by content, so it can be saved
 * with the result (a session, the history) and compared with the page as it
 * is now on any machine:
 *
 * - `dataset`: the dataset's id;
 * - `cells`: the open cells (their cell-set digest, how many of how many,
 *   the subsample's method and seed when they are one);
 * - `genesReadFor`: for a result that read genes for a sample of the open
 *   cells (Genes read for), that sample's size, else null;
 * - `genesBy`: for a result that read a file of the library, the SHA-256 of
 *   the table of gene names its genes were found by, null where none was
 *   needed (`data/library/library-genes.js`), and for every other result.
 *   A result made again finds them by the same table
 *   (`form-based-analysis.js` `takeRun`); a newer one in the library makes it
 *   no staler than a newer version of the file does;
 * - `mapping`: a digest of what its genes are read through of the data
 *   mapping (`rolesRecorded`): an embedding turned on, a graph or a latent
 *   space mapped since leaves a result as it is;
 * - `values`: the expression values its genes were read in, as the
 *   analysis declares them (`form-based-analysis.js` `_valuesRead`): the
 *   transform the matrix it reads is shown in (Data mapping › Expression
 *   values: `raw`, `normalized`, `log1p`, `normalized-log1p`,
 *   `data/expression-transform.js` `transformKey`; `raw-mixed` where those
 *   as stored are not of one kind in the dataset's samples,
 *   `data/expression-words.js` `MIXED_VALUES_KEY`), `raw` for one that reads
 *   raw counts whatever the setting (pseudobulk sums them, UCell ranks), or
 *   null for one that reads no gene values: a result goes stale only when
 *   the values it read would change;
 * - `pages`: the highlight pages it was computed on, by name, with their
 *   cell count and a digest of their cells: those it compares, then the one
 *   it is of where its Cells or Within names a page;
 * - `visible`: for an analysis of the visible cells, how many it took and
 *   which (their cell-set digest; null: every cell of the file): those the
 *   view showed, or of its pages and categories the ones it showed of them;
 *   else null;
 * - `options`: the settings that decide the result (display settings are
 *   not among them: they redraw a result, they do not change it), under the
 *   names of the state the record is of: a rename made since is followed
 *   here too (`options/followed-names.js`);
 * - `arrays`: the arrays its options name (a grouping, a score), and those
 *   of the result it was read from (Enrichment), each by its name with what
 *   it read of it: the digest of a computed one's values; of a field of the
 *   person's own, of the groups its cells are in, or its numbers
 *   (`compute/own-fields.js`), so another name or order of its categories
 *   is the same field and one merged into another is not; the word
 *   `DIGEST_FILE` of a column the open file holds (the dataset names those);
 *   null where it is not known, which is never "the same". `among`: the
 *   categories of it alone that were read (those a comparison is kept
 *   within), null for all: what is done among the others changes nothing;
 * - `code`: the code of Cellucid's its numbers are of
 *   (`data/kept/result-code.js`): the analysis's own, and that of the
 *   computed results it read;
 * - `names`, where something the result says was renamed since its run: what
 *   the run called it (`shared/result-names.js` `RunNames`). The result, and
 *   everything else here, says the names of now.
 *
 * `staleReasons(recorded, current)` says, one sentence each, what changed
 * since: an empty list is a result a run on the same code gives again. Code
 * that is another now is said beside them, by the analysis
 * (`form-based-analysis.js` `getStanding`): a session keeps a result with
 * its provenance, so it comes back as it was made. The app dims a stale
 * result and offers to run it again; an agent reads the same reasons
 * (`analysis.list`, `analysis.result`).
 *
 * Digests are the history's (`app/history/value-pool.js`), so one input has
 * one name wherever it is recorded: `hashValue` (the SHA-256 of its
 * canonical JSON; a highlight group's cells are a new array whenever they
 * change). They name inputs within one page's life and across machines, so
 * capturing a provenance is asynchronous (`captureProvenance`); comparing two
 * (`staleReasons`) is not. The open cells and the visible ones are named by
 * their cell-set digest
 * (`data/cell-identity.js`), which Python and R compute too.
 *
 * Which cells the view shows is no reason a result is stale: a result of
 * the visible cells is of the ones it ran on, and that a run would take
 * others now is said beside the reasons (`shared/cells-taken.js`
 * `cellsApart`).
 *
 * @module analysis/shared/result-provenance
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { transformKey } from '../../../data/expression-transform.js';
import { MIXED_VALUES_KEY, transformKeyWords } from '../../../data/expression-words.js';
import { requireResultCode, resultCode } from '../../../data/kept/result-code.js';
import { groupsAmong, readOwn } from '../../compute/own-fields.js';
import { DIGEST_GONE } from '../../compute/results.js';
import { hashValue } from '../../history/value-pool.js';
import { isPlainRecord, requireExactKeys } from '../../../utils/exact-record.js';
import { GENE_VALUE_ROLES } from '../../actions/definitions/params.js';
import { ONLY_HIGHLY_VARIABLE } from '../options/marker-options.js';
import {
  getBasePageIdFromRestOf,
  getRestOfPageName,
  isRestOfPageId,
} from './page-derivation-utils.js';
import { ContractError } from '../../../utils/errors.js';
import { lowerFirst } from '../../../utils/text-case.js';

/**
 * An expression values key (`transformKey`) in a person's words, lower case as a sentence holds them; `withheld`:
 * for an agent while the dataset is set to names and summaries only, a median without its sum (`transformKeyWords`).
 */
const valuesWords = (key, withheld = false) => lowerFirst(/** @type {string} */ (transformKeyWords(key, { withheld })));

const PROVENANCE_KEYS = Object.freeze(['arrays', 'cells', 'code', 'dataset', 'genesBy', 'genesReadFor', 'mapping', 'options', 'pages', 'values', 'visible']);

/**
 * The matrix an analysis's "Expression matrix" reads now, by its own name:
 * what a result says it read, whatever the mapping shows by then.
 *
 * @param {{resolveExpressionMatrix: (matrix: string) => {matrix: string|null}, state?: Object}} dataLayer
 * @param {string} matrix - The option's value (`mapped`, or a matrix by its name)
 * @returns {{matrix: string, modality: string|null}}
 */
export function matrixReadOf(dataLayer, matrix) {
  return { matrix: dataLayer.resolveExpressionMatrix(matrix).matrix ?? 'X', modality: dataLayer.state?.getDataMapping?.()?.modality ?? null };
}

/**
 * The roles of the data mapping an analysis with these options reads its
 * genes through (`state/domains/mapping.js` `MAPPING_ROLES`): the matrix with
 * its modality, gene names and log1p, and the highly variable genes where it
 * keeps only those. What its step in the history (`analysis/actions.js`) is
 * compared by, and a result's provenance (`rolesRecorded`).
 *
 * @param {{onlyGenes?: unknown}} options
 * @returns {readonly string[]}
 */
export function mappingRolesOf(options) {
  return options.onlyGenes === ONLY_HIGHLY_VARIABLE ? [...GENE_VALUE_ROLES, 'highlyVariable'] : GENE_VALUE_ROLES;
}

/** The analyses that report a change of means, which undoes the log1p of the matrix read. */
const CHANGE_READERS = Object.freeze(['markers', 'differential']);

/**
 * What a result records of those roles: the mapping's own, and of its log1p
 * the one of the matrix read, for an analysis that reports a change of means
 * alone. The values another one read are recorded themselves (`values`), and
 * hold what a log1p decides of them.
 *
 * @param {string} analysis
 * @param {{onlyGenes?: unknown, matrix?: unknown}} options - `matrix`: the one it reads, by its own name
 * @param {Record<string, any>} mapping
 */
const rolesRecorded = (analysis, options, mapping) => Object.fromEntries(mappingRolesOf(options).map(role => [role,
  role !== 'log1p' ? mapping[role] ?? null : CHANGE_READERS.includes(analysis) ? mapping.log1p?.[/** @type {string} */ (options.matrix)] ?? null : null]));

/** The enabled groups' cells of a highlight page (each an array never changed once made). */
function enabledCellsOf(page) {
  return (page.highlightedGroups ?? [])
    .filter(group => group.enabled !== false && group.cellIndices instanceof Uint32Array)
    .map(group => group.cellIndices);
}

/**
 * A page as provenance names it: its name, how many cells it has and what
 * its digest is of; both null of a page that is gone.
 * @typedef {{name: string, cells: number|null, digested: unknown}} DescribedPage
 */

/**
 * The highlight pages of these ids as provenance names them, as they are now:
 * a page by its name, "Rest of X" by its own over X's cells.
 *
 * @param {{getHighlightPages: Function, getHighlightedCellCountForPage: Function, pointCount: number}} state
 * @param {string[]} pageIds
 * @returns {DescribedPage[]}
 */
export function describePages(state, pageIds) {
  const byId = new Map(pageIds.length === 0 ? [] : state.getHighlightPages().map(page => [page.id, page]));
  return pageIds.map(id => {
    const rest = isRestOfPageId(id);
    const base = byId.get(rest ? getBasePageIdFromRestOf(id) : id) ?? null;
    if (base === null) return { name: id, cells: null, digested: null };
    const count = state.getHighlightedCellCountForPage(base.id);
    const cells = enabledCellsOf(base);
    // The rest of a page follows its cells (and the open cells, recorded beside).
    return rest
      ? { name: getRestOfPageName(base.name), cells: state.pointCount - count, digested: { derived: id, of: cells } }
      : { name: base.name, cells: count, digested: cells };
  });
}

/** The pages of these ids by the names a provenance gives them. */
export const namesOfPages = (state, pageIds) => describePages(state, pageIds).map(page => page.name);

/**
 * What a result computed now would be computed on. The inputs are taken
 * when it is called (a change while their digests are computed is not in
 * it); the digests follow. Its pages and the visible cells are given, as the
 * run holds them (`held-cells.js`).
 *
 * @param {object} inputs
 * @param {string} inputs.analysis - The analysis, as the actions name it (`analysis-modes.js`)
 * @param {ReadonlyArray<Pick<import('../../compute/results.js').ReadArray, 'digest'|'own'|'among'|'code'> & {key: string|null}>} inputs.arrays -
 *   What it reads of the dataset by name, as it is now; `key` null: another analysis's result
 * @param {string} inputs.matrixCode - The code behind the matrix it reads its genes from (`computed-value.js` `codeOfStored`)
 * @param {object} inputs.state - The DataState
 * @param {{id: string|null, method: string|null, seed: number|null}|null} inputs.dataset - The open dataset
 * @param {DescribedPage[]} inputs.pages - The pages it compares, then the one it is of (`describePages`)
 * @param {object} inputs.options - The settings that decide the result
 * @param {{cells: number, of: number}|null} inputs.genesReadFor - The gene sample genes were read for
 * @param {import('./cells-taken.js').CellSet|null} inputs.visible - The visible cells it takes, for an analysis of them
 * @param {import('../../../data/expression-transform.js').ExpressionTransform|null} inputs.values - The
 *   expression values its genes are read in, as the analysis declares them; null: it reads no gene values
 * @param {boolean} [inputs.mixed] - The matrix's samples hold values that are not of one kind
 * @param {{digests?: boolean}} [how] - `digests: false`: what an analysis that follows its settings has drawn, which is
 *   drawn again when a page changes and is never saved: its pages and visible cells are said by their number, null digests
 * @returns {Promise<object>}
 */
export async function captureProvenance({ analysis, arrays, matrixCode, state, dataset, pages, options, genesReadFor, visible, values, mixed = false }, { digests = true } = {}) {
  if (values === undefined) throw new ContractError('provenance-values-missing', 'A provenance names the expression values its genes are read in (null: none)');
  const identity = state?.cellIdentity ?? null;
  const mapping = state?.getDataMapping?.() ?? null;
  const taken = {
    dataset: dataset?.id ?? null,
    cells: identity === null ? null : {
      digest: identity.digest,
      open: identity.n,
      of: identity.nOriginal,
      method: identity.isSubset ? (dataset?.method ?? null) : null,
      seed: identity.isSubset ? (dataset?.seed ?? null) : null,
    },
    genesReadFor: genesReadFor === null ? null : { cells: genesReadFor.cells, of: genesReadFor.of },
    // Known once the run has read its file (`form-based-analysis.js`).
    genesBy: null,
    values: values === null ? null : mixed ? MIXED_VALUES_KEY : transformKey(values),
    options: structuredClone(options),
    code: resultCode(analysis, [...arrays.map(({ code }) => code), matrixCode]),
    visible: visible === null ? null : { cells: visible.n, digest: digests ? visible.digest : null },
  };
  const mappingTaken = mapping === null || typeof mapping !== 'object' ? null
    : structuredClone(rolesRecorded(analysis, options, mapping));
  const scope = identity === null ? null : { digest: identity.isSubset ? identity.digest : null, n: identity.n, originals: identity.kept };
  const arraysTaken = arrays.filter(({ key }) => key !== null).map(({ key, digest, own, among }) => ({ key, among, read: own === null ? digest : readOf(own, among, scope, identity) }));
  return {
    ...taken,
    arrays: await Promise.all(arraysTaken.map(async ({ key, among, read }) => ({ key, digest: await read, among: among === null ? null : [...among] }))),
    mapping: mappingTaken === null ? null : await hashValue(mappingTaken),
    pages: await Promise.all(pages.map(async ({ name, cells, digested }) => ({
      name, cells, digest: digested === null || !digests ? null : await hashValue(digested),
    }))),
  };
}

/** The digest of what is read of a field of the person's own on the open cells (`among`: of these categories of it alone); null: no cells are open. */
async function readOf(own, among, scope, identity) {
  if (scope === null) return null;
  return among === null ? (await readOwn(own, scope)).values : groupsAmong(own, among, identity.nOriginal);
}

/** Canonical JSON: keys sorted, so equal values give equal text (an equality test, not a digest). */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (ArrayBuffer.isView(value)) return `[${Array.from(value).join(',')}]`;
  return `{${Object.keys(value).sort().filter(key => value[key] !== undefined)
    .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sameJson(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * What changed since `recorded`, one sentence each; empty when nothing did.
 * `current.genesReadFor` is the gene sample now (null: every open cell).
 * `withheld`: said for an agent while the dataset is set to names and
 * summaries only, the expression values without a median's sum.
 *
 * @param {object} recorded
 * @param {object} current
 * @param {{withheld?: boolean}} [options]
 * @returns {string[]}
 */
export function staleReasons(recorded, current, { withheld = false } = {}) {
  const reasons = [];
  if (recorded.dataset !== current.dataset) {
    reasons.push('This result was computed on another dataset.');
  }
  if (!sameJson(recorded.cells?.digest ?? null, current.cells?.digest ?? null)) {
    const then = recorded.cells;
    const now = current.cells;
    reasons.push(then !== null && now !== null && then.open !== now.open
      ? `The open cells changed since this result (${formatCountOf(then.open, 'cell')} then, ${formatCountOf(now.open, 'cell')} now).`
      : 'The open cells changed since this result.');
  }
  if (recorded.genesReadFor !== null && current.genesReadFor?.cells !== recorded.genesReadFor.cells) {
    reasons.push(`Genes are read for more cells since this result (${formatCountOf(recorded.genesReadFor.cells, 'cell')} then, ${
      current.genesReadFor === null ? 'every open cell' : formatCountOf(current.genesReadFor.cells, 'cell')} now).`);
  }
  if (recorded.mapping !== current.mapping) {
    reasons.push('The data mapping changed since this result.');
  }
  if (recorded.values !== current.values) {
    const words = key => (key === null ? 'no gene values' : valuesWords(key, withheld));
    reasons.push(`The expression values changed since this result (${words(recorded.values)} then, ${words(current.values)} now).`);
  }
  const thenPages = recorded.pages.map(page => page.name);
  const nowPages = current.pages.map(page => page.name);
  if (!sameJson(thenPages, nowPages)) {
    reasons.push(`The pages chosen changed since this result (${thenPages.join(', ') || 'none'} then, ${nowPages.join(', ') || 'none'} now).`);
  } else {
    for (let i = 0; i < recorded.pages.length; i++) {
      if (recorded.pages[i].digest !== current.pages[i].digest) {
        reasons.push(`The cells of ${recorded.pages[i].name} changed since this result.`);
      }
    }
  }
  const { matrix: thenMatrix, ...thenSettings } = recorded.options;
  const { matrix: nowMatrix, ...nowSettings } = current.options;
  if (thenMatrix !== nowMatrix) {
    reasons.push(`The expression matrix changed since this result (${expressionMatrixName(thenMatrix)} then, ${expressionMatrixName(nowMatrix)} now).`);
  }
  if (!sameJson(thenSettings, nowSettings)) {
    reasons.push('The settings changed since this result.');
  }
  // An array the settings name no more, or read otherwise, is said by them, or by the mapping that named it; one read of
  // other cells by the cells.
  const now = new Map(current.arrays.map(array => [array.key, array]));
  const nameOf = ({ key }) => key.replace(/^obs\//u, '');
  // Of a field that is gone, no categories are chosen any more.
  const gone = recorded.arrays.filter(({ key, digest }) => now.get(key)?.digest === DIGEST_GONE && digest !== DIGEST_GONE);
  const read = recorded.arrays.filter(({ key, among }) => now.has(key) && sameJson(among, now.get(key).among));
  if (gone.length > 0) {
    reasons.push(gone.length === 1 ? `The field it was made by, ${nameOf(gone[0])}, is deleted.` : `The fields ${gone.map(nameOf).join(' and ')} it was made by are deleted.`);
  }
  if (recorded.cells?.digest !== current.cells?.digest) return reasons;
  const there = read.filter(array => !gone.includes(array));
  const another = there.filter(({ key, digest }) => digest !== null && now.get(key).digest !== null && now.get(key).digest !== digest);
  if (another.length > 0) {
    reasons.push(`This result read other values of ${another.map(({ key }) => key).join(', ')} than are there now.`);
  }
  const unknown = there.filter(({ key, digest }) => digest === null || now.get(key).digest === null);
  if (unknown.length > 0) {
    reasons.push(`Whether ${unknown.map(({ key }) => key).join(', ')} changed since this result is not known.`);
  }
  return reasons;
}

/** Whether a value is what a run called what was renamed since (`shared/result-names.js` `RunNames`). */
function areRunNames(names) {
  const holds = (value, keys) => isPlainRecord(value) && Object.keys(value).length > 0 && Object.keys(value).every(key => keys === null || keys.includes(key));
  const texts = record => record === undefined || (holds(record, null) && Object.values(record).every(name => typeof name === 'string'));
  return holds(names, ['fields', 'pages']) && texts(names.pages) && (names.fields === undefined || (holds(names.fields, null)
    && Object.values(names.fields).every(field => holds(field, ['ran', 'categories']) && (field.ran === undefined || typeof field.ran === 'string') && texts(field.categories))));
}

/**
 * Check a provenance record read from a session or a history (untrusted):
 * every key, of its type.
 * @param {unknown} value
 * @param {string} [label]
 */
export function requireProvenance(value, label = 'Analysis result provenance') {
  requireExactKeys(value, isPlainRecord(value) && Object.hasOwn(value, 'names') ? [...PROVENANCE_KEYS, 'names'] : PROVENANCE_KEYS, label);
  const { arrays, cells, code, dataset, genesBy, genesReadFor, mapping, options, pages, values, visible } = value;
  const text = (item, what) => {
    if (item !== null && typeof item !== 'string') throw new ContractError('provenance-text', `${label} ${what} must be text or null`);
  };
  const count = (item, what) => {
    if (!Number.isSafeInteger(item) || item < 0) throw new ContractError('provenance-count', `${label} ${what} must be a count`);
  };
  text(dataset, 'dataset');
  text(genesBy, 'genesBy');
  text(mapping, 'mapping');
  if (values !== null && transformKeyWords(values) === null) throw new ContractError('provenance-values-key', `${label} values must be an expression values key (raw, raw-mixed, log1p, normalized, normalized-log1p, normalized@<total>, normalized-log1p@<total>) or null`);
  if (visible !== null) {
    requireExactKeys(visible, ['cells', 'digest'], `${label} visible`);
    count(visible.cells, 'visible cells');
    if (visible.digest !== null) text(visible.digest, 'visible digest');
  }
  if (cells !== null) {
    requireExactKeys(cells, ['digest', 'method', 'of', 'open', 'seed'], `${label} cells`);
    text(cells.digest, 'cells digest');
    text(cells.method, 'cells method');
    count(cells.open, 'open cells');
    count(cells.of, 'cells of');
    if (cells.seed !== null && !Number.isSafeInteger(cells.seed)) throw new ContractError('provenance-seed', `${label} cells seed must be a whole number or null`);
  }
  if (genesReadFor !== null) {
    requireExactKeys(genesReadFor, ['cells', 'of'], `${label} genesReadFor`);
    count(genesReadFor.cells, 'genesReadFor cells');
    count(genesReadFor.of, 'genesReadFor of');
  }
  if (!Array.isArray(pages)) throw new ContractError('provenance-pages', `${label} pages must be a list`);
  for (const page of pages) {
    requireExactKeys(page, ['cells', 'digest', 'name'], `${label} page`);
    if (typeof page.name !== 'string') throw new ContractError('provenance-page-name', `${label} page name must be text`);
    if (page.cells !== null) count(page.cells, 'page cells');
    text(page.digest, 'page digest');
  }
  if (!isPlainRecord(options)) throw new ContractError('provenance-options', `${label} options must be an object`);
  if (!Array.isArray(arrays)) throw new ContractError('provenance-arrays', `${label} arrays must be a list`);
  for (const array of arrays) {
    requireExactKeys(array, ['among', 'digest', 'key'], `${label} array`);
    if (typeof array.key !== 'string') throw new ContractError('provenance-array-key', `${label} array key must be text`);
    text(array.digest, 'array digest');
    if (array.among !== null && !(Array.isArray(array.among) && array.among.every(name => typeof name === 'string'))) {
      throw new ContractError('provenance-array-among', `${label} array among must be a list of categories or null`);
    }
  }
  if (value.names !== undefined && !areRunNames(value.names)) throw new ContractError('provenance-names', `${label} names must hold what the run called the fields, their categories and the pages renamed since`);
  requireResultCode(code);
  return value;
}

/**
 * Provenance as an agent reads it (`analysis.list`, `analysis.result`): compact, snake_case; `withheld`: while the
 * dataset is set to names and summaries only, its values without a median's sum.
 *
 * @param {object} provenance
 * @param {{withheld?: boolean}} [options]
 */
export function describeProvenance(provenance, { withheld = false } = {}) {
  const cells = provenance.cells;
  return {
    dataset: provenance.dataset,
    cells: cells === null ? null : {
      open: cells.open, of: cells.of, share: cells.of === 0 ? 0 : cells.open / cells.of,
      method: cells.method, seed: cells.seed, digest: cells.digest,
    },
    genes_read_for: provenance.genesReadFor,
    mapping: provenance.mapping,
    values: provenance.values === null ? null : valuesWords(provenance.values, withheld),
    pages: provenance.pages.map(page => ({ name: page.name, cells: page.cells })),
    visible_cells: provenance.visible?.cells ?? null,
  };
}
