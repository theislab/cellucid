/**
 * The computed store (`data/kept/computed-store.js`) on a browser's own
 * storage: the origin-private file system written through a worker's
 * synchronous access handle, IndexedDB and Web Locks. What only an engine
 * can show (everything else is `tests/computed-store-contract.test.mjs`):
 *
 * - a result written in a worker from shared memory and from a port is
 *   read again by a later visit, value for value, with the same digests;
 * - two tabs asked for one result make it once, and both read it while the
 *   first still holds it.
 *
 * Each tab's store runs in a worker of its own, as the app's does in its
 * reader worker.
 */

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';

const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=computed-store`;
const RESULT = 'c'.repeat(64);

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/**
 * Start this page's store worker: `window.computed(run)` asks it to
 * `claim` the result, `write` it (an embedding handed over in shared memory
 * where this page has it, else in hand; a clustering handed over a port),
 * `read` it and compare every value with what was written, or `close`.
 */
async function startStore(page) {
  await page.evaluate(() => {
    const source = `
      const [{ createComputedStore }, { sendArray }, { specOfRead }] = await Promise.all([
        import('${location.origin}/assets/js/data/kept/computed-store.js'),
        import('${location.origin}/assets/js/numerics/engine/handoff.js'),
        import('${location.origin}/assets/js/data/kept/computed-format.js'),
      ]);
      const store = createComputedStore({
        identity: { kind: 'file', name: 'computed-store-spec.h5ad', size: 77, lastModified: 9 },
        opening: 'spec', about: { name: 'computed-store-spec.h5ad', host: null },
      });
      const ROWS = 200000;
      const coordinates = () => Float32Array.from({ length: ROWS * 2 }, (_, i) => Math.sin(i));
      const clusters = () => Int32Array.from({ length: ROWS }, (_, i) => (i % 8) - 1);
      const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
      let write = null;
      const runs = {
        async claim(id) {
          const claim = await store.claim(id);
          write = claim.write ?? null;
          return claim.record === undefined ? { write: true } : { record: claim.record };
        },
        async write() {
          const values = coordinates();
          const isolated = typeof SharedArrayBuffer === 'function' && self.crossOriginIsolated === true;
          let embedding = values;
          if (isolated) {
            const buffer = new SharedArrayBuffer(values.byteLength + 16);
            new Float32Array(buffer, 16, values.length).set(values);
            embedding = { type: 'f32', length: values.length, row: 2, shared: { buffer, byteOffset: 16 } };
          }
          await store.put(write, { slot: 'obsm', key: 'X_umap', role: 'final', array: { values: embedding, shape: [ROWS, 2] } });
          const { port1, port2 } = new MessageChannel();
          const sent = sendArray(port1, clusters());
          await store.put(write, { slot: 'obs', key: 'clusters', role: 'final', column: { kind: 'categorical', codes: { type: 'i32', length: ROWS, row: 1, port: port2 }, categories: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ordered: false } });
          await sent;
          return { isolated };
        },
        finish: () => store.finish(write, { recipe: { method: 'spec' }, method: 'spec', made: { ms: 1 } }),
        async read(id) {
          const opened = await store.open(id);
          if (opened === null) return null;
          const embedding = await opened.root.get('obsm').get('X_umap').read();
          const codes = await opened.root.get('obs').get('clusters').get('codes').read();
          const whole = await store.read(id, { slot: 'obs', key: 'clusters' });
          const spec = specOfRead(opened.record.elements[1], whole);
          opened.root.close?.();
          return {
            embedding: same(embedding, coordinates()),
            codes: same(codes, clusters()),
            codesBytes: codes.BYTES_PER_ELEMENT,
            whole: same(spec.column.codes, clusters()) && spec.column.categories.length === 7,
            digests: opened.record.elements.map(element => element.digest),
          };
        },
        close: () => store.close(),
      };
      onmessage = async ({ data: { id, run, arg } }) => {
        try {
          postMessage({ id, result: await runs[run](arg) });
        } catch (error) {
          postMessage({ id, error: error.name + ': ' + error.message });
        }
      };
      postMessage({ ready: true });
    `;
    const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })), { type: 'module' });
    const waiting = new Map();
    let next = 0;
    const ready = new Promise((resolve, reject) => {
      worker.onerror = event => reject(new Error(event.message || 'The store worker failed to start.'));
      worker.onmessage = ({ data }) => {
        if (data.ready === true) {
          resolve();
          return;
        }
        const asked = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error === undefined) asked.resolve(data.result);
        else asked.reject(new Error(data.error));
      };
    });
    window.computed = async (run, arg) => {
      await ready;
      return new Promise((resolve, reject) => {
        const id = next++;
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, run, arg });
      });
    };
  });
}

/** The files under the computed results' folder, by name. */
async function computedFiles(page) {
  return page.evaluate(async () => {
    const names = [];
    try {
      const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('cellucid-computed');
      for await (const [, folder] of parent.entries()) for await (const [name] of folder.entries()) names.push(name);
    } catch {
      // No result was ever a file here.
    }
    return names.sort();
  });
}

async function openApp(page) {
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // The page's own idle collection has run: it meets nothing half written by this spec.
  await keptCollected(page);
}

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a result written in a worker from shared memory and over a port is read again by a later visit, value for value', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await startStore(page);
    expect(await page.evaluate(id => window.computed('claim', id), RESULT)).toEqual({ write: true });
    await page.evaluate(() => window.computed('write'));
    const record = await page.evaluate(() => window.computed('finish'));
    expect(record.memory).toBeUndefined();
    expect(record.persist).toBe(true);
    // One file: the embedding's megabytes and the codes, each at its own width.
    expect(await computedFiles(page)).toEqual([`${RESULT.slice(0, 32)}.bin`]);
    expect(record.elements.map(element => element.about.dtype)).toEqual(['<f4', '|i1']);
    const written = await page.evaluate(id => window.computed('read', id), RESULT);
    expect(written).toEqual({ embedding: true, codes: true, codesBytes: 1, whole: true, digests: record.elements.map(element => element.digest) });

    // A saved state refers to it, as a kept history does: what nothing refers to goes when a page idles.
    await page.evaluate(async ({ fileKey, id }) => {
      const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
      await keptCatalog().setRefs({ id: 'history:computed-store-spec', kind: 'history', fileKey, address: null }, [id]);
    }, { fileKey: record.fileKey, id: record.id });

    // A later visit: another page load, another worker, the same storage.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await startStore(page);
    const found = await page.evaluate(id => window.computed('claim', id), RESULT);
    expect(found.record.elements).toEqual(record.elements);
    expect(await page.evaluate(id => window.computed('read', id), RESULT)).toEqual(written);
    expect(errors).toEqual([]);
  });

  test('two tabs asked for one result make it once, and both read it while the first holds it', async ({ page, context }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    const other = await context.newPage();
    errors.push(...collectBrowserErrors(other));
    await other.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expect(other.locator('#dataset-name')).toHaveText('Current UI fixture');
    await startStore(page);
    await startStore(other);

    expect(await page.evaluate(id => window.computed('claim', id), RESULT)).toEqual({ write: true });
    // The second tab asks while the first writes: it is answered only once the result is whole.
    await other.evaluate(id => {
      window.claimed = null;
      window.claiming = window.computed('claim', id).then(claim => (window.claimed = claim));
    }, RESULT);
    await page.evaluate(() => window.computed('write'));
    expect(await other.evaluate(() => window.claimed)).toBeNull();
    const record = await page.evaluate(() => window.computed('finish'));
    const answered = await other.evaluate(() => window.claiming);
    expect(answered.record.elements).toEqual(record.elements);
    expect(await computedFiles(page)).toEqual([`${RESULT.slice(0, 32)}.bin`]);

    // Both read the one file, the writer still holding it.
    const digests = record.elements.map(element => element.digest);
    const expected = { embedding: true, codes: true, codesBytes: 1, whole: true, digests };
    expect(await other.evaluate(id => window.computed('read', id), RESULT)).toEqual(expected);
    expect(await page.evaluate(id => window.computed('read', id), RESULT)).toEqual(expected);
    await other.evaluate(() => window.computed('close'));
    await page.evaluate(() => window.computed('close'));
    await closePageWithApplicationRetirement(other);
    expect(errors).toEqual([]);
  });
});
