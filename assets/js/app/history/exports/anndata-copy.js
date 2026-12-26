/**
 * @fileoverview The apply plan of "Save AnnData with this state…": one step
 * of a history applied to the dataset it was recorded on, as the rows
 * cellucid-python's `apply_cellucid_session_to_anndata` and cellucid-r's
 * `cellucid_apply_session()` plan, and the changes a copy of the dataset
 * writes for them (`data/anndata/write/copy.js` `CopyChanges`). Pure: no
 * page, no reader; what it reads of the dataset comes through `target`.
 *
 * The rules are the packages', pinned by
 * the shared expected plan `history-golden.expected.json`
 * (`expected.apply.sequence`, `tests/history-anndata-copy.test.mjs`):
 *
 * - **Rows**, in domain order. `computed`: one row an element of every
 *   computed result the step mounts (`slot/key`, `elementKey`: a column, an
 *   embedding, a graph, an `uns` record, a modality's under its modality),
 *   written as its structure says (`app/compute/structures.js`, the
 *   packages' `computed-structures.json`): on the object's rows, a cell
 *   outside the result's scope holding what the structure's `outside` says.
 *   Its `cells` are the cells the result was computed on (its scope's
 *   count) for an element on an axis, cells or genes; null for an `uns`
 *   record. Its row is `write` (the object lacks the key and the values are
 *   at hand), `unchanged` (the object holds it from this result already:
 *   `uns['cellucid']['computed']` says so), `replace` (an earlier apply
 *   wrote the key from another result, with `overwrite`) or `not-applied`,
 *   with the reason: a key the object holds that Cellucid did not write is
 *   never replaced, nor one that differs from it only in letter case or
 *   Unicode form (a file system takes the two for one folder); a result
 *   whose values are not at hand (the session carries its recipe only; this
 *   browser does not hold it) says how to get them; and an element written
 *   only with a latent of its result (its structure's `with`: PCA's loadings
 *   and record with its `X_pca`) is not applied when that latent is not.
 *   An element by the categories of the labeling its result read (its
 *   structure's `follows`: a graph of groups, each group's size) is
 *   written only where that column, as the apply leaves the object, holds
 *   exactly those categories in order, a category the session renames (in
 *   this apply or an earlier one) counting as itself (`followLabelings`): a grouping not applied, a
 *   column the object lacks, or other categories (merged, another column
 *   under the key) leave it out, with why, and so do numbered clusters
 *   another run made under the key, as many as there may be
 *   (`clustersAfter`: told by their values), which a record that names the
 *   column and no categories, and a Marker genes or Enrichment result, are
 *   held to as well. One the object holds already
 *   from its result is held to the column as the apply leaves it: the apply
 *   that replaces or relabels that column takes it off the object
 *   (`remove`), with the same why. One by a field of the person's own
 *   (the result's `own`) follows that field's column, as the apply writes
 *   it: under the name and the category names the field has now, as long as
 *   each cell of the run is in the group it was in then. A table names its
 *   categories in its own text: it is written, or kept, with each under the
 *   name the column has for it once the apply is made
 *   (`changes.tableNames`, which the copy follows).
 *   Everything after it is planned against the
 *   object with those elements written: a computed column renamed, relabeled
 *   or recolored in the session is, in the copy. `field-overlays`: renamed obs columns, then
 *   renamed categories (`categories-merged` when the new label is one the
 *   column has, or another rename of the column takes it too), then the
 *   orders categories are listed in and deleted fields (recorded, never applied), then the named columns of the computed
 *   tables (a gene program's, `column-renamed` by the field's name,
 *   `X_cnmf[Interferon]`: in the cells' table and in the genes' alike,
 *   `planTableColumns`), then user-defined fields (a column
 *   each, by its key); `gene-sets`: one row per set; `highlights`: one
 *   column per group of every page (`cellucid_highlight__<page>__<group>`);
 *   `colors`: one `column-colors` row per dataset column the view in focus
 *   recolored categories of (in the `colors` value's order), then the
 *   domain's `presentation` row; `analysis`: one `analysis-result` row a
 *   Marker genes and an Enrichment result of the step (the docked panel's,
 *   then each window's in order; `planAnalyses`), written as its record
 *   (`shared/analysis-records.js`: `uns['rank_genes_groups']` as scanpy keeps
 *   it, `uns['enrichment']`; the next `rank_genes_groups_2`, …), then the
 *   domain's `presentation` row; every other domain whose value at the
 *   step differs from the history's opening is one `presentation` row, not
 *   applied.
 * - **Statuses**: `write` (the dataset lacks it); `unchanged` (it holds it
 *   already: a copy of a copy applies nothing twice); `replace` (a column or
 *   gene set an earlier apply wrote, with `overwrite`); `remove` (a computed
 *   element or an analysis's result it holds that no longer follows its
 *   grouping, or in a save into the folder one an earlier save wrote that the state let go); `not-applied` with
 *   the reason (a column the person made is never replaced, a column or
 *   category the dataset lacks, a deletion, a presentation domain).
 * - **Cells**: a value names cells by original position; a cell the viewer
 *   did not open (`known`: the open cells of a subsample) is unknown, so it
 *   is missing in a field's column and `<NA>` in a highlight's (a nullable
 *   boolean), never "not selected".
 * - **Computed results written** are recorded in `uns['cellucid']['computed']`
 *   (JSON text: a list of the model's `AppliedComputed`, `{id, code, method,
 *   recipe, keys, tables, follows}`, one a result by one code, `keys` the
 *   elements of it the object holds as `slot/key`): what a later apply reads to
 *   tell its own elements from the dataset's and from those of another version
 *   of a method, and what says how each array was made. `tables` names those
 *   that are tables (`STRUCTURES[…].encoding`): an R object holds one as a
 *   matrix, whose column names `1` and `2` alone would say its columns' places.
 *   The analysis
 *   results written are recorded in `uns['cellucid']['analyses']` (JSON
 *   text: a list of the model's `AppliedAnalysis`, `{kind, key, code,
 *   provenance, clusters}`): which `uns` records are Cellucid's, the cells
 *   each was computed on and, of numbered clusters, which they are.
 * - **Provenance**: one record appended to `uns['cellucid']['history_applied']`
 *   (JSON text of the model's `Provenance`, `package: 'web'`) when anything
 *   is written. It records the step's expression values (`expression`: the
 *   `expression` value, `{normalize, log1p}`, null when the session holds
 *   none), so a notebook knows what the person looked at the genes in; X is
 *   never changed (the transform is a way of showing the values, a
 *   `presentation` row like the others). Gene sets go to `uns['cellucid']['gene_sets']` by name, as
 *   the packages write them (origin `session`, `pulled_from: 'viewer'`), and,
 *   one boolean column each, to the frame of the gene axis the step's data
 *   mapping reads (`geneSetFrame`): `var` for X and the layers, `raw.var`
 *   for `raw.X` (whose genes are `raw/var`), as a computed gene-axis output
 *   of that matrix is placed, of the mapping's modality in a MuData
 *   (`CopyChanges.varAxis`, `varModality`). Each is named by
 *   `geneSetColumns` (`cellucid_gene_set__<name>`, the highlight columns'
 *   naming rule), true on the rows whose gene (as the mapping names genes)
 *   the set lists. Only a set written or replaced gets its column: a new one
 *   is added after the frame's columns, an earlier apply's (`replace`) is
 *   replaced in place, and a column of that name beside a set no apply
 *   wrote is the dataset's own, never replaced. A mapping that reads no
 *   expression matrix has no genes to mark: the sets stay in `uns` only. A
 *   set the step no longer holds has no row (as a field the step lacks):
 *   its record and its column stay. cellucid-python and cellucid-r write the
 *   same columns (`expected.apply.*.var_columns` on `var_axis`).
 * - **Colors**: a column's colors go with it, as Scanpy keeps them
 *   (`uns['<column>_colors']`, `colorChanges`): a categorical user field
 *   written with the colors it is shown in (`shownCategoryColors`): in the
 *   view in focus at the step, the color the person or an agent gave a
 *   category (the `colors` value), else the color it opens with -- its
 *   `palette` (a field made from highlight pages: its pages'), else
 *   Cellucid's own category colors by position (`getCategoryColor`); any
 *   other column written with none (the colors under its name described
 *   another column); a renamed column's carried along; a relabeled
 *   categorical's kept, a merged category taking its first category's color.
 *   A dataset column recolored in the view in focus (`planColumnColors`)
 *   takes the colors it is shown in, under its name after the apply's
 *   renames: each category, by its label once relabeled, the color the person
 *   or an agent gave it, else the color it opens with -- the colors Scanpy
 *   keeps for the column (`openingPalette`, as drawn; a category merged by
 *   the apply takes its first source's), else Cellucid's own by position.
 *   Its row is `write`, `unchanged` (the column would hold those colors after
 *   the apply's other changes) or `not-applied` with the reason (a column the
 *   dataset lacks, one not categorical, or none of the
 *   categories recolored). The `colors` presentation row stays `not-applied`
 *   (every other color is how the data was shown), its note saying so when a
 *   field's recolors were written or any `column-colors` row is not
 *   `not-applied` (`COLORS_NOTE`).
 * - **A MuData's columns** are all named as the page shows them, a modality's
 *   `<modality>:<key>`, in every row, in the provenance and in the records at
 *   the root. Each is renamed, relabeled and recolored in the frame it lies
 *   in, its colors in the `uns` beside it, and renamed it stays its
 *   modality's (`shownRename`); a record in a modality's `uns` names the
 *   modality's columns by their keys there. What the apply adds of the
 *   session's own (user fields, highlights) goes to the global obs.
 * - **The records that name a column** follow it, by one rule
 *   (`data/anndata/structure-homes.js` `GROUPINGS`, the packages'
 *   `computed-structures.json` `groupings`): a Marker genes record's and an
 *   enrichment's `params.groupby`, a dendrogram's `groupby` and its key
 *   (`dendrogram_<column>`), PAGA's `groups` and its sizes' key
 *   (`<column>_sizes`), an embedding density's `covariate`, the doublet
 *   scores' `batched_by`. Each names the column as the object holds it once
 *   the apply is made (`columnNamesAfter`): a record written now (the
 *   session names its columns by their keys), one an earlier apply wrote,
 *   and the object's own, alike (`changes.groupingNames`, which the copy
 *   writes by: `write/copy.js`). A column renamed says so in its row
 *   (`structure-homes.js` `renamedColumnNote`); a record of another structure is left as it
 *   is. The groups a record names (a Marker genes record's fields, a
 *   dendrogram's leaves, the samples of doublet scores) are named as the
 *   column's categories are once the apply is made
 *   (`changes.groupingCategories`, `groupingCategoriesOf`), a record by a
 *   field of the person's own too, while the field says the same of its
 *   cells. A save into the folder renames nothing and moves no key: what it
 *   writes names its columns as the folder holds them.
 *
 * What the browser checks that the packages check differently: nothing of
 * the fingerprint (the copy is made of the dataset the history was recorded
 * on, open now), and the cells known are the open cells.
 *
 * @module app/history/exports/anndata-copy
 */

import { ActionRefused } from '../../actions/dispatcher.js';
import { DOMAIN_IDS, domainName } from '../../actions/domains.js';
import { isOnPath, liveHistory, valuesAt, stepOf, pathTo } from '../tree.js';
import { earlierNames, namesOverTime, planNames, readNames } from '../names-held.js';
import { categoryLists, columnNamesAfter } from './names-after.js';
import { HistoryModelError, categoryLabelText, columnNamePart, highlightColumn, nameKey, sameNumbers, uniqueColumnName, validateRecord } from '../model.js';
import { PUSHED_METHOD } from '../../compute/methods/index.js';
import { elementKey } from '../../compute/computed-value.js';
import { clustersOf } from '../../compute/clusters-read.js';
import { ownLabelsHeld, readOwn } from '../../compute/own-fields.js';
import { STRUCTURES } from '../../compute/structures.js';
import { readRecordShape } from '../../state/domains/record-keys.js';
import { RECORDS } from '../../state/domains/records.js';
import { isLeftOutResult, readResultEnvelope } from '../../analysis/shared/analysis-result-session.js';
import { ANALYSIS_RECORDS } from '../../analysis/shared/analysis-records.js';
import { RANK_GENES_GROUPS_KEY } from '../../analysis/shared/rank-genes-groups.js';
import { ELEMENT_SLOTS, columnNameWithin, matrixRef, modalityKey, ownRef, presentedRef, slotOnGeneAxis, varAxisOf } from '../../../data/anndata/element-slots.js';
import { MODALITY_KEY, expressionMatrixName } from '../../../data/data-mapping.js';
import { obsmColumnKey, obsmColumnRenamed, obsmColumnName, parseObsmColumnKey } from '../../../data/obsm-column-fields.js';
import { folderKey, portableColumnNames, portableNames } from '../../../data/anndata/write/names.js';
import { requireUnsValue } from '../../../data/anndata/write/changes.js';
import { requireFrameColumns, valuesName } from '../../../data/kept/computed-format.js';
import { COMPUTE_AGAIN, pagaAligned } from '../../../data/anndata/paga-record.js';
import { categoryNamesAfter, columnNamesWithin, renamedGrouping } from '../../../data/anndata/grouping-names.js';
import { groupsKey, movedGroupingKey, renamedColumnNote } from '../../../data/anndata/structure-homes.js';
import { elementOfKey } from '../../../data/anndata/cellucid-records.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { requireExpressionSetting } from '../../../data/expression-transform.js';
import { targetSumWords } from '../../../data/expression-words.js';
import { getCategoryColor } from '../../../data/palettes.js';
import { HEX_COLOR, bytesOfHex, hexOfBytes, hexOfRgb01 } from '../../../utils/hex-color.js';
import { DEFAULT_FRAME_INDEX, GENE_SET_PREFIX } from '../../../data/anndata/reserved-names.js';
import { ContractError } from '../../../utils/errors.js';

/** The domains an apply writes; every other domain is presentation. */
const DATA_DOMAINS = Object.freeze(['cells', 'computed', 'field-overlays', 'gene-sets', 'highlights']);
/** The plan row of one element of a computed result. */
const COMPUTED_KIND = 'computed';
/** Where the computed results an apply or a copy wrote are recorded (`uns['cellucid']`, JSON text). */
export const COMPUTED_KEY = 'computed';
/** Where a person finds what was computed, and makes a result again. */
const COMPUTED_PLACE = placePath(PLACES.analysis, PLACES.computed);
/**
 * Why an element is not written when only its recipe is at hand, by its
 * role, with how to get its values, and for an array a notebook pushed
 * (the packages' words).
 */
export const RECIPE_ONLY_NOTES = Object.freeze({
  final: 'Only its recipe is here, not its values. Cellucid computes it again when its values are first needed '
    + `(${COMPUTED_PLACE} › Make); then save the session with its values (Save… › Results: Include), or save the AnnData again.`,
  intermediate: 'Only its recipe is here, not its values. Cellucid computes it again when its values are first needed '
    + `(${COMPUTED_PLACE} › Make); then save the session with its values (Save… › Intermediates: Include), or save the AnnData again.`,
  pushed: 'Only its record is here, not its values: a notebook pushed it, and nothing computes it. Push it again, then save the session or the AnnData again.',
});
/** Why a presentation domain is not applied (the packages' words). */
export const PRESENTATION_NOTE = 'Presentation: not applied to the object.';
/** The colors row's note when a field's colors went with its column (the packages' words). */
export const COLORS_NOTE = 'The colors of the user fields written and of the dataset columns recolored go with their columns '
  + "(uns['<column>_colors']); every other color is how the data was shown: not applied to the object.";
/** The plan row of a dataset column's colors. */
const COLUMN_COLORS_KIND = 'column-colors';
/** The plan row of an analysis result written in `uns` (`shared/analysis-records.js`). */
const ANALYSIS_RESULT_KIND = 'analysis-result';
/** Where the analysis results an apply or a copy wrote are recorded (`uns['cellucid']`, JSON text). */
export const ANALYSES_KEY = 'analyses';
/** The analyses' presentation row's note when a result went into `uns` (the packages' words). */
export const ANALYSIS_NOTE = "The Marker genes and Enrichment results are written in uns; the other analyses' settings and results are presentation.";
/** Why a step's gene sets have no columns: its data mapping reads no genes (the packages' words). */
export const GENE_SETS_UNS_ONLY_NOTE = "The gene sets are kept in uns['cellucid']['gene_sets'] only: the data mapping reads no expression matrix, "
  + 'so they have no var columns.';
/** Where an apply records itself, and where gene sets go (`uns['cellucid']`). */
export const HISTORY_APPLIED_KEY = 'history_applied';
/**
 * Where saves into a Zarr folder record what they wrote (`uns['cellucid']`,
 * `data/anndata/write/in-place.js`, which keeps it itself): a record of one
 * folder, which no copy carries into another file.
 */
const IN_PLACE_KEY = 'in_place';
const GENE_SETS_KEY = 'gene_sets';
/** Where the gene sets of a browser copy were pulled from: the viewer itself, as a live pull says. */
const PULLED_FROM_VIEWER = 'viewer';

const GENE_NAME_NOTE = 'A gene\'s display name is recorded, never applied to the object.';
const GENE_CATEGORY_NOTE = 'A gene has no categories.';
const ORDER_NOTE = 'The order categories are listed in is recorded, never applied to the object: its colors and records are read by its own.';
const DELETION_NOTE = 'A deletion is recorded, never applied to the object: the column stays.';
const DELETED_NOTE = 'Deleted in the session.';
const PURGED_NOTE = 'Deleted for good in the session: it holds no values.';

/** A computed element as the object names it: `obsm['X_umap']`, a modality's `mod['rna'].var['x']`. */
const elementWords = ({ slot, key, modality = null }) => (modality === null ? `${slot}['${key}']` : `mod['${modality}'].${slot}['${key}']`);
const takenElementNote = element => `The object already has ${elementWords(element)} that Cellucid did not write; it is never replaced.`;
const foldedElementNote = (element, held) => `The object has ${elementWords({ ...element, key: held })}, which differs only in letter case from ${elementWords(element)}; it is never replaced.`;
const withElementNote = latent => `Written with ${elementWords(latent)}, which is not applied.`;
const groupingNotAppliedNote = column => `Computed by the groups of ${elementWords(column)}, which is not applied.`;
const groupingChangedNote = column => `Computed by the groups of ${elementWords(column)}, which are of other cells now. ${COMPUTE_AGAIN}`;
const groupingNameNote = (column, was) => `Computed by the groups of ${elementWords(column)}, then called "${was}", a name another field has had since. ${COMPUTE_AGAIN}`;
const groupingRenamedNote = column => `It names the groups of ${elementWords(column)}, which this save names anew.`;
const groupingAbsentNote = column => `Computed by the groups of ${elementWords(column)}, which this object does not have.`;
/** The statuses of an element the `follows` rule holds to its grouping: one the apply writes, and one the object holds. */
const FOLLOWED_STATUSES = new Set(['write', 'replace', 'unchanged']);
/** Why a result a shared session left out is not written: `title` the analysis's own. */
const leftOutAnalysisNote = title => 'Only its settings are here: the session left its result out (Save… › Results: Compute on open). '
  + `Run ${title} again, then save the AnnData again.`;
/** Why a result not of the layout this version writes is not written. */
const unreadAnalysisNote = title => `This ${title} result is not one this version reads; run ${title} again, then save the AnnData again.`;
const ownedAnalysisNote = key => `An earlier apply wrote uns['${key}'] from another result; overwrite replaces it.`;
const REPLACED_ANALYSIS_NOTE = 'Written by an earlier apply from another result; replaced.';
const namelessGroupNote = group => `scanpy's record keeps each group under a name of its own, and "${group}" is none: rename the category, then save again.`;
const sharesLeftOutNote = group => `Without the shares of cells with each gene (pts): a file keeps them in a column named by the group, and "${group}" cannot be one `
  + '(a / \\ < > : " | ? *, a name a file system reserves, or one that differs from another group only in letter case). Rename the category to keep them.';
const computedOnNote = (cells, nObs, geneSample) => `Computed on ${formatCount(cells)} of the ${formatCountOf(nObs, 'cell')}`
  + `${geneSample ? ' (the cells genes were read for)' : ''}.`;
/**
 * What the fold changes of a result are made of, from its record's
 * provenance, where a reader of the object could take them for others: a
 * log1p undone that the object's file does not record, or none undone, and
 * whether somebody said it.
 */
