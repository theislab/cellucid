/**
 * @fileoverview The control of an option of kind `comparison`: two
 * categories of one categorical field, each chosen under what it is.
 *
 *     Condition (i)
 *     [ condition                  ▾ ]
 *     Reference        Test
 *     [ control      ▾ ][ stimulated ▾ ]
 *
 * The value is `{field, reference, test}`, each category as the legend
 * shows it, and a number over 0 is more of the test
 * (`words/over-reference.js`). Two lists and no ticks: which of two is the
 * reference is the choice, and a list of ticks has no order to say it by.
 *
 * Choosing a field takes the category named like a control, else the one
 * listed first, as the reference (`DataLayer.referenceAmong`), and the other
 * as the test where there are two; of more, the test is the person's to name.
 * Choosing for one side what the other holds exchanges the two. While a side
 * is not chosen the record keeps the value before, and the field stands open
 * (`unfinished`), which the caller is told (`onWaiting`). A field's categories
 * may still be counted when it is chosen: the sides fill once they are.
 *
 * @module analysis/ui/components/comparison-control
 */

import { setControlAvailability } from '../../../utils/control-availability.js';
import { createControlMark, missingMark } from '../../../ui/components/control-mark.js';
import { createField, createSelect } from '../../../ui/components/controls.js';
import { choiceChildren, missingOption, optionElement, setOptions } from './select-options.js';

/** @typedef {{field: string, reference: string, test: string}} Comparison */

/** The two sides, in the order the form shows them: the reference is chosen first. */
const SIDES = Object.freeze([
  Object.freeze({ side: 'reference', label: 'Reference', other: 'test' }),
  Object.freeze({ side: 'test', label: 'Test', other: 'reference' }),
]);

const choose = (text = 'Choose…') => {
  const option = optionElement('', text);
  option.disabled = true;
  return option;
};

/**
 * @param {object} options
 * @param {{key: string, label: string, tip?: string}} options.entry
 * @param {() => Comparison|null} options.getValue - The value the form holds
 * @param {() => Array<{value: string, label: string, group?: string|null}>} options.fields - The categorical fields offered
 * @param {(field: string) => Array<{id: string, name: string}>} options.categoriesOf - A field's categories as its
 *   legend lists them, or [] while they are counted
 * @param {(field: string, names: string[]) => number} options.referenceAmong - The place of the reference among a field's
 *   categories, by the names of `categoriesOf`
 * @param {() => ReadonlyArray<string>} options.goneOf - The categories of the value held that are not there
 *   (`options/named-groups.js`), shown as missing
 * @param {(value: Comparison, how: {counted: boolean}) => void} options.onChange - Both sides are chosen; `counted`: by
 *   the categories of a field chosen earlier arriving
 * @param {() => void} options.onWaiting - A field is chosen and a side of it is not (`unfinished`)
 * @returns {{block: HTMLElement, set: () => void, refreshChoices: () => void, unfinished: () => string|null,
 *   focus: () => void, destroy: () => void}}
 */
