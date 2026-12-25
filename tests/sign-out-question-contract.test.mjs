/**
 * What signing out of Google or Microsoft asks (`app/sign-out-question.js`),
 * on real kept files, saved states and My datasets:
 *
 * - The question says how much is kept, of how many files a link last opened
 *   with that sign-in: what anyone may read, or another provider's, is not
 *   in it. Nothing kept of them: no question.
 * - Keep leaves everything. Remove takes everything kept of these files
 *   (parts read, converted copies, computed results, their links) and their
 *   entries in My datasets, and nothing of any other file.
 * - The open link, one of them: removing forgets it first, shown or not, and
 *   what its reader wrote as it left goes too; not forgotten, nothing goes.
 * - Work this browser is not keeping is named, with a way to save it first;
 *   saved states stay unless the box is ticked.
 * - What another tab uses stays until that tab lets it go, and is said.
 * - Asked the moment a file is open, it knows how that file was opened: it
 *   waits for the record of its link. What its provider answers only after
 *   the sign-out is not kept, and not asked about.
 * - A storage that gives no answer is said, before the question and while it
 *   removes: a sign-out never ends without a word, nor stays at work.
 *
 * How the dialog looks, and is answered in a page that signs in, reads,
 * keeps and closes: `tests/browser/data-link-drive-onedrive-figshare.spec.mjs`.
 */
import { browser, computeIn, driveOf, geneOf, leave, linkRecords, open } from './helpers/link-host.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { genesApart, zipped } from './helpers/genes-apart.mjs';
import { HEADER, recordsHistory } from './helpers/history-records.mjs';
import { until } from './helpers/until.mjs';
import { onVirtualTime } from './helpers/virtual-time.mjs';
import { assertNewNotificationOptions } from '../assets/js/app/notification-center.js';
import { createSignOutQuestion } from '../assets/js/app/sign-out-question.js';
import { collectKept } from '../assets/js/data/kept/room.js';
import { keepAsSavedState, listSavedStates, readSavedStates, removeSavedStates, savedStateLockName } from '../assets/js/app/history/autosave.js';
import { listMyDatasets, myDatasets } from '../assets/js/app/library/my-datasets.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { holdLock, holdShared } from '../assets/js/data/kept/locks.js';
import { filesReadSignedIn, linksOnRecord } from '../assets/js/data/link-copy.js';
import { ProviderRegistry } from '../assets/js/data/sources/registry.js';
import { listKeptStores } from '../assets/js/data/anndata/transcode/space.js';
import { readersLeft } from '../assets/js/data/anndata-reader-client.js';

const ATLAS = await zipped(genesApart({ cells: 60_000, genes: 12 }));
const GOOGLE = Object.freeze({ name: 'Google', providers: Object.freeze(['drive']) });
const MICROSOFT = Object.freeze({ name: 'Microsoft', providers: Object.freeze(['one']) });

/**
 * A person's browser with files of two accounts: `visit(link)` opens one,
 * reads a gene, lists it in My datasets and (`{stay: true}`) keeps it open;
 * with `{read: false}` it is open this moment and nothing more was done;
 * `signOut(answer, …)` signs out and answers the question, which it returns
 * (null: none was asked), with what the notification cards then say.
 */