const foldChangeNote = ({ fold_change: change }) => {
  if (change === null) return null;
  const { mode, base, by } = change;
  const said = by === 'set' ? ', as set in Cellucid\'s Data mapping' : '';
  if (mode === 'stored') return `Its fold changes are the log2 ratio of the means of the values as tested: no log1p was undone${said}.`;
  if (mode !== 'log1p') return null;
  if (by === 'set') return `Its fold changes undo log1p (base ${base ?? 'e'})${said}; the file does not say it.`;
  return by === 'assumed'
    ? 'Its fold changes undo log1p (base e), which the file does not record: the values are not counts and were taken for log1p ones, as scanpy takes them.' : null;
};
/** The values a result was tested on, from its record's provenance; null for the values as the matrix stores them. */
const testedOnNote = ({ matrix, modality, values }) => {
  if (values === null) return null;
  const read = `${modality === null ? '' : `mod['${modality}'].`}${expressionMatrixName(matrix)}`;
  if (!values.normalize) return `Tested on ${read} after log1p.`;
  const { rule, sum } = values.target;
  if (rule === 'clr') return `Tested on the CLR of ${read}.`;
  const total = rule === 'median' ? `the median (${targetSumWords(sum)})` : targetSumWords(sum);
  return `Tested on ${read} normalized to ${total}${values.totals === null ? '' : ` by obs['${values.totals}']`}${values.log1p ? ', then log1p' : ''}.`;
};
const ownedElementNote = element => `An earlier apply wrote ${elementWords(element)} from another computation; overwrite replaces it.`;
const REPLACED_ELEMENT_NOTE = 'Written by an earlier apply from another computation; replaced.';
const absentColumnNote = column => `The object has no obs column "${column}".`;
const takenColumnNote = column => `The object already has an obs column "${column}" that Cellucid did not write; it is never replaced.`;
const numbersNote = column => `The obs column "${column}" holds numbers, not categories.`;
const noCategoryNote = (column, category) => `The obs column "${column}" has no category "${categoryLabelText(category)}".`;
const APPLY_ELSEWHERE = 'Apply the session to the dataset it was made on, or, if that is this object as it is now, delete the object\'s record of the earlier applies first '
  + "(uns['cellucid']['history_applied'] in Python).";
const severalColumnsNote = (key, columns) => `The session's "${key}" may be ${columns.map(name => `obs['${name}']`).join(' or ')} here, which earlier applies renamed. ${APPLY_ELSEWHERE}`;
const severalCategoriesNote = (column, category, names) => `The session's "${category}" may be ${names.map(name => `"${name}"`).join(' or ')} in the obs column "${column}", `
  + `which earlier applies renamed. ${APPLY_ELSEWHERE}`;
const categoriesTogetherNote = (column, names) => `An earlier apply made ${names.map(name => `"${name}"`).join(' and ')} one category of the obs column "${column}", `
  + 'and nothing here says which cell was of which. Apply the session to the dataset as it was before.';
/** Of a category given a name no file holds as a key, `key` the one it takes there: what scanpy's records under the `uns` keys call it; null where none names a group by a key. */
const unheldKeyNote = (name, key, uns) => {
  const called = [
    uns.includes('scrublet') ? `doublet scores by this column name it "${key}"` : null,
    uns.some(held => held.startsWith(RANK_GENES_GROUPS_KEY)) ? 'a Marker genes record of its groups with the shares of cells (pts) keeps the names it had' : null,
  ].filter(part => part !== null);
  return called.length === 0 ? null : `No file holds "${name}" as a key beside this column's other categories: ${called.join(', and ')}.`;
};
const takenCategoryNote = (column, category, name) => `The obs column "${column}" has another category "${name}", which the session does not make one with "${category}".`;
/** Of a name given to a column of a computed table: the tables it is in, and the name it has there where no file holds the one given. */
const namedTableColumnNote = (elements, name, held) => {
  const where = elements.map(elementWords).join(' and ');
  return name === held ? `Named so in ${where}.` : `Named "${held}" in ${where}: no file holds "${name}" as a column's name.`;
};
const takenTableColumnNote = (element, name) => `${elementWords(element)} already has a column "${name}" that Cellucid did not name so; it is never renamed.`;
const otherTableColumnsNote = element => `${elementWords(element)} has other columns than Cellucid wrote, so none is named.`;
const unappliedTableNote = element => `The session's ${elementWords(element)} is not applied, so neither is what it calls its columns.`;
const unappliedColumnNote = column => `The session's obs['${column}'] is not applied, so neither is what it calls it.`;
const ownedNote = (name, step) => `An earlier apply (step ${step}) wrote "${name}" with other values; overwrite replaces it.`;
const takenSetNote = name => `The object already has a gene set "${name}" that no session wrote; it is never replaced.`;
const notCategoricalColorsNote = column => `The obs column "${column}" is not categorical; Scanpy keeps colors for a categorical column only.`;
/** Why an element the folder holds of its own is not written over by a save into it. */
const folderOwnElementNote = element => `The folder's own ${elementWords(element)} (no save into it wrote it) is never replaced.`;
const folderOwnColumnNote = column => `The folder's own obs column "${column}" (no save into it wrote it) is never replaced.`;
/** An element an earlier save into the folder wrote, replaced or removed by this one: the row's note says which. */
export const REPLACED_IN_PLACE_NOTE = 'Written by an earlier save into this folder; replaced.';
export const REMOVED_IN_PLACE_NOTE = 'Written by an earlier save into this folder; the state no longer holds it, so it is removed.';
/** What a save into the folder never does to its own columns, and a copy does. */
const FOLDER_NEVER = 'A save into the folder never';
const inPlaceRenameNote = column => `${FOLDER_NEVER} renames its own column "${column}"; a copy does.`;
const inPlaceRelabelNote = column => `${FOLDER_NEVER} relabels its own column "${column}"; a copy does.`;
const folderOwnColorsNote = colors => `${FOLDER_NEVER} rewrites its own ${elementWords(colors)}; a copy does.`;
/** The folder's own element by a labeling whose column the save changes: removed by a copy only (`followLabelings`). */
const folderOwnFollowerNote = (element, why) => `${FOLDER_NEVER} removes its own ${elementWords(element)}; a copy does. ${why}`;
const missingCategoriesNote = (column, labels) => `Not written: the ${countNoun(labels.length, 'color')} of ${labels.map(label => `"${label}"`).join(', ')}, `
  + `which the obs column "${column}" does not have.`;

/**
 * Every note a row of the plan gives beside its status, by the reason it gives: the words, or a function of what
 * they name. The plan says each through this table, so a reader that asks why a row is as it is compares its note
 * with the reason's (`COPY_NOTES.takenElement(element)`) and never with words of its own. The words are the
 * packages' too: the shared apply plans hold the three alike.
 */
export const COPY_NOTES = Object.freeze({
  geneName: GENE_NAME_NOTE,
  geneCategory: GENE_CATEGORY_NOTE,
  order: ORDER_NOTE,
  deletion: DELETION_NOTE,
  deleted: DELETED_NOTE,
  purged: PURGED_NOTE,
  takenElement: takenElementNote,
  foldedElement: foldedElementNote,
  writtenWith: withElementNote,
  groupingNotApplied: groupingNotAppliedNote,
  groupingAbsent: groupingAbsentNote,
  groupingChanged: groupingChangedNote,
  groupingRenamed: groupingRenamedNote,
  groupingName: groupingNameNote,
  leftOutAnalysis: leftOutAnalysisNote,
  unreadAnalysis: unreadAnalysisNote,
  ownedAnalysis: ownedAnalysisNote,
  replacedAnalysis: REPLACED_ANALYSIS_NOTE,
  namelessGroup: namelessGroupNote,
  sharesLeftOut: sharesLeftOutNote,
  computedOn: computedOnNote,
  testedOn: testedOnNote,
  foldChange: foldChangeNote,
  ownedElement: ownedElementNote,
  replacedElement: REPLACED_ELEMENT_NOTE,
  absentColumn: absentColumnNote,
  takenColumn: takenColumnNote,
  numbers: numbersNote,
  noCategory: noCategoryNote,
  severalColumns: severalColumnsNote,
  severalCategories: severalCategoriesNote,
  categoriesTogether: categoriesTogetherNote,
  takenCategory: takenCategoryNote,
  unheldKey: unheldKeyNote,
  unappliedColumn: unappliedColumnNote,
  namedTableColumn: namedTableColumnNote,
  takenTableColumn: takenTableColumnNote,
  otherTableColumns: otherTableColumnsNote,
  unappliedTable: unappliedTableNote,
  owned: ownedNote,
  takenSet: takenSetNote,
  notCategoricalColors: notCategoricalColorsNote,
  folderOwnElement: folderOwnElementNote,
  folderOwnColumn: folderOwnColumnNote,
  inPlaceRename: inPlaceRenameNote,
  renamedColumn: renamedColumnNote(),
  inPlaceRelabel: inPlaceRelabelNote,
  folderOwnColors: folderOwnColorsNote,
  folderOwnFollower: folderOwnFollowerNote,
  missingCategories: missingCategoriesNote,
  /** A gene set's or a user field's name no file can hold: the copy is not saved (`unwritableName`). */
  unwritableName: (kind, name) => `${kind === 'gene-set' ? 'The gene set' : 'The field'} "${name}" cannot be saved in a file under that name `
    + '(a / \\ < > : " | ? * or a name a file system reserves): rename it, then save the copy.',
});

// ---------------------------------------------------------------------------
// Names and labels

/** Sorted as JavaScript sorts text (by UTF-16 code units). */
const sortText = values => [...values].sort();

// ---------------------------------------------------------------------------
// Choosing the step

/**
 * The history, branch and step an apply takes, as the packages choose them:
 * the step asked for (on the branch asked for, when both are), a branch's
 * tip, or the history's head on its active branch. Histories and branches
 * by name or id.
 *
 * @param {object[]} histories - The model's `History` records
 * @param {{activeHistory?: string|null, history?: string|null, branch?: string|null, step?: string|null}} [options]
 * @returns {{history: object, live: object, branch: string, step: string}}
 */
export function chooseStep(histories, { activeHistory = null, history = null, branch = null, step = null } = {}) {
  const inUse = histories.filter(record => (record.removed ?? null) === null);
  const ref = history ?? activeHistory;
  const record = ref === null ? inUse[0] : inUse.find(each => each.id === ref) ?? inUse.find(each => nameKey(each.name) === nameKey(ref));
  if (record === undefined) throw Object.assign(new RangeError(`There is no history "${ref}" in this history.`), { code: 'history-unknown' });
  const live = liveHistory(record);
  const branchNamed = name => {
    const found = record.branches.find(each => each.id === name) ?? record.branches.find(each => nameKey(each.name) === nameKey(name));
    if (found === undefined) throw Object.assign(new RangeError(`There is no branch "${name}" in the history "${record.name}".`), { code: 'history-branch-unknown' });
    return found;
  };
  if (step !== null) {
    const chosen = stepOf(live, step);
    if (branch === null) return { history: record, live, branch: chosen.branch, step: chosen.id };
    const on = branchNamed(branch);
    if (!pathTo(live, on.tip).some(each => each.id === chosen.id)) {
      throw Object.assign(new RangeError(`Step ${chosen.id} is not on the branch "${on.name}" (its path runs from the root to step ${on.tip}).`), { code: 'history-step-off-branch' });
    }
    return { history: record, live, branch: on.id, step: chosen.id };
  }
  if (branch !== null) {
    const on = branchNamed(branch);
    return { history: record, live, branch: on.id, step: on.tip };
  }
  return { history: record, live, branch: record.activeBranch, step: record.headId };
}

/**
 * The dataset fields a step's state uses: every obs column and gene a view
 * colors by or filters on, or a highlight group is bound to, by the key
 * the dataset gives it (fields the session made are not listed).
 */
function requiredFields(valueOf) {
  const required = { obs: new Set(), var: new Set() };
  // A column a computation made is the session's own, as a field the person made is; one of a table or an array of
  // `obsm` too (`X_diffmap[1]`, `X_cnmf[Program 1]`).
  const elements = (valueOf('computed')?.results ?? []).flatMap(result => result.elements);
  const made = new Set(elements.filter(element => element.slot === 'obs').map(element => presentedRef(element).key));
  const madeColumns = elements.filter(element => element.slot === 'obsm').map(element => obsmEntryOf(presentedRef(element).key, element.about ?? {}));
  const add = ref => {
    if (ref !== null && typeof ref === 'object' && typeof ref.key === 'string' && Object.hasOwn(required, ref.source)) required[ref.source].add(ref.key);
  };
  for (const domain of ['filters', 'colors']) {
    for (const view of valueOf(domain)?.views ?? []) for (const entry of view ?? []) add(entry?.field ?? null);
  }
  for (const ref of valueOf('active-field')?.views ?? []) add(ref);
  // A highlight group names its field by key, the fields a person made among them.
  const own = valueOf('field-overlays')?.userFields ?? [];
  for (const page of valueOf('highlights')?.pages ?? []) {
    for (const { field = null } of page.groups ?? []) if (!own.some(made => made.source === field?.source && made.key === field?.key)) add(field);
  }
  return { obs: sortText(required.obs).filter(key => !made.has(key) && parseObsmColumnKey(key, madeColumns) === null), var: sortText(required.var) };
}

/** An element of `obsm` the page presents as `key`, as the name rule of its columns knows it, by what is known of its values (`about`). */
function obsmEntryOf(key, { columns, shape }) {
  if (Array.isArray(columns)) return { key, kind: 'frame', columns: columns.map(String) };
  return { key, kind: 'array', width: Array.isArray(shape) ? shape[1] ?? 1 : 0 };
}

// ---------------------------------------------------------------------------
// Columns

/** Integer codes of the smallest signed type that names `count` categories and -1. */
function codeArray(count, length) {
  if (count < 0x80) return new Int8Array(length);
  if (count < 0x8000) return new Int16Array(length);
  return new Int32Array(length);
}

/** Cells outside `known` (ascending original positions; null: every cell) as a mask. */
function unknownMask(nObs, known) {
  if (known === null) return null;
  const unknown = new Uint8Array(nObs).fill(1);
  for (let i = 0; i < known.length; i++) unknown[known[i]] = 0;
  return unknown;
}

/** A categorical user field over every cell: its codes placed at its cells, missing elsewhere and outside `known`. */
function categoricalColumn(field, nObs, unknown) {
  const { cells, values } = field.codes;
  const missing = 2 ** (8 * values.BYTES_PER_ELEMENT) - 1;
  const codes = codeArray(field.categories.length, nObs).fill(-1);
  for (let i = 0; i < values.length; i++) {
    const cell = cells === null ? i : cells[i];
    const code = values[i];
    if (code !== missing && (unknown === null || unknown[cell] === 0)) codes[cell] = code;
  }
  let count = 0;
  for (let i = 0; i < nObs; i++) if (codes[i] >= 0) count++;
  return { column: { kind: 'categorical', codes, categories: field.categories.map(categoryLabelText), ordered: false }, cells: count };
}

/** Numbers over every cell (`float32`, or `float64` when they came so): NaN where none, or unknown. */
function numbersColumn(part, nObs, unknown) {
  const { cells, values } = part;
  const out = new (values instanceof Float64Array ? Float64Array : Float32Array)(nObs).fill(Number.NaN);
  for (let i = 0; i < values.length; i++) {
    const cell = cells === null ? i : cells[i];
    if (unknown === null || unknown[cell] === 0) out[cell] = values[i];
  }
  let count = 0;
  for (let i = 0; i < nObs; i++) if (!Number.isNaN(out[i])) count++;
  return { column: { kind: 'numbers', values: out }, cells: count };
}

/** A highlight group's membership: `bool`, or a nullable boolean with every unknown cell `<NA>`. */
function membershipColumn(cells, nObs, unknown) {
  const values = new Uint8Array(nObs);
  for (let i = 0; i < cells.length; i++) values[cells[i]] = 1;
  let count = 0;
  for (let i = 0; i < nObs; i++) if (values[i] === 1 && (unknown === null || unknown[i] === 0)) count++;
  if (unknown === null) return { column: { kind: 'booleans', values }, cells: count };
  return { column: { kind: 'nullable-boolean', values, mask: unknown.slice() }, cells: count };
}

/**
 * Whether two lists hold the same values: the same length, each value the
 * same (NaN as NaN). Typed arrays hold the same numbers at any width
 * (`model.js` `sameNumbers`, the rule cellucid-python's and cellucid-r's
 * applies compare by): an R object holds every float as a double, so what
 * an R apply wrote of a float32 value reads back as that value at double
 * width, and it is the same number.
 */
const sameArray = (a, b) => {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined || a.length !== b.length) return false;
  if (ArrayBuffer.isView(a) !== ArrayBuffer.isView(b)) return false;
  if (ArrayBuffer.isView(a)) return sameNumbers(a, b);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i]) && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) return false;
  return true;
};

/**
 * Whether the dataset's column holds exactly the planned one (the same kind,
 * dtype and values; a categorical its categories in order and its codes).
 */
function sameColumn(existing, planned) {
  if (existing === null || existing.kind !== planned.kind) return false;
  switch (planned.kind) {
    case 'categorical':
      return sameArray(existing.categories, planned.categories) && (existing.ordered === true) === (planned.ordered === true)
        && sameArray(Int32Array.from(existing.codes), Int32Array.from(planned.codes));
    case 'nullable-boolean':
    case 'nullable-integer':
      return sameArray(existing.mask, planned.mask) && existing.values.every((value, i) => existing.mask[i] === 1 || value === planned.values[i]);
    default:
      return sameArray(existing.values, planned.values);
  }
}

/** Whether two columns put each cell in the same group, by the place of its category; false where either has none. */
const sameGroups = (a, b) => a.kind === 'categorical' && b.kind === 'categorical' && a.categories.length === b.categories.length
  && sameArray(Int32Array.from(a.codes), Int32Array.from(b.codes));

// ---------------------------------------------------------------------------
// Computed results

/**
 * The computed results earlier applies and copies wrote into a dataset
 * (`uns['cellucid']['computed']`, JSON text: a list of the model's
 * `AppliedComputed`), oldest first.
 *
 * @param {Object|null} record - `uns['cellucid']` as plain values
 * @returns {Array<{id: string, code: string, method: string, recipe: object, keys: string[]}>}
 */
export function computedApplied(record) {
  return appliedRecords(record, COMPUTED_KEY, 'AppliedComputed');
}

/**
 * The key under which the object holds an element of `ref`'s slot whose
 * name is `ref.key`, letter case and Unicode form folded (`write/names.js`
 * `folderKey`: a file system takes the two for one folder): `ref.key`
 * itself when held so, another spelling of it, or null when none is held.
 *
 * @param {CopyTarget} target
 * @param {{slot: string, key: string, modality: string|null}} ref
 * @returns {string|null}
 */
function heldKey(target, ref) {
  const keys = target.keysOf({ slot: ref.slot, modality: ref.modality });
  if (keys.includes(ref.key)) return ref.key;
  const folded = folderKey(ref.key);
  return keys.find(key => folderKey(key) === folded) ?? null;
}

/**
 * The elements earlier saves into the folder wrote that it holds as they
 * wrote them: by element key (`elementKey`), the id both marks name
 * (`uns['cellucid']['in_place']` and the element's own attribute, which
 * any other writer of the element drops). Only these may a save into the
 * folder replace or remove (developer docs, 14_writing_in_place.md).
 *
 * @param {CopyTarget} target
 * @returns {Map<string, {id: string, element: {slot: string, key: string, modality: string|null}}>}
 */
function inPlaceOwned(target) {
  const owned = new Map();
  for (const entry of target.inPlace ?? []) {
    if (entry.element !== null && entry.mark === entry.id) owned.set(entry.key, { id: entry.id, element: entry.element });
  }
  return owned;
}

/**
 * Each element of every computed result the step mounts, in the value's
 * order, with its status and note decided on its own (`write`, `unchanged`,
 * `replace`, `not-applied`), then by the `with` rule over its result's
 * (`STRUCTURES[…].with`). The object holds an element already (`unchanged`)
 * when its record names it of this result by the code behind the values this
 * apply would write (`data/kept/result-code.js`): values of the same result
 * by another version of a method are other values, replaced as another
 * computation's are. The `follows` rule needs the labels plan, and is
 * decided after it (`followLabelings`). In a save into the folder
 * (`inPlace`, `inPlaceOwned`'s) an element it holds is replaced only where
 * an earlier save into it wrote it, whatever `overwrite` says; every other
 * it holds is its own (`replaces`: the id the folder's marks name now).
 * An element named by a column an earlier apply renamed, or by a field of the
 * person's own renamed since the run (a computed column; a record scanpy keys
 * by the column: `movedGroupingKey`), which the object holds under its new
 * name from that result (its record of computed results says so:
 * `computedRows`), is there already (`unchanged`, `heldRef`: where; what the
 * page presents under the old name stays out of the copy), whatever has the
 * old name now. A modality's element is named by the modality's columns, by
 * their keys there (`columnNameWithin`).
 *
 * @param {{results: ReadonlyArray<Object>}|null|undefined} value - The step's `computed` value
 * @param {CopyTarget} target
 * @param {boolean} overwrite
 * @param {ReturnType<typeof inPlaceOwned>|null} inPlace - Null for a copy
 * @param {{earlier: ReadonlyArray<[string, string]>, fieldKeys: ReadonlyMap<string, string>}} named - Each earlier name
 *   of an obs column with the one it has now, as the page shows them (`earlierNames`); and each field of the person's own by its id, to its
 *   name at the step
 * @returns {Array<{result: Object, decided: Array<{element: Object, ref: {slot: string, key: string, modality: string|null},
 *   name: string, status: string, note: string|null, replaces: string|null, heldRef: {slot: string, key: string, modality: string|null}|null}>}>}
 */
