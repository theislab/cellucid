/**
 * @fileoverview The community annotation cluster dialog shell.
 *
 * Builds the dialog of the identity profile editor and the GitHub connection
 * flow: an app dialog (`ui/components/app-dialog.js`, which owns the
 * backdrop, Escape, the inert page, stacking and the return of focus) drawn as
 * a full-screen layer holding the community annotation card, with every
 * dialog's head; and the promise-shaped confirmation wrapper.
 *
 * The voting dialogs (`voting-modal-shell.js`) are app dialogs
 * built the same way; what differs is theirs alone: the primary/secondary
 * cascade, retiring their render lifecycle before the dialog leaves the page,
 * and the secondary's re-render with focus kept across each rebuild. Content
 * that handles Escape itself (an inline editor, the ORCID suggestions) calls
 * `preventDefault()` on the key, and the dialog stays open.
 * The community annotation browser specs open both and read them as the
 * modal `<dialog>` they are.
 *
 * @module ui/modules/community-annotation/modal-shell
 */

import { showConfirmDialog } from '../../components/confirm-dialog.js';
import { createDialogHead, wireAppDialog } from '../../components/app-dialog.js';
import { claimCommunityAnnotationModal } from './modal-owner.js';
import { el } from './dom.js';
import { runExactCleanup } from './cleanup.js';
import { onAbort, requireSignalOrNull } from '../../../../utils/abort.js';

/** Each cluster dialog's close, so content can close the dialog that holds it. */
const closeOf = new WeakMap();

export function removeOwningCommunityModal(content) {
  if (!content || typeof content.closest !== 'function') {
    throw Object.assign(new TypeError('Community annotation modal content must expose closest()'), { code: 'annotation-modal-content' });
  }
  const close = closeOf.get(content.closest('dialog.community-annotation-dialog'));
  if (typeof close !== 'function') {
    throw Object.assign(new Error('Community annotation modal close owner is unavailable'), { code: 'annotation-modal-close-owner' });
  }
  close();
}

/**
 * Run a content builder's cleanup (`content.__cellucidCleanup`), when it set one.
 * @param {HTMLElement} content
 */
function cleanUpContent(content) {
  const cleanup = content.__cellucidCleanup;
  if (cleanup === undefined || cleanup === null) return;
  if (typeof cleanup !== 'function') {
    throw Object.assign(new TypeError(
      'Community annotation modal content cleanup must be a function'
    ), { code: 'annotation-modal-cleanup' });
  }
  cleanup();
}

/**
 * Open one cluster dialog. It takes the page's one community annotation
 * place, closing the dialog that had it, unless it is opened `over` what is
 * on the page: a form that work already under way asks for (Publish asks for
 * the profile), whose own dialog must live on for that work to finish.
 *
 * @param {{title?: string, buildContent: (content: HTMLElement) => void, modalClassName?: string, returnFocusTo?: HTMLElement|null,
 *   returnFocusResolver?: (() => HTMLElement|null)|null, onClosed?: (() => void)|null, over?: boolean}} options
 */
export function showClusterModal({
  title,
  buildContent,
  modalClassName = '',
  returnFocusTo = null,
  returnFocusResolver = null,
  onClosed = null,
  over = false
}) {
  if (typeof buildContent !== 'function') {
    throw Object.assign(new TypeError('Community annotation modal requires a content builder'), { code: 'modal-content-builder' });
  }
  if (
    returnFocusTo !== null &&
    !(returnFocusTo instanceof HTMLElement)
  ) {
    throw Object.assign(new TypeError(
      'Community annotation modal return focus target must be an element or null'
    ), { code: 'modal-return-focus' });
  }
  if (
    returnFocusResolver !== null &&
    typeof returnFocusResolver !== 'function'
  ) {
    throw Object.assign(new TypeError(
      'Community annotation modal focus resolver must be a function or null'
    ), { code: 'modal-return-focus-resolver' });
  }
  if (onClosed !== null && typeof onClosed !== 'function') {
    throw Object.assign(new TypeError(
      'Community annotation modal close settlement must be a function or null'
    ), { code: 'modal-on-close' });
  }
  const dialog = el('dialog', { className: 'dialog-layer community-annotation-dialog' });
  const cls = String(modalClassName || '').trim();
  const modal = el('div', { className: `community-annotation-modal${cls ? ` ${cls}` : ''}` });

  const { head } = createDialogHead(dialog, { title: title || 'Community annotation' });

  const content = el('div', { className: 'community-annotation-modal-body' });
  try {
    buildContent(content);
  } catch (primaryError) {
    try {
      cleanUpContent(content);
    } catch (cleanupError) {
      throw new AggregateError(
        [primaryError, cleanupError],
        'Community annotation content creation and cleanup both failed'
      );
    }
    throw primaryError;
  }

  modal.appendChild(head);
  modal.appendChild(content);
  dialog.appendChild(modal);

  // Focus goes back to the opener, or (gone, or never focused: WebKit does
  // not focus a clicked button) to what the resolver names then.
  const prevFocus = returnFocusTo ?? document.activeElement;
  const returnFocus = () => (
    prevFocus instanceof HTMLElement &&
    prevFocus !== document.body &&
    prevFocus.isConnected &&
    !(prevFocus instanceof HTMLButtonElement && prevFocus.disabled)
      ? prevFocus
      : returnFocusResolver?.() ?? null
  );
  let releaseClaim = null;
  const owner = wireAppDialog(dialog, {
    onClose: () => {
      runExactCleanup('Community annotation modal teardown', [
        ['modal content', () => cleanUpContent(content)],
        ['modal dialog', () => dialog.remove()],
        ['modal close owner', () => closeOf.delete(dialog)],
        ['shared modal owner', releaseClaim === null ? null : () => {
          if (releaseClaim() !== true) {
            throw Object.assign(new Error(
              'Community annotation modal lost its exact owner before teardown'
            ), { code: 'annotation-modal-owner-lost' });
          }
        }],
        ['modal close settlement', onClosed]
      ]);
    }
  });
  const close = () => owner.close();
  closeOf.set(dialog, close);

  try {
    if (!over) releaseClaim = claimCommunityAnnotationModal(close);
    document.body.appendChild(dialog);
    owner.open(returnFocus);
    return { close, overlay: dialog, modal, content };
  } catch (primaryError) {
    try {
      if (dialog.open) {
        close();
      } else {
        runExactCleanup('Unopened community annotation modal rollback', [
          ['modal content', () => cleanUpContent(content)],
          ['modal dialog', () => dialog.remove()],
          ['modal close owner', () => closeOf.delete(dialog)],
          ['shared modal owner', releaseClaim === null ? null : () => releaseClaim()]
        ]);
      }
    } catch (rollbackError) {
      throw new AggregateError(
        [primaryError, rollbackError],
        'Community annotation modal creation and rollback failed'
      );
    }
    throw primaryError;
  }
}

export function confirmAsync({ title, message, confirmText, tone = 'danger', signal = null }) {
  requireSignalOrNull(signal, 'Community annotation confirmation signal');
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    let cancelDialog = null;
    let stopWaiting = () => {};
    const settle = value => {
      if (settled) return;
      settled = true;
      stopWaiting();
      resolve(value);
    };
    cancelDialog = showConfirmDialog({
      title,
      message,
      confirmText,
      tone,
      onConfirm: () => settle(true),
      onCancel: () => settle(false)
    });
    stopWaiting = onAbort(signal, () => {
      if (cancelDialog !== null) cancelDialog();
      else settle(false);
    });
  });
}
