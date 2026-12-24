/**
 * @fileoverview The comments on a suggestion: the dialog that lists them, by
 * page, and one comment with its editor.
 *
 * @module ui/modules/community-annotation/suggestion-comments
 */

import { notices } from '../../../../utils/notices.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { el } from './dom.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { buttonClassName } from '../../components/controls.js';
import { ContractError } from '../../../../utils/errors.js';
import { focusField } from '../../core/focus-field.js';
import {
  showOwnedConfirmDialog,
  resolvePrimarySuggestionAction,
  showSecondaryModal,
} from './voting-modal-shell.js';
import {
  createModalFocusKey,
  ownModalFocusKey,
  requireInlineEditState,
  focusRenderedModalTarget,
  focusEnabledPaginationControl,
} from './modal-rerender.js';
import { charCountText, formatRelativeTime } from './voting-parts.js';

export function formatCommentAuthorHandle(session, username) {
  if (
    typeof username !== 'string' ||
    username.length === 0 ||
    username !== username.trim() ||
    username.startsWith('@')
  ) {
    throw new ContractError('voting-author-username', 'Comment author username must be an exact handle');
  }
  if (!session || typeof session.getKnownUserProfile !== 'function') {
    throw new ContractError('voting-author-profile-reader', 'Comment author formatting requires getKnownUserProfile()');
  }
  const prof = session.getKnownUserProfile(username);
  const login = prof?.login ?? '';
  if (typeof login !== 'string' || login !== login.trim()) {
    throw new ContractError('voting-author-login', 'Known comment author login must be an exact string');
  }
  const handle = login || username;
  // The whole handle: a GitHub login is at most 39 characters.
  return `@${handle}`;
}

