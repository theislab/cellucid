/**
 * @fileoverview Accessible information popovers for compact UI guidance.
 *
 * One document-level controller owns every `.info-btn` disclosure. Popovers
 * are portaled to `<body>` while open so fixed positioning is not constrained
 * by the sidebar's layout containment (to the open modal `<dialog>` instead,
 * when the trigger is inside one). Their text comes from the tip registry
 * (`info-tips.js`): static markup names a tip with `data-info-tip`, rendered
 * when the controller starts, and `configurePair` renders the tip a component
 * names.
 *
 * @module ui/components/info-popovers
 */

import { holdPlace, releaseFocusFrom } from '../../utils/dom-utils.js';
import { renderInfoTip, renderStaticInfoTips } from './info-tips.js';
import { ContractError } from '../../../utils/errors.js';

const TRIGGER_SELECTOR = 'button.info-btn[aria-controls]';
const CLOSE_SELECTOR = '[data-info-tip-close]';
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

function requireFiniteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContractError('popover-number', `${label} must be a finite number`);
  }
  return value;
}

function requirePositiveNumber(value, label) {
  const number = requireFiniteNumber(value, label);
  if (number <= 0) {
    throw Object.assign(new RangeError(`${label} must be greater than zero`), { code: 'popover-number-positive' });
  }
  return number;
}

function requireNonNegativeNumber(value, label) {
  const number = requireFiniteNumber(value, label);
  if (number < 0) {
    throw Object.assign(new RangeError(`${label} must be zero or greater`), { code: 'popover-number-not-negative' });
  }
  return number;
}

function requireRect(rect, label) {
  if (rect === null || typeof rect !== 'object') {
    throw new ContractError('popover-rectangle', `${label} must be a rectangle object`);
  }
  const left = requireFiniteNumber(rect.left, `${label}.left`);
  const top = requireFiniteNumber(rect.top, `${label}.top`);
  const width = requireNonNegativeNumber(rect.width, `${label}.width`);
  const height = requireNonNegativeNumber(rect.height, `${label}.height`);
  const right = requireFiniteNumber(rect.right, `${label}.right`);
  const bottom = requireFiniteNumber(rect.bottom, `${label}.bottom`);
  if (right !== left + width || bottom !== top + height) {
    throw Object.assign(new RangeError(`${label} edges must exactly match its origin and size`), { code: 'popover-rectangle-edges' });
  }
  return { left, top, width, height, right, bottom };
}

function requireExactText(value, label) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.trim() !== value
  ) {
    throw new ContractError('popover-text', `${label} must be a non-empty exact string`);
  }
  return value;
}

/**
 * Compute a viewport-safe fixed position for an information popover.
 *
 * @param {object} options
 * @param {{left:number,top:number,width:number,height:number,right:number,bottom:number}} options.triggerRect
 * @param {{left:number,top:number,width:number,height:number,right:number,bottom:number}} options.popoverRect
 * @param {number} options.viewportWidth
 * @param {number} options.viewportHeight
 * @param {number} [options.margin]
 * @param {number} [options.gap]
 * @param {'above'|'below'} [options.prefer] - The side taken where both have room
 * @returns {{left:number, top:number, placement:'above'|'below'}}
 */
