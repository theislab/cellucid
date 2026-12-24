/**
 * The renderer and benchmark controls are wired only after the linear bootstrap
 * in `main.js` has already blocked on something. `index.html` paints them
 * before any of that, so for the whole of startup they would be offered and do
 * nothing: a click would reach no listener, and the renderer toggles would
 * additionally seed their rollback baselines from whatever the user had
 * changed, so the panel could claim a setting the renderer was never told
 * about.
 *
 * The rule's parts: the controls named here are served offered (no
 * `disabled` of their own: the retirement owns that state), they are retired
 * before the bootstrap first waits and admitted once their listeners exist,
 * and the benchmark disclosure, which cannot be disabled and opens itself, is
 * reconciled when its listener lands. The order of startup is the page's:
 * `startup-data-source-readiness.spec.mjs` holds startup and reads each
 * control while it waits and once it is wired (the forced level of detail
 * kept out by its owner while LOD is off, a benchmark section opened during
 * startup showing its statistics). Here: the retirement and the admission.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  DEFERRED_CONTROL_IDS,
  DEFERRED_CONTROL_SELECTORS,
  ownDeferredAvailability,
  retireDeferredControls,
  STARTING_REASON,
} from '../assets/js/app/ui/core/deferred-control-readiness.js';
import { unavailableReasonOf } from '../assets/js/app/utils/control-availability.js';
import { parsePage } from './helpers/parsed-page.mjs';

const servedPage = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));

function createControl(id, { disabled = false } = {}) {
  return { id, disabled };
}

function createDocument({ ids = DEFERRED_CONTROL_IDS, presets = 3 } = {}) {
  const controls = new Map(ids.map(id => [id, createControl(id)]));
  const presetControls = Array.from({ length: presets }, (_unused, index) =>
    createControl(`preset-${index}`)
  );
  return {
    controls,
    presetControls,
    getElementById(id) {
      return controls.get(id) ?? null;
    },
    querySelectorAll(selector) {
      assert.equal(selector, '.benchmark-preset');
      return presetControls;
    },
  };
}

test('every deferred control is served, and served offered: the retirement owns its unavailability', () => {
  for (const id of DEFERRED_CONTROL_IDS) {
    const control = servedPage.getElementById(id);
    assert.notEqual(control, null, `the page serves #${id}`);
    // A control disabled twice would never be admitted back.
    assert.equal(control.disabled, false, `#${id} is not also served disabled`);
  }
  for (const selector of DEFERRED_CONTROL_SELECTORS) {
    const controls = servedPage.querySelectorAll(selector);
    assert.ok(controls.length > 0, `the page serves ${selector}`);
    assert.deepEqual(controls.filter(control => control.disabled), [], `${selector} is not also served disabled`);
  }
  assert.equal(DEFERRED_CONTROL_IDS.includes('benchmark-section'), false, 'the disclosure is reconciled, not disabled');
});

test('retirement disables every deferred control and admission restores them', () => {
  const documentOwner = createDocument();
  const admit = retireDeferredControls(documentOwner);

  for (const control of documentOwner.controls.values()) {
    assert.equal(control.disabled, true, `#${control.id} must be retired`);
  }
  for (const control of documentOwner.presetControls) {
    assert.equal(control.disabled, true, `${control.id} must be retired`);
  }

  admit();
  for (const control of documentOwner.controls.values()) {
    assert.equal(control.disabled, false, `#${control.id} must be admitted`);
  }
  for (const control of documentOwner.presetControls) {
    assert.equal(control.disabled, false, `${control.id} must be admitted`);
  }
});

test('admission leaves a control that was already disabled alone', () => {
  const documentOwner = createDocument();
  documentOwner.controls.get('benchmark-run').disabled = true;

  const admit = retireDeferredControls(documentOwner);
  admit();

  assert.equal(
    documentOwner.controls.get('benchmark-run').disabled,
    true,
    'a control disabled by its own owner keeps that state'
  );
  assert.equal(documentOwner.controls.get('hp-lod-enabled').disabled, false);
});

test('admission asks an owner that keeps a control out of service for its own reason', () => {
  // The forced LOD level is offered only while level of detail is on
  // (render-controls.js): its owner disabled it while it was retired, which
  // admission cannot tell from the retirement, so the owner is asked.
  const documentOwner = createDocument();
  const force = documentOwner.controls.get('hp-lod-force');
  let lodOn = false;
  const lodOff = 'Turn Level of detail (LOD) on to force a level.';
  ownDeferredAvailability(force, () => (lodOn ? null : lodOff));
  const admit = retireDeferredControls(documentOwner);
  assert.equal(unavailableReasonOf(force), STARTING_REASON, 'retired: says it is starting');
  admit();
  assert.equal(force.disabled, true, 'level of detail off: the forced level stays out of service');
  assert.equal(unavailableReasonOf(force), lodOff, 'and says why');
  assert.equal(documentOwner.controls.get('hp-lod-enabled').disabled, false);

  const again = createDocument();
  lodOn = true;
  ownDeferredAvailability(again.controls.get('hp-lod-force'), () => (lodOn ? null : lodOff));
  retireDeferredControls(again)();
  assert.equal(again.controls.get('hp-lod-force').disabled, false, 'level of detail on: offered');
  assert.throws(() => ownDeferredAvailability(force, true), { code: 'deferred-control-availability' });
});

test('admission is idempotent', () => {
  const documentOwner = createDocument();
  const admit = retireDeferredControls(documentOwner);
  admit();
  documentOwner.controls.get('benchmark-run').disabled = true;
  admit();
  assert.equal(
    documentOwner.controls.get('benchmark-run').disabled,
    true,
    'a second admission must not undo a later owner of the control'
  );
});

test('a missing control is named rather than silently skipped', () => {
  assert.throws(
    () =>
      retireDeferredControls(
        createDocument({
          ids: DEFERRED_CONTROL_IDS.filter(id => id !== 'benchmark-run'),
        })
      ),
    { code: 'deferred-control-missing' }
  );
  assert.throws(
    () => retireDeferredControls(createDocument({ presets: 0 })),
    { code: 'deferred-control-missing' }
  );
});