function decideComputed(value, target, overwrite, inPlace, { earlier, fieldKeys }) {
  const owner = new Map();
  for (const entry of computedApplied(target.cellucid)) for (const name of entry.keys) owner.set(name, valuesName(entry.id, entry.code));
  /** The name of the values this apply writes of `result`: those at hand, else those the step names. */
  const nameOf = result => valuesName(result.id, target.carried(result) ?? result.code);
  /** Where the object holds an element of `result` under another name of what names it; null when it does not. */
  const heldRenamed = (ref, result) => {
    const { slot, modality } = ref;
    if (slot !== 'obs' && slot !== 'uns') return null;
    const own = slot === 'obs' || modality !== null ? [] : Object.entries(result.own ?? {}).map(([role, { field }]) => [inputKeyOf(result, role), fieldKeys.get(field)]);
    const renames = [...earlier, ...own.filter(([was, now]) => now !== undefined && now !== was)]
      .map(pair => pair.map(name => columnNameWithin(name, modality))).filter(pair => !pair.includes(null));
    return renames.map(([was, now]) => (slot === 'uns' ? movedGroupingKey(ref.key, new Map([[was, now]])) : was === ref.key ? now : null))
      .filter(key => key !== null).map(key => ({ slot, key, modality }))
      .find(now => owner.get(elementKey(now)) === nameOf(result) && heldKey(target, now) === now.key) ?? null;
  };
  return (value?.results ?? []).map(result => {
    // Each element's status on its own, then the `with` rule over the result's.
    const decided = result.elements.map(element => {
      const ref = { slot: element.slot, key: element.key, modality: element.modality ?? null };
      const name = elementKey(ref);
      const held = heldKey(target, ref);
      const by = owner.get(name);
      let status;
      let note = null;
      let replaces = null;
      const heldRef = held === ref.key && by === nameOf(result) ? null : heldRenamed(ref, result);
      if (heldRef !== null) {
        status = 'unchanged';
      } else if (held !== null && held !== ref.key) {
        status = 'not-applied';
        note = COPY_NOTES.foldedElement(ref, held);
      } else if (held !== null && by === nameOf(result)) {
        status = 'unchanged';
      } else if (held !== null && inPlace !== null && !inPlace.has(name)) {
        status = 'not-applied';
        note = COPY_NOTES.folderOwnElement(ref);
      } else if (held !== null && inPlace === null && by === undefined) {
        status = 'not-applied';
        note = COPY_NOTES.takenElement(ref);
      } else if (target.carried(result) === null) {
        status = 'not-applied';
        note = result.method === PUSHED_METHOD.id ? RECIPE_ONLY_NOTES.pushed : RECIPE_ONLY_NOTES[element.role] ?? RECIPE_ONLY_NOTES.final;
      } else if (held === null) {
        status = 'write';
      } else if (inPlace !== null) {
        status = 'replace';
        note = REPLACED_IN_PLACE_NOTE;
        replaces = inPlace.get(name).id;
      } else if (overwrite) {
        status = 'replace';
        note = COPY_NOTES.replacedElement;
      } else {
        status = 'not-applied';
        note = COPY_NOTES.ownedElement(ref);
      }
      if ((status === 'write' || status === 'replace') && ['frame', 'table'].includes(STRUCTURES[element.structure]?.form)) {
        // Its columns are checked where they are kept; a session file made elsewhere is checked again here, as its defect.
        const about = element.about ?? {};
        requireFrameColumns(about.columns, Array.isArray(about.shape) ? about.shape[1] : about.columns?.length ?? 0, `The session's ${elementWords(ref)}`);
      }
      return { element, ref, name, status, note, replaces, heldRef };
    });
    for (const entry of decided) {
      const joined = STRUCTURES[entry.element.structure]?.with ?? null;
      if (joined === null || entry.status === 'not-applied') continue;
      const latent = decided.find(other => other.element.structure === joined);
      if (latent !== undefined && latent.status === 'not-applied') {
        entry.status = 'not-applied';
        entry.note = COPY_NOTES.writtenWith(latent.ref);
      }
    }
    return { result, decided };
  });
}

/** The key a result's recipe gives the input it reads as `role`. */
const inputKeyOf = (result, role) => result.recipe.inputs.find(input => input.role === role).key;

/**
 * What the categories of the field of the person's own a result read as
 * `role` are called at the step, by the codes the run read; null where the
 * field is not among the step's, or says something else of the run's cells.
 *
 * @param {Object} result
 * @param {string} role
 * @param {{fields: ReadonlyMap<string, {field: Object, status: string}>, target: CopyTarget}} after
 * @returns {Promise<string[]|null>}
 */
async function ownCategoriesNow(result, role, { fields, target }) {
  const { field: id, values } = result.own[role];
  const now = fields.get(id);
  if (now === undefined || now.field.kind !== 'category') return null;
  const { cells, n } = result.recipe.scope;
  const originals = cells === null ? null : await target.scopeCells(cells);
  const read = await readOwn(ownLabelsHeld(now.field), { digest: cells, n, originals });
  return read.values === values ? now.field.categories.map(categoryLabelText) : null;
}

/** The name the page shows an obs column by: a modality's as `<modality>:<key>`. */
const shownColumn = (key, modality) => presentedRef({ slot: 'obs', key, modality }).key;

/**
 * Where the obs column the page shows as `name` lies: its key in the
 * dataset's own obs, or in a modality's.
 *
 * @param {CopyTarget} target
 * @param {string} name
 * @returns {{slot: string, key: string, modality: string|null}}
 */
const homeOf = (target, name) => ownRef({ slot: 'obs', key: name }, target.modalities);

/** Where the colors Scanpy keeps for that column are: in the `uns` beside its frame. */
const colorsOf = (target, name) => {
  const { key, modality } = homeOf(target, name);
  return { slot: 'uns', key: `${key}_colors`, modality };
};

/** What the page shows a column as once it is renamed `to`: a modality's stays its modality's. */
const shownRename = (target, name, to) => {
  const { modality } = homeOf(target, name);
  return modality === null || to.startsWith(modalityKey(modality, '')) ? to : modalityKey(modality, to);
};

/**
 * The column the object holds before the apply that a record of it calls
 * `key`: the one it holds under it, else the one an earlier apply renamed
 * from it; null when it holds none.
 *
 * @param {CopyTarget} target
 * @param {ReadonlyArray<import('./names-after.js').Applied>} applied
 * @returns {(key: string) => string|null}
 */
function recordColumnOf(target, applied) {
  const heldAs = columnNamesAfter(target.obsColumns, new Map(), applied);
  return key => (target.obsColumns.includes(key) ? key : heldAs.get(key) ?? null);
}

/**
 * The column the object holds before the apply that the session calls `key`,
 * read as its renames are (`names-held.js`), else the one this apply renames
 * to it; null when none is, or two may be. A rename takes what was computed
 * by the column along with it.
 *
 * @param {CopyTarget} target
 * @param {ReadonlyMap<string, string>} rename - The columns this apply renames
 * @param {SessionNames} session
 * @returns {(key: string) => string|null}
 */
function sessionColumnOf(target, rename, session) {
  const before = new Map([...rename].map(([from, to]) => [to, from]));
  return key => {
    const { place, among } = session.columns.at(key);
    if (place !== null) return target.obsColumns[place];
    if (among.length > 0) return null;
    const held = before.get(key);
    if (held !== undefined) return held;
    const ever = session.columns.ever(key).place;
    return ever === null ? null : target.obsColumns[ever];
  };
}

/**
 * Whether a column of numbered clusters is, once the apply is made, of the
 * clusters a result read (`of`: the digest of their values,
 * `compute/clusters-read.js`; undefined for a column of names, null where it
 * was known nowhere). Another run gives its clusters the same numbers, so the
 * names never say it. Each of the two gives why it is of others, or null.
 *
 * `read`: of what the apply would write, by the column the session calls so.
 * The clusters the apply does not write are none the object holds: a column
 * of that name there is its own. `held`: of what the object holds, by the
 * column its record calls so. That one was of these clusters, and shows
 * others only where this apply writes them.
 *
 * @param {ReturnType<typeof decideComputed>} results
 * @param {{target: CopyTarget, labels: Awaited<ReturnType<typeof planLabels>>, session: SessionNames, names: ReadonlyMap<string, string>}} after -
 *   As `followLabelings`'
 * @returns {{read: (column: string, of: string|null|undefined) => string|null, held: (column: string, of: string|null|undefined) => string|null}}
 */
function clustersAfter(results, { target, labels, session, names }) {
  const columns = results.flatMap(({ decided }) => decided).filter(({ ref }) => ref.slot === 'obs').map(({ element, ref, status, heldRef }) => {
    const shown = shownColumn(ref.key, ref.modality);
    return { shown, status, digest: element.digest, after: heldRef === null ? labels.rename.get(shown) ?? shown : shownColumn(heldRef.key, heldRef.modality) };
  });
  const sourceOf = sessionColumnOf(target, labels.rename, session);
  const shows = ({ digest }, column, of) => (digest === '' || digest === of ? null : COPY_NOTES.groupingChanged(homeOf(target, column)));
  return {
    read(column, of) {
      if (typeof of !== 'string') return null;
      const written = columns.find(({ shown }) => shown === column);
      if (written !== undefined && written.status !== 'not-applied') return shows(written, column, of);
      return sourceOf(column) === null ? null : COPY_NOTES.groupingNotApplied(homeOf(target, column));
    },
    held(column, of) {
      if (typeof of !== 'string') return null;
      const now = names.get(column) ?? column;
      const written = columns.find(({ after }) => after === now);
      return written === undefined || written.status === 'not-applied' ? null : shows(written, now, of);
    },
  };
}

/** The structures whose records may name the categories of a column they were computed by (`GROUPINGS`' `categories`). */
const NAMING_STRUCTURES = new Set(['uns.hierarchy', 'uns.record']);

/**
 * What the records that name a column call its categories once the apply is
 * made: of an obs column the object holds (`columnNames`: its names over the
 * earlier applies, and those this apply leaves it; null where none was ever
 * renamed), and the maps the copy writes by (`changes.groupingCategories`,
 * `write/changes.js`): for the object's own records those of each column this
 * apply names anew, and for the records of each computed result, by their
 * element's name, those of every column it read, by what the run called them.
 * Every column by the name the page shows it. A column two of whose
 * categories this apply makes one gives none (`grouping-names.js`), and one
 * written over from a field of the person's own its new names only while each
 * cell keeps its group.
 *
 * @param {ReturnType<typeof decideComputed>} results
 * @param {{target: CopyTarget, labels: Awaited<ReturnType<typeof planLabels>>, session: SessionNames,
 *   applied: ReadonlyArray<import('./names-after.js').Applied>,
 *   fields: ReadonlyMap<string, {field: Object, status: string}>, replaced: ReadonlyMap<string, Object>}} after - As `followLabelings`'
 * @returns {Promise<{columnNames: (column: string) => Promise<import('../../../data/anndata/grouping-names.js').CategoryNames|null>,
 *   held: Record<string, import('../../../data/anndata/grouping-names.js').CategoryNames>,
 *   written: Record<string, Record<string, import('../../../data/anndata/grouping-names.js').CategoryNames>>}>}
 */
async function groupingCategoriesOf(results, { target, labels, session, applied, fields, replaced }) {
  const everRenamed = applied.some(({ renamed }) => renamed.some(({ kind }) => kind === 'category'));
  /** @type {Map<string, Promise<import('../../../data/anndata/grouping-names.js').CategoryNames|null>>} */
  const read = new Map();
  const readNames = async column => {
    const over = labels.rename.has(column) ? undefined : replaced.get(column);
    if (over === undefined && !everRenamed && !labels.relabeled.has(column)) return null;
    const stored = await target.column(column);
    const now = stored === null ? null : labelsOf(stored)?.map(categoryLabelText) ?? null;
    if (now === null) return null;
    let after = labels.relabeled.get(column) ?? now;
    if (over !== undefined) after = sameGroups(stored, over) ? over.categories.map(categoryLabelText) : [];
    return { lists: categoryLists(column, now, applied), after };
  };
  const columnNames = column => {
    if (!read.has(column)) read.set(column, readNames(column));
    return read.get(column);
  };
  const held = {};
  for (const column of new Set([...labels.relabeled.keys(), ...replaced.keys()])) {
    const names = await columnNames(column);
    if (names === null || names.after.every((name, place) => name === names.lists[0][place])) continue;
    held[column] = { lists: [names.lists[0]], after: names.after };
  }
  const written = {};
  const sourceOf = sessionColumnOf(target, labels.rename, session);
  for (const { result, decided } of results) {
    for (const { element, ref, status, heldRef } of decided) {
      if (ref.slot !== 'uns' || heldRef !== null || !NAMING_STRUCTURES.has(element.structure) || !FOLLOWED_STATUSES.has(status)) continue;
      const names = {};
      for (const { role, slot, key: stored, modality } of result.recipe.inputs) {
        if (slot !== 'obs') continue;
        const key = shownColumn(stored, modality ?? null);
        const ran = result.own?.[role]?.categories ?? null;
        const now = ran === null ? null : await ownCategoriesNow(result, role, { fields, target });
        const source = result.own?.[role] === undefined ? sourceOf(key) : null;
        const of = now !== null ? { lists: [ran.map(categoryLabelText)], after: now } : source === null ? null : await columnNames(source);
        if (of !== null) names[key] = of;
      }
      if (Object.keys(names).length > 0 || Object.keys(held).length > 0) written[elementKey(ref)] = names;
    }
  }
  return { columnNames, held, written };
}

/**
 * The `follows` rule: an element by the categories of the labeling its
 * result read (`STRUCTURES[…].follows === 'labeling'`: a graph of groups,
 * each group's size) is written only where that column, as this apply
 * leaves the object, holds exactly the categories the element records
 * (`about.groups`, `about.categories`), in order, a category the session
 * renames counting as itself: in this apply, or in an earlier one, whose
 * label the column holds now. The column is the one the session calls so
 * (`sessionColumnOf`), and for an element the object holds the one its record
 * calls so (`recordColumnOf`); a rename the apply makes takes
 * the element along, and it names the column by its new name (its record
 * and key as `GROUPINGS` says, in the copy; `groups` in the object's record
 * of computed results, `computedRows`). Otherwise it is not applied, with
 * why: the grouping is a computed element this apply does not write, the
 * object has no such column, or its categories are others (merged, added,
 * dropped, reordered: `pagaAligned`, the one rule the overlay draws by), or
 * its numbered clusters are another run's (`clustersAfter`), which a record
 * that names the column and no categories is held to as well.
 * One the object holds already is held to the same rule
 * against the column as the apply leaves it (its own, where the grouping is
 * not applied), whether or not the step mounts its result: one of a result
 * the step mounts (`unchanged`) by the labeling the result records, and
 * every other the object's record lists (`uns['cellucid']['computed']`,
 * each entry's `follows`: a result the step no longer mounts, or one held
 * under a key another result of the step is not applied to) by the labeling
 * the record keeps. The apply that replaces or relabels its grouping takes
 * it off the object (`remove`), with the same note, as a copy leaves out
 * what it would write stale. A save into the folder removes one only where
 * an earlier save into it wrote it (`inPlace`); the folder's own is a
 * change only a copy makes. A modality's own element is by its modality's
 * column.
 *
 * An element by a field of the person's own (`own`, by the input's role in
 * its result) that this apply writes is by that field's column as the apply
 * leaves it: written where the apply writes or holds the field, while its
 * codes on the run's cells are those the run read (`own-fields.js`,
 * `ownNote`), since a field's categories say what they are called now and not
 * what they were. It then names the column and its categories as the field
 * does (`names`). One the object holds already is by the column the object's
 * record says, which this apply may write over from the field: it stays while
 * each cell keeps its group.
 *
 * @param {ReturnType<typeof decideComputed>} results
 * @param {{target: CopyTarget, labels: Awaited<ReturnType<typeof planLabels>>, session: SessionNames,
 *   inPlace: ReturnType<typeof inPlaceOwned>|null, applied: ReadonlyArray<import('./names-after.js').Applied>,
 *   fields: ReadonlyMap<string, {field: Object, status: string}>, replaced: ReadonlyMap<string, Object>,
 *   names: ReadonlyMap<string, string>, clusters: ReturnType<typeof clustersAfter>}} after - The object with the computed
 *   columns written, the labels plan over it, in a save into the folder what earlier saves into it wrote (null for a
 *   copy), and the earlier applies, oldest first; each field of the person's
 *   own by its id, with its row's status; the columns this apply writes over ones an earlier apply wrote, by name;
 *   and the names the object's records are held to (`computedRows`)
 * @returns {Promise<{followers: {result: null, decided: Array<Object>}|null, relabeled: Map<string, string[]>,
 *   tables: Map<string, {columns: string[], names: Record<string, string>}>}>}
 *   `followers`: the elements the object's record lists that no
 *   result of the step decides and that no longer follow their grouping, decided as a result's are (`remove`, or
 *   `not-applied` for the folder's own); null when there are none. `relabeled`: by element, the categories the column
 *   of one that stays has from now on; `tables`: by element, each table written or kept whose text names a category
 *   otherwise than the column will, its columns that name them and each such name to the column's
 */
