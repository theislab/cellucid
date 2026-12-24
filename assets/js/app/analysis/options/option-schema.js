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
 *             `context.variableExists(type, key)`) | 'fields' (several
 *             numeric columns of the cells: a list of distinct `obs` keys,
 *             in the order they were chosen, none by default; each checked
 *             by `context.variableExists('continuous_obs', key)`) | 'cells' (the cells
 *             something is computed on: `"all"`, `"visible"`,
 *             `"page:<page name>"`, or `{field, categories}`, the cells of
 *             some categories of a categorical field, by name; of a page or
 *             of categories, which of their cells: `cellScopeParts`) | 'latent'
 *             (a latent space: an `obsm` key, or null for the one the data
 *             offers) | 'graph' (a neighbor graph: an `obsp` key, or null
 *             likewise) | 'expression' (an expression matrix as Data mapping
 *             names one: `"X"`, `"raw"`, `"layer:<name>"`, or null for
 *             the counts, else the mapped matrix) | 'labeling' (a
 *             categorical `obs` key as the page presents it, or null for
 *             what `automatic` says: `'none'`, no labeling, `'sample'`,
 *             the sample field by its name, `'cluster'`, a clustering by
 *             its name, or `'identity'`, the cell types by their name, each
 *             else the first categorical field, `'section'`, the section of
 *             a tissue each cell is of, and `{withinSectionsOf: '<key>'}`,
 *             the field those sections' names are counted within, or
 *             `'own'`, one the method
 *             has made for its own use; on a `required`
 *             labeling, which has no `automatic`, null is none chosen yet;
 *             and `false` where it declares `explicitNone`, no labeling
 *             chosen in so many words) | 'labelings' (several labelings
 *             at once: a list of distinct categorical `obs` keys, null
 *             for what its `automatic` reads, as a labeling's (none, or
 *             one labeling), or none chosen yet on `required` ones, and
 *             `false` where it declares `explicitNone`; with `numbers: true`
 *             numeric keys too)
 *             | 'genes' (a boolean column of
 *             the genes the method reads, or null for the newest gene
 *             selection) | 'result' (a computed result by an element it
 *             wrote, `slot/key`, or null for the newest one, or for none
 *             where `automatic` is `'none'`) | 'held-results' (results of other
 *             analyses the history in use holds, each by the step that made it: a
 *             list of distinct `{step, analysis}`, or null for the newest) |
 *             'held-comparison' (one comparison of those the option `of` names,
 *             `{step, analysis, group}`, `group` null where its result is one
 *             comparison, or null for what `defaultText` says) | 'cell' (one
 *             cell, a root: `{field, category, cell}`, a category of a
 *             categorical field as the legend shows it and the cell by its
 *             original position or by its obs name (the name a person sees
 *             on hover, the first open cell of that name), or `cell: null`
 *             for the cell of that category the method finds (its
 *             earliest); the category travels with the cell, so a replay on
 *             another dataset, where a position is another cell, still has
 *             what to start from; null while none is chosen) | 'dataset'
 *             (another dataset, by the name `dataset.open` takes: a
 *             sample's name, a dataset of My datasets, a link, or a path
 *             the page's host reads; null
 *             while none is chosen) | 'library' (a file of the library or
 *             a person's own, of the one kind it `accepts`, by its full
 *             name: `{entry, version, sha256}` or `{file, sha256}`,
 *             `data/library/library-value.js`; null while none is chosen,
 *             or for what its `automatic` names; and `false` where it
 *             declares `explicitNone`, no file) |
 *             'categories' (some categories of one
 *             categorical field, `{field, categories}`, or null for what the
 *             method finds by itself, or what the option's `defaultText`
 *             says null is: Leiden refines none, every cell; on a `required`
 *             one, none chosen yet) | 'comparison' (two categories of one
 *             categorical field, one over the other, each by what it is:
 *             `{field, reference, test}`, a number above 0 more of the
 *             test; or null, none chosen yet) | 'order' (the order the categories of
 *             the labeling another option names (`orderOf`) are taken in:
 *             `{field, categories}`, those first, in that order, then the
 *             others as the dataset stores them, or null for the order the
 *             field lists them in when it runs, which the run's step then
 *             records. The form has no control of it: a field's order is
 *             set in one place, its legend) | 'pseudotime' (a numeric `obs` key,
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
 *             `context.labelingRefusal(key, record)`, `context.genesRefusal(key)`,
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
 *             for "Min % expressing in any group"), sentence case: an
 *             options step says what it set on one line of the history's
 *             narrowest row ("Min %: 10"); left out where the label is
 *             short already. The label stays the step's sentence's word
 *   tip       the (i) tip registry key (`ui/components/info-tips.js`)
 *   group     'essentials' (always shown) or the id of a declared group
 *   default   the value, or `(context) => value` when it depends on the data
 *   choices   select / segmented / flags: `[{value, label, stepLabel?, unusable?}]`,
 *             or `(context, record) => [{value, label, unusable?}]`
 *             (`stepLabel`: as an option's, the shorter name a step's
 *             label gives the choice: "Normal, ties"). A
 *             choice the data rules out says why with `unusable(context,
 *             record) => string|null` (a clause: "needs counts"): it stays
 *             a choice, drawn disabled with its reason and refused with it.
 *             A boolean the data turns off says why with `off(context,
 *             record) => string|null` (a clause: "no sample field"): its
 *             switch is drawn off and disabled, the reason in place of its
 *             label and both in its name, and the
 *             record keeps its value, which a run then takes as off (the
 *             method's kernel records what it read), so no default depends
 *             on the data
 *   automatic labeling, labelings: what null means, `'none'`, `'sample'`,
 *             `'cluster'` or `'identity'` (of several, one labeling found as
 *             a labeling's is), of several alone `'every'` (every field that
 *             the reader finds fit), or of a labeling alone `'own'`,
 *             `'section'` (the sections a result here was made in, else the
 *             field named like one, else none: one section) or
 *             `{withinSectionsOf: '<key>'}` (of the sections the option
 *             `<key>` reads: slice 1 of every donor); left out of
 *             `required` ones, whose fields a person names
 *             embedding: left out, the one the view in focus shows;
 *             `{beforeSections: true}`, that one too, but where it holds
 *             sections laid side by side, the embedding they are of, so
 *             laying them out again starts from the same places;
 *             `{tissue: true}`, a tissue's coordinates
 *             (`data/tissue.js`), never another embedding's: the tissue the
 *             view in focus shows, else the first there is, before its
 *             sections were laid side by side;
 *             `{otherDimensionOf: '<key>'}`, the layout of the same basis
 *             in the other of 2 and 3 dimensions of the embedding the
 *             option `<key>` reads (`X_umap_3d` of `X_umap`), so a second
 *             layout compared with a first starts at its other dimension
 *             expression: `'counts'` (the default) or `'mapped'`;
 *             result: left out, the newest; `'none'`, no result;
 *             categories: `'control'`, the categories named like a
 *             control of the best field named like a perturbation
 *             (`app/utils/field-roles.js`); left out where the method
 *             finds them or reads none;
 *             gene-sets of one set: the set null reads (`{name, genes}`,
 *             one Cellucid ships: the cell cycle's lists);
 *             library: the entry null reads, by the organism of the data
 *             (`{human: '<entry id>', mouse: '<entry id>'}`), in its newest
 *             version, which a run records (`shared/library-options.js`);
 *             or `'beside'`, the file of its kind beside the dataset in
 *             the folder opened, none where there is none
 *   single    gene-sets: `true` for one set rather than a list
 *   genes     text: `true` when its value is a list of gene names
 *             (`data/gene-sets/gene-set-files.js` `parseGeneText`): a name of a gene the
 *             person deleted is refused on the Run row, as a gene set's is
 *             (`FormBasedAnalysisUI._goneOption`)
 *   scope     select: `true` on the option that says which cells an analysis
 *             is of (Cells, Within): it takes the cell scopes of
 *             `CELL_SCOPE_MEANS` it offers; Automatic a run
 *             resolves as it starts (`shared/cells-taken.js`), and the
 *             form says their number above Run. A page it names stays
 *             named when it is deleted (`options/named-groups.js`)
 *   source    'reference' on an option whose choices and refusals are of
 *             the dataset the method's `dataset` option names, not the open
 *             one (`OPTION_SOURCES`; the kinds of `SOURCED_KINDS`, and a
 *             select or flags that `names` an array): they read
 *             `context.reference`, that dataset's own context, which is null
 *             while it is not open (its choices are then not known, and its
 *             values are held to their kind alone). Left out: the open
 *             dataset's
 *   numbers   labelings: `true` where numeric columns are taken beside
 *             categorical ones (the fields a model adjusts for)
 *   explicitNone  labeling, labelings, embedding, latent, library (`EXPLICIT_NONE_KINDS`): `{label,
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
 *   accepts   library: the kind of library file it takes
 *             (`data/library/kinds.js` `LIBRARY_KINDS`: 'gene-sets',
 *             'network'), one a person chooses from a list
 *   tells     library: what of the file the form's line says, where the
 *             method reads a part of it alone (`'proteins'` of raw droplets)
 *   nullable  number, numbers, text: `true` when the value may be null (a
 *             blank field: "every column", "the usual name", "one
 *             resolution")
 *   required  `true` on an option whose null means nothing is chosen yet
 *             (`REQUIRABLE_KINDS`; its default is null; a labeling or
 *             labelings that are required have no `automatic`): a draft may
 *             hold null (a form being filled, a session saving it), a record
 *             that runs may not, and is refused with "<label> is needed" (of
 *             labelings, "are needed") (`validate`'s `draft`)
 *   allLabel  groups: what every group means where it is more than they,
 *             sentence case ("The rest": Group B beside Group A's
 *             categories, which its list leaves out); said by the picker,
 *             the docs and a step in place of "All"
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
 *   orderOf   order: the key of the labeling option whose field's categories
 *             it orders
 *   categoryOf  select, groups: the key of the option that names the field
 *             this option's choices are the categories of (the reference
 *             group and the groups to test of "Group by"). Set back to its
 *             default when a person or an action changes that field; kept
 *             when the data changes under it (`reconcileChoices`), and said
 *             where it names what the field does not have
 *             (`named-groups.js`)
 *   namedAfter  gene-sets: the key of the option that names the field whose
 *             groups the sets are drawn beside: a set that has a group's name
 *             is that group's, and is called as it is after a rename
 *             (`followed-names.js`)
 *   without   groups: the key of the groups option whose groups this one
 *             lists the rest of (Group B, of Group A's): what a person or an
 *             action gives that one leaves this one
 *   alone     groups: `true` when the analysis reads of the field these
 *             groups alone, each cell of another being one of the rest: a
 *             change among the others changes nothing it read, so its
 *             result says of the field what it read of these
 *             (`shared/result-provenance.js` `arrays`)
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
import { listNames, plainSentence, quoteName } from '../../actions/targets/names.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { LIBRARY_KINDS, isLibraryKind } from '../../../data/library/kinds.js';
import { isLibraryId, isLibraryValue, libraryValueName } from '../../../data/library/library-value.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { againstReference } from '../../../words/over-reference.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { ContractError } from '../../../utils/errors.js';
import { AUTOMATIC_CELLS, CELLS_AMONG, CELL_SCOPE_PATTERN, cellScopeParts, pageNamedBy, withPageNamed } from '../shared/cell-scope.js';
import { ALL_OPEN_CELLS, VARIABLE_TYPE_WORDS, VISIBLE_CELLS } from '../../../words/data-names.js';


/** What Automatic cells are, as a default is stated. */
export const AUTOMATIC_CELLS_TEXT = 'Automatic: the visible cells while the view hides any, else every open cell';

/** A cell scope's values (Cells, Within) as an agent's action names them (`means`). */
export const CELL_SCOPE_MEANS = 'auto (visible while the view hides cells, else all), all, visible (the cells the view shows) or page:<name> (a highlight page\'s cells, only the visible ones while the view hides cells; a step says which: visible:page:<name> or all:page:<name>)';

/** What `CELL_SCOPE_PATTERN` says, of one value. */
const CELL_SCOPE = new RegExp(CELL_SCOPE_PATTERN, 'u');

/** What a page or categories are followed by where a choice takes only the ones the view shows of them. */
export const VISIBLE_OF_NAMED = ', the visible cells';
/** And where a form shows which of them the choice it holds takes, by `among` (`cellScopeParts`). */
export const AMONG_OF_NAMED = Object.freeze({ all: ', every cell', visible: VISIBLE_OF_NAMED });

export const OPTION_KINDS = Object.freeze([
  'select', 'segmented', 'number', 'boolean', 'text', 'flags', 'groups', 'gene-sets', 'variable', 'fields',
  'cells', 'latent', 'embedding', 'graph', 'expression', 'labeling', 'labelings', 'genes', 'result', 'cell', 'categories', 'comparison', 'order', 'pseudotime', 'numbers',
  'dataset', 'library', 'held-results', 'held-comparison',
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
  comparison: () => 'a categorical field and two of its categories, the reference and the test',
  'gene-sets': () => 'a gene set with a gene',
  variable: entry => `a variable of ${(entry.types ?? []).join(' or ')}`,
  labeling: entry => (entry.explicitNone === undefined ? 'a categorical field' : `a categorical field, or ${explicitNoneWords(entry.explicitNone)}`),
  labelings: entry => (entry.explicitNone === undefined ? 'one categorical field or more' : `one categorical field or more, or ${explicitNoneWords(entry.explicitNone)}`),
  dataset: () => 'a dataset by its name: a sample, a dataset of My datasets, or a link',
  library: entry => libraryChoiceWords(entry.accepts),
});

/** What names a variable of each type, as the methods' reference says it. */
const VARIABLE_WORDS = Object.freeze({
  gene_expression: code => `a gene or protein (type ${code('gene_expression')}, by its name)`,
  continuous_obs: code => `a numeric field (type ${code('continuous_obs')}, by its ${code('obs')} key)`,
  categorical_obs: code => `a categorical field (type ${code('categorical_obs')}, by its ${code('obs')} key)`,
});

/** Whether an option names several things by its label: labelings, or categories labelled so ("Terminal states"). */
export const namesSeveral = ({ kind, label }) => kind === 'labelings' || (kind === 'categories' && label.endsWith('s'));

/** What a person chooses from for an option of a kind of library file: "gene sets of the library, or a GMT file". */
function libraryChoiceWords(accepts) {
  const { noun, own, ownOnly } = LIBRARY_KINDS[accepts];
  if (ownOnly === true) return own.noun;
  return `${noun} of the library${own === null ? '' : `, or ${own.noun}`}`;
}

/** What names a result the history holds, and one comparison of it. */
const HELD_RESULT_KEYS = Object.freeze(['step', 'analysis']);
const COMPARISON_KEYS = Object.freeze([...HELD_RESULT_KEYS, 'group']);

/** Whether a value names a result, or a comparison, by exactly these keys: each a name, a `group` null too. */
const isHeldName = (value, keys) => isObjectRecord(value) && Object.keys(value).length === keys.length
  && keys.every(key => (typeof value[key] === 'string' && value[key] !== '') || (key === 'group' && value[key] === null));

/** A name of a result, or of a comparison, as one text: two are the same when it is. */
export const heldNameKey = ({ step, analysis, group }) => JSON.stringify(group === undefined ? [step, analysis] : [step, analysis, group]);

/** The name `heldNameKey` wrote as one text. */
export function heldNameOf(key) {
  const [step, analysis, group] = JSON.parse(key);
  return group === undefined ? { step, analysis } : { step, analysis, group };
}

/** The parts of an `explicitNone`: the words of its choice, and what it means. */
const EXPLICIT_NONE_PARTS = Object.freeze(['label', 'means']);

/**
 * The kinds an option may declare an explicit none of (`explicitNone`,
 * `false`): those whose input a plan can read nothing of
 * (`app/compute/resolve.js`): a labeling (every cell together), several
 * labelings (none read), an embedding (no layout), a latent space to
 * compare with (no comparison) and a library file (none read).
 */
const EXPLICIT_NONE_KINDS = Object.freeze(['labeling', 'labelings', 'embedding', 'latent', 'library']);

/** What a library option's null may read beside an entry of either organism: the file of its kind beside the dataset. */
const LIBRARY_BESIDE = 'beside';

/** What an embedding's `automatic` may say, one of them: the option whose embedding's other dimension its null reads, or that its null is of no sections laid. */
const EMBEDDING_AUTOMATIC = Object.freeze({
  otherDimensionOf: (value, key) => typeof value === 'string' && value !== key,
  beforeSections: value => value === true,
  tissue: value => value === true,
});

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
 * The kinds whose value is one element's key, or null for Automatic: what
 * the key names, and the context's refusal of a key the open dataset lacks.
 */
const KEYED_KINDS = Object.freeze({
  latent: Object.freeze({ what: 'a latent space (an obsm key)', refusal: 'latentRefusal' }),
  graph: Object.freeze({ what: 'a neighbor graph (an obsp key)', refusal: 'graphRefusal' }),
  labeling: Object.freeze({ what: 'a categorical field (an obs key)', refusal: 'labelingRefusal' }),
  pseudotime: Object.freeze({ what: 'a numeric field (an obs key)', refusal: 'pseudotimeRefusal' }),
  embedding: Object.freeze({ what: 'an embedding of 2 or 3 columns (an obsm key)', refusal: 'embeddingRefusal' }),
  genes: Object.freeze({ what: 'a boolean column of the genes (a var key)', refusal: 'genesRefusal' }),
});

/** The keys of a value of kind `cell`, in its canonical order (`normalize`). */
const CELL_VALUE_KEYS = Object.freeze(['field', 'category', 'cell']);

/** The keys of a value of kind `comparison`, in its canonical order. */
const COMPARISON_VALUE_KEYS = Object.freeze(['field', 'reference', 'test']);

/** The slots an option's value may be the key of a stored array of (an entry's `names`). */
const OPTION_ARRAY_SLOTS = Object.freeze(['obs', 'var', 'obsm', 'obsp']);

/**
 * An expression matrix as an option names it (`X`, `raw`, `layer:<name>`),
 * as the pattern of its action parameter.
 */
export const MATRIX_PATTERN = '^(?:[^:]+:)?(X|raw|layer:.+)$';
const MATRIX = new RegExp(MATRIX_PATTERN, 'u');
const RESULT_NAME = new RegExp(RESULT_NAME_PATTERN, 'u');

/**
 * What null means for an option of kind `labeling` or `labelings` (its
 * `automatic`): no labeling, the sample field by its name, a clustering or the cell types by their name, each else
 * the first categorical field (`app/compute/candidates.js`
 * `automaticLabelingKey`).
 */
const NAMED_AUTOMATIC = Object.freeze(['none', 'sample', 'cluster', 'identity']);

/** The same of several labelings, which may also be every field that is fit for what reads them. */
const LABELINGS_AUTOMATIC = Object.freeze([...NAMED_AUTOMATIC, 'every']);

/**
 * The same of one labeling, which may also be the section of a tissue each
 * cell is of, or one a method has made for its own use, with options it sets
 * (`app/compute/methods/define-method.js` `makes.sets`).
 */
const LABELING_AUTOMATIC = Object.freeze([...NAMED_AUTOMATIC, 'section', 'own']);

/** Whether a labeling's `automatic` is what the names of the sections of another option (not `key` itself) are counted within. */
const isWithinSections = (automatic, key) => isObjectRecord(automatic) && Object.keys(automatic).join() === 'withinSectionsOf'
  && typeof automatic.withinSectionsOf === 'string' && automatic.withinSectionsOf !== key;

/**
 * What null means for an option of kind `expression` (its `automatic`):
 * the counts, else the mapped matrix (`counts`, the default); the mapped
 * matrix (`mapped`); one of the pair of layers that count spliced and
 * unspliced molecules (`spliced`, `unspliced`), found by their names or not
 * at all. `app/compute/candidates.js` `matrixRead` answers it.
 */
const MATRIX_AUTOMATIC = Object.freeze(['counts', 'mapped', 'spliced', 'unspliced']);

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
        if (choice.unusable !== undefined && typeof choice.unusable !== 'function') {
          throw new ContractError('option-choice-unusable', `Option "${key}" choice "${choice.value}" unusable is a function of the context, saying why the data rules it out`);
        }
      }
    }
  }
  if (entry.allLabel !== undefined && (entry.kind !== 'groups' || typeof entry.allLabel !== 'string' || !isSentenceCase(entry.allLabel))) {
    throw new ContractError('option-all-label', `Option "${key}" allLabel is a sentence-case name of every group on a groups option, or is left out`);
  }
  if (entry.off !== undefined && (typeof entry.off !== 'function' || entry.kind !== 'boolean')) {
    throw new ContractError('option-off', `Option "${key}" off is a function of the context on a boolean, saying why the data turns it off, or is left out`);
  }
  if (entry.genes !== undefined && (entry.genes !== true || entry.kind !== 'text')) {
    throw new ContractError('option-genes', `Option "${key}" genes is true on a text option of gene names, or left out`);
  }
  if (entry.pages !== undefined && (entry.pages !== true || entry.kind !== 'select')) {
    throw new ContractError('option-pages', `Option "${key}" pages is true on a select, or left out`);
  }
  if (entry.scope !== undefined && (entry.scope !== true || entry.kind !== 'select')) {
    throw new ContractError('option-scope', `Option "${key}" scope is true on a select of cells, or left out`);
  }
  if (entry.names !== undefined && (!OPTION_ARRAY_SLOTS.includes(entry.names) || entry.kind !== 'select')) {
    throw new ContractError('option-array-slot', `Option "${key}" names the slot of the array its value is the key of (${OPTION_ARRAY_SLOTS.join(', ')}) on a select, or is left out`);
  }
  if (entry.source !== undefined && (!OPTION_SOURCES.includes(entry.source) || entry.source === 'open'
    || !(SOURCED_KINDS.includes(entry.kind) || (['select', 'flags'].includes(entry.kind) && (entry.kind === 'flags' || entry.names !== undefined))))) {
    throw new ContractError('option-source', `Option "${key}" source is 'reference' on an option of another dataset (a ${SOURCED_KINDS.join(', ')}, a select that names an array, or flags), or is left out for the open dataset's`);
  }
  if (entry.categoryOf !== undefined && (typeof entry.categoryOf !== 'string' || !['select', 'groups'].includes(entry.kind))) {
    throw new ContractError('option-category-of', `Option "${key}" categoryOf is the key of the option that names its field, on a select or groups, or is left out`);
  }
  if (entry.namedAfter !== undefined && (typeof entry.namedAfter !== 'string' || entry.kind !== 'gene-sets' || entry.single === true)) {
    throw new ContractError('option-named-after', `Option "${key}" namedAfter is the key of the option that names the field its sets are named after, on a list of gene sets, or is left out`);
  }
  if (entry.without !== undefined && (typeof entry.without !== 'string' || entry.kind !== 'groups')) {
    throw new ContractError('option-without', `Option "${key}" without is the key of the groups option it lists the rest of, on groups, or is left out`);
  }
  if (entry.kind === 'order' ? typeof entry.orderOf !== 'string' || entry.default !== null || typeof entry.defaultText !== 'string' : entry.orderOf !== undefined) {
    throw new ContractError('option-order-of', `Option "${key}" orderOf is the key of the labeling option whose categories it orders, on an order whose default is null and says what that is (defaultText), or is left out`);
  }
  if (entry.alone !== undefined && (entry.alone !== true || entry.kind !== 'groups' || entry.categoryOf === undefined)) {
    throw new ContractError('option-alone', `Option "${key}" alone is true on groups that are the categories of a field, or is left out`);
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
  if (entry.kind === 'library' ? !isLibraryKind(entry.accepts) : entry.accepts !== undefined) {
    throw new ContractError('option-accepts', `Option "${key}" accepts is the kind of library file it takes (${Object.keys(LIBRARY_KINDS).join(', ')}), on a library option only`);
  }
  if (entry.tells !== undefined && (entry.kind !== 'library' || !LIBRARY_KINDS[entry.accepts].tells?.includes(entry.tells))) {
    throw new ContractError('option-tells', `Option "${key}" tells is a part its kind of library file says of itself (data/library/kinds.js tells), or left out`);
  }
  if (entry.kind === 'library' && entry.default !== null) {
    throw new ContractError('option-library-default', `Option "${key}" has the default null: a version of a library file is chosen, never assumed`);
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
  if (entry.kind === 'labeling' || entry.kind === 'labelings') {
    // A labeling, or several, a person must name has no Automatic; every other says what its null reads.
    const means = entry.kind === 'labeling' ? LABELING_AUTOMATIC : LABELINGS_AUTOMATIC;
    const within = entry.kind === 'labeling' && isWithinSections(entry.automatic, key);
    if (entry.required === true ? entry.automatic !== undefined : !within && !means.includes(entry.automatic)) {
      throw new ContractError('option-automatic-labeling', `Option "${key}" automatic says what a labeling left to Automatic is (${means.join(' or ')}, or of one labeling { withinSectionsOf: '<the option of the sections>' }), on a labeling a person need not name: a required one has none`);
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
    const parts = isObjectRecord(automatic) ? Object.entries(automatic) : [];
    if (automatic !== undefined && (parts.length !== 1 || !parts.every(([part, value]) => Object.hasOwn(EMBEDDING_AUTOMATIC, part) && EMBEDDING_AUTOMATIC[part](value, key)))) {
      throw new ContractError('option-automatic-embedding', `Option "${key}" automatic is { otherDimensionOf: '<another embedding option>' }, the layout of the other dimension of the embedding that option reads, or { beforeSections: true }, the one the view in focus shows before its sections were laid side by side, or { tissue: true }, a tissue's coordinates, or is left out for the one the view shows`);
    }
  } else if (entry.kind === 'library') {
    // The entry of either organism, or the file beside the dataset, on an option a person need not choose.
    const automatic = entry.automatic;
    if (automatic !== undefined && (entry.required === true || (automatic !== LIBRARY_BESIDE && (!isObjectRecord(automatic) || Object.keys(automatic).join() !== 'human,mouse' || !Object.values(automatic).every(isLibraryId))))) {
      throw new ContractError('option-automatic-library', `Option "${key}" automatic is { human, mouse }, the library's entry its null reads for data of each organism, or '${LIBRARY_BESIDE}', the file beside the dataset; a required option has none`);
    }
  } else if (entry.kind === 'categories') {
    if (entry.automatic !== undefined && (entry.automatic !== 'control' || entry.required === true)) {
      throw new ContractError('option-automatic-categories', `Option "${key}" automatic is 'control', the categories named like a control, on an option a person need not choose, or is left out`);
    }
  } else if (entry.kind === 'result') {
    if (entry.automatic !== undefined && entry.automatic !== 'none') {
      throw new ContractError('option-automatic-result', `Option "${key}" automatic is 'none' on a result a person need not choose, or is left out for the newest`);
    }
  } else if (entry.automatic !== undefined) {
    throw new ContractError('option-automatic-kind', `Option "${key}" automatic says what a labeling, an embedding, a matrix, a result or a library file left to Automatic is, on those only (several labelings as a labeling)`);
  }
  if (entry.numbers !== undefined && (entry.numbers !== true || entry.kind !== 'labelings')) {
    throw new ContractError('option-numbers', `Option "${key}" numbers is true on labelings that take numeric columns too, or left out`);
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
 * set of groups has one form, whoever names it.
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

const GENE_SET_KEYS = Object.freeze(['name', 'genes', 'library']);

/**
 * Whether `value` is one gene set: `{name, genes}`, a name of some text and
 * genes each named, and `library`, the library file it was taken from, on one
 * that was and whose genes are still those.
 */
function isGeneSet(value) {
  return isObjectRecord(value) && Object.keys(value).every(key => GENE_SET_KEYS.includes(key)) &&
    (value.library === undefined || isLibraryValue(value.library)) && typeof value.name === 'string' && value.name.trim().length > 0 &&
    Array.isArray(value.genes) && value.genes.every(gene => typeof gene === 'string' && gene.length > 0);
}

/** Whether `value` is some categories of one field by name, `{field, categories}`: each category once, at least one unless there may be none (`none`). */
function isCategoriesOfField(value, { none = false } = {}) {
  return isObjectRecord(value) && Object.keys(value).length === 2 && isName(value.field) &&
    Array.isArray(value.categories) && (none || value.categories.length > 0) && value.categories.every(isName) &&
    new Set(value.categories).size === value.categories.length;
}

/** Whether `value` is the cells of some categories of one field, with which of them a run took where it says so (`cellScopeParts`). */
function isCellsOfField(value) {
  if (!isObjectRecord(value)) return false;
  const { named, among } = cellScopeParts(value);
  return isCategoriesOfField(named) && (among === null ? !Object.hasOwn(value, 'among') : CELLS_AMONG.includes(among));
}

/** Whether `value` is two categories of one field compared, `{field, reference, test}`: two of them, each by name. */
function isComparisonOfField(value) {
  return isObjectRecord(value) && Object.keys(value).length === COMPARISON_VALUE_KEYS.length && COMPARISON_VALUE_KEYS.every(key => isName(value[key])) && value.reference !== value.test;
}

/** Whether an option's value names categories of a field (kinds `cells`, `categories`, `comparison`, `cell` and `order`). */
export const choosesCategories = value => isObjectRecord(value) && typeof value.field === 'string' && ['categories', 'category', 'reference'].some(key => value[key] !== undefined);

/**
 * The categories a value that names a field and categories of it names
 * (kinds `cells`, `categories`, `comparison`: its reference, then its test,
 * and `cell`), in the order it says them.
 *
 * @param {{categories?: string[], reference?: string, test?: string, category?: string}} value
 * @returns {string[]}
 */
export function categoriesOfValue(value) {
  if (value.categories !== undefined) return [...value.categories];
  return value.reference === undefined ? [/** @type {string} */ (value.category)] : [value.reference, /** @type {string} */ (value.test)];
}

/**
 * Such a value with its field and its categories named otherwise.
 *
 * @template {{field: string}} V
 * @param {V} value
 * @param {string} field
 * @param {(category: any) => string|number|boolean} category
 * @param {string} [by] - The key of the value that names the field
 * @returns {V}
 */
export function renamedValue(value, field, category, by = 'field') {
  const parts = Object.fromEntries(['category', 'reference', 'test'].filter(key => value[key] !== undefined).map(key => [key, category(value[key])]));
  return { ...value, [by]: field, ...parts, ...(value.categories === undefined ? {} : { categories: value.categories.map(category) }) };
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

/** A `comparison` value with its keys in their order, as a cell's. */
function canonicalComparison({ field, reference, test }) {
  return { field, reference, test };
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
 * A value that names no choice, with the ones there are: who gave it (an
 * agent, a notebook) sees no list. '' (None) is a choice no one misspells. A
 * page is said by its name, as it is given: its id is the record's alone.
 */
function noChoice(entry, value, choices, context) {
  const nameOf = page => context?.pageName?.(page) ?? page;
  const said = id => {
    if (entry.pages === true) return nameOf(id);
    const page = pageNamedBy(id);
    return page === null ? id : withPageNamed(id, nameOf(page));
  };
  const named = choices.map(choice => choice.value).filter(each => each !== '');
  return `${entry.label} has no choice ${quoteName(said(value))}; its choices are ${listNames(named.map(said))}`;
}

/**
 * What `value` names of the cells' fields or the genes that the dataset does
 * not have, as a refusal's `missing` (`dispatcher.js` `ActionRefused`), or
 * null.
 */
function nameGone(entry, value, outer) {
  const field = name => ({ kind: 'field', name, field: null });
  if (entry.names === 'obs') return namesArrayGone(entry, value, outer) ? field(value) : null;
  const context = contextOf(entry, outer);
  if (typeof context?.variableExists !== 'function') return null;
  if (entry.kind === 'variable' && value !== null && !context.variableExists(value.type, value.key)) {
    return value.type === 'gene_expression' ? { kind: 'gene', name: value.key, field: null } : field(value.key);
  }
  const gone = entry.kind === 'fields' ? value.find(key => !context.variableExists('continuous_obs', key)) : undefined;
  return gone === undefined ? null : field(gone);
}

/**
 * The reason `value` is not a valid value of `entry`, or null; the names of
 * the data in it are marked (`quoteName`). A null of a `required` option is
 * refused unless the record is a draft.
 */
function refuseValue(entry, value, record, outer, draft = false) {
  const label = entry.label;
  // An option of another dataset is held to that dataset's context, or to its kind alone while it is not open.
  const context = contextOf(entry, outer);
  if (value === null && entry.required === true) {
    return draft ? null : `${label} ${namesSeveral(entry) ? 'are' : 'is'} needed: ${REQUIRABLE_KINDS[entry.kind](entry)}`;
  }
  switch (entry.kind) {
    case 'select':
    case 'segmented': {
      if (typeof value !== 'string') return `${label} must be one of its choices`;
      const choices = choicesOf(entry, context, record);
      if (choices === null) break;
      const choice = choiceNamed(choices, value);
      if (choice === undefined) return noChoice(entry, value, choices, context);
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
        if (unknown !== undefined) return noChoice(entry, unknown, choices, context);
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
      if (!named && !isCellsOfField(value)) return `${label} must be ${CELL_SCOPE_MEANS}, or the categories of a field as { field, categories }, with among: "visible" or "all" where a step says which of their cells it took`;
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
    case 'comparison': {
      if (value === null) break;
      if (!isComparisonOfField(value)) return `${label} must be { field, reference, test }, two categories of a categorical field, or null (${lowerFirst(describeValue(entry, null))})`;
      const reason = context?.categoriesRefusal?.(value, record) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'order': {
      if (value === null) break;
      if (!isCategoriesOfField(value, { none: true })) return `${label} must be { field, categories }, the categories that come first, or null (${lowerFirst(describeValue(entry, null))})`;
      if (value.field !== record?.[entry.orderOf]) return `${label} orders the categories of "${value.field}", which is not the field it is of`;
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
    case 'genes':
    case 'latent':
    case 'graph': {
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
        const reason = context?.labelingRefusal?.(item, record) ?? null;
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
    case 'library':
      if (value === null || (value === false && entry.explicitNone !== undefined)) break;
      if (!isLibraryValue(value)) return `${label} must be ${libraryChoiceWords(entry.accepts)}, by its full name: ${LIBRARY_KINDS[entry.accepts].ownOnly === true ? '' : '{ entry, version, sha256 } or '}{ file, sha256 }`;
      break;
    case 'result': {
      if (value === null) break;
      if (typeof value !== 'string' || !RESULT_NAME.test(value)) return `${label} must be a computed result as slot/key, or left to ${entry.automatic === 'none' ? 'none' : 'the newest one'}`;
      const reason = context?.resultRefusal?.(value) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'held-results': {
      if (value === null) break;
      if (!Array.isArray(value) || value.length === 0 || !value.every(item => isHeldName(item, HELD_RESULT_KEYS)) || new Set(value.map(heldNameKey)).size !== value.length) {
        return `${label} must be ${optionValuesWords(entry, { none: 'null' })}`;
      }
      for (const item of value) {
        const reason = context?.heldResultRefusal?.(item, record) ?? null;
        if (reason !== null) return `${label}: ${reason}`;
      }
      break;
    }
    case 'held-comparison': {
      if (value === null) break;
      if (!isHeldName(value, COMPARISON_KEYS)) return `${label} must be ${optionValuesWords(entry, { none: 'null' })}`;
      const reason = context?.comparisonRefusal?.(value, record) ?? null;
      if (reason !== null) return `${label}: ${reason}`;
      break;
    }
    case 'groups':
      if (!isObjectRecord(value)) return `${label} must be all groups or a list of groups`;
      if (value.mode === 'all') {
        if (Object.keys(value).length !== 1) return `${label} "all" holds no other keys`;
      } else if (value.mode === 'subset') {
        if (Object.keys(value).length !== 2 || !Array.isArray(value.ids) ||
          value.ids.some(id => typeof id !== 'string') ||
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
        return `${label}: this dataset has no ${VARIABLE_TYPE_WORDS[value.type]} "${value.key}"`;
      }
      break;
    case 'fields': {
      if (!Array.isArray(value) || value.some(key => typeof key !== 'string' || key.length === 0) || new Set(value).size !== value.length) {
        return `${label} must be a list of distinct numeric fields`;
      }
      const missing = typeof context?.variableExists === 'function' ? value.find(key => !context.variableExists('continuous_obs', key)) : undefined;
      if (missing !== undefined) return `${label}: this dataset has no numeric field "${missing}"`;
      break;
    }
    case 'gene-sets':
      if (entry.single === true) {
        // One set, or nothing for the set it reads then (`automatic`); a set that runs names a gene (a draft may name none yet).
        if (value === null && entry.automatic !== undefined) break;
        if (!isGeneSet(value)) return `${label} must be one gene set { name, genes }, or { name, library } for one of the library`;
        if (value.genes.length === 0 && !draft) return `${label} is needed: ${REQUIRABLE_KINDS['gene-sets']()}`;
        break;
      }
      if (!Array.isArray(value)) return `${label} must be a list of gene sets`;
      for (const set of value) {
        if (!isGeneSet(set)) return `${label} must be gene sets of { name, genes }, or { name, library } for one of the library`;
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
    for (const field of [entry.categoryOf, entry.namedAfter]) {
      if (field !== undefined && !keys.has(field)) {
        throw new ContractError('option-category-of-missing', `Option "${entry.key}" names categories of "${field}", which options "${id}" do not have`);
      }
    }
    if (entry.kind === 'order' && spec.options.find(other => other.key === entry.orderOf)?.kind !== 'labeling') {
      throw new ContractError('option-order-of-missing', `Option "${entry.key}" orders the categories of "${entry.orderOf}", which is no labeling option of "${id}"`);
    }
    if (entry.without !== undefined && spec.options.find(other => other.key === entry.without)?.kind !== 'groups') {
      throw new ContractError('option-without-missing', `Option "${entry.key}" lists the rest of the groups of "${entry.without}", which is no groups option of "${id}"`);
    }
    const of = entry.kind === 'embedding' ? entry.automatic?.otherDimensionOf : undefined;
    if (of !== undefined && spec.options.find(other => other.key === of)?.kind !== 'embedding') {
      throw new ContractError('option-other-dimension-missing', `Option "${entry.key}" reads the other dimension of the embedding "${of}" reads, which is no embedding option of "${id}"`);
    }
    const sections = entry.kind === 'labeling' ? entry.automatic?.withinSectionsOf : undefined;
    if (sections !== undefined && spec.options.find(other => other.key === sections)?.automatic !== 'section') {
      throw new ContractError('option-within-sections-missing', `Option "${entry.key}" is what the names of the sections "${sections}" reads are counted within, which is no option of "${id}" whose Automatic is a section`);
    }
  }
  const entries = spec.options.map(entry => Object.freeze({ ...entry }));
  const byKey = new Map(entries.map(entry => [entry.key, entry]));

  const defaultOf = (entry, context) => cloneValue(
    typeof entry.default === 'function' ? entry.default(context) : entry.default
  );

  /**
   * Every reason `record` is refused (`validate`), the names of the data in them marked; `missing`: the first name in
   * it the dataset does not have (`nameGone`), null where that is not why.
   */
  function refusalsOf(record, context, keys, { draft = false } = {}) {
    if (!isObjectRecord(record)) return { errors: [`${id} options must be an object`], missing: null };
    const errors = [];
    let missing = null;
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
      if (reason === null) continue;
      errors.push(reason);
      // A value that is none of the option's kind names nothing.
      if (applies && refuseValue(entry, record[entry.key], record, undefined, draft) === null) missing ??= nameGone(entry, record[entry.key], context);
    }
    return { errors, missing };
  }

  const schema = {
    id,
    groups: Object.freeze(groups),
    entries: Object.freeze(entries),
    keys: Object.freeze([...keys]),

    entry(key) {
      const entry = byKey.get(key);
      if (entry === undefined) throw Object.assign(new RangeError(`Options "${id}" have no option "${key}"`), { code: 'option-unknown' });
      return entry;
    },

    /** The entries of one group ('essentials' or a declared group id). */
    group(groupId) {
      if (groupId !== ESSENTIALS && !groupIds.has(groupId)) {
        throw Object.assign(new RangeError(`Options "${id}" have no group "${groupId}"`), { code: 'option-group-unknown' });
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
    validate(record, context, keys = null, how = {}) {
      const errors = refusalsOf(record, context, keys, how).errors.map(plainSentence);
      return { valid: errors.length === 0, errors };
    },

    /** The reason one value is refused, or null (`how` as `validate`'s). */
    refuse(key, value, record, context, { draft = false } = {}) {
      const reason = refuseValue(schema.entry(key), value, record, context, draft);
      return reason === null ? null : plainSentence(reason);
    },

    /**
     * A validated copy (`validate`, with its `keys` and `how`); throws a
     * TypeError naming every refusal (its `marked`: the names of the data
     * in it marked, for an agent; its `missing`: the first name the dataset
     * does not have, for a replay's report). A value has one form in it: a choice
     * given by another name is its own value, a list of groups is in the
     * picker's order, a cell and a comparison have their keys in one order.
     */
    normalize(record, context, keys = null, how = {}) {
      const { errors, missing } = refusalsOf(record, context, keys, how);
      const reasons = errors.join('; ');
      if (reasons !== '') throw Object.assign(new ContractError('options-refused', plainSentence(reasons)), { marked: reasons, missing });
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
        if (entry.kind === 'comparison' && value !== null) value = canonicalComparison(value);
        copy[entry.key] = cloneValue(value);
      }
      return copy;
    },

    /**
     * A record from some keys: the defaults with `partial` over them, as a
     * preset sends ("Score as signature"). Unknown keys are refused.
     */
    withDefaults(partial, context) {
      if (!isObjectRecord(partial)) throw new ContractError('option-preset-object', `${id} preset options must be an object`);
      for (const key of Object.keys(partial)) {
        if (!byKey.has(key)) throw Object.assign(new RangeError(`${id} options have no option "${key}"`), { code: 'option-unknown' });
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
 * `record` after the options `changed` were changed, by a person or an
 * action: a category of a field (`categoryOf`) returns to its default where
 * that field was, and groups that are the rest of another option's
 * (`without`) let go of those it took. The options `given` with them are the
 * choices made, and stay as they are.
 *
 * @param {ReturnType<typeof defineOptions>} schema
 * @param {Record<string, any>} record
 * @param {ReadonlyArray<string>} changed
 * @param {ReadonlyArray<string>} given
 * @param {object} context
 * @returns {Record<string, any>} `record` itself when nothing followed
 */
export function withFollowers(schema, record, changed, given, context) {
  let next = record;
  for (const { key, categoryOf, without } of schema.entries) {
    if (given.includes(key)) continue;
    if (categoryOf !== undefined && changed.includes(categoryOf)) {
      next = { ...next, [key]: schema.defaultOf(key, context) };
    } else if (without !== undefined && changed.includes(without) && next[key].mode === 'subset' && next[without].mode === 'subset') {
      const taken = new Set(next[without].ids);
      if (next[key].ids.some(id => taken.has(id))) next = { ...next, [key]: { mode: 'subset', ids: next[key].ids.filter(id => !taken.has(id)) } };
    }
  }
  return next;
}

/**
 * `record` with its dependent choices reconciled: what follows the option
 * changed follows it (`withFollowers`), and a choice made from the data or
 * from another option that no longer offers the value held returns to its
 * default, else to the first choice offered (a list of flags keeps those
 * still offered). Choices not known yet (null: the data is still being read)
 * keep the value.
 *
 * What a person chose of the data is never rewritten because the data
 * changed under it: the key of a stored array (`names`) stays when the data
 * changes, and whenever the dataset no longer holds it (`namesArrayGone`);
 * the categories of a field (`categoryOf`) stay whatever the field holds;
 * a highlight page whose cells an analysis is of (`scope`) stays once it is
 * deleted.
 * Whoever shows or runs the options says what such a value names no more.
 *
 * @param {ReturnType<typeof defineOptions>} schema
 * @param {object} record
 * @param {object} context
 * @param {string|null} [changedKey] - The option a person or an action just
 *   changed (left as it is); null when the data changed
 * @returns {object} `record` itself when nothing changed
 */
export function reconcileChoices(schema, record, context, changedKey = null) {
  let next = changedKey === null ? record : withFollowers(schema, record, [changedKey], [changedKey], context);
  for (const entry of schema.entries) {
    if (entry.key === changedKey || entry.categoryOf !== undefined) continue;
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
    if (entry.scope === true && pageNamedBy(value) !== null) continue;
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
  if (typeof outer !== 'function') throw new ContractError('options-outer', 'An options subset reads the whole record from outer()');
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
      return value.mode === 'all' ? entry.allLabel ?? 'All' : `${value.ids.length} selected`;
    case 'gene-sets':
      if (entry.single === true) {
        const set = value ?? entry.automatic ?? null;
        return set === null ? 'None' : `${set.name} (${formatCountOf(set.genes.length, 'gene')})`;
      }
      return value.length === 0 ? 'None' : value.map(set => set.name).join(', ');
    case 'variable':
      if (value === null) return entry.required === true ? 'Not chosen' : 'None';
      return value.key;
    case 'fields':
      return value.length === 0 ? 'None' : value.join(', ');
    case 'number':
      // Left blank: what the option says that means (all columns), where blank is its default.
      if (value === null) return (entry.default === null ? entry.defaultText : undefined) ?? 'None';
      return String(value);
    case 'numbers':
      // None given: what the option says that means (Leiden's one resolution).
      return value === null ? entry.defaultText ?? 'None' : value.map(String).join(', ');
    case 'text':
      // Left blank: what the option says that means (the hashtags found by name).
      if (value === null) return entry.defaultText ?? 'None';
      return value.length === 0 ? 'None' : value;
    case 'cells': {
      if (value === AUTOMATIC_CELLS) return 'Automatic';
      if (value === 'all') return ALL_OPEN_CELLS;
      if (value === 'visible') return VISIBLE_CELLS;
      const { named, among } = cellScopeParts(value);
      const words = typeof named === 'string' ? `Page ${pageNamedBy(value)}` : `${named.field}: ${named.categories.join(', ')}`;
      return among === 'visible' ? `${words}${VISIBLE_OF_NAMED}` : words;
    }
    case 'cell':
      if (value === null) return 'Not chosen';
      if (value.cell === null || value.cell === undefined) return `${value.category} (${value.field}), its earliest cell`;
      return typeof value.cell === 'string' ? `Cell ${value.cell} of ${value.category} (${value.field})` : `A cell of ${value.category} (${value.field})`;
    case 'dataset':
      return value === null ? 'Not chosen' : value;
    case 'library':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      if (value === null) return entry.automatic === undefined ? 'Not chosen' : entry.automatic === LIBRARY_BESIDE ? 'Automatic' : 'By the data\'s organism';
      return libraryValueName(value);
    case 'categories':
      // None named: none chosen yet where it must be, else what the option says that means (Leiden refines none: every
      // cell), else the method finds them.
      if (value === null && entry.required === true) return 'Not chosen';
      if (value === null) return entry.defaultText ?? 'Found automatically';
      return `${value.categories.join(', ')} (${value.field})`;
    case 'comparison':
      return value === null ? 'Not chosen' : `${againstReference(value.test, value.reference)} (${value.field})`;
    case 'order':
      if (value === null) return entry.defaultText;
      return value.categories.length === 0 ? 'As the dataset stores them' : `${value.categories.join(', ')}, then the others as the dataset stores them`;
    case 'embedding':
    case 'latent':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      return value === null ? 'Automatic' : String(value);
    case 'graph':
    case 'genes':
    case 'pseudotime':
      return value === null ? 'Automatic' : value;
    case 'result':
      return value ?? (entry.automatic === 'none' ? 'None' : 'Automatic');
    case 'held-results':
      return value === null ? entry.defaultText ?? 'Automatic' : value.map(({ step, analysis }) => `${analysis} of ${step}`).join(', ');
    case 'held-comparison':
      return value === null ? entry.defaultText ?? 'Automatic' : `${value.group ?? value.analysis} of ${value.step}`;
    case 'expression':
      return value === null ? 'Automatic' : expressionMatrixName(value);
    case 'labeling':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      if (value !== null) return String(value);
      if (entry.required === true) return 'Not chosen';
      return entry.automatic === 'none' ? 'None' : 'Automatic';
    case 'labelings':
      if (value === false && entry.explicitNone !== undefined) return entry.explicitNone.label;
      if (value !== null) return value.join(', ');
      if (entry.required === true) return 'Not chosen';
      return entry.automatic === 'none' ? 'None' : 'Automatic';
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
    case 'cells': return `${code('"auto"')}, ${code('"all"')}, ${code('"visible"')}, ${code('"page:<page name>"')}, or ${code('{field, categories}')}`;
    case 'latent':
    case 'embedding': return orList([
      `An ${code('obsm')} key${entry.kind === 'embedding' ? ' of 2 or 3 columns' : ''}`,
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
      `A list of distinct ${entry.numbers === true ? 'categorical or numeric keys' : 'categorical keys'} of ${code('obs')}`,
      ...(entry.explicitNone === undefined ? [] : [explicitNoneValueWords(entry.explicitNone, code)]),
      ...(entry.required === true ? [] : [none]),
    ]);
    case 'genes': return `A boolean ${code('var')} key of the genes read, or ${none}`;
    case 'result': return `A computed result as ${code('slot/key')}, or ${none}`;
    case 'held-results': return `A list of distinct results as ${code('{step, analysis}')}, the step that made each, or ${none}`;
    case 'held-comparison': return `One comparison as ${code('{step, analysis, group}')} (${code('group')} null where its result is one comparison), or ${none}`;
    case 'cell': return `${code('{field, category}')} (the category's earliest cell), with ${code('cell')} (an original position, or the cell's obs name) for one cell${entry.required === true ? '' : `, or ${none}`}`;
    case 'dataset': return `A dataset by its name: a sample's, a dataset of My datasets, or a link${entry.required === true ? '' : `, or ${none}`}`;
    case 'library': {
      const { noun, own, ownOnly } = LIBRARY_KINDS[entry.accepts];
      return orList([
        ...(ownOnly === true ? [] : [`The id of ${noun} of the library (${code('library.list')} has them)`, code('{entry, version}')]),
        ...(entry.explicitNone === undefined ? [] : [explicitNoneValueWords(entry.explicitNone, code)]),
        ...(own === null ? [] : [`${own.noun} as ${code('{file, sha256}')}${own.read === null ? '' : ` or, sent whole, ${code('{file, content}')} (base64)`}`]),
        ...(own?.given ? [`one\'s own as ${code(`{${own.given.schema.required.join(', ')}}`)}`] : []),
        ...(entry.required === true ? [] : [entry.automatic === undefined || entry.automatic === LIBRARY_BESIDE ? none : `${none} (${code(entry.automatic.human)}, or ${code(entry.automatic.mouse)} for mouse data)`]),
      ]);
    }
    case 'categories': return `${code('{field, categories}')}${entry.required === true ? '' : `, or ${none}`}`;
    case 'comparison': return `${code('{field, reference, test}')}${entry.required === true ? '' : `, or ${none}`}`;
    case 'order': return `${code('{field, categories}')}, those that come first, or ${none}`;
    case 'pseudotime': return `A numeric ${code('obs')} key, or ${none}`;
    case 'variable': return `${code('{type, key}')} of ${orList(entry.types.map(type => VARIABLE_WORDS[type](code)))}${entry.required === true ? '' : `, or ${none}`}`;
    case 'gene-sets': return entry.single === true
      ? `One gene set as ${code('{name, genes}')}, or ${code('{name, library}')} for one of a collection of the library${entry.automatic === undefined ? '' : `, or ${none}`}`
      : `A list of gene sets, each ${code('{name, genes}')}, or ${code('{name, library}')} for one of a collection of the library`;
    case 'fields': return `A list of distinct numeric keys of ${code('obs')}`;
    default: throw Object.assign(new Error(`The values of an option of kind ${entry.kind} have no words here (option-schema.js optionValuesWords).`), { code: 'option-kind-without-words' });
  }
}
