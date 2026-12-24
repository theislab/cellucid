/**
 * @fileoverview A cell type model's labels as suggestions for the field
 * voted on: for each of its categories, the label most of its cells were
 * given, with the model, the cells and the model's confidence as evidence.
 * A person asks for them, reads them all before one is written, and
 * publishes them in their own name; none carries a vote, because a
 * prediction never votes.
 *
 * Any prediction of the dataset serves any field: the label of a category is
 * counted here from each cell's own label, by the rule of the prediction's
 * own table of clusters (`numerics/programs/cluster-vote.js`), so a field
 * the model never voted within has its labels too, and one it did has the
 * table's.
 *
 * @module ui/modules/community-annotation/predicted-suggestions
 */

import { medianInPlace } from '../../../../numerics/order-stats.js';
import { cancelled, isCancellation } from '../../../../utils/abort.js';
import { failureDetails, failureSentence } from '../../../../utils/errors.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { notices } from '../../../../utils/notices.js';
import { quoteName, predictedTitle } from '../../../actions/targets/names.js';
import { annotationCategories, annotationFieldKey } from '../../../community-annotations/field-names.js';
import { UNASSIGNED_LABEL } from '../../../utils/field-constants.js';
import { el } from './dom.js';
import { createModalFocusKey, ownModalFocusKey } from './modal-rerender.js';
import { compareCodeUnitText } from './suggestion-comments.js';
import { showOwnedConfirmDialog } from './voting-modal-shell.js';

/** @typedef {import('../../../state/managers/field/dataset-fields.js').Prediction} Prediction */

/**
 * @typedef {Object} PredictedLabel - The label a model gives a category
 * @property {number} category - Where the field lists it
 * @property {string} label - The one most of its labelled cells were given; of equals, the first by name
 * @property {number} cells - How many were given it
 * @property {number} of - How many of its cells have a label
 * @property {number} confidence - The median of theirs, 0 to 1
 */

/**
 * The predictions that can suggest labels for `field`, one a run of a model,
 * as the dataset lists their labels. Labels the person renamed are theirs,
 * and a field that holds a prediction's own labels has nothing to learn of it.
 *
 * @param {import('../../../state/core/data-state.js').DataState} state
 * @param {Object} field
 * @returns {Prediction[]}
 */
export function predictionsFor(state, field) {
  const shown = state.predictionOf(field);
  return state.getFields().filter(each => each?._isDeleted !== true).flatMap(each => {
    const prediction = state.predictionOf(each);
    return prediction !== null && prediction.own === each.key && prediction.own !== shown?.own ? [prediction] : [];
  });
}

/**
 * The label a model gives each category of a field, by its cells: in the
 * field's order, without the categories none of whose cells has a label and
 * those most of whose cells the model left unassigned.
 *
 * @param {{codes: ArrayLike<number>, categories: ArrayLike<unknown>}} field
 * @param {{codes: ArrayLike<number>, categories: string[]}} labels - Each cell's own label
 * @param {ArrayLike<number>} confidence - Each cell's
 * @returns {PredictedLabel[]}
 */
export function predictedLabels(field, labels, confidence) {
  /** @type {Array<Map<number, number>>} */
  const counts = Array.from(field.categories, () => new Map());
  // A cell of no category or no label has a code past them.
  const labelled = cell => field.codes[cell] >= 0 && field.codes[cell] < counts.length && labels.codes[cell] >= 0 && labels.codes[cell] < labels.categories.length;
  for (let cell = 0; cell < field.codes.length; cell++) {
    if (!labelled(cell)) continue;
    const given = counts[field.codes[cell]];
    given.set(labels.codes[cell], (given.get(labels.codes[cell]) ?? 0) + 1);
  }
  // Each category's confidences side by side, for its median.
  const sizes = counts.map(given => [...given.values()].reduce((sum, cells) => sum + cells, 0));
  let all = 0;
  const starts = sizes.map(size => (all += size) - size);
  const sure = new Float64Array(all);
  const next = [...starts];
  for (let cell = 0; cell < field.codes.length; cell++) {
    if (labelled(cell)) sure[next[field.codes[cell]]++] = confidence[cell];
  }
  return counts.flatMap((given, category) => {
    const [most] = [...given].sort(([a, cellsOfA], [b, cellsOfB]) => cellsOfB - cellsOfA || compareCodeUnitText(labels.categories[a], labels.categories[b]));
    if (most === undefined || labels.categories[most[0]] === UNASSIGNED_LABEL) return [];
    return [{ category, label: labels.categories[most[0]], cells: most[1], of: sizes[category], confidence: medianInPlace(sure, sizes[category], starts[category]) }];
  });
}

