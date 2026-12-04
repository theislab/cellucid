/**
 * The embedding references (`tests/fixtures/compute/embedding-reference/`),
 * read, both written by `scripts/generate-embedding-reference.py`:
 * openTSNE's affinities and layouts, scikit-learn's t-SNE and scanpy's
 * density (`embedding.json`), and `fa2_modified`'s ForceAtlas2
 * (`forceatlas2.json`), on Pancreas and a planted synthetic set. Each array
 * by its entry, as `referenceFolder` reads one; the measures they are
 * compared by are `layout-quality.mjs`'s.
 */
import { referenceFolder } from './trajectory-reference.mjs';

const FOLDER = referenceFolder(new URL('../fixtures/compute/embedding-reference/', import.meta.url));

/** `embedding.json`: t-SNE's neighbours, P, runs and measures, and the densities, by dataset. */
export const EMBEDDING_REFERENCE = FOLDER.index('embedding.json');

/** `forceatlas2.json`: ForceAtlas2's start, layouts, first steps and measures, by dataset. */
export const FORCEATLAS2_REFERENCE = FOLDER.index('forceatlas2.json');

/** An array of the embedding references, by its entry. */
export const embeddingArray = FOLDER.array;

/** A sparse graph of the embedding references, by its entry. */
export const embeddingGraph = FOLDER.graph;
