/**
 * @fileoverview The options of an analysis, declared once.
 *
 * An analysis declares every setting it has as an entry of one schema; the
 * form is rendered from the schema (`render-options-form.js`), the session
 * saves the options record the schema validates, and the docs list the
 * schema's defaults (`tests/analysis-options-schema-contract.test.mjs` holds
 * the docs table to the schema). An options record holds exactly the
 * schema's keys: an unknown or missing key is refused, never ignored.
 *
 * Entry:
 *   key       the record key
 *   kind      'select' | 'segmented' | 'number' | 'boolean' | 'text' |
 *             'flags' | 'groups' | 'gene-sets' (a list of `{name, genes}`;
 *             with `single: true`, one set `{name, genes}`, or null while
 *             none is chosen) | 'variable' (null or
 *             `{type, key}` of one of `types`, checked by
 *             `context.variableExists(type, key)`) | 'cells' (the cells
 *             something is computed on: `"all"`, `"visible"`,
 *             `"page:<page name>"`, or `{field, categories}`, the cells of
 *             some categories of a categorical field, by name) | 'latent'
 *             (a latent space: an `obsm` key, or null for the one the data
 *             offers) | 'graph' (a neighbor graph: an `obsp` key, or null
 *             likewise) | 'expression' (an expression matrix as Data mapping
 *             names one: `"X"`, `"raw"`, `"layer:<name>"`, or null for
 *             the counts, else the mapped matrix) | 'labeling' (a
 *             categorical `obs` key as the page presents it, or null for
 *             what `automatic` says: `'none'`, no labeling, `'sample'`,
 *             the sample field by its name, or `'cluster'`, a clustering by
 *             its name, else the first categorical field; on a `required`
 *             labeling, which has no `automatic`, null is none chosen yet;
 *             and `false` where it declares `explicitNone`, no labeling
 *             chosen in so many words) | 'labelings' (several labelings
 *             at once: a list of distinct categorical `obs` keys, null
 *             for the one labeling its `automatic` reads, as a
 *             labeling's, and `false` where it declares `explicitNone`)
 *             | 'genes' (a boolean column of
 *             the genes the method reads, or null for the newest gene
 *             selection) | 'result' (a computed result by an element it
 *             wrote, `slot/key`, or null for the newest one) | 'cell' (one
 *             cell, a root: `{field, category, cell}`, a category of a
 *             categorical field as the legend shows it and the cell by its
 *             original position or by its obs name (the name a person sees
 *             on hover, the first open cell of that name), or `cell: null`
 *             for the cell of that category the method finds (its
 *             earliest); the category travels with the cell, so a replay on
 *             another dataset, where a position is another cell, still has
 *             what to start from; null while none is chosen) | 'dataset'
 *             (another dataset, by the name `dataset.open` takes: a
 *             sample's name, a dataset of My datasets, or a link; null
 *             while none is chosen) | 'categories' (some categories of one
 *             categorical field, `{field, categories}`, or null for what the
 *             method finds by itself, or what the option's `defaultText`
 *             says null is: Leiden refines none, every cell; on a `required`
 *             one, none chosen yet) | 'pseudotime' (a numeric `obs` key,
 *             stored or computed, or null for the one the data offers) |
 *             'embedding' (an `obsm` key of 2 or 3 columns, stored or
 *             computed, or null for what `automatic` says: the one the view
 *             in focus shows, or the layout of the other dimension of the
 *             one another option reads; and `false` where it declares
 *             `explicitNone`, no embedding chosen in so many words) |
 *             'numbers' (a list of distinct numbers, each within the
 *             bounds a `number` takes, in the order given: several values
 *             of one thing at once, Leiden's resolutions of a ladder). With a context,
 *             `context.cellsRefusal(value)`, `context.latentRefusal(key)`,
 *             `context.graphRefusal(key)`, `context.matrixRefusal(value)`,
 *             `context.labelingRefusal(key)`, `context.genesRefusal(key)`,
 *             `context.resultRefusal(name)`, `context.cellRefusal(value,
 *             record)`, `context.categoriesRefusal(value, record)`,
 *             `context.pseudotimeRefusal(key)`,
 *             `context.embeddingRefusal(key)` and
 *             `context.datasetRefusal(name, record)` say why the open dataset
 *             (or, for a dataset, the page) has none such, or null. An
 *             `expression` option says what its
 *             null reads (`automatic`: `'counts'`, the default, the counts
 *             else the mapped matrix; `'mapped'`, the mapped matrix)
 *   label     sentence case, no colon
 *   stepLabel the shorter name a history step's label gives it ("Min %"
 *             for "Min % expressing in either group"), sentence case: an
 *             options step says what it set on one line of the history's
 *             narrowest row ("Min %: 10"); left out where the label is
 *             short already. The label stays the step's sentence's word
 *   tip       the (i) tip registry key (`ui/components/info-tips.js`)
 *   group     'essentials' (always shown) or the id of a declared group
 *   default   the value, or `(context) => value` when it depends on the data
 *   choices   select / segmented / flags: `[{value, label, stepLabel?, unusable?}]`,
 *             or `(context, record) => [{value, label, unusable?}]`
 *             (`stepLabel`: as an option's, the shorter name a step's
 *             label gives the choice: "Exact (R)"). A
 *             choice the data rules out says why with `unusable(context,
 *             record) => string|null` (a clause: "needs counts"): it stays
 *             a choice, drawn disabled with its reason and refused with it.
 *             A choice whose meaning is what a domain of the state holds
 *             now (values "as Expression values shows them") names it,
 *             `reads: '<domain>'`: what is computed of it reads that domain
 *             (`app/compute/resolve.js`)
 *   automatic labeling: what null means, `'none'`, `'sample'` or `'cluster'`;
 *             left out of a `required` labeling, whose field a person names.
 *             labelings: what null reads, `'sample'` or `'cluster'`, one
 *             labeling found as a labeling's is
 *             embedding: left out, the one the view in focus shows;
 *             `{otherDimensionOf: '<key>'}`, the layout of the same basis
 *             in the other of 2 and 3 dimensions of the embedding the
 *             option `<key>` reads (`X_umap_3d` of `X_umap`), so a second
 *             layout compared with a first starts at its other dimension
 *             expression: `'counts'` (the default) or `'mapped'`;
 *             gene-sets of one set: the set null reads (`{name, genes}`,
 *             one Cellucid ships: the cell cycle's lists)
 *   single    gene-sets: `true` for one set rather than a list
 *   source    'reference' on an option whose choices and refusals are of
 *             the dataset the method's `dataset` option names, not the open
 *             one (`OPTION_SOURCES`; the kinds of `SOURCED_KINDS`, and a
 *             select or flags that `names` an array): they read
 *             `context.reference`, that dataset's own context, which is null
 *             while it is not open (its choices are then not known, and its
 *             values are held to their kind alone). Left out: the open
 *             dataset's
 *   explicitNone  labeling, labelings, embedding (`EXPLICIT_NONE_KINDS`): `{label,
 *             means}`, the choice of nothing, whose value is `false` (`'One
 *             sample'`, `'the cells are one sample'`; `'None'`, `'one
 *             layout alone'`): nothing chosen in so many words, apart from
 *             null, which is Automatic or none chosen yet; an input it names
 *             then reads nothing. Not on a labeling whose null already reads
 *             none (`automatic: 'none'`)
 *   min, max  number bounds (inclusive); `integer: true` for whole numbers;
 *             `above` a bound the value must be more than; `values` the
 *             only numbers allowed (2 or 3 dimensions). On `numbers`, the
 *             bounds of each number of the list
 *   preset    numbers: `{label, value}`, a list the form fills in with one
 *             button (Leiden's "Ladder"), within the bounds
 *   nullable  number, numbers, text: `true` when the value may be null (a
 *             blank field: "every column", "the usual name", "one
 *             resolution")
 *   required  `true` on an option whose null means nothing is chosen yet
 *             (`REQUIRABLE_KINDS`; its default is null; a labeling that is
 *             required has no `automatic`): a draft may hold
 *             null (a form being filled, a session saving it), a record that
 *             runs may not, and is refused with "<label> is needed"
 *             (`validate`'s `draft`)
 *   when      `(record, context) => boolean`: shown and applied only then
 *   check     `(value, record, context) => string|null`: a further rule,
 *             returning the reason a value is refused
 *   defaultText  how the docs table states a default that depends on data;
 *             of a `categories` option, what null is wherever it is said
 *   pages     select: `true` when its choices are the highlight pages (a
 *             page's id in the record; the actions name it by its name)
 *   names     select: the slot of the stored array the option's value is
 *             the key of (`'obs'`: a column of the cells; `'var'`: a
 *             column of the genes; `'obsm'`, `'obsp'`), on an option whose choices are made from the
 *             dataset's fields or arrays. Its action parameter carries it
 *             (`x-array`), so a replay on another dataset follows a column
 *             made there under another key, and a step that sets or runs
 *             the analysis on a computed column reads it and is out of date
 *             once another column is under the key
 *             (`actions/param-names.js`). An option that lists the
 *             dataset's fields and leaves it out fails
 *             `tests/analysis-options-schema-contract.test.mjs`. The kinds
 *             `variable`, `cells`, `latent` and `graph` say it themselves
 *   categoryOf  select: the key of the option that names the field this
 *             option's choices are the categories of (the reference group
 *             of "Group by"). Set back to its default when a person or an
 *             action changes that field; kept when the data changes under
 *             it (`reconcileChoices`)
 *   means     what an agent's action parameter says beyond the label
 *             (`actions/definitions/analysis.js` `optionParamSchema`): the
 *             values a choice made from the data takes, or what a choice
 *             does, where neither the label nor the values say it. Every
 *             word is sent with every call of an agent: only where it earns
 *             that
 *
 * `context` is what the data offers (fields, groups, matrices, genes); a
 * schema validates a record's shape without it and its choices with it.
 *
 * @module analysis/options/option-schema
 */

