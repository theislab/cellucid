/**
 * @fileoverview Shared highlight selection tool state.
 *
 * Highlight selection tools (annotation, lasso, proximity, KNN) maintain
 * per-tool undo/redo history and some cross-tool state (the unified candidate
 * set). Keeping this state in one object makes it easy to reset correctly when
 * switching tools without duplicating bookkeeping logic.
 *
 * @module ui/modules/highlight/selection-state
 */

import { CellSet, cellListsEqual } from '../../../../data/cell-set.js';
import { registerResidentHolder, residencyBudgetBytes } from '../../../../data/memory-budget.js';
import { ContractError } from '../../../../utils/errors.js';

const HISTORY_KEYS = Object.freeze([
  'annotationHistory',
  'lassoHistory',
  'proximityHistory',
  'knnHistory'
]);

/**
 * Bytes one recorded step holds: a cell list four a cell, a CellSet its
 * bitmask words.
 *
 * @param {{ candidates: CellSet|Uint32Array|null }} entry
 * @returns {number}
 */
function historyEntryBytes(entry) {
  const candidates = entry.candidates;
  if (candidates === null) return 0;
  if (candidates instanceof CellSet) return candidates.words.byteLength;
  if (candidates instanceof Uint32Array) return candidates.byteLength;
  throw new ContractError('selection-candidates', 'Selection history candidates must be a CellSet, a cell list, or null.');
}

/**
 * Record one undo step. The history has no step limit: the oldest steps go
 * only when every tool's recorded steps together exceed the `undoHistory`
 * residency budget (a share of the device's memory), and never the step just
 * recorded.
 *
 * @param {ReturnType<typeof createHighlightSelectionState>} selectionState
 * @param {'annotationHistory'|'lassoHistory'|'proximityHistory'|'knnHistory'} key
 * @param {{ candidates: CellSet|Uint32Array|null, step: number }} entry
 * @param {number} [budgetBytes]
 */
export function pushHistoryStep(
  selectionState,
  key,
  entry,
  budgetBytes = residencyBudgetBytes('undoHistory')
) {
  if (!HISTORY_KEYS.includes(key) || !Array.isArray(selectionState[key])) {
    throw new ContractError('selection-history-unknown', `Unknown selection history '${String(key)}'.`);
  }
  selectionState[key].push(entry);
  trimHistory(selectionState, budgetBytes, key);
}

/** Bytes every tool's recorded steps hold. */
function historyBytes(selectionState) {
  let total = 0;
  for (const historyKey of HISTORY_KEYS) {
    for (const recorded of selectionState[historyKey]) total += historyEntryBytes(recorded);
  }
  return total;
}

/**
 * Drop the oldest step of whichever tool holds the most bytes, so one tool's
 * huge selections cannot erase another tool's short trail, until every
 * tool's steps together hold no more than `budgetBytes`; the newest step of
 * `keep` (the one just recorded) stays.
 *
 * @param {ReturnType<typeof createHighlightSelectionState>} selectionState
 * @param {number} budgetBytes
 * @param {string|null} [keep]
 * @returns {number} Steps dropped
 */
function trimHistory(selectionState, budgetBytes, keep = null) {
  // Keyed by the four tool names, not by cells.
  const toolBytes = {};
  let total = 0;
  for (const historyKey of HISTORY_KEYS) {
    toolBytes[historyKey] = selectionState[historyKey]
      .reduce((sum, recorded) => sum + historyEntryBytes(recorded), 0);
    total += toolBytes[historyKey];
  }
  let dropped = 0;
  while (total > budgetBytes) {
    let victimKey = null;
    for (const historyKey of HISTORY_KEYS) {
      const keepNewest = historyKey === keep ? 1 : 0;
      if (selectionState[historyKey].length <= keepNewest) continue;
      if (victimKey === null || toolBytes[historyKey] > toolBytes[victimKey]) {
        victimKey = historyKey;
      }
    }
    if (victimKey === null) break;
    const evicted = historyEntryBytes(selectionState[victimKey].shift());
    toolBytes[victimKey] -= evicted;
    total -= evicted;
    dropped++;
  }
  return dropped;
}

/**
 * Count `selectionState`'s undo steps in the memory model's `undoHistory`
 * share (`data/memory-budget.js`): kept to the share as it changes, never
 * let go on their own (they are the person's work).
 *
 * @param {ReturnType<typeof createHighlightSelectionState>} selectionState
 * @returns {() => void} Stop counting
 */
export function countHistory(selectionState) {
  return registerResidentHolder('undoHistory', {
    label: 'selection undo steps',
    bytes: () => historyBytes(selectionState),
    trim: budget => {
      const dropped = trimHistory(selectionState, budget);
      return dropped === 0 ? null : `${dropped === 1 ? 'the oldest selection undo step' : `the ${dropped} oldest selection undo steps`}`;
    },
  });
}

/**
 * Would committing `next` leave the candidate set exactly as `current` is?
 *
 * A gesture that resolves to the cells already selected is not a step. Counting
 * it as one inflates the step number the panel reports and costs the user an
 * undo to reverse an action that did nothing.
 *
 * "No cells" is one state however it is spelled: a tool with no selection
 * (`null`) and a tool holding an empty candidate set are equally unchanged by a
 * gesture that selects nothing.
 *
 * @param {CellSet|Uint32Array|null} current - A CellSet or a cell list.
 * @param {CellSet|Uint32Array|null} next
 * @returns {boolean}
 */
export function selectionUnchanged(current, next) {
  const size = candidateCount(current, 'current');
  if (size !== candidateCount(next, 'next')) return false;
  if (size === 0) return true;
  // Equal sizes of unique cells: equal as sets exactly when equal ascending.
  return cellListsEqual(ascendingCells(current), ascendingCells(next));
}

function ascendingCells(candidates) {
  return candidates instanceof CellSet ? candidates.toUint32Array() : candidates;
}

function candidateCount(candidates, label) {
  if (candidates === null) return 0;
  if (candidates instanceof CellSet) return candidates.size;
  if (candidates instanceof Uint32Array) return candidates.length;
  throw new ContractError('selection-candidates',
    `Selection ${label} candidates must be a CellSet, a cell list, or null.`
  );
}

export function createHighlightSelectionState() {
  return {
    activeMode: 'annotation',

    // Annotation selection (Alt+click / Alt+drag)
    annotationCandidateSet: null,
    annotationStepCount: 0,
    annotationHistory: [],
    annotationRedoStack: [],

    // Lasso selection
    lassoHistory: [],
    lassoRedoStack: [],
    lastLassoCandidates: null,
    lastLassoStep: 0,

    // Proximity selection
    proximityHistory: [],
    proximityRedoStack: [],
    lastProximityCandidates: null,
    lastProximityStep: 0,

    // KNN selection
    knnHistory: [],
    knnRedoStack: [],
    lastKnnCandidates: null,
    lastKnnStep: 0
  };
}
