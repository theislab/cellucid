/**
 * Single-stream formats in the browser (`data/anndata/transcode/`): a
 * Seurat `.rds` picked with File…, a SingleCellExperiment `.rds` dropped, a
 * Seurat `.rds` opened from a link or served by a package's viewer, a `save()`
 * file of two objects (the opening asks which), and a MatrixMarket folder
 * chosen with Folder…. Each cannot be read in parts: the opening says so up
 * front, it is read whole once into this browser's storage (the
 * origin-private file system), opens with its cells drawn, and opened again,
 * in the same tab or on a later visit, reads what was kept and nothing of the
 * file; the Dataset box says how it was read, where it is kept and lists
 * every part that was not read, and Open data's Stored line counts what is
 * kept, with Clear. The R objects are the corpus's
 * (`tests/fixtures/rds/corpus.zip`).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { createDrag, dragAndDrop, openZarrFolder } from './helpers/dataset-drop.mjs';

import { APP_ORIGIN, ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN, appUrl } from './helpers/origins.mjs';
import { serveAnnDataServer } from './helpers/anndata-server.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { IN_MEMORY, KEPT_FOR_LATER, OPENED_FROM_STORAGE, conversionPlace, keptAs, keptStoreDirectories as keptStores, workersKeepFiles } from './helpers/origin-storage.mjs';
import { createByteReader } from '../../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../../assets/js/formats/zip/index.js';
import { chooseFiles } from './helpers/file-input.mjs';
import { lookAt } from './helpers/walk.mjs';

// Cells to open, Genes read for and the data mapping are in the Session
// panel's sections, collapsed by default: open, as a viewer who opened them.
test.beforeEach(async ({ page }) => {
  await openSessionSectionsOnLoad(page);
});

const CORPUS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'rds', 'corpus.zip');
const PINNED = `sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&`;

// Each test runs in a context that keeps an origin-private file system, as
// an ordinary browser window does (`helpers/test.mjs` `persistentStorage`:
// on WebKit a persistent context; Playwright's ephemeral WebKit contexts
// have none, as a Safari private window has none). Where the page still has
// none (Playwright's Linux WebKit had no `navigator.storage` through 1.62), a test
// asks the page (`helpers/origin-storage.mjs`) and holds the app to what it
// does there: each opening's store in memory for its tab, nothing kept for
// a later visit, which reads the file again.
test.use({ persistentStorage: true });

/**
 * The object the tests of what is kept open. A browser syncs each file it makes in its storage to the disk (Firefox three
 * times), and an object is kept in a file an array: this one costs a tenth of a Seurat object's syncs, so a slow disk has it
 * kept while the test waits.
 */
const SMALL = Object.freeze({ file: 'matrix_dense.rds', path: 'rds/matrix_dense.rds', opened: Object.freeze({ name: 'matrix_dense', cells: 25 }) });

let archive = null;
async function corpusFile(name) {
  archive ??= await openZipArchive(createByteReader(bytesByteSource(new Uint8Array(await readFile(CORPUS)), { name: 'corpus.zip' })));
  return Buffer.from((await archive.entry(name).read()).slice());
}

