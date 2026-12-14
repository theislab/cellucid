/**
 * The plot's gestures of a family row (`app/compute/ui/gestures/`), from
 * planted strokes on a planted pane: each tool reads its stroke in the
 * pane's projection and the labeling the pane is colored by, and answers the
 * step it records (Cut and Separate after the search they ask, which is
 * faked here and checked for what it is asked), or no step and the reason of
 * a miss (`words.js` `StrokeReason`), each outcome told apart by its reason
 * and the names and numbers its words hold, never by the words. A step is an ordinary action's parameters, so it replays with no
 * gesture (`compute-methods-contract`: every method's gesture steps are
 * steps its action takes). The ladder the Scrub and Separate read is the
 * mounted rungs of one recipe, and Separate judges a mounted ladder by the
 * very rule the search judges a rung by. Each tool walked by a person in an
 * engine: `browser/compute-gestures.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { gestureOptions } from '../assets/js/app/compute/methods/define-method.js';
import { CUT, CUT_BAND_PX, CUT_CLEAN_SHARE, CUT_LADDER, CUT_REFINE_RUNGS, majorityCode } from '../assets/js/app/compute/ui/gestures/cut.js';
import { JOIN } from '../assets/js/app/compute/ui/gestures/join.js';
import { createSeparate, lowestSeparating, regionsApart, sideLabels } from '../assets/js/app/compute/ui/gestures/separate.js';
import { mountedLadder } from '../assets/js/app/compute/ui/gestures/scrub.js';
import { NEXT } from '../assets/js/app/compute/ui/gestures/words.js';
import { ProjectedCells, prepareInSlices } from '../assets/js/rendering/selection-gesture-queries.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { LEIDEN } from '../assets/js/numerics/programs/leiden.js';
import { LEIDEN_SEARCH, splitsCleanly } from '../assets/js/numerics/programs/leiden-search.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const LEIDEN_METHOD = methodOf('leiden');
const OPTIONS = gestureOptions(LEIDEN_METHOD);
/** A cell of no category, as an 8-bit code column marks it. */
const MISSING = 255;
const PANE = { vpOffsetX: 0, vpOffsetY: 0, vpWidth: 400, vpHeight: 300, visibleOffsetX: 0, visibleOffsetY: 0, visibleWidth: 400, visibleHeight: 300 };

/**
 * A pane of 400 × 300 px under an identity camera: cluster A (code 0) a grid
 * of 10 × 10 cells at x 60 … 150, y 100 … 190 every 10 px; cluster B (code 1)
 * the same at x 250 … 340; three cells of no category at x 200.
 */
function plantedPane() {
  const places = [];
  const codes = [];
  for (const [code, left] of [[0, 60], [1, 250]]) {
    for (let row = 0; row < 10; row++) {
      for (let column = 0; column < 10; column++) {
        places.push([left + column * 10, 100 + row * 10]);
        codes.push(code);
      }
    }
  }
  for (const y of [120, 150, 180]) {
    places.push([200, y]);
    codes.push(MISSING);
  }
  // Pane-local (x, y) under the identity camera: x = (px + 1) · 200, y = (1 − py) · 150.
  const positions = Float32Array.from(places.flatMap(([x, y]) => [x / 200 - 1, 1 - y / 150]));
  const identity = new Float32Array(16);
  identity[0] = identity[5] = identity[10] = identity[15] = 1;
  return {
    places,
    labeling: { name: 'cell_type', runKey: 'cell_type', codes: Uint8Array.from(codes), missing: MISSING, categories: ['Alpha', 'Beta'] },
    projected: () => new ProjectedCells({ positions, dimensionLevel: 2, transparency: new Uint8Array(places.length).fill(255), mvpMatrix: identity, viewport: PANE }),
  };
}

/** A stroke drawn in the planted pane through `points` ([x, y] canvas pixels). */
function strokeOf(pane, mode, points, viewId = 'live') {
  return { mode, viewId, points: points.map(([x, y]) => ({ x, y })), projected: pane.projected() };
}

