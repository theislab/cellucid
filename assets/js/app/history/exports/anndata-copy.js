/**
 * @fileoverview The apply plan of "Save AnnData with this state…": one step
 * of a tracker applied to the dataset it was recorded on, as the rows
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
 *   under the key) leave it out, with why. One the object holds already
 *   from its result is held to the column as the apply leaves it: the apply
 *   that replaces or relabels that column takes it off the object
 *   (`remove`), with the same why.
 *   Everything after it is planned against the
 *   object with those elements written: a computed column renamed, relabeled
 *   or recolored in the session is, in the copy. `field-overlays`: renamed obs columns, then
 *   renamed categories (`categories-merged` when the new label is one the
 *   column has, or another rename of the column takes it too), then deleted
 *   fields (recorded, never applied), then user-defined fields (a column
 *   each, by its key); `gene-sets`: one row per set; `highlights`: one
 *   column per group of every page (`cellucid_highlight__<page>__<group>`);
 *   `colors`: one `column-colors` row per dataset column the view in focus
 *   recolored categories of (in the `colors` value's order), then the
 *   domain's `presentation` row; `analysis`: one `analysis-result` row a
 *   Marker genes result of the step (the docked panel's, then each window's
 *   in order; `planAnalyses`), written as scanpy keeps it
 *   (`uns['rank_genes_groups']`, the next `rank_genes_groups_2`, …), then
 *   the domain's `presentation` row; every other domain whose value at the
 *   step differs from the tracker's opening is one `presentation` row, not
 *   applied.
 * - **Statuses**: `write` (the dataset lacks it); `unchanged` (it holds it
 *   already: a copy of a copy applies nothing twice); `replace` (a column or
 *   gene set an earlier apply wrote, with `overwrite`); `remove` (a computed
 *   element it holds that no longer follows its grouping, or in a save into
 *   the folder one an earlier save wrote that the state let go); `not-applied` with
 *   the reason (a column the person made is never replaced, a column or
 *   category the dataset lacks, a deletion, a presentation domain).
 * - **Cells**: a value names cells by original position; a cell the viewer
 *   did not open (`known`: the open cells of a subsample) is unknown, so it
 *   is missing in a field's column and `<NA>` in a highlight's (a nullable
 *   boolean), never "not selected".
 * - **Computed results written** are recorded in `uns['cellucid']['computed']`
 *   (JSON text: a list of the model's `AppliedComputed`, `{id, method,
 *   recipe, keys}`, one a result, `keys` the elements of it the object
 *   holds as `slot/key`): what a later apply reads to tell its own elements
 *   from the dataset's, and what says how each array was made. The analysis
 *   results written are recorded in `uns['cellucid']['analyses']` (JSON
 *   text: a list of the model's `AppliedAnalysis`, `{kind, key,
 *   provenance}`): which `uns` records are Cellucid's, and the cells each
 *   was computed on.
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
 *   dataset lacks, a MuData modality's, one not categorical, or none of the
 *   categories recolored). The `colors` presentation row stays `not-applied`
 *   (every other color is how the data was shown), its note saying so when a
 *   field's recolors were written or any `column-colors` row is not
 *   `not-applied` (`COLORS_NOTE`).
 * - **scanpy's records that name a column** follow it, by one rule
 *   (`data/anndata/structure-homes.js` `GROUPINGS`, the packages'
 *   `computed-structures.json` `groupings`): a Marker genes record's
 *   `params.groupby`, a dendrogram's `groupby` and its key
 *   (`dendrogram_<column>`), PAGA's `groups` and its sizes' key
 *   (`<column>_sizes`), an embedding density's `covariate`, the doublet
 *   scores' `batched_by`. Each names the column as the object holds it once
 *   the apply is made (`columnNamesAfter`): a record written now (the
 *   session names its columns by their keys), one an earlier apply wrote,
 *   and the object's own, alike (`changes.groupingNames`, which the copy
 *   writes by: `write/copy.js`). A column renamed says so in its row
 *   (`RENAMED_COLUMN_NOTE`); a record of another structure is left as it
 *   is. A save into the folder renames nothing and moves no key: what it
 *   writes names its columns as the folder holds them.
 *
 * What the browser checks that the packages check differently: nothing of
 * the fingerprint (the copy is made of the dataset the history was recorded
 * on, open now), and the cells known are the open cells.
 *
 * @module app/history/exports/anndata-copy
 */

import { DOMAIN_IDS, domainName } from '../../actions/domains.js';
import { liveTracker, valuesAt, stepOf, pathTo } from '../tree.js';
import { categoryLabelText, nameKey, sameNumbers, validateRecord } from '../model.js';
import { PUSHED_METHOD } from '../../compute/methods/index.js';
import { elementKey } from '../../compute/computed-value.js';
import { STRUCTURES } from '../../compute/structures.js';
import { isLeftOutResult, readResultEnvelope } from '../../analysis/shared/analysis-result-session.js';
import { RANK_GENES_GROUPS_KEY, markersComputedOn, rankGenesGroupsOf } from '../../analysis/shared/rank-genes-groups.js';
import { ELEMENT_SLOTS, matrixRef, presentedRef, slotOnGeneAxis, varAxisOf } from '../../../data/anndata/element-slots.js';
import { MODALITY_KEY } from '../../../data/data-mapping.js';
import { folderKey, requireElementKey } from '../../../data/anndata/write/names.js';
import { requireUnsValue } from '../../../data/anndata/write/changes.js';
import { requireFrameColumns } from '../../../data/kept/computed-format.js';
import { COMPUTE_AGAIN, pagaAligned } from '../../../data/anndata/paga-record.js';
import { movedGroupingKey, renamedGrouping } from '../../../data/anndata/structure-homes.js';
import { elementOfKey } from '../../../data/anndata-cellucid-metadata.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { requireExpressionTransform } from '../../../data/expression-transform.js';
import { getCategoryColor } from '../../../data/palettes.js';
import { HEX_COLOR, bytesOfHex, hexOfBytes, hexOfRgb01 } from '../../../utils/hex-color.js';
import { GENE_SET_PREFIX, HIGHLIGHT_PREFIX } from '../../../data/anndata/reserved-names.js';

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
    + `(${COMPUTED_PLACE} › Make); then save the session with its values (Share › Results: Include), or save the AnnData again.`,
  intermediate: 'Only its recipe is here, not its values. Cellucid computes it again when its values are first needed '
    + `(${COMPUTED_PLACE} › Make); then save the session with its values (Share › Intermediates: Include), or save the AnnData again.`,
  pushed: 'Only its record is here, not its values: a notebook pushed it, and nothing computes it. Push it again, then save the session or the AnnData again.',
});
/** Why a presentation domain is not applied (the packages' words). */
export const PRESENTATION_NOTE = 'Presentation: not applied to the object.';
/** The colors row's note when a field's colors went with its column (the packages' words). */
export const COLORS_NOTE = 'The colors of the user fields written and of the dataset columns recolored go with their columns '
  + "(uns['<column>_colors']); every other color is how the data was shown: not applied to the object.";
/** The plan row of a dataset column's colors. */
const COLUMN_COLORS_KIND = 'column-colors';
/** The plan row of an analysis result written as scanpy keeps it. */
const ANALYSIS_RESULT_KIND = 'analysis-result';
/** Where the analysis results an apply or a copy wrote are recorded (`uns['cellucid']`, JSON text). */
export const ANALYSES_KEY = 'analyses';
/** The analyses' presentation row's note when a Marker genes result went as scanpy keeps it (the packages' words). */
export const ANALYSIS_NOTE = "The marker gene results are written as uns['rank_genes_groups']; the other analyses' settings and results are presentation.";
/** Why a Marker genes result a shared session left out is not written (the packages' words). */
export const ANALYSIS_LEFT_OUT_NOTE = 'Only its settings are here: the session left its result out (Share › Results: Compute on open). '
  + 'Run Marker genes again, then save the AnnData again.';
/** Why a Marker genes result not of the layout this version writes is not written (the packages' words). */
export const ANALYSIS_UNREAD_NOTE = 'This Marker genes result is not one this version reads; run Marker genes again, then save the AnnData again.';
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
const DELETION_NOTE = 'A deletion is recorded, never applied to the object: the column stays.';
const DELETED_NOTE = 'Deleted in the session.';
const PURGED_NOTE = 'Deleted for good in the session: it holds no values.';

/** A computed element as the object names it: `obsm['X_umap']`, a modality's `mod['rna'].var['x']`. */
const elementWords = ({ slot, key, modality = null }) => (modality === null ? `${slot}['${key}']` : `mod['${modality}'].${slot}['${key}']`);
const takenElementNote = element => `The object already has ${elementWords(element)} that Cellucid did not write; it is never replaced.`;
const foldedElementNote = (element, held) => `The object has ${elementWords({ ...element, key: held })}, which differs only in letter case from ${elementWords(element)}; it is never replaced.`;
const withElementNote = latent => `Written with ${elementWords(latent)}, which is not applied.`;
const groupingNotAppliedNote = column => `Computed by the groups of ${elementWords(column)}, which is not applied.`;
const groupingAbsentNote = column => `Computed by the groups of ${elementWords(column)}, which this object does not have.`;
/** The statuses of an element the `follows` rule holds to its grouping: one the apply writes, and one the object holds. */
const FOLLOWED_STATUSES = new Set(['write', 'replace', 'unchanged']);
const ownedAnalysisNote = key => `An earlier apply wrote uns['${key}'] from another result; overwrite replaces it.`;
const REPLACED_ANALYSIS_NOTE = 'Written by an earlier apply from another result; replaced.';
const unwritableGroupNote = group => `The group "${group}" cannot be a column name in a file (a / \\ < > : " | ? *, a name a file system reserves, `
  + 'or one that differs from another group only in letter case): rename the category, then run Marker genes again.';
