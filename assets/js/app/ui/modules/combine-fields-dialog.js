/**
 * @fileoverview Combine categories (Color by › Categorical fields › New field
 * from this one › Combine with another field): a new categorical field of
 * what cells have in the selected field and another together ("CD14+
 * Monocytes · stimulated"), made by the action `field.combine` as one step.
 *
 * Below the field to combine with stands each combination cells have, with
 * how many, as the action will make them, worked out by the same function
 * (`combined-categories.js`). **New field** names the field made: the two
 * names, until the person types one. A refusal of the action is said on the
 * status line and the dialog stays open.
 *
 * @module ui/modules/combine-fields-dialog
 */

import { wireAppDialog } from '../components/app-dialog.js';
import { fitNames } from '../components/name-list.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { categoryPlacesOf } from '../../utils/category-order.js';
import { labelOfParts, makeUniqueLabel } from '../../utils/label-utils.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { isQuietFailure, reportActionFailure } from '../../actions/control-dispatch.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { finishStepsInSlices } from '../../analysis/shared/concurrency-utils.js';
import { combineSteps } from '../../state/managers/field/combined-categories.js';
import { FieldSource } from '../../utils/field-constants.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { failureSentence } from '../../../utils/errors.js';

const IDS = Object.freeze({
  dialog: 'combine-fields-dialog',
  form: 'combine-fields-form',
  source: 'combine-fields-source',
  other: 'combine-fields-with',
  rows: 'combine-fields-rows',
  name: 'combine-fields-name',
  status: 'combine-fields-status',
  apply: 'combine-fields-apply',
});

function requireById(ownerDocument, id) {
  const element = ownerDocument.getElementById(id);
  if (element === null) throw new TypeError(`The Combine categories dialog requires #${id}.`);
  return element;
}

/**
 * @param {{ownerDocument?: Document, state: object, actions?: ReturnType<typeof getActions>}} options
 * @returns {{open: (key: string, opener?: HTMLElement|(() => HTMLElement|null)|null) => void, destroy: () => void}}
 */
export function initCombineFieldsDialog({ ownerDocument = document, state, actions = getActions() }) {
  const dom = Object.fromEntries(Object.entries(IDS).map(([name, id]) => [name, requireById(ownerDocument, id)]));
  const owner = wireAppDialog(dom.dialog, { ofDataset: true, onClose: letGo });
  const controller = new AbortController();
  const { signal } = controller;
  /** The field the dialog was opened on, by its name. @type {string|null} */
  let first = null;
  /** The two fields whose combinations are on show, or null while there are none. @type {string[]|null} */
  let combined = null;
  /** The preview under way, ended by a newer one. @type {AbortController|null} */
  let preview = null;
  let busy = false;
  /** Whether the person typed the name, which then stays when the other field changes. */
  let named = false;

  const shownFields = () => state.getFields().filter(field => field && field._isDeleted !== true);

  /** The name suggested: the two fields', free beside the fields there are. */
  const nameNow = () => makeUniqueLabel(labelOfParts([first, dom.other.value]), shownFields().map(({ key }) => key));

  /** The dialog is closed: the combinations on show and the reading under way go. */
  function letGo() {
    preview?.abort();
    preview = null;
    combined = null;
    dom.rows.replaceChildren();
  }

  function renderApply() {
    setControlAvailability(dom.apply, busy ? 'The fields are being combined' : combined === null ? 'Choose a field to combine with' : null);
  }

  /** A field's categories, read. */
  async function sourceOf(key, own) {
    const index = state.getFields().findIndex(field => field && field._isDeleted !== true && field.key === key);
    const read = await state.ensureFieldLoaded(index, { silent: true, signal: own });
    const field = state.getFields()[index] ?? read;
    const labels = field.categories.map(categoryDisplayName);
    return { codes: field.codes, names: labels, labels, places: categoryPlacesOf(field) };
  }

  /** Work out what cells have in both and show it; the latest asked wins. */
  async function update() {
    preview?.abort();
    preview = null;
    combined = null;
    renderApply();
    if (!named) dom.name.value = dom.other.value === '' ? '' : nameNow();
    dom.rows.replaceChildren();
    if (dom.other.value === '') {
      dom.status.textContent = 'Choose a field to combine with.';
      return;
    }
    const mine = new AbortController();
    preview = mine;
    const keys = [first, dom.other.value];
    dom.status.textContent = 'Reading the fields…';
    try {
      const sources = [];
      for (const key of keys) sources.push(await sourceOf(key, mine.signal));
      const { categories, cells, without } = await finishStepsInSlices(combineSteps(sources), { signal: mine.signal });
      if (preview !== mine) return;
      if (categories.length === 0) {
        dom.status.textContent = 'No open cell has a category in both.';
        return;
      }
      dom.rows.replaceChildren(...categories.map((category, at) => {
        const row = Object.assign(ownerDocument.createElement('div'), { className: 'group-categories-row' });
        const words = Object.assign(ownerDocument.createElement('span'), { className: 'group-categories-category', textContent: category, title: category });
        const count = Object.assign(ownerDocument.createElement('span'), { className: 'order-categories-cells', textContent: formatCount(cells[at]) });
        row.append(words, count);
        return row;
      }));
      fitNames(dom.rows.querySelectorAll('.group-categories-category'));
      const missing = without === 0 ? '' : `; ${formatCountOf(without, 'cell lacks one of the two and gets none', 'cells lack one of the two and get none')}`;
      dom.status.textContent = `${formatCountOf(categories.length, 'category', 'categories')}${missing}.`;
      combined = keys;
      renderApply();
    } catch (error) {
      if (preview !== mine) return;
      dom.status.textContent = failureSentence(error);
    }
  }

  /** Open the dialog for the categorical field called `key`. */
  function open(key, opener = null) {
    first = key;
    busy = false;
    dom.source.textContent = `${key}: each cell takes its category here and in the other field, as one.`;
    const none = Object.assign(ownerDocument.createElement('option'), { value: '', textContent: 'Choose…' });
    dom.other.replaceChildren(none, ...shownFields().filter(field => field.kind === 'category' && field.key !== key)
      .map(field => Object.assign(ownerDocument.createElement('option'), { value: field.key, textContent: field.key })));
    named = false;
    owner.open(opener);
    void update();
  }

  async function apply() {
    if (combined === null || busy) return;
    const name = dom.name.value.trim();
    const opening = owner.opening();
    busy = true;
    renderApply();
    try {
      await actions.dispatch('field.combine', { fields: combined.map(key => ({ source: FieldSource.OBS, key })), ...(name === '' ? {} : { name }) });
      opening.close();
    } catch (error) {
      if (opening.isShown() && error instanceof ActionRefused && !isQuietFailure(error)) dom.status.textContent = failureSentence(error);
      else reportActionFailure(error, { failure: 'The fields could not be combined', category: 'filter' });
    }
    if (!opening.isShown()) return;
    busy = false;
    renderApply();
  }

  dom.other.addEventListener('change', () => void update(), { signal });
  dom.name.addEventListener('input', () => { named = dom.name.value.trim() !== ''; }, { signal });
  dom.form.addEventListener('submit', event => {
    event.preventDefault();
    void apply();
  }, { signal });

  return {
    open,
    destroy() {
      preview?.abort();
      controller.abort();
      owner.destroy();
    },
  };
}
