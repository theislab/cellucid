/**
 * A person's history is kept, and listed on the next visit, in a browser that
 * gene indexes filled (`app/history/autosave-store.js`, `data/kept/room.js`,
 * `utils/indexed-db-open.js` `committed`).
 *
 * How a browser refuses a write for room is the engine's own: Chromium
 * refuses the commit; Firefox and WebKit the request, whose reason WebKit
 * leaves out of the transaction told to commit; Firefox lets the next
 * write only delete; and WebKit refuses to open a database. The stand-in of the contract tests
 * (`tests/helpers/fake-indexeddb.mjs`) does all of it at once; here each
 * engine does its own, with its storage really full.
 *
 * So it needs a browser whose storage a test can fill. Chromium and Firefox
 * are told how much room to give. WebKit cannot be: it gives a site 1 GB,
 * which is filled, but on macOS a share of the disk (60% of it for a
 * browser), and there the tests are skipped (`emptyPage`).
 */
import { expect, test } from './helpers/test.mjs';
import { DEVICE_DEFAULTS } from './helpers/device.mjs';

test.use({
  // The browser's own storage (WebKit keeps files and IndexedDB only in a persistent context).
  persistentStorage: true,
  // Firefox grants a site a share of the disk; here 40 MB (the limit is in KB, a site's share a fifth of it).
  launchOptions: async ({ browserName, launchOptions }, use) => {
    await use(browserName !== 'firefox' ? launchOptions
      : { ...launchOptions, firefoxUserPrefs: { ...launchOptions.firefoxUserPrefs, 'dom.quotaManager.temporaryStorage.fixedLimit': 200 * 1024 } });
  },
});

/** The most room a test here fills. */
const FILLED_IN_TIME = 2 ** 30;

const PAGE = '/saved-state-full-browser.html';
const WORKER = '/saved-state-full-browser-worker.js';
/** A page and a worker that are not the app's are given no device: each waits for a busy disk by this. */
const WAIT_FOR_THE_DISK = `import { holdMachine } from '/assets/js/utils/machine.js';
  holdMachine({ storageAnswerMs: ${DEVICE_DEFAULTS.storageAnswerMs} });`;

