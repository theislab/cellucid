/**
 * @fileoverview What a voting dialog keeps while its content is built again:
 * the focus and the caret, by an identity each control owns; the unsent text
 * of its compose fields; and the inline editors that are open
 * (`InlineEditState`).
 *
 * @module ui/modules/community-annotation/modal-rerender
 */

import { notices } from '../../../../utils/notices.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { ContractError } from '../../../../utils/errors.js';

function listFocusableElements(root) {
  const container = root;
  if (!container || typeof container.querySelectorAll !== 'function') {
    throw new ContractError('modal-focus-root', 'Modal focus root must expose querySelectorAll()');
  }
  const selectors = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[contenteditable="true"]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');
  const nodes = Array.from(container.querySelectorAll(selectors));
  return nodes.filter((node) => {
    if (!(node instanceof HTMLElement)) return false;
    if (typeof window.getComputedStyle !== 'function') {
      throw new ContractError('modal-focus-style', 'Modal focus management requires getComputedStyle()');
    }
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return node.getClientRects().length > 0;
  });
}

const MODAL_FOCUS_KEY_ATTRIBUTE = 'data-community-modal-focus-key';
const MODAL_FOCUS_RESTORE_ATTRIBUTE =
  'data-community-modal-focus-restore-key';

export function createModalFocusKey(...parts) {
  return JSON.stringify(parts.map(part => String(part ?? '')));
}

export function ownModalFocusKey(element, key, { restoreKey = null } = {}) {
  if (!(element instanceof HTMLElement)) {
    throw new ContractError('modal-focus-owner', 'Modal focus identity owner must be an element');
  }
  if (typeof key !== 'string' || !key) {
    throw new ContractError('modal-focus-identity', 'Modal focus identity must be a non-empty string');
  }
  element.setAttribute(MODAL_FOCUS_KEY_ATTRIBUTE, key);
  if (restoreKey !== null) {
    if (typeof restoreKey !== 'string' || !restoreKey) {
      throw new ContractError('modal-focus-identity',
        'Modal focus restoration identity must be a non-empty string or null'
      );
    }
    element.setAttribute(MODAL_FOCUS_RESTORE_ATTRIBUTE, restoreKey);
  }
  return element;
}

export function captureModalRerenderFocus(root) {
  const active = document.activeElement;
  if (
    !(active instanceof HTMLElement) ||
    !root.contains(active)
  ) {
    return null;
  }
  // An element's own identity comes first: an inline editor that the rebuild
  // reopens keeps focus in its own field. The restoration identity names
  // where focus goes when the rebuild no longer contains the element, such
  // as the Edit button of an editor that its own Save just closed.
  const ownKey = active.getAttribute(MODAL_FOCUS_KEY_ATTRIBUTE);
  const desiredKeys = [
    ownKey,
    active.getAttribute(MODAL_FOCUS_RESTORE_ATTRIBUTE)
  ].filter(key => key !== null);
  const isTextField =
    (active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement) &&
    typeof active.selectionStart === 'number';
  const attributes = {};
  for (const name of [
    'aria-label',
    'data-secondary-action',
    'data-suggestion-id',
    'name',
    'placeholder',
    'type'
  ]) {
    const value = active.getAttribute(name);
    if (value !== null) attributes[name] = value;
  }
  return {
    ownKey,
    desiredKeys,
    tagName: active.tagName,
    attributes,
    text:
      active instanceof HTMLButtonElement
        ? toCleanString(active.textContent)
        : '',
    selection: isTextField
      ? {
          start: active.selectionStart,
          end: active.selectionEnd,
          direction: active.selectionDirection ?? 'none'
        }
      : null
  };
}

const MODAL_DRAFT_ATTRIBUTE = 'data-community-modal-draft';

/**
 * Mark a compose field (new suggestion, new comment) whose unsent text must
 * survive content rebuilds. The field must already own a focus identity.
 *
 * @param {HTMLInputElement|HTMLTextAreaElement} field
 * @returns {HTMLInputElement|HTMLTextAreaElement}
 */
