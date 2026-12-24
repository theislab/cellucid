/**
 * @fileoverview The voting dialogs' shells: the primary one, the details
 * dialog over it (comments, merged suggestions, an edit), whose content is
 * built again in place, and a confirmation owned by either. Closing the
 * primary closes the details first, and focus goes back to what opened each.
 *
 * @module ui/modules/community-annotation/voting-modal-shell
 */

import { showConfirmDialog } from '../../components/confirm-dialog.js';
import { createDialogHead, wireAppDialog } from '../../components/app-dialog.js';
import { getCommunityAnnotationCacheContext } from '../../../community-annotations/runtime-context.js';
import { claimCommunityAnnotationModal } from './modal-owner.js';
import { el } from './dom.js';
import { runExactCleanup } from './cleanup.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { onAbort } from '../../../../utils/abort.js';
import { createPressHold } from '../../core/press-hold.js';
import { ContractError } from '../../../../utils/errors.js';
import {
  captureModalRerenderFocus,
  captureModalDrafts,
  restoreModalDrafts,
  InlineEditState,
  restoreModalRerenderFocus,
  unsentTextOf,
  isAvailableModalFocusTarget,
} from './modal-rerender.js';

/** @type {{close: Function} | null} */
let activeVotingModal = null;

/**
 * Focus goes back to `prevFocus` when it can still take it, else to what the
 * resolver names at close time.
 *
 * @param {Element|null} prevFocus
 * @param {(() => HTMLElement|null)|null} resolver
 * @returns {() => HTMLElement|null}
 */
function returnFocusTarget(prevFocus, resolver) {
  return () => (isAvailableModalFocusTarget(prevFocus) ? prevFocus : resolver?.() ?? null);
}

/**
 * The voting dialog's shell: an app dialog (`components/app-dialog.js`) drawn
 * as a full-screen layer holding the community annotation card, like the
 * cluster dialogs (`community-annotation/modal-shell.js`). Its own: closing
 * first closes the details dialog over it, and its render lifecycle
 * (`onClose`) retires before the dialog leaves the page, because its content
 * holds abortable field loads that must not observe a detached tree.
 * `community-annotation-cap-voting.spec.mjs` walks it.
 */
