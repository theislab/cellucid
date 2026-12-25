/**
 * @fileoverview Some categories of one categorical field, chosen in a form:
 * a field select, and under it the field's categories in a group picker
 * (`group-picker.js`). The value is `{field, categories}`, each category as
 * the legend shows it; what an option of kind `cells` ("Categories of…")
 * and one of kind `categories` (terminal states) hold.
 *
 * A field's categories may still be counted when it is chosen (they are
 * counted in a worker, `analysis-types/field-groups.js`): the field is shown
 * at once and the categories follow. With `every`, choosing a field takes
 * all its categories (the cells of a field); without, it takes those `first`
 * finds by their names (the control of a perturbation screen), or none, and the
 * value waits for the person to check at least one (a fate is named, never
 * assumed). A value has at least one category: while none is checked the
 * field stays open, waiting for one (`pending`), and `onWaiting` says so,
 * since the value the form holds is not what the picker shows then; without
 * `every`, unchecking the last one also hands on null (none named).
 *
 * @module analysis/ui/components/categories-picker
 */

import { createSelect } from '../../../ui/components/controls.js';
import { createGroupPicker } from './group-picker.js';
import { choiceChildren, optionElement, setOptions } from './select-options.js';

/**
 * @typedef {{field: string, categories: string[]}} CategoriesOfField
 */

/**
 * @param {object} options
 * @param {string} options.label - The option's label; the field select is
 *   "<label>: field", the picker's list "<label>: categories"
 * @param {string} options.labelId - The id of the option's label the form
 *   shows: with the state it shows, the picker's button's name
 * @param {() => Array<{value: string, label: string, group?: string|null}>} options.fields - The categorical fields
 *   offered, each by its key with the heading it is listed under
 * @param {(field: string) => Array<{id: string, name: string, count: number, color?: string}>} options.categoriesOf -
 *   A field's categories, or [] while they are counted
 * @param {() => ReadonlyArray<string>} options.goneOf - The categories of the value held that are not there
 *   (`options/named-groups.js`), shown as missing
 * @param {boolean} options.every - Whether choosing a field takes all its categories
 * @param {(categories: string[]) => string[]} [options.first] - Without `every`, those of a field's categories a
 *   field just chosen takes; left out, none
 * @param {(value: CategoriesOfField|null, how: {counted: boolean}) => void} options.onChange - A value
 *   a person made (null: the last category unchecked, without `every`); `counted`: made by the categories of a
 *   field chosen earlier arriving
 * @param {() => void} options.onWaiting - The field shown has no category checked: `pending` names it until one is
 * @returns {{root: HTMLDivElement, fieldSelect: HTMLSelectElement, show: (value: CategoriesOfField|null) => void,
 *   choose: (field: string) => void, pending: () => (string|null), forget: () => void, refresh: () => void,
 *   destroy: () => void}}
 */
export function createCategoriesPicker({ label, labelId, fields, categoriesOf, goneOf, every, first = () => [], onChange, onWaiting }) {
  for (const [name, value] of Object.entries({ fields, categoriesOf, goneOf, first, onChange, onWaiting })) {
    if (typeof value !== 'function') throw new TypeError(`A categories picker's ${name} must be a function`);
  }
  const abort = new AbortController();
  const fieldSelect = createSelect({ name: `${label}-field`, options: [{ value: '', label: '—' }] });
  fieldSelect.setAttribute('aria-label', `${label}: field`);
  /** The field chosen whose value is not made yet (its categories counted, or none checked), or null. */
  let pendingField = null;
  /** Whether a person left the pending field with none checked: its categories, counted again, are not all taken then. */
  let emptied = false;
  /** The value shown, when there is one. */
  let held = /** @type {CategoriesOfField|null} */ (null);

  const picker = createGroupPicker({
    label: `${label}: categories`,
    labelId,
    noun: 'categories',
    groups: [],
    value: { mode: 'subset', ids: [] },
    onChange: next => {
      const field = fieldSelect.value;
      const ids = next.mode === 'all' ? categoriesOf(field).map(group => group.id) : next.ids;
      if (field === '') return;
      if (ids.length === 0) {
        // None named: the field stays open, waiting for one.
        const named = held !== null;
        pendingField = field;
        emptied = true;
        held = null;
        if (named && !every) onChange(null, { counted: false });
        onWaiting();
        return;
      }
      pendingField = null;
      emptied = false;
      held = { field, categories: ids };
      onChange(held, { counted: false });
    },
  });
  const root = document.createElement('div');
  root.className = 'options-categories';
  root.append(fieldSelect, picker.root);

  /** The field select lists the fields offered and the one shown, which the data may no longer offer. */
  const listFields = shown => {
    const offered = fields();
    setOptions(fieldSelect, choiceChildren([], offered, offered.some(choice => choice.value === shown) ? [] : [optionElement(shown, shown)]));
    fieldSelect.value = shown;
  };

  /** Draw a field with its categories and these checked (every one: the picker's "all", where `every` takes all). */
  const draw = (field, checked) => {
    listFields(field);
    const groups = categoriesOf(field);
    const gone = held === null ? [] : goneOf();
    // While its categories are counted, the value stands as it is.
    const whole = every && gone.length === 0 && groups.length > 0 && checked.length === groups.length;
    picker.setGroups(groups, null, gone);
    picker.setValue(whole ? { mode: 'all' } : { mode: 'subset', ids: checked }, gone);
  };

  /** The categories a field just chosen takes: every one where `every`, else those `first` finds (none while they are counted). */
  const takenOf = groups => {
    const ids = groups.map(group => group.id);
    return every ? ids : first(ids);
  };

  /** A field a person chose: the categories it takes (once they are counted), else none yet. */
  const choose = field => {
    const taken = takenOf(categoriesOf(field));
    emptied = false;
    if (taken.length > 0) {
      pendingField = null;
      held = { field, categories: taken };
      draw(field, held.categories);
      onChange(held, { counted: false });
      return;
    }
    pendingField = field;
    draw(field, []);
    onWaiting();
  };
  fieldSelect.addEventListener('change', () => choose(fieldSelect.value), { signal: abort.signal });

  return {
    root,
    fieldSelect,
    /** Show a value (null: none yet, a field chosen and waiting keeps waiting). */
    show(value) {
      held = value;
      if (value !== null) {
        pendingField = null;
        draw(value.field, value.categories);
      } else if (pendingField !== null) {
        draw(pendingField, []);
      }
    },
    choose,
    /** The field chosen whose value is not made yet, or null. */
    pending: () => pendingField,
    /** Drop a field waiting for its value (another choice was made, or a value set from outside). */
    forget() {
      pendingField = null;
      emptied = false;
    },
    /** The data changed: a field chosen while its categories were counted takes its own, once they are. */
    refresh() {
      if (pendingField !== null) {
        const taken = emptied ? [] : takenOf(categoriesOf(pendingField));
        if (taken.length > 0) {
          const field = pendingField;
          pendingField = null;
          held = { field, categories: taken };
          draw(field, held.categories);
          onChange(held, { counted: true });
          return;
        }
        draw(pendingField, picker.getValue().mode === 'subset' ? picker.getValue().ids : []);
        return;
      }
      if (held !== null) draw(held.field, held.categories);
    },
    destroy() {
      abort.abort();
      picker.destroy();
      root.remove();
    },
  };
}