/** A folder as Cell Ranger 3 writes it, of three genes and four cells, for the folder picker: small for `SMALL`'s reason. */
async function smallMatrixFolder(directory) {
  const matrix = path.join(directory, 'filtered_feature_bc_matrix');
  await mkdir(matrix, { recursive: true });
  const files = {
    'barcodes.tsv.gz': 'AAAC-1\nAAAG-1\nAACA-1\nAACC-1\n',
    'features.tsv.gz': 'ENSG01\tGENE1\tGene Expression\nENSG02\tGENE2\tGene Expression\nENSG03\tGENE3\tGene Expression\n',
    'matrix.mtx.gz': '%%MatrixMarket matrix coordinate integer general\n3 4 5\n1 1 2\n2 1 1\n3 2 4\n1 3 3\n2 4 5\n',
  };
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(matrix, name), gzipSync(text));
  return directory;
}

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function start(page) {
  await page.goto(`/?${PINNED}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
}

async function expectOpened(page, { name, cells }) {
  await expect(page.locator('#dataset-name')).toHaveText(name);
  await expect(page.locator('#dataset-cells')).toHaveText(String(cells));
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(cells);
}

/** What the Dataset box says of a picked file read whole once, by the place it is kept in: its line, and Details' Kept. */
const SAID_OF_PLACE = {
  opfs: {
    line: "Read whole once (it cannot be read in parts), kept in this browser's storage for next time",
    kept: "In this browser's storage (the origin-private file system) until it is removed (Session › Stored › Manage…) or the browser needs the room",
  },
  memory: {
    line: 'Read whole once (it cannot be read in parts), into memory for this tab',
    kept: 'In memory until this tab closes: this browser gives this page no storage (as in a private window), or its storage gave no answer in time',
  },
};

/**
 * The dialog's rows of what is kept of datasets (each dataset's section),
 * never the saved states of histories: a tab's history saves its state on
 * its own schedule (`app/history/autosave.js`), so whether one is listed yet
 * depends on when the dialog opens, and these tests are about the files kept.
 */
const DATASET_ROWS = '#kept-stores-dialog .kept-dataset:not(.kept-saved-states):not(.kept-library) [data-item-id]';

/**
 * Open Stored › Manage… and say what it lists of datasets, once it lists all
 * that is kept (a part of the storage that gives no answer in time comes
 * late, and the dialog says so meanwhile): its items, how many of them an
 * open tab uses (removed, they go once it closes), and how many can be
 * chosen. The dialog stays open (`closeStored`).
 */
async function openStored(page) {
  await page.locator('#kept-stores-manage-btn').click();
  const dialog = page.locator('#kept-stores-dialog');
  await expect(dialog).toBeVisible();
  // It opens on what it read last, and reads again.
  await expect(page.locator('#kept-stores-list')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#kept-stores-empty'), 'the dialog lists all that is kept').toBeHidden();
  const rows = page.locator(DATASET_ROWS);
  return {
    items: await rows.count(),
    inUse: await rows.filter({ hasText: 'in use by' }).count(),
    removable: await rows.locator('input[type="checkbox"]:enabled').count(),
  };
}

async function closeStored(page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('#kept-stores-dialog')).toBeHidden();
}

test.describe('large objects opened one after another', () => {
  // Each is hundreds of syncs to keep, so a slow disk is waited for as long as the app waits, not until it has them all.
  test.use({ device: { storageAnswerMs: 'measured' } });

  test('a Seurat .rds picked with File… opens, kept in this browser; dropped objects open too', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await start(page);
    // Files on disk: picked again, a file is the same file (name, size, time).
    const seurat = testInfo.outputPath('seurat5_gzip.rds');
    const sce = testInfo.outputPath('sce.rds');
    await writeFile(seurat, await corpusFile('rds/seurat5_gzip.rds'));
    await writeFile(sce, await corpusFile('rds/sce.rds'));
    await chooseFiles(page.locator('#user-data-file-input'), seurat);
    await expectOpened(page, { name: 'Corpus Seurat object', cells: 120 });
    const firstKept = await keptAs(page, KEPT_FOR_LATER);
    if (firstKept) expect(await keptStores(page)).toHaveLength(1);
    await chooseFiles(page.locator('#user-data-file-input'), sce);
    await expect(page.locator('#dataset-name')).toHaveText('sce');
    const bothKept = await keptAs(page, KEPT_FOR_LATER) && firstKept;
    const both = await keptStores(page);
    if (bothKept) expect(both).toHaveLength(2);
    // Opened again in the same tab: what was kept is read, nothing new is kept.
    await chooseFiles(page.locator('#user-data-file-input'), seurat);
    await expectOpened(page, { name: 'Corpus Seurat object', cells: 120 });
    if (bothKept && await keptAs(page, OPENED_FROM_STORAGE)) expect(await keptStores(page)).toEqual(both);

    await test.step('a dropped SingleCellExperiment .rds and an uncompressed one open', async () => {
      // Each drop opens another object than the one shown, so its name says the drop opened.
      for (const [name, title] of [['sce.rds', 'sce'], ['seurat5_none.rds', 'Corpus Seurat object']]) {
        const buffer = await corpusFile(`rds/${name}`);
        const drag = await createDrag(page, { files: [{ name, base64: buffer.toString('base64') }] });
        await dragAndDrop(page, drag);
        await expect(page.locator('#dataset-name')).toHaveText(title);
        await expect(page.locator('#dataset-cells')).toHaveText('120');
      }
    });
    expect(errors).toEqual([]);
  });

  test('a save() file of two objects, and a list of two matrices, ask which to open', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await start(page);
    const buffer = await corpusFile('rds/two_objects.rda');
    await chooseFiles(page.locator('#user-data-file-input'), { name: 'two_objects.rda', mimeType: 'application/octet-stream', buffer });
    const panel = page.locator('.opening-overlay[data-state="choosing"]');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.opening-step')).toHaveText(/holds 2 single-cell objects\. Open which one\?/);
    const options = panel.locator('.opening-actions button');
    await expect(options).toHaveText([/^seu \(Seurat, 120 cells\)$/, /^sce \(SingleCellExperiment, 120 cells\)$/]);
    await options.nth(1).click();
    await expect(panel).toBeHidden();
    await expect(page.locator('#dataset-cells')).toHaveText('120');

    // A list of two matrices asks the same, and the one opened says which way round it was read.
    const list = await corpusFile('rds/matrix_list.rds');
    await chooseFiles(page.locator('#user-data-file-input'), { name: 'matrix_list.rds', mimeType: 'application/octet-stream', buffer: list });
    await expect(options).toHaveText([/^ctrl \(matrix, 25 cells\)$/, /^stim \(matrix, 10 cells\)$/]);
    await lookAt(page, testInfo, 'choose-matrix', { subject: '.opening-overlay', box: '.opening-overlay', widths: 'as-is' });
    await options.nth(1).click();
    await expect(panel).toBeHidden();
    await expect(page.locator('#dataset-cells')).toHaveText('10');
    await expect(page.locator('#empty-view')).toBeVisible();
    await page.locator('#dataset-details .disclosure-header').click();
    const readAs = page.locator('#dataset-details-list dt:text-is("Read as") + dd');
    await expect(readAs).toBeVisible();
    await lookAt(page, testInfo, 'matrix-details', { subject: '#dataset-details' });
    expect(errors).toEqual([]);
  });
});

test.describe('where a converted object is kept, with storage and without it', () => {
  // WebKit's test context has no storage here, as a Safari private window. Either place is right, and said.
  test.use({ persistentStorage: false, device: { storageAnswerMs: 'measured' } });

  test('the Dataset box says where a converted object is kept and every part it did not read', async ({ page }, testInfo) => {
    const errors = watchErrors(page);
    await start(page);
    const pbmc = testInfo.outputPath('pbmc_small.rda');
    const sce = testInfo.outputPath('sce.rds');
    await writeFile(pbmc, await corpusFile('rds/SeuratObject_5.4.0_pbmc_small.rda'));
    await writeFile(sce, await corpusFile('rds/sce.rds'));
    const line = page.locator('#dataset-conversion');
    const leftOut = page.locator('#dataset-left-out');
    const notRead = page.locator('#dataset-left-out-notes > li');
    const kept = page.locator('#dataset-details-list dt:text-is("Kept") + dd');
    // WebKit runs this test as a Safari private window (no origin-private
    // file system, no IndexedDB): the store is kept in memory, and the box
    // says so. Chromium and Firefox keep it in storage, or in memory while
    // the disk under it is too slow to answer in time
    // (`utils/storage-wait.js`); the box says which, and the storage holds
    // what the box says is there.
    let stores = await keptStores(page);
    const hasStorage = stores !== null;
    const placeOfNew = async () => {
      const place = await conversionPlace(page);
      if (!hasStorage || place.kept !== 'opfs') {
        expect(place).toEqual(IN_MEMORY);
        return 'memory';
      }
      expect(place).toEqual(KEPT_FOR_LATER);
      const now = await keptStores(page);
      expect(now.length).toBeGreaterThan(stores.length);
      stores = now;
      return 'opfs';
    };

    await chooseFiles(page.locator('#user-data-file-input'), pbmc);
    await expect(page.locator('#dataset-cells')).toHaveText('80');
    const first = await placeOfNew();
    await expect(line).toHaveText(SAID_OF_PLACE[first].line);
    await expect(page.locator('#dataset-left-out-text')).toHaveText('5 parts not read');
    await expect(page.locator('#dataset-origin')).toHaveText('R data (.rda, .RData) · this computer');
    await page.locator('#dataset-details .disclosure-header').click();
    await expect(kept).toHaveText(SAID_OF_PLACE[first].kept);
    await expect(page.locator('#dataset-details-list dt:text-is("Read in parts") + dd')).toHaveText(/cellucid_prepare\(\) in R, cellucid\.prepare\(\) in Python/);
    await page.locator('#dataset-left-out-info-btn').click();
    await expect(notRead.first()).toBeVisible();
    await expect(notRead).toHaveText([
      'assays$RNA@scale.data (15 KB): Cellucid does not use it.',
      'reductions$pca@feature.loadings (3.0 KB): Cellucid does not use it.',
      'reductions$pca@feature.loadings.projected (3.5 KB): Cellucid does not use it.',
      'reductions$pca@jackstraw (4.8 KB): Cellucid does not use it.',
      'commands (7.4 KB): Cellucid does not use it.',
    ]);
    await page.keyboard.press('Escape');

    // An object that left nothing out has no such line.
    await chooseFiles(page.locator('#user-data-file-input'), sce);
    await expect(page.locator('#dataset-name')).toHaveText('sce');
    const second = await placeOfNew();
    await expect(line).toHaveText(SAID_OF_PLACE[second].line);
    await page.locator('#dataset-details .disclosure-header').click();
    await expect(kept).toHaveText(SAID_OF_PLACE[second].kept);
    await expect(leftOut).toBeHidden();

    // Opened again in the tab: from what the storage kept of it, or read again, with the same notes.
    await chooseFiles(page.locator('#user-data-file-input'), pbmc);
    await expect(page.locator('#dataset-cells')).toHaveText('80');
    const again = await conversionPlace(page);
    if (first === 'opfs' && again.reused === 'true') {
      expect(again).toEqual(OPENED_FROM_STORAGE);
      await expect(line).toHaveText("Opened from this browser's storage, read whole on an earlier open");
    } else {
      await expect(line).toHaveText(SAID_OF_PLACE[await placeOfNew()].line);
    }
    await expect(page.locator('#dataset-left-out-text')).toHaveText('5 parts not read');

    // An AnnData file is read in place: no such line.
    await chooseFiles(page.locator('#user-data-file-input'), path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'catalog', 'current-ui.h5ad'));
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect(line).toBeHidden();
    await expect(leftOut).toBeHidden();
    expect(errors).toEqual([]);
  });
});

/** A file host that names each file's version (an ETag), counting the bytes it sends; `hold` delays whole-file answers. */
function versionedHost(bytes, { hold = null } = {}) {
  const served = { bytes: 0, requests: 0 };
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
    'Accept-Ranges': 'bytes',
    'Content-Type': 'application/octet-stream',
    ETag: '"corpus-1"',
  };
  const handler = async route => {
    const request = route.request();
    served.requests++;
    if (request.method() === 'HEAD') {
      return route.fulfill({ status: 200, headers: { ...headers, 'Content-Length': String(bytes.length) }, body: '' });
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '');
    const start = range === null ? 0 : Number(range[1]);
    const end = range === null ? bytes.length - 1 : Math.min(range[2] === '' ? bytes.length - 1 : Number(range[2]), bytes.length - 1);
    if (hold !== null && end - start > 64) await hold;
    served.bytes += end - start + 1;
    return route.fulfill({
      status: range === null ? 200 : 206,
      headers: range === null ? headers : { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}` },
      body: bytes.subarray(start, end + 1),
    });
  };
  return { served, handler };
}

