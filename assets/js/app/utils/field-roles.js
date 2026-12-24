/**
 * @fileoverview What a categorical field of the cells is likely to hold,
 * read from its name, and the coloring a dataset opens with.
 *
 * Annotation names follow a few wide conventions: CELLxGENE and scanpy
 * (`cell_type`, `leiden`, `louvain`), Tabula Sapiens (`cell_ontology_class`,
 * `free_annotation`), the HLCA (`ann_level_1` … `ann_finest_level`), Seurat
 * and Azimuth (`seurat_clusters`, `seurat_annotations`, `ident`,
 * `predicted.celltype.l2`, `RNA_snn_res.0.8`), CellTypist
 * (`majority_voting`, `predicted_labels`) and SingleR (`labels`,
 * `pruned.labels`). A name is compared in one spelling
 * (`utils/field-names.js` `normalizedFieldName`: lower case, every run of
 * other characters one `_`), so `Cell Type`, `cell.type` and `CellType` are alike.
 *
 * What reads best as the first coloring is ranked (`utils/field-names.js` `fieldRole`):
 * the cell types, then other annotations, then lineages and compartments,
 * then clusters, then the tissue, then a condition, then the cell-cycle
 * phase. A field most of whose cells have no group is no first coloring
 * where there is another (`app/first-coloring.js`, which reads it). Names
 * that are never a first coloring
 * ({@link isNeverFirstColoring}) are the sample-like ones
 * (`utils/field-names.js`: donor, sample, library, batch, …), ids and
 * barcodes, quality-control flags, and clones. With no ranked name, a dataset opens
 * colored by its first other categorical field with 2 to
 * {@link modestCategoryCount} categories, the colors the category palette
 * designs (`data/palettes.js`); beyond them its colors are generated and
 * harder to tell apart.
 *
 * The analyses read the same ranks for their defaults (the cell types of a
 * composition or a dot plot, its samples: `analysis/options/composition-options.js`).
 *
 * A computation that is not told which latent space to read takes the best
 * ranked `obsm` array ({@link latentRepresentation}): an integrated latent
 * before PCA, PCA before LSI, never an array named as an embedding; one that
 * corrects a latent space for batches passes over the integrated ones
 * ({@link isIntegratedLatent}). One that needs counts and is not told which
 * matrix to read takes the matrix of counts ({@link countsMatrix}): a layer
 * named as counts, then `raw`, then `X`. One that reads the spliced and the
 * unspliced counts takes the pair of layers named so ({@link splicingLayers}).
 * One that reads a pseudotime and is told none takes the best named one
 * ({@link pseudotimeFields}). One that
 * reads a perturbation screen and is told no control takes the best named
 * field of the perturbations ({@link perturbationFields}) that holds a
 * category named like a control ({@link controlCategories}). One that compares
 * two groups and is told no reference takes the one whose name says so
 * ({@link referenceAmong}). Both read one ranked list ({@link CONTROL_NAMES}).
 *
 * @module app/utils/field-roles
 */

import { getCategoryColorSeedCount } from '../../data/palettes.js';
import {
  COUNTS_LAYER_RANKS, captureFieldRank, countsLayerRank, fieldRole, headNamesTheSample, headOfName, namesTheSample, normalizedFieldName, personOrSample, sampleFieldRank,
} from '../../utils/field-names.js';
import { NUMBER_PLACE, numberWordings, numbersInWording } from '../../utils/label-numbers.js';

/** The roles that name the cells' identity: what a composition or a dot plot groups by. */
const IDENTITY_ROLES = Object.freeze(new Set(['cell type', 'annotation', 'lineage', 'cluster']));

/**
 * Names of the field that says what was done to each cell, best first: the
 * gene its guide targets (`gene_target`, `target_gene`), the perturbation
 * (`perturbation`, scPerturb's; `perturbed_gene`), a knockout or, as some
 * screens call it, the `gene`, then a compound or another treatment, a
 * condition, and last the guide itself (`guide_ID`, `sgRNA`), of which
 * several stand for one perturbation. A name that says something about the
 * perturbations is none (`perturbation_type`, `n_perturbations`).
 */
const PERTURBATION_FIELD_TIERS = Object.freeze([
  /^(genes?_)?target(s|ed)?(_genes?)?(_(names?|symbols?))?$/,
  /^(perturbations?|perturbed(_genes?)?|perturb|pert)(_(names?|labels?|genes?|targets?))?$/,
  /^(crispr|knock_?outs?|knock_?downs?|ko|kd)(_(genes?|targets?))?$/,
  /^genes?$/,
  /^(compounds?|drugs?|small_molecules?|molecules?|chemicals?|products?|cytokines?|ligands?|treatments?|stimulations?|stimulus|stim)(_names?)?$/,
  /^conditions?$/,
  /^(guides?|sg_?rnas?|g_?rnas?)(_(ids?|identit(y|ies)|names?|calls?|assignments?|targets?))?$/,
]);

