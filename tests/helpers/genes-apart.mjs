/**
 * An atlas whose genes are a chunk each, so a reader holds the ones it read
 * and not the others: every value of gene `g` is `g + shift`. As the files of
 * a Zarr folder, by path, and as one `.zarr.zip`.
 */
import { annData, dense, mapping, stringFrame, zarrEntries } from './anndata-store.mjs';
import { createZipWriter } from '../../assets/js/formats/zip/writer.js';

/**
 * @param {{cells: number, genes: number, shift?: number}} atlas
 * @returns {Map<string, Uint8Array>}
 */
export function genesApart({ cells, genes, shift = 0 }) {
  const X = new Float32Array(cells * genes);
  for (let i = 0; i < X.length; i++) X[i] = (i % genes) + shift;
  const entries = zarrEntries(annData({
    obs: stringFrame(Array.from({ length: cells }, (_, i) => `c${i}`)),
    var: stringFrame(Array.from({ length: genes }, (_, g) => `G${g}`)),
    obsm: mapping({ X_umap: dense(Float32Array.from({ length: cells * 2 }, (_, i) => i % 977), [cells, 2]) }),
    X: dense(X, [cells, genes], { chunks: [cells, 1] }),
  }));
  const documents = [...entries].filter(([key]) => /\.(zgroup|zattrs|zarray)$/.test(key));
  entries.set('.zmetadata', new TextEncoder().encode(JSON.stringify({
    zarr_consolidated_format: 1, metadata: Object.fromEntries(documents.map(([key, bytes]) => [key, JSON.parse(new TextDecoder().decode(bytes))])),
  })));
  return entries;
}

/** The files `entries` as one archive. @param {Map<string, Uint8Array>} entries @returns {Promise<Uint8Array>} */
export async function zipped(entries) {
  const parts = [];
  const zip = createZipWriter({ write: async part => { parts.push(part.slice()); } });
  for (const [path, bytes] of entries) await zip.add(path, bytes);
  await zip.finish();
  return new Uint8Array(Buffer.concat(parts));
}