/** The drawing mode's context, faked: what it is asked is kept in `asked`. */
function contextOf(pane, { found = 0.6, results = [], rungCodes = {}, labeling = pane.labeling, draft = {} } = {}) {
  const asked = { searches: [], said: [] };
  return {
    asked,
    method: LEIDEN_METHOD,
    options: OPTIONS,
    signal: new AbortController().signal,
    draft: () => ({ ...LEIDEN_METHOD.options.defaults(), show: true, ...draft }),
    labelingOf: () => labeling,
    coloredKey: () => null,
    results: () => results,
    rungCodes: async key => rungCodes[key],
    say: said => { asked.said.push(said.line); },
    search: async (params, searched) => {
      asked.searches.push({ params, ...searched, sides: { left: Array.from(searched.sides.left), right: Array.from(searched.sides.right) } });
      return { found, rungs: [] };
    },
  };
}

/** The cells of the planted pane at `predicate` of their place, ascending. */
const cellsWhere = (pane, predicate) => pane.places.flatMap(([x, y], cell) => (predicate(x, y, pane.labeling.codes[cell]) ? [cell] : []));

test('a cut across a cluster searches that cluster alone between the two sides of its band, and records the restricted run at the resolution found', async () => {
  const pane = plantedPane();
  const ctx = contextOf(pane, { found: 0.75, draft: { n_iterations: 3, random_state: 7 } });
  // Down through cluster A at x = 105: its band holds A's columns within CUT_BAND_PX of the line, those left of it
  // on one side and those right of it on the other (its edge inclusive); B's cells lie outside it.
  const answer = await CUT.stroke(strokeOf(pane, 'line', [[105, 80], [105, 220]]), ctx);
  assert.equal(ctx.asked.searches.length, 1);
  const [search] = ctx.asked.searches;
  assert.deepEqual({ ladder: search.ladder, refine: search.refine, share: search.share }, { ladder: CUT_LADDER, refine: CUT_REFINE_RUNGS, share: CUT_CLEAN_SHARE });
  const sideA = cellsWhere(pane, (x, y, code) => code === 0 && x < 105 && 105 - x <= CUT_BAND_PX);
  const sideB = cellsWhere(pane, (x, y, code) => code === 0 && x > 105 && x - 105 <= CUT_BAND_PX);
  assert.ok(sideA.length > 0 && sideB.length > 0 && sideA.length + sideB.length < 100, 'the band holds part of A on each side');
  assert.deepEqual([search.sides.left, search.sides.right].sort((a, b) => a[0] - b[0]), [sideA, sideB]);
  assert.deepEqual(search.params.restrict_to, { field: 'cell_type', categories: ['Alpha'] });
  assert.deepEqual(answer.step.type, 'compute.leiden');
  assert.deepEqual(answer.step.params, {
    ...LEIDEN_METHOD.options.defaults(), n_iterations: 3, random_state: 7,
    restrict_to: { field: 'cell_type', categories: ['Alpha'] }, resolution: 0.75, resolutions: null, key_added: null, if_exists: 'replace', show: true,
  });
  assert.equal(answer.step.view, 'live', 'shown in the pane the line was drawn in');
  const done = answer.done({ name: 'leiden_R', clusters: 3 });
  assert.equal(done.reason, 'split');
  assert.ok(done.line.includes('0.75') && ['Alpha', 'leiden_R', '3'].every(fact => done.detail.includes(fact)), JSON.stringify(done));

  // No clean split: the line says so, no step.
  const none = await CUT.stroke(strokeOf(pane, 'line', [[105, 80], [105, 220]]), contextOf(pane, { found: null }));
  assert.equal(none.step, undefined);
  assert.equal(none.say.reason, 'none-found');
  assert.ok(none.say.detail.includes('Alpha'), none.say.detail);
});

test('a cut that misses records nothing and searches nothing: no cell in its band, a cluster on one side only, a view colored by no labeling, a labeling made in the app', async () => {
  const pane = plantedPane();
  for (const [what, points, reason] of [
    ['across empty space', [[200, 0], [200, 60]], 'no-cluster'],
    // Along A's left edge: its band holds the column at 60, all on one side.
    ['along a cluster\'s edge', [[40, 80], [40, 220]], 'one-side'],
  ]) {
    const ctx = contextOf(pane);
    const answer = await CUT.stroke(strokeOf(pane, 'line', points), ctx);
    assert.equal(answer.step, undefined, what);
    assert.equal(answer.say.reason, reason, what);
    assert.equal(ctx.asked.searches.length, 0, what);
  }
  const uncolored = await CUT.stroke(strokeOf(pane, 'line', [[105, 80], [105, 220]]), contextOf(pane, { labeling: null }));
  assert.equal(uncolored.say.reason, 'no-labeling');
  const made = await CUT.stroke(strokeOf(pane, 'line', [[105, 80], [105, 220]]), contextOf(pane, { labeling: { ...pane.labeling, runKey: null } }));
  assert.equal(made.say.reason, 'not-refinable');
  assert.ok(made.say.detail.includes('cell_type'), made.say.detail);
  assert.equal(made.step, undefined);
});