/**
 * Names of the category the others are compared with, best first, each in one
 * spelling ({@link normalizedFieldName}): `whole`, a name that is this and
 * nothing else, with its number (`WT1` is a gene), once or, of two guides a
 * cell, twice (`ctrl+ctrl`); `word`, the same said among other words
 * (`Unstimulated control`, `Normal adjacent tissue`), never as a part of a
 * word and never denied (`non-normal`).
 *
 * `screen`: also what the control of a perturbation screen is named, where the
 * whole name says it and every such category is one of the controls:
 * `AHR+ctrl` is a perturbation. Which cells are healthy, or of before, says
 * nothing of a screen's guides.
 *
 * What the list leaves out names something else in the data there is:
 * `negative` is a cell no guide was found in, `naive` a cell type, and `NT`,
 * `PBS` or a reporter among other words a part of what was done.
 */
const CONTROL_NAMES = Object.freeze([
  // A guide that targets nothing, or a control in so many words.
  { screen: true, whole: '(sg_?)?(nt(c|g|cs)?|n_tg|non?_?target(ing|ed)?|safe_?(target(ing)?|harbou?r)|((neg|negative)_)?(controls?|ctrls?|ctl))', word: 'controls?|ctrls?|ctl|ntc|non_?targeting|safe_?targeting' },
  // The carrier of a compound, or nothing done at all.
  { screen: true, whole: '((controls?|ctrls?)_)?(dmso(_tf)?|vehicle|placebo|sham|mock|pbs|scrambled?|(un|non_?|not_)(treated|perturbed|stimulated)|unstim|no_(treatment|perturbation|drug|stimulation|guide))', word: 'dmso|vehicle|placebo|sham|mock|(un|non_?|not_)(treated|perturbed|stimulated)|unstim|no_(treatment|perturbation|drug|stimulation)' },
  // A target no cell of a screen has or needs.
  { screen: true, whole: '(sg_?)?(aavs1|rosa26|intergenic|lac_?z|luciferase|e?gfp)', word: null },
  { screen: true, whole: 'wt(?!_?\\d)|wild_?type', word: 'wt(?!_?\\d)|wild_?type' },
  { screen: false, whole: 'healthy|normal|(un|non_?|not_)(diseased|infected|affected)', word: 'healthy|normal|(un|non_?|not_)(diseased|infected|affected)' },
  // The part of a diseased organ the disease has not reached (`NAT`: normal adjacent tissue).
  { screen: false, whole: '(un|non_?|not_)(inflamed|lesional|involved|pathological)|nat', word: '(un|non_?|not_)(inflamed|lesional|involved|pathological)' },
  { screen: false, whole: 'before|baseline|pre(_?(treatment|therapy|vaccination))?', word: 'before|baseline' },
].map(({ screen, whole, word }) => {
  const one = `(${whole})(_(human|mouse|cr[ia]|controls?|ctrls?|only|guides?|sg_?rnas?|g_?rnas?|cells?))*(_?g?\\d+)?(_g?\\d+)*`;
  return Object.freeze({ screen, whole: new RegExp(`^${one}(_${one})*$`), word: word === null ? null : new RegExp(`(?<!(^|_)(non|not|no|without))(^|_)(${word})(_|$)`) });
}));

/** `pre` among other words (`Pre-chemo`) is a time only beside one that comes later (`Post-chemo`, `On chemo`): `pre-B` is a cell type. */
const EARLIER = /(^|_)pre(_|$)/;
const LATER = /(^|_)(post|after|on)(_|$)/;

/** What the words around a number say where the number is a time: `day 3`, `D35`, `24hr`, `t0`, `82-year-old stage`. */
const TIME_WORDS = Object.freeze(new Set(['t', 'time', 'timepoint', 'min', 'minute', 'minutes', 'h', 'hr', 'hrs', 'hour', 'hours', 'd', 'day', 'days', 'w', 'wk', 'wks', 'week', 'weeks', 'month', 'months', 'y', 'yr', 'yrs', 'year', 'years']));

/** The ids of ontology terms CELLxGENE keeps beside the field that names each (`disease_ontology_term_id`). */
const TERM_IDS = /ontology_term_id/;

/** Ids, barcodes, quality-control flags, and the clones of T and B cells, nearly each cell's its own: never a first coloring. */
const NOT_A_COLORING = Object.freeze([
  /(^|_)(ids?|uuids?|barcodes?|index|obs_names|cell_?names?)$/,
  TERM_IDS,
  /(^|_)(doublets?|scrublet|qc|pass(ed|es)?_qc|filtered|outliers?|low_quality)($|_)/,
  // The clusters an ambient RNA estimate was told by, a name a sample's cluster each: a record of a run, not a clustering to use.
  /^decont_?x($|_)/,
  /^(is|has|keep)_/,
  /(^|_)(clones?|clonotypes?|cdr3s?)($|_)/,
  /^ct(gene|nt|aa|strict)$/,
]);