import { RESULT_NAME_PATTERN } from '../../actions/schema.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { ContractError } from '../../../utils/errors.js';


/** A cell scope's values (Cells, Within) as an agent's action names them (`means`). */
export const CELL_SCOPE_MEANS = 'all, visible (the cells the view shows) or page:<page name> (a highlight page\'s cells)';

/**
 * The cell scopes named by one word or a page (`cells`), as a pattern of
 * the action parameter (`actions/schema.js` `PATTERN_WORDS` says it in
 * words).
 */
export const CELL_SCOPE_PATTERN = '^(all|visible|page:.+)$';
const CELL_SCOPE = new RegExp(CELL_SCOPE_PATTERN, 'u');

export const OPTION_KINDS = Object.freeze([
  'select', 'segmented', 'number', 'boolean', 'text', 'flags', 'groups', 'gene-sets', 'variable',
  'cells', 'latent', 'embedding', 'graph', 'expression', 'labeling', 'labelings', 'genes', 'result', 'cell', 'categories', 'pseudotime', 'numbers',
  'dataset',
]);

/**
 * The datasets an option's choices and refusals are of (`source`): the open
 * one, or the one the method's `dataset` option names (`reference`).
 */
const OPTION_SOURCES = Object.freeze(['open', 'reference']);

/**
 * The kinds an option of another dataset may be of (`source: 'reference'`):
 * those whose choices are a dataset's arrays, plus a select or flags that
 * `names` an array (`OPTION_ARRAY_SLOTS`).
 */
const SOURCED_KINDS = Object.freeze(['labeling', 'labelings', 'embedding', 'latent', 'expression']);

/**
 * The kinds whose null means nothing is chosen yet, never a choice of the
 * data (Automatic, every column): the kinds an option may be `required` of,
 * each with the words of what it then needs.
 */
const REQUIRABLE_KINDS = Object.freeze({
  cell: () => 'a category (its earliest cell) or one cell of it',
  categories: () => 'a categorical field and its categories',
  'gene-sets': () => 'a gene set with a gene',
  variable: entry => `a variable of ${(entry.types ?? []).join(' or ')}`,
  labeling: entry => (entry.explicitNone === undefined ? 'a categorical field' : `a categorical field, or ${explicitNoneWords(entry.explicitNone)}`),
  dataset: () => 'a dataset by its name: a sample, a dataset of My datasets, or a link',
});

/** The parts of an `explicitNone`: the words of its choice, and what it means. */
const EXPLICIT_NONE_PARTS = Object.freeze(['label', 'means']);

/**
 * The kinds an option may declare an explicit none of (`explicitNone`,
 * `false`): those whose input a plan can read nothing of
 * (`app/compute/resolve.js`): a labeling (every cell together), several
 * labelings (none read) and an embedding (no layout).
 */
const EXPLICIT_NONE_KINDS = Object.freeze(['labeling', 'labelings', 'embedding']);

/** The part of an embedding's `automatic`: the option whose embedding's other dimension its null reads. */
const EMBEDDING_AUTOMATIC_PARTS = Object.freeze(['otherDimensionOf']);

/**
 * An explicit none inside a sentence: its label as a word of the
 * sentence and what it means ("one sample (the cells are one sample)").
 *
 * @param {{label: string, means: string}} explicitNone
 * @returns {string}
 */
function explicitNoneWords({ label, means }) {
  return `${lowerFirst(label)} (${means})`;
}

/**
 * Values joined as the values an option takes are said: "a", "a, or b",
 * "a, b, or c".
 *
 * @param {string[]} words
 * @returns {string}
 */
function orList(words) {
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')}, or ${words.at(-1)}`;
}

/**
 * The kinds whose value is one column's key, or null for Automatic: what
 * the key names, and the context's refusal of a key the open dataset lacks.
 */
const KEYED_KINDS = Object.freeze({
  labeling: Object.freeze({ what: 'a categorical field (an obs key)', refusal: 'labelingRefusal' }),
  pseudotime: Object.freeze({ what: 'a numeric field (an obs key)', refusal: 'pseudotimeRefusal' }),
  embedding: Object.freeze({ what: 'an embedding of 2 or 3 columns (an obsm key)', refusal: 'embeddingRefusal' }),
  genes: Object.freeze({ what: 'a boolean column of the genes (a var key)', refusal: 'genesRefusal' }),
});

/** The keys of a value of kind `cell`, in its canonical order (`normalize`). */
const CELL_VALUE_KEYS = Object.freeze(['field', 'category', 'cell']);

/** The slots an option's value may be the key of a stored array of (an entry's `names`). */
const OPTION_ARRAY_SLOTS = Object.freeze(['obs', 'var', 'obsm', 'obsp']);

/**
 * An expression matrix as an option names it (`X`, `raw`, `layer:<name>`),
 * as the pattern of its action parameter.
 */
export const MATRIX_PATTERN = '^(X|raw|layer:.+)$';
const MATRIX = new RegExp(MATRIX_PATTERN, 'u');
const RESULT_NAME = new RegExp(RESULT_NAME_PATTERN, 'u');

