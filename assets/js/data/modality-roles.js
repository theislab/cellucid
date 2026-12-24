/**
 * What a modality measures, told by its name: genes, surface proteins or
 * hashtags. The one rule of which tables of an AnnData are a feature space
 * of their own (`anndata/views/feature-tables.js`) and of what a modality
 * is offered: proteins and hashtags, both counted by an antibody's tag, have
 * values of their own (Data mapping › Expression values).
 *
 * A name is read by its words, in any case and however they are joined
 * (`Antibody Capture`, `protein_expression`, `ADT.integrated`): MuData's
 * `rna` and `prot`, 10x's feature types, Seurat's `RNA`, `SCT`, `ADT` and
 * `HTO`, totalVI's arrays. A name none of whose words is known measures
 * something else (`atac`, `CRISPR Guide Capture`), and is null.
 *
 * And which antibodies of a panel are no marker of a kind of cell, by their
 * names: its isotype controls (`ISOTYPE_CONTROLS`), which bind nothing on a
 * cell, so their counts are its noise, and its hashtags (`HASHTAGS`), which
 * bind every cell and say which sample it was stained in.
 *
 * Pure and import-free. Python (`cellucid/_modality_roles.py`) and R
 * (`R/modality-roles.R`) hold the same rule of the names of modalities; the cases of
 * `tests/fixtures/modality-roles.json`, written from this module, are what
 * each repository's test runs.
 *
 * @module data/modality-roles
 */

/** @typedef {'genes'|'proteins'|'hashtags'} ModalityRole */

/** The words that say what a modality measures, by role; hashtags first: a hashtag is read by an antibody too. */
const ROLE_WORDS = Object.freeze(/** @type {ReadonlyArray<readonly [ModalityRole, ReadonlyArray<string>]>} */ ([
  ['hashtags', Object.freeze(['hto', 'htos', 'hashtag', 'hashtags', 'hashing', 'multiplexing'])],
  ['proteins', Object.freeze(['prot', 'protein', 'proteins', 'adt', 'adts', 'antibody', 'antibodies', 'ab', 'cite', 'citeseq'])],
  ['genes', Object.freeze(['rna', 'gex', 'gene', 'genes', 'sct'])],
]));

/** The words of a table that is made from measured values, not of them: a layout, a latent space, a model's own estimate. */
const MADE_WORDS = Object.freeze(['pca', 'apca', 'umap', 'tsne', 'wnn', 'totalvi', 'latent', 'harmony', 'lsi', 'svd', 'scvi', 'denoised', 'foreground', 'background']);

/** @param {string} name @returns {string[]} */
const wordsOf = name => name.toLowerCase().split(/[^a-z0-9]+/).filter(word => word !== '');

/**
 * What the modality `name` measures, or null for something else.
 *
 * @param {string|null|undefined} name
 * @returns {ModalityRole|null}
 */
export function modalityRole(name) {
  if (typeof name !== 'string') return null;
  const words = wordsOf(name);
  return ROLE_WORDS.find(([, known]) => words.some(word => known.includes(word)))?.[0] ?? null;
}

/**
 * Whether the modality `name` counts antibodies' tags: proteins or hashtags,
 * a panel somebody chose, whose sum in a cell is no measure of its depth.
 *
 * @param {string|null|undefined} name
 */
export function countsAntibodies(name) {
  return ['proteins', 'hashtags'].includes(/** @type {string} */ (modalityRole(name)));
}

/**
 * What the feature `name` measures, of a modality it names (`prot:CD3`), or
 * null for a name of none: a gene of the mapped modality, whose own name may
 * hold a colon.
 *
 * @param {string} name
 * @returns {ModalityRole|null}
 */
export function roleOfFeature(name) {
  const at = name.indexOf(':');
  return at < 0 ? null : modalityRole(name.slice(0, at));
}

/**
 * What the values of an `obsm` table named `key` are measurements of:
 * `proteins` or `hashtags`; null for any other table (a layout, scores, a
 * model's estimate of the proteins).
 *
 * @param {string} key
 * @returns {'proteins'|'hashtags'|null}
 */
export function tableRole(key) {
  if (wordsOf(key).some(word => MADE_WORDS.includes(word))) return null;
  const role = modalityRole(key);
  return role === 'genes' ? null : role;
}

/**
 * The isotype controls of a panel of proteins, by name: one that says so
 * (`IgG1_control_TotalSeqB`, `Mouse IgG2a isotype`, `Rat_IgG1kiso`), or the
 * antibody of an animal or a subclass alone (`Mouse-IgG1`, `Hamster IgG`,
 * `IgG2a`). An immunoglobulin named without either is a marker of B cells
 * (`IgD`, `IgG-Fc`).
 * The computation that leaves them out or reads them records the pattern
 * itself, as it does a gene family's (`app/analysis/shared/gene-sets.js`).
 */
export const ISOTYPE_CONTROLS = Object.freeze({
  family: 'isotype',
  pattern: /isotype|(?:^|[^a-z])ig[agm].*(?:iso|control|ctrl)|^igg[0-9]|^(?:(?:armenian|syrian)[^a-z]*)?(?:mouse|rat|rag|hamster|rabbit|goat)[^a-z]*ig[agm]/i,
});

/**
 * The hashtags among the antibodies of a panel, by name: `Hashtag_1`,
 * `TotalSeqB_Hashtag-2`, `HTO_A0251`, `Hash3`, 10x's `CMO301`, BD's
 * `SampleTag01_hs`. In a modality of hashtags every feature is one, whatever
 * its name, but for the tallies a counting tool writes beside them
 * (`COUNTER_TALLIES`).
 */
export const HASHTAGS = Object.freeze({
  family: 'hashtag',
  pattern: /hash[^a-z0-9]*tag|(?:^|[^a-z])[hm]?hto(?![a-z])|^hash(?:ing)?[^a-z]*[0-9]|^cmo[^a-z]*[0-9]|sample[^a-z0-9]*tag/i,
});

/** The antibodies of a panel that mark no kind of cell: what a space of the proteins leaves out. */
export const NO_MARKERS = Object.freeze([ISOTYPE_CONTROLS, HASHTAGS]);

/** What a counting tool writes among the hashtags of its own (CITE-seq-Count, cellhashR): reads of none of them. */
export const COUNTER_TALLIES = /^(?:unmapped|no[_-]match|ambiguous|total[_-]reads|bad[_-]struct)$/i;

/** The name the genes of an AnnData go by beside a table of proteins or hashtags, as MuData names them. */
export const GENES_MODALITY = 'rna';

/** The name such a table goes by as a modality, by its role: MuData's `prot`, and `hto`. */
export const TABLE_MODALITIES = Object.freeze({ proteins: 'prot', hashtags: 'hto' });