test('a picked .rds opened again on a later visit opens from what the first kept, and Stored says what is kept', async ({ page, context }, testInfo) => {
  // Three visits, each a start of the app.
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await start(page);
  test.skip(!(await workersKeepFiles(page)), 'this browser gives the page no storage a later visit finds');
  const object = testInfo.outputPath(SMALL.file);
  await writeFile(object, await corpusFile(SMALL.path));
  await chooseFiles(page.locator('#user-data-file-input'), object);
  await expectOpened(page, SMALL.opened);
  await expect.poll(() => conversionPlace(page)).toEqual(KEPT_FOR_LATER);
  await expect(page.locator('#kept-stores-line')).toBeVisible();
  // In use by this tab.
  expect(await openStored(page)).toEqual({ items: 1, inUse: 1, removable: 1 });
  await closeStored(page);
  const kept = await keptStores(page);
  expect(kept).toHaveLength(1);
  expect(errors).toEqual([]);
  await closePageWithApplicationRetirement(page);

  // A later visit: a new page, the first one gone with its worker and locks.
  const later = await context.newPage();
  const laterErrors = watchErrors(later);
  await start(later);
  await expect(later.locator('#kept-stores-line')).toBeVisible();
  expect(await openStored(later)).toEqual({ items: 1, inUse: 0, removable: 1 });
  await closeStored(later);
  await chooseFiles(later.locator('#user-data-file-input'), object);
  await expectOpened(later, SMALL.opened);
  await expect.poll(() => conversionPlace(later)).toEqual(OPENED_FROM_STORAGE);
  expect(await keptStores(later)).toEqual(kept);
  // The only kept file is in use by this tab again.
  expect(await openStored(later)).toEqual({ items: 1, inUse: 1, removable: 1 });
  await closeStored(later);
  expect(laterErrors).toEqual([]);
  await closePageWithApplicationRetirement(later);

  // A visit that has not opened it removes it.
  const third = await context.newPage();
  await start(third);
  await expect(third.locator('#kept-stores-line')).toBeVisible();
  expect(await openStored(third)).toEqual({ items: 1, inUse: 0, removable: 1 });
  await third.locator('#kept-stores-remove-all').click();
  // The list of datasets opened goes with everything, which is asked first: nothing makes it again.
  await third.getByRole('dialog', { name: /My datasets/ }).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(third.locator(DATASET_ROWS)).toHaveCount(0);
  await closeStored(third);
  await expect(third.locator('#kept-stores-text'), 'nothing kept for a later visit (the row may name the connection speeds remembered)').not.toContainText('dataset');
  expect(await keptStores(third)).toEqual([]);
});

