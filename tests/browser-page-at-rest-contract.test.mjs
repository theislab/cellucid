/**
 * What a page at rest is to the browser specs (`waitForPageAtRest`,
 * `browser/helpers/dataset-ready.mjs`): one that has finished what it started
 * by itself, changes nothing it shows, and draws at most a motion that never
 * ends. A page still at work says with what; one at rest is not held by its
 * own drifting smoke.
 *
 * What the page knows of its own work a browser test asks the page
 * (`window._cellucid…`), never a module it imports by its path: where the page
 * runs its bundle (a deployed site, a viewer of the packages) that is a second
 * instance, which has seen nothing and says at once that all is done.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';
import { beginViewsChange, viewsSteady } from '../assets/js/app/state/managers/views-change.js';
import { waitForPageAtRest } from './browser/helpers/dataset-ready.mjs';

const SETTLED = Object.freeze({
  settled: true, animationCause: null, animationNeverEnds: false, invalidated: false, canvasResized: false, frameCostPhase: null, ambientPacing: { displayIntervalMs: 16 },
});
/** A scene that draws again and again for `cause`. */
const drawnFor = (cause, animationNeverEnds, more = {}) => ({ ...SETTLED, settled: false, animationCause: cause, animationNeverEnds, ...more });

/**
 * The modules that hold what a page is at, and what to ask instead. The browser tests' server refuses others on a page
 * as deployed (`HELD_BY_THE_PAGE`, `scripts/serve-browser-tests.mjs`); it cannot refuse these, which a kernel that a
 * test runs by its path imports in its turn.
 */
const ASKED_OF_THE_PAGE = Object.freeze({
  'app/state/managers/views-change.js': 'window._cellucidViewsSteady()',
  'data/read-activity-log.js': 'window._cellucidReads',
});

/** The imports of those modules by their path in `source`: [line number, what to ask instead]. */
function secondInstances(source) {
  const found = [];
  for (const [module, instead] of Object.entries(ASKED_OF_THE_PAGE)) {
    const byPath = new RegExp(`\\bimport\\s*\\(\\s*['"\`][^'"\`]*/assets/js/${module.replaceAll('.', '\\.')}`, 'g');
    for (const { index } of source.matchAll(byPath)) found.push([source.slice(0, index).split('\n').length, instead]);
  }
  return found;
}

/** What the helper comes to on a page of these facts: `at rest`, or what it says is under way once its time is up. */
async function restOf(t, facts = {}, options = {}) {
  const { phase = 'ready', toolsLoaded = true, engineLoaded = true, genesListed = Promise.resolve(), history = { active: {} }, schedule = SETTLED, geometry = true, slides = 0 } = facts;
  const window = {
    _comparisonModule: toolsLoaded ? {} : undefined,
    _cellucidState: { whenGenesListed: () => genesListed, getGeneListFailure: () => null },
    _cellucidHistories: { current: () => history },
    _cellucidViewsSteady: viewsSteady,
    _cellucidViewer: { getFrameScheduleState: () => schedule, isPresentedGeometrySettled: () => geometry },
  };
  const sidebar = { getAnimations: () => Array.from({ length: slides }), classList: { contains: () => false } };
  const documentElement = { getAttribute: () => phase, dataset: engineLoaded ? { codeArrived: '' } : {} };
  const document = { documentElement, getElementById: id => (id === 'sidebar' ? sidebar : null) };
  const before = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document });
  t.after(() => Object.assign(globalThis, before));
  const page = {
    evaluate: async (ask, arg) => ask(arg),
    // Between two looks all that the helper asked of the page has come. A page that says the same twice says it for ever.
    async waitForFunction(ask, arg) {
      for (let before = null; !ask(arg); before = window.__cellucidAtRest.said) {
        if (window.__cellucidAtRest.said === before) throw Object.assign(new Error('The time is up.'), { name: 'TimeoutError' });
        await new Promise(resolve => setImmediate(resolve));
      }
    },
  };
  const ended = await waitForPageAtRest(page, { timeout: 1, ...options }).then(() => 'at rest', () => 'its time is up');
  assert.equal(ended === 'at rest', window.__cellucidAtRest.said === 'at rest', 'the wait ends with the page\'s own answer');
  return window.__cellucidAtRest.said;
}

test('a page is at rest once all it started by itself is done, and says what is still under way until then', async t => {
  assert.equal(await restOf(t), 'at rest');
  for (const [facts, said] of [
    [{ phase: 'first-view' }, /has not started/],
    [{ toolsLoaded: false }, /analysis tools/],
    [{ engineLoaded: false }, /compute engine/],
    [{ genesListed: new Promise(() => {}) }, /gene list/],
    [{ history: { active: null } }, /history of the dataset/],
    [{ schedule: { ...SETTLED, settled: false, lastCause: 'camera' } }, /^drawing: .*"lastCause":"camera"/],
    [{ geometry: false }, /final geometry/],
    [{ slides: 1 }, /sidebar is sliding/],
  ]) assert.match(await restOf(t, facts), said);
  assert.equal(await restOf(t, { engineLoaded: false }, { engineHeld: true }), 'at rest', 'a test that holds the engine back waits for the rest');
});

test('a page is not at rest in the middle of a change of what its views show, which draws no frame', async t => {
  const ends = [beginViewsChange(), beginViewsChange()];
  assert.match(await restOf(t), /still being changed/);
  ends[0]();
  assert.match(await restOf(t), /still being changed/, 'every change has ended, not one');
  ends[1]();
  assert.equal(await restOf(t), 'at rest');
});

test('a page that only draws a motion without an end is at rest, and not while anything else is owed a frame', async t => {
  assert.equal(await restOf(t, { schedule: drawnFor('smoke', true) }), 'at rest');
  assert.match(await restOf(t, { schedule: drawnFor('camera-settlement', false) }), /^drawing/);
  for (const owed of [{ invalidated: true }, { canvasResized: true }, { frameCostPhase: 'armed' }]) {
    assert.match(await restOf(t, { schedule: drawnFor('smoke', true, owed) }), /^drawing/, JSON.stringify(owed));
  }
});

test('no browser test asks a second instance what the page is at', () => {
  const log = '/assets/js/data/read-activity-log.js';
  assert.deepEqual(secondInstances(`await page.evaluate(async () => {\n  const { getReadActivityLog } = await import('${log}');\n});`), [[2, 'window._cellucidReads']]);
  assert.deepEqual(secondInstances(`import(\n  \`\${origin}/assets/js/app/state/managers/views-change.js?v=\${build}\`)`), [[1, 'window._cellucidViewsSteady()']]);
  assert.deepEqual(secondInstances(`// The log (\`${log}\`).\nawait import('/assets/js/data/transfer-log.js');`), []);

  const folder = fileURLToPath(new URL('./browser/', import.meta.url));
  const asked = [];
  for (const name of readdirSync(folder, { recursive: true })) {
    if (!name.endsWith('.mjs')) continue;
    const file = path.join(folder, name);
    for (const [line, instead] of secondInstances(readFileSync(file, 'utf8'))) asked.push(`tests/browser/${relativePath(folder, file)}:${line}: ask the page, ${instead}`);
  }
  assert.deepEqual(asked, []);
});