/** A time, an age or an amount: what a study writes with its unit in the labels ("82-year-old stage", "10 uM"). */
const MEASURED = /(^|_)(ages?|stages?|time|times|timepoints?|days?|weeks?|months?|years?|hours?|doses?|dosage|concentrations?|passages?)($|_)/;

/**
 * Whether the numbers in a field's labels may measure something: not those
 * of clusters, cell types, tissues, cycle phases and samples, which are names.
 *
 * @param {string} key
 * @returns {boolean}
 */
export function mayMeasure(key) {
  if (isNeverFirstColoring(key)) return false;
  const role = colorFieldRank(key)?.role ?? null;
  return role === null || role === 'condition';
}

/** Whether a field's name says its categories are amounts: worth reading for a number in its labels. */
export const namesAmount = key => mayMeasure(key) && MEASURED.test(normalizedFieldName(key));

/** Where one level of an annotation hierarchy reads best: the second, then the first, then deeper. */
function levelOrder(name) {
  const level = name.match(/(?:^|_)(?:l|lvl|level)_?(\d+)$/);
  if (level === null) return 0;
  const n = Number(level[1]);
  return n === 2 ? 1 : n === 1 ? 2 : n + 1;
}

/**
 * The fields whose categories may each have given several of the samples
 * `field` names, best first: the donors, patients, individuals or subjects
 * (`of` "donor"), then the samples that libraries or batches were made of
 * (`of` "sample"). None of them stands further from the person than `field`
 * itself does, so the samples a donor's cells were pooled in are never
 * offered in the place of the donors.
 *
 * @template {{key: string}} F
 * @param {F[]} fields
 * @param {string} field
 * @returns {Array<{field: F, of: 'donor'|'sample'}>}
 */
export function fieldsSamplesMayShare(fields, field) {
  const own = personOrSample(field) ?? Number.POSITIVE_INFINITY;
  return fields
    .map((entry, order) => ({ entry, order, rank: personOrSample(entry.key) }))
    .filter(({ entry, rank }) => rank !== null && rank <= own && entry.key !== field)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ entry, rank }) => ({ field: entry, of: rank === 0 ? 'donor' : 'sample' }));
}

/**
 * Whether a field holds the ids of ontology terms another field names.
 *
 * @param {string} key
 * @returns {boolean}
 */
export const namesTermIds = key => TERM_IDS.test(normalizedFieldName(key));

/**
 * Whether a field is never a first coloring: named like a sample, an id or
 * barcode, a quality-control flag, or a clone of T or B cells.
 *
 * @param {string} key
 * @returns {boolean}
 */
export function isNeverFirstColoring(key) {
  const name = normalizedFieldName(key);
  return sampleFieldRank(key) !== null || NOT_A_COLORING.some(pattern => pattern.test(name));
}

/**
 * Where a field's name stands among the ranked ones (`fieldRole`):
 * `{tier, pattern, level, role}` (lower first), or null for a name the tiers
 * do not hold or one never a first coloring.
 *
 * @param {string} key
 * @returns {{tier: number, pattern: number, level: number, role: string}|null}
 */
function colorFieldRank(key) {
  if (isNeverFirstColoring(key)) return null;
  const found = fieldRole(key);
  return found === null ? null : { ...found, level: levelOrder(normalizedFieldName(key)) };
}

function compareRanks(a, b) {
  return a.tier - b.tier || a.pattern - b.pattern || a.level - b.level;
}

/**
 * The most categories a field that only its order recommends opens with:
 * the colors the category palette designs.
 *
 * @returns {number}
 */
export function modestCategoryCount() {
  return getCategoryColorSeedCount();
}

/**
 * The categorical fields in the order a dataset's first coloring tries
 * them: the ranked names best first (ties in the file's order), each with
 * `ranked: true`; then the others that are not never-first, in the file's
 * order, `ranked: false`, which open only with 2 to
 * {@link modestCategoryCount} categories. A field known to hold fewer than
 * two categories is left out (one color says nothing).
 *
 * @template {{key: string, categoryCount: number|null}} F
 * @param {F[]} fields the categorical fields, in the file's order
 * @returns {Array<F & {ranked: boolean, role: string|null}>}
 */
