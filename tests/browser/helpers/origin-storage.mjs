/**
 * What this browser keeps for the app's origin, seen from a page of it.
 *
 * Files the app reads whole once (R objects, MatrixMarket folders, files a
 * host serves only whole) and gene indexes are kept in the origin-private
 * file system by the reader worker, for later visits. A browser without one
 * keeps them in memory for the tab: a Safari or Firefox private window, and
 * Playwright's Linux WebKit through 1.62 (r2336), which had no
 * `navigator.storage` at all.
 * A spec asks the page which it is (`workersKeepFiles`), never the engine's
 * name, and holds the app to the behavior of that case.
 */

import { expect } from './test.mjs';
import { workerScriptPattern } from './worker-scripts.mjs';

/**
 * Whether a dedicated worker of this page can open the origin-private file
 * system, as the app's reader worker does to keep what it converts.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<boolean>}
 */
export async function workersKeepFiles(page) {
  return page.evaluate(() => {
    const source = 'onmessage = async () => { try { await navigator.storage.getDirectory(); postMessage(true); } catch { postMessage(false); } };';
    // Held by the page: Firefox collects a worker that only its own handler refers to while it waits for storage.
    const worker = window.__keptProbe = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
    return new Promise(resolve => {
      worker.onmessage = event => {
        worker.terminate();
        resolve(event.data === true);
      };
      worker.postMessage(null);
    });
  });
}

/**
 * The directories this origin keeps converted stores and gene indexes in,
 * sorted, or null where the page has no origin-private file system.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]|null>}
 */
export async function keptStoreDirectories(page) {
  return page.evaluate(async () => {
    let root;
    try {
      root = await navigator.storage.getDirectory();
    } catch {
      return null;
    }
    const names = [];
    try {
      const parent = await root.getDirectoryHandle('cellucid-transcoded');
      for await (const [name] of parent.entries()) names.push(name);
    } catch {
      return [];
    }
    return names.sort();
  });
}

/**
 * Where the Dataset box says the open dataset, read whole once, is kept: the
 * conversion line's attributes (`ui/modules/dataset-card.js`).
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{kept: string|null, persistent: string|null, reused: string|null}>}
 */
export async function conversionPlace(page) {
  return page.locator('#dataset-conversion').evaluate(line => ({
    kept: line.dataset.kept ?? null,
    persistent: line.dataset.persistent ?? null,
    reused: line.dataset.reused ?? null,
  }));
}

/** The Dataset box's place for a store kept for later visits, or for this tab's life in memory. */
export const KEPT_FOR_LATER = { kept: 'opfs', persistent: 'true', reused: 'false' };
export const OPENED_FROM_STORAGE = { kept: 'opfs', persistent: 'true', reused: 'true' };
export const IN_MEMORY = { kept: 'memory', persistent: 'false', reused: 'false' };

/**
 * Whether the dataset open now is kept as `expected` says; else it is in memory for its tab, where the app goes on when the
 * storage does not answer in time (`utils/storage-wait.js`). The page says which.
 *
 * @param {import('@playwright/test').Page} page
 * @param {typeof KEPT_FOR_LATER} expected
 * @returns {Promise<boolean>}
 */
export async function keptAs(page, expected) {
  let place;
  await expect.poll(async () => {
    place = await conversionPlace(page);
    return place.kept === 'memory' ? expected : place;
  }, { message: 'the place the Dataset box names, unless it is memory' }).toEqual(expected);
  if (place.kept === 'memory') expect(place).toEqual(IN_MEMORY);
  return place.kept !== 'memory';
}