function person(t) {
  const site = browser(t);
  let isPublic = false;
  let signedIn = true;
  const registry = new ProviderRegistry(['drive', 'one'].map(id => driveOf(site, { id, connection: () => (signedIn ? 'first' : null), isPublic: () => isPublic })));
  /** The link open, or null. */
  let link = null;
  const page = {
    site,
    /** What the page says of the link's dataset while it is shown; null: another is. */
    shown: { name: 'Mine', unkept: null },
    closes: true,
    savedFirst: 0,
    /** Called as the question is answered. */
    onAnswer() {},
    /** What a removal that failed said; without it, one that fails is a failure of the test. @type {string[]|null} */
    failures: null,
    asPublic(yes) { isPublic = yes; },
    /** The sign-in itself, which the page ends before it asks (`signOut`). */
    withSignIn(yes) { signedIn = yes; },
    async visit(address, { stay = false, computed = false, read = true } = {}) {
      const [provider, name] = address.includes(':/') ? [null, null] : address.split(':');
      if (name !== null) site.put(`/${name}`, ATLAS);
      const source = await open(address, provider === null ? undefined : registry);
      if (!read) {
        link = source;
        return source.shownId;
      }
      await geneOf(source, 3);
      if (computed) await computeIn(source);
      const { id } = await source.getMetadata(source.shownId);
      await myDatasets().record({
        id, name: id, source: { kind: 'link', locator: address, dataset: id }, link: { provider: provider ?? 'web', accessLeftOut: false },
        storage: null, cells: 60_000, genes: 12, openCells: null,
      }, { counted: true });
      if (stay) {
        link = source;
        return id;
      }
      await linksOnRecord();
      await leave(site, source);
      return id;
    },
    async signOut(answer, { accounts = [GOOGLE], ticked = false } = {}) {
      let asked = null;
      const cards = [];
      const says = options => {
        assertNewNotificationOptions(options);
        cards.push(options.message);
      };
      const question = createSignOutQuestion({
        linked: () => (link === null ? null : { identity: link.getAnnDataSource(link.shownId).getFileIdentity(), shown: page.shown }),
        forgetLink: async () => {
          if (!page.closes) return false;
          link.disconnect();
          link = null;
          return true;
        },
        saveShown: () => { page.savedFirst += 1; },
        notifications: {
          info: (message, options) => says({ ...options, message }),
          error: (message, options) => says({ ...options, message }),
          loading: () => 'job',
          dismiss() {},
          show: says,
          fail: (_job, message) => { page.failures === null ? assert.fail(message) : page.failures.push(message); },
        },
        ask: dialog => {
          asked = { ...dialog, ...dialog.describe(dialog.option?.checked ?? false) };
          page.onAnswer();
          if (answer === 'remove') dialog.onConfirm(null, ticked);
          else if (answer === 'save') dialog.onAlternative(false);
          else dialog.onCancel();
        },
      });
      await question(accounts);
      return asked === null && cards.length === 0 ? null : { ...asked, cards };
    },
  };
  t.after(async () => {
    if (link !== null) await leave(site, link);
    await myDatasets().forget((await listMyDatasets()).map(entry => entry.id));
    await removeSavedStates(null);
  });
  return page;
}

/** What is kept, by the file it is of. */
const keptNames = async () => [...new Set((await listKeptStores()).map(item => item.name ?? '').filter(Boolean))].sort();
const listedIds = async () => (await listMyDatasets()).map(entry => entry.id).sort();

/** Keep a saved state of the dataset `id`, one step long. */
async function saveState(id, name) {
  const history = await recordsHistory();
  await history.step({ colors: { by: 'louvain' } });
  return (await keepAsSavedState({
    history: history.snapshot(), valueOf: hash => history.pool.get(hash), header: HEADER, dataset: { id, name: id }, name, createdAt: 1, updatedAt: 1,
  })).id;
}

test('the question counts the files last read with that sign-in, and Keep leaves everything', async t => {
  const page = person(t);
  await page.visit('drive:mine.zarr.zip');
  await page.visit('drive:second.zarr.zip');
  await page.visit('one:work.zarr.zip');
  await page.visit(page.site.put('/open.zarr.zip', ATLAS));
  page.asPublic(true);
  await page.visit('drive:shared.zarr.zip');
  page.asPublic(false);
  const before = await listKeptStores();
  const listed = await listedIds();
  assert.equal(listed.length, 5);

  const google = await page.signOut('keep');
  assert.match(google.title, /Google/);
  assert.match(google.message, /\b2 files\b/);
  assert.match(google.cards.join(), /Session › Stored/);
  const both = await page.signOut('keep', { accounts: [GOOGLE, MICROSOFT] });
  assert.match(both.message, /\b3 files\b/, 'one question for both');
  assert.deepEqual((await listKeptStores()).map(item => item.id).sort(), before.map(item => item.id).sort());
  assert.deepEqual(await listedIds(), listed);
});

