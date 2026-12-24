/**
 * A save into a Zarr folder of this computer in place
 * (`data/anndata/write/in-place.js`) crashed at every operation in turn, on
 * every folder kind, over a folder kept in memory: the shared body of
 * `anndata-in-place-crashes-<k>-of-<n>.test.mjs`, which run its slices
 * beside one another (`anndata-in-place-contract.test.mjs` holds the other
 * tests of the save; `helpers/in-place-fixtures.mjs` the folders and saves).
 *
 * The app's reader reads the folder an adding save left as before (before
 * its commit) or with each new element whole (after it), a replacing save's
 * with each element whole or absent, never mixed; every file of the folder's
 * own keeps its bytes; and the next save finishes it, the reader told what
 * that changed, so the save after it writes with no reopen. Every array a save
 * writes says that all its chunks are stored, so a stop that left one short of
 * a chunk would fail here at its read, never read as zeros.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { IN_PLACE_JOURNAL } from '../assets/js/data/anndata/write/in-place.js';
import { REPLACING_SUFFIX } from '../assets/js/formats/zarr/stores/folder-writer.js';
import { directoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { copyFolder, diskOperations, filesOf, folderFiles, memoryFolder } from './helpers/folder-handle.mjs';
import { additions, asRead, bitsOf, consolidatedKeys, FOLDERS, makeFolder, open, planned, rewritable, save, takenIn, valuesBelow } from './helpers/in-place-fixtures.mjs';
import { rmSync } from './helpers/volume.mjs';

/** A store that cannot be listed: read as its consolidated metadata says, as anndata and zarr-python read it. */
function unlisted(store) {
  const { list: _list, ...rest } = store;
  return rest;
}

/** The arrays below each element of `elements` in a folder's values, by element path. */
function byElement(values, paths) {
  const out = new Map(paths.map(at => [at, new Map()]));
  for (const [at, value] of values) {
    const owner = paths.find(path => at === path || at.startsWith(`${path}/`));
    if (owner !== undefined) out.get(owner).set(at, value);
  }
  return out;
}

/** Whether two sets of arrays are the same arrays with the same values. */
function same(a, b) {
  return a.size === b.size && [...a].every(([at, value]) => b.has(at) && bitsOf(b.get(at)) === bitsOf(value));
}

/**
 * The operations a save makes, crashed in turn, are split among this many
 * tests (operation `n` in test `n % CRASH_SLICES`): each test runs a few
 * dozen crashes and finishes well within the runner's bound on a test
 * however loaded the machine, and together they crash every operation.
 */
const CRASH_SLICES = 6;

/**
 * Crash a save at every operation in turn of `slice` (operations `slice`,
 * `slice + CRASH_SLICES`, …), on a copy of the folder each time; read what
 * it left as the app reads it; then save again, as the next save is
 * planned from the folder as opened, until the save is done.
 */