export function firstColoringCandidates(fields) {
  const several = fields.filter(field => field.categoryCount === null || field.categoryCount >= 2);
  const ranked = several
    .map((field, order) => ({ field, order, rank: colorFieldRank(field.key) }))
    .filter(entry => entry.rank !== null)
    .sort((a, b) => compareRanks(a.rank, b.rank) || a.order - b.order)
    .map(entry => ({ ...entry.field, ranked: true, role: entry.rank.role }));
  const others = several
    .filter(field => colorFieldRank(field.key) === null && !isNeverFirstColoring(field.key))
    .filter(field => field.categoryCount === null || field.categoryCount <= modestCategoryCount())
    .map(field => ({ ...field, ranked: false, role: null }));
  return [...ranked, ...others];
}

/**
 * Whether a field that only its order recommends opens with this many
 * categories.
 *
 * @param {number} categoryCount
 * @returns {boolean}
 */
export function isModestCategoryCount(categoryCount) {
  return categoryCount >= 2 && categoryCount <= modestCategoryCount();
}

/**
 * The field of the cells' identity among categorical fields (a composition's
 * or a dot plot's cell types): the best-ranked identity name ({@link IDENTITY_ROLES}),
 * else the first not never-first, else the first; '' for none.
 *
 * @param {Array<{key: string, categoryCount: number|null}>} fields
 * @returns {string}
 */
export function identityField(fields) {
  if (fields.length === 0) return '';
  const several = fields.filter(field => field.categoryCount === null || field.categoryCount >= 2);
  const identity = firstColoringCandidates(several).find(field => field.ranked && IDENTITY_ROLES.has(field.role));
  return (identity ?? several.find(field => !isNeverFirstColoring(field.key)) ?? several[0] ?? fields[0]).key;
}

/**
 * The best-ranked clustering among categorical fields (role "cluster":
 * leiden, louvain, clusters, seurat_clusters, …): what annotating names with
 * cell types; '' for none. A field known to hold one category is passed over.
 *
 * @param {Array<{key: string, categoryCount: number|null}>} fields
 * @returns {string}
 */
export function clusterField(fields) {
  return firstColoringCandidates(fields).find(field => field.ranked && field.role === 'cluster')?.key ?? '';
}

/**
 * The best-ranked sample-like field ({@link sampleFieldRank}) other than
 * `except`, or ''. A name of the samples themselves ({@link headNamesTheSample}:
 * `subject_ID`, `integration_donor`) comes before one of something
 * they have (`subject_type`), and among equals the plainest name
 * ({@link namesTheSample}), then the file's order.
 *
 * @param {Array<{key: string}>} fields
 * @param {string} [except]
 * @returns {string}
 */
export function sampleField(fields, except = '') {
  return bestSampleField(sampleFieldRank, fields, except);
}

/**
 * The field of the cells' captures, what their quality is judged within, or
 * '': the sample, Seurat's original identity and the library come before the
 * person, for the control and the stimulated sample of one donor were
 * captured apart. A field known to hold one category is taken only where no
 * other is sample-like, for it parts no cells.
 *
 * @param {Array<{key: string, categoryCount?: number|null}>} fields
 * @returns {string}
 */
export function captureField(fields) {
  return bestSampleField(captureFieldRank, fields.filter(field => field.categoryCount !== 1)) || bestSampleField(captureFieldRank, fields);
}

/** The best sample-like field by one of the two ranks. */
function bestSampleField(rankOf, fields, except = '') {
  const ranked = fields
    .map((field, order) => ({
      field, order, rank: rankOf(field.key),
      ofWhatTheyHave: Number(!headNamesTheSample(field.key)),
      qualified: Number(!namesTheSample(field.key)),
    }))
    .filter(entry => entry.rank !== null && entry.field.key !== except)
    .sort((a, b) => a.ofWhatTheyHave - b.ofWhatTheyHave || a.rank - b.rank || a.qualified - b.qualified || a.order - b.order);
  return ranked[0]?.field.key ?? '';
}

/**
 * The words a field's name ends in that names the section of a tissue each
 * cell is of, best first: the section itself, what it lies on, what it was
 * taken as, then the library squidpy calls it by (`library_id`).
 */
const SECTION_WORDS = Object.freeze(['section', 'slice', 'slide', 'puck', 'core', 'roi', 'image', 'library']);

/**
 * The field that names the section each cell is of, or '': the best named
 * after one ({@link SECTION_WORDS}: `section`, `brain_section_label`,
 * `slide_id`), else the samples ({@link sampleField}), each often one
 * section. A field known to hold one category tells no sections apart.
 *
 * @param {Array<{key: string, categoryCount: number|null}>} fields
 * @returns {string}
 */
