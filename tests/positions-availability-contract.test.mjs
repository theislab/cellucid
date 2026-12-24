/**
 * One availability rule for everything that needs the cells' positions
 * (`app/dataset/positions-availability.js`): with no dataset open the way on is to
 * open one, with cells and no layout it is to compute an embedding, and the
 * two are never mixed.
 *
 * The rule is checked over every combination of its two facts, then each part
 * the coordinator tells the positions (`ui-coordinator.js` `publishPositions`)
 * is mounted and told each state in turn: every one says the rule's words for
 * its purpose, and goes back on when the positions are shown; the empty view
 * shows exactly in the "no embedding" state. A new part that needs positions
 * is one more row of `PARTS`. Keep view is `view-controls-owner-derivation-contract`;
 * every control and action in a browser, figure export included, is one list
 * (`browser/helpers/positions.mjs`) walked with no dataset
 * (`empty-dataset-state.spec`) and with no embedding (`layout-view-formats.spec`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  POSITIONS,
  positionsOf,
  positionsRefusal,
  positionsUnavailableReason,
  requirePositions,
} from '../assets/js/app/dataset/positions-availability.js';
import { noDatasetOpenTo, openADatasetTo } from '../assets/js/words/no-dataset.js';
import { MAKE_ONE, NO_EMBEDDING_ON, NO_EMBEDDING_YET, noEmbeddingTo, showStored } from '../assets/js/app/compute/no-embedding.js';
import { initEmptyView } from '../assets/js/app/ui/modules/empty-view.js';
import { initHighlightModeUI } from '../assets/js/app/ui/modules/highlight/mode-ui.js';
import { createHighlightSelectionState } from '../assets/js/app/ui/modules/highlight/selection-state.js';
import { createSelectModeDom } from './helpers/select-mode-dom.mjs';
import { destroyMounted, installModuleEnvironment, mountCinematicCamera } from './helpers/cinematic-camera-harness.mjs';
import { getActions } from '../assets/js/app/actions/index.js';

const PURPOSES = ['keep views', 'export a figure', 'select cells on the plot', 'save a camera position'];

test('the rule: no cells is "no dataset" whatever the layout, cells without a layout "no embedding", else shown', () => {
  assert.deepEqual(POSITIONS, ['no-dataset', 'no-embedding', 'shown']);
  assert.equal(positionsOf({ cells: false, layout: false }), 'no-dataset');
  assert.equal(positionsOf({ cells: false, layout: true }), 'no-dataset');
  assert.equal(positionsOf({ cells: true, layout: false }), 'no-embedding');
  assert.equal(positionsOf({ cells: true, layout: true }), 'shown');
  for (const facts of [{ cells: 1, layout: true }, { cells: true }, { cells: true, layout: null }]) {
    assert.throws(() => positionsOf(/** @type {any} */ (facts)), TypeError);
  }
  for (const value of ['none', '', null, undefined, true]) {
    assert.throws(() => requirePositions(value), TypeError);
    assert.throws(() => positionsUnavailableReason(/** @type {any} */ (value), 'keep views'), TypeError);
    assert.throws(() => positionsRefusal(/** @type {any} */ (value), 'keep views'), TypeError);
  }
});

test('each state has its own words and its own way on, and the two are never mixed', () => {
  for (const purpose of PURPOSES) {
    assert.equal(positionsUnavailableReason('no-dataset', purpose), openADatasetTo(purpose));
    assert.equal(positionsRefusal('no-dataset', purpose), noDatasetOpenTo(purpose));
    assert.equal(positionsUnavailableReason('no-embedding', purpose), noEmbeddingTo(purpose));
    assert.equal(positionsRefusal('no-embedding', purpose), noEmbeddingTo(purpose));
    assert.equal(positionsUnavailableReason('shown', purpose), null);
    assert.equal(positionsRefusal('shown', purpose), null);
    for (const words of [openADatasetTo(purpose), noDatasetOpenTo(purpose)]) assert.doesNotMatch(words, /embedding/i);
    assert.doesNotMatch(noEmbeddingTo(purpose), /dataset/i);
  }
});