const twiceGeneNote = gene => `The gene "${gene}" is named twice in the var names of the matrix it read; scanpy's record names each gene once.`;
const computedOnNote = (cells, nObs, geneSample) => `Computed on ${formatCount(cells)} of the ${formatCountOf(nObs, 'cell')}`
  + `${geneSample ? ' (the cells genes were read for)' : ''}.`;
const ownedElementNote = element => `An earlier apply wrote ${elementWords(element)} from another computation; overwrite replaces it.`;
const REPLACED_ELEMENT_NOTE = 'Written by an earlier apply from another computation; replaced.';
const absentColumnNote = column => `The object has no obs column "${column}".`;
const modalityColumnNote = column => `"${column}" is a column of a MuData modality; labels apply to the global obs.`;
const takenColumnNote = column => `The object already has an obs column "${column}" that Cellucid did not write; it is never replaced.`;
const numbersNote = column => `The obs column "${column}" holds numbers, not categories.`;
const noCategoryNote = (column, category) => `The obs column "${column}" has no category "${categoryLabelText(category)}".`;
const ownedNote = (name, step) => `An earlier apply (step ${step}) wrote "${name}" with other values; overwrite replaces it.`;
const takenSetNote = name => `The object already has a gene set "${name}" that no session wrote; it is never replaced.`;
const modalityColorsNote = column => `"${column}" is a column of a MuData modality; colors apply to the global obs.`;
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
/**
 * What goes with a column an apply renames (the packages' words): its
 * colors and scanpy's records that name it (`structure-homes.js`
 * `GROUPINGS`).
 */
const RENAMED_COLUMN_NOTE = "Its colors and scanpy's records that name it (marker genes, dendrogram, PAGA, embedding density, "
  + 'doublet scores) name it anew; uns records of other structures are left as they are.';
const inPlaceRelabelNote = column => `${FOLDER_NEVER} relabels its own column "${column}"; a copy does.`;
const inPlaceRecolorNote = column => `${FOLDER_NEVER} rewrites its own uns['${column}_colors']; a copy does.`;
const folderOwnColorsNote = key => `${FOLDER_NEVER} rewrites its own uns['${key}']; a copy does.`;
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
  deletion: DELETION_NOTE,
  deleted: DELETED_NOTE,
  purged: PURGED_NOTE,
  takenElement: takenElementNote,
  foldedElement: foldedElementNote,
  writtenWith: withElementNote,
  groupingNotApplied: groupingNotAppliedNote,
  groupingAbsent: groupingAbsentNote,
  ownedAnalysis: ownedAnalysisNote,
  replacedAnalysis: REPLACED_ANALYSIS_NOTE,
  unwritableGroup: unwritableGroupNote,
  unwritableRecord: unwritableRecordNote,
  geneTwice: twiceGeneNote,
  computedOn: computedOnNote,
  ownedElement: ownedElementNote,
  replacedElement: REPLACED_ELEMENT_NOTE,
  absentColumn: absentColumnNote,
  modalityColumn: modalityColumnNote,
  takenColumn: takenColumnNote,
  numbers: numbersNote,
  noCategory: noCategoryNote,
  owned: ownedNote,
  takenSet: takenSetNote,
  modalityColors: modalityColorsNote,
  notCategoricalColors: notCategoricalColorsNote,
  folderOwnElement: folderOwnElementNote,
  folderOwnColumn: folderOwnColumnNote,
  inPlaceRename: inPlaceRenameNote,
  renamedColumn: RENAMED_COLUMN_NOTE,
  inPlaceRelabel: inPlaceRelabelNote,
  inPlaceRecolor: inPlaceRecolorNote,
  folderOwnColors: folderOwnColorsNote,
  folderOwnFollower: folderOwnFollowerNote,
  missingCategories: missingCategoriesNote,
  /** A gene set's or a user field's name no file can hold: the copy is not saved (`unwritableName`). */
  unwritableName: (kind, name) => `${kind === 'gene-set' ? 'The gene set' : 'The field'} "${name}" cannot be saved in a file under that name `
    + '(a / \\ < > : " | ? * or a name a file system reserves): rename it, then save the copy.',
});

// ---------------------------------------------------------------------------
// Names and labels

const NOT_A_WORD = /[^A-Za-z0-9]+/g;

/**
 * A name as part of a column name: each run of characters other than ASCII
 * letters and digits one underscore, none at either end; `identifier` when
 * nothing is left.
 */
function columnPart(text, identifier) {
  const part = text.replace(NOT_A_WORD, '_').replace(/^_+|_+$/g, '');
  return part === '' ? identifier : part;
}

/** `name`, or `name_2`, `name_3`… -- the first not in `taken` -- added to `taken`. */
function uniqueColumn(name, taken) {
  let candidate = name;
  for (let number = 2; taken.has(candidate); number++) candidate = `${name}_${number}`;
  taken.add(candidate);
  return candidate;
}

/** A highlight group's obs column: `cellucid_highlight__<page>__<group>`. */
export function highlightColumn(page, pageId, label, groupId) {
  return `${HIGHLIGHT_PREFIX}${columnPart(page, pageId)}__${columnPart(label, groupId)}`;
}

/** Sorted as JavaScript sorts text (by UTF-16 code units). */
const sortText = values => [...values].sort();

// ---------------------------------------------------------------------------
// Choosing the step

/**
 * The tracker, branch and step an apply takes, as the packages choose them:
 * the step asked for (on the branch asked for, when both are), a branch's
 * tip, or the tracker's head on its active branch. Trackers and branches
 * by name or id.
 *
 * @param {object[]} trackers - The model's `Tracker` records
 * @param {{activeTracker?: string|null, tracker?: string|null, branch?: string|null, step?: string|null}} [options]
 * @returns {{tracker: object, live: object, branch: string, step: string}}
 */
export function chooseStep(trackers, { activeTracker = null, tracker = null, branch = null, step = null } = {}) {
  const inUse = trackers.filter(record => (record.removed ?? null) === null);
  const ref = tracker ?? activeTracker;
  const record = ref === null ? inUse[0] : inUse.find(each => each.id === ref) ?? inUse.find(each => nameKey(each.name) === nameKey(ref));
  if (record === undefined) throw new RangeError(`There is no tracker "${ref}" in this history.`);
  const live = liveTracker(record);
  const branchNamed = name => {
    const found = record.branches.find(each => each.id === name) ?? record.branches.find(each => nameKey(each.name) === nameKey(name));
    if (found === undefined) throw new RangeError(`There is no branch "${name}" in the tracker "${record.name}".`);
    return found;
  };
  if (step !== null) {
    const chosen = stepOf(live, step);
    if (branch === null) return { tracker: record, live, branch: chosen.branch, step: chosen.id };
    const on = branchNamed(branch);
    if (!pathTo(live, on.tip).some(each => each.id === chosen.id)) {
      throw new RangeError(`Step ${chosen.id} is not on the branch "${on.name}" (its path runs from the root to step ${on.tip}).`);
    }
    return { tracker: record, live, branch: on.id, step: chosen.id };
  }
  if (branch !== null) {
    const on = branchNamed(branch);
    return { tracker: record, live, branch: on.id, step: on.tip };
  }
  return { tracker: record, live, branch: record.activeBranch, step: record.headId };
}

/**
 * The dataset fields a step's state uses: every obs column and gene a view
 * colors by or filters on, or a highlight group is bound to, by the key
 * the dataset gives it (fields the session made are not listed).
 */