async function followLabelings(results, { target, labels, session, inPlace, applied, fields, replaced, names, clusters }) {
  const decided = results.flatMap(each => each.decided);
  /** @type {Map<string, string[]>} */
  const relabeled = new Map();
  /** @type {Map<string, {columns: string[], names: Record<string, string>}>} */
  const tables = new Map();
  /** By element that follows its column: that column, and its categories' names before this apply and after it, each in order. */
  const named = new Map();
  /**
   * A table (`columns`: its columns that name categories) given the names its column has for them once the apply is
   * made. The names its text holds are its result's (`shown`: the categories the result records, where its values are
   * here), else those the column has in the object, which every apply that wrote the table kept it to. Why it cannot be
   * given them, or null: a save into the folder writes over a table only where an earlier save into it wrote it.
   */
  const nameTable = (ref, columns, shown, heldAlready) => {
    if (columns === undefined || columns.length === 0) return null;
    const name = elementKey(ref);
    if (!named.has(name)) return null;
    const { before, after } = named.get(name);
    if (heldAlready && inPlace !== null) {
      // The folder's own table names them already, or an earlier save's is written over.
      if (sameArray(before, after)) return null;
      if (!inPlace.has(name)) return COPY_NOTES.groupingRenamed(homeOf(target, named.get(name).column));
    }
    const changed = (shown ?? before).map((text, code) => [text, after[code]]).filter(([text, now]) => text !== now);
    if (changed.length > 0) tables.set(name, { columns: [...columns], names: Object.fromEntries(changed) });
    return null;
  };
  /** A computed column of the step under `key`, of `modality`'s own or the dataset's. */
  const computedGrouping = (key, modality) => decided.find(entry => entry.ref.slot === 'obs' && entry.ref.key === key && entry.ref.modality === modality);
  const sessionColumn = sessionColumnOf(target, labels.rename, session);
  const recordColumn = recordColumnOf(target, applied);
  /**
   * Why an element by `groups`' `categories` does not follow the column as this apply leaves it, or null when it
   * does. `heldAlready`: the object holds it (its grouping, where not applied, is the object's own column);
   * `sourceOf`: the column the object holds that `groups` is, by the names the page shows.
   */
  const unfollowedNote = async (ref, { groups, categories, of }, heldAlready, sourceOf) => {
    const { modality } = ref;
    const column = { slot: 'obs', key: groups, modality };
    const grouping = computedGrouping(groups, modality);
    if (!heldAlready && grouping !== undefined && grouping.status === 'not-applied') return COPY_NOTES.groupingNotApplied(column);
    const recorded = categories.map(String);
    named.delete(elementKey(ref));
    const others = clusters[heldAlready ? 'held' : 'read'](shownColumn(groups, modality), of);
    if (others !== null) return others;
    const source = sourceOf(shownColumn(groups, modality));
    const stored = source === null ? null : await target.column(source);
    if (stored === null) return COPY_NOTES.groupingAbsent(column);
    if (stored.kind !== 'categorical') return pagaAligned({ key: ref.key, groups, n: recorded.length }, null);
    const now = stored.categories.map(categoryLabelText);
    // A category renamed counts as itself: the ones recorded are what the column's were called now or before an
    // earlier apply.
    const lists = categoryLists(source, now, applied);
    const held = lists.find(list => sameArray(list, recorded)) ?? lists[lists.length - 1];
    const record = { key: ref.key, groups, n: recorded.length, recorded, again: COMPUTE_AGAIN };
    const over = labels.rename.has(source) ? undefined : replaced.get(source);
    if (over !== undefined) {
      // A field of the person's own, written over what an earlier apply wrote of it.
      const next = over.kind === 'categorical' ? over.categories.map(categoryLabelText) : null;
      const kept = next !== null && pagaAligned(record, held) === null && sameGroups(stored, over);
      if (!kept) return pagaAligned(record, next) ?? COPY_NOTES.groupingChanged(column);
      relabeled.set(elementKey(ref), next);
      named.set(elementKey(ref), { column: source, before: now, after: next });
      return null;
    }
    const relabels = labels.relabels.get(source) ?? null;
    // A category renamed counts as itself; categories merged by the apply are fewer, and say so.
    const merged = relabels !== null && relabels.categories.length !== held.length;
    if (merged) return pagaAligned(record, relabels.categories.map(categoryLabelText));
    named.set(elementKey(ref), { column: source, before: now, after: relabels === null ? now : relabels.categories.map(categoryLabelText) });
    return pagaAligned(record, held);
  };
  /** The input of a result that is a field of the person's own whose categories it calls `groups`; null where they are a column's. */
  const ownOf = (result, groups) => {
    return Object.keys(result.own ?? {}).find(role => inputKeyOf(result, role) === groups) ?? null;
  };
  /** Why an element this apply writes does not follow the field of the person's own it is by, or null, and then by which categories it is. */
  const ownUnfollowed = async (entry, result, { groups, categories }, role) => {
    const now = fields.get(result.own[role].field);
    const column = { slot: 'obs', key: now?.field.key ?? groups, modality: null };
    if (now === undefined || now.status === 'not-applied') return COPY_NOTES.groupingNotApplied(column);
    const shown = await ownCategoriesNow(result, role, { fields, target });
    if (shown === null) {
      const recorded = categories.map(String);
      const others = now.field.categories.map(categoryLabelText);
      return pagaAligned({ key: entry.ref.key, groups: column.key, n: recorded.length, recorded, again: COMPUTE_AGAIN }, others) ?? COPY_NOTES.groupingChanged(column);
    }
    if (column.key !== groups && names.get(groups) !== column.key) return COPY_NOTES.groupingName(column, groups);
    entry.labeling = { groups, categories: shown };
    named.set(entry.name, { column: column.key, before: shown, after: shown });
    return null;
  };
  /** An element the object holds that no longer follows its grouping: taken off from where it is held, or, the folder's own, kept. */
  const unfollowed = (entry, note) => {
    if ((entry.heldRef ?? null) !== null) Object.assign(entry, { ref: entry.heldRef, name: elementKey(entry.heldRef) });
    if (inPlace !== null && !inPlace.has(entry.name)) {
      entry.status = 'not-applied';
      entry.note = COPY_NOTES.folderOwnFollower(entry.ref, note);
    } else {
      entry.status = 'remove';
      entry.note = note;
      entry.replaces = inPlace?.get(entry.name).id ?? null;
    }
    return entry;
  };
  // A record that names a column by the session's name for it, which another column of the object has from now on,
  // would be read as computed by that one.
  for (const { result, decided: entries } of results) {
    const apart = result.recipe.inputs.filter(({ role, slot }) => slot === 'obs' && result.own?.[role] === undefined)
      .map(({ key, modality }) => shownColumn(key, modality ?? null)).map(key => ({ key, source: sessionColumn(key) }))
      .map(({ key, source }) => ({ key, after: source === null ? null : labels.rename.get(source) ?? source }))
      .find(({ key, after }) => after !== null && (names.get(key) ?? key) !== after);
    if (apart === undefined) continue;
    for (const entry of entries) {
      if (!['write', 'replace'].includes(entry.status) || entry.ref.slot !== 'uns') continue;
      if (STRUCTURES[entry.element.structure]?.follows !== 'labeling' && !NAMING_STRUCTURES.has(entry.element.structure)) continue;
      Object.assign(entry, { status: 'not-applied', note: COPY_NOTES.groupingName({ slot: 'obs', key: apart.after }, apart.key) });
    }
  }
  // A record that names a column of numbered clusters, and not their categories, is held to the clusters alone. One of
  // the clusters its own result made is by those it wrote.
  for (const { result, decided: entries } of results) {
    const by = result.recipe.inputs.filter(({ role, slot }) => slot === 'obs' && result.clusters?.[role] !== undefined)
      .map(({ role, key, modality }) => ({ column: shownColumn(key, modality ?? null), of: result.clusters[role].of }))
      .filter(({ column }) => !entries.some(({ ref }) => ref.slot === 'obs' && shownColumn(ref.key, ref.modality) === column));
    if (by.length === 0) continue;
    for (const entry of entries) {
      if (!FOLLOWED_STATUSES.has(entry.status) || !NAMING_STRUCTURES.has(entry.element.structure) || STRUCTURES[entry.element.structure].follows === 'labeling') continue;
      const heldAlready = entry.status === 'unchanged';
      const note = by.map(({ column, of }) => clusters[heldAlready ? 'held' : 'read'](column, of)).find(each => each !== null);
      if (note === undefined) continue;
      if (heldAlready) unfollowed(entry, note);
      else Object.assign(entry, { status: 'not-applied', note });
    }
  }
  /** The elements a result of the step holds to its labeling here: the record's labeling of them is not asked. */
  const examined = new Set();
  for (const { result, entry } of results.flatMap(each => each.decided.map(entry => ({ result: each.result, entry })))) {
    if (STRUCTURES[entry.element.structure]?.follows !== 'labeling' || !FOLLOWED_STATUSES.has(entry.status)) continue;
    const labeling = { ...entry.element.about, of: clustersOf(result, entry.element.about?.groups)?.of };
    if (typeof labeling.groups !== 'string' || !Array.isArray(labeling.categories)) {
      throw new ContractError('copy-labeling-unnamed', `The session's ${elementWords(entry.ref)} is by the categories of a labeling, and does not say which (its about's groups and categories).`);
    }
    const heldAlready = entry.status === 'unchanged';
    const own = entry.ref.modality === null ? ownOf(result, labeling.groups) : null;
    // By a field of the person's own, or by a column renamed since, and in the object already: held to what the
    // object's record says of it, below.
    if (heldAlready && (own !== null || entry.heldRef !== null)) continue;
    examined.add(entry.name);
    const note = (own === null ? await unfollowedNote(entry.ref, labeling, heldAlready, sessionColumn) : await ownUnfollowed(entry, result, labeling, own))
      ?? nameTable(entry.ref, labeling.labels, target.carried(result) !== null ? labeling.categories.map(String) : null, heldAlready);
    if (note === null) continue;
    if (heldAlready) {
      unfollowed(entry, note);
    } else {
      entry.status = 'not-applied';
      entry.note = note;
    }
  }
  // Every other element the object's record lists by a labeling, by the labeling the record keeps with it.
  const decidedByName = new Map(decided.map(entry => [entry.heldRef === null ? entry.name : elementKey(entry.heldRef), entry]));
  const held = [];
  for (const applied of computedApplied(target.cellucid)) {
    for (const follower of applied.follows) {
      const other = decidedByName.get(follower.key);
      if (examined.has(follower.key) || (other !== undefined && other.status !== 'not-applied' && other.status !== 'unchanged')) continue;
      const ref = elementOfKey(follower.key);
      if (ref === null || heldKey(target, ref) !== ref.key) continue;
      const note = await unfollowedNote(ref, follower, true, recordColumn) ?? nameTable(ref, follower.columns, other?.status === 'unchanged' && target.carried(applied) !== null ? other.element.about.categories.map(String) : null, true);
      if (note === null) continue;
      if (other?.status === 'unchanged') unfollowed(other, note);
      else held.push(unfollowed({ element: null, ref, name: follower.key, status: null, note: null, replaces: null }, note));
    }
  }
  return { followers: held.length === 0 ? null : { result: null, decided: held }, relabeled, tables };
}

/**
 * In a save into the folder that names categories anew in a column it may
 * write, the records and the `tables` (`followLabelings`') an earlier save
 * into it wrote of what was computed by that column are written again, naming
 * them so: each `unchanged` one the folder holds as that save wrote it, whose
 * values are here.
 */
function replaceRelabeled(results, { written }, { target, owned, labels, tables }) {
  if (labels.relabeled.size === 0) return;
  for (const { result, decided } of results) {
    for (const entry of decided) {
      const names = Object.values(written[entry.name] ?? {});
      if (entry.status !== 'unchanged' || entry.ref.slot !== 'uns' || !owned.has(entry.name) || target.carried(result) === null) continue;
      if (!tables.has(entry.name) && !names.some(({ lists: [now], after }) => after.some((name, place) => name !== now[place]))) continue;
      Object.assign(entry, { status: 'replace', note: REPLACED_IN_PLACE_NOTE, replaces: owned.get(entry.name).id });
    }
  }
}

/**
 * The name each field of the person's own that a written element calls by
 * the name it had at the run has now, as `columnNamesAfter` says a renamed
 * column's: what the elements computed by it are held to. None where another
 * column has the old name (`held`), or another of the names is by it already
 * (`names`): then nothing says which of the two a record means.
 *
 * @param {ReturnType<typeof decideComputed>} results
 * @param {ReadonlyMap<string, {field: Object, status: string}>} fields - `followLabelings`'
 * @param {{names: ReadonlyMap<string, string>, held: ReadonlySet<string>}} after - The renamed columns' names, and the
 *   obs columns the object holds once the apply is made
 * @returns {Map<string, string>}
 */
function ownNamesAfter(results, fields, { names, held }) {
  const own = new Map();
  for (const { result, decided } of results) {
    if (!decided.some(({ status }) => status === 'write' || status === 'replace')) continue;
    for (const [role, { field }] of Object.entries(result.own ?? {})) {
      const was = inputKeyOf(result, role);
      const now = fields.get(field);
      if (now === undefined || now.status === 'not-applied' || now.field.key === was) continue;
      if (!held.has(was) && !names.has(was) && !own.has(was)) own.set(was, now.field.key);
    }
  }
  return own;
}

/**
 * The elements a save into the folder removes: each one an earlier save
 * into it wrote of a computed result (`inPlaceOwned`, and
 * `uns['cellucid']['computed']` lists the key under the id both marks
 * name), that no result of the step holds, and whose result a step on the
 * path from the history's opening to this step mounted: the state removed
 * it. An opening that never mounted it removes nothing it did not see.
 *
 * @param {ReturnType<typeof decideComputed>} results
 * @param {CopyTarget} target
 * @param {ReturnType<typeof inPlaceOwned>} owned
 * @param {ReadonlySet<string>} mountedOnPath - The results mounted at any step of the path
 * @returns {Array<{ref: {slot: string, key: string, modality: string|null}, name: string, id: string}>}
 */
function removedInPlace(results, target, owned, mountedOnPath) {
  const held = new Set(results.flatMap(each => each.decided.map(entry => entry.name)));
  const recorded = computedApplied(target.cellucid);
  const removed = [];
  for (const [name, { id, element }] of owned) {
    if (held.has(name) || !recorded.some(entry => entry.id === id && entry.keys.includes(name)) || !mountedOnPath.has(id)) continue;
    removed.push({ ref: element, name, id });
  }
  return removed;
}

/**
 * The rows of the decided elements and of those removed, the elements
 * written, held and left, and what the object's record of computed results
 * becomes: each earlier entry with the keys it still holds (an element
 * replaced or removed leaves its entry, one the `follows` rule takes off the
 * object too; in a save into the folder, one the folder no longer holds
 * too: a replacing save stopped while it hid it), then what this apply
 * wrote. Each entry's `follows` keeps the labeling of every element of it
 * the object holds by one (`STRUCTURES[…].follows`), as the element's result
 * records it: what a later apply holds the element to, whether or not its
 * step mounts the result (`followLabelings`). A column renamed is named by
 * its name in the object once the apply is made (`names`), as the object
 * holds it: an obs column's key, the labeling an element follows (`groups`),
 * and the key scanpy names a record by its column (`movedGroupingKey`:
 * `dendrogram_<column>`, `<column>_sizes`), which the copy moves (one
 * moved onto a key another entry lists takes that key off it). A modality's
 * element names the modality's columns by their keys there
 * (`columnNameWithin`). A save into the folder moves no key.
 *
 * @param {ReturnType<typeof decideComputed>} results - With the record's followers `followLabelings` decided
 * @param {CopyTarget} target
 * @param {ReadonlyMap<string, string>} names - Each column name that names another column once the apply is made,
 *   to that name, as the page shows them (`columnNamesAfter`, `ownNamesAfter`)
 * @param {ReadonlyMap<string, string[]>} relabeled - By element, the categories one the object keeps is by from now on
 *   (`followLabelings`)
 * @param {ReturnType<typeof removedInPlace>|null} [removed] - A save into the folder's removals; null for a copy
 * @returns {{rows: object[], written: object[], present: object[], left: object[], record: string|null}}
 *   `written`: the elements written or replaced; `present`: those and the ones the object holds already
 *   (`unchanged`); `left`: the elements it does not write (not applied, taken off the object, or held under another
 *   name); `record`: the JSON text of
 *   `uns['cellucid']['computed']` once applied, or null when it stays as it is
 */
function computedRows(results, target, names, relabeled, removed = null) {
  const inPlace = removed !== null;
  const earlier = computedApplied(target.cellucid);
  const rows = [];
  const written = [];
  const present = [];
  const left = [];
  /** id -> {code, method, recipe, keys, tables, follows} of what this apply writes. */
  const wrote = new Map();
  /** What this apply takes off the object: an element the `follows` rule finds stale, and the folder's removals. */
  const dropped = new Set((removed ?? []).map(entry => entry.name));
  for (const { result, decided } of results) {
    const scoped = result?.recipe?.scope?.n ?? null;
    for (const { element, ref, name, status, note, heldRef, labeling = element?.about } of decided) {
      if (heldRef) left.push({ slot: element.slot, key: element.key, modality: element.modality ?? null });
      const onAxis = ELEMENT_SLOTS[ref.slot].axis !== null;
      rows.push({
        kind: COMPUTED_KIND, domain: 'computed', name, column: null, from: [],
        cells: onAxis && Number.isSafeInteger(scoped) ? scoped : null, status, note,
      });
      if (status === 'not-applied' || status === 'remove') {
        left.push(ref);
        if (status === 'remove') dropped.add(name);
        continue;
      }
      present.push(ref);
      if (status === 'unchanged') continue;
      written.push(ref);
      if (!wrote.has(result.id)) wrote.set(result.id, { code: target.carried(result), method: result.method, recipe: result.recipe, keys: [], tables: [], follows: [] });
      const entry = wrote.get(result.id);
      entry.keys.push(name);
      if (STRUCTURES[element.structure]?.encoding === 'dataframe') entry.tables.push(name);
      if (STRUCTURES[element.structure]?.follows === 'labeling') {
        // A table names its categories in columns of its own, which the result says (`labels`).
        const { labels } = element.about;
        const of = clustersOf(result, labeling.groups)?.of ?? null;
        entry.follows.push({
          key: name, groups: labeling.groups, categories: labeling.categories.map(String), ...(labels === undefined ? {} : { columns: [...labels] }), ...(of === null ? {} : { of }),
        });
      }
    }
  }
  for (const { name } of removed ?? []) {
    rows.push({ kind: COMPUTED_KIND, domain: 'computed', name, column: null, from: [], cells: null, status: 'remove', note: REMOVED_IN_PLACE_NOTE });
  }
  /** The new names of columns as the records of one `uns`, the object's or a modality's, name them. */
  const within = new Map([null, ...target.modalities ?? []].map(modality => [modality, columnNamesWithin(names, modality)]));
  /** A key as the object holds it once the apply's renames are made. */
  const renamedKey = name => {
    const element = elementOfKey(name);
    if (inPlace || element === null) return name;
    const columns = within.get(element.modality) ?? new Map();
    const to = element.slot === 'obs' ? columns.get(element.key) : element.slot === 'uns' ? movedGroupingKey(element.key, columns) : null;
    return to === undefined || to === null ? name : elementKey({ ...element, key: to });
  };
  /** A labeling an element follows, as the object names it once the apply is made. */
  const renamedFollower = follower => {
    const to = within.get(elementOfKey(follower.key)?.modality)?.get(follower.groups);
    return to === undefined ? follower : { ...follower, groups: to };
  };
  const renames = earlier.some(entry => entry.keys.some(name => renamedKey(name) !== name)
    || entry.follows.some(follower => renamedFollower(follower) !== follower));
  if (wrote.size === 0 && dropped.size === 0 && relabeled.size === 0 && !renames) return { rows, written, present, left, record: null };
  // The record: each earlier result with the keys it still holds, then what this apply wrote.
  const taken = new Set([...wrote.values()].flatMap(entry => entry.keys));
  // What an earlier save into the folder wrote and the folder no longer holds.
  const absent = new Set(inPlace ? (target.inPlace ?? []).filter(entry => entry.element === null).map(entry => entry.key) : []);
  const holds = name => !taken.has(name) && !dropped.has(name) && !absent.has(name);
  const entries = [];
  for (const entry of earlier) {
    const kept = entry.keys.filter(holds);
    const tables = entry.tables.filter(holds);
    const follows = entry.follows.filter(follower => holds(follower.key))
      .map(follower => ({ ...follower, categories: relabeled.get(follower.key) ?? follower.categories }));
    const again = wrote.get(entry.id);
    if (again !== undefined && again.code === entry.code) {
      entries.push({
        id: entry.id, code: entry.code, method: again.method, recipe: again.recipe,
        keys: [...kept, ...again.keys], tables: [...tables, ...again.tables], follows: [...follows, ...again.follows],
      });
      wrote.delete(entry.id);
    } else if (kept.length > 0) {
      entries.push({ ...entry, keys: kept, tables, follows });
    }
  }
  for (const [id, entry] of wrote) entries.push({ id, ...entry });
  // A key moved onto another the record lists replaces it there, as the copy writes it.
  const movedOnto = new Set(entries.flatMap(entry => entry.keys.filter(name => renamedKey(name) !== name).map(renamedKey)));
  const record = entries.map(entry => {
    const kept = entry.keys.filter(name => renamedKey(name) !== name || !movedOnto.has(name));
    return {
      ...entry,
      keys: kept.map(renamedKey),
      tables: entry.tables.filter(name => kept.includes(name)).map(renamedKey),
      follows: entry.follows.filter(follower => kept.includes(follower.key)).map(follower => ({ ...renamedFollower(follower), key: renamedKey(follower.key) })),
    };
  }).filter(entry => entry.keys.length > 0);
  record.forEach((entry, index) => validateRecord('AppliedComputed', entry, `computed[${index}]`));
  return { rows, written, present, left, record: JSON.stringify(record) };
}

// ---------------------------------------------------------------------------
// Analysis results: Marker genes as scanpy keeps them, Enrichment as a table

/**
 * The analysis results earlier applies and copies wrote into a dataset's
 * `uns` (`uns['cellucid']['analyses']`, JSON text: a list of the model's
 * `AppliedAnalysis`), oldest first.
 *
 * @param {Object|null} record - `uns['cellucid']` as plain values
 * @returns {Array<{kind: string, key: string, provenance: Object}>} Each `provenance` the model's `AnalysisProvenance`
 */
export function analysesApplied(record) {
  return appliedRecords(record, ANALYSES_KEY, 'AppliedAnalysis');
}

/**
 * The results of an `analysis` value that an apply writes, in its order: the
 * docked panel's by the table's (`ANALYSIS_RECORDS`), then each window's,
 * window 1 first.
 *
 * @param {unknown} value - The step's `analysis` value
 * @returns {unknown[]} Each result as the value holds it (an envelope, or the record of one left out)
 */
function writtenResultsOf(value) {
  const docked = Object.values(value?.docked?.modes ?? {}).map(mode => mode?.result);
  const windows = (value?.windows ?? []).map(window => window?.result);
  return [...[...ANALYSIS_RECORDS.keys()].flatMap(kind => docked.filter(result => result?.kind === kind)), ...windows.filter(result => ANALYSIS_RECORDS.has(result?.kind))];
}

/** Whether two `uns` values a copy writes are the same: equal text, numbers and booleans, typed arrays of one kind of number holding the same values (NaN as NaN, at any width: `sameArray`), the same keys. */
function sameUnsValue(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  }
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return sameArray(a, b);
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameUnsValue(item, b[i]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameUnsValue(a[key], b[key]));
}

/**
 * The first group of a record none of its tables can name, or null: a field
 * of a record array takes any text, but none twice, and never none. An
 * enrichment names its groups in its rows, which take any.
 */