/** What stands behind a predicted label, as its suggestion's evidence says it. @param {Prediction} prediction @param {PredictedLabel} predicted */
export function predictionEvidence({ by, version }, { cells, of, confidence }) {
  return `${predictedTitle(by)}${version === null ? '' : ` ${version}`}: ${cellsWords({ cells, of, confidence })}`;
}

const cellsWords = ({ cells, of, confidence }) => `${formatCount(cells)} of ${formatCountOf(of, 'cell')}, median confidence ${confidence.toFixed(2)}`;

/** The field of the dataset's key `key`, its cells loaded. */
async function loadedField(state, key, signal) {
  const at = state.getFields().findIndex(field => field?._isDeleted !== true && field?.key === key);
  if (at < 0) throw Object.assign(new Error(`The prediction's field ${quoteName(key)} is no longer in the dataset.`), { code: 'annotation-prediction-gone' });
  await state.ensureFieldLoaded(at, { signal, silent: true });
  return state.getFields()[at];
}

/**
 * The control that offers them in the voting dialog, a button a prediction;
 * null where the dataset holds none that serves the field.
 *
 * @param {{session: Object, state: import('../../../state/core/data-state.js').DataState, field: Object,
 *   lifecycle: {signal: AbortSignal, isCurrent: () => boolean}}} of
 * @returns {HTMLElement|null}
 */
export function buildPredictedSuggestions({ session, state, field, lifecycle }) {
  const predictions = predictionsFor(state, field);
  if (predictions.length === 0) return null;
  const fieldKey = annotationFieldKey(field);

  /** Read the prediction, show what it suggests, and write it when the person agrees. */
  const offer = async (prediction, button) => {
    const [labels, confidence] = [await loadedField(state, prediction.own, lifecycle.signal), await loadedField(state, prediction.confidence, lifecycle.signal)];
    if (!lifecycle.isCurrent()) throw cancelled('closed', 'The voting dialog was closed.');
    // By the names the repository knows them by: a position may name another category by the time the person agrees.
    const names = annotationCategories(field);
    const predicted = predictedLabels(field, labels, confidence.values);
    const added = predicted.filter(each => !session.isLabelSuggested(fieldKey, names[each.category], each.label));
    const held = predicted.length - added.length;
    if (added.length === 0) {
      notices.info(predicted.length === 0 ? `${prediction.by} labeled no cell of these categories.` : `Every label ${prediction.by} predicts here is suggested already.`, { category: 'annotation' });
      return;
    }
    showOwnedConfirmDialog(lifecycle, {
      title: `Suggest what ${prediction.by} predicts?`,
      message: `Each category gets the label most of its cells were given, as your suggestion without your vote. Delete the ones you do not believe; the others see them once you Publish.${
        held === 0 ? '' : ` ${formatCountOf(held, 'category', 'categories')} ${held === 1 ? 'has its' : 'have their'} label suggested already.`}`,
      details: added.map(each => `${field.categories[each.category]}: ${each.label} (${cellsWords(each)})`),
      confirmText: `Suggest ${formatCountOf(added.length, 'label')}`,
      tone: 'primary',
      returnFocusTo: button,
      onConfirm: () => {
        const count = session.addPredictedSuggestions(fieldKey, added.map(each => ({ category: names[each.category], label: each.label, evidence: predictionEvidence(prediction, each) })));
        notices.success(`${formatCountOf(count, 'label')} suggested (local)`, { category: 'annotation', duration: 1800 });
      },
    });
  };

  const box = el('div', { className: 'community-annotation-predicted' });
  for (const prediction of predictions) {
    const button = el('button', {
      type: 'button', className: 'btn btn-compact', text: `From ${prediction.by}…`,
      title: `Suggest the cell types ${prediction.by} predicted, for every category of this field`,
    });
    ownModalFocusKey(button, createModalFocusKey('predicted', fieldKey, prediction.own));
    button.addEventListener('click', () => {
      if (!lifecycle.isCurrent()) return;
      button.disabled = true;
      offer(prediction, button).catch(error => {
        if (!isCancellation(error)) notices.error(failureSentence(error), { category: 'annotation', ...failureDetails(error) });
      }).finally(() => { button.disabled = false; });
    });
    box.appendChild(button);
  }
  return box;
}
