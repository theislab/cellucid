/**
 * The one shortcut table (`assets/js/app/ui/onboarding/shortcut-table.js`)
 * against every key the app answers.
 *
 * The Keyboard shortcuts panel and the docs page are drawn from the table and
 * the page's key listener answers from it, so a panel written by hand beside
 * five separate key listeners, held together by a test reading both, cannot
 * miss Ctrl+Y, the History list's keys or the keys that move a panel, a page
 * or a category. These tests pin the rest: every key a page-wide listener or a keyed widget answers is a
 * row, every row is served, and the docs page is what the table writes.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  SHORTCUT_COMMANDS, SHORTCUT_GROUPS, SHORTCUT_PRESSES, renderShortcutPanel, shortcutGroup, shortcutKeysText,
} from '../assets/js/app/ui/onboarding/shortcut-table.js';
import { NAVIGATION_KEY_CODES, NAVIGATION_KEYS, NAVIGATION_KEY_MODES } from '../assets/js/rendering/navigation-keys.js';
import { MOVE_KEYS } from '../assets/js/app/ui/keyboard-move.js';
import { historyKeyOf } from '../assets/js/app/ui/modules/state/keyboard.js';
import { renderShortcutReference, shortcutReferencePath } from '../scripts/generate-shortcut-reference.mjs';
import { skipAbsentSibling } from '../scripts/shared-files.mjs';
import { parsePage } from './helpers/parsed-page.mjs';
import { sourceFiles } from './helpers/source-files.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

const ROOT = new URL('../', import.meta.url);
const read = relative => readFile(new URL(relative, ROOT), 'utf8');

// The page as served: its Keyboard shortcuts panel is drawn into its lists.
const servedPage = parsePage(await read('index.html'));

const rows = SHORTCUT_GROUPS.flatMap(group => group.rows.map(row => ({ ...row, group: group.id })));
const rowsSaying = pattern => rows.filter(row => pattern.test(row.label));
const comboKeys = row => row.combos.map(combo => combo.keys);

const sources = new Map();
for (const file of sourceFiles('assets/js')) sources.set(file.relative, await readFile(file.path, 'utf8'));

// ---------------------------------------------------------------------------
// The table drives the panel and the page's key listener
// ---------------------------------------------------------------------------

test('every group has its list in the panel, and the panel is drawn from the table', () => {
  for (const group of SHORTCUT_GROUPS) {
    assert.notEqual(servedPage.querySelector(`[data-info-tip="shortcuts-${group.id}"]`), null, `${group.id} has its (i)`);
  }
  assert.deepEqual(servedPage.querySelectorAll('.shortcut-item'), [], 'no row is served written by hand');

  // Drawn into the served page's lists (a stand-in each): one item per row, the keys as <kbd>.
  const lists = new Map();
  const make = tag => {
    const node = { tagName: tag.toUpperCase(), children: [], className: '', textContent: '', title: '' };
    node.append = (...parts) => node.children.push(...parts);
    node.querySelectorAll = () => [];
    return node;
  };
  const ownerDocument = {
    createElement: make,
    querySelector: selector => {
      const list = servedPage.querySelector(selector);
      if (list === null) return null;
      const id = list.dataset.shortcutGroup;
      if (!lists.has(id)) lists.set(id, make('div'));
      return lists.get(id);
    },
  };
  renderShortcutPanel(ownerDocument);
  for (const group of SHORTCUT_GROUPS) {
    assert.ok(lists.has(group.id), `the panel has a list for ${group.id}`);
    const items = lists.get(group.id).children;
    assert.equal(items.length, group.rows.length, group.id);
    items.forEach((item, index) => {
      const [desc, keys] = item.children;
      assert.equal(desc.textContent, group.rows[index].label);
      const shown = keys.children.map(part => (typeof part === 'string' ? part : `<${part.textContent}>`)).join('');
      const { combos } = group.rows[index];
      const spaced = combos.length > 1 && combos.some(combo => combo.keys.length > 1 || combo.gesture !== undefined);
      const expected = combos
        .map(combo => combo.keys.map(key => `<${key}>`).join('+') + (combo.gesture === undefined ? '' : `+${combo.gesture}`))
        .join(spaced ? ' / ' : '');
      assert.equal(shown, expected, `${group.rows[index].label}`);
    });
  }
});

test('every key press the table binds runs a command one module provides', () => {
  assert.ok(SHORTCUT_PRESSES.size >= 12);
  for (const command of SHORTCUT_COMMANDS) {
    const providers = [...sources].filter(([, source]) => source.includes(`provideShortcut('${command}'`)).map(([file]) => file);
    assert.equal(providers.length, 1, `${command} is provided by ${providers.join(', ') || 'no module'}`);
  }
  for (const [file, source] of sources) {
    for (const [, command] of source.matchAll(/provideShortcut\('([^']+)'/g)) {
      assert.ok(SHORTCUT_COMMANDS.has(command), `${file} provides "${command}", which no key of the table runs`);
    }
  }
});

test('every page-wide key listener serves rows of the table, or is a widget\'s own', () => {
  // A listener on the document or the window answers keys wherever focus
  // is: each is one of these, and a new one fails here until its keys are
  // rows of the table (or it is shown to be no shortcut).
  const PAGE_WIDE = Object.freeze({
    'app/ui/onboarding/keyboard-shortcuts.js': 'the table\'s key presses',
    'app/ui/modules/state/keyboard.js': 'General: undo and redo',
    'app/ui/components/beside-dialog.js': 'General: Esc folds the messages opened over a dialog, wherever the focus is, before it closes the dialog',
    'app/ui/find/find-field.js': 'General: Ctrl K finds, wherever the focus is',
    'app/ui/modules/highlight/mode-ui.js': 'Selection: Esc cancels, then leaves Select mode',
    'app/ui/modules/state/tour.js': 'History list: Esc stops a tour, the arrow and Page keys step it',
    'rendering/viewer.js': 'the camera keys, Alt (selection), Esc (pointer) and the Box keys on the focused plot',
    'app/ui/components/info-popovers.js': 'an open (i) popover\'s own Escape and Tab',
    'app/ui/components/full-text-reveal.js': 'an open full-text popover\'s own Escape',
    'app/ui/core/press-guard.js': 'no shortcut: a held Enter or Space presses once',
    'app/ui/core/sidebar-anchor.js': 'no shortcut: a key press makes the focused control the sidebar\'s anchor',
    'app/ui/modules/cinematic-camera/transport-bar.js': 'no shortcut: Tab shows the camera path bar',
    'app/ui/modules/figure-page/sheet.js': 'a drag under way on the figure page: Esc gives it up',
  });
  const pageWide = /(?:document|documentRef|documentOwner|ownerDocument|doc|window|root)\??\.addEventListener\(\s*'key(?:down|up)'|listen\(\s*(?:document|documentOwner|ownerDocument|doc|window)\s*,\s*'key(?:down|up)'|addPageInputListenerWithCleanup\(window,\s*'key/;
  const found = [...sources].filter(([, source]) => pageWide.test(source)).map(([file]) => file).sort();
  assert.deepEqual(found, Object.keys(PAGE_WIDE).sort());
  assert.deepEqual(rowsSaying(/^stop a tour/i).map(comboKeys), [[['Esc']]]);
  assert.deepEqual(rowsSaying(/step of a tour/i).map(comboKeys), [[['→'], ['←']]]);
  assert.deepEqual(rowsSaying(/^fold the opened messages/i).map(comboKeys), [[['Esc']]]);
  assert.deepEqual(rowsSaying(/^find/i).map(comboKeys), [[['Ctrl', 'K']]]);
});

// ---------------------------------------------------------------------------
// The camera keys
// ---------------------------------------------------------------------------

/** The camera numbers a key or a drag moves. */
function pose(viewer) {
  const { orbit, freefly } = viewer.getCameraState();
  return [orbit.theta, orbit.phi, orbit.radius, ...orbit.target, ...freefly.position, freefly.yaw, freefly.pitch];
}
const distance = (from, to) => from.reduce((sum, value, index) => sum + Math.abs(to[index] - value), 0);