test('the cluster of a band is the category most of its cells hold, the smaller code of two as many, a cell of no category counting for none', () => {
  const labeling = { codes: Uint8Array.of(2, 2, 1, 1, MISSING, MISSING, MISSING), missing: MISSING };
  assert.equal(majorityCode(labeling, [0, 1], [2, 3, 4, 5, 6]), 1);
  assert.equal(majorityCode(labeling, [0, 1, 2]), 2);
  assert.equal(majorityCode(labeling, [4, 5]), null);
  assert.equal(majorityCode(labeling, []), null);
});

test('a join merges the cluster its line starts in into the one it ends in; both ends in one, or an end on no cell, records nothing', async () => {
  const pane = plantedPane();
  const joined = await JOIN.stroke(strokeOf(pane, 'line', [[105, 145], [200, 160], [295, 145]]), contextOf(pane));
  assert.deepEqual(joined.step, { type: 'category.merge', params: { field: { source: 'obs', key: 'cell_type' }, category: 'Alpha', into: 'Beta' }, view: 'live' });
  const done = joined.done({ merged: 'merged Alpha + Beta' });
  assert.equal(done.reason, 'joined');
  assert.ok(['Alpha', 'Beta', 'cell_type', 'merged Alpha + Beta'].every(fact => done.detail.includes(fact)), done.detail);
  const same = await JOIN.stroke(strokeOf(pane, 'line', [[70, 110], [140, 180]]), contextOf(pane));
  assert.equal(same.step, undefined);
  assert.equal(same.say.reason, 'same-cluster');
  const off = await JOIN.stroke(strokeOf(pane, 'line', [[105, 145], [220, 20]]), contextOf(pane));
  assert.equal(off.step, undefined);
  assert.equal(off.say.reason, 'off-cluster');
});

/** A rectangle drawn as a region, corner to corner. */
const rectangle = (left, top, right, bottom) => [[left, top], [right, top], [right, bottom], [left, bottom], [left, top + 1]];

test('separating two regions with no ladder computed searches every cell at the sweep\'s ladder between the cells only one region holds, and records the run at the resolution found', async () => {
  const pane = plantedPane();
  const separate = createSeparate();
  const ctx = contextOf(pane, { found: 0.4 });
  assert.equal(separate.next(), NEXT.separate);
  // Around A's columns at 60 … 120, then around B's and A's column at 120 (held by both, so by neither).
  const first = await separate.stroke(strokeOf(pane, 'region', rectangle(55, 95, 125, 195)), ctx);
  assert.equal(first.say, NEXT.secondRegion);
  assert.ok(first.keep !== undefined && first.keep !== null, 'the first region stays drawn');
  assert.equal(ctx.asked.searches.length, 0);
  const elsewhere = await separate.stroke(strokeOf(pane, 'region', rectangle(245, 95, 345, 195), 'snapshot-1'), ctx);
  assert.equal(elsewhere.say.reason, 'other-view');
  const second = await separate.stroke(strokeOf(pane, 'region', rectangle(115, 95, 345, 195)), ctx);
  const [search] = ctx.asked.searches;
  assert.deepEqual({ ladder: search.ladder, refine: search.refine, share: search.share }, { ladder: OPTIONS.ladder, refine: 0, share: CUT_CLEAN_SHARE });
  assert.deepEqual(search.sides.left, cellsWhere(pane, (x, y, code) => code === 0 && x <= 110));
  // A's columns at 130 … 150, the cells of no category and all of B: the column at 120 is in both.
  assert.deepEqual(search.sides.right, cellsWhere(pane, x => x >= 130));
  assert.equal(search.params.restrict_to, null);
  assert.deepEqual(second.step.params, { ...LEIDEN_METHOD.options.defaults(), show: true, restrict_to: null, resolutions: null, resolution: 0.4, key_added: null, if_exists: 'replace' });
  assert.equal(second.keep, null, 'the first region is let go');
  assert.equal(separate.next(), NEXT.separate, 'and the tool starts again');

  // A region around no cell, or two regions that hold only each other's cells, record nothing.
  const empty = await separate.stroke(strokeOf(pane, 'region', rectangle(5, 5, 40, 40)), ctx);
  assert.equal(empty.say.reason, 'empty-region');
  await separate.stroke(strokeOf(pane, 'region', rectangle(55, 95, 155, 195)), ctx);
  const same = await separate.stroke(strokeOf(pane, 'region', rectangle(55, 95, 155, 195)), ctx);
  assert.equal(same.say.reason, 'empty-region');
  assert.equal(same.step, undefined);
  assert.deepEqual(regionsApart([1, 2, 5, 9], [2, 3, 9, 10]), { left: Uint32Array.of(1, 5), right: Uint32Array.of(3, 10) });
});

