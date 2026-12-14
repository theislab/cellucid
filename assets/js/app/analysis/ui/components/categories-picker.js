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
 * all its categories (the cells of a field); without, it takes none, and the
 * value waits for the person to check at least one (a fate is named, never
 * assumed). A value has at least one category: with `every`, the picker
 * hands on nothing while none is checked; without, unchecking the last one
 * hands on null (none named), and the field stays open, waiting.
 *
 * @module analysis/ui/components/categories-picker
 */

import { createSelect } from '../../../ui/components/controls.js';
import { createGroupPicker } from './group-picker.js';

/**
 * @typedef {{field: string, categories: string[]}} CategoriesOfField
 */

/**
 * @param {object} options
 * @param {string} options.label - The option's label; the field select is
 *   "<label>: field", the picker's list "<label>: categories"
 * @param {string} options.labelId - The id of the option's label the form
 *   shows: with the state it shows, the picker's button's name
 * @param {() => string[]} options.fields - The categorical fields offered, by key
 * @param {(field: string) => Array<{id: string, name: string, count: number, color?: string}>} options.categoriesOf -
 *   A field's categories, or [] while they are counted
 * @param {boolean} options.every - Whether choosing a field takes all its categories
 * @param {(value: CategoriesOfField|null, how: {counted: boolean}) => void} options.onChange - A value
 *   a person made (null: the last category unchecked, without `every`); `counted`: made by the categories of a
 *   field chosen earlier arriving
 * @returns {{root: HTMLDivElement, fieldSelect: HTMLSelectElement, show: (value: CategoriesOfField|null) => void,
 *   choose: (field: string) => void, pending: () => (string|null), forget: () => void, refresh: () => void,
 *   destroy: () => void}}
 */
export function createCategoriesPicker({ label, labelId, fields, categoriesOf, every, onChange }) {
  for (const [name, value] of Object.entries({ fields, categoriesOf, onChange })) {
    if (typeof value !== 'function') throw new TypeError(`A categories picker's ${name} must be a function`);
  }
  const abort = new AbortController();
  const fieldSelect = createSelect({ name: `${label}-field`, options: [{ value: '', label: '—' }] });
  fieldSelect.setAttribute('aria-label', `${label}: field`);
  /** The field chosen whose value is not made yet (its categories counted, or none checked), or null. */
  let pendingField = null;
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
        if (every || held === null) return;
        // None named: the field stays open, waiting for one.
        pendingField = field;
        held = null;
        onChange(null, { counted: false });
        return;
      }
      pendingField = null;
      held = { field, categories: ids };
      onChange(held, { counted: false });
    },
  });
  const root = document.createElement('div');
  root.className = 'options-categories';
  root.append(fieldSelect, picker.root);

  const option = name => {
    const element = document.createElement('option');
    element.value = name;
    element.textContent = name;
    return element;
  };
  /** The field select lists the fields offered and the one shown, which the data may no longer offer. */
  const listFields = shown => {
    fieldSelect.replaceChildren(...[...new Set([...fields(), shown])].map(option));
    fieldSelect.value = shown;
  };

  /** Draw a field with its categories and these checked (every one: the picker's "all", where `every` takes all). */
  const draw = (field, checked) => {
    listFields(field);
    const groups = categoriesOf(field);
    picker.setGroups(groups);
    // While its categories are counted, the value stands as it is.
    const chosen = checked.filter(id => groups.length === 0 || groups.some(group => group.id === id));
    picker.setValue(every && groups.length > 0 && chosen.length === groups.length ? { mode: 'all' } : { mode: 'subset', ids: chosen });
  };

  /** A field a person chose: every category of it where `every` (once they are counted), else none yet. */
  const choose = field => {
    const groups = categoriesOf(field);
    if (every && groups.length > 0) {
      pendingField = null;
      held = { field, categories: groups.map(group => group.id) };
      draw(field, held.categories);
      onChange(held, { counted: false });
      return;
    }
    pendingField = field;
    draw(field, []);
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
    },
    /** The data changed: a field chosen while its categories were counted takes them all, once they are, where `every`. */
    refresh() {
      if (pendingField !== null) {
        const groups = categoriesOf(pendingField);
        if (every && groups.length > 0) {
          const field = pendingField;
          pendingField = null;
          held = { field, categories: groups.map(group => group.id) };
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
