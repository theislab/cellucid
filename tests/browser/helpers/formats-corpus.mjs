/**
 * The formats corpus (`tests/fixtures/<folder>/<writer>.zip`, made by
 * `scripts/formats-corpus/`) for a page: one of its files or folders
 * written to a temporary directory, as a person would have it on disk to
 * pick or drop. The specs that open a Loom, a 10x Cell Ranger file, a
 * MuData or a SpatialData store read their fixtures through it.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const CORPUS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

/** Every entry of a ZIP archive (stored or deflated), by its path, read from its central directory. */
function unzip(bytes) {
  const entries = new Map();
  let end = bytes.length - 22;
  while (bytes.readUInt32LE(end) !== 0x06054b50) end--;
  let at = bytes.readUInt32LE(end + 16);
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index++) {
    const method = bytes.readUInt16LE(at + 10);
    const size = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30);
    const comment = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + size);
    if (!name.endsWith('/')) entries.set(name, method === 0 ? Buffer.from(data) : inflateRawSync(data));
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

/**
 * One corpus file or folder (`inside` the archive `<folder>/<writer>.zip`)
 * written to a new temporary directory: its path there. A Zarr store, which
 * the archive holds as a ZIP, is asked for by either name: `cells.zarr.zip`
 * the ZIP, `cells.zarr` the folder it was. The directory is added to `made`,
 * for the caller to remove (`removeUnpacked`).
 *
 * @param {string} folder - `loom`, `tenx`, `mudata`, `spatialdata`, …
 * @param {string} writer - The archive's name: the writer and its version (`mudata-0.4.1`)
 * @param {string} inside - The file or folder in it
 * @param {string[]} made
 * @returns {Promise<string>}
 */
export async function unpackedCorpus(folder, writer, inside, made) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cellucid-corpus-'));
  made.push(directory);
  const archive = unzip(readFileSync(path.join(CORPUS, folder, `${writer}.zip`)));
  const packed = archive.get(`${inside}.zip`);
  const entries = packed === undefined ? archive : new Map([...unzip(packed)].map(([name, data]) => [`${inside}/${name}`, data]));
  for (const [name, data] of entries) {
    if (name !== inside && !name.startsWith(`${inside}/`)) continue;
    const target = path.join(directory, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  return path.join(directory, inside);
}

/** Remove the directories `unpackedCorpus` made. */
export function removeUnpacked(made) {
  return Promise.all(made.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
}
