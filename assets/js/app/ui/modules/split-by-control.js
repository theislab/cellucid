/**
 * Split by, in Compare views: a field and the button that keeps one view for
 * each of its categories (`view.split`, `view-controls.js`).
 *
 * The list holds the categorical fields of the cells, in their order. Until
 * a person chooses one it shows the field a view is most likely split by
 * (`utils/field-roles.js` `splitField`: a condition, else the samples), never
 * the one the view is colored by where there is another.
 *
 * @module ui/modules/split-by-control
 */

import { ContractError } from '../../../utils/errors.js';
import { splitField } from '../../utils/field-roles.js';

/**
 * @param {object} options
 * @param {HTMLElement} options.row - The control's row, hidden while no field can split a view
 * @param {HTMLSelectElement} options.select
 * @param {HTMLButtonElement} options.button
 * @param {{obsData: {fields: Array<object>}|null, getActiveField: () => ({key: string}|null), on?: Function, off?: Function}} options.state
 * @param {(field: string) => void} options.onSplit - A press on the button, with the field chosen
 */
export function createSplitByControl({ row, select, button, state, onSplit }) {
  if (typeof onSplit !== 'function') throw new ContractError('split-by-press', 'Split by requires what its button does.');
  /** The field a person chose, while the dataset holds it. */
  let chosen = '';
  let listed = '';

  /** List the fields there are now, and show the one chosen, else the one offered. */
  function refresh() {
    const fields = (state.obsData?.fields ?? [])
      .filter(field => field?.kind === 'category' && field._isDeleted !== true)
      .map(field => ({ key: field.key, categoryCount: Array.isArray(field.categories) ? field.categories.length : null, ofFrame: (field.obsm ?? null) !== null }));
    const keys = JSON.stringify(fields.map(field => field.key));
    if (keys !== listed) {
      listed = keys;
      select.replaceChildren(...fields.map(({ key }) => {
        const option = select.ownerDocument.createElement('option');
        option.value = key;
        option.textContent = key;
        return option;
      }));
    }
    if (!fields.some(field => field.key === chosen)) chosen = '';
    row.hidden = fields.length === 0;
    // A column of an obsm frame is offered and never the one shown first, as in every default by name.
    const byName = splitField(fields.filter(field => !field.ofFrame), state.getActiveField()?.key ?? '');
    select.value = chosen || byName || (fields[0]?.key ?? '');
  }

  const choose = () => { chosen = select.value; };
  const press = () => { if (select.value !== '') onSplit(select.value); };
  select.addEventListener('change', choose);
  button.addEventListener('click', press);
  state.on?.('field:changed', refresh);
  refresh();

  return {
    refresh,
    /** @param {string|null} reason - Why no view can be kept now, or null */
    setUnavailable(reason) {
      button.disabled = reason !== null;
      button.title = reason ?? 'Keep one view for each category of this field';
    },
    destroy() {
      select.removeEventListener('change', choose);
      button.removeEventListener('click', press);
      state.off?.('field:changed', refresh);
    },
  };
}
