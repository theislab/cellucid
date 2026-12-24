/**
 * A shape as GeoParquet and GeoPackage store one, well-known binary (WKB):
 * a byte that says the order of the others, a number that says what it is,
 * then its coordinates. Points, polygons and sets of polygons are read, as
 * GeoJSON writes them; heights and measures are passed over.
 *
 * @module formats/wkb
 */

const POINT = 1;
const POLYGON = 3;
const MULTI_POLYGON = 6;

/** Flags PostGIS's own dialect adds to the kind: a height, a measure, a reference system before the coordinates. */
const FLAGS = Object.freeze({ height: 0x80000000, measure: 0x40000000, system: 0x20000000 });

/** @typedef {{type: 'Point', coordinates: [number, number]}|{type: 'Polygon', coordinates: Array<Array<[number, number]>>}|{type: 'MultiPolygon', coordinates: Array<Array<Array<[number, number]>>>}} Geometry */

/**
 * The shape in `bytes[start, end)`: null for another kind (a line), for an
 * empty point and for bytes that hold none.
 *
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 * @returns {Geometry|null}
 */
export function readWkb(bytes, start, end) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
  let at = 0;
  const shape = () => {
    const little = view.getUint8(at) === 1;
    const code = view.getUint32(at + 1, little);
    at += code & FLAGS.system ? 9 : 5;
    // The standard's dialect counts them in thousands: 1 a height, 2 a measure, 3 both.
    const plain = (code & 0x1fffffff) >>> 0;
    const dialect = Math.floor(plain / 1000);
    const extra = Number((code & FLAGS.height) !== 0) + Number((code & FLAGS.measure) !== 0) + (dialect === 3 ? 2 : Math.min(dialect, 1));
    const count = () => {
      at += 4;
      return view.getUint32(at - 4, little);
    };
    /** @returns {[number, number]} */
    const place = () => {
      const x = view.getFloat64(at, little);
      const y = view.getFloat64(at + 8, little);
      at += 16 + extra * 8;
      return [x, y];
    };
    const list = item => {
      const items = [];
      for (let left = count(); left > 0; left--) items.push(item());
      return items;
    };
    switch (plain % 1000) {
      case POINT: return { type: 'Point', coordinates: place() };
      case POLYGON: return { type: 'Polygon', coordinates: list(() => list(place)) };
      case MULTI_POLYGON: {
        const parts = list(shape);
        return parts.every(part => part?.type === 'Polygon') ? { type: 'MultiPolygon', coordinates: parts.map(part => part.coordinates) } : null;
      }
      default: return null;
    }
  };
  try {
    const read = /** @type {Geometry|null} */ (shape());
    return read?.type === 'Point' && Number.isNaN(read.coordinates[0]) ? null : read;
  } catch (error) {
    // Cut short: its counts reach past its bytes.
    if (error instanceof RangeError) return null;
    throw error;
  }
}
