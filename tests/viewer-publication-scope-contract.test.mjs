/**
 * What a live visibility publication touches is what it changed: a filter
 * publication that moves no cell across the visible boundary (the renderer's
 * alpha generation does not move) keeps the vector field's spawn table, so
 * its particles and trails stay; one that hides or shows a cell rebuilds it,
 * once.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { VelocityOverlay } from '../assets/js/rendering/overlays/velocity/velocity-overlay.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

test('the live view respawns vector field particles only when visibility moved', async t => {
  const respawned = [];
  const markVisibilityDirty = VelocityOverlay.prototype.markVisibilityDirty;
  VelocityOverlay.prototype.markVisibilityDirty = function (viewId) {
    respawned.push(viewId);
    return markVisibilityDirty.call(this, viewId);
  };
  t.after(() => { VelocityOverlay.prototype.markVisibilityDirty = markVisibilityDirty; });
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  const { transparency } = harness.publishCells(64, 3);
  viewer.setVectorFieldOverlayEnabled(true);
  viewer.start();
  harness.frame();

  // The same visibility again, as a filter interaction that moved no cell publishes it.
  viewer.updateTransparency(new Uint8Array(transparency));
  assert.deepEqual(respawned, [], 'an unmoved visibility keeps the particles');
  // A cell hidden: its particles must not spawn there.
  const oneHidden = new Uint8Array(transparency);
  oneHidden[5] = 0;
  viewer.updateTransparency(oneHidden);
  assert.deepEqual(respawned, ['live'], 'a moved visibility rebuilds the spawn table once');
  viewer.updateTransparency(new Uint8Array(oneHidden));
  assert.deepEqual(respawned, ['live']);
  // With the overlay off nothing is rebuilt.
  viewer.setVectorFieldOverlayEnabled(false);
  viewer.updateTransparency(new Uint8Array(transparency));
  assert.deepEqual(respawned, ['live']);
});