/**
 * Wait until the page's idle collection of what this browser keeps has run
 * (`data/kept/room.js` `collectKept`, started once the first view is shown
 * and the page idles): the first in a browser profile ends by recording
 * when it compared the storage's names with the catalog of kept data. A
 * spec that writes kept directories by hand, without the locks their
 * keepers hold, waits for it first: the collection removes a directory it
 * finds half written that nobody holds.
 *
 * And until what the start waited for the storage has come back
 * (`utils/storage-wait.js`: one budget, a first visit's writes to a slow disk
 * use most of it): a dataset opened next begins with the whole of it, so its
 * results are kept in this browser, as a spec that reads what is kept asks,
 * and not in memory, as where the storage gives no answer.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function keptCollected(page) {
  await expect.poll(() => page.evaluate(async () => {
    const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
    return keptCatalog().meta('reconciledAt').then(at => at !== null, error => {
      // A storage that has not answered yet is asked again, as the page waits for it.
      if (error?.code !== 'storage-silent') throw error;
      return false;
    });
  }), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    const [{ storageWaitOf }, { answerWithinMs }] = await Promise.all([import('/assets/js/utils/storage-wait.js'), import('/assets/js/utils/indexed-db-open.js')]);
    return storageWaitOf().remaining() === answerWithinMs();
  }), { timeout: 60_000 }).toBe(true);
}

/**
 * From the next document on, the page's opens of its databases (`only` the
 * one of that name) and its question which there are get no answer, as in a
 * browser whose storage process hangs, until `databasesAnswer`. The app's
 * workers ask as they always do. The page waits for them as long as the app
 * does and no longer, whatever the test's device holds (`storageAnswerMs`,
 * `device.mjs`).
 *
 * @param {import('@playwright/test').Page} page
 * @param {{only?: string|null}} [options]
 */
export async function silenceDatabases(page, { only = null } = {}) {
  await page.addInitScript(silent => {
    const { open, databases } = IDBFactory.prototype;
    let answering = false;
    const waiting = [];
    window.__cellucidMeasured = ['storageAnswerMs'];
    window.__databasesAnswer = () => {
      answering = true;
      for (const ask of waiting.splice(0)) ask();
    };
    IDBFactory.prototype.open = function openInTime(name, version) {
      if (answering || (silent !== null && name !== silent)) return open.call(this, name, version);
      const request = {};
      waiting.push(() => {
        const asked = open.call(this, name, version);
        for (const key of ['result', 'transaction', 'error']) Object.defineProperty(request, key, { get: () => asked[key] });
        for (const type of ['onupgradeneeded', 'onsuccess', 'onerror', 'onblocked']) asked[type] = event => request[type]?.(event);
      });
      return request;
    };
    if (silent !== null) return;
    IDBFactory.prototype.databases = async function databasesInTime() {
      if (!answering) await new Promise(resolve => { waiting.push(resolve); });
      return databases.call(this);
    };
  }, only);
}

/** Answer every open `silenceDatabases` held, and each one from now on. */
export const databasesAnswer = page => page.evaluate(() => window.__databasesAnswer());

/** The channel a page and its reader worker say on that the folder of the computed results answers. */
const RESULTS_FOLDER = 'computed-results-folder';

/**
 * From the next document on, the reader worker's question for the folder it
 * keeps computed results in (`COMPUTED_DIRECTORY`, `data/kept/computed-format.js`)
 * gets no answer until `resultsFolderAnswers`: a result is held for the visit
 * until then. The page waits for it as `silenceDatabases` says.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function silenceResultsFolder(page) {
  await page.addInitScript(() => { window.__cellucidMeasured = ['storageAnswerMs']; });
  await page.route(workerScriptPattern('annDataReaderWorker'), async route => {
    const response = await route.fetch();
    const silent = `;(() => {
      const { getDirectoryHandle } = FileSystemDirectoryHandle.prototype;
      const said = new BroadcastChannel('${RESULTS_FOLDER}');
      const answers = new Promise(resolve => { said.onmessage = resolve; });
      answers.then(() => said.postMessage('answers'));
      FileSystemDirectoryHandle.prototype.getDirectoryHandle = async function handleInTime(name, options) {
        if (name === 'cellucid-computed') await answers;
        return getDirectoryHandle.call(this, name, options);
      };
    })();\n`;
    await route.fulfill({ response, body: silent + await response.text() });
  });
}

/** Answer the question `silenceResultsFolder` held, and each one from now on. */
export const resultsFolderAnswers = page => page.evaluate(channel => new Promise(resolve => {
  const said = new BroadcastChannel(channel);
  said.onmessage = () => {
    said.close();
    resolve(undefined);
  };
  said.postMessage('answer');
}), RESULTS_FOLDER);