/* ------------------------------------------------------------------ *
 * The parts, mounted on stubs, each with what it shows of the state. *
 * ------------------------------------------------------------------ */

function createModeButton(mode, pressed) {
  const attributes = new Map([['aria-pressed', pressed ? 'true' : 'false']]);
  return {
    dataset: { mode },
    addEventListener() {},
    getAttribute: name => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, String(value)),
  };
}

/** The Select mode switches of the Highlighting panel and the selection bar. */
function mountSelectMode(t) {
  const previousDocument = globalThis.document;
  globalThis.document = { addEventListener() {}, removeEventListener() {}, getElementById: () => null };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const selectModes = [];
  const dom = {
    ...createSelectModeDom(),
    modeButtons: ['annotation', 'knn', 'proximity', 'lasso', 'box'].map((mode, index) => createModeButton(mode, index === 0)),
    modeDescription: { textContent: '', style: {}, parentElement: { appendChild() {}, querySelector: () => null } },
  };
  const noSelection = Object.freeze({ inProgress: false, stepCount: 0, candidateCount: 0, candidates: new Uint32Array(0) });
  const modeUi = initHighlightModeUI({
    state: { pointCount: 8 },
    viewer: {
      cancelAnnotationSelection() {}, cancelKnnSelection() {}, cancelProximitySelection() {}, cancelLassoSelection() {},
      cancelUnifiedSelection() {},
      getUnifiedSelectionState: () => noSelection,
      restoreUnifiedState() {},
      setKnnEnabled() {}, setLassoEnabled() {}, setLassoShape() {}, setProximityEnabled() {},
      setSelectMode: mode => selectModes.push(mode.enabled),
    },
    dom,
    selectionState: createHighlightSelectionState(),
    modeHandlers: {
      restoreAnnotationSelection() {}, restoreKnnSelection() {}, restoreProximitySelection() {}, restoreLassoSelection() {},
      restoreBoxSelection() {},
    },
  });
  t.after(() => modeUi.destroy());
  // Turned on first: a state without positions must leave it, as releasing Alt would.
  dom.selectModeSwitches[0].click();
  assert.equal(selectModes.at(-1), true);
  return {
    setPositions: modeUi.setPositions,
    /** Each switch: off with the reason, or on; and whether Select mode was left. */
    shown: () => ({
      controls: dom.selectModeSwitches.map(control => ({ disabled: control.disabled === true, title: control.disabled ? control.title : null })),
      selectModeOn: dom.selectModeSwitches[0].getAttribute('aria-checked') === 'true',
    }),
    turnOn: () => dom.selectModeSwitches[0].click(),
  };
}

/** The Camera Path panel: Save position, and its two actions. */
function mountCameraPath(t) {
  const environment = installModuleEnvironment();
  t.after(() => {
    destroyMounted();
    environment.restore();
  });
  const { camera, dom } = mountCinematicCamera();
  return {
    setPositions: camera.setPositions,
    shown: () => ({ controls: [{ disabled: dom.saveBtn.disabled, title: dom.saveBtn.disabled ? dom.saveBtn.title : null }] }),
    refusals: async () => {
      const out = [];
      for (const type of ['camera-path.keyframe.add', 'camera-path.play']) {
        try {
          await getActions().dispatch(type, {});
          out.push(null);
        } catch (error) {
          out.push({ code: error.code, message: error.message });
        }
      }
      return out;
    },
  };
}

const PARTS = [
  {
    name: 'Select mode',
    mount: mountSelectMode,
    controls: 2,
    purpose: 'select cells on the plot',
  },
  {
    name: 'the camera path',
    mount: mountCameraPath,
    controls: 1,
    purpose: 'save a camera position',
    refusals: ['save a camera position', 'play a camera path'],
  },
];