test('a linked .rds says up front that it is read whole, and a later visit downloads nothing of it', async ({ page, context }) => {
  const errors = watchErrors(page);
  const url = `${SAMPLE_ORIGIN}/corpus/versioned/${SMALL.file}`;
  const bytes = await corpusFile(SMALL.path);
  let release;
  const first = versionedHost(bytes, { hold: new Promise(resolve => { release = resolve; }) });
  await page.route(url, first.handler);
  await page.goto(`/?${PINNED}data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  // Before the file's bytes arrive, the opening says what will happen.
  const note = page.locator('.opening-overlay .opening-note');
  await expect(note).toHaveText(/^An R object \(\.rds\) cannot be read in parts: all 1\.0 KB of it is read once, and what Cellucid shows of it is kept /);
  await expect(note).toContainText('cellucid_prepare() in R, cellucid.prepare() in Python');
  await expect(page.locator('.opening-overlay .opening-step')).toHaveText(/Reading matrix_dense\.rds whole, once/);
  release();
  await openCollapsedPanels(page);
  await expectOpened(page, SMALL.opened);
  expect(first.served.bytes).toBeGreaterThanOrEqual(bytes.length);
  const keeps = await workersKeepFiles(page);
  await expect.poll(() => conversionPlace(page)).toEqual(keeps ? KEPT_FOR_LATER : IN_MEMORY);
  expect(errors).toEqual([]);
  await closePageWithApplicationRetirement(page);

  const later = await context.newPage();
  const again = versionedHost(bytes);
  await later.route(url, again.handler);
  await later.goto(`/?${PINNED}data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  await openCollapsedPanels(later);
  await expectOpened(later, SMALL.opened);
  if (keeps) {
    await expect.poll(() => conversionPlace(later)).toEqual(OPENED_FROM_STORAGE);
    // Only the link's check of the file (its size and version), none of its body.
    expect(again.served.bytes).toBeLessThan(64);
  } else {
    // Kept for the first tab only, in memory: the later visit downloads it again.
    await expect.poll(() => conversionPlace(later)).toEqual(IN_MEMORY);
    expect(again.served.bytes).toBeGreaterThanOrEqual(bytes.length);
  }
});

/** The address a package's viewer prints (`cellucid serve`, R's `cellucid_serve()`), its host played on the app's origin. */
function viewerHostUrl() {
  const url = new URL('/', appUrl('/'));
  url.searchParams.set('viewer', 'true');
  url.searchParams.set('viewerId', 'viewer-1');
  url.searchParams.set('viewerToken', 'token-1');
  return url.toString();
}

test('a served .rds says on its first open that it was read whole once, and on a later visit that it opens from what was kept', async ({ page, context }) => {
  const errors = watchErrors(page);
  // `cellucid serve matrix.rds`: the server cannot read an R object, so it states no counts; the viewer lists
  // the dataset (which reads the file whole, once) and opens it from that read: the store its listing kept in
  // this browser's storage, or with none (WebKit here) the one it handed over in memory.
  const served = {
    id: 'served-matrix', name: 'Served matrix', file: SMALL.file, cells: null, genes: null,
    bytes: await corpusFile(SMALL.path),
  };
  /** Serve it to `tab`, counting the bytes of the file the tab asks for, whole or in ranges. */
  const serve = async tab => {
    const asked = { bytes: 0 };
    await serveAnnDataServer(tab, APP_ORIGIN, served, { viewerHost: true });
    await tab.route(`${APP_ORIGIN}/_cellucid/anndata/${served.file}`, route => {
      const request = route.request();
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers().range ?? '');
      const last = served.bytes.length - 1;
      if (request.method() !== 'HEAD') asked.bytes += range === null ? served.bytes.length : Math.min(range[2] === '' ? last : Number(range[2]), last) - Number(range[1]) + 1;
      return route.fallback();
    });
    await tab.goto(viewerHostUrl(), { waitUntil: 'domcontentloaded' });
    await openCollapsedPanels(tab);
    await expectOpened(tab, { name: served.name, cells: SMALL.opened.cells });
    return asked;
  };
  // The page's range cache is still starting, as on a slow machine: nothing answers for the bytes read so far.
  let waiting = 0;
  let start = () => {};
  const started = new Promise(resolve => { start = resolve; });
  await page.route(/byte-?range-?cache-?worker/i, async route => {
    waiting += 1;
    await started;
    await route.fallback();
  });
  const first = await serve(page);
  const keeps = await workersKeepFiles(page);
  await expect.poll(() => conversionPlace(page)).toEqual(keeps ? KEPT_FOR_LATER : IN_MEMORY);
  await expect(page.locator('#dataset-conversion')).toHaveText(keeps
    ? "Read whole once (it cannot be read in parts), kept in this browser's storage for next time"
    : 'Read whole once (it cannot be read in parts), into memory for this tab');
  expect(waiting, 'the range cache had not started').toBe(1);
  expect(first.bytes, 'the listing\'s read is the opening\'s: the file is read once').toBe(served.bytes.length);
  start();
  expect(errors).toEqual([]);
  await closePageWithApplicationRetirement(page);

  const later = await context.newPage();
  const again = await serve(later);
  await expect.poll(() => conversionPlace(later)).toEqual(keeps ? OPENED_FROM_STORAGE : IN_MEMORY);
  if (keeps) expect(again.bytes, 'opened from what was kept').toBe(0);
});