/** A viewer with cells in `mode`, after its first frames. */
async function cameraIn(t, mode) {
  const harness = await viewerInNode(t);
  harness.publishCells(500, 3);
  harness.viewer.setNavigationMode(mode);
  harness.viewer.start();
  for (let frame = 0; frame < 4; frame++) harness.frame(16);
  return harness;
}

const key = (harness, type, code) => harness.windowEvent(type, { code, key: code, timeStamp: harness.now(), target: null, preventDefault() {} });

/** How far holding `codes` together for a sixth of a second moves the camera, and lets it settle. */
async function heldMotion(t, mode, codes) {
  const harness = await cameraIn(t, mode);
  const before = pose(harness.viewer);
  for (const code of codes) key(harness, 'keydown', code);
  for (let frame = 0; frame < 10; frame++) harness.frame(1000 / 60);
  for (const code of codes) key(harness, 'keyup', code);
  for (let frame = 0; frame < 120; frame++) harness.frame(1000 / 60);
  return distance(before, pose(harness.viewer));
}

const MODES = ['orbit', 'planar', 'free'];

test('the viewer moves the camera by exactly the movements each mode is listed with, and by no other key', async t => {
  assert.deepEqual(
    Object.keys(NAVIGATION_KEY_MODES).filter(movement => NAVIGATION_KEY_MODES[movement].includes('orbit')),
    Object.keys(NAVIGATION_KEY_MODES).filter(movement => NAVIGATION_KEY_MODES[movement].includes('planar')),
  );
  for (const mode of MODES) {
    for (const [movement, codes] of Object.entries(NAVIGATION_KEYS)) {
      if (movement === 'faster') continue;
      for (const code of codes) {
        const moved = await heldMotion(t, mode, [code]);
        assert.equal(moved > 0, NAVIGATION_KEY_MODES[movement].includes(mode), `${mode}: ${code} (${movement}) moves the camera: ${moved}`);
      }
    }
    // Shift moves nothing alone, and speeds up a movement.
    for (const code of NAVIGATION_KEYS.faster) {
      assert.equal(await heldMotion(t, mode, [code]), 0, `${mode}: ${code} alone`);
      assert.ok(await heldMotion(t, mode, [code, 'KeyA']) > await heldMotion(t, mode, ['KeyA']), `${mode}: ${code} speeds A up`);
    }
    // Every other key of the keyboard moves nothing.
    const harness = await cameraIn(t, mode);
    const others = [
      ...Array.from({ length: 26 }, (_, index) => `Key${String.fromCharCode(65 + index)}`),
      ...Array.from({ length: 10 }, (_, index) => `Digit${index}`),
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'Home', 'End',
      'Comma', 'Period', 'Slash', 'Semicolon', 'Quote', 'Backquote', 'Backslash', 'Enter', 'Tab',
      'NumpadAdd', 'NumpadSubtract', 'ControlLeft', 'AltLeft', 'MetaLeft',
    ].filter(code => !NAVIGATION_KEY_CODES.has(code));
    for (const code of others) {
      const before = pose(harness.viewer);
      key(harness, 'keydown', code);
      for (let frame = 0; frame < 10; frame++) harness.frame(1000 / 60);
      key(harness, 'keyup', code);
      for (let frame = 0; frame < 30; frame++) harness.frame(1000 / 60);
      assert.equal(distance(before, pose(harness.viewer)), 0, `${mode}: ${code} moves no camera`);
    }
  }
});