function requiredFields(valueOf) {
  const required = { obs: new Set(), var: new Set() };
  // A column a computation made is the session's own, as a field the person made is.
  const made = new Set((valueOf('computed')?.results ?? []).flatMap(result => result.elements.filter(element => element.slot === 'obs').map(element => element.key)));
  const add = ref => {
    if (ref !== null && typeof ref === 'object' && typeof ref.key === 'string' && Object.hasOwn(required, ref.source)) required[ref.source].add(ref.key);
  };
  for (const domain of ['filters', 'colors']) {
    for (const view of valueOf(domain)?.views ?? []) for (const entry of view ?? []) add(entry?.field ?? null);
  }
  for (const ref of valueOf('active-field')?.views ?? []) add(ref);
  for (const page of valueOf('highlights')?.pages ?? []) for (const group of page.groups ?? []) add(group.field ?? null);
  return { obs: sortText(required.obs).filter(key => !made.has(key)), var: sortText(required.var) };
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

// ---------------------------------------------------------------------------
// Computed results

/**
 * The computed results earlier applies and copies wrote into a dataset
 * (`uns['cellucid']['computed']`, JSON text: a list of the model's
 * `AppliedComputed`), oldest first.
 *
 * @param {Object|null} record - `uns['cellucid']` as plain values
 * @returns {Array<{id: string, method: string, recipe: object, keys: string[]}>}
 */
export function computedApplied(record) {
  const text = record?.[COMPUTED_KEY] ?? null;
  if (text === null) return [];
  if (typeof text !== 'string') throw new TypeError("This dataset's uns['cellucid']['computed'] must be JSON text (a list of computed results).");
  let entries;
  try {
    entries = JSON.parse(text);
  } catch {
    throw new TypeError("This dataset's uns['cellucid']['computed'] is not JSON.");
  }
  if (!Array.isArray(entries)) throw new TypeError("This dataset's uns['cellucid']['computed'] must be a list of computed results.");
  entries.forEach((entry, index) => validateRecord('AppliedComputed', entry, `computed[${index}]`));
  return entries;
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
 * folder replace or remove (30_writing_in_place.md).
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
 * (`STRUCTURES[…].with`). The `follows` rule needs the labels plan, and is
 * decided after it (`followLabelings`). In a save into the folder
 * (`inPlace`, `inPlaceOwned`'s) an element it holds is replaced only where
 * an earlier save into it wrote it, whatever `overwrite` says; every other
 * it holds is its own (`replaces`: the id the folder's marks name now).
 * A column of a result that the step renames, which the object holds under
 * its new name from that result already (an earlier apply renamed it, and
 * its record with it: `computedRows`), is there already (`unchanged`).
 *
 * @param {{results: ReadonlyArray<Object>}|null|undefined} value - The step's `computed` value
 * @param {CopyTarget} target
 * @param {boolean} overwrite
 * @param {ReturnType<typeof inPlaceOwned>|null} inPlace - Null for a copy
 * @param {ReadonlyMap<string, string>} renamed - The obs columns the step renames, each to its new name
 * @returns {Array<{result: Object, decided: Array<{element: Object, ref: {slot: string, key: string, modality: string|null},
 *   name: string, status: string, note: string|null, replaces: string|null}>}>}
 */
function decideComputed(value, target, overwrite, inPlace, renamed) {
  const owner = new Map();
  for (const entry of computedApplied(target.cellucid)) for (const name of entry.keys) owner.set(name, entry.id);
  /** Whether the object holds the obs column `key` of the result `id` under the name the step renames it to. */
  const heldRenamed = (ref, id) => {
    const to = ref.slot === 'obs' && ref.modality === null ? renamed.get(ref.key) : undefined;
    if (to === undefined) return false;
    const now = { slot: 'obs', key: to, modality: null };
    return owner.get(elementKey(now)) === id && heldKey(target, now) === to;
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
      if (held === null && heldRenamed(ref, result.id)) {
        status = 'unchanged';
      } else if (held !== null && held !== ref.key) {
        status = 'not-applied';
        note = COPY_NOTES.foldedElement(ref, held);
      } else if (held !== null && by === result.id) {
        status = 'unchanged';
      } else if (held !== null && inPlace !== null && !inPlace.has(name)) {
        status = 'not-applied';
        note = COPY_NOTES.folderOwnElement(ref);
      } else if (held !== null && inPlace === null && by === undefined) {
        status = 'not-applied';
        note = COPY_NOTES.takenElement(ref);
      } else if (!target.carried(result.id)) {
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
      if ((status === 'write' || status === 'replace') && STRUCTURES[element.structure]?.form === 'frame') {
        // Its columns are checked where they are kept; a session file made elsewhere is checked again here, as its defect.
        const about = element.about ?? {};
        requireFrameColumns(about.columns, Array.isArray(about.shape) ? about.shape[1] : about.columns?.length ?? 0, `The session's ${elementWords(ref)}`);
      }
      return { element, ref, name, status, note, replaces };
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

/**
 * By the obs column the object holds now, each label an earlier apply gave a
 * category, and the category it was before any apply renamed it: the
 * renames earlier applies recorded (`Provenance.renamed`, oldest first),
 * each column followed through the applies that renamed it. A category
 * renamed counts as itself (`followLabelings`), whatever step renamed it.
 *
 * @param {ReadonlyArray<{kind: string, column: string|null, from: string, to: string}>} earlier
 * @returns {Map<string, Map<string, string>>}
 */
function earlierLabels(earlier) {
  const byColumn = new Map();
  for (const { kind, column, from, to } of earlier) {
    if (kind === 'column') {
      if (byColumn.has(from)) byColumn.set(to, byColumn.get(from));
      byColumn.delete(from);
    } else if (kind === 'category') {
      if (!byColumn.has(column)) byColumn.set(column, new Map());
      const labels = byColumn.get(column);
      labels.set(to, labels.get(from) ?? from);
    }
  }
  return byColumn;
}

/**
 * The `follows` rule: an element by the categories of the labeling its
 * result read (`STRUCTURES[…].follows === 'labeling'`: a graph of groups,
 * each group's size) is written only where that column, as this apply
 * leaves the object, holds exactly the categories the element records
 * (`about.groups`, `about.categories`), in order, a category the session
 * renames counting as itself: in this apply, or in an earlier one, whose
 * label the column holds now. The column is the one the object holds
 * under the element's key before the apply (or that this apply renames to
 * it, or an earlier one renamed from it); a rename the apply makes takes
 * the element along, and it names the column by its new name (its record
 * and key as `GROUPINGS` says, in the copy; `groups` in the object's record
 * of computed results, `computedRows`). Otherwise it is not applied, with
 * why: the grouping is a computed element this apply does not write, the
 * object has no such column, or its categories are others (merged, added,
 * dropped, reordered: `pagaAligned`, the one rule the overlay draws by).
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
 * column, which an apply never relabels: held to its categories as computed
 * or stored.
 *
 * @param {ReturnType<typeof decideComputed>} results
 * @param {{target: CopyTarget, labels: Awaited<ReturnType<typeof planLabels>>,
 *   inPlace: ReturnType<typeof inPlaceOwned>|null, earlier: ReadonlyArray<Object>}} after - The object with the computed
 *   columns written, the labels plan over it, in a save into the folder what earlier saves into it wrote (null for a
 *   copy), and the renames earlier applies recorded (`Provenance.renamed`, oldest first)
 * @returns {Promise<{result: null, decided: Array<Object>}|null>} The elements the object's record lists that no
 *   result of the step decides and that no longer follow their grouping, decided as a result's are (`remove`, or
 *   `not-applied` for the folder's own); null when there are none
 */
async function followLabelings(results, { target, labels, inPlace, earlier }) {
  const decided = results.flatMap(each => each.decided);
  const restored = earlierLabels(earlier);
  /** A computed column of the step under `key`, of `modality`'s own or the dataset's. */
  const computedGrouping = (key, modality) => decided.find(entry => entry.ref.slot === 'obs' && entry.ref.key === key && entry.ref.modality === modality);
  const before = new Map([...labels.rename].map(([from, to]) => [to, from]));
  // A name an earlier apply renamed, to the column the object holds by it now.
  const heldAs = columnNamesAfter(target.obsColumns, new Map(), earlier);
  /**
   * Why an element by `groups`' `categories` does not follow the column as this apply leaves it, or null when it
   * does. `heldAlready`: the object holds it (its grouping, where not applied, is the object's own column).
   */
  const unfollowedNote = async (ref, { groups, categories }, heldAlready) => {
    const { modality } = ref;
    const column = { slot: 'obs', key: groups, modality };
    const grouping = computedGrouping(groups, modality);
    if (!heldAlready && grouping !== undefined && grouping.status === 'not-applied') return COPY_NOTES.groupingNotApplied(column);
    const recorded = categories.map(String);
    if (modality !== null) {
      // A modality's obs is never relabeled by an apply: its column, as this apply writes it or as stored, holds the
      // categories recorded, in order, read as the page presents it (`obs['rna:cell_type']`).
      const shown = presentedRef(column).key;
      const written = grouping !== undefined && (grouping.status === 'write' || grouping.status === 'replace');
      let held = null;
      if (written) held = await target.computedColumn({ slot: 'obs', key: shown });
      else if (target.keysOf({ slot: 'obs', modality }).includes(groups)) held = await target.column(shown);
      if (held === null) return COPY_NOTES.groupingAbsent(column);
      return pagaAligned({ key: ref.key, groups, n: recorded.length, recorded, again: COMPUTE_AGAIN }, held.kind === 'categorical' ? held.categories.map(categoryLabelText) : null);
    }
    // The column the key names in the object before the apply: held under it, renamed to it by this apply, or
    // renamed from it by an earlier one. A rename takes the element along with it.
    const source = target.obsColumns.includes(groups) ? groups : before.get(groups) ?? heldAs.get(groups) ?? null;
    const stored = source === null ? null : await target.column(source);
    if (stored === null) return COPY_NOTES.groupingAbsent(column);
    if (stored.kind !== 'categorical') return pagaAligned({ key: ref.key, groups, n: recorded.length }, null);
    // A category an earlier apply renamed is the one it was renamed from.
    const earlier = restored.get(source) ?? new Map();
    const held = stored.categories.map(categoryLabelText).map(label => earlier.get(label) ?? label);
    const relabeled = labels.relabels.get(source) ?? null;
    // A category renamed counts as itself; categories merged by the apply are fewer, and say so.
    const merged = relabeled !== null && relabeled.categories.length !== held.length;
    return pagaAligned({ key: ref.key, groups, n: recorded.length, recorded, again: COMPUTE_AGAIN }, merged ? relabeled.categories.map(categoryLabelText) : held);
  };
  /** An element the object holds that no longer follows its grouping: taken off, or, the folder's own, kept. */
  const unfollowed = (entry, note) => {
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
  /** The elements a result of the step holds to its labeling here: the record's labeling of them is not asked. */
  const examined = new Set();
  for (const entry of decided) {
    if (STRUCTURES[entry.element.structure]?.follows !== 'labeling' || !FOLLOWED_STATUSES.has(entry.status)) continue;
    examined.add(entry.name);
    const labeling = entry.element.about ?? {};
    if (typeof labeling.groups !== 'string' || !Array.isArray(labeling.categories)) {
      throw new TypeError(`The session's ${elementWords(entry.ref)} is by the categories of a labeling, and does not say which (its about's groups and categories).`);
    }
    const heldAlready = entry.status === 'unchanged';
    const note = await unfollowedNote(entry.ref, labeling, heldAlready);
    if (note === null) continue;
    if (heldAlready) {
      unfollowed(entry, note);
    } else {
      entry.status = 'not-applied';
      entry.note = note;
    }
  }
  // Every other element the object's record lists by a labeling, by the labeling the record keeps with it.
  const decidedByName = new Map(decided.map(entry => [entry.name, entry]));
  const held = [];
  for (const applied of computedApplied(target.cellucid)) {
    for (const follower of applied.follows) {
      const other = decidedByName.get(follower.key);
      if (examined.has(follower.key) || (other !== undefined && other.status !== 'not-applied')) continue;
      const ref = elementOfKey(follower.key);
      if (ref === null || heldKey(target, ref) !== ref.key) continue;
      const note = await unfollowedNote(ref, follower, true);
      if (note !== null) held.push(unfollowed({ element: null, ref, name: follower.key, status: null, note: null, replaces: null }, note));
    }
  }
  return held.length === 0 ? null : { result: null, decided: held };
}

/**
 * The elements a save into the folder removes: each one an earlier save
 * into it wrote of a computed result (`inPlaceOwned`, and
 * `uns['cellucid']['computed']` lists the key under the id both marks
 * name), that no result of the step holds, and whose result a step on the
 * path from the tracker's opening to this step mounted: the state removed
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
  const keysOfResult = new Map(computedApplied(target.cellucid).map(entry => [entry.id, new Set(entry.keys)]));
  const removed = [];
  for (const [name, { id, element }] of owned) {
    if (held.has(name) || keysOfResult.get(id)?.has(name) !== true || !mountedOnPath.has(id)) continue;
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
 * moved onto a key another entry lists takes that key off it). A save into
 * the folder moves no key.
 *
 * @param {ReturnType<typeof decideComputed>} results - With the record's followers `followLabelings` decided
 * @param {CopyTarget} target
 * @param {ReadonlyMap<string, string>} names - Each column name that names another column once the apply is made,
 *   to that name (`columnNamesAfter`)
 * @param {ReturnType<typeof removedInPlace>|null} [removed] - A save into the folder's removals; null for a copy
 * @returns {{rows: object[], written: object[], present: object[], left: object[], record: string|null}}
 *   `written`: the elements written or replaced; `present`: those and the ones the object holds already
 *   (`unchanged`); `left`: the elements it does not write (not applied, or taken off the object); `record`: the JSON text of
 *   `uns['cellucid']['computed']` once applied, or null when it stays as it is
 */
function computedRows(results, target, names, removed = null) {
  const inPlace = removed !== null;
  const earlier = computedApplied(target.cellucid);
  const rows = [];
  const written = [];
  const present = [];
  const left = [];
  /** id -> {method, recipe, keys, follows} of what this apply writes. */
  const wrote = new Map();
  /** What this apply takes off the object: an element the `follows` rule finds stale, and the folder's removals. */
  const dropped = new Set((removed ?? []).map(entry => entry.name));
  for (const { result, decided } of results) {
    const scoped = result?.recipe?.scope?.n ?? null;
    for (const { element, ref, name, status, note } of decided) {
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
      if (!wrote.has(result.id)) wrote.set(result.id, { method: result.method, recipe: result.recipe, keys: [], follows: [] });
      const entry = wrote.get(result.id);
      entry.keys.push(name);
      if (STRUCTURES[element.structure]?.follows === 'labeling') {
        entry.follows.push({ key: name, groups: element.about.groups, categories: element.about.categories.map(String) });
      }
    }
  }
  for (const { name } of removed ?? []) {
    rows.push({ kind: COMPUTED_KIND, domain: 'computed', name, column: null, from: [], cells: null, status: 'remove', note: REMOVED_IN_PLACE_NOTE });
  }
  /** A key as the object holds it once the apply's renames are made. */
  const renamedKey = name => {
    const element = elementOfKey(name);
    if (inPlace || element === null || element.modality !== null) return name;
    const to = element.slot === 'obs' ? names.get(element.key) : element.slot === 'uns' ? movedGroupingKey(element.key, names) : null;
    return to === undefined || to === null ? name : elementKey({ ...element, key: to });
  };
  /** A labeling an element follows, as the object names it once the apply is made (a modality's column is never renamed). */
  const renamedFollower = follower => {
    const to = elementOfKey(follower.key)?.modality === null ? names.get(follower.groups) : undefined;
    return to === undefined ? follower : { ...follower, groups: to };
  };
  const renames = earlier.some(entry => entry.keys.some(name => renamedKey(name) !== name)
    || entry.follows.some(follower => renamedFollower(follower) !== follower));
  if (wrote.size === 0 && dropped.size === 0 && !renames) return { rows, written, present, left, record: null };
  // The record: each earlier result with the keys it still holds, then what this apply wrote.
  const taken = new Set([...wrote.values()].flatMap(entry => entry.keys));
  // What an earlier save into the folder wrote and the folder no longer holds.
  const absent = new Set(inPlace ? (target.inPlace ?? []).filter(entry => entry.element === null).map(entry => entry.key) : []);
  const holds = name => !taken.has(name) && !dropped.has(name) && !absent.has(name);
  const entries = [];
  for (const entry of earlier) {
    const kept = entry.keys.filter(holds);
    const follows = entry.follows.filter(follower => holds(follower.key));
    const again = wrote.get(entry.id);
    if (again !== undefined) {
      entries.push({ id: entry.id, method: again.method, recipe: again.recipe, keys: [...kept, ...again.keys], follows: [...follows, ...again.follows] });
      wrote.delete(entry.id);
    } else if (kept.length > 0) {
      entries.push({ ...entry, keys: kept, follows });
    }
  }
  for (const [id, entry] of wrote) entries.push({ id, ...entry });
  // A key moved onto another the record lists replaces it there, as the copy writes it.
  const movedOnto = new Set(entries.flatMap(entry => entry.keys.filter(name => renamedKey(name) !== name).map(renamedKey)));
  const record = entries.map(entry => {
    const kept = entry.keys.filter(name => renamedKey(name) !== name || !movedOnto.has(name));
    return { ...entry, keys: kept.map(renamedKey), follows: entry.follows.filter(follower => kept.includes(follower.key)).map(follower => ({ ...renamedFollower(follower), key: renamedKey(follower.key) })) };
  }).filter(entry => entry.keys.length > 0);
  record.forEach((entry, index) => validateRecord('AppliedComputed', entry, `computed[${index}]`));
  return { rows, written, present, left, record: JSON.stringify(record) };
}

// ---------------------------------------------------------------------------
// Analysis results: Marker genes as scanpy keeps them

/**
 * The analysis results earlier applies and copies wrote into a dataset as
 * scanpy keeps them (`uns['cellucid']['analyses']`, JSON text: a list of
 * the model's `AppliedAnalysis`), oldest first.
 *
 * @param {Object|null} record - `uns['cellucid']` as plain values
 * @returns {Array<{kind: string, key: string, provenance: {cells: number, scope: string|null, gene_sample: boolean}}>}
 */
export function analysesApplied(record) {
  const text = record?.[ANALYSES_KEY] ?? null;
  if (text === null) return [];
  if (typeof text !== 'string') throw new TypeError("This dataset's uns['cellucid']['analyses'] must be JSON text (a list of analysis results).");
  let entries;
  try {
    entries = JSON.parse(text);
  } catch {
    throw new TypeError("This dataset's uns['cellucid']['analyses'] is not JSON.");
  }
  if (!Array.isArray(entries)) throw new TypeError("This dataset's uns['cellucid']['analyses'] must be a list of analysis results.");
  entries.forEach((entry, index) => validateRecord('AppliedAnalysis', entry, `analyses[${index}]`));
  return entries;
}

/**
 * The Marker genes results of an `analysis` value, in the order an apply
 * writes them: the docked panel's, then each window's, window 1 first.
 *
 * @param {unknown} value - The step's `analysis` value
 * @returns {unknown[]} Each result as the value holds it (an envelope, or the record of one left out)
 */
function markersResultsOf(value) {
  const docked = value?.docked?.modes ?? {};
  const results = Object.values(docked).map(mode => mode?.result ?? null);
  for (const window of value?.windows ?? []) results.push(window?.result ?? null);
  return results.filter(result => result !== null && typeof result === 'object' && result.kind === 'markers');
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
 * Why a record cannot be written as a file holds it (`write/names.js`: a
 * group's `pts` column is a path; a data frame's index names each gene
 * once), in the packages' words; null when it can.
 */
function unwritableRecordNote(record) {
  const groups = record.pts.$frame.columns.map(column => column.name);
  const folded = new Map();
  for (const group of groups) {
    try {
      requireElementKey(group, 'The group');
    } catch {
      return COPY_NOTES.unwritableGroup(group);
    }
    if (folded.has(folderKey(group)) || group === '_index') return COPY_NOTES.unwritableGroup(group);
    folded.set(folderKey(group), group);
  }
  const seen = new Set();
  for (const gene of record.pts.$frame.index) {
    if (seen.has(gene)) return COPY_NOTES.geneTwice(gene);
    seen.add(gene);
  }
  return null;
}

/**
 * One `analysis-result` row a Marker genes result of the step, written as
 * scanpy keeps it (`shared/rank-genes-groups.js`): under
 * `rank_genes_groups`, the next under `rank_genes_groups_2`, …, each the
 * first key the object holds as Cellucid's (`uns['cellucid']['analyses']`
 * lists it) or does not hold, letter case folded; a key the object holds of
 * its own is passed over, never written. Its row is `write`, `unchanged`
 * (the object's record there holds the same values: compared, not hashed),
 * `replace` (other values, with `overwrite`) or `not-applied`: other values
 * without it, a result the session left out (`ANALYSIS_LEFT_OUT_NOTE`) or of
 * another layout (`ANALYSIS_UNREAD_NOTE`), a group or gene no file can name.
 * Its `cells` are the cells it was computed on, its note says so when they
 * are not every cell of the object. Its `params.groupby` names the column
 * as the object holds it once the apply is made (`names`), and the record
 * the object holds is compared as the copy leaves it. In a save into the folder (`inPlace`) a
 * key is the folder's own unless an earlier save into it wrote it, and one
 * that did is replaced whatever `overwrite` says.
 *
 * @param {unknown} value - The step's `analysis` value
 * @param {CopyTarget} target
 * @param {{overwrite: boolean, matrix: string, taken: Iterable<string>, inPlace?: ReturnType<typeof inPlaceOwned>|null,
 *   names?: ReadonlyMap<string, string>}} options -
 *   `matrix`: the mapped matrix at the step (`X`, `raw`, `layer:<name>`), what a result of the mapped one read;
 *   `taken`: `uns` keys the rest of the copy writes; `names`: the name each column a record names has once the apply
 *   is made (`columnNamesAfter`): a record names the column it grouped by so, and one the object holds is compared
 *   as the copy leaves it
 * @returns {Promise<{rows: object[], uns: Record<string, unknown>, record: string|null}>}
 */
async function planAnalyses(value, target, { overwrite, matrix, taken, inPlace = null, names = new Map() }) {
  const earlier = analysesApplied(target.cellucid);
  const listed = new Map(earlier.map(entry => [entry.key, entry]));
  const stored = target.keysOf({ slot: 'uns', modality: null });
  const ours = key => (inPlace === null ? listed.has(key) : listed.has(key) && inPlace.has(`uns/${key}`));
  const own = new Set(stored.filter(key => !ours(key)).map(folderKey));
  const used = new Set([...taken].map(folderKey));
  const rows = [];
  const uns = {};
  const wrote = new Map();
  const nextKey = () => {
    for (let number = 1; ; number++) {
      const key = number === 1 ? RANK_GENES_GROUPS_KEY : `${RANK_GENES_GROUPS_KEY}_${number}`;
      if (own.has(folderKey(key)) || used.has(folderKey(key))) continue;
      used.add(folderKey(key));
      return key;
    }
  };
  for (const envelope of markersResultsOf(value)) {
    const row = (name, status, note = null, cells = null) => ({
      kind: ANALYSIS_RESULT_KIND, domain: 'analysis', name: `uns/${name}`, column: null, from: [], cells, status, note,
    });
    if (isLeftOutResult(envelope)) {
      rows.push(row(RANK_GENES_GROUPS_KEY, 'not-applied', ANALYSIS_LEFT_OUT_NOTE));
      continue;
    }
    let result;
    try {
      result = readResultEnvelope(envelope, 'markers');
    } catch {
      rows.push(row(RANK_GENES_GROUPS_KEY, 'not-applied', ANALYSIS_UNREAD_NOTE));
      continue;
    }
    const read = result.metadata.matrix === 'mapped' ? matrix : result.metadata.matrix;
    const grouped = result.metadata.groupBy;
    const record = rankGenesGroupsOf(result, { matrix: read, idOf: target.geneIdOf(read), groupby: names.get(grouped) ?? grouped });
    const { cells, geneSample } = markersComputedOn(result);
    const unwritable = COPY_NOTES.unwritableRecord(record);
    if (unwritable !== null) {
      rows.push(row(RANK_GENES_GROUPS_KEY, 'not-applied', unwritable, cells));
      continue;
    }
    // Every value it writes as `write/changes.js` takes it: a record that would fail there is a defect here.
    requireUnsValue(record, `uns['${RANK_GENES_GROUPS_KEY}']`);
    const key = nextKey();
    const cellsOpen = envelope.provenance?.cells ?? null;
    const provenance = {
      cells,
      scope: cellsOpen === null || cellsOpen.open === cellsOpen.of ? null : cellsOpen.digest,
      gene_sample: geneSample,
    };
    const computedOn = cells === target.nObs ? null : COPY_NOTES.computedOn(cells, target.nObs, geneSample);
    const write = (status, note) => {
      uns[key] = record;
      wrote.set(key, { kind: 'markers', key, provenance });
      rows.push(row(key, status, note, cells));
    };
    if (!ours(key)) write('write', computedOn);
    else if (sameUnsValue(renamedGrouping(await target.analysisRecord(key), names), record)) rows.push(row(key, 'unchanged', computedOn, cells));
    else if (inPlace !== null) write('replace', REPLACED_IN_PLACE_NOTE);
    else if (overwrite) write('replace', COPY_NOTES.replacedAnalysis);
    else rows.push(row(key, 'not-applied', COPY_NOTES.ownedAnalysis(key), cells));
  }
  if (wrote.size === 0) return { rows, uns, record: null };
  const entries = [...earlier.map(entry => wrote.get(entry.key) ?? entry), ...[...wrote.values()].filter(entry => !listed.has(entry.key))];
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
 * The renames and deletions of a `field-overlays` value as rows against the
 * dataset's obs; `earlier` lists the renames earlier applies recorded. A save into the
 * folder (`inPlace`) renames no column, and relabels only a column it may
 * write (`inPlace.relabels`: one this save writes, or an earlier save into
 * the folder wrote); every other is not applied, saying a copy does it.
 *
 * @param {{relabels: (column: string) => boolean}|null} [inPlace]
 */
async function planLabels(overlays, target, earlier, inPlace = null) {
  const present = target.obsColumns;
  const presentSet = new Set(present);
  const absent = column => {
    if (!presentSet.has(column) && target.modalityColumns.has(column)) return COPY_NOTES.modalityColumn(column);
    if (!presentSet.has(column)) return COPY_NOTES.absentColumn(column);
    return null;
  };
  const earlierColumns = earlier.filter(entry => entry.kind === 'column').map(entry => [entry.from, entry.to]);
  const earlierCategories = new Set(earlier.filter(entry => entry.kind === 'category').map(entry => `${entry.column}\u0000${entry.from}\u0000${entry.to}`));
  const rows = [];
  const rename = new Map();
  const renamed = [];

  // Columns: every applicable rename at once (two swapped names apply).
  const sources = new Set(overlays.renamedFields
    .filter(entry => entry.source === 'obs' && entry.name !== entry.key && presentSet.has(entry.key)).map(entry => entry.key));
  const kept = new Set(present.filter(name => !sources.has(name)));
  const targets = new Set();
  for (const { source, key, name } of overlays.renamedFields) {
    if (source === 'var') {
      rows.push(labelRow('column-renamed', name, 'not-applied', { from: [key], note: COPY_NOTES.geneName }));
      continue;
    }
    if (name === key) continue;
    const reason = absent(key);
    if (reason === null && inPlace !== null) {
      rows.push(labelRow('column-renamed', name, 'not-applied', { from: [key], note: COPY_NOTES.inPlaceRename(key) }));
    } else if (reason === null) {
      if (kept.has(name) || targets.has(name)) {
        rows.push(labelRow('column-renamed', name, 'not-applied', { from: [key], note: COPY_NOTES.takenColumn(name) }));
        continue;
      }
      targets.add(name);
      rename.set(key, name);
      renamed.push({ kind: 'column', column: null, from: key, to: name });
      rows.push(labelRow('column-renamed', name, 'write', { from: [key], note: COPY_NOTES.renamedColumn }));
    } else if (presentSet.has(name) && earlierColumns.some(([from, to]) => from === key && to === name)) {
      rows.push(labelRow('column-renamed', name, 'unchanged', { from: [key] }));
    } else {
      rows.push(labelRow('column-renamed', name, 'not-applied', { from: [key], note: reason }));
    }
  }

  // Categories, in the column each is in once the columns are renamed.
  const earlierNames = new Map(earlierColumns);
  const byColumn = new Map();
  const targetsOf = new Map();
  for (const entry of overlays.renamedCategories) {
    if (entry.source !== 'obs') continue;
    if (!targetsOf.has(entry.field)) targetsOf.set(entry.field, []);
    targetsOf.get(entry.field).push(categoryLabelText(entry.name));
  }
  for (const { source, field, category, name } of overlays.renamedCategories) {
    const extra = { column: field, from: [categoryLabelText(category)] };
    if (source === 'var') {
      rows.push(labelRow('categories-renamed', categoryLabelText(name), 'not-applied', { ...extra, note: COPY_NOTES.geneCategory }));
      continue;
    }
    const before = presentSet.has(field) ? field : earlierNames.get(field) ?? field;
    const after = rename.get(before) ?? before;
    const reason = absent(before);
    if (reason !== null) {
      rows.push(labelRow('categories-renamed', categoryLabelText(name), 'not-applied', { ...extra, note: reason }));
      continue;
    }
    const column = await target.column(before);
    const labels = column === null ? null : labelsOf(column);
    if (labels === null) {
      rows.push(labelRow('categories-renamed', categoryLabelText(name), 'not-applied', { column: after, from: [categoryLabelText(category)], note: COPY_NOTES.numbers(after) }));
      continue;
    }
    const ids = labels.map(categoryLabelText);
    const hasFrom = ids.includes(categoryLabelText(category));
    const hasTo = ids.includes(categoryLabelText(name));
    const shared = targetsOf.get(field).filter(id => id === categoryLabelText(name)).length > 1;
    // Into a category the column holds beside it, or the same as another
    // rename of the column: two categories become one. Once applied, the
    // source is gone and only the shared target tells.
    const merged = shared || (hasFrom && hasTo && categoryLabelText(category) !== categoryLabelText(name));
    const kind = merged ? 'categories-merged' : 'categories-renamed';
    if (hasFrom && inPlace !== null && !inPlace.relabels(before)) {
      rows.push(labelRow(kind, categoryLabelText(name), 'not-applied', { column: after, from: [categoryLabelText(category)], note: COPY_NOTES.inPlaceRelabel(after) }));
    } else if (hasFrom) {
      if (!byColumn.has(before)) byColumn.set(before, { column, renames: [] });
      byColumn.get(before).renames.push([category, name]);
      renamed.push({ kind: 'category', column: after, from: categoryLabelText(category), to: categoryLabelText(name) });
      rows.push(labelRow(kind, categoryLabelText(name), 'write', { column: after, from: [categoryLabelText(category)], cells: countOf(column, category) }));
    } else if (hasTo && earlierCategories.has(`${after}\u0000${categoryLabelText(category)}\u0000${categoryLabelText(name)}`)) {
      rows.push(labelRow(kind, categoryLabelText(name), 'unchanged', { column: after, from: [categoryLabelText(category)] }));
    } else {
      rows.push(labelRow(kind, categoryLabelText(name), 'not-applied', { column: after, from: [categoryLabelText(category)], note: COPY_NOTES.noCategory(after, category) }));
    }
  }
  const replaced = new Map();
  // Each relabeled categorical's count of categories before, its first
  // category before a category after, and its categories after as labels
  // (a text column has none).
  const relabels = new Map();
  for (const [name, { column, renames }] of byColumn) {
    if (column.kind === 'categorical') {
      const made = renamedCategorical(column, renames);
      replaced.set(name, made.column);
      relabels.set(name, { before: column.categories.length, sources: made.sources, categories: made.labels });
    } else {
      replaced.set(name, renamedText(column, renames));
    }
  }
  for (const entry of overlays.deletedFields) rows.push(labelRow('field-deleted', entry.key, 'not-applied', { note: COPY_NOTES.deletion }));
  return { rows, rename, replaced, relabels, renamed };
}

/**
 * Each name a record may give an obs column by that names another column
 * once this apply is made, to that column's name there: what scanpy's
 * records that name a column are held to (`structure-homes.js`
 * `GROUPINGS`), the same in cellucid-python (`anndata_session/_groupings.py`
 * `column_names_after`) and cellucid-r (`R/groupings.R`
 * `.column_names_after`):
 *
 * - a column this apply renames, to its new name;
 * - a name an earlier apply renamed (`Provenance.renamed`, followed through
 *   every later one) that the object does not hold, to the name its column
 *   has now, as this apply leaves it: a record written now from the
 *   session names a column by the session's key, which may be one an
 *   earlier apply of another step renamed (a Marker genes result of a
 *   branch that never renamed it).
 *
 * @param {ReadonlyArray<string>} columns - The object's obs columns, the computed ones the apply writes among them
 * @param {ReadonlyMap<string, string>} rename - The columns this apply renames, each to its new name
 * @param {ReadonlyArray<{kind: string, from: string, to: string}>} earlier - Every earlier apply's renames, oldest first
 * @returns {Map<string, string>}
 */
function columnNamesAfter(columns, rename, earlier) {
  const held = new Set(columns);
  /** Each name an earlier apply renamed, to the name its column has after every later one. */
  const now = new Map();
  for (const { kind, from, to } of earlier) {
    if (kind !== 'column') continue;
    for (const [name, current] of now) if (current === from) now.set(name, to);
    now.set(from, to);
  }
  const names = new Map(rename);
  for (const [name, current] of now) {
    if (!held.has(name) && held.has(current)) names.set(name, rename.get(current) ?? current);
  }
  return names;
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
 * A column left as it is keeps its colors. The `uns` changes a copy writes
 * (`CopyChanges.uns`): each key to its colors, or null to remove one the
 * dataset holds.
 *
 * @param {CopyTarget} target
 * @param {{replaced: Map, relabels: Map, rename: Map}} labels - `planLabels`'
 * @param {Array<{name: string, colors: string[]|null}>} written - The columns written or replaced
 * @param {Map<string, string[]>} [recolor] - The dataset columns recolored, by their name after the renames
 * @returns {Promise<Record<string, string[]|null>>}
 */
async function colorChanges(target, labels, written, recolor = new Map()) {
  const changed = await nextColors(target, labels, written, recolor);
  const held = new Set(target.unsKeys);
  const uns = {};
  for (const [column, colors] of changed) {
    const key = `${column}_colors`;
    if (colors !== null) uns[key] = colors;
    else if (held.has(key)) uns[key] = null;
  }
  return uns;
}

/** A column's colors the dataset holds (`uns['<column>_colors']` as text), or null. */
async function heldColors(target, column) {
  if (!Array.isArray(target.unsKeys)) throw new TypeError('A copy target names its uns keys (unsKeys).');
  return target.unsKeys.includes(`${column}_colors`) ? target.colors(column) : null;
}

/** The colors `colorChanges` leaves, by column: each column whose colors change, to its colors or null (none). */
async function nextColors(target, labels, written, recolor) {
  const changed = new Map();
  const colorsOf = async column => (changed.has(column) ? changed.get(column) : heldColors(target, column));
  for (const name of labels.replaced.keys()) {
    const relabel = labels.relabels.get(name);
    if (relabel === undefined) {
      changed.set(name, null);
      continue;
    }
    if (relabel.sources.length === relabel.before) continue;
    const colors = await colorsOf(name);
    changed.set(name, colors === null || colors.length < relabel.before ? null : relabel.sources.map(at => colors[at]));
  }
  const moved = new Map();
  for (const old of labels.rename.keys()) moved.set(old, await colorsOf(old));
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
 * `not-applied` (with the reason) for a column the dataset lacks, a MuData
 * modality's column, a column that is not categorical, or one with none of
 * the categories recolored. A save into the folder (`inPlace`) writes no
 * colors over the folder's own `uns['<column>_colors']`: not applied, a
 * copy does it.
 *
 * @param {Map<string, {colors: Map<string, string>, labels: Map<string, unknown>}>} recolored
 * @param {CopyTarget} target
 * @param {{replaced: Map, relabels: Map, rename: Map}} labels - `planLabels`'
 * @param {Map<string, string>} earlierNames - Columns earlier applies renamed, old name to new
 * @param {ReturnType<typeof inPlaceOwned>|null} [inPlace]
 * @returns {Promise<{rows: object[], recolor: Map<string, string[]>}>}
 */
async function planColumnColors(recolored, target, labels, earlierNames, inPlace = null) {
  const present = new Set(target.obsColumns);
  const wouldHold = await nextColors(target, labels, [], new Map());
  const rows = [];
  const recolor = new Map();
  const row = (name, status, note = null) => ({ kind: COLUMN_COLORS_KIND, domain: 'colors', name, column: null, from: [], cells: null, status, note });
  for (const [key, given] of recolored) {
    const before = present.has(key) ? key : earlierNames.get(key) ?? key;
    const after = labels.rename.get(before) ?? before;
    if (!present.has(before)) {
      rows.push(row(after, 'not-applied', target.modalityColumns.has(key) ? COPY_NOTES.modalityColors(key) : COPY_NOTES.absentColumn(key)));
      continue;
    }
    const column = await target.column(before);
    if (column === null || column.kind !== 'categorical') {
      rows.push(row(after, 'not-applied', COPY_NOTES.notCategoricalColors(after)));
      continue;
    }
    const relabel = labels.relabels.get(before);
    const count = column.categories.length;
    const categories = relabel === undefined ? column.categories : relabel.categories;
    const sources = relabel === undefined ? categories.map((_, index) => index) : relabel.sources;
    const palette = openingPalette(await heldColors(target, before), count);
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
    const holds = wouldHold.has(after) ? wouldHold.get(after) : await heldColors(target, after);
    if (sameArray(holds, shown)) {
      rows.push(row(after, 'unchanged', note));
      continue;
    }
    if (inPlace !== null && target.unsKeys.includes(`${after}_colors`) && !inPlace.has(`uns/${after}_colors`)) {
      rows.push(row(after, 'not-applied', COPY_NOTES.inPlaceRecolor(after)));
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
  if (!Array.isArray(perView)) throw new TypeError("This session's colors value views must be a list.");
  const focus = views === null || views === undefined ? 0 : views.focus;
  if (!Number.isSafeInteger(focus) || focus < 0) throw new TypeError("This session's views value focus must be a non-negative whole number.");
  if (focus >= perView.length) throw new TypeError(`This session's colors value holds ${formatCountOf(perView.length, 'view')}, and the view in focus is view ${focus}.`);
  for (const entry of perView[focus]) {
    const field = entry?.field;
    const user = field?.user ?? null;
    const key = field?.key ?? null;
    if (user !== null ? typeof user !== 'string' || user === '' : typeof key !== 'string' || key === '') {
      throw new TypeError(`This session's colors value names a field without ${user !== null ? 'a user field id' : 'a key'}.`);
    }
    if (!Array.isArray(entry.colors)) continue;
    const recolored = new Map();
    const labels = new Map();
    for (const { category, color } of entry.colors) {
      if (typeof color !== 'string' || !HEX_COLOR.test(color)) throw new TypeError(`This session's colors value holds ${JSON.stringify(color)}, not one #rrggbb color.`);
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

/** One candidate column per user field: its values, or why the session does not apply it. */

/**
 * The colors a categorical user field's categories are shown in, one
 * `#rrggbb` a category in its order: the view in focus's recolors, else its
 * `palette`, else Cellucid's own colors by position.
 */
function shownCategoryColors(field, recolored) {
  return field.categories.map((category, index) => recolored?.get(categoryLabelText(category))
    ?? (Array.isArray(field.palette) ? field.palette[index] : hexOfRgb01(getCategoryColor(index))));
}

async function planUserFields(fields, target, nObs, unknown, recolors) {
  const candidates = [];
  for (const field of fields) {
    const unapplied = note => ({ kind: 'user-field', domain: 'field-overlays', name: field.key, column: null, cells: null, note });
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
      // A continuous copy of another field: its values are that field's (as
      // the viewer reads them), known on the open cells.
      made = numbersColumn(await target.copiedValues(field), nObs, unknown);
    } else {
      made = numbersColumn(field.values, nObs, unknown);
    }
    // The colors a categorical field is shown in, written as `uns['<key>_colors']`.
    const recolored = recolors.get(`${field.source}\u0000${field.id}`);
    const colors = field.kind === 'category' ? shownCategoryColors(field, recolored) : null;
    candidates.push({
      kind: 'user-field', domain: 'field-overlays', name: field.key, column: made.column, cells: made.cells, note: null, colors,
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
      const name = uniqueColumn(highlightColumn(page.name, page.id, group.label, group.id), taken);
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
  return new Map(sets.map(entry => [entry.name, uniqueColumn(`${GENE_SET_PREFIX}${columnPart(entry.name, 'gene_set')}`, taken)]));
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
  const text = record?.[HISTORY_APPLIED_KEY] ?? null;
  if (text === null) return [];
  if (typeof text !== 'string') throw new TypeError("This dataset's uns['cellucid']['history_applied'] must be JSON text (a list of apply records).");
  let entries;
  try {
    entries = JSON.parse(text);
  } catch {
    throw new TypeError("This dataset's uns['cellucid']['history_applied'] is not JSON.");
  }
  if (!Array.isArray(entries)) throw new TypeError("This dataset's uns['cellucid']['history_applied'] must be a list of apply records.");
  entries.forEach((entry, index) => validateRecord('Provenance', entry, `history_applied[${index}]`));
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
 * @property {(id: string) => boolean} carried - Whether the values of the computed result `id` are at hand (the
 *   browser's computed store holds it; a session file carries it)
 * @property {(element: {slot: 'obs', key: string}) => Promise<Object|null>} computedColumn - A computed obs
 *   column over every cell by original position, as `column` answers a stored one (a modality's by its presented
 *   name): what the labels and colors of the step and a graph of groups are planned against once it is written
 * @property {string[]} obsColumns - Its obs columns, in order (a MuData's global obs)
 * @property {Set<string>} modalityColumns - Columns the viewer shows from a MuData's modalities (`<modality>:<key>`)
 * @property {(name: string) => Promise<Object|null>} column - One obs column over every cell by original position,
 *   as `element-writer.js` `column()` takes one (categories as the file stores them), or null; a modality's column by
 *   the name the page presents it under (`rna:cell_type`)
 * @property {string[]} unsKeys - Its root `uns` keys
 * @property {(name: string) => Promise<string[]|null>} colors - An obs column's colors, `uns['<name>_colors']`,
 *   when they are text (Scanpy's form), or null
 * @property {Object|null} cellucid - Its `uns['cellucid']` as plain values, or null
 * @property {(key: string) => Promise<unknown>} analysisRecord - The root `uns` record under `key` that
 *   `uns['cellucid']['analyses']` lists, as a copy writes one (`copy-target.js`), or null: what a Marker genes
 *   result's record is compared with
 * @property {(matrix: string) => (name: string) => string} geneIdOf - For the matrix a result read (`X`,
 *   `raw`, `layer:<name>`), a gene's var index name from the name the result holds it by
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
 * (the model's `ExpressionValues`): `{normalize, log1p, target}`, or null when the
 * session holds no `expression` value (a session that never recorded one).
 *
 * @param {unknown} value - The step's `expression` value
 * @param {string} step
 * @returns {{normalize: boolean, log1p: boolean, target: {rule: string, sum: number, cells: number|null}}|null}
 */
function expressionValuesOf(value, step) {
  if (value === undefined || value === null) return null;
  const asked = requireExpressionTransform(value, `The expression values at step ${step}`);
  const { rule, sum, cells } = asked.target;
  return { normalize: asked.normalize, log1p: asked.log1p, target: { rule, sum, cells } };
}

/**
 * Plan one step of a tracker against a dataset, and the changes a copy
 * writes for it. Nothing is written; every check runs first.
 *
 * @param {Object} options
 * @param {{tracker: object, live: object, branch: string, step: string}} options.choice - `chooseStep`'s
 * @param {(domain: string) => unknown} options.valueOf - A domain's value at the chosen step
 * @param {CopyTarget} options.target
 * @param {string} options.sessionSha256 - The session file the provenance names
 * @param {string} options.version - Cellucid's version (the provenance's `cellucid_version`)
 * @param {string} [options.appliedAt] - When (canonical ISO time, UTC)
 * @param {boolean} [options.overwrite=false]
 * @param {boolean} [options.inPlace=false] - A save into the Zarr folder the dataset was opened from, not a
 *   copy (its mode: `save`)
 * @param {ReadonlySet<string>} [options.mountedOnPath] - A save into the folder's: the computed results mounted at
 *   any step from the tracker's opening to the step (`removedInPlace`)
 * @returns {Promise<{plan: object, changes: object, provenance: object|null, leftOut: string[],
 *   computed: {written: object[], left: object[]}, save: InPlaceSave|null, kept: string[]}>} `computed`: the computed
 *   elements the copy writes (`written`) and the ones it leaves out (`left`), each `{slot, key, modality}`; `save`: in
 *   place, what the save writes, replaces and removes (`data/anndata/write/in-place.js` `InPlaceSave`, `changes` its
 *   own); `kept`: in place, the `uns` keys the folder holds of its own that a copy would write over (colors)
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
    for (const { kind, from, to } of record.renamed) {
      if (kind === 'column' && owners.has(from)) {
        owners.set(to, owners.get(from));
        owners.delete(from);
      }
    }
    for (const column of record.columns) owners.set(column, record.step);
  }
  const earlierRenames = applied.flatMap(record => record.renamed);

  // In a save into the folder, what earlier saves into it wrote and it holds as they wrote it: all it may replace.
  const owned = inPlace ? inPlaceOwned(stored) : null;
  const overlays = valueOf('field-overlays');
  // The computed elements first: everything after is planned against the object with them written.
  const renamedColumns = new Map(overlays.renamedFields.filter(entry => entry.source === 'obs' && entry.name !== entry.key).map(entry => [entry.key, entry.name]));
  const decided = decideComputed(valueOf('computed'), stored, overwrite, owned, renamedColumns);
  const computedObs = new Set(decided.flatMap(each => each.decided)
    .filter(entry => entry.ref.slot === 'obs' && entry.ref.modality === null && (entry.status === 'write' || entry.status === 'replace'))
    .map(entry => entry.ref.key));
  const target = computedObs.size === 0 ? stored : {
    ...stored,
    obsColumns: [...stored.obsColumns.filter(name => !computedObs.has(name)), ...computedObs],
    column: name => (computedObs.has(name) ? stored.computedColumn({ slot: 'obs', key: name }) : stored.column(name)),
  };

  const labels = await planLabels(overlays, target, earlierRenames, owned === null ? null : {
    relabels: column => computedObs.has(column) || owned.has(elementKey({ slot: 'obs', key: column })),
  });
  // An element by a labeling's categories is held to the column as the labels plan leaves it, the object's record's
  // too (`followers`: those of no result the step decides).
  const followers = await followLabelings(decided, { target, labels, inPlace: owned, earlier: earlierRenames });
  const held = followers === null ? decided : [...decided, followers];
  const removed = owned === null ? null : removedInPlace(held, stored, owned, mountedOnPath);
  // The name each column a record names has once the apply is made: what scanpy's records are held to.
  const names = columnNamesAfter(target.obsColumns, labels.rename, earlierRenames);
  const computed = computedRows(held, stored, names, removed);
  const analyses = await planAnalyses(valueOf('analysis'), stored, {
    overwrite,
    matrix: valueOf('mapping')?.expression ?? 'X',
    taken: computed.written.filter(ref => ref.slot === 'uns' && ref.modality === null).map(ref => ref.key),
    inPlace: owned,
    names,
  });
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
  const recolors = focusedRecolors(valueOf('colors') ?? null, valueOf('views') ?? null);
  // Whether a field written or replaced took colors the step's colors value gave it.
  let recoloredWritten = false;
  for (const candidate of await planUserFields(overlays.userFields, target, nObs, unknown, recolors)) {
    const row = await settle(candidate);
    if (candidate.recolored && (row.status === 'write' || row.status === 'replace')) recoloredWritten = true;
    fieldRows.push(row);
  }
  const currentSets = target.cellucid?.[GENE_SETS_KEY] ?? null;
  if (currentSets !== null && (typeof currentSets !== 'object' || Array.isArray(currentSets))) {
    throw new TypeError("This dataset's uns['cellucid']['gene_sets'] must be a mapping by gene-set name.");
  }
  const geneSets = planGeneSets(valueOf('gene-sets').sets, currentSets, overwrite);
  const highlightRows = [];
  for (const candidate of planHighlights(valueOf('highlights'), nObs, unknown)) highlightRows.push(await settle(candidate));
  const columnColors = await planColumnColors(focusedColumnRecolors(valueOf('colors') ?? null, valueOf('views') ?? null), target, labels,
    new Map(earlierRenames.filter(entry => entry.kind === 'column').map(entry => [entry.from, entry.to])), owned);
  // Whether any colors went with a column: a field's, or a recolored dataset column's.
  const colorsWent = recoloredWritten || columnColors.rows.some(row => row.status !== 'not-applied');
  // Whether a Marker genes result went as scanpy keeps it.
  const analysesWent = analyses.rows.some(row => row.status !== 'not-applied');
  const presentation = domain => {
    if (DATA_DOMAINS.includes(domain) || hashes[domain] === root[domain]) return [];
    const note = domain === 'colors' && colorsWent ? COLORS_NOTE : domain === 'analysis' && analysesWent ? ANALYSIS_NOTE : PRESENTATION_NOTE;
    return [{ kind: 'presentation', domain, name: domainName(domain), column: null, from: [], cells: null, status: 'not-applied', note }];
  };
  const byDomain = new Map([
    ['computed', computed.rows],
    ['field-overlays', [...labels.rows, ...fieldRows]],
    ['gene-sets', geneSets.rows],
    ['highlights', highlightRows],
  ]);
  if (columnColors.rows.length > 0) byDomain.set('colors', [...columnColors.rows, ...presentation('colors')]);
  if (analyses.rows.length > 0) byDomain.set('analysis', [...analyses.rows, ...presentation('analysis')]);
  const rows = DOMAIN_IDS.flatMap(domain => byDomain.get(domain) ?? presentation(domain));
  const plan = {
    session_sha256: sessionSha256,
    tracker: choice.tracker.id,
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
  for (const [name, column] of labels.replaced) {
    const to = labels.rename.get(name);
    obs.push(to === undefined ? { name, column } : { name: to, from: name, column });
  }
  for (const [from, to] of labels.rename) if (!labels.replaced.has(from)) obs.push({ name: to, from, column: null });
  obs.push(...columns.map(({ name, column }) => ({ name, column })));

  const leftOut = [];
  const varChanges = [];
  // The gene sets' columns go to the frame of the gene axis the step's data mapping reads.
  const frame = geneSetFrame(valueOf('mapping'));
  if (geneSets.writes.size > 0) {
    if (frame === null) {
      leftOut.push(GENE_SETS_UNS_ONLY_NOTE);
    } else {
      if (!Array.isArray(target.geneNames)) throw new TypeError('The copy target names no genes of the matrix the data mapping reads.');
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
      tracker: plan.tracker,
      branch: plan.branch,
      step: plan.step,
      applied_at: appliedAt,
      cellucid_version: version,
      package: 'web',
      columns: rows.filter(row => (row.kind === 'user-field' || row.kind === 'highlight') && (row.status === 'write' || row.status === 'replace')).map(row => row.name),
      renamed: labels.renamed.map(entry => ({ ...entry })),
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
  const uns = { ...await colorChanges(target, labels, written, columnColors.recolor), ...analyses.uns };
  // What the `follows` rule takes off the object a copy leaves out, a modality's of the modality's uns; a save into
  // the folder removes it (`inPlaceSaveOf`).
  const modalityUns = {};
  if (owned === null) {
    for (const { ref, status } of held.flatMap(each => each.decided)) {
      if (status !== 'remove') continue;
      if (ref.modality === null) uns[ref.key] = null;
      else (modalityUns[ref.modality] ??= {})[ref.key] = null;
    }
  }
  const inFolder = owned === null ? null : inPlaceSaveOf({ decided: held, removed, labels, columns, varChanges, frame, uns, owned, stored, leftOut });
  const save = inFolder?.save ?? null;
  // A copy is another file: the record of what saves into this folder wrote stays with the folder.
  if (owned === null && stored.cellucid !== null && stored.cellucid !== undefined && Object.hasOwn(stored.cellucid, IN_PLACE_KEY)) {
    cellucid[IN_PLACE_KEY] = null;
  }
  if (Object.keys(uns).length > 0) changes.uns = uns;
  if (names.size > 0) changes.groupingNames = Object.fromEntries(names);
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
 * parts, each with the id its marks are to name; `uns` (the changes' `uns`)
 * loses what the folder holds of its own (said in `leftOut`, and listed in
 * `kept`: a copy writes it) and every removal (an earlier save's own value
 * removed instead).
 *
 * @returns {{save: InPlaceSave, kept: string[]}}
 */
function inPlaceSaveOf({ decided, removed, labels, columns, varChanges, frame, uns, owned, stored, leftOut }) {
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
    const ref = { slot: 'obs', key: name, modality: null };
    if (write.has(elementKey(ref))) continue;
    const inFolder = owned.get(elementKey(ref));
    put(ref, inFolder.id, inFolder.id);
  }
  for (const { name, id, replaces } of columns) put({ slot: 'obs', key: name, modality: null }, id, replaces);
  for (const { name, id } of varChanges) put({ slot: frame.slot, key: name, modality: frame.modality }, id);
  for (const [key, value] of Object.entries(uns)) {
    const ref = { slot: 'uns', key, modality: null };
    const inFolder = owned.get(elementKey(ref)) ?? null;
    // A key the folder holds in another letter case is the same file on a folder that folds case.
    const held = stored.unsKeys.some(name => folderKey(name) === folderKey(key));
    if (value === null || (held && inFolder === null)) {
      delete uns[key];
      if (value === null && inFolder !== null) remove.push({ ...ref, id: inFolder.id });
      else if (held && value !== null) {
        kept.push(key);
        leftOut.push(COPY_NOTES.folderOwnColors(key));
      }
      continue;
    }
    put(ref, `uns:${key}`, held ? inFolder.id : null);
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
 * @param {{plan: {rows: object[]}, save: InPlaceSave, leftOut: string[], kept: string[]}} made - `planAnnDataCopy`'s,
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
  for (const key of kept) copyOnly.push(`uns['${key}']`);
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
