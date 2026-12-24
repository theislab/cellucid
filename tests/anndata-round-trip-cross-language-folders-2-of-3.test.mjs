/**
 * A save into a folder cut short, read by anndata, zarr-python, scanpy, mudata and cellucid-r: tests 2, 5,
 * 8, … of `anndata-round-trip-cross-language-folders.mjs`, which says what they hold; the three files run
 * beside one another.
 */
// Python and R run in child processes.
import './helpers/process-of-its-own.mjs';
import './helpers/anndata-reader-in-process.mjs';
import { folderTests } from './anndata-round-trip-cross-language-folders.mjs';

folderTests(2, 3);