test('a MatrixMarket folder chosen again on a later visit opens from what the first kept', async ({ page, context, browserName }, testInfo) => {
  await start(page);
  const keeps = await workersKeepFiles(page);
  const directory = await smallMatrixFolder(testInfo.outputPath('cellranger3'));
  await openZarrFolder(page, browserName, directory);
  await expectOpened(page, { name: 'cellranger3', cells: 4 });
  await expect.poll(() => conversionPlace(page)).toEqual(keeps ? KEPT_FOR_LATER : IN_MEMORY);
  await expect(page.locator('#dataset-origin')).toHaveText('MatrixMarket folder · this computer');
  const kept = await keptStores(page);
  // Without an origin-private file system nothing is kept for a later visit.
  if (keeps) expect(kept).toHaveLength(1);
  else expect(kept).toBeNull();
  await closePageWithApplicationRetirement(page);
  const later = await context.newPage();
  await start(later);
  await openZarrFolder(later, browserName, directory);
  await expectOpened(later, { name: 'cellranger3', cells: 4 });
  // Opened from what was kept, or read and converted again.
  await expect.poll(() => conversionPlace(later)).toEqual(keeps ? OPENED_FROM_STORAGE : IN_MEMORY);
  expect(await keptStores(later)).toEqual(kept);
});

