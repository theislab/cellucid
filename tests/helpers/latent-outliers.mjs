/**
 * The outlier quantile of every cell of a latent space held in memory, as
 * the app computes it (`data/latent-outliers.js` `LatentOutlierQuantiles`):
 * the whole array is the one slab of each pass the stream makes
 * (`data/latent-outliers-stream.js`).
 */
import { LatentOutlierQuantiles } from '../../assets/js/data/latent-outliers.js';

/**
 * @param {{latent: Float32Array, width: number, codes: ArrayLike<number>, nCategories: number, minPoints: number}} task
 * @returns {Float32Array}
 */
export function latentOutlierQuantiles({ latent, width, codes, nCategories, minPoints }) {
  const outliers = new LatentOutlierQuantiles({ nCells: latent.length / width, width, codes, nCategories, minPoints });
  if (outliers.needsLatent) {
    outliers.addCentroidRows(latent, 0);
    outliers.finishCentroids();
    outliers.addDistanceRows(latent, 0);
  }
  return outliers.finish();
}