function namelessGroup(record) {
  const groups = record.names?.$records.fields.map(field => field.name) ?? [];
  return groups.find((group, at) => group === '' || groups.indexOf(group) !== at) ?? null;
}

/**
 * The first group of a record whose shares (`pts`, `pts_rest`) no file can
 * hold, or null: a group is a column of theirs, which is a path
 * (`write/names.js`), and there is no other form scanpy finds them in. The
 * record is written without them then, as scanpy writes it without
 * `pts=True`. A gene the var names name twice (10x symbols) is written as
 * scanpy writes it: under its var name, in `names` and in `pts`' index each
 * time.
 */
function groupOfNoColumn(record) {
  const groups = record.pts?.$frame.columns.map(column => column.name) ?? [];
  const columns = portableColumnNames(groups);
  return groups.find((group, at) => group !== columns[at]) ?? null;
}

/**
 * The values a result was computed from (its `ValuesRecord`,
 * `data/expression-words.js`) as its record's provenance says them (the
 * model's `AnalysisValues`); null for the values as stored, those of a
 * matrix of proteins normalized by dsb among them.
 */
function valuesRead(record) {
  if (record === null || record.target?.rule === 'dsb') return null;
  const { normalize, log1p, target, field } = record;
  return { normalize, log1p, target: target === null ? null : { ...target }, totals: field };
}

/**
 * What the column an analysis's groups are of and those groups are called
 * once the apply is made: the result keeps the column, its categories as the
 * dataset named them at the run and the place of each group among them
 * (`shared/analysis-records.js` `GroupedBy`). A field of the person's own names
 * them by those places while it says of every cell what it said then (its
 * `values`); one changed since, a field the apply does not write, and small
 * groups pooled keep the names the result has.
 *
 * @param {import('../../analysis/shared/analysis-records.js').GroupedBy} grouped
 * @param {{rename: ReadonlyMap<string, string>, sourceOf: (key: string) => string|null, nObs: number,
 *   columnNames: Awaited<ReturnType<typeof groupingCategoriesOf>>['columnNames'],
 *   fields: ReadonlyMap<string, {field: Object, status: string}>}} after - `rename`: the columns the apply renames;
 *   `sourceOf`: the column the object holds that the session calls so
 * @returns {Promise<{groupby: string, groupNames: string[]}>}
 */
async function groupNamesOf({ groupBy, grouping: { columns: [column], categories }, names, places }, { rename, sourceOf, nObs, columnNames, fields }) {
  const placed = named => names.map((name, group) => named[places[group]] ?? name);
  if (column.user !== undefined) {
    const now = fields.get(column.user);
    if (now === undefined || now.status === 'not-applied' || now.field.kind !== 'category') return { groupby: groupBy, groupNames: names };
    const { values } = await readOwn(ownLabelsHeld(now.field), { digest: null, n: nObs, originals: null });
    return { groupby: now.field.key, groupNames: values === column.values ? placed(now.field.categories.map(categoryLabelText)) : names };
  }
  const { key } = presentedRef({ slot: 'obs', key: column.key, modality: column.modality });
  const source = sourceOf(key);
  const of = source === null ? null : await columnNames(source);
  const after = of === null ? new Map() : categoryNamesAfter(categories, of);
  return { groupby: source === null ? key : rename.get(source) ?? source, groupNames: placed(categories.map(name => after.get(name) ?? name)) };
}

/**
 * The numbered clusters an analysis's groups are, where a computation wrote
 * the column (`Grouping`'s `of`); null for a column of names.
 *
 * @param {import('../../analysis/shared/analysis-records.js').GroupedBy} grouped
 * @returns {{groups: string, of: string}|null} `groups`: the column as the page shows it
 */
function clustersGrouped({ grouping: { columns: [{ key, modality, of }] } }) {
  return typeof of === 'string' ? { groups: shownColumn(key, modality), of } : null;
}

/**
 * One `analysis-result` row a Marker genes and an Enrichment result of the
 * step, each written as its record (`shared/analysis-records.js`): under
 * `rank_genes_groups` or `enrichment`, the next under
 * `rank_genes_groups_2`, …, each the first key the object holds as Cellucid's (`uns['cellucid']['analyses']`
 * lists it) or does not hold, letter case folded; a key the object holds of
 * its own is passed over, never written. Its row is `write`, `unchanged`
 * (the object's record there holds the same values: compared, not hashed),
 * `replace` (other values, with `overwrite`) or `not-applied`: other values
 * without it, a result the session left out or of another layout, a group of
 * no name of its own. A record of a group no file has a column for is written
 * without its shares, and its note says so (`groupOfNoColumn`).
 * Its `cells` are the cells it was computed on, an enrichment's those of the
 * result it read. Its note says them when they
 * are not every cell of the object, the values it was tested on when they
 * are not those its matrix stores, and what its fold changes are made of where
 * nothing in the object says it (`foldChangeNote`). Its `params.groupby` names the column
 * and its groups as the object holds them once the apply is made
 * (`groupNamesOf`; an enrichment of gene programs, each program as its table's column is called there), and the record the object holds is compared as the copy leaves it. One whose
 * groups are numbered clusters is written only beside those (`clustersAfter`), and its entry in
 * `uns['cellucid']['analyses']` says which they are: the apply that writes others over them takes it off the object
 * (`remove`). In a save into the folder (`inPlace`) a
 * key is the folder's own unless an earlier save into it wrote it, and one
 * that did is replaced whatever `overwrite` says.
 *
 * @param {unknown} value - The step's `analysis` value
 * @param {CopyTarget} target
 * @param {{overwrite: boolean, taken: Iterable<string>, inPlace?: ReturnType<typeof inPlaceOwned>|null,
 *   heldNames: import('../../../data/anndata/grouping-names.js').GroupingNames,
 *   clusters: ReturnType<typeof clustersAfter>,
 *   namesOf: (grouped: import('../../analysis/shared/analysis-records.js').GroupedBy|import('../../analysis/shared/analysis-records.js').TableOfGroups)
 *     => Promise<{groupby?: string, groupNames: string[]}>}} options -
 *   `taken`: `uns` keys the rest of the copy writes; `heldNames`: what the object's own records call columns and
 *   categories once the apply is made; `namesOf`: what a result's column and groups are called there
 * @returns {Promise<{rows: object[], uns: Record<string, unknown>, record: string|null}>}
 */
async function planAnalyses(value, target, { overwrite, taken, inPlace = null, heldNames, clusters, namesOf }) {
  const earlier = analysesApplied(target.cellucid);
  const listed = new Map(earlier.map(entry => [entry.key, entry]));
  const stored = target.keysOf({ slot: 'uns', modality: null });
  const ours = key => (inPlace === null ? listed.has(key) : listed.has(key) && inPlace.has(`uns/${key}`));
  const own = new Set(stored.filter(key => !ours(key)).map(folderKey));
  const used = new Set([...taken].map(folderKey));
  const rows = [];
  const uns = {};
  const wrote = new Map();
  /** By key, the clusters of each result the object holds already, as the step says them. */
  const same = new Map();
  const nextKey = first => {
    for (let number = 1; ; number++) {
      const key = number === 1 ? first : `${first}_${number}`;
      if (own.has(folderKey(key)) || used.has(folderKey(key))) continue;
      used.add(folderKey(key));
      return key;
    }
  };
  for (const envelope of writtenResultsOf(value)) {
    const { kind } = envelope;
    const { title, key: first, computedOn: computedOnOf, groupedBy, recordOf } = ANALYSIS_RECORDS.get(kind);
    const row = (name, status, note = null, cells = null) => ({
      kind: ANALYSIS_RESULT_KIND, domain: 'analysis', name: `uns/${name}`, column: null, from: [], cells, status, note,
    });
    if (isLeftOutResult(envelope)) {
      rows.push(row(first, 'not-applied', COPY_NOTES.leftOutAnalysis(title)));
      continue;
    }
    let result;
    try {
      result = readResultEnvelope(envelope, kind);
    } catch {
      rows.push(row(first, 'not-applied', COPY_NOTES.unreadAnalysis(title)));
      continue;
    }
    const { cells, geneSample, matrix, modality, values, foldChange, mapped } = computedOnOf(result);
    const grouped = groupedBy(result);
    // The programs an enrichment is of are columns of a table, not clusters of a column.
    const read = grouped === null || 'result' in grouped ? null : clustersGrouped(grouped);
    const others = read === null ? null : clusters.read(read.groups, read.of);
    if (others !== null) {
      rows.push(row(first, 'not-applied', others, cells));
      continue;
    }
    const called = grouped === null ? null : await namesOf(grouped);
    const record = await recordOf(result, { idOf: target.geneIdOf(mapped), ...called });
    const numbered = read === null ? {} : { clusters: { groups: called.groupby, of: read.of } };
    const nameless = namelessGroup(record);
    if (nameless !== null) {
      rows.push(row(first, 'not-applied', COPY_NOTES.namelessGroup(nameless), cells));
      continue;
    }
    const unnamed = groupOfNoColumn(record);
    if (unnamed !== null) {
      delete record.pts;
      delete record.pts_rest;
    }
    const noted = (...notes) => [...notes, unnamed === null ? null : COPY_NOTES.sharesLeftOut(unnamed)].filter(note => note !== null).join(' ') || null;
    // Every value it writes as `write/changes.js` takes it: a record that would fail there is a defect here.
    requireUnsValue(record, `uns['${first}']`);
    const key = nextKey(first);
    const cellsOpen = envelope.provenance.cells;
    const provenance = {
      cells,
      scope: cellsOpen === null || cellsOpen.open === cellsOpen.of ? null : cellsOpen.digest,
      gene_sample: geneSample,
      matrix,
      modality,
      values: valuesRead(values),
      fold_change: foldChange === null ? null : { mode: foldChange.mode, base: foldChange.base, by: foldChange.by },
    };
    const computedOn = noted(cells === target.nObs ? null : COPY_NOTES.computedOn(cells, target.nObs, geneSample),
      COPY_NOTES.testedOn(provenance), COPY_NOTES.foldChange(provenance));
    const write = (status, note) => {
      uns[key] = record;
      wrote.set(key, { kind, key, code: envelope.provenance.code, provenance, ...numbered });
      rows.push(row(key, status, note, cells));
    };
    if (!ours(key)) write('write', computedOn);
    else if (sameUnsValue(renamedGrouping(await target.analysisRecord(key), heldNames), record)) {
      same.set(key, numbered);
      rows.push(row(key, 'unchanged', computedOn, cells));
    }
    else if (inPlace !== null) write('replace', noted(REPLACED_IN_PLACE_NOTE));
    else if (overwrite) write('replace', noted(COPY_NOTES.replacedAnalysis));
    else rows.push(row(key, 'not-applied', COPY_NOTES.ownedAnalysis(key), cells));
  }
  // What the object holds from an earlier apply, by clusters this one writes others over.
  const left = new Set();
  let changed = false;
  /** An entry of the object's record with the clusters it is of as the apply leaves them. */
  const by = ({ clusters: was, ...entry }, { clusters: now }) => {
    changed ||= was?.groups !== now?.groups || was?.of !== now?.of;
    return { ...entry, ...(now === undefined ? {} : { clusters: now }) };
  };
  const kept = earlier.map(entry => {
    if (wrote.has(entry.key)) return wrote.get(entry.key);
    if (same.has(entry.key)) return by(entry, same.get(entry.key));
    if (entry.clusters === undefined) return entry;
    const note = stored.includes(entry.key) ? clusters.held(entry.clusters.groups, entry.clusters.of) : null;
    const name = { kind: ANALYSIS_RESULT_KIND, domain: 'analysis', name: `uns/${entry.key}`, column: null, from: [], cells: null };
    if (note !== null && !ours(entry.key)) rows.push({ ...name, status: 'not-applied', note: COPY_NOTES.folderOwnFollower({ slot: 'uns', key: entry.key }, note) });
    else if (note !== null) {
      rows.push({ ...name, status: 'remove', note });
      uns[entry.key] = null;
      left.add(entry.key);
    }
    return by(entry, { clusters: { ...entry.clusters, groups: heldNames.columns.get(entry.clusters.groups) ?? entry.clusters.groups } });
  }).filter(entry => !left.has(entry.key));
  if (wrote.size === 0 && left.size === 0 && !changed) return { rows, uns, record: null };
  const entries = [...kept, ...[...wrote.values()].filter(entry => !listed.has(entry.key))];
  entries.forEach((entry, index) => validateRecord('AppliedAnalysis', entry, `analyses[${index}]`));
  return { rows, uns, record: JSON.stringify(entries) };
}

// ---------------------------------------------------------------------------
// Labels: renamed columns and categories

function labelRow(kind, name, status, extra = {}) {
  return { kind, domain: 'field-overlays', name, column: null, from: [], cells: null, status, note: null, ...extra };
}

/** A column's categories (a categorical's, a text column's values in order), or null for numbers. */
function labelsOf(column) {
  if (column.kind === 'categorical') return column.categories;
  if (column.kind === 'strings') {
    const seen = new Set();
    const out = [];
    for (const value of column.values) if (value !== null && !seen.has(value)) { seen.add(value); out.push(value); }
    return out;
  }
  return null;
}

function countOf(column, category) {
  const id = categoryLabelText(category);
  let count = 0;
  if (column.kind === 'categorical') {
    const index = column.categories.findIndex(each => categoryLabelText(each) === id);
    if (index < 0) return 0;
    for (let i = 0; i < column.codes.length; i++) if (column.codes[i] === index) count++;
    return count;
  }
  for (const value of column.values) if (value !== null && categoryLabelText(value) === id) count++;
  return count;
}

/**
 * A categorical with categories renamed (merged where two read alike, in the
 * place of the first), as a copy writes it, and for each category after the
 * place of the first category before it was made from (its colors follow it).
 */
function renamedCategorical(column, renames) {
  const labels = [...column.categories];
  for (const [category, name] of renames) {
    const id = categoryLabelText(category);
    column.categories.forEach((value, index) => { if (categoryLabelText(value) === id) labels[index] = name; });
  }
  const merged = [];
  const sources = [];
  const position = new Map();
  const remap = new Int32Array(labels.length);
  labels.forEach((label, index) => {
    const id = categoryLabelText(label);
    if (!position.has(id)) {
      position.set(id, merged.length);
      merged.push(label);
      sources.push(index);
    }
    remap[index] = position.get(id);
  });
  const codes = codeArray(merged.length, column.codes.length);
  for (let i = 0; i < codes.length; i++) codes[i] = column.codes[i] < 0 ? -1 : remap[column.codes[i]];
  // `labels`: the categories after as labels (a number stays one), as the viewer shows them.
  return { column: { kind: 'categorical', codes, categories: merged.map(categoryLabelText), ordered: column.ordered === true }, sources, labels: merged };
}

/** A text column with the values each rename names replaced. */
function renamedText(column, renames) {
  const values = column.values.slice();
  for (const [category, name] of renames) {
    const id = categoryLabelText(category);
    for (let i = 0; i < values.length; i++) if (values[i] !== null && categoryLabelText(values[i]) === id) values[i] = categoryLabelText(name);
  }
  return { kind: 'strings', values };
}

/**
 * How a step's names read in the object the apply meets (`names-held.js`):
 * its columns, by the history's own names, and what each column's categories
 * are read by. A modality's column is named as the page shows it.
 *
 * @typedef {Object} SessionNames
 * @property {import('../names-held.js').NamesRead} columns
 * @property {(column: string, categories: string[], names: string[]) => import('../names-held.js').NamesRead} categories -
 *   Of a column as the object calls it, its categories and the names of them the step uses
 * @property {(apply: number, column: string) => boolean} onLine - Whether an earlier apply's step (its index) and this
 *   one are on one line of the history, which knows the column
 * @property {(column: string) => boolean} relabeled - Whether an apply on that line renamed categories of the column
 * @property {(apply: number) => boolean} line - Whether an earlier apply's step and this one are on one line of one history
 * @property {ReadonlySet<string>} unapplied - The session's computed columns the apply does not write and the object
 *   does not hold: a name of one is of no column of the object
 */

/**
 * @param {Object} step
 * @param {Object} step.overlays - The step's `field-overlays` value
 * @param {ReadonlyArray<string>} step.used - The obs columns its state uses, by the history's names
 * @param {{history: {id: string}, live: object, branch: string, step: string}} step.choice
 * @param {ReturnType<typeof decideComputed>} step.decided
 * @param {{obsColumns: string[], cellucid: Object|null}} object - With the computed columns the apply writes
 * @param {ReadonlyArray<import('../names-held.js').Applied>} applied - Every earlier apply, oldest first
 * @returns {SessionNames}
 */
function sessionNames({ overlays, used, choice, decided }, { obsColumns, cellucid }, applied) {
  const history = choice.history.id;
  const own = decided.flatMap(each => each.decided).filter(entry => entry.ref.slot === 'obs');
  const shown = ({ key, modality }) => shownColumn(key, modality);
  const brought = new Set(own.filter(entry => entry.status === 'write' || entry.status === 'replace').map(entry => shown(entry.ref)));
  const names = new Set([
    ...used,
    ...overlays.renamedFields.filter(entry => entry.source === 'obs').map(entry => entry.key),
    ...overlays.renamedCategories.filter(entry => entry.source === 'obs').map(entry => entry.field),
  ]);
  const columns = readNames(obsColumns, applied, { history, names: [...names], shown: true, brought });
  // A computed column of the object the step does not mount is none the step says anything of.
  const mounted = new Set(own.filter(entry => entry.status === 'unchanged').map(entry => shown(entry.heldRef ?? entry.ref)));
  const computed = new Set(computedApplied(cellucid).flatMap(entry => entry.keys).map(elementOfKey).filter(element => element?.slot === 'obs').map(shown));
  const known = column => mounted.has(column) || !computed.has(column);
  const { live, step, branch } = choice;
  const sameLine = apply => {
    const record = applied[apply];
    if (record.history !== history) return false;
    // A step the history no longer has: by its branch.
    if (!live.steps.has(record.step)) return record.branch === branch;
    return isOnPath(live, record.step, step) || isOnPath(live, step, record.step);
  };
  const { times } = namesOverTime(obsColumns, applied);
  const relabeled = new Set();
  applied.forEach(({ renamed }, apply) => {
    if (!sameLine(apply)) return;
    for (const { kind, column } of renamed) {
      const place = kind === 'category' ? times[applied.length - 1 - apply].get(column) : undefined;
      if (place !== undefined) relabeled.add(obsColumns[place]);
    }
  });
  return {
    columns,
    categories: (column, categories, used) => readNames(categories, brought.has(column) ? [] : applied, { history, names: used, column, shown: true }),
    onLine: (apply, column) => known(column) && sameLine(apply),
    line: sameLine,
    relabeled: column => !brought.has(column) && relabeled.has(column),
    unapplied: new Set(own.filter(entry => entry.status === 'not-applied').map(entry => shown(entry.ref))),
  };
}

/**
 * The renames and deletions of a `field-overlays` value as rows against the
 * dataset's obs, each name read as `names-held.js` says: a rename of what an
 * earlier apply renamed is of what it is called now, and a name the person
 * took back since is given back (its row after the step's own). A modality's
 * column renamed stays its modality's (`shownRename`). A save into
 * the folder (`inPlace`) renames no column, and relabels only a column it may
 * write (`inPlace.relabels`: one this save writes, or an earlier save into
 * the folder wrote); every other is not applied, saying a copy does it.
 *
 * @param {Object} overlays
 * @param {CopyTarget} target
 * @param {SessionNames} session
 * @param {(column: string) => string[]} uns - The keys of the `uns` records, the object's and the step's results', that
 *   may name a column's categories
 * @param {{relabels: (column: string) => boolean}|null} [inPlace]
 */