export function sectionField(fields) {
  const several = fields.filter(field => field.categoryCount === null || field.categoryCount >= 2);
  const named = several
    .map((field, order) => ({ field, order, rank: SECTION_WORDS.indexOf(headOfName(field.key)) }))
    .filter(entry => entry.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  return named[0]?.field.key ?? sampleField(several);
}

/**
 * The field the names of the sections of `field` are counted within, or '':
 * where `field` numbers the sections (slice 1 of every donor), the donors,
 * else the samples. The names of samples and libraries are their own.
 *
 * @param {Array<{key: string}>} fields
 * @param {string} field
 * @returns {string}
 */
export function sectionsWithinField(fields, field) {
  return sampleFieldRank(field) === null ? fieldsSamplesMayShare(fields, field)[0]?.field.key ?? '' : '';
}

/**
 * The keys of the categorical fields named like one that says what was done
 * to each cell ({@link PERTURBATION_FIELD_TIERS}), best first, ties in the
 * file's order. Whether one holds a control its categories say
 * ({@link controlCategories}).
 *
 * @param {ReadonlyArray<{key: string}>} fields
 * @returns {string[]}
 */
export function perturbationFields(fields) {
  return fields
    .map(({ key }, order) => ({ key, order, rank: PERTURBATION_FIELD_TIERS.findIndex(pattern => pattern.test(normalizedFieldName(key))) }))
    .filter(({ rank }) => rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ key }) => key);
}

/**
 * The categories named like the cells nothing was done to, in the order
 * given: those of the best names ({@link CONTROL_NAMES}, `screen`) that any
 * has (every non-targeting guide of a field of guides), [] for none.
 *
 * @param {ReadonlyArray<string>} categories
 * @returns {string[]}
 */
export function controlCategories(categories) {
  const names = categories.map(normalizedFieldName);
  for (const { whole } of CONTROL_NAMES.filter(({ screen }) => screen)) {
    const found = categories.filter((_, at) => whole.test(names[at]));
    if (found.length > 0) return found;
  }
  return [];
}

/** Names of the field that says which clone a T or B cell is of, best first: Cellucid's own and AIRR's, scirpy's, Cell Ranger's, scRepertoire's. */
const CLONE_FIELD_TIERS = Object.freeze([
  /^clones?$/,
  /^(raw_)?(clone|clonotype)_ids?$/,
  /(^|_)clonotypes?$/,
  /^ct_?strict$/,
  /^ct_?(nt|gene|aa)$/,
]);

/** Whether a field's name says how large the clone of a cell is, as a number or in classes (`clone_size`, `cloneSize`, `clonal_expansion`). */
export const namesCloneSize = key => /(^|_)(clones?|clonotypes?|clonal)(_id)?_(sizes?|expansion|expanded|frequency|proportion)$/.test(normalizedFieldName(key));

/**
 * The field of the T or B cells' clones among categorical fields, by its
 * name, or ''.
 *
 * @param {Array<{key: string}>} fields
 * @returns {string}
 */
export function clonesField(fields) {
  const rankOf = key => CLONE_FIELD_TIERS.findIndex(pattern => pattern.test(normalizedFieldName(key)));
  return fields.map(({ key }) => ({ key, rank: rankOf(key) })).filter(({ rank }) => rank >= 0).sort((a, b) => a.rank - b.rank)[0]?.key ?? '';
}

/**
 * The places of the earliest of `labels` where every one says a time in the
 * same words (`day 0`, `day 7`), else [].
 *
 * @param {ReadonlyArray<string>} labels
 * @returns {number[]}
 */
function earliestAmong(labels) {
  const isTime = wording => normalizedFieldName(wording.replace(NUMBER_PLACE, ' ')).split('_').some(word => TIME_WORDS.has(word));
  const times = numberWordings(labels).find(({ wording, labels: count }) => count === labels.length && isTime(wording));
  if (times === undefined) return [];
  const numbers = numbersInWording(labels, times.wording);
  const least = numbers.reduce((a, b) => Math.min(a, b));
  return numbers.flatMap((number, at) => (number === least ? [at] : []));
}

/**
 * The place of the group the others are compared with where a person named
 * none: the one whose name says it is the control, the healthy or the time
 * before ({@link CONTROL_NAMES}), of names in one row the one that says
 * nothing else; or the earliest, where every category of the field is a time.
 * Where the best such name is that of several, and where none is, no name says
 * which is meant: the first listed.
 *
 * @param {ReadonlyArray<string>} names - The groups, by the names they are shown under, as they are listed
 * @param {{field?: ReadonlyArray<string>, byHand?: boolean}} [of] - `field`: every category of the field they are of;
 *   `byHand`: a person put its categories in this order, whose first it is then, whatever its name
 * @returns {number}
 */
export function referenceAmong(names, { field = names, byHand = false } = {}) {
  if (byHand || names.length < 2) return 0;
  const spelled = names.map(normalizedFieldName);
  /** The places of those a name says it of. */
  const said = pattern => spelled.flatMap((name, at) => (pattern.test(name) ? [at] : []));
  for (const { whole, word } of CONTROL_NAMES) {
    for (const pattern of word === null ? [whole] : [whole, word]) {
      const found = said(pattern);
      if (found.length > 0) return found.length === 1 ? found[0] : 0;
    }
  }
  const before = spelled.some(name => LATER.test(name)) ? said(EARLIER) : [];
  if (before.length === 1) return before[0];
  if (before.length > 1 || earliestAmong(field).length === 0) return 0;
  const [earliest, ...others] = earliestAmong(names);
  return earliest === undefined || others.length > 0 ? 0 : earliest;
}

