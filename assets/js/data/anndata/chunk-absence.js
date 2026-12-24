/**
 * What a chunk that is not in a dataset's Zarr store is.
 *
 * Cellucid's writers store every chunk of a Zarr array and mark it so, and
 * the read of one that is not there is refused
 * (`formats/zarr/every-chunk.js`). zarr-python and others leave out a chunk
 * that holds only the fill value, so of their stores an absent chunk may be
 * a run of zeros, or a piece this copy lacks: an upload cut short, a file
 * over a host's size limit, a host that answers "not found" for a while.
 * `chunkAbsence` is the one rule of which it is, by what the array is to
 * AnnData, whoever wrote it:
 *
 * - **refused**, where it cannot be what was written: the positions of a
 *   sparse matrix (`indices`) of more entries than lines (a line holds each
 *   position once, so a chunk of zeros would be as many lines in a row that
 *   hold the first position and nothing else), and the names a column of
 *   them holds once each (an axis's index, a categorical's categories: a
 *   chunk of the empty text would repeat it);
 * - **told**, where it hardly is: the values of a sparse matrix (`data`),
 *   which holds the entries that are not zero. It is read as zeros, as the
 *   format says, and the person is told that parts are missing
 *   (`missing-parts.js`);
 * - **filled** anywhere else.
 *
 * This decides which values a read of a matrix answers, so what is kept of
 * one is kept by this code (`scripts/kept-code-fingerprints.mjs`): the
 * module holds nothing else.
 *
 * @module data/anndata/chunk-absence
 */

/**
 * What an absent chunk of the array at `path` is (`openZarr`'s `absence`;
 * the module's note).
 *
 * @param {string} path
 * @param {readonly number[]} shape
 * @param {(path: string) => Object|null} attrsOf
 * @returns {import('../../formats/zarr/array.js').ChunkAbsence}
 */
export function chunkAbsence(path, shape, attrsOf) {
  const cut = path.lastIndexOf('/');
  const name = path.slice(cut + 1);
  const parent = cut < 0 ? null : attrsOf(path.slice(0, cut));
  if (parent === null || shape.length !== 1 || !(shape[0] > 0)) return 'filled';
  const encoding = parent['encoding-type'];
  const refusedIf = whole => (whole && shape[0] > 1 ? 'refused' : 'filled');
  if (encoding === 'categorical') return refusedIf(name === 'categories');
  if (encoding === 'dataframe') return refusedIf(name === parent._index);
  if (encoding !== 'csr_matrix' && encoding !== 'csc_matrix') return 'filled';
  if (name === 'data') return 'told';
  if (name !== 'indices' || !Array.isArray(parent.shape)) return 'filled';
  const [lines, positions] = encoding === 'csr_matrix' ? parent.shape : [...parent.shape].reverse();
  return refusedIf(positions > 1 && shape[0] > lines);
}
