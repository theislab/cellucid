/**
 * Whoever reads a file of a kept directory holds the directory, for as long
 * as the read lasts (`data/kept/locks.js`), so nothing of it is removed
 * under a read: WebKit logs a read of a file removed after the read began
 * as a failed load ("WebKitBlobResource error 1"), whatever the caller does
 * with the error (`kept-parts.spec.mjs`, macOS WebKit). Here a reader is
 * held inside its read of a kept directory's manifest while another
 * context forgets every kept copy of the file: the record goes at once (no
 * opening finds it again), nothing on disk is removed until the read is
 * done and the reader let go, and then the directory goes.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  TRANSCODED_DIRECTORY,
  findKeptStores,
  forgetKeptFile,
  listKeptStores,
  openKeptJournal,
} from '../assets/js/data/anndata/transcode/space.js';
import { sweepPending } from '../assets/js/data/kept/room.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

const IDENTITY = Object.freeze({ kind: 'remote', key: 'url:lung', version: 'census:1' });
const FILED = Object.freeze({ parts: IDENTITY, size: 64 });

/** `environment`'s storage, whose manifest reads wait for `held()` first. */
function heldManifests(environment, held) {
  const folder = handle => ({
    ...handle,
    async getFileHandle(name, options) {
      const file = await handle.getFileHandle(name, options);
      if (name !== 'manifest.json') return file;
      return { ...file, getFile: async () => { await held(); return file.getFile(); } };
    },
  });
  const parent = handle => ({
    ...handle,
    getDirectoryHandle: async (name, options) => folder(await handle.getDirectoryHandle(name, options)),
  });
  const root = handle => ({
    ...handle,
    getDirectoryHandle: async (name, options) => (name === TRANSCODED_DIRECTORY ? parent : folder)(await handle.getDirectoryHandle(name, options)),
  });
  return {
    ...environment,
    navigator: {
      storage: { ...environment.navigator.storage, getDirectory: async () => root(await environment.navigator.storage.getDirectory()) },
      get locks() {
        return environment.navigator.locks;
      },
    },
  };
}

test('a kept directory is removed only once whoever reads its files has let go', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const journal = await openKeptJournal(FILED, { environment: disk.environment, manifest: { kind: 'parts', size: 64 } });
  assert.notEqual(journal, null);
  await journal.appendRange('', 0, new Uint8Array(16).fill(7));
  await journal.close();
  journal.release();
  const kept = path.join(disk.root, TRANSCODED_DIRECTORY);
  const [directory] = readdirSync(kept);
  const manifest = path.join(kept, directory, 'manifest.json');
  assert.equal((await listKeptStores(disk.environment)).length, 1);

  // A reader finds what is kept of the file, and is held inside its read of the manifest.
  let reached;
  const reading = new Promise(resolve => { reached = resolve; });
  let release;
  const released = new Promise(resolve => { release = resolve; });
  let first = true;
  const finding = findKeptStores(FILED, heldManifests(disk.environment, async () => {
    if (!first) return;
    first = false;
    reached();
    await released;
  }), { tab: 'tab' });
  await reading;

  // Another context forgets the file meanwhile.
  assert.equal(await forgetKeptFile(IDENTITY, disk.environment), 1);
  assert.deepEqual(await listKeptStores(disk.environment), [], 'forgotten at once: nothing lists or finds it again');
  assert.equal(existsSync(manifest), true, 'nothing of it is removed while it is read');
  assert.equal(await sweepPending(disk.environment), 0, 'nor by a sweep, while its reader holds it');
  assert.equal(existsSync(manifest), true);

  release();
  const found = await finding;
  assert.equal(found.length, 1, 'the read that began before ends whole');
  assert.equal(existsSync(path.join(kept, directory)), true, 'and its reader still holds what it found');
  for (const store of found) store.release();
  // The lock goes once its callback settles: after this task.
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await sweepPending(disk.environment), 1);
  assert.equal(existsSync(path.join(kept, directory)), false, 'removed once nobody reads it');
});