/**
 * The field a view is split by before a person chooses one: the best-ranked
 * condition, else the best-ranked sample, else the first field other than
 * `except` (what the view is colored by); '' for none.
 *
 * @param {Array<{key: string, categoryCount: number|null}>} fields
 * @param {string} [except]
 * @returns {string}
 */
export function splitField(fields, except = '') {
  const offered = fields.filter(field => field.key !== except);
  return (firstColoringCandidates(offered).find(field => field.ranked && field.role === 'condition')?.key
    ?? sampleField(offered)) || (offered[0]?.key ?? '');
}

/**
 * Names of a continuous field holding each cell's total count (its library
 * size), best first: scanpy's `calculate_qc_metrics` (`total_counts`), its
 * older recipes and `normalize_total(key_added=…)` (`n_counts`; scPerturb's `ncounts`), Seurat's
 * of an assay (`nCount_<assay>`, {@link ASSAY_TOTAL}), Drop-seq and 10x-era
 * tables (`nUMI`, `total_umis`, `umi_count`), then a plain library size. A
 * size factor (`size_factor`, scran, DESeq2) is a total already scaled, not
 * one. A name only offers a field: whether it is these cells' total is asked
 * of the matrix (`data/library-sizes.js` `totalsSourceOf`).
 */
const ASSAY_TOTAL = /^n_count_(.+)$/;
const LIBRARY_SIZE_FIELD_TIERS = Object.freeze([
  /^total_counts$/,
  /^n_?counts$/,
  ASSAY_TOTAL,
  /^(n_?umis?|total_umis?|umi_counts?)$/,
  /^(library_size|lib_size|libsize)$/,
]);

/**
 * The continuous fields named like a cell's total count of the genes of
 * `modality` ({@link LIBRARY_SIZE_FIELD_TIERS}), best first. A cell has a
 * total of each modality it was measured in, and one modality's says nothing
 * of another's (a cell's antibody counts are not its RNA counts), so a
 * column is taken only for the genes its name is of: a modality's own column
 * (`<modality>:<key>`) for that modality, `nCount_<assay>` for the assay it
 * names (RNA's for a dataset of one matrix, which names no assay), and a
 * name that says no modality only where there is no other it could be of.
 *
 * @param {Array<{key: string}>} fields
 * @param {{modality?: string|null, modalities?: string[]|null}} [genes] - The modality the genes are of and every
 *   modality of the dataset; null for a dataset of one matrix
 * @returns {string[]}
 */
