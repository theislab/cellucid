/**
 * @fileoverview The merges of one suggestion into another: the ones that end
 * at a suggestion, in one order for every reader (`buildMergeTraversal`),
 * and the row that shows one, with its note and its undo.
 *
 * @module ui/modules/community-annotation/suggestion-merges
 */

import { notices } from '../../../../utils/notices.js';
import { el, isEnter } from './dom.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { buttonClassName } from '../../components/controls.js';
import { ContractError } from '../../../../utils/errors.js';
import { focusField } from '../../core/focus-field.js';
import { lifecycleIsCurrent, showOwnedConfirmDialog } from './voting-modal-shell.js';
import { createModalFocusKey, ownModalFocusKey, requireInlineEditState } from './modal-rerender.js';
import { charCountText, formatRelativeTime, autoSizeTextarea } from './voting-parts.js';

function requireSuggestionId(value, label) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value !== value.trim()
  ) {
    throw new ContractError('voting-text', `${label} must be a non-empty trimmed string`);
  }
  return value;
}

/**
 * Validate and deterministically order the exact merge edges that terminate at
 * one suggestion bundle. Each included edge is returned once.
 *
 * @param {{ targetSuggestionId: string, merges: object[] }} input
 * @returns {{ targetSuggestionId: string, steps: Array<{fromSuggestionId: string, intoSuggestionId: string, merge: object}> }}
 */
export function buildMergeTraversal(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ContractError('merge-input', 'Merge traversal input must be an object');
  }
  const targetSuggestionId = requireSuggestionId(
    input.targetSuggestionId,
    'Merge traversal targetSuggestionId'
  );
  if (!Array.isArray(input.merges)) {
    throw new ContractError('merge-list', 'Merge traversal merges must be an array');
  }

  const fromTo = new Map();
  const mergeByFrom = new Map();
  for (let index = 0; index < input.merges.length; index++) {
    const merge = input.merges[index];
    if (!merge || typeof merge !== 'object' || Array.isArray(merge)) {
      throw new ContractError('merge-entry', `Merge traversal entry ${index} must be an object`);
    }
    const fromSuggestionId = requireSuggestionId(
      merge.fromSuggestionId,
      `Merge traversal entry ${index} fromSuggestionId`
    );
    const intoSuggestionId = requireSuggestionId(
      merge.intoSuggestionId,
      `Merge traversal entry ${index} intoSuggestionId`
    );
    if (fromSuggestionId === intoSuggestionId) {
      throw Object.assign(new Error(`Merge traversal entry ${index} cannot merge a suggestion into itself`), { code: 'merge-into-itself' });
    }
    if (fromTo.has(fromSuggestionId)) {
      throw Object.assign(new Error(`Merge traversal has duplicate source "${fromSuggestionId}"`), { code: 'merge-source-twice' });
    }
    fromTo.set(fromSuggestionId, intoSuggestionId);
    mergeByFrom.set(fromSuggestionId, merge);
  }

  if (fromTo.has(targetSuggestionId)) {
    throw Object.assign(new Error(`Merge traversal target "${targetSuggestionId}" must be terminal`), { code: 'merge-target-not-terminal' });
  }

  const terminalByFrom = new Map();
  for (const start of fromTo.keys()) {
    let current = start;
    const path = new Set();
    while (fromTo.has(current)) {
      if (path.has(current)) {
        throw Object.assign(new Error(`Merge traversal contains a cycle at "${current}"`), { code: 'merge-cycle' });
      }
      path.add(current);
      current = fromTo.get(current);
    }
    terminalByFrom.set(start, current);
  }

  const includedFromIds = [...fromTo.keys()].filter(
    (fromSuggestionId) => terminalByFrom.get(fromSuggestionId) === targetSuggestionId
  );
  const includedFromSet = new Set(includedFromIds);
  const includedIntoSet = new Set(
    includedFromIds.map((fromSuggestionId) => fromTo.get(fromSuggestionId))
  );
  const roots = includedFromIds
    .filter((fromSuggestionId) => !includedIntoSet.has(fromSuggestionId))
    .sort((left, right) => left.localeCompare(right, 'en'));

  const emitted = new Set();
  const steps = [];
  for (const root of roots) {
    let current = root;
    while (current !== targetSuggestionId && includedFromSet.has(current)) {
      if (emitted.has(current)) break;
      emitted.add(current);
      steps.push({
        fromSuggestionId: current,
        intoSuggestionId: fromTo.get(current),
        merge: mergeByFrom.get(current)
      });
      current = fromTo.get(current);
    }
  }

  if (emitted.size !== includedFromIds.length) {
    throw Object.assign(new Error('Merge traversal could not reach every included merge from an exact root'), { code: 'merge-unreachable' });
  }

  return { targetSuggestionId, steps };
}

