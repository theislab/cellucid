/**
 * @fileoverview One suggestion's card: its label, marker genes, evidence and
 * votes, its editor, its comments, and the drag that merges it into another;
 * and the dialog of the suggestions merged into it, which shows cards too.
 *
 * @module ui/modules/community-annotation/suggestion-card
 */

import { notices } from '../../../../utils/notices.js';
import { getCommunityAnnotationAccessStore } from '../../../community-annotations/access-store.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { createShape } from '../../components/shape.js';
import { el, isEnter, pressOnEnter, voteCountNodes } from './dom.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { createDomId } from '../../../utils/dom-id.js';
import { buttonClassName, createInfoTip } from '../../components/controls.js';
import { ContractError, failureDetails, failureSentence } from '../../../../utils/errors.js';
import { focusField } from '../../core/focus-field.js';
import {
  showOwnedConfirmDialog,
  resolvePrimarySuggestionAction,
  showSecondaryModal,
} from './voting-modal-shell.js';
import {
  createModalFocusKey,
  ownModalFocusKey,
  ownModalDraft,
  requireInlineEditState,
  focusRenderedModalTarget,
} from './modal-rerender.js';
import {
  parseMarkerGenesInput,
  markersToGeneList,
  reconcileEditedMarkerChange,
  formatLostMarkerStats,
  markersToInputText,
} from './marker-genes.js';
import { buildMergeTraversal, renderMergeRow } from './suggestion-merges.js';
import {
  formatCommentAuthorHandle,
  compareCodeUnitText,
  openSuggestionCommentsModal,
} from './suggestion-comments.js';
import { charCountText, bucketKey, formatRelativeTime, autoSizeTextarea } from './voting-parts.js';

function truncateText(text, maxLen) {
  const s = toCleanString(text);
  if (!s) return '';
  const max = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 160;
  if (s.length <= max) return s;
  return `${s.slice(0, max).trim()}…`;
}

/** @type {null | {fieldKey:string, catIdx:number, suggestionId:string}} */
export let activeSuggestionMergeDrag = null;

function openMergedSuggestionsModal({
  session,
  fieldKey,
  catIdx,
  targetSuggestionId,
  returnFocusTo = null
}) {
  const access = getCommunityAnnotationAccessStore();
  const isClosed = session.isFieldClosed?.(fieldKey) === true;
  const canInteract = !isClosed || access.isAuthor();
  const logicalSuggestionId = toCleanString(targetSuggestionId);

  showSecondaryModal({
    title: 'Merged suggestions',
    session,
    place: ['merged', fieldKey, catIdx, logicalSuggestionId],
    returnFocusTo,
    returnFocusResolver: () => resolvePrimarySuggestionAction(
      'merged',
      logicalSuggestionId
    ),
    buildContent: (content, { lifecycle, inlineEdits }) => {
      const bucket = bucketKey(session, fieldKey, catIdx);
      const mergesAll = session.getModerationMerges?.() || [];
      const merges = Array.isArray(mergesAll) ? mergesAll.filter((m) => toCleanString(m?.bucket) === bucket) : [];

      const all = session.getSuggestions?.(fieldKey, catIdx) || [];
      const target = (Array.isArray(all) ? all : []).find((s) => toCleanString(s?.id) === toCleanString(targetSuggestionId)) || null;
      const mergedFrom = Array.isArray(target?.mergedFrom) ? target.mergedFrom : [];

      if (!target || !mergedFrom.length) {
        content.appendChild(el('p', { className: 'empty-state', text: 'No merged suggestions for this bundle.' }));
        return;
      }

      const canDetach = access.isAuthor();

      const idToLabel = new Map();
      const tid = toCleanString(target?.id);
      if (tid) idToLabel.set(tid, toCleanString(target?.label) || tid);
      for (const s of mergedFrom) {
        const id = toCleanString(s?.id);
        if (!id) continue;
        idToLabel.set(id, toCleanString(s?.label) || id);
      }
      if (typeof session.getStateSnapshot !== 'function') {
        throw new ContractError('voting-session-method', 'Merged suggestion rendering requires getStateSnapshot()');
      }
      const snap = session.getStateSnapshot();
      const raw = snap?.suggestions?.[bucket] || [];
      if (!Array.isArray(raw)) {
        throw new ContractError('voting-merged-bucket', 'Merged suggestion snapshot bucket must be an array');
      }
      for (const s of raw) {
        const id = toCleanString(s?.id);
        if (!id || idToLabel.has(id)) continue;
        idToLabel.set(id, toCleanString(s?.label) || id);
      }

      const targetId = toCleanString(target?.id);
      // How bundles count votes is told by the (i); the dialog shows the totals.
      const bundleInfo = createInfoTip({ tip: 'community-bundle', label: 'About merged bundles' });
      content.appendChild(el('div', { className: 'field-label-row' }, [
        el('span', { className: 'community-annotation-inline-help', text: `Bundle: ${toCleanString(target?.label) || '—'}` }),
        bundleInfo.button
      ]));
      content.appendChild(bundleInfo.popover);
      content.appendChild(el('div', { className: 'status-line' }, ['Votes: ', ...voteCountNodes(target.upvotes?.length || 0, target.downvotes?.length || 0)]));

      const traversal = buildMergeTraversal({
        targetSuggestionId: targetId,
        merges
      });

      const suggestionById = new Map();
      if (targetId) suggestionById.set(targetId, target);
      for (const s of mergedFrom) {
        const id = toCleanString(s?.id);
        if (!id) continue;
        suggestionById.set(id, s);
      }

      const list = el('div', { className: 'community-annotation-suggestions' });
      const renderedCards = new Set();

      const renderCard = (id) => {
        const sid = toCleanString(id);
        if (!sid || renderedCards.has(sid)) return;
        const s = suggestionById.get(sid) || null;
        if (!s) return;
        renderedCards.add(sid);
        list.appendChild(renderSuggestionCard({
          session,
          fieldKey,
          catIdx,
          suggestion: s,
          inlineEdits,
          lifecycle,
          canInteract,
          variant: 'full',
          showMergedBundleRow: false,
          allowModerationDrag: false,
          voteDisplayMode: sid === targetId ? 'bundle' : 'direct'
        }));
      };

      for (const step of traversal.steps) {
        renderCard(step.fromSuggestionId);
        list.appendChild(renderMergeRow({
          session,
          fieldKey,
          catIdx,
          merge: step.merge,
          idToLabel,
          inlineEdits,
          lifecycle,
          canDetach
        }));
      }

      // Always render the target card last for context.
      renderCard(targetId);

      content.appendChild(list);
    }
  });
}