async function planLabels(overlays, target, session, uns, inPlace = null) {
  const present = target.obsColumns;
  /** Why a name of the history's reads as no column of the object (`among`: the ones it may be). */
  const unread = (key, { among }) => {
    if (session.unapplied.has(key)) return COPY_NOTES.unappliedColumn(key);
    return among.length > 0 ? COPY_NOTES.severalColumns(key, among.map(at => present[at])) : COPY_NOTES.absentColumn(key);
  };
  /** What the page shows the column the history calls `key` as once it is renamed `name`. */
  const called = (key, name) => {
    const { place } = session.columns.at(key);
    return shownRename(target, place === null ? key : present[place], name);
  };
  const rows = [];
  const rename = new Map();
  const renamed = [];

  // Columns: every applicable rename at once (two swapped names apply).
  const asked = overlays.renamedFields.filter(entry => entry.source === 'obs' && entry.name !== entry.key && !session.unapplied.has(entry.key));
  const columns = planNames(present, session.columns, asked.map(({ key, name }) => ({ from: key, to: called(key, name) })), {
    merges: false, onLine: (apply, place) => session.onLine(apply, present[place]), locked: inPlace !== null,
  });
  /** The row of a planned column name, the history's own name of it `key`; none where another says the same. */
  const columnRow = ({ place, among, name, status }, key) => {
    const row = (state, from, note = null) => rows.push(labelRow('column-renamed', name, state, { from: [from], note }));
    if (status === 'write') {
      rename.set(present[place], name);
      renamed.push({ kind: 'column', column: null, from: present[place], to: name });
      row('write', present[place], COPY_NOTES.renamedColumn);
    } else if (status === 'unchanged') row('unchanged', key);
    else if (status === 'taken') row('not-applied', key, COPY_NOTES.takenColumn(name));
    else if (status === 'locked') row('not-applied', key, COPY_NOTES.inPlaceRename(present[place]));
    else if (status !== 'said') row('not-applied', key, unread(key, { among }));
  };
  for (const entry of overlays.renamedFields) {
    const { source, key, name } = entry;
    if (source === 'var') rows.push(labelRow('column-renamed', name, 'not-applied', { from: [key], note: COPY_NOTES.geneName }));
    else if (name === key) continue;
    else if (session.unapplied.has(key)) rows.push(labelRow('column-renamed', name, 'not-applied', { from: [key], note: COPY_NOTES.unappliedColumn(key) }));
    else columnRow(columns.entries[asked.indexOf(entry)], key);
  }
  for (const planned of columns.back) columnRow(planned, present[planned.place]);

  // Categories, in the column each is in once the columns are renamed.
  const ofField = new Map();
  for (const entry of overlays.renamedCategories) {
    if (entry.source !== 'obs') continue;
    const at = session.columns.at(entry.field);
    ofField.set(entry, session.unapplied.has(entry.field) || at.place !== null || at.among.length > 0 ? at : session.columns.ever(entry.field));
  }
  /** By the column's name in the object: its categories as they are, and what the step makes of them. */
  const relabeling = new Map();
  const relabelingOf = async (before, entries) => {
    const column = await target.column(before);
    const labels = column === null ? null : labelsOf(column);
    if (labels === null) return null;
    const now = labels.map(categoryLabelText);
    const renames = entries.map(({ category, name }) => ({ from: categoryLabelText(category), to: categoryLabelText(name) }));
    const read = session.categories(before, now, renames.map(({ from }) => from));
    const plan = planNames(now, read, renames, {
      merges: true, onLine: apply => session.onLine(apply, before), locked: inPlace !== null && !inPlace.relabels(before),
    });
    return { column, before, labels, now, read, entries, plan, after: rename.get(before) ?? before };
  };
  /** The row of a planned category name, the history's own name of it `category`; none where another says the same. */
  const categoryRow = ({ column, before, now, read, plan, after }, planned, category, shared) => {
    const { place, name, status, among, held } = planned;
    const merged = status === 'write' ? plan.joined.has(name)
      : shared || (status === 'unchanged' && (plan.joined.has(name) || read.called(place).some(names => names.length > 1)))
        || (status === 'locked' && plan.after.includes(name));
    const kind = merged ? 'categories-merged' : 'categories-renamed';
    const row = (state, extra) => rows.push(labelRow(kind, name, state, { column: after, from: [category], ...extra }));
    if (status === 'write') {
      // As a record of scanpy's that keeps a group's name as a key is named after it (`data/anndata/grouping-names.js`).
      const key = plan.joined.size > 0 ? name : portableNames(plan.after, new Set())[place];
      row('write', { from: [now[place]], cells: countOf(column, now[place]), note: key === name ? null : COPY_NOTES.unheldKey(name, key, uns(before)) });
    }
    else if (status === 'unchanged') row('unchanged');
    else if (status === 'locked') row('not-applied', { note: COPY_NOTES.inPlaceRelabel(after) });
    else if (status === 'absent') row('not-applied', { note: COPY_NOTES.noCategory(after, category) });
    else if (status === 'several') row('not-applied', { note: COPY_NOTES.severalCategories(after, category, among.map(at => now[at])) });
    else if (status === 'together') row('not-applied', { note: COPY_NOTES.categoriesTogether(after, held) });
    else if (status === 'taken') row('not-applied', { note: COPY_NOTES.takenCategory(after, category, name) });
  };
  for (const entry of overlays.renamedCategories) {
    const { source, field, category, name } = entry;
    const extra = { column: field, from: [categoryLabelText(category)] };
    if (source === 'var') {
      rows.push(labelRow('categories-renamed', categoryLabelText(name), 'not-applied', { ...extra, note: COPY_NOTES.geneCategory }));
      continue;
    }
    const { place } = ofField.get(entry);
    if (session.unapplied.has(field) || place === null) {
      rows.push(labelRow('categories-renamed', categoryLabelText(name), 'not-applied', { ...extra, note: unread(field, ofField.get(entry)) }));
      continue;
    }
    const before = present[place];
    if (!relabeling.has(before)) relabeling.set(before, await relabelingOf(before, overlays.renamedCategories.filter(other => ofField.get(other)?.place === place && !session.unapplied.has(other.field))));
    const of = relabeling.get(before);
    if (of === null) {
      const after = rename.get(before) ?? before;
      rows.push(labelRow('categories-renamed', categoryLabelText(name), 'not-applied', { ...extra, column: after, note: COPY_NOTES.numbers(after) }));
      continue;
    }
    const shared = of.entries.filter(other => categoryLabelText(other.name) === categoryLabelText(name)).length > 1;
    categoryRow(of, of.plan.entries[of.entries.indexOf(entry)], categoryLabelText(category), shared);
  }
  for (const before of present) {
    if (!relabeling.has(before) && session.relabeled(before)) relabeling.set(before, await relabelingOf(before, []));
    const of = relabeling.get(before) ?? null;
    if (of !== null) for (const planned of of.plan.back) categoryRow(of, planned, of.now[planned.place], false);
  }

  const replaced = new Map();
  // Each relabeled categorical's count of categories before, its first
  // category before a category after, and its categories after as labels
  // (a text column has none).
  const relabels = new Map();
  // What each relabeled column's categories are called after, by their places before; none where two become one.
  const relabeled = new Map();
  for (const [before, of] of relabeling) {
    if (of === null) continue;
    const { column, labels, now, entries, plan, after: columnAfter } = of;
    const changed = now.flatMap((name, place) => (plan.after[place] === name ? [] : [place]));
    if (changed.length === 0) continue;
    // Each as the step holds it: a number stays one.
    const labelOf = name => entries.find(entry => categoryLabelText(entry.name) === name)?.name ?? name;
    const renames = changed.map(place => [labels[place], labelOf(plan.after[place])]);
    // The renames of one apply are made at once; one that others are made one with is listed too, as itself.
    now.forEach((name, place) => {
      const to = plan.after[place];
      if (to !== name || plan.joined.has(name)) renamed.push({ kind: 'category', column: columnAfter, from: name, to });
    });
    relabeled.set(before, plan.joined.size > 0 ? [] : plan.after);
    if (column.kind === 'categorical') {
      const made = renamedCategorical(column, renames);
      replaced.set(before, made.column);
      relabels.set(before, { before: column.categories.length, sources: made.sources, categories: made.labels });
    } else {
      replaced.set(before, renamedText(column, renames));
    }
  }
  const ordered = [
    ...(overlays.categoryOrders ?? []).map(entry => [entry.field, entry.categories]),
    ...overlays.userFields.filter(item => item.order !== undefined && item.deleted === false).map(item => [item.key, item.order]),
  ];
  for (const [field, listed] of ordered) rows.push(labelRow('categories-ordered', field, 'not-applied', { from: listed.map(categoryLabelText), note: COPY_NOTES.order }));
  for (const entry of overlays.deletedFields) rows.push(labelRow('field-deleted', entry.key, 'not-applied', { note: COPY_NOTES.deletion }));
  return { rows, rename, replaced, relabels, relabeled, renamed };
}

/**
 * The computed tables of the cells whose columns the page offers as fields
 * (a frame of `obsm`), with what the step calls them: each `asked` name, a
 * rename of the `field-overlays` value, by the place of its column; and that
 * value without them, which names columns of `obs`. A key an obs column of
 * the object has is that column's.
 *
 * @param {Object} overlays
 * @param {ReturnType<typeof decideComputed>} results
 * @param {ReadonlyArray<string>} obsColumns
 * @returns {{tables: Array<{key: string, result: string, columns: string[], entry: Object, together: Array<Object>,
 *   asked: Array<{from: string, name: string, place: number}>}>, overlays: Object}} `result`: the id of the computed
 *   result it is of; `together`: every element of that result that has the same columns, itself among them (the genes' scores of the programs whose usages it holds)
 */
function namedTables(overlays, results, obsColumns) {
  const isFrame = ({ element }) => STRUCTURES[element.structure]?.form === 'frame' && Array.isArray(element.about?.columns);
  const tables = results.flatMap(({ result, decided }) => decided.filter(entry => entry.ref.slot === 'obsm' && isFrame(entry)).map(entry => {
    const columns = entry.element.about.columns.map(String);
    return {
      key: presentedRef(entry.ref).key, result: result.id, columns, entry, asked: [],
      together: decided.filter(other => isFrame(other) && sameArray(other.element.about.columns.map(String), columns)),
    };
  }));
  const at = new Map(tables.flatMap(table => table.columns.map((column, place) => [obsmColumnKey(table.key, column), { table, place }])));
  for (const column of obsColumns) at.delete(column);
  const renamedFields = overlays.renamedFields.filter(({ source, key, name }) => {
    const found = source === 'obs' ? at.get(key) : undefined;
    found?.table.asked.push({ from: key, name, place: found.place });
    return found === undefined;
  });
  return { tables, overlays: { ...overlays, renamedFields } };
}

/**
 * The names a step gives the columns of its computed tables (`namedTables`)
 * as rows, and the names the tables have once the apply is made: in every
 * table of a result alike, by the places of its columns. A table the apply
 * writes has the names of the step. One the object holds of the same result
 * keeps the ones it has (a person may have named a column there) but for
 * those the step says, and for one an earlier apply on the step's line gave
 * that the person took back since (`names-held.js`). A name no file holds as
 * a column's is written as one it does. A save into the folder (`inPlace`)
 * names the columns of a table an earlier save into it wrote, and of no other.
 *
 * @param {ReturnType<typeof namedTables>['tables']} tables
 * @param {{target: CopyTarget, applied: ReadonlyArray<import('../names-held.js').Applied>, history: string,
 *   line: SessionNames['line'], inPlace: ReturnType<typeof inPlaceOwned>|null}} of
 * @returns {{rows: Object[], renamed: Array<{kind: string, column: null, from: string, to: string}>, columns: Map<string, string[]>,
 *   names: Map<string, Map<string, string>>, held: Record<string, import('../../../data/anndata/grouping-names.js').CategoryNames>}}
 *   `renamed`: what the apply calls otherwise, as `Provenance` keeps it; `columns`: by element, the names a table is
 *   written with, where they are not the run's or not the object's; `names`: by the computed result a table is of, each
 *   of its columns by its name at the run, to its name once the apply is made; `held`: what the object's own records
 *   that name the columns of a table it holds are to call them (`GROUPINGS`), where this apply names one anew
 */
function planTableColumns(tables, { target, applied, history, line, inPlace }) {
  const rows = [];
  const renamed = [];
  const columnsAfter = new Map();
  const names = new Map();
  const heldNames = {};
  for (const { key, result, columns, entry, together, asked } of tables) {
    const { ref } = entry;
    const refuse = note => { for (const { from, name } of asked) rows.push(labelRow('column-renamed', name, 'not-applied', { from: [from], note })); };
    if (entry.status !== 'unchanged' && !['write', 'replace'].includes(entry.status)) {
      refuse(COPY_NOTES.unappliedTable(ref));
      continue;
    }
    const already = entry.status === 'unchanged';
    const held = already ? target.columnsOf(ref) : columns;
    if (held === null || held.length !== columns.length) {
      refuse(COPY_NOTES.otherTableColumns(ref));
      continue;
    }
    const nameOf = shown => obsmColumnName({ key: shown, obsm: { key, column: '' } });
    const fieldOf = name => obsmColumnKey(key, name);
    // The step's names as a file holds them, no two alike.
    const said = new Map(asked.map(({ name, place }) => [place, nameOf(obsmColumnRenamed({ obsm: { key } }, name))]));
    const portable = portableNames(columns.map((column, place) => said.get(place) ?? column), new Set([folderKey(DEFAULT_FRAME_INDEX)]));
    const now = held.map(fieldOf);
    const read = readNames(now, already ? applied : [], { history, names: [] });
    const placeOf = new Map(asked.map(({ from, place }) => [from, place]));
    const present = together.filter(({ status }) => ['write', 'replace', 'unchanged'].includes(status));
    const locked = inPlace !== null && present.some(({ status, name }) => status === 'unchanged' && !inPlace.has(name));
    const plan = planNames(now, { ...read, at: from => ({ place: placeOf.get(from), among: [] }), called: () => [] }, asked.map(({ from, place }) => ({ from, to: fieldOf(portable[place]) })), {
      merges: false, onLine: line, locked,
    });
    const elements = present.map(other => other.ref);
    const row = ({ place, name, status }, from, shown) => {
      const say = (state, of, note = null) => rows.push(labelRow('column-renamed', shown, state, { from: [of], note }));
      if (status === 'write') {
        renamed.push({ kind: 'column', column: null, from: now[place], to: name });
        say('write', now[place], COPY_NOTES.namedTableColumn(elements, nameOf(shown), nameOf(name)));
      } else if (status === 'unchanged') say('unchanged', from);
      else if (status === 'locked') say('not-applied', from, COPY_NOTES.inPlaceRename(now[place]));
      else if (status === 'taken') say('not-applied', from, COPY_NOTES.takenTableColumn(ref, nameOf(name)));
    };
    plan.entries.forEach((planned, index) => row(planned, asked[index].from, fieldOf(said.get(asked[index].place))));
    for (const planned of plan.back) row(planned, now[planned.place], planned.name);
    const after = plan.after.map(nameOf);
    names.set(result, new Map(columns.map((column, place) => [column, after[place]])));
    if (already && !sameArray(after, held)) heldNames[groupsKey({ of: 'obsm' }, key)] = { lists: [held], after };
    for (const { name, ref: element, status } of present) {
      const inElement = status === 'unchanged' ? target.columnsOf(element) : columns;
      if (inElement === null || inElement.length !== after.length) continue;
      // A copy reads a table held from the result the page mounts, whose columns are the run's; a save into the folder
      // leaves what it does not change.
      if (!sameArray(after, inElement) || (inPlace === null && !sameArray(after, columns))) columnsAfter.set(name, after);
    }
  }
  return { rows, renamed, columns: columnsAfter, names, held: heldNames };
}

/**
 * Its colors go with a column, as Scanpy keeps them (`uns['<column>_colors']`),
 * by one rule, the same in cellucid-python (`anndata_session/_columns.py`
 * `write_columns`) and cellucid-r (`R/round-trip.R` `.colors_state`):
 *
 * - a column written (added or replaced) has the colors it is shown in (a
 *   categorical user field's: `shownCategoryColors`), and none otherwise:
 *   colors held under its name described another column;
 * - a column renamed takes its colors along when they are Scanpy's form, a
 *   list of text (colors of another form are removed: they cannot be carried);
 * - a categorical column relabeled in place keeps its colors when no
 *   categories merged; when some did, each category keeps the color of the
 *   first one it was made from (it takes that one's place), and colors that
 *   are not a list of text with one a category before are removed; a text
 *   column relabeled loses its colors (Scanpy colors a text column by its
 *   sorted labels, which a rename reorders);
 * - a dataset column the session recolored (`recolor`) takes the colors it
 *   is shown in (`planColumnColors`), after its renames.
 *
 * A column left as it is keeps its colors. A modality's column has them in the
 * modality's `uns`, by its key there. The changes a copy writes, `uns` of the
 * dataset's own and `modalityUns` by modality: each key to its colors, or null
 * to remove one held.
 *
 * @param {CopyTarget} target
 * @param {{replaced: Map, relabels: Map, rename: Map}} labels - `planLabels`'
 * @param {Array<{name: string, colors: string[]|null}>} written - The columns written or replaced
 * @param {Map<string, string[]>} [recolor] - The dataset columns recolored, by their name after the renames
 * @returns {Promise<{uns: Record<string, string[]|null>, modalityUns: Record<string, Record<string, string[]|null>>}>}
 */
async function colorChanges(target, labels, written, recolor = new Map()) {
  const uns = {};
  const modalityUns = {};
  for (const [column, colors] of await nextColors(target, labels, written, recolor)) {
    const home = colorsOf(target, column);
    // Colors under the name the page shows a modality's column by are read where the modality has none: they go with it.
    const places = home.modality === null ? [home] : [home, { slot: 'uns', key: `${column}_colors`, modality: null }];
    for (const { key, modality } of places) {
      const value = modality === home.modality ? colors : null;
      if (value === null && !target.keysOf({ slot: 'uns', modality }).includes(key)) continue;
      (modality === null ? uns : modalityUns[modality] ??= {})[key] = value;
    }
  }
  return { uns, modalityUns };
}

/** The colors `colorChanges` leaves, by column: each column whose colors change, to its colors or null (none). */
async function nextColors(target, labels, written, recolor) {
  const changed = new Map();
  const colorsNow = async column => (changed.has(column) ? changed.get(column) : target.colors(column));
  for (const name of labels.replaced.keys()) {
    const relabel = labels.relabels.get(name);
    if (relabel === undefined) {
      changed.set(name, null);
      continue;
    }
    if (relabel.sources.length === relabel.before) continue;
    const colors = await colorsNow(name);
    changed.set(name, colors === null || colors.length < relabel.before ? null : relabel.sources.map(at => colors[at]));
  }
  const moved = new Map();
  for (const old of labels.rename.keys()) moved.set(old, await colorsNow(old));
  for (const old of labels.rename.keys()) changed.set(old, null);
  for (const [old, name] of labels.rename) changed.set(name, moved.get(old));
  for (const [name, colors] of recolor) changed.set(name, [...colors]);
  for (const { name, colors } of written) changed.set(name, colors === null ? null : [...colors]);
  return changed;
}

// ---------------------------------------------------------------------------
// A dataset column the session recolored

/**
 * The colors the `count` categories of a dataset column open with in the
 * viewer from the colors Scanpy keeps for it (`held`, `uns['<column>_colors']`
 * as text): the first `count`, as drawn (`#rrggbb` in lowercase: `#rgb`
 * widened, the alpha of `#rrggbbaa` dropped), when there are that many and
 * each is a hex color `bytesOfHex` reads (`palettes.js`
 * `scanpyCategoryPalette`); null otherwise, and the column opens in
 * Cellucid's own colors by position. cellucid-python's `opening_palette`.
 *
 * @param {string[]|null} held
 * @param {number} count
 * @returns {string[]|null}
 */
function openingPalette(held, count) {
  if (!Array.isArray(held) || count === 0 || held.length < count) return null;
  const out = [];
  for (let index = 0; index < count; index++) {
    const bytes = bytesOfHex(held[index]);
    if (bytes === null) return null;
    out.push(hexOfBytes(...bytes));
  }
  return out;
}

/**
 * Each dataset column the view in focus recolored categories of
 * (`focusedColumnRecolors`, by the key the dataset names it), with the
 * colors it is shown in: each category, in the column's order once the
 * apply's labels are applied, takes the color the person or an agent gave
 * it, else the color it opens with -- `openingPalette` of the colors held
 * for the column before the apply (a category merged by the apply takes its
 * first source's), else Cellucid's own colors by position. cellucid-python's
 * `plan_column_colors`, row for row.
 *
 * A row is `write` when those differ from the colors the column holds after
 * the apply's other changes, `unchanged` when they are the same,
 * `not-applied` (with the reason) for a column the dataset lacks, a computed
 * column of the session the apply does not write, a column that is not
 * categorical, or one with none of the categories recolored. A save into the folder (`inPlace`) writes no
 * colors over the folder's own `uns['<column>_colors']`: not applied, a
 * copy does it.
 *
 * @param {Map<string, {colors: Map<string, string>, labels: Map<string, unknown>}>} recolored
 * @param {CopyTarget} target
 * @param {{replaced: Map, relabels: Map, rename: Map}} labels - `planLabels`'
 * @param {SessionNames} session
 * @param {ReturnType<typeof inPlaceOwned>|null} [inPlace]
 * @returns {Promise<{rows: object[], recolor: Map<string, string[]>}>}
 */