export function compareCodeUnitText(left, right) {
  const a = toCleanString(left);
  const b = toCleanString(right);
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function renderComment({
  session,
  fieldKey,
  catIdx,
  suggestionId,
  comment,
  inlineEdits,
  lifecycle = null,
  canInteract = true,
  onUpdate
}) {
  requireInlineEditState(inlineEdits, 'Comment rendering');
  const isCurrent = () => (
    lifecycle === null ||
    (
      !lifecycle.signal?.aborted &&
      typeof lifecycle.isCurrent === 'function' &&
      lifecycle.isCurrent()
    )
  );
  const isOwn = session.isMyComment(comment?.authorUsername);
  const commentEl = el('div', { className: `community-annotation-comment${isOwn ? ' is-own' : ''}` });
  const commentFocusPrefix = createModalFocusKey(
    'comment',
    fieldKey,
    catIdx,
    suggestionId,
    comment?.id
  );

  const header = el('div', { className: 'community-annotation-comment-header' });
  const author = el('span', { className: 'community-annotation-comment-author', text: formatCommentAuthorHandle(session, comment?.authorUsername || '') });
  const time = el('span', { className: 'community-annotation-comment-time' });
  const edited = comment?.editedAt ? ' (edited)' : '';
  time.textContent = formatRelativeTime(comment?.editedAt || comment?.createdAt) + edited;
  header.appendChild(author);
  header.appendChild(time);
  commentEl.appendChild(header);

  const textEl = el('div', { className: 'community-annotation-comment-text', text: comment?.text || '' });
  commentEl.appendChild(textEl);

  if (isOwn && canInteract) {
    const actions = el('div', { className: 'community-annotation-comment-actions' });
    const editBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Edit' });
    const deleteBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Delete' });
    const editFocusKey = `${commentFocusPrefix}:edit`;
    ownModalFocusKey(editBtn, editFocusKey);
    ownModalFocusKey(deleteBtn, `${commentFocusPrefix}:delete`);

    const openEditor = (text) => {
      const form = el('div', { className: 'community-annotation-comment-form' });
      const input = el('textarea', {
        className: 'obs-select community-annotation-textarea',
        'aria-label': 'Edit comment',
        placeholder: 'Edit comment…',
      });
      ownModalFocusKey(input, `${commentFocusPrefix}:edit-input`, {
        restoreKey: editFocusKey
      });
      input.value = text;

      const charCounter = el('div', { className: 'community-annotation-char-counter', text: charCountText(input.value.length) });
      input.addEventListener('input', () => {
        charCounter.textContent = charCountText(input.value.length);
        inlineEdits.set(editFocusKey, 'text', input.value);
      });

      const formActions = el('div', { className: 'community-annotation-comment-form-actions' });
      const saveBtn = el('button', { type: 'button', className: buttonClassName('quiet-primary'), text: 'Save' });
      const cancelBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Cancel' });
      ownModalFocusKey(saveBtn, `${commentFocusPrefix}:save`, {
        restoreKey: editFocusKey
      });
      ownModalFocusKey(cancelBtn, `${commentFocusPrefix}:cancel`, {
        restoreKey: editFocusKey
      });

      saveBtn.addEventListener('click', () => {
        if (!isCurrent()) return;
        const newText = input.value.trim();
        if (!newText) return;
        focusRenderedModalTarget(saveBtn);
        const ok = inlineEdits.commit(
          editFocusKey,
          () => session.editComment(fieldKey, catIdx, suggestionId, comment.id, newText)
        );
        if (ok) {
          notices.success('Comment updated', { category: 'annotation', duration: 1500 });
          onUpdate?.();
        } else {
          notices.error('Failed to update comment', { category: 'annotation' });
        }
      });

      cancelBtn.addEventListener('click', () => {
        inlineEdits.close(editFocusKey);
        onUpdate?.();
      });

      formActions.appendChild(saveBtn);
      formActions.appendChild(cancelBtn);
      form.appendChild(input);
      form.appendChild(charCounter);
      form.appendChild(formActions);

      commentEl.innerHTML = '';
      commentEl.appendChild(form);
      return input;
    };

    editBtn.addEventListener('click', () => {
      const text = comment?.text || '';
      inlineEdits.open(editFocusKey, {
        anchorId: comment?.id,
        noun: 'comment',
        values: { text }
      });
      focusField(openEditor(text));
    });

    deleteBtn.addEventListener('click', () => {
      showOwnedConfirmDialog(lifecycle, {
        title: 'Delete comment?',
        message: 'This will remove your comment. This action cannot be undone.',
        confirmText: 'Delete',
        returnFocusTo: deleteBtn,
        onConfirm: () => {
          if (!isCurrent()) return;
          const ok = session.deleteComment(fieldKey, catIdx, suggestionId, comment.id);
          if (ok) {
            notices.success('Comment deleted', { category: 'annotation', duration: 1500 });
            onUpdate?.();
          } else {
            notices.error('Failed to delete comment', { category: 'annotation' });
          }
        }
      });
    });

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    commentEl.appendChild(actions);

    const resumed = inlineEdits.resume(editFocusKey);
    if (resumed !== null) openEditor(resumed.text);
  }

  return commentEl;
}

export function openSuggestionCommentsModal({
  session,
  fieldKey,
  catIdx,
  suggestion,
  canInteract,
  returnFocusTo = null
}) {
  const pageSize = 25;
  let page = 0;
  const suggestionId = toCleanString(suggestion?.id);
  showSecondaryModal({
    title: `Comments · ${toCleanString(suggestion?.label) || 'Suggestion'}`,
    session,
    place: ['comments', fieldKey, catIdx, suggestionId],
    returnFocusTo,
    returnFocusResolver: () => resolvePrimarySuggestionAction(
      'comments',
      suggestionId
    ),
    buildContent: (content, { lifecycle, inlineEdits }) => {
      const comments = session.getComments(fieldKey, catIdx, suggestion?.id);
      if (!Array.isArray(comments)) {
        throw new ContractError('voting-comments-list', 'Comment expansion requires an exact comments array');
      }
      if (comments.length > 800) {
        throw Object.assign(new Error('Community comments exceed the 800-item contract'), { code: 'voting-comments-too-many' });
      }
      const sorted = comments
        .slice()
        .sort((a, b) => compareCodeUnitText(
          b?.createdAt || '',
          a?.createdAt || ''
        ));
      const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
      page = Math.min(page, pageCount - 1);

      const status = el('div', {
        className: 'community-annotation-page-status',
        role: 'status'
      });
      const list = el('div', {
        className: 'community-annotation-comments-page',
        role: 'list'
      });
      const controls = el('div', {
        className: 'community-annotation-page-controls'
      });
      const previous = el('button', {
        type: 'button',
        className: 'btn',
        text: 'Previous'
      });
      const next = el('button', {
        type: 'button',
        className: 'btn',
        text: 'Next'
      });

      const renderPage = ({ followOpenEdit = false } = {}) => inlineEdits.rebuild(() => {
        const currentComments = session.getComments(
          fieldKey,
          catIdx,
          suggestion?.id
        );
        if (!Array.isArray(currentComments)) {
          throw new ContractError('voting-comments-list',
            'Comment expansion requires an exact comments array'
          );
        }
        if (currentComments.length > 800) {
          throw Object.assign(new Error('Community comments exceed the 800-item contract'), { code: 'voting-comments-too-many' });
        }
        const currentSorted = currentComments
          .slice()
          .sort((a, b) => compareCodeUnitText(
            b?.createdAt || '',
            a?.createdAt || ''
          ));
        const currentPageCount = Math.max(
          1,
          Math.ceil(currentSorted.length / pageSize)
        );
        // New comments shift older ones across pages. A rebuild for a session
        // change keeps the page that holds an open inline edit; the viewer's
        // own Previous and Next leave it.
        if (followOpenEdit) {
          const editedAnchors = inlineEdits.anchorIds();
          const editedIndex = currentSorted.findIndex(
            c => editedAnchors.has(toCleanString(c?.id))
          );
          if (editedIndex >= 0) page = Math.floor(editedIndex / pageSize);
        }
        page = Math.min(page, currentPageCount - 1);
        list.innerHTML = '';
        const start = page * pageSize;
        const shown = currentSorted.slice(start, start + pageSize);
        if (!shown.length) {
          list.appendChild(el('div', {
            className: 'empty-state',
            text: 'No comments yet.'
          }));
        } else {
          for (const comment of shown) {
            const row = renderComment({
              session,
              fieldKey,
              catIdx,
              suggestionId: suggestion?.id,
              comment,
              inlineEdits,
              lifecycle,
              canInteract,
              onUpdate: () => {
                if (list.isConnected) renderPage();
              }
            });
            row.setAttribute('role', 'listitem');
            list.appendChild(row);
          }
        }
        status.textContent =
          `Page ${page + 1} of ${currentPageCount} · ` +
          `${formatCountOf(currentSorted.length, 'comment')}`;
        previous.disabled = page === 0;
        next.disabled = page >= currentPageCount - 1;
      });

      previous.addEventListener('click', () => {
        if (page === 0) return;
        page -= 1;
        renderPage();
        focusEnabledPaginationControl(previous, next);
      });
      next.addEventListener('click', () => {
        page += 1;
        renderPage();
        focusEnabledPaginationControl(next, previous);
      });
      controls.appendChild(previous);
      controls.appendChild(status);
      controls.appendChild(next);
      content.appendChild(list);
      content.appendChild(controls);
      renderPage({ followOpenEdit: true });
    }
  });
}