test('Esc lets go of the free-fly camera\'s pointer lock', async t => {
  const harness = await cameraIn(t, 'free');
  key(harness, 'keydown', 'Escape');
  assert.equal(harness.pointerLockExits(), 0, 'with no lock held, Esc lets nothing go');
  // The browser gives the canvas the lock.
  globalThis.document.pointerLockElement = harness.canvas;
  harness.documentEvent('pointerlockchange');
  key(harness, 'keydown', 'Escape');
  assert.equal(harness.pointerLockExits(), 1, 'Esc lets the lock go');
  harness.documentEvent('pointerlockchange');
  key(harness, 'keydown', 'Escape');
  assert.equal(harness.pointerLockExits(), 1, 'let go, Esc has nothing more to let go');
});

const mouse = (type, x, y, extra = {}) => ({
  type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse',
  altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
  movementX: 0, movementY: 0, preventDefault() {}, stopPropagation() {}, ...extra,
});

/** A drag across the plot with `held`, and what it moved: the orbit's angle and its target. */
async function drag(t, held) {
  const harness = await cameraIn(t, 'orbit');
  const before = harness.viewer.getCameraState().orbit;
  harness.canvas.dispatchEvent(mouse('pointerdown', 200, 150, held));
  harness.canvas.dispatchEvent(mouse('mousedown', 200, 150, held));
  for (const x of [215, 235, 260]) {
    harness.windowEvent('mousemove', mouse('mousemove', x, 160, held));
    harness.frame(16);
  }
  harness.windowEvent('mouseup', mouse('mouseup', 260, 160, { ...held, buttons: 0 }));
  harness.frame(16);
  const after = harness.viewer.getCameraState().orbit;
  return { turned: Math.abs(after.theta - before.theta), panned: distance(before.target, after.target) };
}

