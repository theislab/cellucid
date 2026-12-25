/**
 * @fileoverview A result's recipe in words: what it was computed from, a
 * row each, as its details table shows it and `compute.result` answers it.
 *
 * A row names a value of the recipe by the label of the option it is
 * (`Resolution`), or, for a value a rule derived, by the label the method
 * gives it (`recorded`: `Trees`, `Columns searched`). An input says what it
 * read in the words of its kind (`INPUT_KINDS`): an element by its slot and
 * key, a matrix as Data mapping names it, a result by its name, a gene list
 * by the names its genes were found by, a library file by its entry and
 * version or its own name. An input
 * named by an option the recipe records (a root, the groups, the gene
 * families) is said in that option's row, after its value ("Ductal
 * (cell_type), its earliest cell; obs['cell_type'] (stored in the file)"),
 * so every row has a name of its own. A result that read a space or a graph
 * corrected for batches, itself or through what it was computed from, says
 * of what and by what it was corrected, and one computed from the graph of
 * two modalities of which it was made (`correctionRows`). Pure: importable
 * in Node.
 *
 * @module app/compute/describe
 */

import { describeValue } from '../analysis/options/option-schema.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import { isValuesRecord } from '../../data/expression-transform.js';
import { describeValues, refusedTotalsWords, targetSumWords } from '../../data/expression-words.js';
import { matrixValue, varAxisOf } from '../../data/anndata/element-slots.js';
import { libraryValueName } from '../../data/library/library-value.js';
import { partsMissingIn } from '../../data/kept/result-code.js';
import { formatCount, formatCountOf, formatNames } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';
import { INPUT_KINDS, inputOfRole, outputsOf } from './methods/define-method.js';
import { PUSHED_METHOD, correctedOutput, correctsBatches, referenceWords, resultMethodOf } from './methods/index.js';
import { INPUT_FORMS, everyGeneRead, inputFormOf } from './recipe.js';
import { ContractError } from '../../utils/errors.js';
import { PLACES, placePath } from '../../words/place-names.js';

/** What is said of a result whose record says `noRoom`: on its run's card, in its answer and in its details. */
const HELD_FOR_THE_VISIT = 'This browser has no room to keep this result, so it is held for this visit only. A session file keeps it; '
  + `free room in ${placePath(PLACES.session, PLACES.stored)} › Manage… for the next one.`;

/** What is said of a result whose record says `waits`: in its details, until it is written. */
const HELD_UNTIL_WRITTEN = 'This browser\'s storage has not answered yet, so this result is not written to it: until it is, it is held for this visit only. A session file keeps it.';

/** What is said of a result computed while parts of the file were missing (`data/anndata/missing-parts.js`): of one of Compute, and of an analysis. */
export const PARTS_WERE_MISSING = 'Parts of the values this was computed from were missing where the dataset is read from, and were taken as zero. A file cut short looks the same; the Dataset box says how many.';

/**
 * What is said of a result that is held for this visit only, and what its
 * run's card says of it in a line; null for one this browser keeps.
 *
 * @param {{noRoom?: boolean, waits?: boolean, code: string}} result - What its record says, and the code behind its values
 * @returns {{line: string, sentence: string}|null}
 */
export function heldForTheVisit({ noRoom, waits, code }) {
  if (partsMissingIn(code).length > 0) return { line: 'Computed with parts missing', sentence: `${PARTS_WERE_MISSING} It is held for this visit only.` };
  return noRoom === true || waits === true ? { line: 'Held for this visit only', sentence: noRoom === true ? HELD_FOR_THE_VISIT : HELD_UNTIL_WRITTEN } : null;
}

/**
 * A recipe value as text, as its form words it: a number with its thousands
 * apart, a switch as on or off, the totals a normalising method read (its
 * reference's too) as where they are from and which obs field named like them
 * is not them, the base of a log1p as a number or e (null), a tissue's
 * scale as a number or not known (null), any other null as none, anything
 * else as JSON.
 */
function valueWords(key, value) {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number') return targetSumWords(value);
  if (typeof value === 'string') return value;
  if (value === null) return key === 'log_base' ? 'e' : key === 'micrometers' ? 'not known' : 'none';
  if (key.endsWith('_values') && isValuesRecord(value)) return describeValues(value);
  if ((key === 'totals' || key === 'reference_totals') && typeof value === 'object') {
    if (value.source === 'clr') return 'none: each cell\'s proteins by their own mean (CLR)';
    const from = value.source === 'stored' ? `from obs['${value.key}'] (stored)` : value.source === 'kept' ? 'summed over the genes kept' : 'summed from the matrix';
    return [from, ...(value.refused === undefined ? [] : [refusedTotalsWords(value.refused)])].join('; ');
  }
  return JSON.stringify(value);
}