async function planColumnColors(recolored, target, labels, session, inPlace = null) {
  const columnOf = sessionColumnOf(target, labels.rename, session);
  const wouldHold = await nextColors(target, labels, [], new Map());
  const rows = [];
  const recolor = new Map();
  const row = (name, status, note = null) => ({ kind: COLUMN_COLORS_KIND, domain: 'colors', name, column: null, from: [], cells: null, status, note });
  for (const [key, given] of recolored) {
    const before = session.unapplied.has(key) ? null : columnOf(key);
    if (before === null) {
      const several = session.columns.at(key).among.map(place => target.obsColumns[place]);
      rows.push(row(key, 'not-applied', session.unapplied.has(key) ? COPY_NOTES.unappliedColumn(key) : several.length > 0 ? COPY_NOTES.severalColumns(key, several)
        : COPY_NOTES.absentColumn(key)));
      continue;
    }
    const after = labels.rename.get(before) ?? before;
    const column = await target.column(before);
    if (column === null || column.kind !== 'categorical') {
      rows.push(row(after, 'not-applied', COPY_NOTES.notCategoricalColors(after)));
      continue;
    }
    const relabel = labels.relabels.get(before);
    const count = column.categories.length;
    const categories = relabel === undefined ? column.categories : relabel.categories;
    const sources = relabel === undefined ? categories.map((_, index) => index) : relabel.sources;
    const palette = openingPalette(await target.colors(before), count);
    const ids = categories.map(categoryLabelText);
    const shown = ids.map((id, index) => given.colors.get(id)
      ?? (palette !== null ? palette[sources[index]] : hexOfRgb01(getCategoryColor(sources[index]))));
    const has = new Set(ids);
    const missing = [...given.colors.keys()].filter(id => !has.has(id)).map(id => categoryLabelText(given.labels.get(id)));
    if (missing.length === given.colors.size) {
      rows.push(row(after, 'not-applied', COPY_NOTES.missingCategories(after, missing)));
      continue;
    }
    const note = missing.length > 0 ? COPY_NOTES.missingCategories(after, missing) : null;
    const holds = wouldHold.has(after) ? wouldHold.get(after) : await target.colors(after);
    if (sameArray(holds, shown)) {
      rows.push(row(after, 'unchanged', note));
      continue;
    }
    const colorsAt = colorsOf(target, after);
    if (inPlace !== null && target.keysOf(colorsAt).includes(colorsAt.key) && !inPlace.has(elementKey(colorsAt))) {
      rows.push(row(after, 'not-applied', COPY_NOTES.folderOwnColors(colorsAt)));
      continue;
    }
    recolor.set(after, shown);
    rows.push(row(after, 'write', note));
  }
  return { rows, recolor };
}

// ---------------------------------------------------------------------------
// User fields, highlights, gene sets

/**
 * Each field the view in focus at a step recolors categories of, in the
 * `colors` value's order: `{source, key, user, colors, labels}` (`user` null
 * for a dataset field, `key` null for a user field; `colors` each category's
 * label text (`categoryLabelText`, which names it) to its `#rrggbb`, `labels`
 * each such text to the label as held).
 * `colors` and `views` are the step's values (null when the session holds
 * none: nothing recolored, the live view in focus). cellucid-python
 * (`anndata_session/_colors.py` `_focused_entries`) and cellucid-r
 * (`.apply_focused_recolors`) read them by the same rule.
 */
function focusedEntries(colors, views) {
  const out = [];
  if (colors === null || colors === undefined) return out;
  const perView = colors.views;
  if (!Array.isArray(perView)) throw new ContractError('copy-colors-views', "This session's colors value views must be a list.");
  const focus = views === null || views === undefined ? 0 : views.focus;
  if (!Number.isSafeInteger(focus) || focus < 0) throw new ContractError('copy-views-focus', "This session's views value focus must be a non-negative whole number.");
  if (focus >= perView.length) throw new ContractError('copy-colors-focus-outside', `This session's colors value holds ${formatCountOf(perView.length, 'view')}, and the view in focus is view ${focus}.`);
  for (const entry of perView[focus]) {
    const field = entry?.field;
    const user = field?.user ?? null;
    const key = field?.key ?? null;
    if (user !== null ? typeof user !== 'string' || user === '' : typeof key !== 'string' || key === '') {
      throw new ContractError('copy-colors-field-unnamed', `This session's colors value names a field without ${user !== null ? 'a user field id' : 'a key'}.`);
    }
    if (!Array.isArray(entry.colors)) continue;
    const recolored = new Map();
    const labels = new Map();
    for (const { category, color } of entry.colors) {
      if (typeof color !== 'string' || !HEX_COLOR.test(color)) throw new ContractError('copy-colors-value', `This session's colors value holds ${JSON.stringify(color)}, not one #rrggbb color.`);
      recolored.set(categoryLabelText(category), color);
      if (!labels.has(categoryLabelText(category))) labels.set(categoryLabelText(category), category);
    }
    out.push({ source: field.source, key: user === null ? key : null, user, colors: recolored, labels });
  }
  return out;
}

/**
 * The categories of user fields recolored in the view in focus at a step:
 * by `<source>\u0000<field id>`, each category's label text to its
 * `#rrggbb` (`focusedEntries`).
 *
 * @param {unknown} colors - The `colors` value (`app/state/domains/colors.js`)
 * @param {unknown} views - The `views` value (`app/state/domains/views.js`)
 * @returns {Map<string, Map<string, string>>}
 */
function focusedRecolors(colors, views) {
  return new Map(focusedEntries(colors, views).filter(entry => entry.user !== null)
    .map(entry => [`${entry.source}\u0000${entry.user}`, entry.colors]));
}

/**
 * The categories of the dataset's obs columns recolored in the view in focus
 * at a step, by the column's key as the dataset names it (a column renamed in
 * the session keeps its key), in the `colors` value's order. A gene's colors
 * (a color map, a range) are never categories: not here. cellucid-python's
 * `focused_column_recolors`.
 *
 * @param {unknown} colors
 * @param {unknown} views
 * @returns {Map<string, {colors: Map<string, string>, labels: Map<string, unknown>}>}
 */
function focusedColumnRecolors(colors, views) {
  const out = new Map();
  for (const entry of focusedEntries(colors, views)) {
    if (entry.user === null && entry.source === 'obs' && entry.colors.size > 0) out.set(entry.key, { colors: entry.colors, labels: entry.labels });
  }
  return out;
}


/**
 * The colors a categorical user field's categories are shown in, one
 * `#rrggbb` a category in its order: the view in focus's recolors, else its
 * `palette`, else Cellucid's own colors by position.
 */
function shownCategoryColors(field, recolored) {
  return field.categories.map((category, index) => recolored?.get(categoryLabelText(category))
    ?? (Array.isArray(field.palette) ? field.palette[index] : hexOfRgb01(getCategoryColor(index))));
}

/** One candidate column per user field: its values, or why the session does not apply it. */
async function planUserFields(fields, target, nObs, unknown, recolors) {
  const candidates = [];
  for (const field of fields) {
    const unapplied = note => ({ field, kind: 'user-field', domain: 'field-overlays', name: field.key, column: null, cells: null, note });
    if (field.purged) {
      candidates.push(unapplied(COPY_NOTES.purged));
      continue;
    }
    if (field.deleted) {
      candidates.push(unapplied(COPY_NOTES.deleted));
      continue;
    }
    let made;
    if (field.kind === 'category') {
      made = categoricalColumn(field, nObs, unknown);
    } else if (field.sourceField !== null && field.sourceField !== undefined) {
      // A copy of a numeric column of the file or of a gene: its values are
      // that column's (as the viewer reads them), known on the open cells.
      made = numbersColumn(await target.copiedValues(field), nObs, unknown);
    } else {
      made = numbersColumn(field.values, nObs, unknown);
    }
    // The colors a categorical field is shown in, written as `uns['<key>_colors']`.
    const recolored = recolors.get(`${field.source}\u0000${field.id}`);
    const colors = field.kind === 'category' ? shownCategoryColors(field, recolored) : null;
    candidates.push({
      field, kind: 'user-field', domain: 'field-overlays', name: field.key, column: made.column, cells: made.cells, note: null, colors,
      recolored: field.kind === 'category' && recolored !== undefined && recolored.size > 0,
      id: `field:${field.source}:${field.id}`,
    });
  }
  return candidates;
}

/** One candidate column per highlight group of every page. */
function planHighlights(highlights, nObs, unknown) {
  const taken = new Set();
  const candidates = [];
  for (const page of highlights.pages) {
    for (const group of page.groups) {
      const name = uniqueColumnName(highlightColumn(page.name, page.id, group.label, group.id), taken);
      const made = membershipColumn(group.cells, nObs, unknown);
      candidates.push({ kind: 'highlight', domain: 'highlights', name, column: made.column, cells: made.cells, note: null, id: `highlight:${page.id}:${group.id}` });
    }
  }
  return candidates;
}

function geneSetRow(name, status, note = null) {
  return { kind: 'gene-set', domain: 'gene-sets', name, column: null, from: [], cells: null, status, note };
}

/**
 * Each gene set's var column, by name: `cellucid_gene_set__<name>` (the
 * highlight columns' rule: each run of non-ASCII-alphanumerics one `_`,
 * trimmed; `gene_set` when nothing is left), `_2`, `_3` on clashes, given
 * to every set of the step in its order, so a set's column is the same
 * whichever of them a copy writes.
 */
export function geneSetColumns(sets) {
  const taken = new Set();
  return new Map(sets.map(entry => [entry.name, uniqueColumnName(`${GENE_SET_PREFIX}${columnNamePart(entry.name, 'gene_set')}`, taken)]));
}

/** A row per gene set of the step, and the entries to write. */
function planGeneSets(sets, current, overwrite) {
  const rows = [];
  const writes = new Map();
  for (const entry of sets) {
    const { name } = entry;
    const written = { genes: [...entry.genes], description: entry.description, origin: 'session', pulled_from: PULLED_FROM_VIEWER, id: name };
    const held = current?.[name];
    if (held === undefined || held === null) {
      writes.set(name, written);
      rows.push(geneSetRow(name, 'write'));
      continue;
    }
    const record = held !== null && typeof held === 'object' ? held : null;
    const same = record !== null && sameArray([...(record.genes ?? [])], written.genes) && record.description === written.description;
    const owned = record !== null && record.origin === 'session';
    if (same) rows.push(geneSetRow(name, 'unchanged'));
    else if (!owned) rows.push(geneSetRow(name, 'not-applied', COPY_NOTES.takenSet(name)));
    else if (overwrite) {
      writes.set(name, written);
      rows.push(geneSetRow(name, 'replace', 'Written by an earlier apply; replaced.'));
    } else {
      rows.push(geneSetRow(name, 'not-applied', `An earlier apply wrote the gene set "${name}" with other genes; overwrite replaces it.`));
    }
  }
  return { rows, writes };
}

// ---------------------------------------------------------------------------
// What earlier applies wrote

/** Every apply recorded in a `uns['cellucid']` record (`history_applied`, JSON text), oldest first. */
export function historyApplied(record) {
  return appliedRecords(record, HISTORY_APPLIED_KEY, 'Provenance');
}

/**
 * What earlier applies and copies recorded under `uns['cellucid'][key]`:
 * JSON text, a list of the model's `model` records, oldest first. One this
 * version cannot read (another version wrote it, or it was changed) is
 * refused with what to do about it, never read loosely: the rule, its code
 * and its advice are cellucid-python's and cellucid-r's too.
 *
 * @param {Object|null} record - `uns['cellucid']` as plain values
 * @param {string} key
 * @param {string} model - The history model's record each entry is
 * @returns {Array<Object>}
 */
function appliedRecords(record, key, model) {
  const text = record?.[key] ?? null;
  if (text === null) return [];
  const refusal = (why, cause) => new ActionRefused(
    `This version of Cellucid cannot read uns['cellucid']['${key}'], which an earlier apply or copy wrote into this AnnData: ${why}. `
    + `Delete it in Python (del adata.uns['cellucid']['${key}']) or R, save the file and open it again; everything else that was written stays.`,
    { code: 'object-record', cause }
  );
  if (typeof text !== 'string') throw refusal('it is not text');
  let entries;
  try {
    entries = JSON.parse(text);
  } catch (error) {
    throw refusal('it is not JSON', error);
  }
  if (!Array.isArray(entries)) throw refusal('it is not a list');
  entries.forEach((entry, index) => {
    try {
      validateRecord(model, entry, `${key}[${index}]`);
    } catch (error) {
      if (!(error instanceof HistoryModelError)) throw error;
      throw refusal(error.message, error);
    }
  });
  return entries;
}

// ---------------------------------------------------------------------------
// The plan

/**
 * @typedef {Object} CopyTarget - The dataset a copy is planned against, as stored (every cell)
 * @property {number} nObs - Its cells
 * @property {(where: {slot: string, modality: string|null}) => ReadonlyArray<string>} keysOf - The keys of the
 *   elements it stores in a slot of `ELEMENT_SLOTS` (a frame's columns, an `obsm`, `varm`, `obsp` or `uns`
 *   mapping's keys), a modality's own or the dataset's (null): what a computed element would be written over.
 *   The planner compares them letter case folded (`heldKey`)
 * @property {(element: {slot: string, key: string, modality: string|null}) => (string[]|null)} columnsOf - The columns of
 *   a data frame of `obsm` or `varm` it stores, in order; null for an element that is none
 * @property {(result: {id: string, code: string}) => (string|null)} carried - The code behind the values of a computed
 *   result that are at hand (the browser's computed store holds them, or a session file carries them), or null when none are
 * @property {(digest: string) => Promise<Uint32Array>} scopeCells - The cells of a scope a carried result was computed
 *   on, ascending original positions
 * @property {(element: {slot: 'obs', key: string}) => Promise<Object|null>} computedColumn - A computed obs
 *   column over every cell by original position, as `column` answers a stored one: what the labels and colors of the
 *   step and a graph of groups are planned against once it is written
 * @property {ReadonlyArray<string>|null} modalities - Its modalities, by name (null: a dataset of one feature space)
 * @property {string[]} obsColumns - Its obs columns, in order, each by the name the page shows it: its own, then each
 *   modality's as `<modality>:<key>` (`element-slots.js` `presentedRef`)
 * @property {(name: string) => Promise<Object|null>} column - One of them over every cell by original position,
 *   as `element-writer.js` `column()` takes one (categories as the file stores them), or null
 * @property {(name: string) => Promise<string[]|null>} colors - The colors Scanpy keeps for one of them
 *   (`uns['<key>_colors']`, a modality's column's in the modality's `uns`) when they are text, as the page reads
 *   them; or null
 * @property {Object|null} cellucid - Its `uns['cellucid']` as plain values, or null
 * @property {(key: string) => Promise<unknown>} analysisRecord - The root `uns` record under `key` that
 *   `uns['cellucid']['analyses']` lists, as a copy writes one (`copy-target.js`), or null: what a Marker genes
 *   result's record is compared with
 * @property {(mapped: boolean) => (name: string) => string} geneIdOf - A gene's var index name from the name a
 *   result holds it by; `mapped`: the result read the mapped matrix, whose genes the data mapping names
 * @property {Uint32Array|null} known - The cells the state is known on (the open cells of a subsample,
 *   ascending original positions); null for every cell
 * @property {(field: Object) => Promise<{cells: Uint32Array|null, values: Float32Array|Float64Array}>} copiedValues -
 *   A continuous copy's values, from the field it copies, on the known cells
 * @property {Array<string|null>|null} geneNames - The genes of the gene axis the step's data mapping reads
 *   (`geneSetFrame`: `var`, or `raw.var` for `raw.X`, of its modality), one per row of that frame, as the
 *   viewer names them (null for a row it does not show); null when the mapping reads no expression matrix
 */

/**
 * The frame a step's gene sets get their columns in: the gene axis of the
 * matrix its data mapping reads (`varAxisOf`: `var` for X and the layers,
 * `raw` for `raw.X`), of the mapping's modality, as a computed gene-axis
 * output of that matrix is placed (`slotOnGeneAxis`); null when the mapping
 * reads no expression matrix.
 *
 * @param {{expression?: string|null, modality?: string|null}|null|undefined} mapping - The step's `mapping` value
 * @returns {{varAxis: 'var'|'raw', slot: string, modality: string|null}|null}
 */
export function geneSetFrame(mapping) {
  const expression = mapping?.expression ?? null;
  if (expression === null) return null;
  const varAxis = varAxisOf(matrixRef(expression));
  return { varAxis, slot: slotOnGeneAxis('var', varAxis), modality: mapping[MODALITY_KEY] ?? null };
}

/**
 * The expression values a step's state holds, as the provenance records them
 * (the model's `ExpressionValues`): `{normalize, log1p, target, proteins}`, or null when the
 * session holds no `expression` value (a session that never recorded one).
 * The value is read as its domain reads it: a part it does not name is as
 * its absence means (`records.js`).
 *
 * @param {unknown} value - The step's `expression` value
 * @param {string} step
 * @returns {{normalize: boolean, log1p: boolean, target: {rule: string, sum: number, cells: number|null}, proteins: string}|null}
 */
function expressionValuesOf(value, step) {
  if (value === undefined || value === null) return null;
  const label = `The expression values at step ${step}`;
  const asked = requireExpressionSetting(readRecordShape(value, RECORDS.expression, label), label);
  const { rule, sum, cells } = asked.target;
  return { normalize: asked.normalize, log1p: asked.log1p, target: { rule, sum, cells }, proteins: asked.proteins };
}

/**
 * Plan one step of a history against a dataset, and the changes a copy
 * writes for it. Nothing is written; every check runs first.
 *
 * @param {Object} options
 * @param {{history: object, live: object, branch: string, step: string}} options.choice - `chooseStep`'s
 * @param {(domain: string) => unknown} options.valueOf - A domain's value at the chosen step
 * @param {CopyTarget} options.target
 * @param {string} options.sessionSha256 - The session file the provenance names
 * @param {string} options.version - Cellucid's version (the provenance's `cellucid_version`)
 * @param {string} [options.appliedAt] - When (canonical ISO time, UTC)
 * @param {boolean} [options.overwrite=false]
 * @param {boolean} [options.inPlace=false] - A save into the Zarr folder the dataset was opened from, not a
 *   copy (its mode: `save`)
 * @param {ReadonlySet<string>} [options.mountedOnPath] - A save into the folder's: the computed results mounted at
 *   any step from the history's opening to the step (`removedInPlace`)
 * @returns {Promise<{plan: object, changes: object, provenance: object|null, leftOut: string[],
 *   computed: {written: object[], left: object[]}, save: InPlaceSave|null, kept: object[]}>} `computed`: the computed
 *   elements the copy writes (`written`) and the ones it leaves out (`left`), each `{slot, key, modality}`; `save`: in
 *   place, what the save writes, replaces and removes (`data/anndata/write/in-place.js` `InPlaceSave`, `changes` its
 *   own); `kept`: in place, the colors (`{slot, key, modality}`) the folder holds of its own that a copy would write over
 */