for (const part of PARTS) {
  test(`${part.name} says the rule's words in each state, and is on again once the positions are shown`, async t => {
    const mounted = part.mount(t);
    for (const [positions, words, refusalWords] of [
      ['no-dataset', openADatasetTo, noDatasetOpenTo],
      ['no-embedding', noEmbeddingTo, noEmbeddingTo],
      ['shown', null, null],
    ]) {
      mounted.setPositions(positions);
      const shown = mounted.shown();
      assert.deepEqual(
        shown.controls,
        Array.from({ length: part.controls }, () => ({ disabled: words !== null, title: words === null ? null : words(part.purpose) })),
        `${part.name}, ${positions}`
      );
      if ('selectModeOn' in shown && words !== null) assert.equal(shown.selectModeOn, false, `${positions} leaves Select mode`);
      if (part.refusals !== undefined && refusalWords !== null) {
        assert.deepEqual(
          await mounted.refusals(),
          part.refusals.map(purpose => ({ code: 'no-positions', message: refusalWords(purpose) })),
          `${part.name} refuses its actions, ${positions}`
        );
      }
    }
    if (mounted.turnOn !== undefined) {
      mounted.turnOn();
      assert.equal(mounted.shown().selectModeOn, true, 'Select mode can be turned on once the positions are shown');
    }
    assert.throws(() => mounted.setPositions('nothing'), TypeError);
  });
}

test('the empty view shows exactly while the positions are "no embedding", in its module\'s words, and offers the embedding the file stores', async t => {
  const hadElement = 'HTMLElement' in globalThis;
  const previousElement = globalThis.HTMLElement;
  class FakeElement {
    constructor() {
      this.hidden = true;
      this.textContent = '';
      this.attributes = new Map();
      this.style = { setProperty() {} };
      this.listeners = {};
      this.focused = 0;
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    focus() { this.focused += 1; }
  }
  globalThis.HTMLElement = FakeElement;
  t.after(() => {
    if (hadElement) globalThis.HTMLElement = previousElement;
    else delete globalThis.HTMLElement;
  });
  const dom = Object.fromEntries(['root', 'text', 'stored', 'show', 'showWords', 'compute', 'notes', 'canvas'].map(name => [name, new FakeElement()]));
  let notesAsked = 0;
  let stored = null;
  const emptyView = initEmptyView({
    viewer: { onPresentedLayoutChange: () => () => {}, getPresentedLayout: () => null },
    state: { getStoredEmbeddingToShow: () => stored },
    dom,
    getAdapter: () => ({ noEmbeddingNotes: () => { notesAsked += 1; return { hint: 'Open the outs/ folder.', detail: null }; } }),
  });
  t.after(() => emptyView.destroy());
  // The markup holds no words: the module says them.
  assert.equal(dom.compute.textContent, MAKE_ONE);
  for (const [positions, shown] of [['no-dataset', false], ['no-embedding', true], ['shown', false], ['no-embedding', true], ['no-dataset', false]]) {
    emptyView.setPositions(positions);
    assert.equal(emptyView.isShown(), shown, positions);
    if (shown) assert.deepEqual([dom.text.textContent, dom.stored.hidden], [NO_EMBEDDING_YET, true]);
    assert.equal(dom.canvas.attributes.get('aria-label'), shown ? `View 1: ${NO_EMBEDDING_YET.toLowerCase()}` : 'Single-cell embedding plot', positions);
  }
  // The notes are the dataset's, written each time the view is shown (another file with no embedding has others).
  assert.equal(notesAsked, 2);
  assert.equal(dom.notes.textContent, 'Open the outs/ folder.');
  assert.throws(() => emptyView.setPositions('nothing'), TypeError);

  // A file that stores one nothing turned on: the line offers it, and its button is the data mapping's own change.
  stored = { key: 'coords', columns: [0, 1] };
  emptyView.setPositions('no-embedding');
  assert.deepEqual([dom.text.textContent, dom.stored.hidden, dom.showWords.textContent], [NO_EMBEDDING_ON, false, showStored('coords')]);
  const asked = [];
  t.after(getActions().provide('mapping.set', params => {
    asked.push(params);
    emptyView.setPositions('shown');
    return {};
  }));
  dom.show.listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(asked, [{ embeddings: { enabled: [stored], defaults: { '1d': null, '2d': stored, '3d': null } } }]);
  assert.equal(dom.canvas.focused, 1);
});
