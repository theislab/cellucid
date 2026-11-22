/**
 * What a test that opens the same cells again waits for: the reader keeps
 * the runs of each by-gene index it built in this browser in the background
 * (`data/anndata/reader/kept-indexes.js`), and the next opening reads them.
 */

/**
 * Resolves once every run `reader` is keeping is kept (or given up).
 *
 * @param {import('../../assets/js/data/anndata/reader.js').AnnDataReader} reader
 */
export async function indexesKept(reader) {
  while (reader._keeping.size > 0) await Promise.all([...reader._keeping]);
}
