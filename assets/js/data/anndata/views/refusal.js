/**
 * What a layout view says when the file it recognizes is one Cellucid does
 * not show (a 10x molecule table, a MuData with shared features), and where
 * an embedding of an input that holds none is kept (`embeddingHintOf`): a
 * file with no embedding opens, with nothing drawn, and the hint is advice
 * beside it, never a refusal. `open.js` (`explainFormatError`) shows a
 * refusal's message as it is, with what to do; it names both languages'
 * commands where there is something to run.
 *
 * @module data/anndata/views/refusal
 */

/**
 * A refusal of a recognized file, its message written for the person who
 * opened it.
 */
export class LayoutRefusal extends Error {
  /**
   * @param {string} message
   * @param {{reason: string}} details - `reason`: a stable word for tests
   *   and logs (`molecule-table`, `shared-features`, …)
   */
  constructor(message, { reason }) {
    super(message);
    this.name = 'LayoutRefusal';
    this.reason = reason;
  }
}

/**
 * Where an embedding of a 10x Cell Ranger matrix is, by what was opened:
 * Cell Ranger's `outs/` folder holds UMAP and t-SNE projections beside the
 * matrix. A file on this computer is beside its folder; a link opens one
 * file, never a folder, so its folder is opened from this computer once
 * downloaded (no provider shares a folder, and an archive of one is not a
 * format Cellucid reads); an `outs/` folder opened without projections was
 * run without its secondary analysis.
 *
 * @param {'file'|'folder'} opened
 * @param {boolean} fromLink
 * @returns {string}
 */
function tenxEmbeddingHint(opened, fromLink) {
  if (opened === 'folder') {
    return 'Its analysis/ folder holds no UMAP or t-SNE projection (Cell Ranger was run with --nosecondary).';
  }
  return fromLink
    ? 'Cell Ranger writes UMAP and t-SNE projections beside it, in the outs/ folder, which a link to one file cannot ' +
      'bring along: download the whole outs/ folder and open it from this computer (Open… › Folder…).'
    : 'Cell Ranger writes UMAP and t-SNE projections beside it: open the whole outs/ folder (Open… › Folder…), ' +
      'which holds this file and analysis/.';
}

/** A MatrixMarket matrix Cell Ranger wrote (`filtered_feature_bc_matrix/`, Cell Ranger 2's `gene_bc_matrices/`). */
const CELL_RANGER_MATRIX = /feature_bc_matrix|gene_bc_matrices/;

/**
 * Where an embedding of this kind of input is, when the input itself holds
 * none; null when nothing is known. A function of what was opened alone
 * (the input format's id, `data/input-formats.js`, whether it came from a
 * link, and a MatrixMarket folder's matrix path), so a converted store
 * reopened from this browser's storage, without its converter, gets the
 * same sentence as on the first visit.
 *
 * @param {{format: string|null, fromLink?: boolean, matrixPath?: string|null, samples?: number}} opened -
 *   `samples`: how many were read as one, whose own embeddings are none of the whole's; `matrixPath`: the matrix file of a MatrixMarket folder, as the folder
 *   names it (`filtered_feature_bc_matrix/matrix.mtx.gz`)
 * @returns {string|null}
 */
export function embeddingHintOf({ format, fromLink = false, matrixPath = null, samples = 1 }) {
  if (samples > 1) return null;
  if (format === 'tenx-h5') return tenxEmbeddingHint('file', fromLink);
  if (format === 'tenx-outs') return tenxEmbeddingHint('folder', fromLink);
  if (format === 'xenium-outs') return 'It holds no table of the places of its cells (cells.csv.gz or cells.parquet): open the whole folder the instrument wrote.';
  if (format === 'loom') return 'A Loom file keeps an embedding as cell attributes (an n × 2 X_umap, or _X and _Y); this one has none.';
  // A link (a GEO sample's files) has no outs/ folder beside it to point to.
  if (format === 'mtx' && !fromLink && CELL_RANGER_MATRIX.test(matrixPath ?? '')) {
    return 'The Cell Ranger outs/ folder it came from holds UMAP and t-SNE projections: open that folder.';
  }
  return null;
}