/** An empty page of the site, and what sets the room Chromium gives it; skips the test where the browser gives more than it can fill. */
async function emptyPage(context, browserName) {
  await context.route(`**${PAGE}`, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>full browser</title><script type="module">${WAIT_FOR_THE_DISK}</script>` }));
  const page = await context.newPage();
  await page.goto(PAGE);
  const cdp = browserName === 'chromium' ? await context.newCDPSession(page) : null;
  // Chromium says another number than the room it was told to give.
  const given = cdp !== null ? 0 : await page.evaluate(() => navigator.storage.estimate().then(({ quota }) => quota));
  test.skip(given > FILLED_IN_TIME, `this browser gives a site ${Math.round(given / 1e9)} GB, more than a test can fill, and takes no smaller limit`);
  const allow = async quotaSize => { await cdp?.send('Storage.overrideQuotaForOrigin', { origin: new URL(page.url()).origin, quotaSize }); };
  /** Chromium grants a file room some megabytes at a time and leaves a part of the last: what is used is all there is. */
  const allowWhatIsUsed = async () => { if (cdp !== null) await allow(await page.evaluate(() => navigator.storage.estimate().then(({ usage }) => usage))); };
  // Chromium's IndexedDB goes on for half a minute by the room it last found: here less than the history needs.
  await allow(1e6);
  return { page, allow, allowWhatIsUsed };
}

/** Write two saved states of 2 MB each; how many messages each holds, read back. */
function writeTwo(page) {
  return page.evaluate(async () => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    const store = defaultHistoryStore();
    const messages = Array.from({ length: 40 }, (_, index) => ({
      index, message: { role: 'user', text: Array.from(crypto.getRandomValues(new Uint8Array(25_000)), byte => byte.toString(16)).join('') },
    }));
    const write = id => store.write({
      entry: { id, schema: 2, kind: 'autosave' }, owner: 'the-writer', mode: 'whole', histories: [{ id: 'history' }], removedHistories: [], steps: [], removedSteps: [],
      turns: [], removedTurns: [], journal: [], removedJournal: [], chats: [{ history: 'history', conversation: 'chat', head: {}, messages, count: messages.length }],
      values: [], parts: [], arrays: [],
    });
    await write('first');
    await write('second');
    return [(await store.read('first')).messages.length, (await store.read('second')).messages.length];
  });
}

/** The names in a folder of the site's storage. */
function namesIn(page, folder) {
  return page.evaluate(async name => {
    const names = [];
    for await (const entry of (await (await navigator.storage.getDirectory()).getDirectoryHandle(name)).keys()) names.push(entry);
    return names;
  }, folder);
}

test('a browser full of a gene index no tab uses keeps the history: the index goes', async ({ context, browserName }) => {
  const { page, allow, allowWhatIsUsed } = await emptyPage(context, browserName);
  await page.evaluate(async () => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
    await defaultHistoryStore().list();
    const root = await navigator.storage.getDirectory();
    await (await root.getDirectoryHandle('kept-for-later', { create: true })).getDirectoryHandle('index', { create: true });
    await keptCatalog().complete({
      kind: 'gene-index', id: 'index', path: 'kept-for-later/index', key: 'index', fileKey: 'file', address: null, persist: true, codeFingerprint: 'code',
      bytes: 1, saves: null, used: 1, createdAt: 1, cost: { ms: 1 }, rank: 0, item: 'index', file: 'file', about: null,
    });
  });
  await allow(40e6);
  // The index takes all the room the browser gives.
  await page.evaluate(async () => {
    const fill = `onmessage = async () => {
      const root = await navigator.storage.getDirectory();
      const index = await (await root.getDirectoryHandle('kept-for-later')).getDirectoryHandle('index');
      const access = await (await index.getFileHandle('d.bin', { create: true })).createSyncAccessHandle();
      let at = 0;
      for (let size = 2 ** 24; size >= 2 ** 12; size /= 4) {
        const piece = new Uint8Array(size).fill(7);
        try {
          for (let written = size; written === size; at += written) written = access.write(piece, { at });
        } catch (error) {
          if (error.name !== 'QuotaExceededError') throw error;
        }
      }
      access.close();
      postMessage(at);
    }`;
    const worker = window.__filler = new Worker(URL.createObjectURL(new Blob([fill], { type: 'text/javascript' })));
    await new Promise((resolve, reject) => {
      worker.onmessage = resolve;
      worker.onerror = event => reject(new Error(event.message));
      worker.postMessage(null);
    });
    worker.terminate();
  });
  await allowWhatIsUsed();

  expect(await writeTwo(page)).toEqual([40, 40]);
  expect(await namesIn(page, 'kept-for-later')).toEqual([]);
});

test('a browser full of Cellucid\'s own files keeps the history: they go, though the page still has their cache open', async ({ context, browserName }) => {
  const { page, allow, allowWhatIsUsed } = await emptyPage(context, browserName);
  await page.evaluate(async () => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    await defaultHistoryStore().list();
  });
  await allow(40e6);
  await page.evaluate(async () => {
    window.stillOpen = await caches.open('cellucid-code-build');
    // Bytes no browser packs smaller (Firefox does what it can).
    const block = crypto.getRandomValues(new Uint8Array(2 ** 16));
    let kept = 0;
    for (let blocks = 128; blocks >= 1; blocks /= 4) {
      try {
        for (;;) await window.stillOpen.put(`/kept/${kept++}`, new Response(new Blob(Array(blocks).fill(block))));
      } catch (error) {
        // Firefox names a cache's refusal for room by its own code.
        if (!['QuotaExceededError', 'NS_ERROR_FILE_NO_DEVICE_SPACE'].includes(error.name)) throw error;
      }
    }
  });
  await allowWhatIsUsed();

  expect(await writeTwo(page)).toEqual([40, 40]);
  expect(await page.evaluate(async () => [await caches.keys(), (await window.stillOpen.keys()).length])).toEqual([[], 0]);
});

test('the next visit to a browser that gene indexes filled lists the saved states and goes on keeping them', async ({ context, browserName }) => {
  const { page, allow, allowWhatIsUsed } = await emptyPage(context, browserName);
  await page.evaluate(async () => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    await defaultHistoryStore().write({
      entry: { id: 'before', schema: 2, kind: 'autosave' }, owner: 'the-writer', mode: 'whole', histories: [{ id: 'history' }], removedHistories: [], steps: [], removedSteps: [],
      turns: [], removedTurns: [], journal: [], removedJournal: [], chats: [], values: [], parts: [], arrays: [],
    });
  });
  await allow(40e6);
  // A reader keeps the indexes of one file after the other, each held by its tab, until the browser gives no more.
  await context.route(`**${WORKER}`, route => route.fulfill({ contentType: 'text/javascript', body: `
    ${WAIT_FOR_THE_DISK}
    import { keepRun, keptIndexGroup, orderKey } from '/assets/js/data/anndata/kept-column-index.js';
    import { holdTranscodedStore } from '/assets/js/data/anndata/transcode/space.js';
    onmessage = async ({ data: nRows }) => {
      const piece = new Uint8Array(4 * nRows).fill(7);
      const nCols = 4;
      const parts = { layout: 'dense', nRows, nCols, nnz: nRows * nCols, columnStart: null,
        arrays: [{ name: 'values', type: 'f32', length: nRows * nCols, * pieces() { for (let gene = 0; gene < nCols; gene++) yield piece; } }] };
      let kept = 0;
      for (;; kept++) {
        const file = { kind: 'remote', key: 'host:' + kept, version: 'md5:' + String(kept).padStart(32, '0') + ':1' };
        const group = keptIndexGroup({ file, element: 'X', shape: [nRows, nCols], order: orderKey(null, false) });
        const directory = await keepRun(group, { start: 0, fileRows: null, rowPointers: null, parts }, {
          file, environment: globalThis, onStore: async ({ directory, state }) => { if (state === 'complete') await holdTranscodedStore(directory); },
        });
        if (directory === null) break;
      }
      postMessage(kept);
    };` }));
  const kept = await page.evaluate(async ([url, nRows]) => {
    const worker = window.__filler = new Worker(url, { type: 'module' });
    return new Promise((resolve, reject) => {
      worker.onmessage = event => resolve(event.data);
      worker.onerror = event => reject(new Error(event.message));
      worker.postMessage(nRows);
    });
    // What is left once one is refused is less than one takes: 2 MB, less than the history needs (WebKit's 1 GB is filled by larger ones, and it leaves nothing after a refusal).
  }, [WORKER, browserName === 'webkit' ? 2 ** 24 : 2 ** 17]);
  expect(kept).toBeGreaterThan(1);
  await allowWhatIsUsed();

  await page.reload();
  const listed = await page.evaluate(async () => {
    const { defaultHistoryStore } = await import('/assets/js/app/history/autosave-store.js');
    return (await defaultHistoryStore().list()).map(({ id }) => id);
  });
  expect(listed).toEqual(['before']);
  expect(await writeTwo(page)).toEqual([40, 40]);
  expect((await namesIn(page, 'cellucid-transcoded')).length, 'an index made room').toBeLessThan(kept);
});
