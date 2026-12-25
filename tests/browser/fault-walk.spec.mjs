/**
 * What the page reaches the world through fails under it, at the worst
 * moment: a worker the browser ends, an answer it will not carry, a storage
 * that is full or says nothing, a host that breaks off. Whatever fails, one
 * rule: what was asked ends, with the value a run without the fault gives or
 * with a sentence saying why not; nothing stays under way; and the same asked
 * again gives that value.
 *
 * Each road is walked with the faults that hang or lie most easily. Every
 * door of a road at its first, second, … passage, a wide walk of minutes a
 * road, is run by hand after a change of what reads, keeps or computes:
 *
 *   CELLUCID_FAULT_WALK=genes npm run test:browser -- --project=chromium fault-walk.spec.mjs
 *
 * (a road, several with commas, or `all`). What each reader, store and pool
 * does with a failure is held in Node by the contract tests
 * (`reader-resilience`, `cancellation-and-errors`, `indexed-db-open`,
 * `cancellable-job`).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';

import { FAULT_DOORS } from '../helpers/fault-doors.mjs';
import { zippedStoreEntries } from '../helpers/zarr-corpus.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { armFault, disarmFaults, faultReport, startAppWithDoors } from './helpers/faults.mjs';
import { startNetworkHost, WIRE_FAULTS } from './helpers/network-host.mjs';
import { sampleUrl } from './helpers/origins.mjs';
import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';

const fixture = name => new URL(`./fixtures/${name}`, import.meta.url);
const CELLS = Array.from({ length: 20 }, (_, cell) => cell);
const obs = key => ({ source: 'obs', key });
const gene = key => ({ source: 'var', key });

/** What `steps` answer, one after another: the last one's outcome, or the refusal that ended them. */
const ask = steps => page => page.evaluate(async list => {
  let outcome = null;
  for (const [type, params] of list) {
    try {
      ({ outcome } = await window._cellucidActions.dispatch(type, params));
    } catch (error) {
      return { refused: String(error?.message ?? error) };
    }
  }
  return outcome;
}, steps);

/** Open the dataset at `path` of the host; ends open, or with the opening said to have failed. */
async function visit(page, { app, host }, path) {
  const opens = new URLSearchParams({ sampleCatalog: sampleUrl('/tests/browser/fixtures/catalog/'), data: `${host.origin}${path}` });
  await page.goto(`${app.origin}/?${opens}`);
  const said = page.locator('.opening-overlay[data-state="failed"]:not([hidden])');
  await expect.poll(async () => await page.evaluate(() => document.documentElement.dataset.startupPhase === 'ready') || await said.count() > 0, { timeout: LIMIT_MS }).toBe(true);
  return await said.count() > 0 ? { refused: await said.innerText() } : null;
}

/** An ask that waits longer than this waits without end: the page's own waits, a host's silence among them, are shorter. */
const LIMIT_MS = 60_000;

const FILE = '/study.h5ad';
const FOLDER = '/study.zarr';
/**
 * The roads: the dataset each is walked on, what is asked on it, and the
 * faults walked by default. One that `opens` meets its fault as the page
 * opens; the others with the dataset open.
 */
const ROADS = {
  open: {
    data: FILE, opens: true, asks: ask([['cells.values', { cells: CELLS, fields: [obs('cell_type'), gene('GNLY')] }]]),
    faults: [{ door: 'idb.open', how: 'silent' }, { thread: 'anndata-reader-worker', door: 'worker.reply', how: 'refused' }],
  },
  genes: {
    data: FILE, asks: ask([['color.by', { field: gene('GNLY') }], ['cells.values', { cells: CELLS, fields: [gene('GNLY'), gene('CD79A')] }]]),
    faults: [{ door: 'worker.answer', how: 'killed' }, { thread: 'anndata-reader-worker', door: 'worker.reply', how: 'refused' }],
  },
  folder: {
    data: FOLDER, asks: ask([['color.by', { field: obs('batch') }], ['cells.values', { cells: CELLS, fields: [obs('batch')] }]]),
    faults: [{ wire: '404', about: '/obs/batch/categories/' }, { wire: 'silent' }, { wire: 'changed', about: '/obs/batch/codes/' }],
  },
  markers: {
    data: FILE, asks: ask([['analysis.run', { analysis: 'markers' }], ['cells.values', { cells: CELLS, fields: [gene('NKG7')] }]]),
    faults: [{ door: 'worker.start', how: 'throws' }],
  },
  chain: {
    data: FILE,
    asks: ask([['compute.pca', {}], ['compute.neighbors', {}], ['compute.leiden', {}], ['cells.values', { cells: CELLS, fields: [obs('leiden')] }]]),
    faults: [{ door: 'worker.answer', how: 'killed', n: 3 }, { door: 'idb.write', how: 'full' }],
  },
};

