/**
 * The overlay's numeric-input contract names `#velocity-trail-fade` as the
 * control, the history and the docs do ("Trail persistence"), so a rejected
 * value names a control the person can find; and Particle size does not read
 * "12" at both 11.5 and 12. Each contract entry carries its control's label
 * and range from `index.html`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { collectDOMReferences } from '../assets/js/app/ui/core/dom-cache.js';
import {
  initVelocityOverlayControls,
  VELOCITY_NUMERIC_INPUTS,
} from '../assets/js/app/ui/modules/velocity-overlay-controls.js';
import { parsePage } from './helpers/parsed-page.mjs';

const page = parsePage(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
// The element each key of the DOM cache is collected from, by id.
const dom = collectDOMReferences({ getElementById: id => ({ id }) });
const idOf = Object.fromEntries(Object.values(dom).flatMap(group => (
  group !== null && typeof group === 'object' ? Object.entries(group).filter(([, value]) => typeof value?.id === 'string').map(([key, value]) => [key, value.id]) : []
)));

test('every overlay slider contract names its control as the page does, with the page’s range', () => {
  for (const [name, contract] of Object.entries(VELOCITY_NUMERIC_INPUTS)) {
    const id = idOf[contract.domKey];
    assert.ok(id, `${name}: ${contract.domKey} is collected by dom-cache.js`);
    const label = page.querySelector(`label[for="${id}"]`);
    assert.ok(label, `${id} has a label`);
    assert.equal(contract.label, label.textContent.trim(), `${id}: the contract names it as the page does`);
    const input = page.getElementById(id);
    assert.equal(input?.getAttribute('type'), 'range', `${id} is a range`);
    assert.equal(contract.minimum, Number(input.getAttribute('min')), `${id} minimum`);
    assert.equal(contract.maximum, Number(input.getAttribute('max')), `${id} maximum`);
    assert.equal(contract.integer, Number.isInteger(Number(input.getAttribute('step'))), `${id}: whole steps or not`);
  }
});

test('Particle size reads every half step apart', () => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => ({}) };
  try {
    const element = value => ({
      value, checked: false, disabled: false, hidden: false, title: '', textContent: '', dataset: {},
      options: [], innerHTML: '', addEventListener() {}, removeEventListener() {}, appendChild() {},
    });
    const readout = size => {
      const dom = {};
      for (const key of [
        'velocityControls', 'velocitySettings', 'velocityInfo', 'velocityEnabledCheckbox', 'velocityFieldSelect',
        'velocityColormapSelect', 'velocitySyncLodCheckbox',
      ]) dom[key] = element('');
      for (const [name, contract] of Object.entries(VELOCITY_NUMERIC_INPUTS)) {
        dom[contract.domKey] = element(String(name === 'size' ? size : contract.minimum));
        dom[contract.domKey.replace(/Input$/, 'Display')] = element('');
      }
      const controls = initVelocityOverlayControls({
        dom,
        state: {
          getAvailableVectorFields: () => [], getDefaultVectorFieldId: () => null, getActiveViewId: () => 'live',
          getViewLayoutKey: () => 'X_umap', viewContexts: new Map(), getDimensionManager: () => ({}),
          ensureVectorField: async () => true, on() {}, off() {},
        },
        viewer: { setVectorFieldOverlayEnabled() {}, setVectorFieldConfig() {}, setActiveVectorField() {} },
      });
      controls.destroy();
      return dom.velocitySizeDisplay.textContent;
    };
    assert.deepEqual(['0.5', '1', '9.5', '11.5', '12', '30'].map(readout), ['0.5', '1.0', '9.5', '11.5', '12', '30']);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
