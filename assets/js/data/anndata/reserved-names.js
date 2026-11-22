/**
 * @fileoverview The names Cellucid writes into an AnnData for itself, said
 * once: the priority layout's column and table, the columns a copy writes
 * for highlight groups and gene sets, and `uns['cellucid']`; and, by slot,
 * the names a computed element never takes because of them or of anndata's
 * own.
 *
 * - `obs['cellucid_original_position']` is read by the reader itself as each
 *   row's original position in a file stored in priority order
 *   (`priority-layout.js`), so an element under that name would change
 *   which cells the rows are.
 * - `varm['cellucid_prefix_counts']` is read as each gene's stored values
 *   below each prefix level.
 * - `cellucid_highlight__…` obs columns and `cellucid_gene_set__…` var
 *   columns are the ones "Save AnnData with this state…" and the packages
 *   write for highlight groups and gene sets
 *   (`app/history/exports/anndata-copy.js`).
 * - `uns['cellucid']` holds the file's Cellucid metadata, the computed
 *   results an apply wrote and its provenance.
 * - `_index` is anndata's: the name a frame's index takes when it has none
 *   of its own, which anndata refuses as a column's.
 *
 * A leaf with no imports: the kept-code fingerprint of a computed result
 * covers the names rule (`write/names.js` `computedKeyRefusal`), and so
 * this module, and nothing more of the reader.
 *
 * @module data/anndata/reserved-names
 */

/** The obs column holding each row's original position. */
export const PRIORITY_ORIGINAL_COLUMN = 'cellucid_original_position';
/** The varm array of each gene's stored values within each prefix level. */
export const PREFIX_COUNTS_KEY = 'cellucid_prefix_counts';
/** The start of every highlight group's obs column (as `pull` and the packages name it). */
export const HIGHLIGHT_PREFIX = 'cellucid_highlight__';
/** The start of every gene set's var column. */
export const GENE_SET_PREFIX = 'cellucid_gene_set__';
/** The uns key of Cellucid's own record. */
const CELLUCID_UNS_KEY = 'cellucid';
/** The name of a frame's index when it has none of its own; anndata refuses it as a column's. */
export const DEFAULT_FRAME_INDEX = '_index';

/**
 * The names a computed element never takes, by slot: each name in `exact`,
 * and each name starting with one of `prefixes`.
 *
 * @type {Readonly<Record<string, Readonly<{exact: ReadonlyArray<string>, prefixes: ReadonlyArray<string>}>>>}
 */
export const RESERVED_ELEMENT_NAMES = Object.freeze({
  obs: Object.freeze({ exact: Object.freeze([PRIORITY_ORIGINAL_COLUMN, DEFAULT_FRAME_INDEX]), prefixes: Object.freeze([HIGHLIGHT_PREFIX]) }),
  var: Object.freeze({ exact: Object.freeze([DEFAULT_FRAME_INDEX]), prefixes: Object.freeze([GENE_SET_PREFIX]) }),
  'raw.var': Object.freeze({ exact: Object.freeze([DEFAULT_FRAME_INDEX]), prefixes: Object.freeze([GENE_SET_PREFIX]) }),
  obsm: Object.freeze({ exact: Object.freeze([]), prefixes: Object.freeze([]) }),
  varm: Object.freeze({ exact: Object.freeze([PREFIX_COUNTS_KEY]), prefixes: Object.freeze([]) }),
  'raw.varm': Object.freeze({ exact: Object.freeze([]), prefixes: Object.freeze([]) }),
  obsp: Object.freeze({ exact: Object.freeze([]), prefixes: Object.freeze([]) }),
  uns: Object.freeze({ exact: Object.freeze([CELLUCID_UNS_KEY]), prefixes: Object.freeze([]) }),
});
