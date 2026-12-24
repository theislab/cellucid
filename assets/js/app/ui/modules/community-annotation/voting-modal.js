/**
 * @fileoverview The community annotation voting dialog: one category's
 * suggestions and votes, opened from the legend. It holds the context it was
 * opened in (the dataset, the repository, the person), the drag of one
 * suggestion onto another, and the rebuild of its content when the session
 * changes. What it shows is `voting-detail.js`; the dialogs themselves are
 * `voting-modal-shell.js`.
 *
 * @module ui/modules/community-annotation/voting-modal
 */

import { notices } from '../../../../utils/notices.js';
import { getCommunityAnnotationSession } from '../../../community-annotations/session.js';
import {
  getCommunityAnnotationAccessStore,
  isAnnotationRepoConnected,
} from '../../../community-annotations/access-store.js';
import { ANNOTATION_CONNECTION_CHANGED_EVENT } from '../../../community-annotations/connection-events.js';
import {
  getCommunityAnnotationCacheContext,
  isAnnotationOpen,
} from '../../../community-annotations/runtime-context.js';
import { annotationCategories, annotationFieldKey } from '../../../community-annotations/field-names.js';
import { el } from './dom.js';
import { runExactCleanup } from './cleanup.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { onAbort } from '../../../../utils/abort.js';
import { createPressHold } from '../../core/press-hold.js';
import { ContractError, failureDetails, failureSentence } from '../../../../utils/errors.js';
import { showModal, resolvePrimaryModalCloseButton } from './voting-modal-shell.js';
import {
  captureModalRerenderFocus,
  captureModalDrafts,
  restoreModalDrafts,
  restoreModalRerenderFocus,
  unsentTextOf,
} from './modal-rerender.js';
import { activeSuggestionMergeDrag } from './suggestion-card.js';
import { buildVotingDetail } from './voting-detail.js';

function requireVotingContext(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContractError('voting-object', `${label} must be an object`);
  }
  const expectedKeys = [
    'datasetId',
    'repoRef',
    'simulated',
    'userId',
    'userKey'
  ];
  const actualKeys = Object.keys(value).sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    !actualKeys.every((key, index) => key === expectedKeys[index])
  ) {
    throw new ContractError('voting-context-keys', `${label} must expose the exact cache-context keys`);
  }
  for (const key of ['datasetId', 'repoRef']) {
    const entry = value[key];
    if (
      entry !== null &&
      (
        typeof entry !== 'string' ||
        entry.length === 0 ||
        entry !== entry.trim()
      )
    ) {
      throw new ContractError('voting-context-text', `${label}.${key} must be an exact string or null`);
    }
  }
  if (
    typeof value.userKey !== 'string' ||
    value.userKey.length === 0 ||
    value.userKey !== value.userKey.trim()
  ) {
    throw new ContractError('voting-context-user-key', `${label}.userKey must be an exact string`);
  }
  if (
    value.userId !== null &&
    (
      !Number.isSafeInteger(value.userId) ||
      value.userId < 1
    )
  ) {
    throw new ContractError('voting-context-user-id',
      `${label}.userId must be a positive safe integer or null`
    );
  }
  if (typeof value.simulated !== 'boolean') {
    throw new ContractError('voting-context-simulated', `${label}.simulated must be boolean`);
  }
  return value;
}

export function createCommunityAnnotationVotingContextLease(context) {
  if (typeof AbortController !== 'function') {
    throw new ContractError('abort-controller-unavailable',
      'Community voting context ownership requires AbortController'
    );
  }
  const source = requireVotingContext(
    context,
    'Community voting opening context'
  );
  const openingContext = Object.freeze({
    datasetId: source.datasetId,
    repoRef: source.repoRef,
    simulated: source.simulated,
    userId: source.userId,
    userKey: source.userKey
  });
  const controller = new AbortController();
  return Object.freeze({
    context: openingContext,
    signal: controller.signal,
    isCurrent(candidate) {
      const current = requireVotingContext(
        candidate,
        'Community voting current context'
      );
      return (
        !controller.signal.aborted &&
        current.datasetId === openingContext.datasetId &&
        current.repoRef === openingContext.repoRef &&
        current.simulated === openingContext.simulated &&
        current.userId === openingContext.userId &&
        current.userKey === openingContext.userKey
      );
    },
    retire() {
      if (!controller.signal.aborted) controller.abort();
    }
  });
}

