/**
 * @fileoverview The names of a dataset's fields and layers: one spelling of
 * them, what a field's name says it holds ({@link fieldRole}: a cell type, a
 * clustering, a condition), which name the sample a cell came from, and
 * which of a layer say that it holds counts ({@link countsLayerRank}).
 *
 * The one ranked list of sample-like names ({@link SAMPLE_FIELD_TIERS}:
 * donor, sample, original identity, library, batch) is here, below every
 * layer that reads it: the tables of a MatrixMarket folder are matched to
 * their samples by it (`data/anndata/transcode/tables.js`), samples opened
 * as one dataset leave each one's own clusters out
 * (`data/anndata/transcode/joined-samples.js`), and the
 * application ranks its defaults by it (`app/utils/field-roles.js`).
 *
 * @module utils/field-names
 */

/**
 * A field name in one spelling: lower case, each run of characters other
 * than letters and digits one `_`, none at either end.
 *
 * @param {string} key
 * @returns {string}
 */
export function normalizedFieldName(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * What a categorical field of the cells holds, by the names it goes by: the
 * roles in the order a first coloring tries them, each tier's patterns in
 * order, matched against the normalized name.
 */
const FIELD_ROLE_TIERS = Object.freeze([
  Object.freeze({ role: 'cell type', patterns: Object.freeze([/^cell_types?$/, /^celltypes?$/]) }),
  Object.freeze({
    role: 'cell type',
    patterns: Object.freeze([/(^|_)cell_types?($|_)/, /^cell_ontology_class$/, /(^|_)celltypes?($|_)/]),
  }),
  Object.freeze({
    role: 'annotation',
    patterns: Object.freeze([
      /(^|_)annotations?($|_)/, /^ann_(level|finest)/, /^majority_voting$/, /^predicted_labels$/,
      /^(pruned_)?labels?$/, /^cell_(labels?|identity|states?|subtypes?)$/, /(^|_)subtypes?($|_)/,
    ]),
  }),
  Object.freeze({
    role: 'lineage',
    patterns: Object.freeze([
      /(^|_)lineages?($|_)/, /(^|_)compartments?($|_)/, /^cell_(class|category|group|compartment)$/,
      /^(broad|major|coarse|main)_(cell_)?(class|category|group|type)s?$/,
    ]),
  }),
  Object.freeze({
    role: 'cluster',
    patterns: Object.freeze([
      // A clustering of every cell by its plain name, then one named by its resolution (`leiden_0.5`); any other
      // word after it can name the part of the cells it was made on (`louvain_Alpha`).
      /^(active_)?ident$/, /^leiden$/, /^louvain$/, /(^|_)graphclust($|_)/, /^seurat_clusters$/, /^clusters?$/,
      /^(leiden|louvain)_(r|res|resolution)?_?\d+(_\d+)*$/, /^(leiden|louvain)_/,
      /(^|_)clusters?($|_)/, /_snn_res($|_)/, /^res_?\d/, /(^|_)(phenograph|kmeans|walktrap|infomap|metacells?)($|_)/,
    ]),
  }),
  Object.freeze({
    role: 'tissue',
    patterns: Object.freeze([/^(tissue|organ|anatomical_(site|region|entity)|region)($|_)/]),
  }),
  Object.freeze({
    role: 'condition',
    patterns: Object.freeze([
      /^(condition|disease|diagnosis|treatment|stimulation|stim|genotype|perturbation|time_?point|development_stage|stage)($|_)/,
    ]),
  }),
  Object.freeze({ role: 'cell cycle', patterns: Object.freeze([/^(phase|cell_cycle(_phase)?|cc_phase)$/]) }),
]);

/**
 * What a field's name says it holds: the first tier that has it, and where
 * in the tier (lower reads better as a first coloring); null for a name of
 * none of them.
 *
 * @param {string} key
 * @returns {{tier: number, pattern: number, role: string}|null}
 */
export function fieldRole(key) {
  const name = normalizedFieldName(key);
  for (let tier = 0; tier < FIELD_ROLE_TIERS.length; tier++) {
    const pattern = FIELD_ROLE_TIERS[tier].patterns.findIndex(candidate => candidate.test(name));
    if (pattern !== -1) return { tier, pattern, role: FIELD_ROLE_TIERS[tier].role };
  }
  return null;
}

/**
 * Names of a layer that holds each cell's raw counts, best first: scanpy's
 * and scvi-tools' `counts`, `raw_counts`, `raw` (a file `x.raw.mtx` beside
 * the values made from it), a layer of UMIs, then any layer named as counts
 * (`spliced_counts`, `counts_rna`). A layer named otherwise
 * is never taken as the counts, whatever it holds: scVelo's `spliced`,
 * `unspliced` and `ambiguous` hold whole numbers and are not a cell's
 * counts.
 */
const COUNTS_LAYER_TIERS = Object.freeze([
  /^counts$/,
  /^raw_counts$/,
  /^raw$/,
  /^(umis?|umi_?counts?)$/,
  /(^|_)counts($|_)/,
]);

/** How many names of counts there are: a matrix taken after every one of them ranks from here. */
export const COUNTS_LAYER_RANKS = COUNTS_LAYER_TIERS.length;

/**
 * How well a layer's name says it holds the counts, 0 best; -1 when it does not say so.
 *
 * @param {string} name
 * @returns {number}
 */
export function countsLayerRank(name) {
  const spelled = normalizedFieldName(name);
  return COUNTS_LAYER_TIERS.findIndex(pattern => pattern.test(spelled));
}

/** Words of a name that say what was made of the counts: `normalized_counts`, `log_counts`, `counts_per_million`. */
const MADE_OF_COUNTS = /(^|_)(log[0-9]*p?[0-9]*|lognorm(ali[sz]ed)?|norm|norm(ali[sz]ed|ed)|per|scaled|transformed|smooth(ed)?|denoised|imputed)($|_)/;

/**
 * Whether a layer's name calls its values counts. `raw` does not: it says
 * what the values were before, which may be normalized ones; nor does a name
 * that says what was made of the counts.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function isCalledCounts(name) {
  const spelled = normalizedFieldName(name);
  return countsLayerRank(name) !== -1 && spelled !== 'raw' && !MADE_OF_COUNTS.test(spelled);
}

/**
 * Names that read as the sample a cell came from, best replicate first: the
 * person, the sample, Seurat's original identity, then the library and the
 * technical batch.
 */
const SAMPLE_FIELD_TIERS = Object.freeze([
  /(^|_)(donors?|patients?|individuals?|subjects?)($|_)/,
  /(^|_)samples?($|_)/,
  /^orig_ident$/,
  /(^|_)(library|libraries|library_id)($|_)/,
  /(^|_)(batch(es)?|plates?|lanes?|wells?|runs?|chips?|flowcells?|channels?|gem_wells?|replicates?|datasets?|studies|study|assays?|suspensions?)($|_)/,
]);

/** Those tiers as the cells were captured: the sample, the original identity, the library, the person, the batch. */
const CAPTURE_ORDER = Object.freeze([1, 2, 3, 0, 4]);

/**
 * The rank of a sample-like name in {@link SAMPLE_FIELD_TIERS}, or null.
 *
 * @param {string} key
 * @returns {number|null}
 */
export function sampleFieldRank(key) {
  const name = normalizedFieldName(key);
  const rank = SAMPLE_FIELD_TIERS.findIndex(pattern => pattern.test(name));
  return rank === -1 ? null : rank;
}

/** The rank of a sample-like name as the cells' captures go (`app/utils/field-roles.js` `captureField`), or null. */
export function captureFieldRank(key) {
  const rank = sampleFieldRank(key);
  return rank === null ? null : CAPTURE_ORDER.indexOf(rank);
}

/** The words that name whom a cell came from, those that name the sample taken of them, those that name what it was
 * measured in, and those that say a name is of its id or number. */
const PERSON_WORDS = Object.freeze(['donor', 'patient', 'individual', 'subject']);
const SAMPLE_WORDS = Object.freeze(['sample', 'biological']);
const MEASURED_IN_WORDS = Object.freeze([
  'library', 'batch', 'plate', 'lane', 'well', 'run', 'chip', 'flowcell', 'channel', 'gem', 'replicate',
  'dataset', 'study', 'assay', 'suspension', 'orig', 'ident', 'sequencing', 'preparation', 'prep', 'experiment', 'pool', 'capture', 'technical',
]);
const ID_WORDS = Object.freeze(['id', 'uuid', 'name', 'number', 'no', 'nr', 'num', 'index', 'key', 'code', 'label', 'barcode', 'accession']);
const SAMPLE_NAME_WORDS = Object.freeze(new Set([...PERSON_WORDS, ...SAMPLE_WORDS, ...MEASURED_IN_WORDS]));
/** A plural of them in the singular. */
const singular = word => word.replace(/^(librar|stud)ies$/, '$1y').replace(/^batches$/, 'batch').replace(/^(.{2,}[^s])s$/, '$1');

/**
 * Whether a field's name is one of the sample itself (`donor_id`, `Sample`,
 * `orig.ident`, `library_uuid`), so it says nothing the samples do not: every
 * word of it names a sample, a library or a batch, or says it is its id. A
 * name of what a sample has (`sample_type`, `patient_status`) is none.
 *
 * @param {string} key
 * @returns {boolean}
 */
export function namesTheSample(key) {
  return sampleFieldRank(key) !== null && nameWords(key).every(word => SAMPLE_NAME_WORDS.has(word));
}

/** The words of a field's name in the singular, without its numbers and what says it is an id (`Donor_IDs_2`: donor). */
function nameWords(key) {
  return normalizedFieldName(key).split('_').map(singular).filter(word => !ID_WORDS.includes(word) && !/^\d+x?$/.test(word));
}

/** What a name of these words names: its last word, or the one before "of" (`integration_donor`: donor; `pool_of_donors`: pool). */
const headOf = words => (words.includes('of') ? words[words.indexOf('of') - 1] : words.at(-1));

/** What a field's name names, one word in the singular (`tissue_sections_2`: section). */
export const headOfName = key => headOf(nameWords(key));

/** Whether what a field's name names is a sample, a library or a batch itself (`integration_donor`), not something one has (`donor_sex`). */
export const headNamesTheSample = key => SAMPLE_NAME_WORDS.has(headOfName(key));

/**
 * What a field's name says its categories are, nearest the person first: 0
 * the people (`donor_id`, `Patient`, `integration_donor`), 1 the samples
 * taken of them (`sample`, `donor_sample_id`); null for any other name: a
 * library or a batch, a pool of donors, something a donor has (`donor_sex`).
 *
 * @param {string} key
 * @returns {0|1|null}
 */
export function personOrSample(key) {
  const words = nameWords(key);
  if (PERSON_WORDS.includes(headOf(words))) return 0;
  return headOf(words) === 'sample' && words.every(word => PERSON_WORDS.includes(word) || SAMPLE_WORDS.includes(word)) ? 1 : null;
}