export async function planAnnDataCopy({
  choice, valueOf, target: stored, sessionSha256, version, appliedAt = new Date().toISOString(), overwrite = false,
  inPlace = false, mountedOnPath = new Set(),
}) {
  const { live, step } = choice;
  const hashes = valuesAt(live, step);
  const root = valuesAt(live, live.rootId);
  const nObs = stored.nObs;
  const unknown = unknownMask(nObs, stored.known);
  const requires = requiredFields(valueOf);
  const expression = expressionValuesOf(valueOf('expression'), step);

  const applied = historyApplied(stored.cellucid);
  // The columns earlier applies wrote, by the name each has now (a later apply's renames followed), and the step of each.
  const owners = new Map();
  for (const record of applied) {
    // The renames of one apply are made at once: two names may change places.
    const made = new Map(record.renamed.filter(({ kind }) => kind === 'column').map(({ from, to }) => [from, to]));
    const moved = [...owners].filter(([name]) => made.has(name));
    for (const [name] of moved) owners.delete(name);
    for (const [name, wrote] of moved) owners.set(made.get(name), wrote);
    for (const column of record.columns) owners.set(column, record.step);
  }

  // In a save into the folder, what earlier saves into it wrote and it holds as they wrote it: all it may replace.
  const owned = inPlace ? inPlaceOwned(stored) : null;
  const fieldOverlays = valueOf('field-overlays');
  // The computed elements first: everything after is planned against the object with them written.
  const decided = decideComputed(valueOf('computed'), stored, overwrite, owned, {
    earlier: earlierNames(stored.obsColumns, applied),
    fieldKeys: new Map(fieldOverlays.userFields.map(field => [field.id, field.key])),
  });
  // What the step calls the columns of a table computed here is of that table; every other rename is of an obs column.
  const { tables: computedTables, overlays } = namedTables(fieldOverlays, decided, stored.obsColumns);
  const computedObs = new Set(decided.flatMap(each => each.decided)
    .filter(entry => entry.ref.slot === 'obs' && (entry.status === 'write' || entry.status === 'replace'))
    .map(entry => shownColumn(entry.ref.key, entry.ref.modality)));
  const target = computedObs.size === 0 ? stored : {
    ...stored,
    obsColumns: [...stored.obsColumns.filter(name => !computedObs.has(name)), ...computedObs],
    column: name => (computedObs.has(name) ? stored.computedColumn({ slot: 'obs', key: name }) : stored.column(name)),
  };

  const session = sessionNames({ overlays, used: requires.obs, choice, decided }, target, applied);
  /** The keys of the `uns` records that may name a column: the dataset's own, and its modality's. */
  const unsKeysOf = column => {
    const places = [...new Set([null, homeOf(target, column).modality])];
    return [
      ...places.flatMap(modality => stored.keysOf({ slot: 'uns', modality })),
      ...decided.flatMap(each => each.decided).filter(({ ref }) => ref.slot === 'uns' && places.includes(ref.modality)).map(({ ref }) => ref.key),
    ];
  };
  const labels = await planLabels(overlays, target, session, unsKeysOf, owned === null ? null : {
    relabels: column => computedObs.has(column) || owned.has(elementKey(homeOf(target, column))),
  });
  const tableColumns = planTableColumns(computedTables, { target: stored, applied, history: choice.history.id, line: session.line, inPlace: owned });
  const presentAfter = new Set([...target.obsColumns.filter(name => !labels.rename.has(name)), ...labels.rename.values()]);
  const oldNameOf = new Map([...labels.rename].map(([from, to]) => [to, from]));

  const columns = [];
  // The columns written or replaced, with the colors each is shown in (`colorChanges`).
  const written = [];
  const settle = async candidate => {
    const { name } = candidate;
    const out = (status, note = candidate.note) => ({
      kind: candidate.kind, domain: candidate.domain, name, column: null, from: [], cells: candidate.cells, status, note,
    });
    if (candidate.column === null) return out('not-applied');
    const take = (replaces = null) => {
      columns.push({ name, column: candidate.column, id: candidate.id, replaces });
      written.push({ name, colors: candidate.colors ?? null });
    };
    if (owned !== null) {
      // A column the folder holds in another letter case is the same folder on a file system that folds case.
      const folded = [...presentAfter].find(held => held !== name && folderKey(held) === folderKey(name));
      if (folded !== undefined) return out('not-applied', COPY_NOTES.foldedElement({ slot: 'obs', key: name }, folded));
    }
    if (!presentAfter.has(name)) {
      take();
      return out('write');
    }
    // In a save into the folder, a column an earlier save into it wrote is its own to replace.
    const inFolder = owned?.get(elementKey({ slot: 'obs', key: name })) ?? null;
    if (!owners.has(name) && inFolder === null) return out('not-applied', owned === null ? COPY_NOTES.takenColumn(name) : COPY_NOTES.folderOwnColumn(name));
    if (sameColumn(await target.column(oldNameOf.get(name) ?? name), candidate.column)) return out('unchanged');
    if (owned !== null) {
      if (inFolder === null) return out('not-applied', COPY_NOTES.folderOwnColumn(name));
      take(inFolder.id);
      return out('replace', REPLACED_IN_PLACE_NOTE);
    }
    if (overwrite) {
      take();
      return out('replace', `Written by an earlier apply (step ${owners.get(name)}); replaced.`);
    }
    return out('not-applied', COPY_NOTES.owned(name, owners.get(name)));
  };
  const fieldRows = [];
  // Each field of the person's own by its id, with what the apply does with it: what a result by its groups follows.
  const fields = new Map();
  const recolors = focusedRecolors(valueOf('colors') ?? null, valueOf('views') ?? null);
  // Whether a field written or replaced took colors the step's colors value gave it.
  let recoloredWritten = false;
  for (const candidate of await planUserFields(overlays.userFields, target, nObs, unknown, recolors)) {
    const row = await settle(candidate);
    if (candidate.recolored && (row.status === 'write' || row.status === 'replace')) recoloredWritten = true;
    fieldRows.push(row);
    fields.set(candidate.field.id, { field: candidate.field, status: row.status });
  }
  // The name each column a record names has once the apply is made: what those of `GROUPINGS` are held to.
  const names = columnNamesAfter(target.obsColumns, labels.rename, applied);
  for (const [was, now] of ownNamesAfter(decided, fields, { names, held: new Set([...presentAfter, ...columns.map(column => column.name)]) })) names.set(was, now);
  // An element by a labeling's categories is held to the column as the labels plan and the fields leave it, the
  // object's record's too (`followers`: those of no result the step decides).
  const replaced = new Map(columns.filter(({ name }) => presentAfter.has(name)).map(({ name, column }) => [name, column]));
  const clusters = clustersAfter(decided, { target, labels, session, names });
  const { followers, relabeled, tables } = await followLabelings(decided, { target, labels, session, inPlace: owned, applied, fields, replaced, names, clusters });
  // What those records call the categories of those columns, as the labels plan and the fields leave them.
  const categories = await groupingCategoriesOf(decided, { target, labels, session, applied, fields, replaced });
  if (owned !== null) replaceRelabeled(decided, categories, { target: stored, owned, labels, tables });
  Object.assign(categories.held, tableColumns.held);
  const held = followers === null ? decided : [...decided, followers];
  const removed = owned === null ? null : removedInPlace(held, stored, owned, mountedOnPath);
  const computed = computedRows(held, stored, names, relabeled, removed);
  const analyses = await planAnalyses(valueOf('analysis'), stored, {
    overwrite,
    taken: computed.written.filter(ref => ref.slot === 'uns' && ref.modality === null).map(ref => ref.key),
    inPlace: owned,
    heldNames: { columns: names, categoriesOf: column => categories.held[column] ?? null },
    clusters,
    namesOf: async grouped => {
      if ('result' in grouped) {
        const now = tableColumns.names.get(grouped.result);
        return { groupNames: grouped.columns.map((column, group) => now?.get(column) ?? grouped.names[group]) };
      }
      return groupNamesOf(grouped, {
        rename: labels.rename, sourceOf: sessionColumnOf(target, labels.rename, session), nObs, columnNames: categories.columnNames, fields,
      });
    },
  });
  const currentSets = target.cellucid?.[GENE_SETS_KEY] ?? null;
  if (currentSets !== null && (typeof currentSets !== 'object' || Array.isArray(currentSets))) {
    throw new ContractError('copy-source-gene-sets', "This dataset's uns['cellucid']['gene_sets'] must be a mapping by gene-set name.");
  }
  const geneSets = planGeneSets(valueOf('gene-sets').sets, currentSets, overwrite);
  const highlightRows = [];
  for (const candidate of planHighlights(valueOf('highlights'), nObs, unknown)) highlightRows.push(await settle(candidate));
  const columnColors = await planColumnColors(focusedColumnRecolors(valueOf('colors') ?? null, valueOf('views') ?? null), target, labels, session, owned);
  // Whether any colors went with a column: a field's, or a recolored dataset column's.
  const colorsWent = recoloredWritten || columnColors.rows.some(row => row.status !== 'not-applied');
  // Whether an analysis's result went into uns.
  const analysesWent = analyses.rows.some(row => row.status !== 'not-applied');
  const presentation = domain => {
    if (DATA_DOMAINS.includes(domain) || hashes[domain] === root[domain]) return [];
    const note = domain === 'colors' && colorsWent ? COLORS_NOTE : domain === 'analysis' && analysesWent ? ANALYSIS_NOTE : PRESENTATION_NOTE;
    return [{ kind: 'presentation', domain, name: domainName(domain), column: null, from: [], cells: null, status: 'not-applied', note }];
  };
  const byDomain = new Map([
    ['computed', computed.rows],
    ['field-overlays', [...labels.rows, ...tableColumns.rows, ...fieldRows]],
    ['gene-sets', geneSets.rows],
    ['highlights', highlightRows],
  ]);
  if (columnColors.rows.length > 0) byDomain.set('colors', [...columnColors.rows, ...presentation('colors')]);
  if (analyses.rows.length > 0) byDomain.set('analysis', [...analyses.rows, ...presentation('analysis')]);
  const rows = DOMAIN_IDS.flatMap(domain => byDomain.get(domain) ?? presentation(domain));
  const plan = {
    session_sha256: sessionSha256,
    history: choice.history.id,
    branch: choice.branch,
    step,
    requires,
    rows,
  };
  validateRecord('ApplyPlan', plan, 'plan');
  const writesAnything = rows.some(row => row.status === 'write' || row.status === 'replace' || row.status === 'remove');

  // The changes a copy writes: relabeled and renamed columns in their
  // places, then the planned columns (replacing one of the same name).
  const obs = [];
  for (const before of new Set([...labels.replaced.keys(), ...labels.rename.keys()])) {
    const { key, modality } = homeOf(target, before);
    const to = labels.rename.get(before);
    obs.push({
      ...(to === undefined ? { name: key } : { name: columnNameWithin(to, modality), from: key }),
      column: labels.replaced.get(before) ?? null,
      ...(modality === null ? {} : { modality }),
    });
  }
  obs.push(...columns.map(({ name, column }) => ({ name, column })));

  const leftOut = [];
  const varChanges = [];
  // The gene sets' columns go to the frame of the gene axis the step's data mapping reads.
  const frame = geneSetFrame(valueOf('mapping'));
  if (geneSets.writes.size > 0) {
    if (frame === null) {
      leftOut.push(GENE_SETS_UNS_ONLY_NOTE);
    } else {
      if (!Array.isArray(target.geneNames)) throw new ContractError('copy-target-genes', 'The copy target names no genes of the matrix the data mapping reads.');
      const rowOf = new Map(target.geneNames.map((name, row) => [name, row]));
      // A save into the folder takes a column held in another letter case for the same (a file system may fold case).
      const taken = new Set(target.keysOf({ slot: frame.slot, modality: frame.modality }).map(key => (inPlace ? folderKey(key) : key)));
      const columnOf = geneSetColumns(valueOf('gene-sets').sets);
      for (const [name, entry] of geneSets.writes) {
        const column = columnOf.get(name);
        if (taken.has(inPlace ? folderKey(column) : column) && geneSets.rows.find(each => each.name === name)?.status !== 'replace') {
          leftOut.push(`The gene set "${name}" has no ${frame.slot} column: the ${frame.slot} column "${column}" is the dataset's own.`);
          continue;
        }
        const values = new Uint8Array(target.geneNames.length);
        const missing = [];
        for (const gene of entry.genes) {
          const row = rowOf.get(gene);
          if (row === undefined) missing.push(gene);
          else values[row] = 1;
        }
        if (missing.length > 0) leftOut.push(`The gene set "${name}" names ${formatCountOf(missing.length, 'gene')} the dataset does not have (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''}), left out of its ${frame.slot} column.`);
        varChanges.push({ name: column, column: { kind: 'booleans', values }, id: `gene-set:${name}` });
      }
    }
  }

  let provenance = null;
  const cellucid = {};
  if (writesAnything) {
    provenance = {
      session_sha256: sessionSha256,
      history: plan.history,
      branch: plan.branch,
      step: plan.step,
      applied_at: appliedAt,
      cellucid_version: version,
      package: 'web',
      columns: rows.filter(row => (row.kind === 'user-field' || row.kind === 'highlight') && (row.status === 'write' || row.status === 'replace')).map(row => row.name),
      renamed: [...labels.renamed, ...tableColumns.renamed].map(entry => ({ ...entry })),
      skipped: rows.filter(row => row.status === 'not-applied').map(row => ({ kind: row.kind, name: row.name, note: row.note ?? '' })),
      expression,
      session: null,
    };
    validateRecord('Provenance', provenance, 'provenance');
    if (geneSets.writes.size > 0) cellucid[GENE_SETS_KEY] = { ...(currentSets ?? {}), ...Object.fromEntries(geneSets.writes) };
    if (computed.record !== null) cellucid[COMPUTED_KEY] = computed.record;
    if (analyses.record !== null) cellucid[ANALYSES_KEY] = analyses.record;
    cellucid[HISTORY_APPLIED_KEY] = JSON.stringify([...applied, provenance]);
  }
  const changes = { obs, var: varChanges.map(({ name, column }) => ({ name, column })) };
  if (frame !== null) {
    changes.varAxis = frame.varAxis;
    if (frame.modality !== null) changes.varModality = frame.modality;
  }
  const { uns: colors, modalityUns } = await colorChanges(target, labels, written, columnColors.recolor);
  const uns = { ...colors, ...analyses.uns };
  // What the `follows` rule takes off the object a copy leaves out, a modality's of the modality's uns; a save into
  // the folder removes it (`inPlaceSaveOf`).
  if (owned === null) {
    for (const { ref, status } of held.flatMap(each => each.decided)) {
      if (status !== 'remove') continue;
      if (ref.modality === null) uns[ref.key] = null;
      else (modalityUns[ref.modality] ??= {})[ref.key] = null;
    }
  }
  const inFolder = owned === null ? null : inPlaceSaveOf({ decided: held, removed, labels, tables: [...tables.keys(), ...tableColumns.columns.keys()], columns, varChanges, frame, uns, modalityUns, owned, stored, leftOut });
  const save = inFolder?.save ?? null;
  // A copy is another file: the record of what saves into this folder wrote stays with the folder.
  if (owned === null && stored.cellucid !== null && stored.cellucid !== undefined && Object.hasOwn(stored.cellucid, IN_PLACE_KEY)) {
    cellucid[IN_PLACE_KEY] = null;
  }
  if (Object.keys(uns).length > 0) changes.uns = uns;
  if (names.size > 0) changes.groupingNames = Object.fromEntries(names);
  if (tables.size > 0) changes.tableNames = Object.fromEntries(tables);
  if (tableColumns.columns.size > 0) changes.tableColumns = Object.fromEntries(tableColumns.columns);
  if (Object.keys(categories.held).length > 0 || Object.keys(categories.written).length > 0) {
    changes.groupingCategories = { held: categories.held, written: categories.written };
  }
  if (Object.keys(modalityUns).length > 0) changes.modalityUns = modalityUns;
  if (Object.keys(cellucid).length > 0) changes.cellucid = cellucid;
  if (save !== null) save.changes = changes;
  return { plan, changes, provenance, leftOut, computed: { written: computed.written, left: computed.left }, save, kept: inFolder?.kept ?? [] };
}

/**
 * @typedef {Object} InPlaceSave - What a save into the folder writes (`data/anndata/write/in-place.js`'s)
 * @property {Array<{slot: string, key: string, modality: string|null, id: string}>} write - Every element written,
 *   with the id its marks name: a computed result's id, a column's or a value's own
 * @property {Array<{slot: string, key: string, modality: string|null, id: string}>} replace - Of `write`, those an
 *   earlier save into the folder wrote, with the id both marks name now
 * @property {Array<{slot: string, key: string, modality: string|null, id: string}>} remove - Elements an earlier save
 *   into the folder wrote that this one removes, with the id both marks name now
 * @property {Object} changes - The plan's changes: no rename, no `uns` key removed, never `in_place`
 */

/**
 * What a save into the folder writes, replaces and removes, from the plan's
 * parts, each with the id its marks are to name; `uns` and `modalityUns` (the
 * changes') lose what the folder holds of its own (said in `leftOut`, and listed in
 * `kept`: a copy writes it) and every removal (an earlier save's own value
 * removed instead).
 *
 * @returns {{save: InPlaceSave, kept: Array<{slot: string, key: string, modality: string|null}>}}
 */
function inPlaceSaveOf({ decided, removed, labels, tables, columns, varChanges, frame, uns, modalityUns, owned, stored, leftOut }) {
  const kept = [];
  const write = new Map();
  const replace = [];
  const remove = removed.map(({ ref, id }) => ({ ...ref, id }));
  const put = (ref, id, replaces = null) => {
    const name = elementKey(ref);
    if (write.has(name)) return;
    write.set(name, { ...ref, id });
    if (replaces !== null) replace.push({ ...ref, id: replaces });
  };
  for (const { result, decided: entries } of decided) {
    for (const entry of entries) {
      if (entry.status === 'write' || entry.status === 'replace') put(entry.ref, result.id, entry.replaces);
      // One an earlier save into the folder wrote that no longer follows its grouping (`followLabelings`).
      else if (entry.status === 'remove') remove.push({ ...entry.ref, id: entry.replaces });
    }
  }
  // A column relabeled in place is one this save writes (above), or one an earlier save into the folder wrote.
  for (const name of labels.replaced.keys()) {
    const ref = homeOf(stored, name);
    if (write.has(elementKey(ref))) continue;
    const inFolder = owned.get(elementKey(ref));
    put(ref, inFolder.id, inFolder.id);
  }
  // A table an earlier save into the folder wrote, its categories or its columns named anew: written over with the new names.
  for (const name of tables) {
    if (!write.has(name)) put(elementOfKey(name), owned.get(name).id, owned.get(name).id);
  }
  for (const { name, id, replaces } of columns) put({ slot: 'obs', key: name, modality: null }, id, replaces);
  for (const { name, id } of varChanges) put({ slot: frame.slot, key: name, modality: frame.modality }, id);
  for (const [modality, values] of [[null, uns], ...Object.entries(modalityUns)]) {
    for (const [key, value] of Object.entries(values)) {
      const ref = { slot: 'uns', key, modality };
      const inFolder = owned.get(elementKey(ref)) ?? null;
      // A key the folder holds in another letter case is the same file on a folder that folds case.
      const held = stored.keysOf({ slot: 'uns', modality }).some(name => folderKey(name) === folderKey(key));
      if (value === null || (held && inFolder === null)) {
        delete values[key];
        if (value === null && inFolder !== null) remove.push({ ...ref, id: inFolder.id });
        else if (held && value !== null) {
          kept.push(ref);
          leftOut.push(COPY_NOTES.folderOwnColors(ref));
        }
        continue;
      }
      put(ref, `uns:${modality === null ? key : modalityKey(modality, key)}`, held ? inFolder.id : null);
    }
    if (modality !== null && Object.keys(values).length === 0) delete modalityUns[modality];
  }
  return { save: { write: [...write.values()], replace, remove, changes: null }, kept };
}

/**
 * What a save into the folder does, grouped as its confirmation says it:
 * the elements it adds, those it replaces and removes (each written by an
 * earlier save into the folder), the changes only a copy makes (a rename,
 * a relabel or a recolor of the folder's own), and what neither saves.
 * Element names as `slot/key` (a modality's `<modality>:slot/key`).
 *
 * @param {{plan: {rows: object[]}, save: InPlaceSave, leftOut: string[], kept: object[]}} made - `planAnnDataCopy`'s,
 *   in place
 * @returns {{adds: string[], replaces: string[], removes: string[], copyOnly: string[], leftOut: string[]}}
 */
export function inPlaceSummary({ plan, save, leftOut, kept }) {
  const replaced = new Set(save.replace.map(elementKey));
  const names = save.write.map(elementKey);
  const copyOnly = [];
  const otherwise = [];
  for (const row of plan.rows) {
    if (row.status !== 'not-applied') continue;
    if (row.note?.startsWith(FOLDER_NEVER)) copyOnly.push(copyOnlyWords(row));
    else otherwise.push(`${row.name}: ${row.note}`);
  }
  const keptLines = new Set(kept.map(COPY_NOTES.folderOwnColors));
  for (const colors of kept) copyOnly.push(elementWords(colors));
  for (const line of leftOut) if (!keptLines.has(line)) otherwise.push(line);
  return {
    adds: names.filter(name => !replaced.has(name)),
    replaces: names.filter(name => replaced.has(name)),
    removes: save.remove.map(elementKey),
    copyOnly,
    leftOut: otherwise,
  };
}

/** A change only a copy makes, in a few words: "renaming cell_type to celltype". */
function copyOnlyWords(row) {
  switch (row.kind) {
    case COMPUTED_KIND: return `removing ${row.name}`;
    case 'column-renamed': return `renaming ${row.from[0]} to ${row.name}`;
    case 'categories-merged': return `merging ${row.from[0]} into ${row.name} in ${row.column}`;
    case 'categories-renamed': return `renaming ${row.from[0]} to ${row.name} in ${row.column}`;
    default: return `recoloring ${row.name}`;
  }
}

/**
 * Where a name of a planned copy cannot be a path of a file (the portable
 * element-name rule, `data/anndata/write/names.js`), one plain sentence: a
 * gene set or a user-defined field with `/` in its name. Null when every
 * name can be written.
 *
 * @param {{rows: object[]}} plan
 * @param {(name: string, what: string) => void} requireName - `requireElementKey`
 */
export function unwritableName(plan, requireName) {
  for (const row of plan.rows) {
    if (!['write', 'replace'].includes(row.status) || !['gene-set', 'user-field'].includes(row.kind)) continue;
    try {
      requireName(row.name, row.kind === 'gene-set' ? 'The gene set' : 'The field');
    } catch {
      return COPY_NOTES.unwritableName(row.kind, row.name);
    }
  }
  return null;
}