export function computeInfoPopoverPosition({
  triggerRect,
  popoverRect,
  viewportWidth,
  viewportHeight,
  margin = 8,
  gap = 6,
  prefer = 'below'
}) {
  const trigger = requireRect(triggerRect, 'Information trigger rectangle');
  const popover = requireRect(popoverRect, 'Information popover rectangle');
  const width = requirePositiveNumber(viewportWidth, 'Viewport width');
  const height = requirePositiveNumber(viewportHeight, 'Viewport height');
  const edgeMargin = requireNonNegativeNumber(margin, 'Viewport margin');
  const disclosureGap = requireNonNegativeNumber(gap, 'Popover gap');

  if (edgeMargin * 2 >= width || edgeMargin * 2 >= height) {
    throw Object.assign(new RangeError('Viewport margin must leave positive usable space'), { code: 'popover-margin' });
  }
  if (popover.width > width - edgeMargin * 2) {
    throw Object.assign(new RangeError('Information popover width must fit inside the viewport margin'), { code: 'popover-width' });
  }
  if (popover.height > height - edgeMargin * 2) {
    throw Object.assign(new RangeError('Information popover height must fit inside the viewport margin'), { code: 'popover-height' });
  }

  const belowTop = trigger.bottom + disclosureGap;
  const aboveTop = trigger.top - disclosureGap - popover.height;
  const fitsBelow = belowTop + popover.height <= height - edgeMargin;
  const fitsAbove = aboveTop >= edgeMargin;
  const placement = fitsBelow && fitsAbove ? prefer : fitsBelow || !fitsAbove ? 'below' : 'above';
  const proposedTop = placement === 'below' ? belowTop : aboveTop;
  const top = Math.max(
    edgeMargin,
    Math.min(proposedTop, height - edgeMargin - popover.height)
  );
  const left = Math.max(
    edgeMargin,
    Math.min(trigger.left, width - edgeMargin - popover.width)
  );

  return Object.freeze({ left, top, placement });
}

function requireDocument(root) {
  if (
    root === null
    || typeof root !== 'object'
    || root.nodeType !== 9
    || typeof root.querySelectorAll !== 'function'
    || typeof root.getElementById !== 'function'
    || !root.body
    || !root.documentElement
  ) {
    throw new ContractError('popover-document', 'Information popovers require a complete Document');
  }
  return root;
}

function requireViewport(viewport, documentRef) {
  if (
    viewport === null
    || typeof viewport !== 'object'
    || viewport.document !== documentRef
    || typeof viewport.getComputedStyle !== 'function'
    || typeof viewport.requestAnimationFrame !== 'function'
    || typeof viewport.cancelAnimationFrame !== 'function'
    || typeof viewport.addEventListener !== 'function'
    || typeof viewport.removeEventListener !== 'function'
  ) {
    throw new ContractError('popover-window',
      'Information popovers require the Document defaultView'
    );
  }
  return viewport;
}

function requireElement(element, label, documentRef) {
  if (
    element === null
    || typeof element !== 'object'
    || element.nodeType !== 1
    || element.ownerDocument !== documentRef
  ) {
    throw new ContractError('popover-element', `${label} must be an Element from the owned Document`);
  }
  return element;
}

function validatePair(trigger, documentRef) {
  requireElement(trigger, 'Information trigger', documentRef);
  if (trigger.localName !== 'button' || trigger.getAttribute('type') !== 'button') {
    throw new ContractError('info-trigger-type', 'Information trigger must be a type="button" element');
  }
  if (!trigger.classList.contains('info-btn')) {
    throw new ContractError('info-trigger-class', 'Information trigger must use the info-btn class');
  }

  const triggerId = requireExactText(
    trigger.getAttribute('id'),
    'Information trigger id'
  );
  const label = requireExactText(
    trigger.getAttribute('aria-label'),
    'Information trigger accessible label'
  );
  const controlsId = requireExactText(
    trigger.getAttribute('aria-controls'),
    'Information trigger aria-controls'
  );
  if (!/^[A-Za-z][A-Za-z0-9_:.-]*$/.test(controlsId)) {
    throw new ContractError('popover-id', 'Information popover id must be one exact HTML id token');
  }
  if (trigger.getAttribute('aria-haspopup') !== 'dialog') {
    throw new ContractError('info-trigger-haspopup', 'Information trigger aria-haspopup must equal dialog');
  }

  const expanded = trigger.getAttribute('aria-expanded');
  if (expanded !== 'false' && expanded !== 'true') {
    throw new ContractError('info-trigger-expanded',
      'Information trigger aria-expanded must equal false or true'
    );
  }

  const popover = documentRef.getElementById(controlsId);
  requireElement(popover, 'Information popover', documentRef);
  if (!popover.classList.contains('info-tooltip')) {
    throw new ContractError('popover-class', 'Information popover must use the info-tooltip class');
  }
  if (popover.getAttribute('role') !== 'dialog') {
    throw new ContractError('popover-role', 'Information popover role must equal dialog');
  }
  if (popover.getAttribute('aria-labelledby') !== triggerId) {
    throw new ContractError('popover-labelledby',
      'Information popover aria-labelledby must reference its trigger'
    );
  }
  if (popover.getAttribute('tabindex') !== '-1') {
    throw new ContractError('popover-tabindex', 'Information popover tabindex must equal -1');
  }
  if ((expanded === 'false') !== popover.hidden) {
    throw new ContractError('popover-visibility-differs',
      'Information trigger expansion and popover visibility must agree'
    );
  }

  return { trigger, popover, label };
}