test('Remove takes everything kept of these files and their entries in My datasets, and nothing of another', async t => {
  const page = person(t);
  const mine = await page.visit('drive:mine.zarr.zip', { computed: true });
  const other = await page.visit('one:work.zarr.zip', { computed: true });
  const web = await page.visit(page.site.put('/open.zarr.zip', ATLAS));
  const [address] = await filesReadSignedIn(['drive']).then(files => files.keys());
  const keptOfMine = async () => (await keptCatalog().list()).filter(record => record.address === address).map(record => record.kind).sort();
  assert.deepEqual(await keptOfMine(), ['computed', 'link', 'parts']);
  const state = await saveState(mine, 'Figure 2');
  const asked = await page.signOut('remove');
  assert.match(asked.details.join(), /1 saved state\b/);
  assert.match(asked.cards.join(), /1 file\b/);
  assert.deepEqual(await keptNames(), ['open.zarr.zip', 'work.zarr.zip']);
  assert.deepEqual(await keptOfMine(), []);
  assert.deepEqual(await listedIds(), [other, web].sort());
  assert.deepEqual((await listSavedStates()).map(entry => entry.id), [state], 'saved states stay unless asked for');
  assert.equal(await page.signOut('remove'), null, 'nothing kept of them: no question');
});

test('a storage that gives no answer is said, before the question and while it removes; nothing is said to be gone', async t => {
  const page = person(t);
  const mine = await page.visit('drive:mine.zarr.zip');
  const { indexedDB } = page.site.disk.environment;
  await onVirtualTime(async () => {
    const answers = indexedDB.silence('requests');
    const said = await page.signOut('remove');
    answers();
    assert.equal(said.title, undefined, 'nothing is asked of what is not known');
    assert.match(said.cards.join(), /Google files could not be read: .*no answer/);
    let answer = () => {};
    page.onAnswer = () => { answer = indexedDB.silence('requests'); };
    page.failures = [];
    const asked = await page.signOut('remove');
    answer();
    assert.deepEqual(asked.cards, []);
    assert.match(page.failures.join(), /^Not everything could be removed: .*no answer/);
  });
  assert.deepEqual([await keptNames(), await listedIds()], [['mine.zarr.zip'], [mine]]);
});

test('a file read as anyone may since is not the account\'s any more, and one read with the sign-in again is', async t => {
  const page = person(t);
  await page.visit('drive:mine.zarr.zip');
  page.asPublic(true);
  await page.visit('drive:mine.zarr.zip');
  assert.equal(await page.signOut('remove'), null);
  assert.deepEqual(await keptNames(), ['mine.zarr.zip']);
  page.asPublic(false);
  await page.visit('drive:mine.zarr.zip');
  assert.equal((await filesReadSignedIn(['drive'])).size, 1);
});

test('asked the moment a file is open, the question knows how that file was opened', async t => {
  const page = person(t);
  await page.visit('drive:mine.zarr.zip');
  page.asPublic(true);
  await page.visit('drive:mine.zarr.zip', { read: false });
  assert.equal(await page.signOut('remove'), null, 'as anyone may');
  page.asPublic(false);
  await page.visit('drive:second.zarr.zip', { read: false });
  assert.match((await page.signOut('remove')).message, /\b1 file\b/, 'with the sign-in');
  assert.deepEqual(await keptNames(), ['mine.zarr.zip']);
});

test('a file its provider answers for only after the sign-out is not kept', async t => {
  const page = person(t);
  page.site.now('silent');
  const opening = page.visit('drive:mine.zarr.zip', { read: false });
  await until(() => page.site.requests.length > 0, 'its provider is asked');
  page.withSignIn(false);
  assert.equal(await page.signOut('remove'), null, 'nothing is kept yet');
  page.site.now('up');
  await assert.rejects(opening);
  await linksOnRecord();
  await readersLeft();
  assert.deepEqual(await keptCatalog().list(), []);
});