export function ownModalDraft(field) {
  if (
    !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) ||
    !field.hasAttribute(MODAL_FOCUS_KEY_ATTRIBUTE)
  ) {
    throw new ContractError('modal-draft-field', 'Modal drafts require a keyed text field');
  }
  field.setAttribute(MODAL_DRAFT_ATTRIBUTE, 'true');
  return field;
}

/** @type {Map<string, {drafts: Map<string, string>, inlineEdits: InlineEditState}>} */
const unsentByPlace = new Map();

/**
 * What one person typed in one dialog of a dataset and repository and has
 * not sent: the text of its compose fields and its open inline editors. It
 * outlives the dialog (Escape or a press beside it closes that at once), so
 * the text is there again when the same dialog is, while the page is open.
 *
 * @param {{datasetId: string|null, repoRef: string|null, userKey: string}} context
 * @param {ReadonlyArray<string|number>} place - The dialog and what it shows: `['voting', field, category]`,
 *   `['comments', field, category, suggestion]`
 * @returns {{drafts: Map<string, string>, inlineEdits: InlineEditState}}
 */
export function unsentTextOf({ datasetId, repoRef, userKey }, place) {
  if (!Array.isArray(place) || place.length === 0) throw new ContractError('modal-unsent-place', 'Unsent text belongs to a named dialog');
  const key = JSON.stringify([datasetId, repoRef, userKey, ...place]);
  let unsent = unsentByPlace.get(key);
  if (unsent === undefined) unsentByPlace.set(key, unsent = { drafts: new Map(), inlineEdits: new InlineEditState() });
  return unsent;
}

/**
 * Record what the viewer has typed into every compose field under `root`.
 *
 * Session changes (a Pull, another tab, the viewer's own vote) rebuild the
 * voting content from scratch. Drafts live in `drafts` across those rebuilds,
 * keyed by the same stable identity focus restoration uses, so an unsent
 * suggestion or comment is never wiped by a re-render. A field emptied by its
 * own Add, Send, or Clear action drops its draft here.
 *
 * @param {ParentNode} root
 * @param {Map<string, string>} drafts
 */
export function captureModalDrafts(root, drafts) {
  for (const field of root.querySelectorAll(`[${MODAL_DRAFT_ATTRIBUTE}]`)) {
    const key = field.getAttribute(MODAL_FOCUS_KEY_ATTRIBUTE);
    if (field.value) drafts.set(key, field.value);
    else drafts.delete(key);
  }
}

/**
 * Put recorded drafts back into the rebuilt fields with the same identity and
 * let each field's own `input` handler refresh its counter, size, and search
 * state.
 *
 * @param {ParentNode} root
 * @param {Map<string, string>} drafts
 */
export function restoreModalDrafts(root, drafts) {
  if (drafts.size === 0) return;
  for (const field of root.querySelectorAll(`[${MODAL_DRAFT_ATTRIBUTE}]`)) {
    const value = drafts.get(field.getAttribute(MODAL_FOCUS_KEY_ATTRIBUTE));
    if (value === undefined || field.disabled || field.value === value) continue;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  }
}

/**
 * The inline editors of existing items (a comment, a suggestion, a merge
 * note) that are open in one voting shell, kept outside the DOM so a content
 * rebuild, and the dialog opened again after it closed (`unsentTextOf`), can
 * reopen each of them.
 *
 * Session changes (another user's vote arriving through a Pull, another tab,
 * the viewer's own vote on a different card) rebuild voting content from
 * scratch. Every editor records its identity, the item it belongs to, and
 * what the viewer has typed here as they type. A renderer that rebuilds an
 * item whose edit is open calls `resume()` and builds that editor open again
 * with the recorded text; the rerender focus snapshot then puts focus and the
 * caret back into the same field.
 *
 * Rebuilds are bracketed by `beginRebuild()` and `finishRebuild()` (nested
 * brackets count as one). An edit that no renderer resumed during a finished
 * rebuild belongs to an item that is no longer shown: it was deleted, merged
 * into another bundle, voting closed for the viewer, or the viewer paged
 * away. Its editor cannot come back, so the edit is dropped and the viewer is
 * told that its text was not saved. Keeping that text as a new draft was
 * rejected: no compose field means the same thing as an edit of a deleted
 * comment or a merged-away suggestion, and refiling the text under another
 * item would be more surprising than a clear notice.
 *
 * Save runs its session mutation through `commit()`, which closes the edit
 * first: the mutation emits `changed` synchronously, and the rebuild it
 * triggers must not reopen an editor whose text is being committed. A save
 * that throws or reports failure leaves the edit open again.
 */