/** A mounted Leiden result at `resolution` (restricted to `restrict` when given), its labels under `key`. */
function mountedRung(key, resolution, { restrict = null, graph = 'connectivities', clusters = 2 } = {}) {
  return {
    id: `id-${key}`,
    method: 'leiden',
    asked: { type: 'compute.leiden', v: 1, params: {} },
    recipe: { method: 'leiden', params: { resolution, restrict_to: restrict, n_iterations: 2, random_state: 0 }, inputs: { graph }, keys: { labels: key } },
    elements: [{ slot: 'obs', key, modality: null, role: 'final', structure: 'obs.labels', digest: key, about: null }, { slot: 'uns', key, modality: null, role: 'final', structure: 'uns.record', digest: key, about: null }],
    summary: { clusters },
  };
}

test('the ladder a view reads is the mounted rungs of one recipe: of the rung it is colored by, else the newest; a refinement, a lone result and another method are no ladder', () => {
  const older = [mountedRung('leiden_r0.1', 0.1, { graph: 'other' }), mountedRung('leiden_r0.5', 0.5, { graph: 'other' })];
  const newer = [mountedRung('leiden_r0.2', 0.2), mountedRung('leiden', 1, { clusters: 9 }), mountedRung('leiden_r0.4', 0.4)];
  const refined = mountedRung('leiden_R', 0.3, { restrict: { field: 'cell_type', categories: ['Alpha'] } });
  const results = [...older, ...newer, refined];
  const keys = ladder => ladder.map(rung => rung.key);
  assert.deepEqual(keys(mountedLadder(results, LEIDEN_METHOD, OPTIONS, null)), ['leiden_r0.2', 'leiden_r0.4', 'leiden'], 'the newest, ascending');
  assert.deepEqual(keys(mountedLadder(results, LEIDEN_METHOD, OPTIONS, 'leiden_r0.5')), ['leiden_r0.1', 'leiden_r0.5'], 'the one the view shows a rung of');
  assert.deepEqual(keys(mountedLadder(results, LEIDEN_METHOD, OPTIONS, 'leiden_R')), ['leiden_r0.2', 'leiden_r0.4', 'leiden'], 'a refinement is no rung');
  assert.deepEqual(mountedLadder(results, LEIDEN_METHOD, OPTIONS, null).at(-1), { value: 1, key: 'leiden', clusters: 9, id: 'id-leiden' });
  assert.equal(mountedLadder([newer[0], refined], LEIDEN_METHOD, OPTIONS, null), null, 'one rung is no ladder');
  assert.equal(mountedLadder(results.map(result => ({ ...result, method: 'umap' })), LEIDEN_METHOD, OPTIONS, null), null);
});