test('every camera key is a row, under the group that names its modes', () => {
  const camera = rows.filter(row => row.movements !== undefined);
  const listedMovements = camera.flatMap(row => row.movements).sort();
  assert.deepEqual(listedMovements, Object.keys(NAVIGATION_KEYS).sort(), 'each movement once');
  for (const row of rowsSaying(/^zoom (in|out)$/i)) assert.notEqual(row.group, 'free-fly');
  const wasd = rows.find(row => shortcutKeysText(row) === 'W A S D');
  assert.equal(wasd.group, 'navigation');
  assert.match(wasd.label, /move/i, 'W A S D also move the free-fly camera');
  assert.deepEqual(comboKeys(rowsSaying(/^up \/ down$/i)[0]), [['E'], ['Q']]);
  assert.equal(rowsSaying(/release pointer/i)[0].group, 'free-fly');
});

// ---------------------------------------------------------------------------
// Undo and redo, selection
// ---------------------------------------------------------------------------

test('the undo and redo rows name every chord the history answers', () => {
  const press = (key, extra = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...extra });
  assert.equal(historyKeyOf(press('z', { ctrlKey: true }), false), 'undo');
  assert.equal(historyKeyOf(press('Z', { ctrlKey: true, shiftKey: true }), false), 'redo');
  assert.equal(historyKeyOf(press('y', { ctrlKey: true }), false), 'redo', 'Ctrl+Y off a Mac');
  assert.equal(historyKeyOf(press('y', { ctrlKey: true }), true), null, 'not on a Mac');
  assert.deepEqual(comboKeys(rowsSaying(/^undo/i)[0]), [['Ctrl', 'Z']]);
  assert.deepEqual(comboKeys(rowsSaying(/^redo$/i)[0]), [['Shift', 'Ctrl', 'Z'], ['Ctrl', 'Y']]);
});

test('the selection rows name the modifiers the one selection gate reads', async t => {
  // On the real viewer with the lasso on: a drag with Alt (and Shift or Ctrl
  // beside it) draws a lasso and leaves the camera; Shift alone, or the right
  // button, pans and selects nothing; a plain drag orbits.
  const lasso = async held => {
    const harness = await cameraIn(t, 'orbit');
    const steps = [];
    harness.viewer.setLassoEnabled(true);
    harness.viewer.setLassoStepCallback(step => steps.push(step));
    const before = pose(harness.viewer);
    harness.canvas.dispatchEvent(mouse('pointerdown', 40, 40, held));
    harness.canvas.dispatchEvent(mouse('mousedown', 40, 40, held));
    for (const [x, y] of [[360, 40], [360, 260], [40, 260], [40, 45]]) {
      harness.windowEvent('mousemove', mouse('mousemove', x, y, held));
      harness.frame(16);
    }
    harness.windowEvent('mouseup', mouse('mouseup', 40, 45, { ...held, buttons: 0 }));
    harness.frame(16);
    return { modes: steps.map(step => step.mode), moved: distance(before, pose(harness.viewer)) };
  };
  for (const [held, mode] of [[{ altKey: true }, 'intersect'], [{ altKey: true, shiftKey: true }, 'union'], [{ altKey: true, ctrlKey: true }, 'subtract']]) {
    const { modes, moved } = await lasso(held);
    assert.deepEqual(modes, [mode], JSON.stringify(held));
    assert.equal(moved, 0, `${JSON.stringify(held)}: a selection leaves the camera`);
  }
  for (const held of [{ shiftKey: true }, { button: 2, buttons: 2 }]) {
    assert.deepEqual((await lasso(held)).modes, [], `${JSON.stringify(held)} selects nothing`);
    const { turned, panned } = await drag(t, held);
    assert.equal(turned, 0, `${JSON.stringify(held)} does not orbit`);
    assert.ok(panned > 0, `${JSON.stringify(held)} pans`);
  }
  const plain = await drag(t, {});
  assert.ok(plain.turned > 0 && plain.panned === 0, 'a plain drag orbits');

  // The rows say so.
  assert.deepEqual(rowsSaying(/add to selection/i).map(row => row.combos), [[{ keys: ['Shift', 'Alt'], gesture: 'click' }]]);
  assert.deepEqual(rowsSaying(/^subtract$/i).map(row => row.combos), [[{ keys: ['Ctrl', 'Alt'], gesture: 'click' }]]);
  for (const row of shortcutGroup('selection').rows) {
    for (const combo of row.combos) {
      if (combo.keys.includes('Shift')) assert.ok(combo.keys.includes('Alt'), row.label);
    }
  }
  // Only the lasso draws an area.
  for (const row of rows.filter(each => each.combos.some(combo => combo.gesture === 'drag'))) {
    assert.doesNotMatch(row.label, /area/i);
  }
});