export function createComparisonControl({ entry, getValue, fields, categoriesOf, referenceAmong, goneOf, onChange, onWaiting }) {
  const abort = new AbortController();
  const { signal } = abort;
  /** The field chosen and what of it is, while a side is not; null while the value held is what is shown. */
  let begun = /** @type {{field: string, reference: string|null, test: string|null, filled: boolean}|null} */ (null);
  /** The value last drawn: one set from outside drops a choice begun. */
  let drawn = /** @type {Comparison|null|undefined} */ (undefined);

  const fieldSelect = createSelect({ name: `${entry.key}-field`, options: [{ value: '', label: '—' }] });
  const fieldMark = createControlMark(fieldSelect);
  const block = createField({ label: entry.label, control: fieldSelect, tip: entry.tip, mark: fieldMark.root, className: 'field-select' });
  const sides = document.createElement('div');
  sides.className = 'options-comparison-sides';
  const selects = Object.fromEntries(SIDES.map(({ side, label }) => {
    const select = createSelect({ name: `${entry.key}-${side}`, options: [{ value: '', label: '—' }] });
    const mark = createControlMark(select);
    sides.append(createField({ label, control: select, mark: mark.root, className: 'field-select' }));
    return [side, { select, mark }];
  }));
  block.append(sides);

  const same = (a, b) => a === b || (!!a && !!b && a.field === b.field && a.reference === b.reference && a.test === b.test);

  function draw() {
    const held = getValue();
    if (!same(held, drawn)) begun = null;
    drawn = held;
    const shown = begun ?? held;
    const offered = fields();
    const field = shown?.field ?? '';
    const fieldMissing = field !== '' && !offered.some(choice => choice.value === field);
    setOptions(fieldSelect, choiceChildren(field === '' ? [choose()] : [], offered, fieldMissing ? [missingOption(field)] : []));
    fieldSelect.value = field;
    fieldMark.set(fieldMissing ? missingMark() : null);
    setControlAvailability(fieldSelect, offered.length === 0 && field === '' ? 'this dataset has no categorical field' : null);

    sides.hidden = shown === null;
    if (shown === null) return;
    const groups = categoriesOf(field);
    const gone = begun === null ? goneOf() : [];
    for (const { side } of SIDES) {
      const { select, mark } = selects[side];
      const name = shown[side];
      // A name the field no longer has, or one of other clusters than there are now, is shown as missing; while the
      // categories are counted it stands as it is.
      const missing = name !== null && (gone.includes(name) || (groups.length > 0 && !groups.some(group => group.id === name)));
      setOptions(select, [
        ...(name === null ? [choose(groups.length === 0 ? 'Reading…' : 'Choose…')] : groups.length === 0 && !missing ? [optionElement(name, name)] : []),
        ...groups.map(group => optionElement(group.id, group.name)),
        ...(missing ? [missingOption(name)] : []),
      ]);
      if (missing) select.selectedIndex = select.options.length - 1;
      else select.value = name ?? '';
      mark.set(missing ? missingMark() : null);
      setControlAvailability(select, name === null && groups.length === 1 ? 'the field has one category here' : null);
    }
  }

  /** Hand on the choice begun once both its sides are, else say that it waits. */
  function settle(counted) {
    if (begun === null) return;
    const { field, reference, test } = begun;
    if (reference === null || test === null) {
      draw();
      onWaiting();
      return;
    }
    const value = { field, reference, test };
    begun = null;
    drawn = value;
    onChange(value, { counted });
    draw();
  }

  /** The reference is taken, and of two the other is the test: once they are counted. */
  function fill() {
    const groups = begun === null || begun.filled ? [] : categoriesOf(begun.field);
    if (groups.length === 0) return false;
    const reference = groups[referenceAmong(begun.field, groups.map(({ name }) => name))];
    Object.assign(begun, { filled: true, reference: reference.id, test: groups.length === 2 ? groups.find(group => group !== reference).id : null });
    return true;
  }

  fieldSelect.addEventListener('change', () => {
    begun = { field: fieldSelect.value, reference: null, test: null, filled: false };
    fill();
    settle(false);
  }, { signal });

  for (const { side, other } of SIDES) {
    const { select } = selects[side];
    select.addEventListener('change', () => {
      const from = begun ?? getValue();
      const chosen = select.value;
      if (from === null || chosen === '') return;
      // What the other side held is this one's now: the two change places.
      begun = { field: from.field, filled: true, reference: from.reference, test: from.test, [side]: chosen, ...(from[other] === chosen ? { [other]: from[side] } : {}) };
      settle(false);
    }, { signal });
  }

  const refreshChoices = () => {
    if (!same(getValue(), drawn)) begun = null;
    if (fill()) settle(true);
    else draw();
  };
  refreshChoices();

  return {
    block,
    set: refreshChoices,
    refreshChoices,
    unfinished: () => begun?.field ?? null,
    focus: () => (begun === null ? fieldSelect : selects[begun.reference === null ? 'reference' : 'test'].select).focus(),
    destroy: () => abort.abort(),
  };
}
