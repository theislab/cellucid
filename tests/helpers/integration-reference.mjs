/**
 * The references of the batch corrections
 * (`tests/fixtures/compute/integration-reference/`), read, written by
 * `scripts/generate-integration-reference.py`, whose head says what each
 * part is: harmonypy's Harmony and its statement, bbknn's graphs, scanpy's
 * ComBat. Each array by its entry, as `referenceFolder` reads one.
 */
import { referenceFolder } from './trajectory-reference.mjs';

const FOLDER = referenceFolder(new URL('../fixtures/compute/integration-reference/', import.meta.url));

/** `integration.json`: `harmony` (`planted`, `samples`, `latents`), `bbknn`, `combat`, and `pancreas` (its planted batches). */
export const INTEGRATION_REFERENCE = FOLDER.index('integration.json');

/** An array of the references, by its entry. */
export const integrationArray = FOLDER.array;

/** A sparse graph of the references, by its entry. */
export const integrationGraph = FOLDER.graph;

/**
 * Pancreas's components moved as the references' were: each batch's cells
 * by the batch's vector, one rounding to float32.
 *
 * @param {Float32Array} base - Its `X_pca`, cells by original position
 * @returns {Float32Array}
 */
export function movedPancreas(base) {
  const { components, codes, moves } = INTEGRATION_REFERENCE.pancreas;
  const batch = integrationArray(codes);
  const by = integrationArray(moves);
  return base.map((value, at) => value + by[batch[Math.floor(at / components)] * components + at % components]);
}

/**
 * How far `corrected` lies from `reference`, over how far the reference
 * moved `latent` (both root mean squares, over the rows of numbers).
 *
 * @param {Float32Array} corrected
 * @param {Float32Array} reference
 * @param {Float32Array} latent
 * @returns {number}
 */
export function offTheCorrection(corrected, reference, latent) {
  let off = 0;
  let moved = 0;
  for (let i = 0; i < reference.length; i++) {
    if (Number.isNaN(reference[i])) continue;
    off += (corrected[i] - reference[i]) ** 2;
    moved += (reference[i] - latent[i]) ** 2;
  }
  return Math.sqrt(off / moved);
}