test('an .rds on a host that serves only whole files is said up front, downloaded once, and not downloaded on a later visit', async ({ page, context }) => {
  const url = `${SAMPLE_ORIGIN}/corpus/whole-only/${SMALL.file}`;
  const bytes = await corpusFile(SMALL.path);
  const served = { bodies: 0 };
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  // A host that ignores Range: every GET answers the whole file.
  const wholeOnly = ({ held }) => async route => {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, ETag',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(bytes.length),
      ETag: '"whole-1"',
    };
    if (route.request().method() === 'HEAD') return route.fulfill({ status: 200, headers, body: '' });
    // The download (no Range) waits; the link's check of the file (a range it ignores) does not.
    if (held && route.request().headers().range === undefined) await hold;
    served.bodies += bytes.length;
    return route.fulfill({ status: 200, headers, body: bytes });
  };
  await page.route(url, wholeOnly({ held: true }));
  await page.goto(`/?${PINNED}data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  const note = page.locator('.opening-overlay .opening-note');
  await expect(note).toHaveText(/serves this file only whole \(its host does not serve parts of files\): all 1\.0 KB of it is downloaded once before it opens/);
  await expect(page.locator('.opening-overlay .opening-step')).toHaveText(/^Downloading the whole file \(1\.0 KB\)/);
  release();
  await openCollapsedPanels(page);
  await expectOpened(page, SMALL.opened);
  const keeps = await workersKeepFiles(page);
  await expect.poll(() => conversionPlace(page)).toEqual(keeps ? KEPT_FOR_LATER : IN_MEMORY);
  await closePageWithApplicationRetirement(page);

  served.bodies = 0;
  const later = await context.newPage();
  await later.route(url, wholeOnly({ held: false }));
  await later.goto(`/?${PINNED}data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  await openCollapsedPanels(later);
  await expectOpened(later, SMALL.opened);
  if (keeps) {
    await expect.poll(() => conversionPlace(later)).toEqual(OPENED_FROM_STORAGE);
    // The link's check of the file only: its store opens without the file.
    expect(served.bodies).toBeLessThanOrEqual(bytes.length);
  } else {
    // Kept for the first tab only, in memory: the later visit downloads it again.
    await expect.poll(() => conversionPlace(later)).toEqual(IN_MEMORY);
    expect(served.bodies).toBeGreaterThanOrEqual(bytes.length);
  }
});

