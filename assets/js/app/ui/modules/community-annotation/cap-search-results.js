/**
 * @fileoverview The results of a search in the Cell Annotation Platform, as
 * the list a new suggestion is filled from.
 *
 * @module ui/modules/community-annotation/cap-search-results
 */

import { notices } from '../../../../utils/notices.js';
import { countNoun } from '../../../../utils/format-units.js';
import { el } from './dom.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { ContractError, failureDetails, failureSentence } from '../../../../utils/errors.js';
import { markerGeneKey } from './marker-genes.js';

// =============================================================================
// CAP Integration UI Components
// =============================================================================

/**
 * Render CAP search results dropdown
 */
export function renderCapSearchResults({
  results,
  omittedInvalidCount,
  onSelect,
  onClose,
  returnFocusTo
}) {
  if (!Array.isArray(results)) {
    throw new ContractError('voting-cap-results', 'CAP result rendering requires an exact results array');
  }
  if (
    !Number.isSafeInteger(omittedInvalidCount) ||
    omittedInvalidCount < 0
  ) {
    throw new ContractError('voting-cap-omitted',
      'CAP result rendering requires a nonnegative omitted-invalid count'
    );
  }
  const container = el('div', {
    className: 'cap-search-results',
    role: 'region',
    'aria-label': 'CAP search results',
    'aria-live': 'polite'
  });

  if (omittedInvalidCount > 0) {
    container.appendChild(el('div', {
      className: 'cap-search-warning',
      role: 'status',
      text:
        `CAP omitted ${omittedInvalidCount} invalid upstream ` +
        `${countNoun(omittedInvalidCount, 'result')}.`
    }));
  }

  if (!results.length) {
    container.appendChild(el('p', { className: 'empty-state', text: 'No results found in the CAP database.' }));
  } else {
    const list = el('ul', { className: 'cap-search-result-list' });
    for (const result of results) {
      const listItem = el('li', { className: 'cap-search-result-list-item' });
      const item = el('button', {
        type: 'button',
        className: 'cap-search-item'
      });

      const displayName = toCleanString(result.fullName) || toCleanString(result.ontologyTerm) || toCleanString(result.name);
      const nameRow = el('div', { className: 'cap-search-item-name' });
      nameRow.appendChild(el('span', { text: displayName || '—' }));
      if (result.ontologyTermId) {
        nameRow.appendChild(el('span', { className: 'cap-ontology-id', text: result.ontologyTermId }));
      }
      item.appendChild(nameRow);

      if (result.synonyms?.length) {
        item.appendChild(el('div', { className: 'cap-search-item-synonyms', text: `Synonyms: ${result.synonyms.join(', ')}` }));
      }

      const combinedMarkers = [];
      const markerKeys = new Set();
      for (const gene of [
        ...(result.canonicalMarkerGenes ?? []),
        ...(result.markerGenes ?? [])
      ]) {
        const key = markerGeneKey(gene);
        if (markerKeys.has(key)) continue;
        markerKeys.add(key);
        combinedMarkers.push(gene);
      }
      if (combinedMarkers.length) {
        item.appendChild(el('div', {
          className: 'cap-search-item-markers',
          text:
            `Markers: ${combinedMarkers.join(', ')}`
        }));
      }

      item.setAttribute(
        'aria-label',
        `Use CAP result ${displayName || result.id || 'unnamed result'}`
      );
      item.addEventListener('click', () => {
        try {
          onSelect?.(result);
          onClose?.();
          if (
            returnFocusTo instanceof HTMLElement &&
            returnFocusTo.isConnected &&
            typeof returnFocusTo.focus === 'function'
          ) {
            returnFocusTo.focus();
          }
        } catch (error) {
          notices.error(failureSentence(error), { ...failureDetails(error),
            category: 'annotation'
          });
        }
      });

      listItem.appendChild(item);
      list.appendChild(listItem);
    }
    container.appendChild(list);
  }

  const closeBtn = el('button', { type: 'button', className: 'btn cap-search-close', text: 'Close' });
  closeBtn.addEventListener('click', () => {
    onClose?.();
    if (
      returnFocusTo instanceof HTMLElement &&
      returnFocusTo.isConnected &&
      typeof returnFocusTo.focus === 'function'
    ) {
      returnFocusTo.focus();
    }
  });
  container.appendChild(closeBtn);

  return container;
}