export function openCommunityAnnotationVotingModal({
  state,
  defaultFieldKey = null,
  defaultCatIdx = null,
  returnFocusTo = null,
  returnFocusResolver = null
} = {}) {
  if (!state) return null;

  const focusField = toCleanString(defaultFieldKey) || null;
  const focusCatIdx = Number.isInteger(defaultCatIdx) && defaultCatIdx >= 0 ? defaultCatIdx : null;

  if (!focusField || focusCatIdx == null) {
    notices.error('No category selected for voting', { category: 'annotation' });
    return null;
  }

  const session = getCommunityAnnotationSession();
  if (typeof session.getDatasetId !== 'function') {
    throw new ContractError('voting-session-method', 'Community voting requires session.getDatasetId()');
  }
  const datasetId = session.getDatasetId();
  // Hide the entire voting UX unless a repo is connected (or dev simulate is enabled).
  if (!isAnnotationOpen({ datasetId })) return null;
  const contextLease = createCommunityAnnotationVotingContextLease(getCommunityAnnotationCacheContext({ datasetId }));

  /** @type {{close?: Function, overlay?: HTMLElement, modal?: HTMLElement, content?: HTMLElement} | null} */
  let ref = null;
  let retireModalLifecycle = null;
  ref = showModal({
    title: 'Community voting',
    returnFocusTo,
    returnFocusResolver,
    onClose: () => {
      if (retireModalLifecycle !== null) retireModalLifecycle();
    },
    buildContent: (content) => {
      const status = el('p', { className: 'status-line', 'aria-live': 'polite', text: '' });
      content.appendChild(status);

      let cleaned = false;
      let unsubscribeChanged = null;
      let unsubscribeContextChanged = null;
      let renderVersion = 0;
      let retireActiveDetail = null;
      /** @type {{suggestionPage: number, drafts: Map<string, string>, inlineEdits: import('./modal-rerender.js').InlineEditState}} */
      const viewState = {
        suggestionPage: 0,
        ...unsentTextOf(contextLease.context, ['voting', focusField, focusCatIdx])
      };

      const cleanupModalLifecycle = () => {
        if (cleaned) return;
        cleaned = true;
        renderVersion += 1;
        runExactCleanup('Community voting owned lifecycle teardown', [
          ['unsent text', () => captureModalDrafts(content, viewState.drafts)],
          ['active voting detail', retireActiveDetail],
          ['field-load and DOM event lifecycle', contextLease.retire],
          ['session change subscription', unsubscribeChanged],
          ['session context subscription', unsubscribeContextChanged]
        ]);
        unsubscribeChanged = null;
        unsubscribeContextChanged = null;
        retireActiveDetail = null;
      };
      retireModalLifecycle = cleanupModalLifecycle;

      const closeForRetiredContext = () => {
        if (cleaned) return;
        if (ref !== null && typeof ref.close === 'function') {
          ref.close();
          return;
        }
        cleanupModalLifecycle();
      };
      const retainsModalContext = () => {
        if (cleaned || contextLease.signal.aborted) return false;
        const currentDatasetId = session.getDatasetId();
        const current = getCommunityAnnotationCacheContext({
          datasetId: currentDatasetId
        });
        if (
          !contextLease.isCurrent(current) ||
          !isAnnotationRepoConnected(current.datasetId, current.userKey)
        ) {
          closeForRetiredContext();
          return false;
        }
        return true;
      };

      const autoScrollMargin = 48;
      const autoScrollMaxPx = 28;
      const autoScrollMinPx = 6;
      const dragAutoScroll = (clientY) => {
        if (!activeSuggestionMergeDrag) return;
        if (!getCommunityAnnotationAccessStore().isAuthor()) return;
        if (!Number.isFinite(clientY)) return;
        if (content.scrollHeight <= content.clientHeight) return;
        const rect = content.getBoundingClientRect();
        if (!rect || !Number.isFinite(rect.top) || !Number.isFinite(rect.bottom)) {
          throw new ContractError('voting-drag-bounds', 'Community voting drag scrolling requires exact bounds');
        }
        const topZone = rect.top + autoScrollMargin;
        const bottomZone = rect.bottom - autoScrollMargin;
        let delta = 0;
        if (clientY < topZone) {
          const t = Math.min(1, Math.max(0, (topZone - clientY) / autoScrollMargin));
          delta = -Math.ceil(autoScrollMinPx + t * (autoScrollMaxPx - autoScrollMinPx));
        } else if (clientY > bottomZone) {
          const t = Math.min(1, Math.max(0, (clientY - bottomZone) / autoScrollMargin));
          delta = Math.ceil(autoScrollMinPx + t * (autoScrollMaxPx - autoScrollMinPx));
        }
        if (delta) content.scrollTop += delta;
      };
      if (typeof requestAnimationFrame !== 'function') {
        throw new ContractError('voting-animation-frame', 'Community voting drag scrolling requires requestAnimationFrame()');
      }
      let latestY = null;
      let rafPending = false;
      const onDragOver = (e) => {
        latestY = e.clientY;
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
          try {
            dragAutoScroll(latestY);
          } finally {
            rafPending = false;
          }
        });
      };
      const onDropOrLeave = () => {
        latestY = null;
      };
      content.addEventListener('dragover', onDragOver, { signal: contextLease.signal });
      content.addEventListener('drop', onDropOrLeave, { signal: contextLease.signal });
      content.addEventListener('dragleave', onDropOrLeave, { signal: contextLease.signal });

      let isFirstRender = true;
      const replaceContentWithStatus = (message) => {
        const focusSnapshot = captureModalRerenderFocus(content);
        captureModalDrafts(content, viewState.drafts);
        content.innerHTML = '';
        content.appendChild(status);
        status.textContent = message;
        restoreModalRerenderFocus(
          focusSnapshot,
          content,
          resolvePrimaryModalCloseButton()
        );
      };
      const renderFocused = async () => {
        const myVersion = ++renderVersion;
        if (retireActiveDetail !== null) {
          retireActiveDetail();
          retireActiveDetail = null;
        }
        if (!retainsModalContext()) return;

        // Only show loading state on first render - subsequent renders keep old content visible
        if (isFirstRender) {
          content.innerHTML = '';
          content.appendChild(status);
          status.textContent = 'Loading…';
        }

        // The field and its categories by their names in the repository (the
        // dataset's): a local rename is shown, never voted under.
        const fields = state.getFields?.() || [];
        const fieldIndex = fields.findIndex((f) => f && f._isDeleted !== true && f.kind === 'category' && annotationFieldKey(f) === focusField);
        if (fieldIndex < 0) {
          replaceContentWithStatus('Field not found in current dataset.');
          return;
        }
        const fieldOwner = fields[fieldIndex];
        try {
          await state.ensureFieldLoaded?.(fieldIndex, {
            signal: contextLease.signal,
            silent: true
          });
        } catch (err) {
          if (
            contextLease.signal.aborted ||
            myVersion !== renderVersion ||
            !retainsModalContext()
          ) {
            return;
          }
          replaceContentWithStatus(failureSentence(err));
          return;
        }

        // Bail if a newer render started while we were loading
        if (
          contextLease.signal.aborted ||
          myVersion !== renderVersion ||
          !retainsModalContext()
        ) {
          return;
        }

        isFirstRender = false;

        const field = state.getFields?.()?.[fieldIndex] || null;
        if (field !== fieldOwner) return;
        const categories = annotationCategories(field);
        const shownCategories = Array.isArray(field?.categories) ? field.categories : [];
        if (focusCatIdx >= categories.length) {
          replaceContentWithStatus(
            'Category not found in current dataset.'
          );
          return;
        }
        if (typeof session.setFieldCategories !== 'function') {
          throw new ContractError('voting-session-method', 'Community voting requires session.setFieldCategories()');
        }
        if (!retainsModalContext()) return;
        session.setFieldCategories(focusField, categories);
        if (
          myVersion !== renderVersion ||
          !retainsModalContext()
        ) {
          return;
        }
        const catLabel = String(categories[focusCatIdx]);

        // Build new content then swap atomically to avoid flashing
        const detailController = new AbortController();
        let stopRetiring = () => {};
        const retireDetail = () => {
          stopRetiring();
          if (!detailController.signal.aborted) {
            detailController.abort(contextLease.signal.reason);
          }
        };
        stopRetiring = onAbort(contextLease.signal, retireDetail);
        const detailLifecycle = {
          signal: detailController.signal,
          isCurrent: () => (
            !cleaned &&
            !detailController.signal.aborted &&
            myVersion === renderVersion &&
            retainsModalContext()
          )
        };
        const newContent = document.createDocumentFragment();
        viewState.inlineEdits.beginRebuild();
        try {
          const shownLabel = String(shownCategories[focusCatIdx]);
          const renamed = field.key !== focusField || shownLabel !== catLabel;
          newContent.appendChild(el('div', {
            className: 'community-annotation-inline-help',
            text: `${field.key} • ${shownLabel}${renamed ? ` (in the repository: ${focusField} • ${catLabel})` : ''}`,
          }));
          newContent.appendChild(buildVotingDetail({
            session,
            state,
            field,
            fieldKey: focusField,
            catIdx: focusCatIdx,
            lifecycle: detailLifecycle,
            viewState
          }));
        } catch (error) {
          viewState.inlineEdits.cancelRebuild();
          retireDetail();
          throw error;
        }
        if (
          detailController.signal.aborted ||
          myVersion !== renderVersion ||
          !retainsModalContext()
        ) {
          viewState.inlineEdits.cancelRebuild();
          retireDetail();
          return;
        }

        const focusSnapshot = captureModalRerenderFocus(content);
        captureModalDrafts(content, viewState.drafts);
        retireActiveDetail = retireDetail;
        content.innerHTML = '';
        content.appendChild(newContent);
        viewState.inlineEdits.finishRebuild();
        restoreModalDrafts(content, viewState.drafts);
        restoreModalRerenderFocus(
          focusSnapshot,
          content,
          resolvePrimaryModalCloseButton()
        );
      };

      const requestFocusedRender = () => {
        void renderFocused().catch((error) => {
          if (
            cleaned ||
            contextLease.signal.aborted ||
            !retainsModalContext()
          ) {
            return;
          }
          const message = failureSentence(error);
          replaceContentWithStatus(message);
          notices.error(message, {
            category: 'annotation',
            ...failureDetails(error),
          });
        });
      };

      if (typeof session.on !== 'function') {
        throw new ContractError('voting-session-method', 'Community voting requires session.on()');
      }
      // A change waits for a press in the dialog to end (`press-hold.js`).
      const holdForPress = createPressHold(content, contextLease.signal);
      unsubscribeChanged = session.on('changed', () => {
        if (retainsModalContext()) holdForPress(requestFocusedRender);
      });
      if (typeof unsubscribeChanged !== 'function') {
        throw new ContractError('voting-unsubscribe', 'Community voting subscription must return an unsubscribe function');
      }
      unsubscribeContextChanged = session.on('context:changed', () => {
        retainsModalContext();
      });
      if (typeof unsubscribeContextChanged !== 'function') {
        throw new ContractError('voting-unsubscribe',
          'Community voting context subscription must return an unsubscribe function'
        );
      }

      // The lifecycle ends with the dialog: every close runs the shell's
      // onClose (above) before the dialog leaves the page.
      requestFocusedRender();

      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        throw new ContractError('voting-event-listener', 'Community voting requires window.addEventListener()');
      }
      window.addEventListener(
        ANNOTATION_CONNECTION_CHANGED_EVENT,
        retainsModalContext,
        { signal: contextLease.signal }
      );
    }
  });

  return ref;
}