/** The app with its doors, and a host of the datasets: what one walk after another goes through. */
async function startWorld() {
  const app = await startAppWithDoors();
  const host = await startNetworkHost();
  host.put(FILE, readFileSync(fixture('compute-integration-first-class.h5ad')));
  for (const [key, bytes] of await zippedStoreEntries(fileURLToPath(fixture('data-mapping-full.zarr.zip')))) host.put(`${FOLDER}/${key}`, bytes);
  return { app, host, stop: () => Promise.all([app.stop(), host.stop()]) };
}

/** What the page still shows as under way. */
const underWay = page => page.evaluate(() => [
  ...document.querySelectorAll('#notification-center .notification:is([data-type="loading"], [data-type="progress"]), .opening-overlay:not([hidden], [data-state="failed"]), [aria-busy="true"]'),
].filter(node => node.getClientRects().length > 0).map(node => node.innerText.replace(/\s+/g, ' ').trim()));

/** `work`'s answer, or that it gave none within `LIMIT_MS`. */
async function ended(work) {
  let timer = null;
  const late = new Error(`Nothing ended within ${LIMIT_MS} ms.`);
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(late), LIMIT_MS); });
  try {
    return await Promise.race([work, limit]);
  } catch (error) {
    if (error !== late) throw error;
    return { hangs: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One walk of `road` with `fault` (null: none), on a visit of its own.
 *
 * @returns {Promise<{first: object, still: string[], again: object, gone: boolean, errors: string[], met: object|null, passages: object, asked: number}>}
 */
async function walkRoad(browser, world, road, fault) {
  const { app, host } = world;
  const onWire = fault?.wire !== undefined;
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await app.putDoors(context, road.opens && !onWire ? fault : null);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const breakAnswers = () => host.breakAnswers({ n: 1, times: 1, about: '', ...fault, how: fault.wire });
    const asks = async () => (road.opens ? await visit(page, world, road.data) : null) ?? await road.asks(page);
    let before = { counts: {} };
    if (!road.opens) {
      expect(await visit(page, world, road.data)).toBeNull();
      await waitForPageAtRest(page);
      before = await faultReport(page);
    }
    const from = host.asked;
    host.broken.length = 0;
    if (onWire) breakAnswers();
    else if (fault !== null && !road.opens) await armFault(page, fault);
    const first = await ended(asks());
    // What the page keeps of an answer it writes after giving it: a fault named of that write is met then.
    if (WALK === '' && fault !== null && !onWire) await expect.poll(async () => (await faultReport(page)).fired.length, { timeout: LIMIT_MS }).toBeGreaterThan(0).catch(() => {});
    const report = await faultReport(page);
    const asked = host.asked - from;
    const met = onWire ? host.broken[0] ?? null : report.fired[0] ?? null;
    host.answerAgain();
    if (!road.opens) await disarmFaults(page);
    let still = [];
    if (first?.hangs !== true) await expect.poll(async () => (still = await underWay(page)), { timeout: LIMIT_MS }).toEqual([]).catch(() => {});
    if (road.opens && !onWire && fault !== null) await context.addInitScript(() => window.__faults.disarm());
    // The graphics come back by themselves, or the page says they are gone and offers Save session and Reload.
    const gone = fault?.how === 'lost for good' && met !== null;
    await expect(page.locator('#graphics-reset-dialog')).toBeVisible({ visible: gone, timeout: LIMIT_MS });
    const again = gone ? first : await ended(asks());
    const passages = Object.fromEntries(Object.entries(report.counts).map(([door, count]) => [door, count - (before.counts[door] ?? 0)]).filter(([, count]) => count > 0));
    return { first, still, again, gone, errors, met, passages, asked };
  } finally {
    host.answerAgain();
    await closeContextWithApplicationRetirement(context);
  }
}

/** The rule, for one walk: `right` is what the run without a fault gave. */
function holdToRule(walked, right, name) {
  expect.soft(walked.first, `${name}: what was asked ends`).not.toEqual({ hangs: true });
  if (walked.first?.refused === undefined) expect.soft(walked.first, `${name}: the value is right`).toEqual(right);
  else expect.soft(walked.first.refused, `${name}: the refusal says why`).toMatch(/\w+ \w+/);
  expect.soft(walked.still, `${name}: nothing stays under way`).toEqual([]);
  if (!walked.gone) expect.soft(walked.again, `${name}: asked again`).toEqual(right);
  expect.soft(walked.errors, `${name}: no error nobody caught`).toEqual([]);
}

const nameOf = fault => `${fault.wire === undefined ? `${fault.thread ?? 'page'} ${fault.door} ${fault.how}` : `the host's answer ${fault.wire}`}, passage ${fault.n ?? 1}`;

/** The passages worth failing of `most`: each of the first, then ever further apart, and the last. */
function passagesOf(most) {
  const out = [];
  for (let n = 1; n <= most; n = n < 5 ? n + 1 : Math.ceil(n * 1.7)) out.push(n);
  if (most > 0 && out.at(-1) !== most) out.push(most);
  return out;
}

/** Every fault a road can meet, by what its run without one passed. */
function everyFault({ passages, asked }) {
  const out = [];
  for (const [passed, most] of Object.entries(passages)) {
    const [thread, door] = passed.split(' ').slice(-2);
    for (const how of FAULT_DOORS[door]) for (const n of passagesOf(most)) out.push({ thread, door, how, n });
  }
  for (const wire of WIRE_FAULTS) for (const n of passagesOf(asked)) out.push({ wire, n });
  return out;
}

const WALK = process.env.CELLUCID_FAULT_WALK ?? '';
const wide = WALK === '' ? [] : WALK === 'all' ? Object.keys(ROADS) : WALK.split(',');
for (const name of wide) if (!Object.hasOwn(ROADS, name)) throw new Error(`CELLUCID_FAULT_WALK names a road (${Object.keys(ROADS).join(', ')}) or "all", not "${name}".`);

for (const [name, road] of Object.entries(ROADS)) {
  if (WALK !== '' && !wide.includes(name)) continue;
  test(`the road "${name}" ends and works again whatever fails on it`, async ({ browser }) => {
    test.setTimeout(WALK === '' ? 240_000 : 7_200_000);
    const world = await startWorld();
    try {
      const right = await walkRoad(browser, world, road, null);
      expect(right.first?.refused, 'the road without a fault').toBeUndefined();
      expect(right.again).toEqual(right.first);
      const faults = WALK === '' ? [...road.faults] : everyFault(right);
      const lane = async own => {
        for (let fault = faults.shift(); fault !== undefined; fault = faults.shift()) {
          const walked = await walkRoad(browser, own, road, fault);
          if (WALK === '') expect.soft(walked.met, `${nameOf(fault)}: the fault was met`).not.toBeNull();
          if (walked.met !== null) holdToRule(walked, right.first, nameOf(fault));
        }
      };
      const more = WALK === '' ? [] : await Promise.all(Array.from({ length: Math.floor(availableParallelism() / 4) }, startWorld));
      try {
        await Promise.all([world, ...more].map(lane));
      } finally {
        await Promise.all(more.map(each => each.stop()));
      }
    } finally {
      await world.stop();
    }
  });
}