/** The option of a correction that names the batches: its other fields (what is kept apart) are not corrected for. */
const BATCH_OPTION = 'batch_key';

/** Where an input's values are from, in words. */
const fromWords = input => INPUT_FORMS[inputFormOf(input.from)].words;

/**
 * The words of a gene selection no column marks: every gene, or, of a panel
 * of proteins, every one but its isotype controls and hashtags (`everyGeneRead`).
 *
 * @param {{key: string|null, without?: Object}} input
 */
export const genesWords = input => (everyGeneRead(input) ? INPUT_KINDS.genes.none : 'every protein but the isotype controls and hashtags');

/**
 * One input of a recipe, in the words of its kind: one that read nothing (a
 * labeling or a gene selection left to Automatic with none found, Leiden's
 * categories to refine left to none) says what the run took instead (the
 * input's own words, else its kind's: `define-method.js` `none`).
 */
function inputWords(input, declared) {
  // One gene or protein of a matrix, as the page showed it.
  if (input.gene !== undefined) return `${input.gene}${input.modality === null ? '' : ` of ${input.modality}`} (${fromWords(input)})`;
  switch (input.slot) {
    case 'X':
    case 'raw':
    case 'layers':
      return `${expressionMatrixName(matrixValue({ slot: input.slot, key: input.key, modality: input.modality }))} (${fromWords(input)})`;
    default:
      break;
  }
  if (Array.isArray(input.patterns)) {
    const names = input.key === null ? 'var_names' : `var['${input.key}']`;
    return `gene families ${input.patterns.map(pattern => pattern.family).join(', ')} by ${names}`;
  }
  // A gene list (its genes are its option's value) is found by the gene names of the axis read: a column of them, or
  // the axis's index where none is named.
  if (declared?.kind === 'geneList') return `its genes found by ${input.key === null ? `${input.slot}_names` : `${input.slot}['${input.key}']`}`;
  if (declared?.kind === 'library') return input.name ?? `SHA-256 ${input.from.library.slice(0, 12)}…`;
  if (input.key === null && declared?.kind === 'genes') return genesWords(input);
  if (input.key === null) {
    const none = declared?.none ?? null;
    if (none === null) throw new ContractError('recipe-input-reads', `A recipe's ${declared?.kind ?? 'unknown'} input reads something: its key is not null.`);
    return none;
  }
  if (input.keys !== undefined) return `${Object.values(input.keys).map(key => `${input.slot}/${key}`).join(', ')} (${fromWords(input)})`;
  // No element of the file or of a result: a field of the page, by the name it is shown under.
  if (inputFormOf(input.from) === 'own') return `${input.key} (${fromWords(input)})`;
  const [first, end] = input.columns ?? [0, 0];
  const columns = end - first === 0 ? '' : end - first === 1 ? `, column ${first}` : `, columns ${first} to ${end - 1}`;
  return `${input.slot}['${input.key}']${columns} (${fromWords(input)})`;
}

/**
 * A recipe with each library file it read by the name its step gave it
 * (`name`), for its words: a recipe holds the file's digest alone.
 *
 * @template {{method: string, inputs: ReadonlyArray<{role: string, from: import('./recipe.js').InputFrom}>}} R
 * @param {Object} method - The recipe's
 * @param {R} recipe
 * @param {Record<string, any>|null} params - The step's
 * @returns {R}
 */
export function filesNamed(method, recipe, params) {
  return {
    ...recipe,
    inputs: recipe.inputs.map(input => {
      const declared = inputOfRole(method, input.role);
      const value = declared?.kind === 'library' ? params?.[declared.option] : undefined;
      return value?.sha256 === undefined || value.sha256 !== /** @type {{library?: string}} */ (input.from).library ? input : { ...input, name: libraryValueName(value) };
    }),
  };
}

/** The result an input was computed by, by its id; null for one stored, pushed or read of a file. @param {import('./recipe.js').InputFrom} from */
const resultReadBy = from => /** @type {{result?: string}} */ (from).result ?? null;

/** The kinds of input that are a space the cells lie in: what a graph is a graph of. */
const SPACE_KINDS = new Set(['latent', 'embedding']);