/**
 * What null means for an option of kind `labeling` (its `automatic`): no
 * labeling, the sample field by its name, or a clustering by its name, else
 * the first categorical field (`app/compute/candidates.js`
 * `automaticLabelingKey`).
 */
const LABELING_AUTOMATIC = Object.freeze(['none', 'sample', 'cluster']);

/**
 * What null means for an option of kind `expression` (its `automatic`):
 * the counts, else the mapped matrix (`counts`, the default); the mapped
 * matrix (`mapped`). `app/compute/candidates.js` `matrixRead` answers it.
 */
const MATRIX_AUTOMATIC = Object.freeze(['counts', 'mapped']);

const ESSENTIALS = 'essentials';

function requireText(value, what) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new ContractError('exact-text', `${what} must be exact non-empty text`);
  }
  return value;
}

/**
 * A step label (`stepLabel`): exact text shorter than the label it stands
 * for; an option's in sentence case, as its label is (a choice's follows
 * its label's case: "t-test (Welch)").
 */
function requireStepLabel(stepLabel, label, what, sentenceCase) {
  requireText(stepLabel, `${what} stepLabel`);
  if ((sentenceCase && !isSentenceCase(stepLabel)) || stepLabel.length >= label.length) {
    throw new ContractError('option-step-label', `${what} stepLabel "${stepLabel}" is a ${sentenceCase ? 'sentence-case ' : ''}name shorter than its label "${label}"`);
  }
}

/** Sentence case: a capital first letter, no colon, no Title Case words after it. */
export function isSentenceCase(label) {
  if (typeof label !== 'string' || label.length === 0) return false;
  if (label.endsWith(':')) return false;
  if (!/^[A-Z0-9%]/.test(label)) return false;
  const words = label.split(/\s+/).slice(1);
  // Later words may be acronyms (AUROC, BH) or symbols, never capitalised
  // ordinary words ("Max Adjusted P").
  return words.every(word => !/^[A-Z][a-z]+$/.test(word));
}