export function renderMergeRow({
  session,
  fieldKey,
  catIdx,
  merge,
  idToLabel,
  inlineEdits,
  lifecycle = null,
  canDetach
}) {
  requireInlineEditState(inlineEdits, 'Merge row rendering');
  const isCurrent = () => lifecycleIsCurrent(lifecycle);
  const fromId = toCleanString(merge?.fromSuggestionId);
  const intoId = toCleanString(merge?.intoSuggestionId);
  const fromLabel = idToLabel?.get(fromId) || fromId || '—';
  const intoLabel = idToLabel?.get(intoId) || intoId || '—';
  const byKey = toCleanString(merge?.by);
  const at = toCleanString(merge?.at);
  const editedAt = toCleanString(merge?.editedAt);
  const noteText = toCleanString(merge?.note);
  const isOwn = byKey ? session.isMyComment(byKey) : false;
  let currentNote = noteText;
  const buildMeta = () => [
    byKey ? session.formatUserAttribution(byKey) : null,
    (() => {
      const t = editedAt || at;
      if (!t) return null;
      const rel = formatRelativeTime(t) || t;
      return `${rel}${editedAt ? ' (edited)' : ''}`;
    })(),
    currentNote ? `“${currentNote}”` : null
  ].filter(Boolean).join(' • ');

  const row = el('div', { className: 'community-annotation-merge-row' });
  row.appendChild(el('div', { className: 'community-annotation-merge-desc', text: `${fromLabel} → ${intoLabel}` }));
  const metaEl = buildMeta() || (canDetach && isOwn)
    ? el('div', { className: 'community-annotation-merge-meta', text: buildMeta() || '' })
    : null;
  if (metaEl) row.appendChild(metaEl);

  if (canDetach && fromId) {
    const actions = el('div', { className: 'community-annotation-merge-actions' });
    const noteFocusPrefix = createModalFocusKey(
      'merge-note',
      fieldKey,
      catIdx,
      fromId
    );
    const editFocusKey = `${noteFocusPrefix}:edit`;
    /** @type {HTMLButtonElement | null} */
    let editBtn = null;

    const renderMetaDisplay = () => {
      if (!metaEl) return;
      metaEl.innerHTML = '';
      metaEl.textContent = buildMeta() || '';
      metaEl.dataset.mode = 'display';
      editBtn = null;

      if (isOwn) {
        editBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Edit' });
        ownModalFocusKey(editBtn, editFocusKey);
        editBtn.addEventListener('click', () => {
          inlineEdits.open(editFocusKey, {
            anchorId: fromId,
            noun: 'merge note',
            values: { note: currentNote }
          });
          focusField(enterNoteEdit(currentNote));
        });
        const deleteBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Delete' });
        ownModalFocusKey(deleteBtn, `${noteFocusPrefix}:delete`);
        deleteBtn.hidden = !currentNote;
        deleteBtn.addEventListener('click', () => {
          showOwnedConfirmDialog(lifecycle, {
            title: 'Delete merge note?',
            message: 'This will remove the note text, but keep the merge.',
            confirmText: 'Delete',
            returnFocusTo: deleteBtn,
            onConfirm: () => {
              if (!isCurrent()) return;
              const ok = session.editModerationMergeNote?.({ fieldKey, catIdx, fromSuggestionId: fromId, note: null });
              if (ok) {
                currentNote = '';
                notices.success('Merge note deleted (local moderation)', { category: 'annotation', duration: 1800 });
                renderMetaDisplay();
              } else {
                notices.error('Unable to delete merge note', { category: 'annotation' });
              }
            }
          });
        });
        const links = el('span', { className: 'community-annotation-inline-action-links' }, [editBtn, deleteBtn]);
        metaEl.appendChild(links);
      }
    };

    const closeNoteEdit = () => {
      inlineEdits.close(editFocusKey);
      renderMetaDisplay();
      if (editBtn !== null) editBtn.focus({ preventScroll: true });
    };

    const enterNoteEdit = (note) => {
      metaEl.dataset.mode = 'edit';
      metaEl.innerHTML = '';
      const inputWrap = el('div', { className: 'community-annotation-comment-bar-wrap community-annotation-comment-bar-wrap--edit' });
      const input = el('textarea', {
        className: 'community-annotation-comment-bar community-annotation-comment-bar--edit',
        rows: '1',
        'aria-label': 'Merge note',
        placeholder: 'Merge note (optional)…',
        title: 'Enter to save • Esc to cancel'
      });
      ownModalFocusKey(input, `${noteFocusPrefix}:edit-input`, {
        restoreKey: editFocusKey
      });
      input.value = note;

      const charCounter = el('div', {
        className: 'community-annotation-char-counter community-annotation-char-counter--overlay',
        text: charCountText(input.value.length)
      });

      const resize = () => {
        const cs = getComputedStyle(input);
        const minHeight = Number.parseFloat(cs.minHeight || '') || null;
        const maxHeight = Number.parseFloat(cs.maxHeight || '') || null;
        autoSizeTextarea(input, { minHeightPx: minHeight, maxHeightPx: maxHeight });
      };

      const save = () => {
        if (!isCurrent()) return;
        const nextNote = toCleanString(input.value) || null;
        const ok = inlineEdits.commit(
          editFocusKey,
          () => session.editModerationMergeNote?.({ fieldKey, catIdx, fromSuggestionId: fromId, note: nextNote })
        );
        if (ok) {
          currentNote = toCleanString(nextNote || '');
          notices.success('Merge note updated (local moderation)', { category: 'annotation', duration: 1800 });
          closeNoteEdit();
        } else {
          notices.error('Unable to update merge note', { category: 'annotation' });
        }
      };

      input.addEventListener('input', () => {
        charCounter.textContent = charCountText(input.value.length);
        inlineEdits.set(editFocusKey, 'note', input.value);
        resize();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeNoteEdit();
          return;
        }
        if (isEnter(e)) {
          e.preventDefault();
          e.stopPropagation();
          save();
        }
      });

      inputWrap.appendChild(input);
      inputWrap.appendChild(charCounter);
      metaEl.appendChild(inputWrap);
      if (typeof requestAnimationFrame !== 'function') {
        throw new ContractError('voting-animation-frame', 'Merge note editing requires requestAnimationFrame()');
      }
      requestAnimationFrame(resize);
      return input;
    };

    const detachBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Detach' });
    detachBtn.addEventListener('click', () => {
      showOwnedConfirmDialog(lifecycle, {
        title: 'Detach merge?',
        message: `Detach "${fromLabel}" from its merged bundle?`,
        confirmText: 'Detach',
        returnFocusTo: detachBtn,
        onConfirm: () => {
          if (!isCurrent()) return;
          const ok = session.detachModerationMerge?.({ fieldKey, catIdx, fromSuggestionId: fromId });
          if (ok) notices.success('Detached (local moderation)', { category: 'annotation', duration: 2200 });
          else notices.error('Unable to detach', { category: 'annotation' });
        }
      });
    });
    actions.appendChild(detachBtn);
    row.appendChild(actions);

    renderMetaDisplay();
    const resumed = isOwn ? inlineEdits.resume(editFocusKey) : null;
    if (resumed !== null) enterNoteEdit(resumed.note);
  }

  return row;
}