test('the Box rows\' keys draw on the focused plot the box a pointer draws from the view\'s centre, and Esc abandons it', async t => {
  // A box from the focused pane's centre, by keys or by an Alt drag with the
  // mouse to the same corner: the same step, combined as the pointer's.
  const boxed = async (draw) => {
    const harness = await cameraIn(t, 'orbit');
    const steps = [];
    harness.viewer.setLassoEnabled(true);
    harness.viewer.setLassoShape('box');
    harness.viewer.setLassoStepCallback(step => steps.push(step));
    const pane = harness.viewer.getPresentedLayout().panes[0];
    const centre = [pane.cssLeft + ((pane.projectionCenterNdcX + 1) / 2) * pane.cssWidth, pane.cssTop + pane.cssHeight / 2];
    const before = pose(harness.viewer);
    let prevented = 0;
    const press = (keyName, held = {}) => harness.windowEvent('keydown', {
      key: keyName, code: keyName, target: harness.canvas, timeStamp: harness.now(), repeat: false,
      altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
      preventDefault() { prevented++; }, stopPropagation() {}, ...held,
    });
    draw({ harness, centre, press });
    harness.frame(16);
    return {
      steps: steps.map(step => (step.abandoned === undefined
        ? { mode: step.mode, cells: Array.from(step.candidates) }
        : { abandoned: step.abandoned })),
      moved: distance(before, pose(harness.viewer)),
      prevented,
    };
  };
  const byKeys = held => boxed(({ press, harness }) => {
    press('Enter', held);
    for (let index = 0; index < 3; index++) press('ArrowRight', { shiftKey: true });
    for (let index = 0; index < 3; index++) press('ArrowDown', { shiftKey: true });
    for (let index = 0; index < 2; index++) press('ArrowUp');
    harness.frame(16);
    press('Enter');
  });
  const byMouse = held => boxed(({ harness, centre }) => {
    const [x, y] = centre;
    harness.canvas.dispatchEvent(mouse('pointerdown', x, y, { altKey: true, ...held }));
    harness.canvas.dispatchEvent(mouse('mousedown', x, y, { altKey: true, ...held }));
    harness.windowEvent('mousemove', mouse('mousemove', x + 60, y + 30, { altKey: true, ...held }));
    harness.frame(16);
    harness.windowEvent('mousemove', mouse('mousemove', x + 120, y + 104, { altKey: true, ...held }));
    harness.frame(16);
    harness.windowEvent('mouseup', mouse('mouseup', x + 120, y + 104, { altKey: true, ...held, buttons: 0 }));
  });
  for (const [held, mode] of [[{}, 'intersect'], [{ shiftKey: true }, 'union'], [{ ctrlKey: true }, 'subtract']]) {
    const keys = await byKeys(held);
    const pointer = await byMouse(held);
    assert.equal(keys.steps.length, 1, JSON.stringify(held));
    assert.equal(keys.steps[0].mode, mode, JSON.stringify(held));
    // A subtract with nothing selected yet leaves nothing.
    assert.equal(keys.steps[0].cells.length > 0, mode !== 'subtract', `${JSON.stringify(held)}: the box holds cells`);
    assert.deepEqual(keys.steps, pointer.steps, `${JSON.stringify(held)}: the keys' box is the pointer's`);
    assert.equal(keys.moved, 0, 'the keys leave the camera');
    assert.equal(keys.prevented, 10, 'every key that drew the box is taken from the page');
  }

  // Esc abandons the box in flight and says so: no step, and the arrows are
  // the page's again.
  const abandoned = await boxed(({ press }) => {
    press('Enter');
    press('ArrowRight', { shiftKey: true });
    press('ArrowDown', { shiftKey: true });
    press('Escape');
    press('ArrowRight');
  });
  assert.deepEqual(abandoned.steps, [{ abandoned: 'escaped' }]);
  assert.equal(abandoned.prevented, 4, 'an arrow with no box in flight is the page\'s');

  // The box is the keys' alone: a mouse moved with no button, or let go
  // elsewhere, neither moves its corner nor ends it.
  const corner = ({ press }) => {
    press('Enter');
    press('ArrowRight', { shiftKey: true });
    press('ArrowDown', { shiftKey: true });
  };
  const alone = await boxed(draw => { corner(draw); draw.press('Enter'); });
  const nudged = await boxed(draw => {
    corner(draw);
    draw.harness.windowEvent('mousemove', mouse('mousemove', 390, 290, { buttons: 0 }));
    draw.harness.windowEvent('mouseup', mouse('mouseup', 390, 290, { buttons: 0 }));
    draw.press('Enter');
  });
  assert.equal(alone.steps.length, 1);
  assert.deepEqual(nudged.steps, alone.steps);

  // What takes the plot from the keys lets the box go, and says so: a press
  // on it, or the focus leaving it (Tab).
  for (const [what, leave] of Object.entries({
    'a press on the plot': harness => {
      harness.canvas.dispatchEvent(mouse('pointerdown', 50, 50));
      harness.canvas.dispatchEvent(mouse('mousedown', 50, 50));
      harness.windowEvent('mouseup', mouse('mouseup', 50, 50, { buttons: 0 }));
    },
    'the focus leaving it': harness => harness.canvas.dispatchEvent({ type: 'blur' }),
  })) {
    const left = await boxed(draw => { corner(draw); leave(draw.harness); draw.press('ArrowRight'); });
    assert.deepEqual(left.steps, [{ abandoned: 'keys-left' }], what);
    assert.equal(left.prevented, 3, `${what}: the arrows are the page's again`);
  }

  // With another tool, or Box with Alt held, the keys are not the box's.
  const lassoTool = await boxed(({ harness, press }) => {
    harness.viewer.setLassoShape('freehand');
    press('Enter');
    press('ArrowRight');
    press('Enter');
  });
  assert.deepEqual([lassoTool.steps, lassoTool.prevented], [[], 0]);

  // The rows say so.
  assert.deepEqual(rowsSaying(/^box: start/i).map(row => [row.group, row.handles]), [['selection', ['Enter']]]);
  assert.deepEqual(rowsSaying(/^box: size/i).map(row => [row.group, [...row.handles].sort()]),
    [['selection', ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']]]);
});

// What Escape does (a selection in progress first, then Select mode) is
// walked on the mode UI itself in `highlight-selection-feedback-contract`.
test('Escape cancels a selection, then leaves Select mode, as the Selection rows say', () => {
  for (const label of [/^cancel selection$/i, /^leave select mode$/i]) {
    const [row] = rowsSaying(label);
    assert.equal(row.group, 'selection');
    assert.deepEqual(comboKeys(row), [['Esc']]);
  }
  assert.deepEqual(comboKeys(rowsSaying(/^clear highlights$/i)[0]), [['X']]);
});

// ---------------------------------------------------------------------------
// Keyed widgets: the History list and the move grammar
// ---------------------------------------------------------------------------

// The History list answers every chord of its rows and no other key:
// state-graph-drawing.test.mjs presses each on a focused row.

test('the move grammar\'s keys are the Moving by keys rows', () => {
  const listed = new Set(shortcutGroup('move').rows.flatMap(row => row.handles));
  assert.deepEqual([...listed].sort(), Object.values(MOVE_KEYS).flat().sort());
});

// ---------------------------------------------------------------------------
// The docs
// ---------------------------------------------------------------------------

test('the docs page is what the table writes', async t => {
  const page = shortcutReferencePath();
  if (skipAbsentSibling(t, existsSync(path.dirname(page)), `no docs tree at ${path.dirname(page)} (set CELLUCID_PYTHON_DOCS)`)) return;
  const current = await readFile(page, 'utf8').catch(() => null);
  assert.equal(current, renderShortcutReference(), 'run node scripts/generate-shortcut-reference.mjs');
});