/**
 * The spaces a result was computed from, by their obsm keys: the ones its
 * recipe reads, else those of what it read, the nearest that name any
 * (clusters of a graph of a corrected space are of that space).
 *
 * @param {{method: string, inputs: ReadonlyArray<{role: string, key: string|null, from: import('./recipe.js').InputFrom}>}} recipe
 * @param {(id: string) => (object|null)} recipeOfResult
 * @returns {string[]}
 */
function spacesOf(recipe, recipeOfResult) {
  const seen = new Set();
  let level = [recipe];
  while (level.length > 0) {
    const read = level.flatMap(made => made.inputs.map(input => ({ input, kind: inputOfRole(resultMethodOf(made.method), input.role)?.kind })));
    const spaces = read.filter(({ input, kind }) => SPACE_KINDS.has(kind) && input.key !== null).map(({ input }) => input.key);
    if (spaces.length > 0) return [...new Set(spaces)];
    const ids = read.map(({ input }) => resultReadBy(input.from)).filter(id => id !== null && !seen.has(id));
    for (const id of ids) seen.add(id);
    level = [...new Set(ids)].map(recipeOfResult).filter(made => made !== null);
  }
  return [];
}

/**
 * What each input of a recipe read, by its role: a run's outcome names its
 * inputs so, and its sentence and its code line are said from them (an input
 * left to Automatic is in the recipe only). An element by its slot and key,
 * and for one a run made, that run's method (`by`, its title) and the spaces it was
 * computed from (`of`); the fields of an input that takes several by their
 * keys; anything else (a library file, no input) in the words of its row in
 * the recipe.
 *
 * @param {{inputs: ReadonlyArray<object>}} method - The method that made it (`methods/define-method.js`)
 * @param {{inputs: ReadonlyArray<{role: string, slot: string, key: string|null, modality?: string|null,
 *   from: import('./recipe.js').InputFrom}>}} recipe
 * @param {(id: string) => (object|null)} [recipeOfResult] - The recipe of a result an input was computed by, null where none is known
 * @returns {Record<string, import('./methods/define-method.js').InputNamed>}
 */
export function recipeReads(method, recipe, recipeOfResult = () => null) {
  /** @type {Record<string, import('./methods/define-method.js').InputNamed>} */
  const reads = {};
  for (const input of recipe.inputs) {
    const declared = inputOfRole(method, input.role);
    const words = inputWords(input, declared);
    if (declared?.kind === 'labelings' && input.key !== null) {
      const before = reads[declared.role];
      reads[declared.role] = { words: before === undefined ? words : `${before.words}, ${words}`, slot: input.slot, keys: [...(before?.keys ?? []), input.key] };
      continue;
    }
    const expression = input.slot === 'X' || input.slot === 'raw';
    if (declared?.kind === 'library' || declared?.kind === 'geneList' || Array.isArray(/** @type {{patterns?: string[]}} */ (input).patterns) || (input.key === null && !expression)) {
      reads[declared?.role ?? input.role] = { words };
      continue;
    }
    const makerId = resultReadBy(input.from);
    const made = makerId === null ? null : recipeOfResult(makerId);
    const spaces = made === null ? [] : spacesOf(made, recipeOfResult);
    reads[input.role] = {
      words, slot: input.slot, key: input.key, ...(typeof input.modality === 'string' ? { modality: input.modality } : {}),
      ...(made === null || made.method === PUSHED_METHOD.id ? {} : { by: resultMethodOf(made.method).title }), ...(spaces.length === 0 ? {} : { of: spaces }),
    };
  }
  return reads;
}

/**
 * The corrections for batches a recipe read, directly or through what its
 * inputs were computed from, the nearest first: a row each, named by what
 * the correction made (`X_pca_harmony`: "X_pca corrected for donor by
 * Harmony"). The clusters of corrected neighbors read no corrected space
 * themselves, and it is what they are of.
 *
 * @param {{inputs: ReadonlyArray<{from: import('./recipe.js').InputFrom}>}} recipe
 * @param {(id: string) => (object|null)} recipeOfResult - The recipe of a result an input was computed by, or null where none is known
 * @returns {Array<{name: string, value: string}>}
 */