test('the open link is forgotten first, and what its reader wrote as it left goes too; not forgotten, nothing goes', async t => {
  const page = person(t);
  const id = await page.visit('drive:mine.zarr.zip', { stay: true });
  page.closes = false;
  const refused = await page.signOut('remove');
  assert.ok(refused.details.some(line => line.includes('"Mine" is open')), 'the question names it');
  assert.match(refused.cards.join(), /Nothing was removed/);
  assert.deepEqual(await keptNames(), ['mine.zarr.zip']);
  assert.deepEqual(await listedIds(), [id]);

  // Behind another dataset it is no less in use: forgotten too, and not said to be open.
  page.closes = true;
  page.shown = null;
  assert.deepEqual((await page.signOut('remove')).details, []);
  assert.deepEqual(await keptNames(), []);
  assert.deepEqual(await linkRecords(), []);
  assert.deepEqual(await listedIds(), []);
});

test('a file read from its whole download goes with it: the link that reads it is forgotten first', async t => {
  const page = person(t);
  page.site.ranges = false;
  await page.visit('drive:mine.zarr.zip', { stay: true });
  assert.ok((await listKeptStores()).some(item => item.kind === 'download' && item.held === 'this-tab'));
  await page.signOut('remove');
  assert.deepEqual(await keptCatalog().list(), []);
});

test('work this browser is not keeping is named, with a way to save it first that removes nothing', async t => {
  const page = person(t);
  await page.visit('drive:mine.zarr.zip', { stay: true });
  page.shown = { name: 'Mine', unkept: { dataset: 'Mine', steps: 4, why: 'off', leftOut: [] } };
  const asked = await page.signOut('save');
  assert.match(asked.details.join(), /\b4 steps\b/);
  assert.ok(asked.alternativeText.length > 0);
  assert.equal(page.savedFirst, 1);
  assert.deepEqual(await keptNames(), ['mine.zarr.zip']);
  page.shown = { name: 'Mine', unkept: null };
  assert.equal((await page.signOut('keep')).alternativeText, null, 'nothing to save: two answers');
});

test('saved states go when asked for; one another tab uses is said to stay until that tab closes, and goes then', async t => {
  const page = person(t);
  const mine = await page.visit('drive:mine.zarr.zip');
  const other = await page.visit('one:work.zarr.zip');
  await saveState(mine, 'Free');
  const used = await saveState(mine, 'Used');
  const elsewhere = await saveState(other, 'Other');
  const release = await holdLock(navigator.locks, savedStateLockName(used));
  const before = (await listSavedStates()).length;
  const asked = await page.signOut('remove', { ticked: true });
  assert.match(asked.option.label, /2 saved states/);
  assert.equal(asked.option.checked, false);
  assert.notDeepEqual(asked.describe(true), asked.describe(false));
  assert.equal((await listSavedStates()).length, before - 2);
  assert.match(asked.cards.join(), /1 saved state in use by an open tab stays until that tab closes/);
  assert.deepEqual((await readSavedStates(undefined, { leaving: true })).map(state => state.id).filter(id => id === used || id === elsewhere).sort(), [used, elsewhere].sort());
  await release();
  assert.deepEqual((await readSavedStates(undefined, { leaving: true })).map(state => state.id).filter(id => id === used || id === elsewhere), [elsewhere]);
});

test('what another tab uses stays, with its link, until that tab lets it go, and is said', async t => {
  const page = person(t);
  await page.visit('drive:mine.zarr.zip');
  await page.visit('drive:second.zarr.zip');
  const ofMine = (await keptCatalog().list()).filter(record => record.about?.name === 'mine.zarr.zip');
  const read = ofMine.find(record => record.kind === 'parts');
  const release = await holdShared(navigator.locks, read.path);
  const asked = await page.signOut('remove');
  assert.match(asked.cards.join(), /1 file in use by an open tab stays until that tab closes/);
  assert.deepEqual(await keptNames(), ['mine.zarr.zip']);
  assert.equal((await linkRecords()).length, 1, 'it opens again from what stays');
  await release();
  // Asked for once: nothing more has to be done for it to go.
  await collectKept();
  assert.deepEqual(await keptCatalog().list(), []);
});
