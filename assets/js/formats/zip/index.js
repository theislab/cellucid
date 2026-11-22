/**
 * ZIP archives, read in place.
 *
 * `openZipArchive(reader)` opens an archive through a byte reader
 * (`formats/io`), so a local `File` and a remote archive read with HTTP range
 * requests are the same to it: opening reads the end of the file, and each
 * entry is read (one range for header and data, many entries in parallel)
 * and checked when asked for (`archive.js`, whose `entryMap` addresses the
 * entries of a zipped folder by their path inside it).
 *
 * Used by the Zarr store reader (`formats/zarr`, a `.zarr.zip`), by the
 * AnnData opener (`data/anndata/open.js`) and, for its CRC-32, by the
 * figure export.
 *
 * @module formats/zip
 */

export { openZipArchive } from './archive.js';
export { ZipFormatError, ZipUnsupportedError } from './errors.js';
