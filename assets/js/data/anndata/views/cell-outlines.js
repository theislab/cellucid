/**
 * The outlines of a slide's segmented cells, a GeoJSON file, as the place of
 * each: the centroid of its polygons, as shapely gives it (each weighted by
 * its area, a hole's taken off).
 *
 * @module data/anndata/views/cell-outlines
 */

import { forEachJsonItem } from '../../../formats/text/json-items.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { LayoutRefusal } from './refusal.js';

/**
 * The centroid of polygons, each a list of rings of `[x, y]` whose first is
 * its outline and whose others are holes; null where they enclose nothing.
 *
 * @param {Array<Array<Array<[number, number]>>>} polygons
 * @returns {[number, number]|null}
 */
export function centroidOf(polygons) {
  const [originX, originY] = polygons[0]?.[0]?.[0] ?? [NaN, NaN];
  let [area, sumX, sumY] = [0, 0, 0];
  for (const rings of polygons) {
    rings.forEach((ring, index) => {
      // From the first corner, so that places far from the origin lose nothing.
      let [twice, x, y] = [0, 0, 0];
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = [ring[i][0] - originX, ring[i][1] - originY];
        const next = ring[(i + 1) % ring.length];
        const [bx, by] = [next[0] - originX, next[1] - originY];
        const cross = ax * by - bx * ay;
        twice += cross;
        x += (ax + bx) * cross;
        y += (ay + by) * cross;
      }
      // A ring is written either way round.
      const sign = (twice < 0 ? -1 : 1) * (index === 0 ? 1 : -1);
      area += sign * twice;
      sumX += sign * x;
      sumY += sign * y;
    });
  }
  return area > 0 ? [originX + sumX / (3 * area), originY + sumY / (3 * area)] : null;
}

/**
 * The middle of a shape as GeoJSON writes one: a point itself, the centroid
 * of polygons; null for any other, and for one that encloses nothing.
 *
 * @param {{type: string, coordinates: any}|null|undefined} geometry
 * @returns {[number, number]|null}
 */
export function centerOf(geometry) {
  if (geometry?.type === 'Point') return geometry.coordinates;
  if (geometry?.type === 'Polygon') return centroidOf([geometry.coordinates]);
  return geometry?.type === 'MultiPolygon' ? centroidOf(geometry.coordinates) : null;
}

/**
 * The places of the cells, x and y of each, NaN where the file has no
 * outline of one.
 *
 * @param {{size: number, read: Function}} reader
 * @param {string} label - What messages call the file
 * @param {{cells: import('../../../utils/string-index.js').StringIndex, nameOf: (properties: Record<string, any>) => string, signal?: AbortSignal|null, activity?: Object|null}} options -
 *   `nameOf`: the cell an outline is of, from what the file says of it
 * @returns {Promise<Float64Array>}
 */
export async function readOutlinePlaces(reader, label, { cells, nameOf, signal = null, activity = null }) {
  const places = allocateTypedArray(Float64Array, cells.size * 2, 'Places of the cells').fill(Number.NaN);
  try {
    await forEachJsonItem(reader, ({ geometry, properties }) => {
      const cell = cells.get(nameOf(properties ?? {}));
      const center = cell === undefined ? null : centerOf(geometry);
      if (center !== null) places.set(center, cell * 2);
    }, { signal, activity });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new LayoutRefusal(`${label} holds no outlines of cells: it is no whole GeoJSON.`, { reason: 'outs-json' });
  }
  return places;
}