export class InlineEditState {
  constructor() {
    /** @type {Map<string, {anchorId: string, noun: string, values: Record<string, string>}>} */
    this._edits = new Map();
    /** @type {Set<string> | null} */
    this._resumed = null;
    this._rebuildDepth = 0;
  }

  /**
   * @param {string} key  the editor's Edit-button focus identity
   * @param {{anchorId: string, noun: string, values: Record<string, string>}} edit
   *   `anchorId` names the listed item (suggestion or comment id) a paged list
   *   keeps on screen while the edit is open; `noun` names the item for the
   *   viewer.
   */
  open(key, { anchorId, noun, values }) {
    if (typeof key !== 'string' || !key) {
      throw new ContractError('inline-edit-identity', 'Inline edit identity must be a non-empty string');
    }
    if (typeof noun !== 'string' || !noun) {
      throw new ContractError('inline-edit-noun', 'Inline edit noun must be a non-empty string');
    }
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new ContractError('inline-edit-values', 'Inline edit values must be an object');
    }
    this._edits.set(key, {
      anchorId: toCleanString(anchorId),
      noun,
      values: { ...values }
    });
    this._resumed?.add(key);
  }

  /** Record the current text of one field of an open edit. */
  set(key, field, value) {
    const edit = this._edits.get(key);
    if (edit !== undefined) edit.values[field] = String(value);
  }

  close(key) {
    this._edits.delete(key);
  }

  /**
   * Run the save mutation of an open edit with that edit closed.
   *
   * @template T
   * @param {string} key
   * @param {() => T} mutate
   * @returns {T}
   */
  commit(key, mutate) {
    const edit = this._edits.get(key);
    this._edits.delete(key);
    const reopen = () => {
      if (edit !== undefined) this._edits.set(key, edit);
    };
    let result;
    try {
      result = mutate();
    } catch (error) {
      reopen();
      throw error;
    }
    if (!result) reopen();
    return result;
  }

  has(key) {
    return this._edits.has(key);
  }

  /**
   * Claim an open edit for the current rebuild.
   *
   * @returns {Record<string, string> | null} the recorded field text, or null
   *   when this editor is not open
   */
  resume(key) {
    const edit = this._edits.get(key);
    if (edit === undefined) return null;
    this._resumed?.add(key);
    return { ...edit.values };
  }

  /** @returns {Set<string>} the items that have an open edit */
  anchorIds() {
    return new Set(
      [...this._edits.values()].map(edit => edit.anchorId).filter(Boolean)
    );
  }

  beginRebuild() {
    if (this._rebuildDepth === 0) this._resumed = new Set();
    this._rebuildDepth += 1;
  }

  /** End a rebuild that was abandoned or failed, leaving every edit open. */
  cancelRebuild() {
    this._endRebuild();
  }

  /** End a rebuild that is now on screen and drop the edits it did not resume. */
  finishRebuild() {
    const resumed = this._resumed;
    if (!this._endRebuild()) return;
    for (const [key, edit] of [...this._edits]) {
      if (resumed.has(key)) continue;
      this._edits.delete(key);
      notices.warning(
        `Edit not saved: the ${edit.noun} you were editing is no longer ` +
        'shown here (deleted, merged, closed, or on another page).',
        { category: 'annotation' }
      );
    }
  }

  /** Run `build` as one rebuild. */
  rebuild(build) {
    this.beginRebuild();
    let result;
    try {
      result = build();
    } catch (error) {
      this.cancelRebuild();
      throw error;
    }
    this.finishRebuild();
    return result;
  }

  _endRebuild() {
    if (this._rebuildDepth === 0) {
      throw Object.assign(new Error('Inline edit rebuild ended without beginning'), { code: 'inline-edit-not-begun' });
    }
    this._rebuildDepth -= 1;
    if (this._rebuildDepth !== 0) return false;
    this._resumed = null;
    return true;
  }
}