async function crashEverywhere(t, spec, { replacing, slice }) {
  const scratch = memoryFolder(t);
  const base = await makeFolder(path.join(scratch, 'base.zarr'), spec);
  const remove = replacing ? [{ slot: 'obsm', key: 'X_new', modality: null }] : [];
  if (replacing) {
    const first = await open(base);
    await save(base, first, planned(first, await additions(first, 1, { few: true })));
  }
  /** A save planned on the folder as `opened` presents it (else as opened now); `onRecovered` as `save`'s. */
  const saveInto = async (directory, disk, { opened = null, onRecovered = null } = {}) => {
    const from = opened ?? await open(directory);
    const adding = await additions(from, 2, { few: true });
    if (replacing) adding.write = adding.write.filter(element => element.key !== 'X_new');
    return save(directory, from, planned(from, adding, { remove }), { disk, onRecovered });
  };
  const values = async directory => valuesBelow((await open(directory)).root);
  const baseValues = await values(base);
  const baseFiles = filesOf(base);
  const consolidatedKey = baseFiles.has('.zmetadata') ? '.zmetadata' : baseFiles.has('zarr.json') && consolidatedKeys(base) !== null ? 'zarr.json' : null;

  // A save that is not cut short: how many operations it makes, and what it leaves.
  const whole = path.join(scratch, 'whole.zarr');
  copyFolder(base, whole);
  const counted = diskOperations();
  await saveInto(whole, counted);
  const operations = counted.operations();
  const finalValues = await values(whole);
  // The save's elements, a modality's also where the reader places it in the global slot (`obsm/<modality>:<key>`).
  const modality = (await open(base)).root.modalities?.[0]?.name ?? null;
  const elements = ['obs/leiden', 'obsm/X_new', 'obs/mine', 'uns/mine_colors',
    ...(modality === null ? [] : [`mod/${modality}/obsm/X_mod`, `obsm/${modality}:X_mod`])];
  // Every file the folder held of its own keeps its bytes, whatever the save, its crash and the next save did.
  const ownFilesKept = (directory, label) => {
    const now = filesOf(directory);
    for (const [key, bytes] of baseFiles) {
      if (rewritable(key, ['obs']) || elements.some(element => key.startsWith(`${element}/`))) continue;
      assert.ok(now.has(key) && Buffer.from(now.get(key)).equals(Buffer.from(bytes)), `${label}: the folder's own ${key} keeps its bytes`);
    }
  };
  const finalBy = byElement(finalValues, elements);
  const baseBy = byElement(baseValues, elements);
  assert.ok(operations > 20, `${spec.name}: a save makes ${operations} operations`);
  // The store as a reader of its consolidated metadata reads it: every array below the root, by path.
  const rawElements = elements;
  const rawBase = consolidatedKey === null ? null : await valuesBelow(await openZarr(unlisted(directoryStore(folderFiles(base)))));
  const rawFinal = consolidatedKey === null ? null : await valuesBelow(await openZarr(unlisted(directoryStore(folderFiles(whole)))));
  const rawBaseBy = rawBase === null ? null : byElement(rawBase, rawElements);
  const rawFinalBy = rawFinal === null ? null : byElement(rawFinal, rawElements);

  let committedSeen = false;
  for (let crashAt = slice === 0 ? CRASH_SLICES : slice; crashAt <= operations; crashAt += CRASH_SLICES) {
    const label = `${spec.name}${replacing ? ', replacing' : ''}, a crash at operation ${crashAt} of ${operations}`;
    const directory = path.join(scratch, `at-${crashAt}.zarr`);
    copyFolder(base, directory);
    const disk = diskOperations({ crashAt });
    await assert.rejects(saveInto(directory, disk), error => error.crashedAt === crashAt, `${label}: the page dies there`);
    assert.ok(disk.crashed);

    ownFilesKept(directory, label);
    // As a reader of the consolidated metadata reads it (anndata, zarr-python), where the folder has one: an
    // adding save before its commit, as before; else each element whole as before, whole as after, or absent.
    const committed = consolidatedKey !== null && !Buffer.from(filesOf(directory).get(consolidatedKey)).equals(Buffer.from(baseFiles.get(consolidatedKey)));
    committedSeen ||= committed;
    if (consolidatedKey !== null) {
      const raw = await openZarr(unlisted(directoryStore(folderFiles(directory))));
      // Every column a frame lists is a node the consolidated metadata holds (anndata reads no frame otherwise).
      for (const name of raw.get('obs').attrs['column-order'] ?? []) assert.ok(raw.get('obs').has(name), `${label}: obs lists '${name}', which the consolidated metadata holds`);
      const left = await valuesBelow(raw);
      const leftBy = byElement(left, rawElements);
      for (const at of rawElements) {
        const [now, was, then] = [leftBy.get(at), rawBaseBy.get(at), rawFinalBy.get(at)];
        assert.ok(same(now, was) || same(now, then) || now.size === 0, `${label}: ${at}, read by its consolidated metadata, is whole as before, whole as after, or absent`);
        if (!replacing && !committed) assert.ok(same(now, was), `${label}: ${at}, read by its consolidated metadata, reads as before the save`);
      }
      for (const [at, value] of rawBase) {
        if (at.startsWith('uns/cellucid/') || rawElements.some(element => at === element || at.startsWith(`${element}/`))) continue;
        if (!replacing && !committed) assert.ok(left.has(at) && bitsOf(left.get(at)) === bitsOf(value), `${label}: ${at} reads as before`);
      }
      if (!replacing && !committed) assert.deepEqual([...left.keys()].sort(), [...rawBase.keys()].sort(), `${label}: nothing new is read before the commit`);
    }

    // As the app opens it: it opens; the folder's own elements read as before. A consolidated folder is read
    // by its consolidated metadata, so each element is whole as before, whole as after, or absent; a listed one
    // shows each node as its documents land (no directory moves), so each array is whole, as before or after.
    const opened = await open(directory);
    const left = await valuesBelow(opened.root);
    const leftBy = byElement(left, elements);
    for (const at of elements) {
      const [now, was, then] = [leftBy.get(at), baseBy.get(at), finalBy.get(at)];
      if (consolidatedKey !== null) {
        assert.ok(same(now, was) || same(now, then) || now.size === 0, `${label}: ${at}, as the app reads it, is whole as before, whole as after, or absent`);
      } else {
        for (const [inner, value] of now) {
          assert.ok(bitsOf(value) === bitsOf(was.get(inner)) || bitsOf(value) === bitsOf(then.get(inner)), `${label}: ${inner}, as the app reads it, is whole as before or as after`);
        }
      }
    }
    for (const [at, value] of baseValues) {
      if (at.startsWith('uns/cellucid/') || elements.some(element => at === element || at.startsWith(`${element}/`))) continue;
      assert.ok(left.has(at) && bitsOf(left.get(at)) === bitsOf(value), `${label}: the folder's own ${at} reads as before`);
    }
    for (const [at, value] of left) {
      if (!at.startsWith('uns/cellucid/')) continue;
      assert.ok(bitsOf(value) === bitsOf(baseValues.get(at)) || bitsOf(value) === bitsOf(finalValues.get(at)), `${label}: the record ${at} is old or new, whole`);
    }

    // The next save finishes it. Where finishing it wrote anything, the reader is told what changed and the save
    // stops (it was planned on the folder before); the save after it, planned on the folder as the reader took that
    // in, writes: the folder is not opened again.
    let presented = await open(directory);
    let done = false;
    for (let attempt = 0; attempt < 2 && !done; attempt++) {
      const told = [];
      try {
        await saveInto(directory, diskOperations(), { opened: presented, onRecovered: changes => { told.push(changes); } });
        done = true;
      } catch (error) {
        assert.equal(error.code, 'folder-save-finished', `${label}: the next save finishes it (${error.message})`);
        assert.equal(told.length, 1, `${label}: the reader is told what finishing it changed`);
        presented = { ...(await open(directory)), files: takenIn(presented, told[0]).files };
        assert.deepEqual(asRead(presented.files), asRead(folderFiles(directory)), `${label}: the folder's files as the reader took the finish in`);
      }
    }
    assert.ok(done, `${label}: a save after it is done`);
    ownFilesKept(directory, `${label}, saved again`);
    const finished = filesOf(directory);
    assert.ok(!finished.has(IN_PLACE_JOURNAL) && ![...finished.keys()].some(key => key.endsWith(REPLACING_SUFFIX)), `${label}: nothing of the crash is left`);
    const after = await values(directory);
    assert.deepEqual([...after.keys()].sort(), [...finalValues.keys()].sort(), `${label}: the folder holds what a whole save leaves`);
    for (const [at, value] of finalValues) assert.equal(bitsOf(after.get(at)), bitsOf(value), `${label}: ${at} as a whole save leaves it`);
    rmSync(directory, { recursive: true, force: true });
  }
  if (consolidatedKey !== null) assert.ok(committedSeen, `${spec.name}: some crash falls after the commit`);
}

