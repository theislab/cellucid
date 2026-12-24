/**
 * A small file behind a link, read by the page itself: its start first, so
 * that what it says of itself is known before the rest is asked for, then
 * the rest, once whoever opens it wants it. A session file's link is read so
 * (`link-source.js` `sessionFileOfLink`); a dataset's file is the reader
 * worker's.
 *
 * It is read as the file its provider described (`sources/remote-file.js`
 * `describeRemoteFile`): in parts where its host serves them, each answer
 * held to the version described, else whole. Nothing of it is kept in this
 * browser's storage.
 *
 * @module data/linked-file
 */

import { createByteReader } from '../formats/io/byte-reader.js';
import { HEAD_BYTES, httpByteSource } from '../formats/io/byte-source.js';
import { cancelled } from '../utils/abort.js';
import { confirmSourceUnreadable, releaseSourceAccessesOf, resolveSourceAccess } from './sources/access.js';
import { downloadRemoteFile } from './sources/remote-file.js';

/**
 * The piece its rest is read and held in. The reader splits a piece over the
 * link's connections as any read of its size; held as Blobs, which the
 * browser may put on the disk, the pieces of a large file fill no memory.
 */
const PIECE_BYTES = 16 * 1024 * 1024;

/** Where nothing is stored: `downloadRemoteFile` then holds the file in memory. */
const KEEPS_NOTHING = Object.freeze({});

/**
 * How the byte source asks for a file behind a sign-in or an expiring link,
 * on the page, where the access is registered (`sources/access.js`).
 */
function pageAccess({ ref, stale, changed, unreadable, limited }) {
  return {
    target: ({ refresh }) => resolveSourceAccess(ref, { refresh }),
    isStale: status => stale.includes(status),
    isChanged: status => changed.includes(status),
    unreadable,
    limited,
    confirmUnreadable: () => confirmSourceUnreadable(ref),
  };
}

/**
 * A file as whoever reads it takes it: its name, its exact size, and its
 * bytes from the start, asked of the host only as far as they are read
 * (`session/history-file.js` `readHistoryFileManifest` stops after its
 * manifest). Read again, what was read is not asked for again.
 *
 * @typedef {{name: string, size: number, stream: () => ReadableStream<Uint8Array>}} StreamedFile
 */

/**
 * @typedef {Object} LinkedFile
 * @property {StreamedFile} source
 * @property {() => void} close - Lets its access go
 */

/**
 * @param {{name: string, transport: 'ranges'|'download', resource: Object}} file - `describeRemoteFile`
 * @param {{signal?: AbortSignal|null, onBytes?: (arrived: number, total: number|null) => void}} [options] - Of what is
 *   read before this resolves: all of a file its host serves only whole
 * @returns {Promise<LinkedFile>}
 */
export async function openLinkedFile({ name, transport, resource }, { signal = null, onBytes = () => {} } = {}) {
  const close = () => releaseSourceAccessesOf({ file: resource });
  if (transport === 'download') {
    const total = resource.contentCoded === true ? null : resource.size;
    const { file } = await downloadRemoteFile(resource, { signal, onBytes: arrived => onBytes(arrived, total), environment: KEEPS_NOTHING });
    return Object.freeze({ source: Object.freeze({ name, size: file.size, stream: () => file.stream() }), close });
  }
  const { size, head = null, access = null } = resource;
  const reader = createByteReader(httpByteSource({
    url: resource.url,
    size,
    name,
    identity: resource.identity,
    etag: head?.etag ?? resource.etag ?? null,
    lastModified: resource.lastModified ?? null,
    head: head?.bytes ?? null,
  }, access === null ? {} : { access: pageAccess(access) }), { head: head === null ? null : { bytes: head.bytes, ms: head.ms } });
  // Its start alone, then the rest in pieces: `[from, to)` of each.
  const pieces = [[0, Math.min(HEAD_BYTES, size)]];
  while (pieces.at(-1)[1] < size) {
    const from = pieces.at(-1)[1];
    pieces.push([from, Math.min(from + PIECE_BYTES, size)]);
  }
  /** @type {Array<Blob|null>} The pieces read so far. */
  const held = pieces.map(() => null);
  const pieceAt = async (index, readSignal) => {
    const [from, to] = pieces[index];
    held[index] ??= new Blob([await reader.read(from, to - from, { signal: readSignal, cache: index === 0 })]);
    return held[index];
  };
  return Object.freeze({
    source: Object.freeze({
      name,
      size,
      stream() {
        let next = 0;
        // Whoever stops reading stops what is on its way too.
        const reading = new AbortController();
        return new ReadableStream({
          async pull(controller) {
            if (next === pieces.length) {
              controller.close();
              return;
            }
            const piece = await pieceAt(next, reading.signal);
            next += 1;
            controller.enqueue(new Uint8Array(await piece.arrayBuffer()));
          },
          cancel(reason) {
            reading.abort(cancelled('superseded', `The reading of ${name} ended.`, reason));
          },
        }, { highWaterMark: 0 });
      },
    }),
    close,
  });
}