test('separating two regions over a mounted ladder colors the view by its lowest rung that separates them cleanly, and says so where none does', async () => {
  const pane = plantedPane();
  const n = pane.places.length;
  // 0.2: one cluster; 0.4: A and B apart; 1: every row of ten a cluster of its own.
  const rungCodes = {
    'leiden_r0.2': { codes: new Uint8Array(n), missing: MISSING },
    'leiden_r0.4': { codes: Uint8Array.from(pane.labeling.codes), missing: MISSING },
    leiden: { codes: Uint8Array.from({ length: n }, (_, cell) => Math.floor(cell / 10) % 255), missing: MISSING },
  };
  const results = [mountedRung('leiden_r0.2', 0.2), mountedRung('leiden', 1), mountedRung('leiden_r0.4', 0.4)];
  const separate = createSeparate();
  const ctx = contextOf(pane, { results, rungCodes });
  await separate.stroke(strokeOf(pane, 'region', rectangle(55, 95, 155, 195)), ctx);
  const answer = await separate.stroke(strokeOf(pane, 'region', rectangle(245, 95, 345, 195)), ctx);
  assert.equal(ctx.asked.searches.length, 0, 'a ladder computed is read, not searched');
  assert.deepEqual(answer.step, { type: 'color.by', params: { field: { source: 'obs', key: 'leiden_r0.4' } }, view: 'live', value: 0.4 });
  const done = answer.done();
  assert.equal(done.reason, 'colored');
  assert.ok(done.line.includes('0.4') && done.detail.includes('leiden_r0.4'), JSON.stringify(done));

  // Regions inside one cluster at every rung: no rung separates them.
  await separate.stroke(strokeOf(pane, 'region', rectangle(55, 95, 95, 195)), ctx);
  const none = await separate.stroke(strokeOf(pane, 'region', rectangle(115, 95, 155, 135)), contextOf(pane, { results, rungCodes: { ...rungCodes, leiden: rungCodes['leiden_r0.2'] } }));
  assert.equal(none.step, undefined);
  assert.equal(none.say.reason, 'no-rung');
  assert.ok(none.say.detail.includes('0.2'), 'the ladder\'s lowest rung is named');
});

test('a mounted ladder is judged by the search\'s own rule: for each rung, splitsCleanly on its labels answers what the search reports of that rung computed', () => {
  const rng = makeStream(11);
  const graph = exampleGraph(rng, { n: 240, groups: 4, degree: 6 });
  const none = { selfWeight: new Float32Array(0), subset: new Int32Array(0) };
  // Sides: the first 30 vertices of groups 0 and 2 (vertex % 4), and a mixed pair.
  const sideOf = group => Array.from({ length: 240 }, (_, vertex) => vertex).filter(vertex => vertex % 4 === group).slice(0, 30);
  /** How often each answer was given: the rule is held where it splits and where it does not. */
  const seen = { true: 0, false: 0 };
  for (const [left, right] of [[sideOf(0), sideOf(2)], [sideOf(1), [...sideOf(1).slice(0, 10), ...sideOf(3).slice(0, 5)]]]) {
    const ladder = [0.05, 0.3, 1, 3];
    const { summary } = runInline(LEIDEN_SEARCH, {
      params: { ladder, refine: 0, share: CUT_CLEAN_SHARE, iterations: 2, randomness: 0.01, seed: 0, subset: false },
      inputs: { ...graph, ...none, left: Int32Array.from(left), right: Int32Array.from(right) },
    });
    const { outputs } = runInline(LEIDEN, { params: { resolutions: ladder, iterations: 2, randomness: 0.01, seed: 0, subset: false }, inputs: { ...graph, ...none } });
    ladder.forEach((resolution, at) => {
      const labels = outputs.labels.subarray(at * 240, (at + 1) * 240);
      // As a page holds a rung: codes with no category where the program says −1.
      const rung = { codes: Uint16Array.from(labels, label => (label < 0 ? 65535 : label)), missing: 65535 };
      const judged = splitsCleanly(sideLabels(rung, left), sideLabels(rung, right), CUT_CLEAN_SHARE);
      assert.equal(judged, summary[`clean${at}`] === 1, `resolution ${resolution}`);
      seen[String(judged)] += 1;
    });
    const first = ladder.findIndex((_, at) => summary[`clean${at}`] === 1);
    const rungs = ladder.map((value, at) => ({ value, codes: Uint16Array.from(outputs.labels.subarray(at * 240, (at + 1) * 240), label => (label < 0 ? 65535 : label)), missing: 65535 }));
    assert.equal(lowestSeparating(rungs, { left, right }, CUT_CLEAN_SHARE)?.value ?? null, first < 0 ? null : ladder[first]);
  }
  assert.ok(seen.true > 0 && seen.false > 0, JSON.stringify(seen));
});

test('a stroke\'s projection is read in slices before a tool reads it', async () => {
  const pane = plantedPane();
  const stroke = strokeOf(pane, 'line', [[105, 145], [295, 145]]);
  assert.equal(stroke.projected.ready, false);
  await JOIN.stroke(stroke, contextOf(pane));
  assert.equal(stroke.projected.ready, true);
  await prepareInSlices(stroke.projected);
});
