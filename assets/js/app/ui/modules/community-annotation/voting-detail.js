/**
 * @fileoverview The voting dialog's content for one category: its consensus,
 * its suggestions by page, and the form of a new one, with the search of the
 * Cell Annotation Platform and the labels a model predicted
 * (`predicted-suggestions.js`).
 *
 * @module ui/modules/community-annotation/voting-detail
 */

import { notices } from '../../../../utils/notices.js';
import { getCommunityAnnotationAccessStore } from '../../../community-annotations/access-store.js';
import { formatCountOf, countNoun, formatPercent } from '../../../../utils/format-units.js';
import * as capApi from '../../../community-annotations/cap-api.js';
import { el, pressOnEnter } from './dom.js';
import { toCleanString, exceedsCodePointLimit } from '../../../../utils/clean-string.js';
import { createDomId } from '../../../utils/dom-id.js';
import { cancel, cancelled, onAbort } from '../../../../utils/abort.js';
import { ContractError, failureDetails, failureSentence, sayFailure } from '../../../../utils/errors.js';
import { writeText } from '../../../utils/dom-utils.js';
import { focusField } from '../../core/focus-field.js';
import {
  createModalFocusKey,
  ownModalFocusKey,
  ownModalDraft,
  requireInlineEditState,
  focusRenderedModalTarget,
  focusEnabledPaginationControl,
} from './modal-rerender.js';
import { parseMarkerGenesInput, mergeCapMarkerGenes } from './marker-genes.js';
import { compareCodeUnitText } from './suggestion-comments.js';
import { renderSuggestionCard } from './suggestion-card.js';
import { renderCapSearchResults } from './cap-search-results.js';
import { buildPredictedSuggestions } from './predicted-suggestions.js';
import { bucketKey } from './voting-parts.js';

