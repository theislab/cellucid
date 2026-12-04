/**
 * The trajectory references (`tests/fixtures/compute/trajectory-reference/`),
 * read: scanpy's and umap-learn's (`trajectory.json`, written by
 * `scripts/generate-trajectory-reference.py`) and Palantir's
 * (`palantir.json`, by `scripts/generate-palantir-reference.py`), each array
 * of them by its entry (`{file, type, shape}`: the file of its
 * little-endian values beside the index). `referenceFolder` reads the
 * arrays of any folder of Compute's references the same way.
 */
import { readFileSync } from 'node:fs';

const TYPES = Object.freeze({ f32: Float32Array, f64: Float64Array, i32: Int32Array, u16: Uint16Array });

/**
 * The arrays of a folder of references, by their entries: `array` a typed
 * array of its own (aligned, whatever the file's place in the buffer it was
 * read into), `graph` a sparse graph (`{indptr, indices, data}`, each an
 * array's entry) as the reader hands one over, its indices as 32-bit
 * integers.
 *
 * @param {URL} folder
 */
export function referenceFolder(folder) {
  /** @param {{file: string, type: keyof typeof TYPES}} entry */
  const array = ({ file, type }) => {
    const Type = TYPES[type];
    if (Type === undefined) throw new RangeError(`${file}: no array type '${type}'`);
    const bytes = readFileSync(new URL(file, folder));
    return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  /** @param {{indptr: Object, indices: Object, data: Object}} entry */
  const graph = ({ indptr, indices, data }) => ({ indptr: array(indptr), indices: Int32Array.from(array(indices)), data: array(data) });
  return { array, graph, index: name => JSON.parse(readFileSync(new URL(name, folder), 'utf8')) };
}

const FOLDER = referenceFolder(new URL('../fixtures/compute/trajectory-reference/', import.meta.url));

/** `trajectory.json`: scanpy's diffusion maps, DPT, spectral layouts and the velocity check, by dataset. */
export const TRAJECTORY_REFERENCE = FOLDER.index('trajectory.json');

/** `palantir.json`: Palantir's diffusion maps, runs and gene trends, and scanpy's PAGA, on Pancreas. */
export const PALANTIR_REFERENCE = FOLDER.index('palantir.json');

/** An array of the trajectory references, by its entry. */
export const referenceArray = FOLDER.array;

/** A sparse graph of the trajectory references, by its entry. */
export const referenceGraph = FOLDER.graph;