export function showModal({
  title,
  buildContent,
  onClose = null,
  returnFocusTo = null,
  returnFocusResolver = null
}) {
  if (typeof buildContent !== 'function') {
    throw new ContractError('modal-content-builder', 'Community annotation modal requires a content builder');
  }
  if (onClose !== null && typeof onClose !== 'function') {
    throw new ContractError('modal-on-close',
      'Community annotation modal onClose must be a function or exact null'
    );
  }
  if (
    returnFocusTo !== null
    && !(returnFocusTo instanceof HTMLElement)
  ) {
    throw new ContractError('modal-return-focus',
      'Community annotation voting return focus target must be an element or null'
    );
  }
  if (
    returnFocusResolver !== null
    && typeof returnFocusResolver !== 'function'
  ) {
    throw new ContractError('modal-return-focus-resolver',
      'Community annotation voting focus resolver must be a function or null'
    );
  }

  const dialog = el('dialog', { className: 'dialog-layer community-annotation-dialog' });
  const modal = el('div', { className: 'community-annotation-modal' });

  const { head, closeButton } = createDialogHead(dialog, { title: title || 'Community voting' });

  const content = el('div', { className: 'community-annotation-modal-body' });
  modal.appendChild(head);
  modal.appendChild(content);
  dialog.appendChild(modal);

  const prevFocus = returnFocusTo ?? document.activeElement;
  let releaseOwner = null;
  let modalReference = null;
  const closeSecondary = () => {
    if (activeSecondaryModal === null) return;
    if (typeof activeSecondaryModal.close !== 'function') {
      throw new ContractError('modal-secondary-close', 'Active secondary modal must expose close()');
    }
    activeSecondaryModal.close();
  };
  const owner = wireAppDialog(dialog, {
    onClose: () => {
      runExactCleanup('Community annotation voting modal teardown', [
        ['secondary modal', closeSecondary],
        ['owned modal lifecycle', onClose],
        ['modal dialog', () => dialog.remove()],
        ['shared modal owner', releaseOwner === null ? null : () => {
          const release = releaseOwner;
          releaseOwner = null;
          if (release() !== true) {
            throw Object.assign(new Error(
              'Community annotation voting modal lost its exact shared owner'
            ), { code: 'modal-owner-lost' });
          }
        }],
        ['active voting modal', () => {
          if (activeVotingModal === modalReference) activeVotingModal = null;
        }]
      ]);
    }
  });
  // The details dialog over this one closes first, so focus comes back
  // into this dialog before it hands focus back to its own opener. Closing
  // again, or after Escape closed it, only settles what is left.
  const close = () => {
    closeSecondary();
    owner.close();
  };

  let contentBuilt = false;
  try {
    buildContent(content);
    contentBuilt = true;
    releaseOwner = claimCommunityAnnotationModal(close);
    document.body.appendChild(dialog);
    owner.open(returnFocusTarget(prevFocus, returnFocusResolver), { focus: closeButton });
    modalReference = { close, overlay: dialog, modal, content };
    // Closed while it opened (`wireAppDialog`): its onClose has run already.
    if (dialog.open) activeVotingModal = modalReference;
    return modalReference;
  } catch (error) {
    const errors = [error];
    try {
      if (dialog.open) {
        close();
      } else {
        runExactCleanup('Unopened community annotation voting modal rollback', [
          ['owned modal lifecycle', contentBuilt || onClose !== null ? onClose : null],
          ['modal dialog', () => dialog.remove()],
          ['shared modal owner', releaseOwner === null ? null : () => releaseOwner()]
        ]);
      }
    } catch (cleanupError) {
      errors.push(cleanupError);
    }
    if (errors.length === 1) throw error;
    throw new AggregateError(
      errors,
      'Community annotation voting modal creation and rollback failed'
    );
  }
}

/** @type {{close?: Function} | null} */
let activeSecondaryModal = null;

export function lifecycleIsCurrent(lifecycle) {
  if (lifecycle === null || lifecycle === undefined) return true;
  return (
    !lifecycle.signal?.aborted &&
    typeof lifecycle.isCurrent === 'function' &&
    lifecycle.isCurrent()
  );
}

export function showOwnedConfirmDialog(lifecycle, options) {
  if (!lifecycleIsCurrent(lifecycle)) return null;
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractError('modal-confirm-options', 'Owned confirmation options must be an object');
  }
  const {
    returnFocusTo = document.activeElement,
    ...dialogOptions
  } = options;
  if (
    returnFocusTo !== null &&
    !(returnFocusTo instanceof HTMLElement)
  ) {
    throw new ContractError('modal-return-focus',
      'Owned confirmation return focus target must be an element or exact null'
    );
  }
  let settled = false;
  let cancelHandle = null;
  const signal = lifecycle?.signal ?? null;
  const restoreReturnFocus = () => {
    if (
      lifecycleIsCurrent(lifecycle) &&
      isAvailableModalFocusTarget(returnFocusTo)
    ) {
      returnFocusTo.focus();
    }
  };
  let stopWaiting = () => {};
  const release = () => {
    if (settled) return false;
    settled = true;
    stopWaiting();
    return true;
  };
  try {
    cancelHandle = showConfirmDialog({
      ...dialogOptions,
      onConfirm: (value) => {
        if (!release() || !lifecycleIsCurrent(lifecycle)) return;
        restoreReturnFocus();
        try {
          dialogOptions.onConfirm?.(value);
        } finally {
          restoreReturnFocus();
        }
      },
      onCancel: () => {
        if (!release()) return;
        try {
          dialogOptions.onCancel?.();
        } finally {
          restoreReturnFocus();
        }
      }
    });
  } catch (error) {
    release();
    throw error;
  }
  // Registered once the dialog exists: an owner retired while it opened
  // closes it at once.
  stopWaiting = onAbort(signal, () => {
    if (settled) return;
    if (cancelHandle !== null) {
      cancelHandle();
      return;
    }
    release();
  });
  return cancelHandle;
}

