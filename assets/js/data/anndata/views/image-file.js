/**
 * A picture kept as an image file beside a matrix, presented as the array
 * it stands for: rows, columns and colors, the file's own bytes. Its size is
 * read as the folder opens (its first bytes); its pixels are read and decoded
 * whole, on a decode worker, when a part of them is first asked for, and kept
 * with the store's decoded chunks, so the next part decodes nothing again.
 *
 * @module data/anndata/views/image-file
 */

import { pngDecodeScript } from '../../../../workers/scripts.js';
import { runOnDecodeWorker } from '../../../formats/io/decode-pool.js';
import { PNG_HEAD_BYTES, PngError, decodePng, pngHeadOf } from '../../../formats/png/decode.js';
import { normalizeSelection, numericDtype, selectionSize } from '../../../formats/store.js';
import { cStrides, copyBox } from '../../../formats/zarr/chunks.js';
import { SharedWorks } from '../../../utils/abort.js';
import { fromWire } from '../../../utils/error-wire.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { encodingAttrs } from './view-nodes.js';

const PNG_MODULE = pngDecodeScript().href;

/**
 * The array of a PNG file, or null for a file that is none.
 *
 * @param {{path: string, reader: {size: number, read: Function}, label: string, decoded: import('../../../formats/io/byte-cache.js').ByteCache}} file -
 *   `path`: where the array stands; `label`: what messages call the file; `decoded`: where its pixels are kept
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @returns {Promise<Object|null>}
 */
export async function pngArray({ path, reader, label, decoded }, options) {
  const head = reader.size < PNG_HEAD_BYTES ? null : pngHeadOf(await reader.read(0, PNG_HEAD_BYTES, options));
  if (head === null) return null;
  const shape = head.colors === 1 ? [head.height, head.width] : [head.height, head.width, head.colors];
  const strides = cStrides(shape);
  const works = new SharedWorks();
  const decode = async ({ signal = null, activity = null }) => {
    const args = { bytes: await reader.read(0, reader.size, { signal, activity }), label };
    const { pixels } = await runOnDecodeWorker({
      module: PNG_MODULE,
      name: 'decodePng',
      args,
      size: head.width * head.height * head.colors,
      signal,
      activity,
      revive: data => fromWire(data, { PngError: ({ code, message }) => new PngError(code, message) }),
      inThread: () => decodePng(args),
    });
    decoded.set(path, pixels, pixels.byteLength);
    return pixels;
  };
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze(encodingAttrs('array')),
    attributeType: () => null,
    shape,
    dtype: numericDtype('uint', 1),
    chunks: null,
    fillValue: null,
    storedBytes: async () => reader.size,
    async read(selection, readOptions = {}) {
      const box = normalizeSelection(shape, selection, path);
      const pixels = decoded.get(path) ?? await works.run(0, decode, readOptions);
      const extents = box.map(([start, stop]) => stop - start);
      const out = allocateTypedArray(Uint8Array, selectionSize(box), 'A picture');
      if (out.length > 0) copyBox(pixels, box.reduce((sum, [start], axis) => sum + start * strides[axis], 0), strides, out, 0, cStrides(extents), extents, 1);
      return out;
    },
  });
}
