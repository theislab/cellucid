/**
 * Where an information popover goes beside its button. What the page serves (each button's popover, its glyph, its
 * hit target, a closed popover taking no room) is read off the running page (`browser/info-popovers.spec.mjs`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeInfoPopoverPosition
} from '../assets/js/app/ui/components/info-popovers.js';

function rect(left, top, width, height) {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height
  };
}

test('popover geometry chooses the fitting side and clamps horizontal edges', () => {
  assert.deepEqual(
    computeInfoPopoverPosition({
      triggerRect: rect(50, 20, 14, 14),
      popoverRect: rect(0, 0, 240, 100),
      viewportWidth: 400,
      viewportHeight: 300
    }),
    { left: 50, top: 40, placement: 'below' }
  );
  assert.deepEqual(
    computeInfoPopoverPosition({
      triggerRect: rect(380, 270, 14, 14),
      popoverRect: rect(0, 0, 240, 100),
      viewportWidth: 400,
      viewportHeight: 300
    }),
    { left: 152, top: 164, placement: 'above' }
  );
});

test('popover geometry rejects inconsistent or unrenderable measurements', () => {
  assert.throws(
    () => computeInfoPopoverPosition({
      triggerRect: {
        ...rect(10, 10, 14, 14),
        right: 25
      },
      popoverRect: rect(0, 0, 100, 50),
      viewportWidth: 400,
      viewportHeight: 300
    }),
    { code: 'popover-rectangle-edges' }
  );
  assert.throws(
    () => computeInfoPopoverPosition({
      triggerRect: rect(10, 10, 14, 14),
      popoverRect: rect(0, 0, 390, 50),
      viewportWidth: 400,
      viewportHeight: 300
    }),
    { code: 'popover-width' }
  );
});