export function buildVotingDetail({
  session,
  state,
  field,
  fieldKey,
  catIdx,
  lifecycle,
  viewState
}) {
  const panel = el('div', { className: 'community-annotation-voting-detail' });
  if (
    !lifecycle ||
    typeof lifecycle.isCurrent !== 'function' ||
    !lifecycle.signal
  ) {
    throw new ContractError('voting-render-lifecycle',
      'Community voting detail requires an exact render lifecycle'
    );
  }
  if (!viewState || typeof viewState !== 'object' || Array.isArray(viewState)) {
    throw new ContractError('voting-view-state', 'Community voting detail requires an exact view state');
  }
  const inlineEdits = requireInlineEditState(
    viewState.inlineEdits,
    'Community voting detail'
  );
  const isCurrent = () => (
    !lifecycle.signal.aborted &&
    lifecycle.isCurrent() &&
    panel.isConnected
  );

  // The bucket this panel is rendering. `catIdx` is a *position*, and the
  // session resolves it late against category registrations that
  // `ui/modules/legend/categorical-legend.js` and
  // `community-annotation/consensus-column.js` overwrite through
  // `setFieldCategories()` — a registration call that deliberately emits no
  // `changed` event, so nothing re-renders and nothing invalidates
  // `isCurrent()`. Every mutation that looks a suggestion up by id then fails
  // and says so, but creating one would succeed against whichever bucket the
  // position now names, filing a contributor's suggestion under a category
  // they never chose. Pin the bucket at render time and refuse instead.
  const renderedBucket = bucketKey(session, fieldKey, catIdx);
  const rendersCurrentBucket = () => (
    bucketKey(session, fieldKey, catIdx) === renderedBucket
  );

  const access = getCommunityAnnotationAccessStore();
  const isClosed = session.isFieldClosed?.(fieldKey) === true;
  const canInteract = !isClosed || access.isAuthor();
  if (isClosed && !access.isAuthor()) {
    panel.appendChild(el('div', { className: 'status-line', text: 'Closed by the author.' }));
  }

  const consensusSettings = session.getAnnotatableConsensusSettings?.(fieldKey) || null;
  const consensus = session.computeConsensus(fieldKey, catIdx, consensusSettings || undefined);
  const consensusLine = el('div', { className: `community-annotation-consensus status-${consensus.status}` });
  const label = consensus.label ? `"${consensus.label}"` : '—';
  consensusLine.textContent =
    consensus.status === 'consensus'
      ? `Consensus: ${label} (${formatPercent(consensus.confidence * 100)} • ${formatCountOf(consensus.voters, 'voter')})`
      : consensus.status === 'disputed'
        ? `Disputed: ${label} (${formatPercent(consensus.confidence * 100)} • ${formatCountOf(consensus.voters, 'voter')})`
        : `Pending (${formatCountOf(consensus.voters, 'voter')})`;
  panel.appendChild(consensusLine);

  // Ranked as the consensus ranks them (the session's order): the leader first.
  const suggestions = session.getSuggestions(fieldKey, catIdx);
  const suggestionPageSize = 25;
  const suggestionPageCount = Math.max(
    1,
    Math.ceil(suggestions.length / suggestionPageSize)
  );
  if (!Number.isSafeInteger(viewState.suggestionPage)) {
    viewState.suggestionPage = 0;
  }
  // Votes reorder the list. Keep the page that holds an open inline edit on
  // screen so a rebuild never pages the viewer's editor away.
  const editedAnchors = inlineEdits.anchorIds();
  const editedIndex = suggestions.findIndex(
    s => editedAnchors.has(toCleanString(s?.id))
  );
  if (editedIndex >= 0) {
    viewState.suggestionPage = Math.floor(editedIndex / suggestionPageSize);
  }
  viewState.suggestionPage = Math.max(
    0,
    Math.min(viewState.suggestionPage, suggestionPageCount - 1)
  );
  const list = el('div', {
    className: 'community-annotation-suggestions',
    role: 'list'
  });
  const suggestionPageStatus = el('div', {
    className: 'community-annotation-page-status',
    role: 'status'
  });
  const previousSuggestionPage = el('button', {
    type: 'button',
    className: 'btn',
    text: 'Previous suggestions'
  });
  const nextSuggestionPage = el('button', {
    type: 'button',
    className: 'btn',
    text: 'Next suggestions'
  });
  const renderSuggestionPage = () => inlineEdits.rebuild(() => {
    list.innerHTML = '';
    const page = viewState.suggestionPage;
    const start = page * suggestionPageSize;
    const shown = suggestions.slice(start, start + suggestionPageSize);
    if (!shown.length) {
      list.appendChild(el('div', {
        className: 'empty-state',
        text: 'No suggestions yet.'
      }));
    } else {
      for (const suggestion of shown) {
        const card = renderSuggestionCard({
          session,
          fieldKey,
          catIdx,
          suggestion,
          inlineEdits,
          mergeTargets: suggestions,
          lifecycle,
          canInteract
        });
        card.setAttribute('role', 'listitem');
        list.appendChild(card);
      }
    }
    suggestionPageStatus.textContent =
      `Page ${page + 1} of ${suggestionPageCount} · ` +
      `${formatCountOf(suggestions.length, 'suggestion')}`;
    previousSuggestionPage.disabled = page === 0;
    nextSuggestionPage.disabled = page >= suggestionPageCount - 1;
  });
  previousSuggestionPage.addEventListener('click', () => {
    if (!isCurrent() || viewState.suggestionPage === 0) return;
    viewState.suggestionPage -= 1;
    renderSuggestionPage();
    focusEnabledPaginationControl(
      previousSuggestionPage,
      nextSuggestionPage
    );
    list.scrollIntoView?.({ block: 'nearest' });
  });
  nextSuggestionPage.addEventListener('click', () => {
    if (
      !isCurrent() ||
      viewState.suggestionPage >= suggestionPageCount - 1
    ) {
      return;
    }
    viewState.suggestionPage += 1;
    renderSuggestionPage();
    focusEnabledPaginationControl(
      nextSuggestionPage,
      previousSuggestionPage
    );
    list.scrollIntoView?.({ block: 'nearest' });
  });
  renderSuggestionPage();
  panel.appendChild(list);
  if (suggestions.length > suggestionPageSize) {
    const suggestionPageControls = el('div', {
      className: 'community-annotation-page-controls'
    });
    suggestionPageControls.appendChild(previousSuggestionPage);
    suggestionPageControls.appendChild(suggestionPageStatus);
    suggestionPageControls.appendChild(nextSuggestionPage);
    panel.appendChild(suggestionPageControls);
  } else {
    panel.appendChild(suggestionPageStatus);
  }

  const formBox = el('div', { className: 'control-box' });
  formBox.appendChild(el('div', { className: 'community-annotation-new-title', text: 'New suggestion' }));
  if (!canInteract) {
    formBox.appendChild(el('div', { className: 'status-line', text: 'Closed by the author.' }));
  }

  const form = el('div', { className: 'community-annotation-new community-annotation-new-vertical' });
  const newSuggestionFocusPrefix = createModalFocusKey(
    'new-suggestion',
    fieldKey,
    catIdx
  );

  const labelRow = el('div', { className: 'community-annotation-label-row' });
  const labelInput = el('input', { type: 'text', className: 'obs-select', 'aria-label': 'Label', placeholder: 'Label (required)', disabled: !canInteract });
  const searchCapBtn = el('button', {
    type: 'button',
    className: 'btn btn-compact cap-btn',
    text: 'Search CAP',
    title: 'Search Cell Annotation Platform for cell types',
    disabled: !canInteract,
    'aria-expanded': 'false'
  });
  ownModalDraft(ownModalFocusKey(labelInput, `${newSuggestionFocusPrefix}:label`));
  ownModalFocusKey(searchCapBtn, `${newSuggestionFocusPrefix}:search-name`);

  labelRow.appendChild(labelInput);
  labelRow.appendChild(searchCapBtn);

  const ontRow = el('div', { className: 'community-annotation-label-row' });
  const ontInput = el('input', { type: 'text', className: 'obs-select', 'aria-label': 'Ontology id', placeholder: 'Ontology id (optional)', title: 'Ontology id, such as CL:0000625', disabled: !canInteract });
  const searchOntBtn = el('button', {
    type: 'button',
    className: 'btn btn-compact cap-btn',
    text: 'Search ontology',
    title: 'Search CAP by ontology ID',
    disabled: !canInteract,
    'aria-expanded': 'false'
  });
  ownModalDraft(ownModalFocusKey(ontInput, `${newSuggestionFocusPrefix}:ontology`));
  ownModalFocusKey(
    searchOntBtn,
    `${newSuggestionFocusPrefix}:search-ontology`
  );

  ontRow.appendChild(ontInput);
  ontRow.appendChild(searchOntBtn);

  const markerGenesRow = el('div', { className: 'community-annotation-label-row' });
  const markerGenesInput = el('input', { type: 'text', className: 'obs-select', 'aria-label': 'Marker genes', placeholder: 'Marker genes (optional)', title: 'Marker genes, separated by commas', disabled: !canInteract });
  const searchMarkersBtn = el('button', {
    type: 'button',
    className: 'btn btn-compact cap-btn',
    text: 'Search markers',
    title: 'Search CAP by marker genes',
    disabled: !canInteract,
    'aria-expanded': 'false'
  });
  ownModalDraft(ownModalFocusKey(
    markerGenesInput,
    `${newSuggestionFocusPrefix}:markers`
  ));
  ownModalFocusKey(
    searchMarkersBtn,
    `${newSuggestionFocusPrefix}:search-markers`
  );

  markerGenesRow.appendChild(markerGenesInput);
  markerGenesRow.appendChild(searchMarkersBtn);

  const evidenceInput = el('textarea', { className: 'obs-select community-annotation-textarea', 'aria-label': 'Evidence', placeholder: 'Evidence (optional)', disabled: !canInteract });
  ownModalDraft(ownModalFocusKey(evidenceInput, `${newSuggestionFocusPrefix}:evidence`));
  const capStatus = el('div', {
    className: 'cap-import-status',
    role: 'status',
    'aria-live': 'polite'
  });

  const searchButtons = [
    { button: searchCapBtn, idleText: 'Search CAP' },
    { button: searchOntBtn, idleText: 'Search ontology' },
    { button: searchMarkersBtn, idleText: 'Search markers' }
  ];
  let searchGeneration = 0;
  let activeSearchController = null;
  let activeSearchPanel = null;
  let activeSearchButton = null;

  const setSearchBusy = (busy, ownerButton = null) => {
    formBox.setAttribute('aria-busy', busy ? 'true' : 'false');
    for (const entry of searchButtons) {
      entry.button.disabled = !canInteract || busy;
      writeText(entry.button,
        busy && entry.button === ownerButton
          ? 'Searching…'
          : entry.idleText);
    }
  };
  const removeSearchPanel = () => {
    if (activeSearchPanel !== null) {
      activeSearchPanel.remove();
      activeSearchPanel = null;
    }
    if (activeSearchButton !== null) {
      activeSearchButton.setAttribute('aria-expanded', 'false');
      activeSearchButton.removeAttribute('aria-controls');
      activeSearchButton = null;
    }
  };
  const invalidateCapSearch = () => {
    searchGeneration += 1;
    cancel(activeSearchController, 'superseded', 'CAP form search was superseded.');
    activeSearchController = null;
    removeSearchPanel();
    setSearchBusy(false);
  };
  onAbort(lifecycle.signal, invalidateCapSearch);

  const applyCapResult = (result) => {
    if (!isCurrent()) {
      throw cancelled('closed', 'CAP result belongs to a retired form.');
    }
    const labelCandidates = [
      ['full CAP name', toCleanString(result?.fullName)],
      ['ontology term', toCleanString(result?.ontologyTerm)],
      ['short CAP name', toCleanString(result?.name)]
    ].filter(([, value]) => value);
    const selectedLabel = labelCandidates.find(
      ([, value]) => !exceedsCodePointLimit(value, 120)
    ) ?? null;
    const nextLabel = selectedLabel?.[1] ?? '';
    const nextOntologyId = toCleanString(result?.ontologyTermId);
    if (!nextLabel) {
      throw Object.assign(new Error(
        'Every label for this CAP result exceeds the 120-character suggestion limit'
      ), { code: 'voting-cap-label-length' });
    }
    if (exceedsCodePointLimit(nextOntologyId, 64)) {
      throw Object.assign(new Error(
        'This CAP ontology ID exceeds the 64-character suggestion limit'
      ), { code: 'voting-cap-ontology-length' });
    }
    const markerMerge = mergeCapMarkerGenes(
      markerGenesInput.value,
      [
        ...result.canonicalMarkerGenes,
        ...result.markerGenes
      ]
    );

    labelInput.value = nextLabel;
    ontInput.value = nextOntologyId;
    markerGenesInput.value = markerMerge.text;
    const parts = [
      `Added ${markerMerge.addedGenes.length} CAP ${countNoun(markerMerge.addedGenes.length, 'marker')}.`
    ];
    if (selectedLabel !== labelCandidates[0]) {
      parts.push(
        `Used the ${selectedLabel[0]} because earlier CAP label ` +
        `candidates exceed 120 characters.`
      );
    }
    if (markerMerge.duplicateGenes.length) {
      parts.push(
        `${markerMerge.duplicateGenes.length} duplicate CAP ` +
        `${countNoun(markerMerge.duplicateGenes.length, 'marker')}: ` +
        `${markerMerge.duplicateGenes.join(', ')}.`
      );
    }
    if (markerMerge.omittedGenes.length) {
      parts.push(
        `${markerMerge.omittedGenes.length} CAP ` +
        `${countNoun(markerMerge.omittedGenes.length, 'marker')} omitted at ` +
        `the 50-marker limit: ` +
        `${markerMerge.omittedGenes.join(', ')}.`
      );
    }
    capStatus.textContent = parts.join(' ');
  };

  const runCapSearch = async ({
    button,
    failureLabel,
    request
  }) => {
    if (!isCurrent()) return;
    invalidateCapSearch();
    const generation = ++searchGeneration;
    const controller = new AbortController();
    activeSearchController = controller;
    const stopRelay = onAbort(lifecycle.signal, () => {
      if (!controller.signal.aborted) {
        controller.abort(lifecycle.signal.reason);
      }
    });
    setSearchBusy(true, button);
    try {
      const envelope = await request(controller.signal);
      if (
        controller.signal.aborted ||
        generation !== searchGeneration ||
        activeSearchController !== controller ||
        !isCurrent()
      ) {
        return;
      }
      const resultPanelId = createDomId('cap-search-results');
      activeSearchPanel = renderCapSearchResults({
        results: envelope.results,
        omittedInvalidCount: envelope.omittedInvalidCount,
        onSelect: applyCapResult,
        onClose: invalidateCapSearch,
        returnFocusTo: button
      });
      activeSearchPanel.id = resultPanelId;
      activeSearchButton = button;
      button.setAttribute('aria-controls', resultPanelId);
      button.setAttribute('aria-expanded', 'true');
      // The results open under the row whose search produced them, not at
      // the end of the form below Add and Clear.
      const triggerRow = button.closest('.community-annotation-label-row');
      if (triggerRow === null) {
        throw Object.assign(new Error('A CAP search button must sit in its field row'), { code: 'voting-cap-button-row' });
      }
      triggerRow.after(activeSearchPanel);
    } catch (error) {
      if (
        controller.signal.aborted ||
        generation !== searchGeneration ||
        activeSearchController !== controller ||
        !isCurrent()
      ) {
        return;
      }
      notices.error(
        `${failureLabel}: ${sayFailure(error)}`,
        { category: 'annotation', ...failureDetails(error) }
      );
    } finally {
      stopRelay();
      if (
        generation === searchGeneration &&
        activeSearchController === controller
      ) {
        activeSearchController = null;
        if (isCurrent()) setSearchBusy(false);
      }
    }
  };

  searchCapBtn.addEventListener('click', () => {
    const searchTerm = toCleanString(labelInput.value);
    if (!searchTerm) {
      notices.info('Enter a cell type name to search', {
        category: 'annotation',
        duration: 2000
      });
      focusField(labelInput);
      return;
    }
    void runCapSearch({
      button: searchCapBtn,
      failureLabel: 'CAP search failed',
      request: (signal) => capApi.searchCellTypes(
        searchTerm,
        capApi.CAP_LOOKUP_LIMIT,
        { kind: 'name', signal }
      )
    });
  });

  searchOntBtn.addEventListener('click', () => {
    const searchTerm = toCleanString(ontInput.value);
    if (!searchTerm) {
      notices.info('Enter an ontology ID to search', {
        category: 'annotation',
        duration: 2000
      });
      focusField(ontInput);
      return;
    }
    void runCapSearch({
      button: searchOntBtn,
      failureLabel: 'CAP ontology search failed',
      request: (signal) => capApi.lookupByOntologyId(
        searchTerm,
        { signal }
      )
    });
  });

  searchMarkersBtn.addEventListener('click', () => {
    let markers;
    try {
      markers = parseMarkerGenesInput(markerGenesInput.value);
    } catch (error) {
      notices.error(failureSentence(error), { ...failureDetails(error),
        category: 'annotation'
      });
      return;
    }
    if (!markers?.length) {
      notices.info('Enter marker gene(s) to search', {
        category: 'annotation',
        duration: 2000
      });
      focusField(markerGenesInput);
      return;
    }
    const markerSignature = markers
      .slice()
      .sort(compareCodeUnitText)
      .join(',');
    void runCapSearch({
      button: searchMarkersBtn,
      failureLabel: 'CAP marker search failed',
      request: (signal) => capApi.searchCellTypes(
        markerSignature,
        capApi.CAP_LOOKUP_LIMIT,
        { kind: 'marker', markerGenes: markers, signal }
      )
    });
  });

  for (const input of [labelInput, ontInput, markerGenesInput]) {
    input.addEventListener('input', () => {
      if (!isCurrent()) return;
      invalidateCapSearch();
      capStatus.textContent = '';
    });
  }

  const actions = el('div', { className: 'community-annotation-suggestion-actions' });
  const addBtn = el('button', { type: 'button', className: 'btn', text: 'Add', disabled: !canInteract });
  const clearBtn = el('button', { type: 'button', className: 'btn', text: 'Clear', disabled: !canInteract });
  ownModalFocusKey(addBtn, `${newSuggestionFocusPrefix}:add`);
  ownModalFocusKey(clearBtn, `${newSuggestionFocusPrefix}:clear`);
  actions.appendChild(addBtn);
  actions.appendChild(clearBtn);

  if (canInteract) {
    addBtn.addEventListener('click', () => {
      try {
        if (!isCurrent()) return;
        // Added by Enter, the field it was pressed in keeps the keyboard for the next label.
        if (!form.contains(document.activeElement)) focusRenderedModalTarget(addBtn);
        if (!rendersCurrentBucket()) {
          notices.error(
            'Suggestion not added: the categories of this field changed while ' +
            'the panel was open, so this panel no longer names the same ' +
            'cluster. Close and reopen community voting, then add it again.',
            { category: 'annotation' }
          );
          return;
        }
        const markers = parseMarkerGenesInput(markerGenesInput.value);
        session.addSuggestion(fieldKey, catIdx, { label: labelInput.value, ontologyId: ontInput.value, evidence: evidenceInput.value, markers });
        invalidateCapSearch();
        labelInput.value = '';
        ontInput.value = '';
        markerGenesInput.value = '';
        evidenceInput.value = '';
        capStatus.textContent = '';
      } catch (err) {
        notices.error(failureSentence(err), { ...failureDetails(err), category: 'annotation' });
      }
    });
    pressOnEnter(addBtn, [labelInput, ontInput, markerGenesInput]);
  }
  clearBtn.addEventListener('click', () => {
    if (!canInteract || !isCurrent()) return;
    invalidateCapSearch();
    labelInput.value = '';
    ontInput.value = '';
    markerGenesInput.value = '';
    evidenceInput.value = '';
    capStatus.textContent = '';
  });

  const predicted = canInteract ? buildPredictedSuggestions({ session, state, field, lifecycle }) : null;
  if (predicted !== null) form.appendChild(predicted);
  form.appendChild(labelRow);
  form.appendChild(ontRow);
  form.appendChild(markerGenesRow);
  form.appendChild(evidenceInput);
  form.appendChild(capStatus);
  form.appendChild(actions);
  formBox.appendChild(form);
  panel.appendChild(formBox);

  return panel;
}