export function requireInlineEditState(inlineEdits, owner) {
  if (!(inlineEdits instanceof InlineEditState)) {
    throw new ContractError('inline-edit-state', `${owner} requires the shell's inline edit state`);
  }
  return inlineEdits;
}

function isRenderedModalFocusTarget(target) {
  if (!isAvailableModalFocusTarget(target)) return false;
  if (
    typeof target.matches === 'function' &&
    target.matches(':disabled')
  ) {
    return false;
  }
  if (
    typeof target.closest === 'function' &&
    target.closest('[inert], [aria-hidden="true"]') !== null
  ) {
    return false;
  }
  if (typeof window.getComputedStyle !== 'function') {
    throw new ContractError('modal-focus-style',
      'Modal rerender focus restoration requires getComputedStyle()'
    );
  }
  const style = window.getComputedStyle(target);
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    target.getClientRects().length > 0
  );
}

export function focusRenderedModalTarget(target) {
  if (!isRenderedModalFocusTarget(target)) return false;
  target.focus({ preventScroll: true });
  return document.activeElement === target;
}

export function restoreModalRerenderFocus(snapshot, root, closeTarget) {
  if (snapshot === null) return false;
  const focusables = listFocusableElements(root);
  let target = null;
  for (const key of snapshot.desiredKeys) {
    target = focusables.find(
      candidate => candidate.getAttribute(MODAL_FOCUS_KEY_ATTRIBUTE) === key
    ) ?? null;
    if (target !== null) break;
  }
  if (target === null) {
    const semanticMatches = focusables.filter(candidate => {
      if (candidate.tagName !== snapshot.tagName) return false;
      for (const [name, value] of Object.entries(snapshot.attributes)) {
        if (candidate.getAttribute(name) !== value) return false;
      }
      return (
        snapshot.text === '' ||
        toCleanString(candidate.textContent) === snapshot.text
      );
    });
    if (semanticMatches.length === 1) target = semanticMatches[0];
  }
  if (target !== null && focusRenderedModalTarget(target)) {
    restoreModalTextSelection(snapshot, target);
    return true;
  }
  if (focusRenderedModalTarget(closeTarget)) return true;
  throw Object.assign(new Error(
    'Modal rerender could not restore focus to its stable close control'
  ), { code: 'modal-focus-close' });
}

/**
 * Put the caret or selection back into the rebuilt copy of the text field the
 * viewer was typing in. Only the same field identity qualifies, and only while
 * the recorded range still fits its restored text.
 */
function restoreModalTextSelection(snapshot, target) {
  const { selection } = snapshot;
  if (
    selection === null ||
    snapshot.ownKey === null ||
    target.getAttribute(MODAL_FOCUS_KEY_ATTRIBUTE) !== snapshot.ownKey ||
    !(
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
    ) ||
    typeof target.selectionStart !== 'number' ||
    selection.end > target.value.length
  ) {
    return;
  }
  target.setSelectionRange(
    selection.start,
    selection.end,
    selection.direction
  );
}

export function focusEnabledPaginationControl(preferred, alternate) {
  for (const target of [preferred, alternate]) {
    if (focusRenderedModalTarget(target)) return target;
  }
  throw Object.assign(new Error(
    'Modal pagination could not focus either enabled navigation control'
  ), { code: 'modal-focus-navigation' });
}

export function isAvailableModalFocusTarget(target) {
  return (
    target instanceof HTMLElement &&
    target.isConnected &&
    typeof target.focus === 'function' &&
    !(
      target instanceof HTMLButtonElement &&
      target.disabled
    )
  );
}