function isSequentiallyFocusable(element, viewport) {
  if (
    !element.isConnected
    || element.hidden
    || element.closest('[hidden], [aria-hidden="true"]') !== null
    || element.getClientRects().length === 0
  ) {
    return false;
  }
  const style = viewport.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/**
 * The first sequentially focusable element after `trigger` in document
 * order, outside the popover. Candidates are tested one at a time from the
 * trigger onward, so the cost is the few elements up to the answer, not a
 * style and layout query for every focusable element in the document (a
 * 5,000-category legend holds 25,000 of them).
 */
function nextSequentialFocusTarget(documentRef, viewport, trigger, excludedPopover) {
  let passedTrigger = false;
  for (const element of documentRef.querySelectorAll(FOCUSABLE_SELECTOR)) {
    if (!passedTrigger) {
      passedTrigger = element === trigger;
      continue;
    }
    if (excludedPopover.contains(element)) continue;
    if (isSequentiallyFocusable(element, viewport)) return element;
  }
  return null;
}

/** The controller of each document, for an owner of tips that did not start it (`closeInfoPopoversWithin`). */
const controllers = new WeakMap();

/**
 * Close the open tip of an (i) inside `owner`, which is about to leave the
 * page (a card dismissed).
 *
 * @param {Element} owner
 */
export function closeInfoPopoversWithin(owner) {
  controllers.get(owner.ownerDocument)?.closeWithin(owner);
}

/**
 * Put the open tip beside its (i) again, which its owner moved without a
 * scroll or a window resize (a stack of cards that grew or closed up).
 *
 * @param {Document} documentRef
 */
export function placeInfoPopover(documentRef) {
  controllers.get(documentRef)?.place();
}

/**
 * Initialize the shared information-popover controller.
 *
 * @param {{root: Document}} options
 */
export function initInfoPopovers({ root }) {
  const documentRef = requireDocument(root);
  const viewport = requireViewport(documentRef.defaultView, documentRef);
  let active = null;
  let positionFrame = null;
  let destroyed = false;
  // A tip whose live lines change while it is open changes its size; placed
  // above its (i), it would grow over it.
  const sizes = typeof viewport.ResizeObserver === 'function'
    ? new viewport.ResizeObserver(() => schedulePosition())
    : null;

  function configurePair(trigger, popover, { id, label, tip }) {
    if (destroyed) {
      throw Object.assign(new Error('Information popover controller is destroyed'), { code: 'popovers-destroyed' });
    }
    requireElement(trigger, 'Information trigger', documentRef);
    requireElement(popover, 'Information popover', documentRef);
    const popoverId = requireExactText(id, 'Information popover id');
    const accessibleLabel = requireExactText(
      label,
      'Information trigger accessible label'
    );
    if (!/^[A-Za-z][A-Za-z0-9_:.-]*$/.test(popoverId)) {
      throw new ContractError('popover-id', 'Information popover id must be one exact HTML id token');
    }
    const existing = documentRef.getElementById(popoverId);
    if (existing !== null && existing !== popover) {
      throw Object.assign(new Error(`Duplicate information popover id: ${popoverId}`), { code: 'popover-id-twice' });
    }

    renderInfoTip(popover, tip);
    trigger.setAttribute('type', 'button');
    trigger.setAttribute('id', `${popoverId}-trigger`);
    trigger.setAttribute('aria-label', accessibleLabel);
    trigger.setAttribute('aria-controls', popoverId);
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    popover.setAttribute('id', popoverId);
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-labelledby', `${popoverId}-trigger`);
    popover.setAttribute('tabindex', '-1');
    popover.hidden = true;
    if (trigger.localName !== 'button' || !trigger.classList.contains('info-btn')) {
      throw new ContractError('info-trigger-class',
        'Configured information trigger must be an info-btn button'
      );
    }
    if (!popover.classList.contains('info-tooltip')) {
      throw new ContractError('popover-class',
        'Configured information popover must use the info-tooltip class'
      );
    }
  }

  function restorePopoverLocation(entry) {
    const { popover, originalParent, returnToPlace } = entry;
    if (!originalParent.isConnected) {
      popover.remove();
      return;
    }
    if (!returnToPlace()) originalParent.appendChild(popover);
  }

  function cancelScheduledPosition() {
    if (positionFrame === null) return;
    viewport.cancelAnimationFrame(positionFrame);
    positionFrame = null;
  }

  function close({ returnFocus = false } = {}) {
    cancelScheduledPosition();
    if (active === null) return;

    const entry = active;
    active = null;
    sizes?.unobserve(entry.popover);
    entry.trigger.setAttribute('aria-expanded', 'false');
    entry.popover.hidden = true;
    entry.popover.style.removeProperty('left');
    entry.popover.style.removeProperty('top');
    entry.popover.style.removeProperty('visibility');
    entry.popover.removeAttribute('data-placement');
    restorePopoverLocation(entry);

    if (returnFocus && entry.trigger.isConnected) {
      entry.trigger.focus({ preventScroll: true });
    }
    // Focus never stays in a hidden tip (one closed with its panel's redraw,
    // or with nowhere to go back to).
    releaseFocusFrom(entry.popover);
  }

  function closeWithin(owner) {
    requireElement(owner, 'Information popover owner', documentRef);
    if (active !== null && owner.contains(active.trigger)) {
      close();
    }
  }

  function positionActive() {
    positionFrame = null;
    if (active === null) return;
    if (!active.trigger.isConnected || !active.popover.isConnected) {
      close();
      return;
    }

    const position = computeInfoPopoverPosition({
      triggerRect: active.trigger.getBoundingClientRect(),
      popoverRect: active.popover.getBoundingClientRect(),
      viewportWidth: viewport.innerWidth,
      viewportHeight: viewport.innerHeight
    });
    active.popover.style.left = `${position.left}px`;
    active.popover.style.top = `${position.top}px`;
    active.popover.dataset.placement = position.placement;
  }

  function schedulePosition() {
    if (active === null || positionFrame !== null) return;
    positionFrame = viewport.requestAnimationFrame(positionActive);
  }

  function open(trigger) {
    if (destroyed) {
      throw Object.assign(new Error('Information popover controller is destroyed'), { code: 'popovers-destroyed' });
    }
    const pair = validatePair(trigger, documentRef);
    if (active !== null) close();

    if (!isSequentiallyFocusable(pair.trigger, viewport)) {
      throw Object.assign(new Error('Information trigger must be sequentially focusable'), { code: 'info-trigger-focusable' });
    }

    active = {
      ...pair,
      originalParent: pair.popover.parentNode,
      returnToPlace: holdPlace(pair.popover)
    };
    // Inside an open modal <dialog> the rest of the page is inert and drawn
    // beneath the dialog's top layer, so the tip stays in the dialog there.
    const host = pair.trigger.closest('dialog[open]') ?? documentRef.body;
    host.appendChild(pair.popover);
    pair.popover.style.visibility = 'hidden';
    pair.popover.hidden = false;
    pair.trigger.setAttribute('aria-expanded', 'true');
    positionActive();
    pair.popover.style.removeProperty('visibility');
    schedulePosition();
    sizes?.observe(pair.popover);
    pair.popover.focus({ preventScroll: true });
  }

  function onClick(event) {
    if (active !== null && active.popover.contains(event.target)) {
      if (event.target?.closest?.(CLOSE_SELECTOR)) close({ returnFocus: true });
      return;
    }
    const trigger = event.target?.closest?.(TRIGGER_SELECTOR) || null;
    if (trigger !== null && trigger.ownerDocument === documentRef) {
      if (active !== null && active.trigger === trigger) {
        close({ returnFocus: true });
      } else {
        open(trigger);
      }
      return;
    }
    if (active !== null) close();
  }

  function onFocusIn(event) {
    if (
      active !== null
      && !active.trigger.contains(event.target)
      && !active.popover.contains(event.target)
    ) {
      close();
    }
  }

  function focusAfterTrigger() {
    const nextTarget = active === null
      ? null
      : nextSequentialFocusTarget(documentRef, viewport, active.trigger, active.popover);
    close();
    nextTarget?.focus({ preventScroll: true });
  }

  function onKeyDown(event) {
    if (active === null) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close({ returnFocus: true });
      return;
    }
    if (event.key !== 'Tab' || !active.popover.contains(documentRef.activeElement)) {
      return;
    }

    // The popover moves focus through its own controls (the close button,
    // then each docs link) itself: WebKit leaves links out of the native Tab
    // order unless the user has turned on full keyboard access, which would
    // make the links unreachable from the keyboard there.
    const popoverFocusTargets = Array.from(
      active.popover.querySelectorAll(FOCUSABLE_SELECTOR)
    ).filter(element => isSequentiallyFocusable(element, viewport));
    const focused = documentRef.activeElement;
    const index = popoverFocusTargets.indexOf(focused);

    event.preventDefault();
    if (event.shiftKey) {
      if (index <= 0) {
        close({ returnFocus: true });
        return;
      }
      popoverFocusTargets[index - 1].focus({ preventScroll: true });
      return;
    }
    if (index + 1 < popoverFocusTargets.length) {
      popoverFocusTargets[index + 1].focus({ preventScroll: true });
      return;
    }
    focusAfterTrigger();
  }

  function onViewportChange() {
    schedulePosition();
  }

  function onPageHide(event) {
    if (event.persisted === true) {
      close();
      return;
    }
    destroy();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    close();
    sizes?.disconnect();
    if (controllers.get(documentRef) === controller) controllers.delete(documentRef);
    documentRef.removeEventListener('click', onClick);
    documentRef.removeEventListener('focusin', onFocusIn);
    documentRef.removeEventListener('keydown', onKeyDown, true);
    viewport.removeEventListener('resize', onViewportChange);
    viewport.removeEventListener('scroll', onViewportChange, true);
    viewport.removeEventListener('pagehide', onPageHide);
  }

  renderStaticInfoTips(documentRef);
  for (const trigger of documentRef.querySelectorAll(TRIGGER_SELECTOR)) {
    validatePair(trigger, documentRef);
  }
  documentRef.addEventListener('click', onClick);
  documentRef.addEventListener('focusin', onFocusIn);
  // In the capture phase: a dialog keeps its keys from the page
  // (`app-dialog.js`), and a tip shown inside one still takes its Escape,
  // which then does not close the dialog under it.
  documentRef.addEventListener('keydown', onKeyDown, true);
  viewport.addEventListener('resize', onViewportChange);
  viewport.addEventListener('scroll', onViewportChange, {
    capture: true,
    passive: true
  });
  viewport.addEventListener('pagehide', onPageHide);

  const controller = Object.freeze({
    close,
    closeWithin,
    configurePair,
    destroy,
    place: schedulePosition
  });
  controllers.set(documentRef, controller);
  return controller;
}