export function librarySizeFields(fields, { modality = null, modalities = null } = {}) {
  const own = modality === null ? null : `${modality}:`;
  const assay = normalizedFieldName(modality ?? 'RNA');
  const only = modalities === null || modalities.length === 1;
  const rankOf = key => {
    const isOwn = own !== null && key.startsWith(own);
    const name = normalizedFieldName(isOwn ? key.slice(own.length) : key);
    const rank = LIBRARY_SIZE_FIELD_TIERS.findIndex(pattern => pattern.test(name));
    if (LIBRARY_SIZE_FIELD_TIERS[rank] === ASSAY_TOTAL) return ASSAY_TOTAL.exec(name)[1] === assay ? rank : -1;
    return isOwn || only ? rank : -1;
  };
  return fields
    .map((field, order) => ({ key: field.key, order, rank: rankOf(field.key) }))
    .filter(entry => entry.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(entry => entry.key);
}

/**
 * Names of a continuous field holding each cell's place along a trajectory,
 * best first: the Palantir-style pseudotime (`palantir_pseudotime`), scanpy's
 * diffusion pseudotime (`dpt_pseudotime`), scVelo's latent time
 * (`latent_time`) and velocity pseudotime (`velocity_pseudotime`), a plain
 * `pseudotime` (Monocle, Slingshot, a person's own), then any name holding
 * the word (`PseudoTime` is one spelling of it).
 */
const PSEUDOTIME_FIELD_TIERS = Object.freeze([
  /^palantir_pseudo_?time$/,
  /^dpt_pseudo_?time$/,
  /^latent_time$/,
  /^velocity_pseudo_?time$/,
  /^pseudo_?time$/,
  /pseudo_?time/,
]);

/**
 * The continuous fields named like a pseudotime
 * ({@link PSEUDOTIME_FIELD_TIERS}), best first; among equals, in the order
 * given. What a computation that reads a pseudotime and is told none takes
 * when no computation made one.
 *
 * @param {Array<{key: string}>} fields
 * @returns {string[]}
 */
export function pseudotimeFields(fields) {
  return fields
    .map((field, order) => ({ key: field.key, order, rank: PSEUDOTIME_FIELD_TIERS.findIndex(pattern => pattern.test(normalizedFieldName(field.key))) }))
    .filter(entry => entry.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(entry => entry.key);
}

/**
 * The matrix a computation that needs counts reads, in the data mapping's
 * words (`X`, `raw`, `layer:<name>`), or '' when no matrix holds counts: a
 * layer named as counts (`utils/field-names.js` `countsLayerRank`; among equals the
 * smaller name in code-point order), then `raw` (`raw.X`), then `X`. A
 * matrix takes part only when its stored values are known to be counts
 * (`counts`: the Data mapping's, `data/anndata/probe.js`; null while not
 * known, which takes no part), and never one of counts without their ambient
 * RNA (`corrected`): a person chooses those, and nothing reads them unasked.
 * A counts layer comes before
 * `raw`, so a file whose `raw` holds every gene and whose counts layer only
 * the genes of its `X` reads the layer, on `X`'s genes; a computation's
 * Matrix option names `raw` to read every gene.
 *
 * @param {ReadonlyArray<{key: string, counts: boolean|null, corrected?: boolean}>} matrices - Of one modality
 * @returns {string}
 */
export function countsMatrix(matrices) {
  let best = null;
  for (const { key, counts, corrected } of matrices) {
    if (counts !== true || corrected === true) continue;
    let rank;
    if (key.startsWith('layer:')) {
      rank = countsLayerRank(key.slice('layer:'.length));
      if (rank === -1) continue;
    } else if (key === 'raw') {
      rank = COUNTS_LAYER_RANKS;
    } else if (key === 'X') {
      rank = COUNTS_LAYER_RANKS + 1;
    } else {
      continue;
    }
    if (best === null || rank < best.rank || (rank === best.rank && key < best.key)) best = { key, rank };
  }
  return best?.key ?? '';
}

/**
 * The pairs of layers that count each gene's spliced and unspliced
 * molecules, best first: velocyto's, STARsolo's and kb-python's `spliced`
 * and `unspliced`, then the `mature` and `nascent` of kb-python's nac
 * workflow, each as it is or named as counts (`spliced_counts`).
 */
const SPLICING_LAYER_PAIRS = Object.freeze([
  Object.freeze({ spliced: /^spliced(_counts)?$/, unspliced: /^unspliced(_counts)?$/ }),
  Object.freeze({ spliced: /^mature(_counts)?$/, unspliced: /^nascent(_counts)?$/ }),
]);

/**
 * The two layers a computation that reads spliced and unspliced counts
 * reads, in the data mapping's words (`layer:<name>`), or null when no pair
 * of them is there: one alone says nothing of the other, so neither is read
 * then. Among equals the smaller name in code-point order.
 *
 * @param {ReadonlyArray<{key: string}>} matrices - Of one modality
 * @returns {{spliced: string, unspliced: string}|null}
 */
export function splicingLayers(matrices) {
  const layers = matrices.map(({ key }) => key).filter(key => key.startsWith('layer:')).sort();
  const named = pattern => layers.find(key => pattern.test(normalizedFieldName(key.slice('layer:'.length))));
  for (const pair of SPLICING_LAYER_PAIRS) {
    const spliced = named(pair.spliced);
    const unspliced = named(pair.unspliced);
    if (spliced !== undefined && unspliced !== undefined) return { spliced, unspliced };
  }
  return null;
}

/**
 * Names of an `obsm` array that is a latent space cells are compared in,
 * best first. A latent a batch integration made stands for the cells better
 * than the components it was made from: scvi-tools' models (`X_scVI`,
 * `X_scANVI`, `X_totalVI`, `X_multiVI`, `X_peakVI`), Harmony
 * (`X_pca_harmony`, `X_harmony`), Scanorama (`X_scanorama`), mutual
 * nearest neighbours (`X_mnn`), the components of values ComBat corrected
 * (`X_pca_combat`) and Seurat's integrations (`integrated.cca`,
 * `integrated.rpca`). Then the principal components (`X_pca`,
 * Seurat's `pca`), then latent semantic indexing (`X_lsi`, accessibility
 * data).
 */
const INTEGRATED_LATENT = /(^|_)(sc_?vi|sc_?anvi|total_?vi|multi_?vi|peak_?vi|harmony|scanorama|mnn|combat|integrated)($|_)/;
const LATENT_TIERS = Object.freeze([
  INTEGRATED_LATENT,
  /^(x_)?pca$/,
  /(^|_)pca($|_)/,
  /^(x_)?lsi$/,
  /(^|_)lsi($|_)/,
]);

/**
 * Names of an `obsm` array that is a picture of the cells, never a latent
 * space to compare them in: an embedding in two or three dimensions made
 * for the eye (UMAP, t-SNE, a force-directed layout, PHATE, TriMap, PaCMAP,
 * MDE), and where the cells lay in the tissue.
 */
const EMBEDDING_NAME = /(^|_)(umap|t_?sne|draw_graph|phate|tri_?map|pac_?map|mde|spatial)($|_)/;

/**
 * Names of an `obsm` array of the cells' copy number (`X_cnv`, and its
 * components `X_cnv_pca`): it tells a tumor's clones apart and not the kinds
 * of cells, so it is read only where it is named.
 */
const COPY_NUMBER_NAME = /(^|_)cnv($|_)/;

/** An `obsm` key as the name rule reads it: a modality's array (`<modality>:<key>`) by its own name. */
const latentName = key => normalizedFieldName(key.includes(':') ? key.slice(key.indexOf(':') + 1) : key);

/**
 * Whether an `obsm` array is named as a latent space a batch integration
 * made (the first of {@link LATENT_TIERS}).
 *
 * @param {string} key
 * @returns {boolean}
 */
export function isIntegratedLatent(key) {
  const name = latentName(key);
  return !EMBEDDING_NAME.test(name) && INTEGRATED_LATENT.test(name);
}

/** Names of a latent space made from several modalities together: totalVI's, multiVI's, MOFA's and a weighted neighbors' own. */
const JOINT_LATENT = /(^|_)(total_?vi|multi_?vi|mofa|mowgli|wnn)($|_)/;

/**
 * Names of a latent space of the surface proteins kept beside the genes':
 * Seurat's `apca`, and one that names its modality (`X_pca_prot`,
 * `adt_pca`).
 */
const PROTEIN_LATENT = /(^|_)(apca|prot|proteins?|adt)($|_)/;

/**
 * Whether an `obsm` array is named as a latent space of several modalities
 * together.
 *
 * @param {string} key
 * @returns {boolean}
 */
export const isJointLatent = key => JOINT_LATENT.test(latentName(key));

/**
 * Whether an `obsm` array is named as a latent space of the surface
 * proteins.
 *
 * @param {string} key
 * @returns {boolean}
 */
export const isProteinLatent = key => !EMBEDDING_NAME.test(latentName(key)) && PROTEIN_LATENT.test(latentName(key));

/**
 * Where the name rule stands an `obsm` array: `null` when it is never a
 * latent space (named as an embedding or as the copy number, or of three
 * columns or fewer), else its tier in {@link LATENT_TIERS}, -1 when no name
 * of a tier is its own.
 *
 * @param {{key: string, width?: number|null}} entry
 * @returns {number|null}
 */
function latentTier({ key, width = null }) {
  if (width !== null && width <= 3) return null;
  const name = latentName(key);
  if (EMBEDDING_NAME.test(name) || COPY_NUMBER_NAME.test(name)) return null;
  return LATENT_TIERS.findIndex(pattern => pattern.test(name));
}

/**
 * The latent space a computation reads when it is told none: the best-ranked
 * `obsm` array by its name ({@link LATENT_TIERS}), or '' when no name ranks.
 * An array named as an embedding or as the copy number, and one of three
 * columns or fewer, is never one. Among equals, the dataset's own array comes before a
 * modality's (`<modality>:<key>`), then the smaller key in code-point order.
 * With a `modality` (the one the data mapping maps), an array of another
 * comes after every one that is not: the components of the proteins are not
 * read for the genes.
 *
 * @param {Array<{key: string, width?: number|null}>} entries the `obsm` arrays a latent space can be read from
 * @param {{modality?: string|null}} [of]
 * @returns {string}
 */
export function latentRepresentation(entries, { modality = null } = {}) {
  const ranked = [];
  for (const entry of entries) {
    const tier = latentTier(entry);
    const namespaced = entry.key.includes(':');
    if (tier !== null && tier !== -1) ranked.push({ key: entry.key, tier, namespaced, other: modality !== null && namespaced && !entry.key.startsWith(`${modality}:`) });
  }
  ranked.sort((a, b) => Number(a.other) - Number(b.other) || a.tier - b.tier || Number(a.namespaced) - Number(b.namespaced) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return ranked[0]?.key ?? '';
}

/**
 * The `obsm` arrays the name rule passes over: each could be a latent
 * space (named as neither an embedding nor the copy number, and of four
 * columns or more), but
 * no name of {@link LATENT_TIERS} is its own, so it is never read unless
 * named. In the order given.
 *
 * @param {Array<{key: string, width?: number|null}>} entries the `obsm` arrays a latent space can be read from
 * @returns {string[]}
 */
export function unrankedLatents(entries) {
  return entries.filter(entry => latentTier(entry) === -1).map(entry => entry.key);
}