export function renderSuggestionCard({
  session,
  fieldKey,
  catIdx,
  suggestion,
  inlineEdits,
  mergeTargets = [],
  lifecycle = null,
  canInteract = true,
  variant = 'full',
  showMergedBundleRow = true,
  allowModerationDrag = true,
  voteDisplayMode = 'bundle'
}) {
  requireInlineEditState(inlineEdits, 'Suggestion card rendering');
  const isCurrent = () => (
    lifecycle === null ||
    (
      typeof lifecycle.isCurrent === 'function' &&
      lifecycle.isCurrent()
    )
  );
  const isCompact = variant === 'compact';
  const up = suggestion?.upvotes?.length || 0;
  const down = suggestion?.downvotes?.length || 0;
  const net = up - down;
  const directVote = session.getMyVoteDirect?.(fieldKey, catIdx, suggestion?.id) ?? session.getMyVote?.(fieldKey, catIdx, suggestion?.id) ?? null;
  const bundleInfo = voteDisplayMode === 'bundle' && session.getMyBundleVoteInfo
    ? session.getMyBundleVoteInfo(fieldKey, catIdx, suggestion?.id)
    : { vote: directVote, source: directVote ? 'direct' : 'none', delegatedUp: 0, delegatedDown: 0 };
  const myVote = bundleInfo?.vote || null;
  const isDelegated = bundleInfo?.source === 'delegated';
  const delegatedUp = Number(bundleInfo?.delegatedUp || 0);
  const delegatedDown = Number(bundleInfo?.delegatedDown || 0);
  const isDelegationTie = bundleInfo?.source === 'none' && !myVote && (delegatedUp + delegatedDown) > 0;
  const access = getCommunityAnnotationAccessStore();
  const canModerate = access.isAuthor();
  const myUser = toCleanString(session.getProfile?.()?.username || '').replace(/^@+/, '').toLowerCase();
  const proposer = toCleanString(suggestion?.proposedBy || '').replace(/^@+/, '').toLowerCase();
  const isMine = Boolean(myUser && proposer && myUser === proposer);
  const suggestionFocusPrefix = createModalFocusKey(
    'suggestion',
    fieldKey,
    catIdx,
    suggestion?.id
  );

  const card = el('div', { className: 'community-annotation-suggestion-card' });
  const top = el('div', { className: 'community-annotation-suggestion-top' });
  top.appendChild(el('div', { className: 'community-annotation-suggestion-label', text: suggestion?.label || '' }));
  top.appendChild(el('div', { className: 'community-annotation-suggestion-net', text: `net ${net}` }));
  card.appendChild(top);

  if ((isDelegated && (myVote === 'up' || myVote === 'down')) || isDelegationTie) {
    const label = isDelegationTie ? 'Delegation tie' : (myVote === 'up' ? 'Delegated upvote' : 'Delegated downvote');
    const detail = (delegatedUp || delegatedDown) ? [' (', ...voteCountNodes(delegatedUp, delegatedDown), ')'] : [];
    card.appendChild(el('div', {
      className: `community-annotation-delegated-vote ${isDelegationTie ? 'delegated-tie' : `delegated-${myVote}`}`
    }, [...(isDelegationTie ? ['± '] : [createShape(myVote === 'up' ? 'up' : 'down'), ' ']), label, ...detail]));
  }

  const meta = el('div', { className: 'community-annotation-suggestion-meta' });
  const ontologyId = toCleanString(suggestion?.ontologyId || '');
  meta.appendChild(el('div', { className: 'community-annotation-suggestion-ontology', text: `Ontology: ${ontologyId || '—'}` }));

  const markers = markersToGeneList(suggestion?.markers);
  const markerSummary = markers.length ? markers.join(', ') : '—';
  meta.appendChild(el('div', { className: 'field-help', text: `Markers: ${markerSummary}` }));

  const evidence = toCleanString(suggestion?.evidence || '');
  const evidenceShort = evidence ? truncateText(evidence, 220) : '';
  const evidenceText = evidenceShort || '—';
  const evidenceRow = el('div', { className: 'community-annotation-suggestion-evidence', text: `Evidence: ${evidenceText}` });
  meta.appendChild(evidenceRow);
  if (evidence && evidenceShort !== evidence) {
    const moreBtn = el('button', {
      type: 'button',
      className: buttonClassName('quiet', 'community-annotation-evidence-more'),
      text: 'View full evidence',
      'data-secondary-action': 'evidence',
      'data-suggestion-id': toCleanString(suggestion?.id)
    });
    ownModalFocusKey(moreBtn, `${suggestionFocusPrefix}:evidence`);
    moreBtn.addEventListener('click', () => {
      showSecondaryModal({
        title: 'Evidence',
        session: null,
        returnFocusTo: moreBtn,
        returnFocusResolver: () => resolvePrimarySuggestionAction(
          'evidence',
          suggestion?.id
        ),
        buildContent: (content) => {
          content.appendChild(el('div', { className: 'community-annotation-inline-help', text: toCleanString(suggestion?.label) || 'Suggestion' }));
          content.appendChild(el('div', { className: 'control-box', text: evidence }));
        }
      });
    });
    meta.appendChild(moreBtn);
  }

  card.appendChild(meta);

  const actions = el('div', { className: 'community-annotation-suggestion-actions' });
  const upBtn = el('button', {
    type: 'button',
    className: 'btn btn-compact community-annotation-vote-btn vote-up',
    disabled: !canInteract,
    'aria-label': `Upvote ${toCleanString(suggestion?.label) || 'suggestion'}; ${formatCountOf(up, 'upvote')}`,
    'aria-pressed': myVote === 'up' ? 'true' : 'false'
  }, [createShape('up'), ` ${up}`]);
  const downBtn = el('button', {
    type: 'button',
    className: 'btn btn-compact community-annotation-vote-btn vote-down',
    disabled: !canInteract,
    'aria-label': `Downvote ${toCleanString(suggestion?.label) || 'suggestion'}; ${formatCountOf(down, 'downvote')}`,
    'aria-pressed': myVote === 'down' ? 'true' : 'false'
  }, [createShape('down'), ` ${down}`]);
  ownModalFocusKey(upBtn, `${suggestionFocusPrefix}:vote-up`);
  ownModalFocusKey(downBtn, `${suggestionFocusPrefix}:vote-down`);
  if (myVote === 'up') upBtn.classList.add('is-mine');
  if (myVote === 'down') downBtn.classList.add('is-mine');
  if (isDelegated) {
    if (myVote === 'up') upBtn.classList.add('is-delegated');
    if (myVote === 'down') downBtn.classList.add('is-delegated');
  }

  if (canInteract) {
    // `vote()` reports `false` when this card no longer names a suggestion the
    // session can find — the bucket moved under the modal (the numeric
    // `catIdx` is resolved late, against category registrations another module
    // writes without a `changed` event) or the suggestion was removed by a
    // Pull. Neither case re-renders this card on its own, so an unreported
    // `false` leaves the button looking live while every click is discarded.
    // Reporting only on the failure branch keeps the common path silent.
    const castVote = (button, direction) => {
      if (!isCurrent()) return;
      focusRenderedModalTarget(button);
      const recorded = session.vote(
        fieldKey,
        catIdx,
        suggestion.id,
        direction
      );
      if (typeof recorded !== 'boolean') {
        throw new ContractError('voting-vote-outcome',
          'Community annotation vote must report an exact boolean outcome'
        );
      }
      if (recorded) return;
      notices.error(
        'Vote not recorded: this suggestion is no longer part of the ' +
        'category shown here. Close and reopen community voting to see ' +
        'the current suggestions.',
        { category: 'annotation' }
      );
    };
    upBtn.addEventListener('click', () => castVote(upBtn, 'up'));
    downBtn.addEventListener('click', () => castVote(downBtn, 'down'));
  }
  actions.appendChild(upBtn);
  actions.appendChild(downBtn);

  let editBox = null;
  let mergeBox = null;
  if (!isCompact && isMine && canInteract) {
    // Edit opens the editor and stays "Edit" (its state is aria-expanded);
    // Cancel and Save close it, so no second "Hide edit" control competes.
    const editBoxId = createDomId('community-annotation-edit');
    const editBtn = el('button', {
      type: 'button',
      className: buttonClassName('quiet'),
      text: 'Edit',
      'aria-expanded': 'false',
      'aria-controls': editBoxId
    });
    const editFocusKey = `${suggestionFocusPrefix}:edit`;
    ownModalFocusKey(editBtn, editFocusKey);

    editBox = el('div', { className: 'control-box', id: editBoxId, hidden: true });
    editBox.appendChild(el('div', { className: 'community-annotation-new-title', text: 'Edit suggestion' }));

    const editForm = el('div', { className: 'community-annotation-new community-annotation-new-vertical' });
    const labelInput = el('input', { type: 'text', className: 'obs-select', 'aria-label': 'Label', placeholder: 'Label (required)' });
    const ontInput = el('input', { type: 'text', className: 'obs-select', 'aria-label': 'Ontology id', placeholder: 'Ontology id (optional)', title: 'Ontology id, such as CL:0000625' });
    const markerGenesInput = el('input', { type: 'text', className: 'obs-select', 'aria-label': 'Marker genes', placeholder: 'Marker genes (optional)', title: 'Marker genes, separated by commas' });
    const evidenceInput = el('textarea', { className: 'obs-select community-annotation-textarea', 'aria-label': 'Evidence', placeholder: 'Evidence (optional)' });
    ownModalFocusKey(labelInput, `${suggestionFocusPrefix}:edit-label`);
    ownModalFocusKey(
      ontInput,
      `${suggestionFocusPrefix}:edit-ontology`
    );
    ownModalFocusKey(
      markerGenesInput,
      `${suggestionFocusPrefix}:edit-markers`
    );
    ownModalFocusKey(
      evidenceInput,
      `${suggestionFocusPrefix}:edit-evidence`
    );

    const editFields = {
      label: labelInput,
      ontologyId: ontInput,
      markers: markerGenesInput,
      evidence: evidenceInput
    };
    const readEditFields = () => Object.fromEntries(
      Object.entries(editFields).map(([name, input]) => [name, input.value])
    );
    for (const [name, input] of Object.entries(editFields)) {
      input.addEventListener('input', () => {
        inlineEdits.set(editFocusKey, name, input.value);
      });
    }

    let originalMarkerText = '';
    const populateFromSuggestion = () => {
      labelInput.value = suggestion?.label || '';
      ontInput.value = suggestion?.ontologyId || '';
      originalMarkerText = markersToInputText(suggestion?.markers);
      markerGenesInput.value = originalMarkerText;
      evidenceInput.value = suggestion?.evidence || '';
    };
    const showEditBox = (open) => {
      editBox.hidden = !open;
      editBtn.setAttribute('aria-expanded', String(open));
    };

    const editActions = el('div', { className: 'community-annotation-suggestion-actions' });
    const saveBtn = el('button', { type: 'button', className: buttonClassName('quiet-primary'), text: 'Save' });
    const cancelBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Cancel' });
    ownModalFocusKey(saveBtn, `${suggestionFocusPrefix}:edit-save`, {
      restoreKey: editFocusKey
    });
    ownModalFocusKey(cancelBtn, `${suggestionFocusPrefix}:edit-cancel`, {
      restoreKey: editFocusKey
    });
    editActions.appendChild(saveBtn);
    editActions.appendChild(cancelBtn);

    saveBtn.addEventListener('click', () => {
      try {
        if (!isCurrent()) return;
        const patch = {
          label: labelInput.value,
          ontologyId: ontInput.value,
          evidence: evidenceInput.value
        };
        const markerTextChanged =
          toCleanString(markerGenesInput.value) !== originalMarkerText;
        let lostStats = [];
        if (markerTextChanged) {
          const nextGenes = parseMarkerGenesInput(markerGenesInput.value);
          const reconciled = reconcileEditedMarkerChange(
            suggestion?.markers,
            nextGenes
          );
          lostStats = reconciled.lostStats;
          patch.markers = nextGenes === null ? null : reconciled.markers;
        }

        const save = () => {
          if (!isCurrent()) return;
          focusRenderedModalTarget(saveBtn);
          const ok = inlineEdits.commit(
            editFocusKey,
            () => session.editMySuggestion?.(
              fieldKey,
              catIdx,
              suggestion?.id,
              patch
            )
          );
          if (!ok) {
            notices.error('Failed to update suggestion', {
              category: 'annotation'
            });
            return;
          }
          notices.success('Suggestion updated', {
            category: 'annotation',
            duration: 1500
          });
          showEditBox(false);
          editBtn.focus({ preventScroll: true });
        };

        if (lostStats.length) {
          showOwnedConfirmDialog(lifecycle, {
            title: 'Remove marker statistics?',
            message:
              `Changing these markers will remove stored logFC/p-value ` +
              `statistics for: ${formatLostMarkerStats(lostStats)}.`,
            confirmText: 'Continue',
            returnFocusTo: saveBtn,
            onConfirm: save
          });
          return;
        }
        save();
      } catch (err) {
        notices.error(failureSentence(err), { ...failureDetails(err), category: 'annotation' });
      }
    });

    pressOnEnter(saveBtn, [labelInput, ontInput, markerGenesInput]);

    cancelBtn.addEventListener('click', () => {
      inlineEdits.close(editFocusKey);
      showEditBox(false);
      populateFromSuggestion();
    });

    editBtn.addEventListener('click', () => {
      const open = editBox.hidden;
      if (open) {
        populateFromSuggestion();
        inlineEdits.open(editFocusKey, {
          anchorId: suggestion?.id,
          noun: 'suggestion',
          values: readEditFields()
        });
      } else {
        inlineEdits.close(editFocusKey);
      }
      showEditBox(open);
      if (open) labelInput.focus?.();
    });

    const resumedEdit = inlineEdits.resume(editFocusKey);
    if (resumedEdit !== null) {
      populateFromSuggestion();
      for (const [name, input] of Object.entries(editFields)) {
        input.value = resumedEdit[name] ?? input.value;
      }
      showEditBox(true);
    }

    editForm.appendChild(labelInput);
    editForm.appendChild(ontInput);
    editForm.appendChild(markerGenesInput);
    editForm.appendChild(evidenceInput);
    editForm.appendChild(editActions);
    editBox.appendChild(editForm);

    actions.appendChild(editBtn);

    const delBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Delete' });
    ownModalFocusKey(delBtn, `${suggestionFocusPrefix}:delete`);
    delBtn.addEventListener('click', () => {
      showOwnedConfirmDialog(lifecycle, {
        title: 'Delete your suggestion?',
        message:
          `This will remove your suggestion "${toCleanString(suggestion?.label) || ''}" from the community list once you Publish.\n\n` +
          `Your local vote/comment data for this suggestion will also be removed.`,
        confirmText: 'Delete',
        returnFocusTo: delBtn,
        onConfirm: () => {
          if (!isCurrent()) return;
          const ok = session.deleteMySuggestion?.(fieldKey, catIdx, suggestion?.id);
          if (ok) {
            notices.success('Suggestion deleted (local)', { category: 'annotation', duration: 1800 });
          } else {
            notices.error('Unable to delete this suggestion', { category: 'annotation' });
          }
        }
      });
    });
    actions.appendChild(delBtn);
  }

  if (
    !isCompact &&
    canModerate &&
    canInteract &&
    suggestion?.id &&
    Array.isArray(mergeTargets)
  ) {
    const targets = mergeTargets.filter((target) => (
      toCleanString(target?.id) &&
      toCleanString(target?.id) !== toCleanString(suggestion.id)
    ));
    if (targets.length) {
      const mergeBoxId = createDomId('community-annotation-merge-form');
      const mergeBtn = el('button', {
        type: 'button',
        className: buttonClassName('quiet', 'community-annotation-merge-button'),
        text: 'Merge…',
        'aria-expanded': 'false',
        'aria-controls': mergeBoxId
      });
      ownModalFocusKey(mergeBtn, `${suggestionFocusPrefix}:merge`);
      mergeBox = el('div', {
        id: mergeBoxId,
        className: 'control-box community-annotation-merge-form',
        hidden: true
      });
      const labelId = createDomId('community-annotation-merge-target-label');
      const targetSelectId = createDomId(
        'community-annotation-merge-target'
      );
      mergeBox.appendChild(el('label', {
        id: labelId,
        for: targetSelectId,
        className: 'community-annotation-new-title'
      }, [
        `Merge “${toCleanString(suggestion.label)}” into`
      ]));
      const targetSelect = el('select', {
        id: targetSelectId,
        className: 'obs-select',
        'aria-labelledby': labelId
      });
      targetSelect.appendChild(el('option', {
        value: '',
        text: 'Choose a target suggestion'
      }));
      for (const target of targets) {
        targetSelect.appendChild(el('option', {
          value: target.id,
          text: toCleanString(target.label) || target.id
        }));
      }
      const noteInput = el('textarea', {
        className: 'obs-select community-annotation-textarea',
        'aria-label': 'Merge note',
        placeholder: 'Optional merge note',
        rows: '2'
      });
      ownModalFocusKey(
        targetSelect,
        `${suggestionFocusPrefix}:merge-target`
      );
      ownModalFocusKey(
        noteInput,
        `${suggestionFocusPrefix}:merge-note`
      );
      const mergeActions = el('div', {
        className: 'community-annotation-suggestion-actions'
      });
      const confirmMergeBtn = el('button', {
        type: 'button',
        className: buttonClassName('quiet-primary'),
        text: 'Merge suggestion'
      });
      const cancelMergeBtn = el('button', {
        type: 'button',
        className: buttonClassName('quiet'),
        text: 'Cancel'
      });
      ownModalFocusKey(
        confirmMergeBtn,
        `${suggestionFocusPrefix}:merge-confirm`,
        { restoreKey: `${suggestionFocusPrefix}:merge` }
      );
      ownModalFocusKey(
        cancelMergeBtn,
        `${suggestionFocusPrefix}:merge-cancel`,
        { restoreKey: `${suggestionFocusPrefix}:merge` }
      );
      const closeMergeForm = () => {
        mergeBox.hidden = true;
        mergeBtn.setAttribute('aria-expanded', 'false');
        mergeBtn.focus?.();
      };
      mergeBtn.addEventListener('click', () => {
        if (!isCurrent()) return;
        const willOpen = mergeBox.hidden;
        mergeBox.hidden = !willOpen;
        mergeBtn.setAttribute(
          'aria-expanded',
          willOpen ? 'true' : 'false'
        );
        if (willOpen) targetSelect.focus?.();
      });
      cancelMergeBtn.addEventListener('click', closeMergeForm);
      confirmMergeBtn.addEventListener('click', () => {
        if (!isCurrent()) return;
        const target = targets.find(
          (entry) => entry.id === targetSelect.value
        );
        if (!target) {
          notices.info(
            'Choose a target suggestion to merge into',
            { category: 'annotation', duration: 1800 }
          );
          targetSelect.focus?.();
          return;
        }
        showOwnedConfirmDialog(lifecycle, {
          title: 'Merge suggestions?',
          tone: 'primary',
          message:
            `Merge “${toCleanString(suggestion.label)}” into ` +
            `“${toCleanString(target.label)}”? Votes will be combined ` +
            `(one per user), while comments remain reviewable.`,
          confirmText: 'Merge',
          returnFocusTo: confirmMergeBtn,
          onConfirm: () => {
            try {
              if (!isCurrent()) return;
              const ok = session.addModerationMerge({
                fieldKey,
                catIdx,
                fromSuggestionId: suggestion.id,
                intoSuggestionId: target.id,
                note: toCleanString(noteInput.value) || null
              });
              if (!ok) {
                throw Object.assign(new Error('Failed to merge suggestions'), { code: 'voting-merge-failed' });
              }
              notices.success(
                'Merged suggestions (local moderation)',
                { category: 'annotation', duration: 2400 }
              );
            } catch (error) {
              notices.error(failureSentence(error), { ...failureDetails(error),
                category: 'annotation'
              });
            }
          }
        });
      });
      mergeActions.appendChild(confirmMergeBtn);
      mergeActions.appendChild(cancelMergeBtn);
      mergeBox.appendChild(targetSelect);
      mergeBox.appendChild(noteInput);
      mergeBox.appendChild(mergeActions);
      actions.appendChild(mergeBtn);
    }
  }

  card.appendChild(actions);
  if (editBox) card.appendChild(editBox);
  if (mergeBox) card.appendChild(mergeBox);

  const by = el('div', { className: 'field-help', text: session.formatUserAttribution(suggestion?.proposedBy || '') });
  card.appendChild(by);

  const mergedFrom = Array.isArray(suggestion?.mergedFrom) ? suggestion.mergedFrom : [];
  if (!isCompact && showMergedBundleRow && mergedFrom.length && suggestion?.id) {
    const bundleRow = el('div', { className: 'community-annotation-bundle-row' });
    bundleRow.appendChild(el('div', {
      className: 'field-help',
      text: `Merged bundle (${formatCountOf(mergedFrom.length + 1, 'suggestion')}) • votes de-duplicated`
    }));
    const mergedBtn = el('button', {
      type: 'button',
      className: buttonClassName('quiet'),
      text: `View merged (${mergedFrom.length})`,
      title: 'View original votes and comments for merged suggestions',
      'data-secondary-action': 'merged',
      'data-suggestion-id': toCleanString(suggestion?.id)
    });
    ownModalFocusKey(mergedBtn, `${suggestionFocusPrefix}:merged`);
    mergedBtn.addEventListener('click', () => {
      openMergedSuggestionsModal({
        session,
        fieldKey,
        catIdx,
        targetSuggestionId: suggestion.id,
        returnFocusTo: mergedBtn
      });
    });
    bundleRow.appendChild(mergedBtn);
    card.appendChild(bundleRow);
  }

  if (typeof session.getComments !== 'function') {
    throw new ContractError('voting-session-method', 'Comment rendering requires session.getComments()');
  }
  const comments = session.getComments(fieldKey, catIdx, suggestion?.id);
  if (!Array.isArray(comments)) {
    throw new ContractError('voting-comments-list', 'Comment rendering requires an exact comments array');
  }
  if (comments.length > 800) {
    throw Object.assign(new Error('Community comments exceed the 800-item contract'), { code: 'voting-comments-too-many' });
  }
  if (!isCompact && suggestion?.id) {
    const commentsBox = el('div', { className: 'community-annotation-comments-inline' });

    const input = el('textarea', {
      className: 'community-annotation-comment-bar',
      'aria-label': 'Comment',
      placeholder: canInteract ? 'Write a comment and press Enter…' : 'Comments are disabled (closed by author).',
      rows: '1',
      disabled: !canInteract
    });
    ownModalDraft(
      ownModalFocusKey(input, `${suggestionFocusPrefix}:comment-compose`)
    );
    const charCounter = el('div', {
      className: 'community-annotation-char-counter community-annotation-char-counter--overlay',
      text: charCountText(input.value.length)
    });
    const resizeInput = () => {
      const cs = getComputedStyle(input);
      const minHeight = Number.parseFloat(cs.minHeight || '') || null;
      const maxHeight = Number.parseFloat(cs.maxHeight || '') || null;
      autoSizeTextarea(input, { minHeightPx: minHeight, maxHeightPx: maxHeight });
    };
    input.addEventListener('input', () => {
      charCounter.textContent = charCountText(input.value.length);
      resizeInput();
    });
    input.addEventListener('keydown', (e) => {
      if (!canInteract) return;
      if (!isEnter(e)) return;
      e.preventDefault();
      const text = toCleanString(input.value);
      if (!text) return;
      const id = session.addComment?.(fieldKey, catIdx, suggestion.id, text);
      if (id) {
        input.value = '';
        charCounter.textContent = charCountText(0);
        resizeInput();
        notices.success('Comment added', { category: 'annotation', duration: 1200 });
      } else {
        notices.error('Failed to add comment', { category: 'annotation' });
      }
    });
    const inputWrap = el('div', { className: 'community-annotation-comment-bar-wrap' });
    inputWrap.appendChild(input);
    inputWrap.appendChild(charCounter);
    commentsBox.appendChild(inputWrap);
    if (typeof requestAnimationFrame !== 'function') {
      throw new ContractError('voting-animation-frame', 'Comment textarea rendering requires requestAnimationFrame()');
    }
    requestAnimationFrame(resizeInput);

    const sorted = comments
      .slice()
      .sort((a, b) => compareCodeUnitText(
        b?.createdAt || '',
        a?.createdAt || ''
      ));

    const previewEditKey = (c) => `${createModalFocusKey(
      'comment-preview',
      fieldKey,
      catIdx,
      suggestion?.id,
      c?.id
    )}:edit`;
    // The newest five comments, plus any older one whose edit is open: a
    // comment arriving while the viewer edits the fifth must not push that
    // editor out of the preview.
    const previewComments = sorted.filter(
      (c, index) => index < 5 || inlineEdits.has(previewEditKey(c))
    );
    const scroll = el('div', { className: 'community-annotation-comments-scroll' });
    for (const c of previewComments) {
      const commentPreviewFocusPrefix = createModalFocusKey(
        'comment-preview',
        fieldKey,
        catIdx,
        suggestion?.id,
        c?.id
      );
      const author = toCleanString(c?.authorUsername || '') || 'local';
      const time = toCleanString(c?.editedAt || c?.createdAt || '');
      const metaText = `${formatCommentAuthorHandle(session, author)}${time ? ` • ${formatRelativeTime(time)}` : ''}`;
      const isOwn = session.isMyComment(author);

      const item = el('div', { className: 'community-annotation-comment-preview-item' });
      item.appendChild(el('span', { className: 'community-annotation-comment-preview-meta', text: metaText }));

      const body = el('div', { className: 'community-annotation-comment-preview-body' });
      let currentText = toCleanString(c?.text || '');
      let isEditing = false;

      const editBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Edit' });
      const deleteBtn = el('button', { type: 'button', className: buttonClassName('quiet'), text: 'Delete' });
      const editFocusKey = previewEditKey(c);
      ownModalFocusKey(editBtn, editFocusKey);
      ownModalFocusKey(
        deleteBtn,
        `${commentPreviewFocusPrefix}:delete`
      );
      const inlineActions = el('span', { className: 'community-annotation-inline-action-links' }, [
        editBtn,
        deleteBtn
      ]);

      const renderPreview = () => {
        isEditing = false;
        body.innerHTML = '';
        const textWrap = el('span', { className: 'community-annotation-comment-preview-text' }, [currentText]);
        if (isOwn && canInteract) textWrap.appendChild(inlineActions);
        body.appendChild(textWrap);
      };

      const renderEdit = (text) => {
        isEditing = true;
        body.innerHTML = '';

        const inputWrap = el('div', { className: 'community-annotation-comment-bar-wrap community-annotation-comment-bar-wrap--edit' });
        const input = el('textarea', {
          className: 'community-annotation-comment-bar community-annotation-comment-bar--edit',
          'aria-label': 'Edit comment',
          placeholder: 'Edit comment…',
          rows: '1',
            title: 'Enter to save • Esc to cancel'
        });
        ownModalFocusKey(input, `${commentPreviewFocusPrefix}:edit-input`, {
          restoreKey: editFocusKey
        });
        input.value = text;
        const counter = el('div', {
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
          const nextText = toCleanString(input.value);
          if (!nextText) return;
          focusRenderedModalTarget(input);
          const ok = inlineEdits.commit(
            editFocusKey,
            () => session.editComment?.(fieldKey, catIdx, suggestion.id, c?.id, nextText)
          );
          if (ok) {
            currentText = nextText;
            notices.success('Comment updated', { category: 'annotation', duration: 1500 });
            renderPreview();
            editBtn.focus({ preventScroll: true });
          } else {
            notices.error('Failed to update comment', { category: 'annotation' });
          }
        };

        input.addEventListener('input', () => {
          counter.textContent = charCountText(input.value.length);
          inlineEdits.set(editFocusKey, 'text', input.value);
          resize();
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            inlineEdits.close(editFocusKey);
            renderPreview();
            editBtn.focus({ preventScroll: true });
            return;
          }
          if (isEnter(e)) {
            e.preventDefault();
            e.stopPropagation();
            save();
          }
        });

        inputWrap.appendChild(input);
        inputWrap.appendChild(counter);
        body.appendChild(inputWrap);
        if (typeof requestAnimationFrame !== 'function') {
          throw new ContractError('voting-animation-frame', 'Comment editing requires requestAnimationFrame()');
        }
        requestAnimationFrame(resize);
        return input;
      };

      if (isOwn && canInteract) {
        editBtn.addEventListener('click', () => {
          if (isEditing) return;
          inlineEdits.open(editFocusKey, {
            anchorId: suggestion?.id,
            noun: 'comment',
            values: { text: currentText }
          });
          focusField(renderEdit(currentText));
        });

        deleteBtn.addEventListener('click', () => {
          if (isEditing) return;
          showOwnedConfirmDialog(lifecycle, {
            title: 'Delete comment?',
            message: 'This will remove your comment. This action cannot be undone.',
            confirmText: 'Delete',
            returnFocusTo: deleteBtn,
            onConfirm: () => {
              if (!isCurrent()) return;
              const ok = session.deleteComment?.(fieldKey, catIdx, suggestion.id, c?.id);
              if (ok) {
                notices.success('Comment deleted', { category: 'annotation', duration: 1500 });
              } else {
                notices.error('Failed to delete comment', { category: 'annotation' });
              }
            }
          });
        });
      }

      const resumedEdit = isOwn && canInteract
        ? inlineEdits.resume(editFocusKey)
        : null;
      if (resumedEdit !== null) renderEdit(resumedEdit.text);
      else renderPreview();
      item.appendChild(body);
      scroll.appendChild(item);
    }
    const updateScrollFade = () => {
      const scrollable = scroll.scrollHeight > scroll.clientHeight + 1;
      scroll.classList.toggle('is-scrollable', scrollable);
      if (!scrollable) {
        scroll.classList.remove('is-at-bottom');
        return;
      }
      const atBottom = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1;
      scroll.classList.toggle('is-at-bottom', atBottom);
    };
    scroll.addEventListener('scroll', updateScrollFade, { passive: true });
    if (typeof requestAnimationFrame !== 'function') {
      throw new ContractError('voting-animation-frame', 'Comment scrolling requires requestAnimationFrame()');
    }
    requestAnimationFrame(updateScrollFade);
    setTimeout(updateScrollFade, 60);
    commentsBox.appendChild(scroll);
    if (sorted.length > 5) {
      const viewAllBtn = el('button', {
        type: 'button',
        className: buttonClassName('quiet', 'community-annotation-view-all'),
        text: `View all ${formatCountOf(sorted.length, 'comment')}`,
        'aria-label':
          `View all ${formatCountOf(sorted.length, 'comment')} for ` +
          `${toCleanString(suggestion?.label) || 'this suggestion'}`,
        'data-secondary-action': 'comments',
        'data-suggestion-id': toCleanString(suggestion?.id)
      });
      ownModalFocusKey(viewAllBtn, `${suggestionFocusPrefix}:comments`);
      viewAllBtn.addEventListener('click', () => {
        if (!isCurrent()) return;
        openSuggestionCommentsModal({
          session,
          fieldKey,
          catIdx,
          suggestion,
          canInteract,
          returnFocusTo: viewAllBtn
        });
      });
      commentsBox.appendChild(viewAllBtn);
    }
    card.appendChild(commentsBox);
  }

  if (!isCompact && allowModerationDrag && canModerate && suggestion?.id) {
    card.draggable = true;
    card.classList.add('community-annotation-moderation-draggable');
    card.title = 'Drag this suggestion onto another suggestion to merge (author-only).';
    card.addEventListener('dragstart', (e) => {
      if (!isCurrent()) return;
      if (!e.dataTransfer || typeof e.dataTransfer.setData !== 'function') {
        throw new ContractError('voting-data-transfer', 'Suggestion merging requires an exact DataTransfer');
      }
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(
        'application/x-cellucid-suggestion-merge',
        JSON.stringify({ fieldKey, catIdx, suggestionId: suggestion.id, label: suggestion?.label || '' })
      );
      activeSuggestionMergeDrag = { fieldKey: toCleanString(fieldKey), catIdx: Number(catIdx), suggestionId: String(suggestion.id) };
    });
    card.addEventListener('dragend', () => {
      activeSuggestionMergeDrag = null;
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      card.classList.add('is-merge-target');
      if (!e.dataTransfer) {
        throw new ContractError('voting-data-transfer', 'Suggestion merging requires an exact DataTransfer');
      }
      e.dataTransfer.dropEffect = 'move';
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-merge-target'));
    card.addEventListener('drop', (e) => {
      if (!isCurrent()) return;
      e.preventDefault();
      card.classList.remove('is-merge-target');
      if (!e.dataTransfer || typeof e.dataTransfer.getData !== 'function') {
        throw new ContractError('voting-data-transfer', 'Suggestion merging requires an exact DataTransfer');
      }
      const payload = JSON.parse(
        e.dataTransfer.getData('application/x-cellucid-suggestion-merge')
      );
      const fromId = toCleanString(payload?.suggestionId || '');
      const fromLabel = toCleanString(payload?.label || '');
      const intoId = toCleanString(suggestion?.id || '');
      const intoLabel = toCleanString(suggestion?.label || '');
      if (!fromId || !intoId || fromId === intoId) return;
      if (toCleanString(payload?.fieldKey || '') !== toCleanString(fieldKey) || Number(payload?.catIdx) !== Number(catIdx)) return;

      showOwnedConfirmDialog(lifecycle, {
        title: 'Merge suggestions?',
        tone: 'primary',
        message:
          `Merge "${fromLabel || fromId}" into "${intoLabel || intoId}"?\n\n` +
          `Votes will be combined (1 per user). Comments stay separate and can be reviewed via “View merged”.`,
        inputLabel: 'Optional merge note',
        inputPlaceholder: 'Why are these equivalent? (optional)',
        inputMaxLength: null,
        confirmText: 'Merge',
        onConfirm: (note) => {
          try {
            if (!isCurrent()) return;
            const mergeNote = toCleanString(note || '');
            const ok = session.addModerationMerge({
              fieldKey,
              catIdx,
              fromSuggestionId: fromId,
              intoSuggestionId: intoId,
              note: mergeNote || null
            });
            if (!ok) throw Object.assign(new Error('Failed to merge suggestions'), { code: 'voting-merge-failed' });
            notices.success('Merged suggestions (local moderation)', { category: 'annotation', duration: 2400 });
          } catch (error) {
            notices.error(failureSentence(error), { ...failureDetails(error),
              category: 'annotation'
            });
          }
        }
      });
    });
  }

  return card;
}