/**
 * Register the crash tests of every `parts`-th slice, from slice `part - 1`
 * (`part` 1 to `parts`): a save of some 150 operations into each folder, each
 * operation crashed and its stop read and finished, in CRASH_SLICES slices.
 * The files `anndata-in-place-crashes-<k>-of-<n>.test.mjs` call it with each
 * `part` of the same `parts`, so together they run every slice once.
 */
export function crashTests(part, parts) {
  if (!Number.isInteger(parts) || parts < 1 || parts > CRASH_SLICES || !Number.isInteger(part) || part < 1 || part > parts) {
    throw new RangeError(`part ${part} of ${parts}: a part is 1 to parts, and parts 1 to ${CRASH_SLICES}`);
  }
  for (let slice = part - 1; slice < CRASH_SLICES; slice += parts) {
    const which = `operations ≡ ${slice} mod ${CRASH_SLICES}`;
    for (const spec of [FOLDERS[0], FOLDERS[1], FOLDERS[2], FOLDERS[4], FOLDERS[5], FOLDERS[6]]) {
      test(`a save that adds into ${spec.name}, cut short at each operation (${which}), leaves the folder as it was read before its commit and each element whole after it; the next save finishes it`, async t => {
        await crashEverywhere(t, spec, { replacing: false, slice });
      });
    }
    for (const spec of [FOLDERS[0], FOLDERS[1], FOLDERS[3], FOLDERS[4], FOLDERS[6]]) {
      test(`a save that replaces and removes in ${spec.name}, cut short at each operation (${which}), leaves each element whole or absent; the next save finishes it`, async t => {
        await crashEverywhere(t, spec, { replacing: true, slice });
      });
    }
  }
}
