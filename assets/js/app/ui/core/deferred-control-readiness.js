/**
 * @module app/ui/core/deferred-control-readiness
 *
 * The renderer and benchmark controls, and why they start out inert.
 *
 * Every one of them is static markup in `index.html`, so the browser paints
 * them and offers them the moment the page renders — seconds before the
 * bootstrap reaches their listener, and on a slow link much longer. A click in
 * that window is discarded without a request, a message or a record.
 *
 * The benchmark controls are wired near the end of start-up (`main.js` makes
 * `benchmark-controls.js`), after `initUI`,
 * and are admitted before the startup dataset starts loading, so a benchmark
 * run can replace that load like any other dataset choice. The renderer
 * controls are wired earlier, by `initRenderControls` inside `initUI`, because
 * a restored session publishes them by dispatching their own events and cannot
 * wait for the bootstrap tail — but `initUI` still runs several
 * awaits deep (sign-in, health, catalog), so they too are offered long before
 * they do anything.
 *
 * For the renderer toggles the loss would be worse than silence:
 * `render-controls.js` seeds its rollback baseline — `acceptedShaderQuality`,
 * `acceptedFrustumEnabled`, `acceptedLodEnabled`, `acceptedForcedLodValue` —
 * from the markup defaults, which are the values the renderer is constructed
 * with. A value the user changed while nothing was listening would be read as
 * one the renderer already accepted, and the next rejected change would roll
 * back to it.
 *
 * `#hp-antialias` is here for the same reason with a different ending: it is
 * seeded from the viewer's own context attribute when its listener attaches, so
 * a click made before that is not merely lost — it is visibly undone.
 *
 * So a control is not offered until the listener that acts on it exists. This
 * is the rule `index.html` already applies to the data-source controls, which
 * ship `disabled` for exactly this reason; see the comment above
 * `#data-source-status` and `publishDataSourceReadiness` in `ui-coordinator.js`.
 *
 * `<details id="benchmark-section">` is deliberately absent from this list. It
 * is a disclosure rather than a control, it cannot be disabled, and opening it
 * is harmless — `benchmark-controls.js` reconciles its open state at the moment it attaches
 * the `toggle` listener, so a summary click during startup loads the panel
 * instead of revealing an empty one.
 */

import { setControlAvailability } from '../../utils/control-availability.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Controls the bootstrap wires only after it has blocked on something.
 *
 * Kept next to the retirement itself so the contract tests can hold this list
 * against `index.html` and against the wiring sites that own each control.
 */
export const DEFERRED_CONTROL_IDS = Object.freeze([
  'benchmark-report-btn',
  'benchmark-run',
  'bottleneck-analyze-btn',
  'hp-antialias',
  'hp-frustum-culling',
  'hp-lod-enabled',
  'hp-lod-force',
  'hp-shader-quality',
]);

/** Control groups that exist in more than one copy. */
export const DEFERRED_CONTROL_SELECTORS = Object.freeze(['.benchmark-preset']);

/** Why a retired control waits (`setControlAvailability`). */
export const STARTING_REASON = 'Cellucid is still starting; this control works once the viewer has started';

/**
 * Deferred controls whose owner also keeps them unavailable for a reason of
 * its own (the forced LOD level while level of detail is off): control →
 * `() => string|null`, why the owner keeps it off now, or null.
 * @type {WeakMap<Element, () => string|null>}
 */
const ownerAvailability = new WeakMap();

/**
 * Say, from a deferred control's owner, when it offers the control. Admission
 * asks it instead of offering the control regardless: an owner that took the
 * control out of service while it was retired (and set `disabled` to what
 * the retirement had already set) keeps it out.
 *
 * @param {Element} control
 * @param {() => string|null} unavailableReason - why the owner keeps it
 *   off now, or null
 */
export function ownDeferredAvailability(control, unavailableReason) {
  if (control === null || typeof control !== 'object') throw new ContractError('deferred-control-element', 'A deferred control must be an element.');
  if (typeof unavailableReason !== 'function') throw new ContractError('deferred-control-availability', 'A deferred control\'s availability must be a function.');
  ownerAvailability.set(control, unavailableReason);
}

/**
 * Take the late-wired controls out of service until their listeners exist.
 *
 * Only controls this call actually disabled are admitted again, so a control
 * held disabled for some other reason keeps its own state.
 *
 * @param {Document} documentOwner
 * @returns {() => void} Admits the controls; call it where the listeners attach
 */
export function retireDeferredControls(documentOwner) {
  const retired = [];

  for (const id of DEFERRED_CONTROL_IDS) {
    const control = documentOwner.getElementById(id);
    if (control === null) {
      throw Object.assign(new Error(
        `The renderer and benchmark controls require #${id}.`
      ), { code: 'deferred-control-missing' });
    }
    if (control.disabled) continue;
    setControlAvailability(control, STARTING_REASON);
    retired.push(control);
  }

  for (const selector of DEFERRED_CONTROL_SELECTORS) {
    const controls = documentOwner.querySelectorAll(selector);
    if (controls.length === 0) {
      throw Object.assign(new Error(
        `The renderer and benchmark controls require ${selector}.`
      ), { code: 'deferred-control-missing' });
    }
    for (const control of controls) {
      if (control.disabled) continue;
      setControlAvailability(control, STARTING_REASON);
      retired.push(control);
    }
  }

  let admitted = false;
  return function admitDeferredControls() {
    if (admitted) return;
    admitted = true;
    for (const control of retired) setControlAvailability(control, ownerAvailability.get(control)?.() ?? null);
  };
}