test('a second tab opens what the first tab kept while the first still has it open', async ({ page, context }, testInfo) => {
  await start(page);
  const keeps = await workersKeepFiles(page);
  const object = testInfo.outputPath(SMALL.file);
  await writeFile(object, await corpusFile(SMALL.path));
  await chooseFiles(page.locator('#user-data-file-input'), object);
  await expectOpened(page, SMALL.opened);
  const kept = await keptStores(page);
  const other = await context.newPage();
  await start(other);
  await chooseFiles(other.locator('#user-data-file-input'), object);
  await expectOpened(other, SMALL.opened);
  expect(await keptStores(other)).toEqual(kept);
  if (keeps) {
    await expect.poll(() => conversionPlace(other)).toEqual(OPENED_FROM_STORAGE);
    // The second tab lists what both have open as one file in use.
    expect(await openStored(other)).toEqual({ items: 1, inUse: 1, removable: 1 });
    await closeStored(other);
  } else {
    // Each tab holds its own copy in memory: the second reads the file again, and nothing is kept.
    expect(kept).toBeNull();
    await expect.poll(() => conversionPlace(other)).toEqual(IN_MEMORY);
    await expect(other.locator('#kept-stores-text'), 'nothing kept for a later visit (the row may name the connection speeds remembered)').not.toContainText('dataset');
  }
  await closePageWithApplicationRetirement(other);
});