/** Structural equality of option values (plain data only). */
export function sameOptionValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameOptionValue(item, b[i]));
  }
  if (isObjectRecord(a)) {
    if (!isObjectRecord(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every(key => Object.hasOwn(b, key) && sameOptionValue(a[key], b[key]));
  }
  return Number.isNaN(a) && Number.isNaN(b);
}

function cloneValue(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function validateEntry(entry, groupIds, keys) {
  if (!isObjectRecord(entry)) throw new ContractError('option-record', 'An option entry must be an object');
  const key = requireText(entry.key, 'Option key');
  if (keys.has(key)) throw new ContractError('option-twice', `Option "${key}" is declared twice`);
  keys.add(key);
  if (!OPTION_KINDS.includes(entry.kind)) throw new ContractError('option-kind', `Option "${key}" has unknown kind ${entry.kind}`);
  requireText(entry.label, `Option "${key}" label`);
  if (!isSentenceCase(entry.label)) throw new ContractError('option-label-case', `Option "${key}" label "${entry.label}" must be sentence case`);
  requireText(entry.tip, `Option "${key}" tip`);
  if (entry.stepLabel !== undefined) requireStepLabel(entry.stepLabel, entry.label, `Option "${key}"`, true);
  if (entry.group !== ESSENTIALS && !groupIds.has(entry.group)) {
    throw new ContractError('option-group', `Option "${key}" names unknown group ${entry.group}`);
  }
  if (!Object.hasOwn(entry, 'default')) throw new ContractError('option-default', `Option "${key}" needs a default`);
  if (['select', 'segmented', 'flags'].includes(entry.kind)) {
    if (!Array.isArray(entry.choices) && typeof entry.choices !== 'function') {
      throw new ContractError('option-choices', `Option "${key}" needs its choices`);
    }
    if (Array.isArray(entry.choices)) {
      for (const choice of entry.choices) {
        if (!isObjectRecord(choice) || typeof choice.value !== 'string') {
          throw new ContractError('option-choice-shape', `Option "${key}" choices are { value: string, label }`);
        }
        requireText(choice.label, `Option "${key}" choice label`);
        if (choice.stepLabel !== undefined) requireStepLabel(choice.stepLabel, choice.label, `Option "${key}" choice "${choice.value}"`, false);
        requireAliases(choice, key);
        if (choice.reads !== undefined && (typeof choice.reads !== 'string' || choice.reads.length === 0)) {
          throw new ContractError('option-choice-reads', `Option "${key}" choice "${choice.value}" reads names the state domain its meaning follows, or is left out`);
        }
        if (choice.unusable !== undefined && typeof choice.unusable !== 'function') {
          throw new ContractError('option-choice-unusable', `Option "${key}" choice "${choice.value}" unusable is a function of the context, saying why the data rules it out`);
        }
      }
    }
  }
  if (entry.pages !== undefined && (entry.pages !== true || entry.kind !== 'select')) {
    throw new ContractError('option-pages', `Option "${key}" pages is true on a select, or left out`);
  }
  if (entry.names !== undefined && (!OPTION_ARRAY_SLOTS.includes(entry.names) || entry.kind !== 'select')) {
    throw new ContractError('option-array-slot', `Option "${key}" names the slot of the array its value is the key of (${OPTION_ARRAY_SLOTS.join(', ')}) on a select, or is left out`);
  }
  if (entry.source !== undefined && (!OPTION_SOURCES.includes(entry.source) || entry.source === 'open'
    || !(SOURCED_KINDS.includes(entry.kind) || (['select', 'flags'].includes(entry.kind) && (entry.kind === 'flags' || entry.names !== undefined))))) {
    throw new ContractError('option-source', `Option "${key}" source is 'reference' on an option of another dataset (a ${SOURCED_KINDS.join(', ')}, a select that names an array, or flags), or is left out for the open dataset's`);
  }
  if (entry.categoryOf !== undefined && (typeof entry.categoryOf !== 'string' || entry.kind !== 'select')) {
    throw new ContractError('option-category-of', `Option "${key}" categoryOf is the key of the option that names its field, on a select, or is left out`);
  }
  for (const name of ['when', 'check']) {
    if (entry[name] !== undefined && typeof entry[name] !== 'function') {
      throw new ContractError('option-function', `Option "${key}" ${name} must be a function`);
    }
  }
  if (entry.kind === 'number' || entry.kind === 'numbers') {
    for (const bound of ['min', 'max', 'above']) {
      if (entry[bound] !== undefined && !Number.isFinite(entry[bound])) {
        throw new ContractError('option-bound-finite', `Option "${key}" ${bound} must be finite`);
      }
    }
  }
  if (entry.kind === 'number' && entry.values !== undefined && (!Array.isArray(entry.values) || entry.values.length === 0 ||
    entry.values.some(value => !Number.isFinite(value)) || new Set(entry.values).size !== entry.values.length)) {
    throw new ContractError('option-values', `Option "${key}" values are the distinct numbers it may be`);
  }
  if (entry.preset !== undefined && (entry.kind !== 'numbers' || !isObjectRecord(entry.preset) || Object.keys(entry.preset).length !== 2
    || !isSentenceCase(entry.preset.label) || refuseNumbers(entry, entry.preset.value) !== null)) {
    throw new ContractError('option-preset', `Option "${key}" preset is { label, value } on a numbers option: a sentence-case label and a list it takes, or left out`);
  }
  if (entry.nullable !== undefined && (entry.nullable !== true || !['number', 'numbers', 'text'].includes(entry.kind))) {
    throw new ContractError('option-nullable', `Option "${key}" nullable is true on a number, a numbers or a text, or left out`);
  }
  if (entry.single !== undefined && (entry.single !== true || entry.kind !== 'gene-sets')) {
    throw new ContractError('option-single', `Option "${key}" single is true on a gene-sets option of one set, or left out`);
  }
  if (entry.kind === 'gene-sets' && (entry.single === true ? entry.default !== null && refuseValue(entry, entry.default) !== null : !Array.isArray(entry.default))) {
    throw new ContractError('option-gene-sets-default', `Option "${key}" has a default of its kind: ${entry.single === true ? 'one set { name, genes }, or null' : 'a list of sets'}`);
  }
  if (entry.required !== undefined && (entry.required !== true || !Object.hasOwn(REQUIRABLE_KINDS, entry.kind) || entry.default !== null || (entry.kind === 'gene-sets' && entry.single !== true))) {
    throw new ContractError('option-required', `Option "${key}" required is true on a ${Object.keys(REQUIRABLE_KINDS).join(' or ')} whose default is null (nothing chosen yet), or left out`);
  }
  if (entry.kind === 'labeling') {
    // A labeling a person must name has no Automatic; every other says what its null reads.
    if (entry.required === true ? entry.automatic !== undefined : !LABELING_AUTOMATIC.includes(entry.automatic)) {
      throw new ContractError('option-automatic-labeling', `Option "${key}" automatic says what a labeling left to Automatic is (${LABELING_AUTOMATIC.join(' or ')}), on a labeling a person need not name: a required one has none`);
    }
  } else if (entry.kind === 'labelings') {
    // Null reads one labeling found by its name; none read is its explicit none.
    if (!LABELING_AUTOMATIC.includes(entry.automatic) || entry.automatic === 'none') {
      throw new ContractError('option-automatic-labelings', `Option "${key}" automatic says which one labeling several labelings left to Automatic are (${LABELING_AUTOMATIC.filter(each => each !== 'none').join(' or ')}): none read is its explicitNone`);
    }
  } else if (entry.kind === 'gene-sets') {
    // What null reads: a set of genes, on an option of one set that holds it by default.
    if (entry.automatic !== undefined && (entry.single !== true || entry.default !== null || !isGeneSet(entry.automatic) || entry.automatic.genes.length === 0)) {
      throw new ContractError('option-automatic-gene-set', `Option "${key}" automatic is the gene set { name, genes } its null reads, on an option of one set whose default is null`);
    }
  } else if (entry.kind === 'expression') {
    if (entry.automatic !== undefined && !MATRIX_AUTOMATIC.includes(entry.automatic)) {
      throw new ContractError('option-automatic-matrix', `Option "${key}" automatic says what a matrix left to Automatic is (${MATRIX_AUTOMATIC.join(' or ')}), or is left out for the counts`);
    }
  } else if (entry.kind === 'embedding') {
    // The other option is checked once every option is known (`defineOptions`).
    const automatic = entry.automatic;
    if (automatic !== undefined && (!isObjectRecord(automatic) || Object.keys(automatic).some(part => !EMBEDDING_AUTOMATIC_PARTS.includes(part))
      || typeof automatic.otherDimensionOf !== 'string' || automatic.otherDimensionOf === key)) {
      throw new ContractError('option-automatic-other-dimension', `Option "${key}" automatic is { otherDimensionOf: '<another embedding option>' }, the layout of the other dimension of the embedding that option reads, or is left out for the one the view in focus shows`);
    }
  } else if (entry.automatic !== undefined) {
    throw new ContractError('option-automatic-kind', `Option "${key}" automatic says what a labeling, an embedding or a matrix left to Automatic is, on those only (several labelings as a labeling)`);
  }
  if (entry.explicitNone !== undefined) {
    const none = entry.explicitNone;
    if (!EXPLICIT_NONE_KINDS.includes(entry.kind) || !isObjectRecord(none) || Object.keys(none).some(part => !EXPLICIT_NONE_PARTS.includes(part))
      || !isSentenceCase(none.label) || typeof none.means !== 'string' || none.means === '' || none.means.trim() !== none.means) {
      throw new ContractError('option-explicit-none', `Option "${key}" explicitNone is { label, means } on a ${EXPLICIT_NONE_KINDS.join(' or ')}: the sentence-case words of its choice of nothing, and what that means`);
    }
    // Two values for one meaning would be two recipes of one result.
    if (entry.automatic === 'none') throw new ContractError('option-explicit-none-automatic', `Option "${key}" explicitNone says no field, which its null left to Automatic reads already`);
  }
}

/**
 * Why the data rules a choice out (`unusable`), or null: always null with
 * no context, since only the data can rule a choice out.
 *
 * @param {{unusable?: (context: object, record: object) => (string|null)}|undefined} choice
 * @param {object} [context]
 * @param {object} [record]
 * @returns {string|null}
 */
export function choiceUnusable(choice, context, record) {
  if (choice?.unusable === undefined || context === undefined) return null;
  return choice.unusable(context, record) ?? null;
}

/**
 * A choice's other names (`aliases`: the same choice as something else names
 * it, as the mapped expression matrix is also `X`): distinct strings, never
 * its own value.
 */
function requireAliases(choice, key) {
  if (choice.aliases === undefined) return;
  if (!Array.isArray(choice.aliases) || choice.aliases.some(alias => typeof alias !== 'string' || alias.length === 0 || alias === choice.value) ||
    new Set(choice.aliases).size !== choice.aliases.length) {
    throw new ContractError('option-choice-aliases', `Option "${key}" choice "${choice.value}" aliases are distinct names other than its value`);
  }
}

/** The choice `value` names (its value or one of its aliases), or undefined. */
function choiceNamed(choices, value) {
  return choices.find(choice => choice.value === value) ?? choices.find(choice => choice.aliases?.includes(value));
}

/**
 * A list of groups in the order its picker shows them (`context.groupsFor`,
 * the field's categories), ids the data does not list after them as given: a
 * set of groups has one form, so the picker reading it back (every time the
 * form refreshes) changes nothing: a list in a caller's own order that the next
 * refresh rewrote into the field's order would be recorded as "Changed
 * outside the history".
 */
function groupsInOrder(entry, value, record, context) {
  if (value?.mode !== 'subset' || typeof context?.groupsFor !== 'function') return value;
  const groups = context.groupsFor(entry, record) ?? [];
  if (groups.length === 0) return value;
  const chosen = new Set(value.ids);
  const listed = groups.map(group => String(group.id)).filter(id => chosen.has(id));
  const known = new Set(listed);
  return { mode: 'subset', ids: [...listed, ...value.ids.filter(id => !known.has(id))] };
}

/**
 * The context an entry's choices and refusals read: the open dataset's, or
 * for an option of another dataset (`source: 'reference'`) that dataset's
 * own (`context.reference`), undefined while it is not open.
 *
 * @param {{source?: string}} entry
 * @param {object|undefined} context
 * @returns {object|undefined}
 */
function contextOf(entry, context) {
  if (entry.source !== 'reference') return context;
  return context?.reference ?? undefined;
}

/** An entry's choices; null when they depend on data and no context (of its dataset) is given. */
export function choicesOf(entry, context, record) {
  if (Array.isArray(entry.choices)) return entry.choices;
  const own = contextOf(entry, context);
  if (typeof entry.choices === 'function') return own === undefined ? null : entry.choices(own, record);
  return null;
}

const isName = value => typeof value === 'string' && value.length > 0;

/** Whether `value` is one gene set: `{name, genes}`, a name of some text and genes each named. */
function isGeneSet(value) {
  return isObjectRecord(value) && Object.keys(value).length === 2 && typeof value.name === 'string' && value.name.trim().length > 0 &&
    Array.isArray(value.genes) && value.genes.every(gene => typeof gene === 'string' && gene.length > 0);
}

/** Whether `value` is some categories of one field by name, `{field, categories}`: each category once, at least one. */
function isCategoriesOfField(value) {
  return isObjectRecord(value) && Object.keys(value).length === 2 && isName(value.field) &&
    Array.isArray(value.categories) && value.categories.length > 0 && value.categories.every(isName) &&
    new Set(value.categories).size === value.categories.length;
}

/**
 * Whether `value` is one cell as a `cell` option holds it: a category of a
 * field by name, and the cell by its original position, by its obs name, or
 * null (its earliest); `cell` may be left out (an agent's call), which
 * `normalize` writes as null.
 */
function isCellValue(value) {
  return isObjectRecord(value) && Object.keys(value).every(key => CELL_VALUE_KEYS.includes(key)) &&
    isName(value.field) && isName(value.category) &&
    (value.cell === undefined || value.cell === null || isName(value.cell) || (Number.isSafeInteger(value.cell) && value.cell >= 0));
}

/** A `cell` value with its three keys in their order: one cell has one form, so two records that mean it compare equal. */
function canonicalCell(value) {
  return { field: value.field, category: value.category, cell: value.cell ?? null };
}

/**
 * The values an option of a keyed kind takes, in a sentence: the key, its
 * explicit none, and Automatic where null is one.
 *
 * @param {object} entry
 * @param {string} what - What the key names (`KEYED_KINDS`)
 * @returns {string}
 */
function keyedValuesWords(entry, what) {
  return orList([
    what,
    ...(entry.explicitNone === undefined ? [] : [`false for ${explicitNoneWords(entry.explicitNone)}`]),
    ...(entry.required === true ? [] : ['left to Automatic']),
  ]);
}

/**
 * The reason `value` is not one number an option of kind `number` takes
 * (its bounds, whole, its `values`), or null.
 */
function refuseNumber(entry, value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${label} must be a number`;
  if (entry.integer === true && !Number.isSafeInteger(value)) return `${label} must be a whole number`;
  if (entry.values !== undefined && !entry.values.includes(value)) return `${label} must be ${entry.values.join(' or ')}`;
  if (entry.min !== undefined && value < entry.min) return `${label} must be at least ${entry.min}`;
  if (entry.above !== undefined && value <= entry.above) return `${label} must be more than ${entry.above}`;
  if (entry.max !== undefined && value > entry.max) return `${label} must be at most ${entry.max}`;
  return null;
}

/**
 * The reason `value` is not a list an option of kind `numbers` takes, or
 * null: one or more numbers, each as a `number` of its bounds is, none
 * twice (each is one value of the same thing: a repeat would ask for it
 * twice).
 */
function refuseNumbers(entry, value) {
  const label = entry.label;
  if (!Array.isArray(value) || value.length === 0) return `${label} must be a list of one or more numbers`;
  for (const item of value) {
    const reason = refuseNumber(entry, item, `Each of ${lowerFirst(label)}`);
    if (reason !== null) return reason;
  }
  const repeated = value.find((item, at) => value.indexOf(item) !== at);
  return repeated === undefined ? null : `${label} holds ${repeated} twice`;
}

/**
 * The reason `value` is not a valid value of `entry`, or null. A null of a
 * `required` option is refused unless the record is a draft.
 */
function refuseValue(entry, value, record, outer, draft = false) {
  const label = entry.label;
  // An option of another dataset is held to that dataset's context, or to its kind alone while it is not open.
  const context = contextOf(entry, outer);
  if (value === null && entry.required === true) {
    return draft ? null : `${label} is needed: ${REQUIRABLE_KINDS[entry.kind](entry)}`;
  }
  switch (entry.kind) {
    case 'select':
    case 'segmented': {
      if (typeof value !== 'string') return `${label} must be one of its choices`;
      const choices = choicesOf(entry, context, record);
      if (choices === null) break;
      const choice = choiceNamed(choices, value);
      if (choice === undefined) return `${label} has no choice "${value}"`;
      const unusable = choiceUnusable(choice, context, record);
      if (unusable !== null) return `${label}: ${unusable}`;
      break;
    }
    case 'flags': {
      if (!Array.isArray(value) || value.some(item => typeof item !== 'string') || new Set(value).size !== value.length) {
        return `${label} must be a list of distinct choices`;
      }
      const choices = choicesOf(entry, context, record);
      if (choices !== null) {
        const allowed = new Set(choices.map(choice => choice.value));
        const unknown = value.find(item => !allowed.has(item));
        if (unknown !== undefined) return `${label} has no choice "${unknown}"`;
        for (const item of value) {
          const unusable = choiceUnusable(choices.find(choice => choice.value === item), context, record);
          if (unusable !== null) return `${label}: ${unusable}`;
        }
      }
      break;
    }
    case 'number': {
      if (value === null && entry.nullable === true) break;
      const reason = refuseNumber(entry, value, label);
      if (reason !== null) return reason;
      break;
    }
    case 'numbers': {
      if (value === null && entry.nullable === true) break;
      const reason = refuseNumbers(entry, value);
      if (reason !== null) return reason;
      break;
    }
    case 'boolean':
      if (typeof value !== 'boolean') return `${label} must be on or off`;
      break;
    case 'text':
      if (value === null && entry.nullable === true) break;
      if (typeof value !== 'string') return `${label} must be text`;
      break;
    case 'cells': {
      const named = typeof value === 'string' && CELL_SCOPE.test(value);
      if (!named && !isCategoriesOfField(value)) return `${label} must be ${CELL_SCOPE_MEANS}, or the categories of a field as { field, categories }`;
      const reason = context?.cellsRefusal?.(value) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'cell': {
      if (value === null) break;
      if (!isCellValue(value)) return `${label} must be { field, category } (the earliest cell of that category), with cell (an original position or an obs name) for one cell`;
      const reason = context?.cellRefusal?.(canonicalCell(value), record) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'categories': {
      if (value === null) break;
      if (!isCategoriesOfField(value)) return `${label} must be { field, categories }, some categories of a categorical field, or null (${lowerFirst(describeValue(entry, null))})`;
      const reason = context?.categoriesRefusal?.(value, record) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'latent':
    case 'graph': {
      if (value === null) break;
      const what = entry.kind === 'latent' ? 'a latent space (an obsm key)' : 'a neighbor graph (an obsp key)';
      if (typeof value !== 'string' || value.length === 0) return `${label} must be ${what}, or left to the one the data offers`;
      const reason = (entry.kind === 'latent' ? context?.latentRefusal?.(value) : context?.graphRefusal?.(value)) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'expression': {
      if (value === null) break;
      if (typeof value !== 'string' || !MATRIX.test(value)) return `${label} must be X, raw or layer:<layer name>, or left to the counts`;
      const reason = context?.matrixRefusal?.(value) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'labeling':
    case 'pseudotime':
    case 'embedding':
    case 'genes': {
      if (value === null) break;
      // An explicit none: nothing, chosen.
      if (value === false && entry.explicitNone !== undefined) break;
      const { what, refusal } = KEYED_KINDS[entry.kind];
      if (typeof value !== 'string' || value.length === 0) return `${label} must be ${keyedValuesWords(entry, what)}`;
      const reason = context?.[refusal]?.(value) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'labelings': {
      if (value === null) break;
      if (value === false && entry.explicitNone !== undefined) break;
      if (!Array.isArray(value) || value.length === 0 || value.some(item => typeof item !== 'string' || item.length === 0) || new Set(value).size !== value.length) {
        return `${label} must be ${optionValuesWords(entry, { none: 'null' })}`;
      }
      for (const item of value) {
        const reason = context?.labelingRefusal?.(item) ?? null;
        if (reason !== null) return `${label}: ${reason}`;
      }
      break;
    }
    case 'dataset': {
      if (value === null) break;
      if (!isName(value) || value.trim() !== value) return `${label} must be a dataset by its name: a sample, a dataset of My datasets, or a link`;
      const reason = context?.datasetRefusal?.(value, record) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'result': {
      if (value === null) break;
      if (typeof value !== 'string' || !RESULT_NAME.test(value)) return `${label} must be a computed result as slot/key, or left to the newest one`;
      const reason = context?.resultRefusal?.(value) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'groups':
      if (!isObjectRecord(value)) return `${label} must be all groups or a list of groups`;
      if (value.mode === 'all') {
        if (Object.keys(value).length !== 1) return `${label} "all" holds no other keys`;
      } else if (value.mode === 'subset') {
        if (Object.keys(value).length !== 2 || !Array.isArray(value.ids) ||
          value.ids.some(id => typeof id !== 'string' || id.length === 0) ||
          new Set(value.ids).size !== value.ids.length) {
          return `${label} must list distinct group ids`;
        }
      } else {
        return `${label} must be all groups or a list of groups`;
      }
      break;
    case 'variable':
      if (value === null) break;
      if (!isObjectRecord(value) || Object.keys(value).length !== 2 ||
        typeof value.type !== 'string' || typeof value.key !== 'string' || value.key.length === 0 ||
        !(entry.types ?? []).includes(value.type)) {
        return `${label} must be a variable of ${(entry.types ?? []).join(' or ')}`;
      }
      if (context !== undefined && typeof context.variableExists === 'function' &&
        !context.variableExists(value.type, value.key)) {
        return `${label}: this dataset has no "${value.key}"`;
      }
      break;
    case 'gene-sets':
      if (entry.single === true) {
        // One set, or nothing for the set it reads then (`automatic`); a set that runs names a gene (a draft may name none yet).
        if (value === null && entry.automatic !== undefined) break;
        if (!isGeneSet(value)) return `${label} must be one gene set { name, genes }`;
        if (value.genes.length === 0 && !draft) return `${label} is needed: ${REQUIRABLE_KINDS['gene-sets']()}`;
        break;
      }
      if (!Array.isArray(value)) return `${label} must be a list of gene sets`;
      for (const set of value) {
        if (!isGeneSet(set)) return `${label} must be gene sets of { name, genes }`;
      }
      if (new Set(value.map(set => set.name)).size !== value.length) return `${label} set names must be distinct`;
      break;
    default:
      return `${label} has an unknown kind`;
  }
  if (entry.check !== undefined) {
    const reason = entry.check(value, record, context);
    if (reason !== null && reason !== undefined) return reason;
  }
  return null;
}

/**
 * Declare an analysis's options.
 *
 * @param {object} spec
 * @param {string} spec.id - The analysis id (`genesPanel`, `differential`, …).
 * @param {Array<{id: string, title: string, tip?: string, flat?: boolean}>} spec.groups -
 *   The "More options" sections, in order. `flat: true`: its options stand
 *   under "More options" with no header of their own (a schema whose every
 *   further option is one group needs no second thing to open).
 * @param {object[]} spec.options - The entries, in form order.
 */
export function defineOptions(spec) {
  if (!isObjectRecord(spec)) throw new ContractError('schema-record', 'An options schema spec must be an object');
  const id = requireText(spec.id, 'Options schema id');
  if (!Array.isArray(spec.groups) || !Array.isArray(spec.options)) {
    throw new ContractError('schema-parts', `Options schema "${id}" needs groups and options arrays`);
  }
  const groupIds = new Set();
  const groups = spec.groups.map(group => {
    if (!isObjectRecord(group)) throw new ContractError('group-record', 'An option group must be an object');
    const groupId = requireText(group.id, 'Option group id');
    if (groupId === ESSENTIALS || groupIds.has(groupId)) throw new ContractError('group-id', `Option group "${groupId}" is reserved or duplicated`);
    groupIds.add(groupId);
    requireText(group.title, `Option group "${groupId}" title`);
    if (!isSentenceCase(group.title)) throw new ContractError('group-title-case', `Option group title "${group.title}" must be sentence case`);
    if (group.flat !== undefined && group.flat !== true) throw new ContractError('group-flat', `Option group "${groupId}" flat is true, or left out`);
    return Object.freeze({ id: groupId, title: group.title, tip: group.tip ?? null, flat: group.flat === true });
  });
  const keys = new Set();
  for (const entry of spec.options) validateEntry(entry, groupIds, keys);
  for (const entry of spec.options) {
    if (entry.categoryOf !== undefined && !keys.has(entry.categoryOf)) {
      throw new ContractError('option-category-of-missing', `Option "${entry.key}" is a category of "${entry.categoryOf}", which options "${id}" do not have`);
    }
    const of = entry.kind === 'embedding' ? entry.automatic?.otherDimensionOf : undefined;
    if (of !== undefined && spec.options.find(other => other.key === of)?.kind !== 'embedding') {
      throw new ContractError('option-other-dimension-missing', `Option "${entry.key}" reads the other dimension of the embedding "${of}" reads, which is no embedding option of "${id}"`);
    }
  }
  const entries = spec.options.map(entry => Object.freeze({ ...entry }));
  const byKey = new Map(entries.map(entry => [entry.key, entry]));

  const defaultOf = (entry, context) => cloneValue(
    typeof entry.default === 'function' ? entry.default(context) : entry.default
  );

  const schema = {
    id,
    groups: Object.freeze(groups),
    entries: Object.freeze(entries),
    keys: Object.freeze([...keys]),

    entry(key) {
      const entry = byKey.get(key);
      if (entry === undefined) throw new RangeError(`Options "${id}" have no option "${key}"`);
      return entry;
    },

    /** The entries of one group ('essentials' or a declared group id). */
    group(groupId) {
      if (groupId !== ESSENTIALS && !groupIds.has(groupId)) {
        throw new RangeError(`Options "${id}" have no group "${groupId}"`);
      }
      return entries.filter(entry => entry.group === groupId);
    },

    /** A fresh record of every default. */
    defaults(context) {
      const record = {};
      for (const entry of entries) record[entry.key] = defaultOf(entry, context);
      return record;
    },

    defaultOf(key, context) {
      return defaultOf(schema.entry(key), context);
    },

    isVisible(key, record, context) {
      const entry = schema.entry(key);
      return entry.when === undefined || entry.when(record, context) === true;
    },

    /**
     * @param {object} record
     * @param {object} [context]
     * @param {readonly string[]|null} [keys] - The options held to what the
     *   data offers (`context`); every other one is held to its kind alone.
     *   Null: every option. An action that sets some options checks those
     *   against the data and leaves the rest as they are: an option that
     *   names a field the dataset lost is no reason to refuse another.
     * @param {{draft?: boolean}} [how] - `draft: true` for a record being
     *   filled (a form, what a session saves of one): a `required` option
     *   may still be null. A record that runs is no draft.
     * @returns {{ valid: boolean, errors: string[] }} Every reason the
     *   record is refused: not an object, an unknown or missing key, or a
     *   value its entry refuses.
     */
    validate(record, context, keys = null, { draft = false } = {}) {
      const errors = [];
      if (!isObjectRecord(record)) {
        return { valid: false, errors: [`${id} options must be an object`] };
      }
      for (const key of Object.keys(record)) {
        if (!byKey.has(key)) errors.push(`${id} options have no option "${key}"`);
      }
      // `when` reads other keys: on a record missing some, every value is
      // held only to its kind, and the missing keys are the refusal.
      const complete = entries.every(entry => Object.hasOwn(record, entry.key));
      for (const entry of entries) {
        if (!Object.hasOwn(record, entry.key)) {
          errors.push(`${id} options are missing "${entry.key}"`);
          continue;
        }
        // An option that does not apply (`when`) keeps its value but is held
        // only to its kind: its choices may name what this data lacks, and
        // it needs no value (`required`).
        const holds = entry.when === undefined || context === undefined || (complete && entry.when(record, context) === true);
        const applies = (keys === null || keys.includes(entry.key)) && holds;
        const reason = refuseValue(entry, record[entry.key], record, applies ? context : undefined, draft || !holds);
        if (reason !== null) errors.push(reason);
      }
      return { valid: errors.length === 0, errors };
    },

    /** The reason one value is refused, or null (`how` as `validate`'s). */
    refuse(key, value, record, context, { draft = false } = {}) {
      return refuseValue(schema.entry(key), value, record, context, draft);
    },

    /**
     * A validated copy (`validate`, with its `keys` and `how`); throws a
     * TypeError naming every refusal. A value has one form in it: a choice
     * given by another name is its own value, a list of groups is in the
     * picker's order, a cell has its three keys.
     */
    normalize(record, context, keys = null, how = {}) {
      const { valid, errors } = schema.validate(record, context, keys, how);
      if (!valid) throw new TypeError(errors.join('; '));
      const copy = {};
      for (const entry of entries) {
        let value = record[entry.key];
        // A choice given by another name is kept by its own value.
        if ((entry.kind === 'select' || entry.kind === 'segmented') && context !== undefined) {
          const choices = choicesOf(entry, context, record);
          if (choices !== null) value = choiceNamed(choices, value)?.value ?? value;
        }
        if (entry.kind === 'groups') value = groupsInOrder(entry, value, record, context);
        if (entry.kind === 'cell' && value !== null) value = canonicalCell(value);
        copy[entry.key] = cloneValue(value);
      }
      return copy;
    },

    /**
     * A record from some keys: the defaults with `partial` over them, as a
     * preset sends ("Score as signature"). Unknown keys are refused.
     */
    withDefaults(partial, context) {
      if (!isObjectRecord(partial)) throw new TypeError(`${id} preset options must be an object`);
      for (const key of Object.keys(partial)) {
        if (!byKey.has(key)) throw new RangeError(`${id} options have no option "${key}"`);
      }
      return schema.normalize({ ...schema.defaults(context), ...structuredClone(partial) }, context);
    },

    /**
     * The keys whose value differs from the default and that apply (their
     * `when` holds), optionally within one group.
     */
    changedKeys(record, context, groupId = null) {
      return entries
        .filter(entry => groupId === null || entry.group === groupId)
        .filter(entry => entry.when === undefined || entry.when(record, context) === true)
        .filter(entry => !sameOptionValue(record[entry.key], defaultOf(entry, context)))
        .map(entry => entry.key);
    },

    /** How the docs table states an entry's default. */
    describeDefault(key) {
      const entry = schema.entry(key);
      if (typeof entry.defaultText === 'string') return entry.defaultText;
      if (typeof entry.default === 'function') {
        throw new ContractError('option-default-text', `Option "${key}" has a data-dependent default and needs defaultText`);
      }
      return describeValue(entry, entry.default);
    },
  };
  return Object.freeze(schema);
}

/**
 * Whether an option names a stored array the open dataset does not hold
 * (`context.holdsArray(slot, key)` answers false): a column computed and
 * removed since, or replaced by nothing. Such a value is kept and said as
 * such where the options are shown and run, never rewritten: the state a
 * history step or a session holds is put back as it was, and the option is
 * the person's to change.
 */
function namesArrayGone(entry, value, outer) {
  const context = contextOf(entry, outer);
  return entry.names !== undefined && typeof value === 'string' && value !== '' &&
    typeof context?.holdsArray === 'function' && context.holdsArray(entry.names, value) === false;
}

/**
 * `record` with its dependent choices reconciled: a choice made from the
 * data or from another option that no longer offers the value held returns
 * to its default, else to the first choice offered (a list of flags keeps
 * those still offered). Choices not known yet (null: the data is still
 * being read) keep the value.
 *
 * What a person chose of the data is never rewritten because the data
 * changed under it: the key of a stored array (`names`) stays when the data
 * changes, and whenever the dataset no longer holds it (`namesArrayGone`);
 * a category of a field (`categoryOf`) returns to its default only when
 * that field is the option just changed. Whoever shows or runs the options
 * says what such a value names no more.
 *
 * @param {ReturnType<typeof defineOptions>} schema
 * @param {object} record
 * @param {object} context
 * @param {string|null} [changedKey] - The option a person or an action just
 *   changed (left as it is); null when the data changed
 * @returns {object} `record` itself when nothing changed
 */
export function reconcileChoices(schema, record, context, changedKey = null) {
  let next = record;
  for (const entry of schema.entries) {
    if (entry.key === changedKey) continue;
    if (entry.categoryOf !== undefined) {
      if (entry.categoryOf === changedKey) next = { ...next, [entry.key]: schema.defaultOf(entry.key, context) };
      continue;
    }
    if (typeof entry.choices !== 'function') continue;
    const choices = choicesOf(entry, context, next);
    if (choices === null) continue;
    const value = next[entry.key];
    if (entry.kind === 'flags') {
      const allowed = new Set(choices.map(choice => choice.value));
      const kept = value.filter(item => allowed.has(item));
      if (kept.length !== value.length) next = { ...next, [entry.key]: kept };
      continue;
    }
    if (choices.some(choice => choice.value === value)) continue;
    if (entry.names !== undefined && value !== '' && (changedKey === null || namesArrayGone(entry, value, context))) continue;
    const preferred = schema.defaultOf(entry.key, context);
    next = { ...next, [entry.key]: choices.some(choice => choice.value === preferred) ? preferred : (choices[0]?.value ?? preferred) };
  }
  return next;
}

/**
 * Some of a schema's options as a form of their own (all essentials), as
 * the expanded view shows an analysis's display options: each entry's rules
 * (`when`, `choices`, `check`) read the whole record, `outer()`, with the
 * form's values over it, since a display option may apply only for another
 * option's value (composition's "Bars per" needs samples and a condition).
 *
 * @param {Object} schema - A schema from `defineOptions`
 * @param {{id: string, keys: string[], outer: () => Object}} subset
 */
export function subsetOptions(schema, { id, keys, outer }) {
  if (typeof outer !== 'function') throw new TypeError('An options subset reads the whole record from outer()');
  const whole = record => ({ ...outer(), ...record });
  return defineOptions({
    id,
    groups: [],
    options: keys.map(key => {
      const entry = schema.entry(key);
      return {
        ...entry,
        group: ESSENTIALS,
        ...(entry.when === undefined ? {} : { when: (record, context) => entry.when(whole(record), context) }),
        ...(typeof entry.choices === 'function'
          ? { choices: (context, record) => entry.choices(context, whole(record)) }
          : {}),
        ...(entry.check === undefined ? {} : { check: (value, record, context) => entry.check(value, whole(record), context) })
      };
    })
  });
}

/** A value as text, as the docs and the "n changed" summary state it. */
export function describeValue(entry, value) {
  switch (entry.kind) {
    case 'select':
    case 'segmented': {
      const choice = Array.isArray(entry.choices) ? entry.choices.find(c => c.value === value) : null;
      return choice ? choice.label : String(value);
    }
    case 'flags': {
      if (value.length === 0) return 'None';
      const labels = Array.isArray(entry.choices)
        ? value.map(item => entry.choices.find(c => c.value === item)?.label ?? item)
        : value;
      return labels.join(', ');
    }
    case 'boolean':
      return value ? 'On' : 'Off';
    case 'groups':
      return value.mode === 'all' ? 'All' : `${value.ids.length} selected`;
    case 'gene-sets':
      if (entry.single === true) {
        const set = value ?? entry.automatic ?? null;
        return set === null ? 'None' : `${set.name} (${formatCountOf(set.genes.length, 'gene')})`;
      }
      return value.length === 0 ? 'None' : value.map(set => set.name).join(', ');
    case 'variable':
      return value === null ? 'None' : value.key;
    case 'numbers':
      // None given: what the option says that means (Leiden's one resolution).
      return value === null ? entry.defaultText ?? 'None' : value.map(String).join(', ');
    case 'text':
      return value === null || value.length === 0 ? 'None' : value;
    case 'cells':
      if (value === 'all') return 'All open cells';
      if (value === 'visible') return 'Visible cells';
      if (typeof value === 'string') return `Page ${value.slice('page:'.length)}`;
      return `${value.field}: ${value.categories.join(', ')}`;
    case 'cell':
      if (value === null) return 'Not chosen';
      if (value.cell === null || value.cell === undefined) return `${value.category} (${value.field}), its earliest cell`;
      return typeof value.cell === 'string' ? `Cell ${value.cell} of ${value.category} (${value.field})` : `A cell of ${value.category} (${value.field})`;
    case 'dataset':
      return value === null ? 'Not chosen' : value;
    case 'categories':
      // None named: none chosen yet where it must be, else what the option says that means (Leiden refines none: every
      // cell), else the method finds them.
      if (value === null && entry.required === true) return 'Not chosen';
      if (value === null) return entry.defaultText ?? 'Found automatically';
      return `${value.categories.join(', ')} (${value.field})`;
    case 'embedding':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      return value === null ? 'Automatic' : String(value);
    case 'latent':
    case 'graph':
    case 'genes':
    case 'result':
    case 'pseudotime':
      return value === null ? 'Automatic' : value;
    case 'expression':
      return value === null ? 'Automatic' : expressionMatrixName(value);
    case 'labeling':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      if (value !== null) return String(value);
      if (entry.required === true) return 'Not chosen';
      return entry.automatic === 'none' ? 'None' : 'Automatic';
    case 'labelings':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      return value === null ? 'Automatic' : value.join(', ');
    default:
      return value === null ? 'None' : String(value);
  }
}

/** An explicit none as the values an option takes say it: its value, its label and what it means. */
function explicitNoneValueWords({ label, means }, code) {
  return `${code('false')} (${label}: ${means})`;
}

/**
 * The values an option takes, in words, as the methods' reference and an
 * agent read them. A choice the data may rule out says so; what no value
 * means is the option's `defaultText`.
 *
 * @param {object} entry - An entry of a schema, its choices fixed
 * @param {{code?: (text: string) => string, none?: string}} [as] - How a value to be given as it is written is marked,
 *   and the word for no value
 * @returns {string}
 */
export function optionValuesWords(entry, { code = text => text, none = 'nothing' } = {}) {
  const orNothing = entry.nullable === true ? `, or ${none}` : '';
  const choiceWords = choice => `${code(choice.value)} (${choice.label})${choice.unusable === undefined ? '' : ', when the data allows it'}`;
  const bounds = [
    entry.min === undefined ? null : `at least ${entry.min}`,
    entry.above === undefined ? null : `more than ${entry.above}`,
    entry.max === undefined ? null : `at most ${entry.max}`,
  ].filter(bound => bound !== null);
  switch (entry.kind) {
    case 'number': {
      if (entry.values !== undefined) return `${entry.values.join(' or ')}${orNothing}`;
      return `A ${entry.integer === true ? 'whole number' : 'number'}${bounds.length === 0 ? '' : `, ${bounds.join(', ')}`}${orNothing}`;
    }
    case 'numbers':
      return `A list of distinct ${entry.integer === true ? 'whole numbers' : 'numbers'}${bounds.length === 0 ? '' : `, each ${bounds.join(', ')}`}${orNothing}`;
    case 'boolean': return 'On or off';
    case 'text': return `Text${orNothing}`;
    case 'select':
    case 'segmented': return entry.choices.map(choiceWords).join(', ');
    case 'flags': return `Any of ${entry.choices.map(choiceWords).join(', ')}`;
    case 'cells': return `${code('"all"')}, ${code('"visible"')}, ${code('"page:<page name>"')}, or ${code('{field, categories}')}`;
    case 'latent': return `An ${code('obsm')} key, or ${none}`;
    case 'embedding': return orList([
      `An ${code('obsm')} key of 2 or 3 columns`,
      ...(entry.explicitNone === undefined ? [] : [explicitNoneValueWords(entry.explicitNone, code)]),
      none,
    ]);
    case 'graph': return `An ${code('obsp')} key, or ${none}`;
    case 'expression': return `${code('"X"')}, ${code('"raw"')} or ${code('"layer:<name>"')}, or ${none}`;
    case 'labeling': return orList([
      `A categorical ${code('obs')} key`,
      ...(entry.explicitNone === undefined ? [] : [explicitNoneValueWords(entry.explicitNone, code)]),
      ...(entry.required === true ? [] : [none]),
    ]);
    case 'labelings': return orList([
      `A list of distinct categorical keys of ${code('obs')}`,
      ...(entry.explicitNone === undefined ? [] : [explicitNoneValueWords(entry.explicitNone, code)]),
      none,
    ]);
    case 'genes': return `A boolean ${code('var')} key of the genes read, or ${none}`;
    case 'result': return `A computed result as ${code('slot/key')}, or ${none}`;
    case 'cell': return `${code('{field, category}')} (the category's earliest cell), with ${code('cell')} (an original position, or the cell's obs name) for one cell${entry.required === true ? '' : `, or ${none}`}`;
    case 'dataset': return `A dataset by its name: a sample's, a dataset of My datasets, or a link${entry.required === true ? '' : `, or ${none}`}`;
    case 'categories': return `${code('{field, categories}')}${entry.required === true ? '' : `, or ${none}`}`;
    case 'pseudotime': return `A numeric ${code('obs')} key, or ${none}`;
    case 'gene-sets': return entry.single === true
      ? `One gene set as ${code('{name, genes}')}${entry.automatic === undefined ? '' : `, or ${none}`}`
      : `A list of gene sets, each ${code('{name, genes}')}`;
    default: throw new Error(`The values of an option of kind ${entry.kind} have no words here (option-schema.js optionValuesWords).`);
  }
}