function correctionRows(recipe, recipeOfResult) {
  const rows = [];
  const seen = new Set();
  const reached = [recipe];
  for (const { inputs } of reached) {
    for (const { from } of inputs) {
      const id = 'result' in from ? from.result : null;
      if (id === null || seen.has(id)) continue;
      seen.add(id);
      const made = recipeOfResult(id);
      if (made === null) continue;
      reached.push(made);
      const method = resultMethodOf(made.method);
      const output = correctedOutput(method);
      if (output === null) continue;
      const declared = input => inputOfRole(method, input.role);
      if (!correctsBatches(method)) {
        const joined = made.inputs.filter(input => declared(input)?.kind === 'latent').map(input => input.key);
        rows.push({ name: made.keys[output.role], value: `${formatNames(joined)} joined by ${method.title}` });
        continue;
      }
      const of = made.inputs.find(input => declared(input)?.kind === 'latent');
      const matrix = made.inputs.find(input => declared(input)?.kind === 'expression');
      const fields = made.inputs.filter(input => declared(input)?.option === BATCH_OPTION).map(input => input.key);
      const read = of?.key ?? (matrix === undefined ? 'cells' : expressionMatrixName(matrixValue({ slot: matrix.slot, key: matrix.key, modality: matrix.modality })));
      rows.push({ name: made.keys[output.role], value: `${read} corrected for ${formatNames(fields)} by ${upperFirst(method.title)}` });
    }
  }
  return rows;
}

/**
 * The rows of a recipe.
 *
 * @param {{method: string, params: Record<string, unknown>, inputs: Array<{role: string, slot: string, key: string|null,
 *   modality?: string|null, from: import('./recipe.js').InputFrom, columns?: [number, number]|null, keys?: Record<string, string>,
 *   patterns?: Array<{family: string}>}>, scope: {cells: string|null, n: number}, seed: number|null, keys: Record<string, string>}} recipe
 * @param {{recipeOfResult?: (id: string) => (object|null)}} [options] - The recipe of a result it read (`correctionRows`)
 * @returns {Array<{name: string, value: string}>}
 */
export function recipeRows(recipe, { recipeOfResult = () => null } = {}) {
  const method = resultMethodOf(recipe.method);
  // A pushed array's method stands for nothing: nothing computed it here.
  const reference = referenceWords(method, recipe.params);
  const rows = [{ name: 'Method', value: reference === null ? upperFirst(method.title) : `${upperFirst(method.title)} (${reference})` }];
  // What each input read, in words, by the option that names it; an input of no option, or of one the recipe does not
  // record, is a row of its own.
  const readBy = new Map();
  const merged = new Map();
  const ownRows = [];
  for (const input of recipe.inputs) {
    const declared = inputOfRole(method, input.role);
    const words = inputWords(input, declared);
    const option = declared?.option ?? null;
    // A field of the person's own is no element to name beside its option's value: the two are one.
    if (inputFormOf(input.from) === 'own' && option !== null && recipe.params[option] === input.key) {
      merged.set(option, words);
      continue;
    }
    if (option !== null && Object.hasOwn(recipe.params, option)) readBy.set(option, [...(readBy.get(option) ?? []), words]);
    else ownRows.push({ name: option === null ? upperFirst(input.role) : method.options.entry(option).label, value: words });
  }
  for (const [key, value] of Object.entries(recipe.params)) {
    const entry = method.options.keys.includes(key) ? method.options.entry(key) : null;
    const label = entry?.label ?? method.recorded[key];
    if (label === undefined) throw new ContractError('recorded-label', `Method '${method.id}' records '${key}' in a recipe and gives it no label (recorded).`);
    const said = entry === null ? valueWords(key, value) : describeValue(entry, value);
    rows.push({ name: label, value: merged.get(key) ?? [said, ...(readBy.get(key) ?? [])].join('; ') });
  }
  rows.push(...ownRows, ...correctionRows(recipe, recipeOfResult));
  rows.push({ name: 'Cells', value: recipe.scope.cells === null ? `${formatCount(recipe.scope.n)} (every cell of the file)` : formatCountOf(recipe.scope.n, 'cell') });
  if (recipe.seed !== null) rows.push({ name: 'Seed', value: String(recipe.seed) });
  // The outputs the recipe wrote, on the gene axis of the matrix it read (a pushed result holds one of its method's).
  const matrix = recipe.inputs.find(input => ['X', 'raw', 'layers'].includes(input.slot));
  const varAxis = matrix === undefined ? 'var' : varAxisOf(/** @type {import('../../data/anndata/element-slots.js').MatrixRef} */ ({ slot: matrix.slot, key: matrix.key, modality: matrix.modality ?? null }));
  const written = outputsOf(method, recipe.params, { varAxis }).filter(output => Object.hasOwn(recipe.keys, output.role));
  rows.push({ name: 'Written as', value: written.map(output => `${output.slot}['${recipe.keys[output.role]}']`).join(', ') });
  return rows;
}