export function resolvePrimarySuggestionAction(action, suggestionId) {
  const ownerOverlay = activeVotingModal?.overlay ?? null;
  if (
    !(ownerOverlay instanceof HTMLElement) ||
    !ownerOverlay.isConnected
  ) {
    return null;
  }
  const wantedAction = toCleanString(action);
  const wantedSuggestionId = toCleanString(suggestionId);
  if (!wantedAction || !wantedSuggestionId) return null;
  const candidates = ownerOverlay.querySelectorAll(
    'button[data-secondary-action][data-suggestion-id]'
  );
  for (const candidate of candidates) {
    if (
      candidate instanceof HTMLButtonElement &&
      candidate.dataset.secondaryAction === wantedAction &&
      candidate.dataset.suggestionId === wantedSuggestionId &&
      isAvailableModalFocusTarget(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

export function resolvePrimaryModalCloseButton() {
  const ownerOverlay = activeVotingModal?.overlay ?? null;
  if (
    !(ownerOverlay instanceof HTMLElement) ||
    !ownerOverlay.isConnected
  ) {
    return null;
  }
  const target = ownerOverlay.querySelector('[data-dialog-close]');
  return isAvailableModalFocusTarget(target) ? target : null;
}

/**
 * The details dialog over the voting one.
 *
 * @param {Object} options
 * @param {string} options.title
 * @param {Function} options.buildContent
 * @param {Object|null} [options.session] - The annotation session, whose changes build the content again
 * @param {ReadonlyArray<string|number>|null} [options.place] - Of a session's dialog a person writes in: what it shows,
 *   which its unsent text is kept by (`unsentTextOf`)
 * @param {HTMLElement|null} [options.returnFocusTo]
 * @param {(() => HTMLElement|null)|null} [options.returnFocusResolver]
 */
export function showSecondaryModal({
  title,
  buildContent,
  session = null,
  place = null,
  returnFocusTo = null,
  returnFocusResolver = null
}) {
  if (typeof buildContent !== 'function') {
    throw new ContractError('modal-content-builder', 'Secondary modal requires a content builder');
  }
  if (
    returnFocusTo !== null &&
    !(returnFocusTo instanceof HTMLElement)
  ) {
    throw new ContractError('modal-return-focus',
      'Secondary modal return focus target must be an element or exact null'
    );
  }
  if (
    returnFocusResolver !== null &&
    typeof returnFocusResolver !== 'function'
  ) {
    throw new ContractError('modal-return-focus-resolver',
      'Secondary modal return focus resolver must be a function or exact null'
    );
  }
  if (activeSecondaryModal !== null) {
    activeSecondaryModal.close();
  }
  activeSecondaryModal = null;

  const dialog = el('dialog', { className: 'dialog-layer community-annotation-dialog community-annotation-details-dialog' });
  const modal = el('div', { className: 'community-annotation-modal community-annotation-secondary-modal' });

  const { head, closeButton } = createDialogHead(dialog, { title: title || 'Details' });

  const content = el('div', { className: 'community-annotation-modal-body' });

  modal.appendChild(head);
  modal.appendChild(content);
  dialog.appendChild(modal);

  let unsubscribe = null;
  let closed = false;
  const lifecycleController = new AbortController();
  let renderController = null;
  let renderGeneration = 0;
  const modalLifecycle = {
    signal: lifecycleController.signal,
    isCurrent: () => (
      !closed &&
      !lifecycleController.signal.aborted &&
      dialog.isConnected
    )
  };
  const prevFocus = returnFocusTo ?? document.activeElement;
  const { drafts, inlineEdits } = place === null
    ? { drafts: new Map(), inlineEdits: new InlineEditState() }
    : unsentTextOf(getCommunityAnnotationCacheContext({ datasetId: session.getDatasetId() }), place);

  const render = () => {
    renderGeneration += 1;
    if (renderController !== null && !renderController.signal.aborted) {
      renderController.abort();
    }
    const generation = renderGeneration;
    renderController = new AbortController();
    const ownedController = renderController;
    // The modal's lifecycle ends this render; a render that ends first
    // stops listening to it.
    const stopRelay = onAbort(lifecycleController.signal, () => {
      if (!ownedController.signal.aborted) ownedController.abort();
    });
    onAbort(ownedController.signal, stopRelay);
    const lifecycle = {
      signal: ownedController.signal,
      isCurrent: () => (
        !closed &&
        !ownedController.signal.aborted &&
        generation === renderGeneration &&
        renderController === ownedController &&
        dialog.isConnected
      )
    };
    const focusSnapshot = captureModalRerenderFocus(content);
    captureModalDrafts(content, drafts);
    content.innerHTML = '';
    try {
      inlineEdits.rebuild(
        () => buildContent(content, { close, lifecycle, inlineEdits })
      );
      restoreModalDrafts(content, drafts);
      restoreModalRerenderFocus(focusSnapshot, content, closeButton);
    } finally {
      // Render ownership remains active until the next render or modal close.
    }
  };

  const owner = wireAppDialog(dialog, {
    onClose: () => {
      closed = true;
      runExactCleanup('Community annotation secondary modal teardown', [
        ['unsent text', () => captureModalDrafts(content, drafts)],
        [
          'secondary modal lifecycle',
          () => {
            if (!lifecycleController.signal.aborted) {
              lifecycleController.abort();
            }
            if (
              renderController !== null &&
              !renderController.signal.aborted
            ) {
              renderController.abort();
            }
          }
        ],
        ['session subscription', unsubscribe],
        ['secondary modal dialog', () => dialog.remove()],
        ['active secondary modal', () => {
          if (activeSecondaryModal !== null && activeSecondaryModal.close === close) {
            activeSecondaryModal = null;
          }
        }]
      ]);
    }
  });
  const close = () => owner.close();

  // Focus goes back to the opener, else to what the resolver names, else to
  // the voting dialog's Close under it.
  const returnFocus = () => {
    const target = returnFocusTarget(prevFocus, returnFocusResolver)();
    if (target !== null && !(target instanceof HTMLElement)) {
      throw new ContractError('modal-return-focus-resolver',
        'Secondary modal return focus resolver must return an element or exact null'
      );
    }
    return isAvailableModalFocusTarget(target) ? target : resolvePrimaryModalCloseButton();
  };

  try {
    document.body.appendChild(dialog);
    owner.open(returnFocus, { focus: closeButton });
    // Closed while it opened (`wireAppDialog`): its onClose has run already,
    // and a subscription taken now would outlive it.
    if (!dialog.open) return { close, overlay: dialog, modal, content };
    activeSecondaryModal = { close, overlay: dialog, lifecycle: modalLifecycle };

    if (session && typeof session.on === 'function') {
      // A change waits for a press in the dialog to end (`press-hold.js`).
      const holdForPress = createPressHold(content, lifecycleController.signal);
      unsubscribe = session.on('changed', () => holdForPress(render));
      if (typeof unsubscribe !== 'function') {
        throw new ContractError('voting-unsubscribe', 'Secondary modal session subscription must return an unsubscribe function');
      }
    }

    render();
  } catch (primaryError) {
    try {
      if (dialog.open) close();
      else dialog.remove();
    } catch (cleanupError) {
      throw new AggregateError(
        [primaryError, cleanupError],
        'Secondary modal rendering and teardown both failed'
      );
    }
    throw primaryError;
  }

  return { close, overlay: dialog, modal, content };
}
