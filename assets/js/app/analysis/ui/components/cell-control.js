/**
 * @fileoverview The control of an option of kind `cell` (a pseudotime's
 * root): one cell, `{field, category, cell}`, as `option-schema.js` holds
 * it. Three short lines at the narrowest sidebar, each of native controls
 * with their labels; the detail is behind the option's (i):
 *
 *     Root (i)                    Picked cell ×
 *     [ clusters    ▾ ][ Ductal       ▾ ]
 *     [ Pick on the plot ][ By name ]
 *
 * - **Field** lists the categorical fields; while nothing is chosen it shows
 *   the one the view in focus is colored by (else the first a dataset opens
 *   colored by) and commits nothing.
 * - **Category** lists the field's categories as the legend shows them.
 *   Choosing one commits `{field, category, cell: null}`: the earliest cell
 *   of that category, which the method finds when it runs.
 * - **Pick on the plot** arms a pick (`app/ui/modules/cell-pick.js`, through
 *   the context): the next click on a cell in any view takes it, with its
 *   category in the field. Pressed again, it disarms. **By name** finds a
 *   cell by its obs name in its place; a name several cells share takes the
 *   first of them by original position, and the (i) says so.
 * - **The file's root**: where the file stores one (scanpy's
 *   `uns['iroot']`, through the optional context call `storedCell`), the
 *   category select offers it last, under "This file"; choosing it takes
 *   that cell with its category in the field, as a picked cell is taken.
 *   It is offered only while it is open and has a category in the field.
 * - **The state word**, one of five of a known length: Earliest cell,
 *   Picked cell, Named cell, File's root, or "Click a cell · Esc" while a
 *   pick is armed.
 *   It stands on the label's line, where the narrowest sidebar has room for
 *   it beside two buttons' worth of words; its sentence is the (i)'s "Now"
 *   row. **Clear** (×, beside it) goes back to the earliest cell of the
 *   category.
 * - A picked or named cell then a change: another category clears the cell;
 *   another field keeps the cell and takes its category there, and a cell
 *   with none there refuses the change.
 *
 * The control never records anything: what it commits is the form's draft.
 * Nothing here is keyed to a method or to the word "root": the words are
 * the option's label.
 *
 * @module analysis/ui/components/cell-control
 */

import { setControlAvailability } from '../../../utils/control-availability.js';
import { ICONS, createButton, createIconButton, createInfoTip, createSelect } from '../../../ui/components/controls.js';
import { createControlMark, missingMark } from '../../../ui/components/control-mark.js';
import { createDomId } from '../../../utils/dom-id.js';
import { isCancellation } from '../../../../utils/abort.js';
import { formatCount } from '../../../../utils/format-units.js';
import { lowerFirst } from '../../../../utils/text-case.js';
import { focusField } from '../../../ui/core/focus-field.js';
import { choiceChildren, missingOption, setOptions } from './select-options.js';

/** The state word of the control: each of a known length, so the line never wraps. */
const CELL_STATE_WORDS = Object.freeze({
  earliest: 'Earliest cell',
  picked: 'Picked cell',
  named: 'Named cell',
  stored: 'File\'s root',
  picking: 'Click a cell · Esc',
});

/** The category select's choice of the file's own root: last, in a group of its own, told apart by its mark. */
const STORED_LABEL = 'The file\'s root';
const STORED_GROUP = 'This file';

/**
 * The context calls the control reads (`render-options-form.js` documents
 * each): the fields and their categories, a cell's category in a field, the
 * names of cells, and the pick.
 */
const CELL_CONTEXT_CALLS = Object.freeze([
  'labelingChoices', 'labelingCategories', 'defaultCategoricalField', 'cellOf', 'cellName', 'cellsNamed', 'pickCell', 'pickCellUnavailable',
]);

/**
 * @param {object} options
 * @param {{key: string, label: string, tip: string}} options.entry
 * @param {() => object} options.getContext - The form's context now
 * @param {() => object} options.getRecord - The form's record now
 * @param {(value: {field: string, category: string, cell: number|null}|null) => void} options.commit
 * @returns {{block: HTMLElement, set: () => void, refreshChoices: () => void, markInvalid: (reason: string|null) => void,
 *   focus: () => void, destroy: () => void}}
 */
export function createCellControl({ entry, getContext, getRecord, commit }) {
  const context = () => {
    const now = getContext();
    for (const call of CELL_CONTEXT_CALLS) {
      if (typeof now[call] !== 'function') throw new TypeError(`Option "${entry.key}" needs context.${call}`);
    }
    return now;
  };
  context();
  const { label } = entry;
  const abort = new AbortController();
  const { signal } = abort;
  const valueNow = () => getRecord()[entry.key];

  /** How the cell held was given here: by a pick, its name or as the file's root (a cell given otherwise, a session's, is said as picked). */
  let how = /** @type {'picked'|'named'|'stored'} */ ('picked');
  /** The root the file stores, once read: its original position and its obs name; null while none is known. */
  let stored = /** @type {{cell: number, name: string}|null} */ (null);
  /** The cell this control last committed: another held cell was given otherwise. */
  let madeCell = null;
  /** Why the form or the control refused the last change, shown on the field select until the next change. */
  let invalid = null;
  /** How many open cells share the name the cell was found by (the first of them is taken). */
  let sharedName = { name: '', count: 1 };
  /** The field shown while nothing is chosen: shown, not committed. */
  let shownField = null;
  /** A field chosen for a held cell whose category there is still being read: applied once it is. */
  let fieldForCell = null;
  /** The pick armed, or null. */
  let picking = null;
  /** The lookup of a name under way. */
  let naming = null;
  /** The obs name of the cell held, once read: what the (i) says it by (asked again when the data changes). */
  let known = { cell: /** @type {number|null} */ (null), name: /** @type {string|null} */ (null) };

  const block = document.createElement('div');
  block.className = 'control-block options-cell';
  const labelRow = document.createElement('div');
  labelRow.className = 'field-label-row';
  const labelElement = document.createElement('span');
  labelElement.className = 'field-label';
  labelElement.id = createDomId(`option-${entry.key}`);
  labelElement.textContent = label;
  const info = createInfoTip({ tip: entry.tip, label: `About ${lowerFirst(label)}` });
  const now = document.createElement('p');
  now.className = 'info-tip-now options-cell-now';
  now.dataset.infoTipLive = '';
  info.popover.querySelector('.info-tip-header')?.after(now);
  const stateWord = document.createElement('span');
  stateWord.className = 'options-cell-state';
  const clearButton = createIconButton({ label: `${label}: back to the earliest cell`, icon: ICONS.close, className: 'options-cell-clear' });

  const fieldSelect = createSelect({ name: `${entry.key}-field`, options: [{ value: '', label: '—' }] });
  fieldSelect.setAttribute('aria-label', `${label}: field`);
  const categorySelect = createSelect({ name: `${entry.key}-category`, options: [{ value: '', label: '—' }] });
  categorySelect.setAttribute('aria-label', `${label}: category`);
  const fieldMark = createControlMark(fieldSelect);
  const categoryMark = createControlMark(categorySelect);
  labelRow.append(labelElement, info.button, fieldMark.root, categoryMark.root, stateWord, clearButton);
  const pickers = document.createElement('div');
  pickers.className = 'options-cell-pickers';
  pickers.append(fieldSelect, categorySelect);

  const pickButton = createButton({ label: 'Pick on the plot', variant: 'secondary', className: 'options-cell-pick' });
  pickButton.setAttribute('aria-pressed', 'false');
  const nameButton = createButton({ label: 'By name', variant: 'secondary', className: 'options-cell-by-name' });
  nameButton.setAttribute('aria-expanded', 'false');
  const actions = document.createElement('div');
  actions.className = 'options-cell-actions';
  actions.append(pickButton, nameButton);

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'obs-select options-cell-name-input';
  nameInput.spellcheck = false;
  nameInput.autocomplete = 'off';
  nameInput.setAttribute('aria-label', `${label}: cell name`);
  nameInput.placeholder = 'Obs name';
  const findButton = createButton({ label: 'Find', variant: 'secondary', className: 'options-cell-find' });
  const nameRow = document.createElement('div');
  nameRow.className = 'options-cell-name';
  nameRow.hidden = true;
  nameRow.append(nameInput, findButton);
  nameButton.setAttribute('aria-controls', nameRow.id = createDomId(`option-${entry.key}-name`));

  // What a pick, a lookup or a choice did, as a polite live region hears it: the words, not the moving parts.
  const live = document.createElement('span');
  live.className = 'sr-only';
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  const announce = sentence => { live.textContent = sentence; };

  block.append(labelRow, info.popover, pickers, actions, nameRow, live);

  /** The field the control shows: the one held, else the one shown while nothing is chosen. */
  function fieldNow() {
    const held = valueNow();
    if (held !== null) return held.field;
    const offered = fieldsOffered();
    if (shownField !== null && offered.includes(shownField)) return shownField;
    const preferred = context().defaultCategoricalField();
    shownField = preferred !== null && offered.includes(preferred) ? preferred : offered[0] ?? null;
    return shownField;
  }

  const fieldChoices = () => context().labelingChoices(entry, getRecord()).choices;
  const fieldsOffered = () => fieldChoices().map(choice => choice.value);
  /** A field as its choice says it: what the page calls it, where the value is the dataset's key. */
  const fieldShown = field => fieldChoices().find(choice => choice.value === field)?.label ?? field;
  /** "Ductal (clusters)": a category of a field, as the control's sentences say it. */
  const ofField = (category, field) => `${category} (${fieldShown(field)})`;

  const optionOf = (value, text, disabled = false) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    option.disabled = disabled;
    return option;
  };

  /** The file's root as the category select offers it: under a heading of its own, told apart by its mark. */
  const storedRoot = () => {
    const group = document.createElement('optgroup');
    group.label = STORED_GROUP;
    const option = optionOf('', STORED_LABEL);
    option.dataset.storedRoot = 'true';
    group.append(option);
    return group;
  };

  /** Why the cell's own controls are off, or null: no categorical field, or the field's categories still read. */
  function cellUnavailable(field) {
    if (field === null) return `${label} is recorded with its category, and this dataset has no categorical field`;
    if (context().labelingCategories(field).length === 0) return `the categories of ${fieldShown(field)} are being read`;
    return null;
  }

  /** The words of the (i)'s "Now" row. */
  function sentence(held) {
    if (held === null) return `${label}: not chosen. Choose a category (its earliest cell is taken), pick a cell on the plot, or find one by its name.`;
    if (held.cell === null) {
      const resolved = context().resolvedChoice?.(entry, getRecord()) ?? null;
      const cell = Number.isSafeInteger(resolved?.cell) ? `: cell ${formatCount(resolved.cell)}` : ', found when it runs';
      return `${label}: the earliest cell of ${ofField(held.category, held.field)}${cell}.`;
    }
    const name = known.cell === held.cell ? known.name : null;
    const named = name === null ? '' : ` (${name})`;
    const given = how === 'named' ? 'found by its name' : how === 'stored' ? 'the root the file stores (uns[\'iroot\'])' : 'picked on the plot';
    const shared = how === 'named' && sharedName.count > 1 ? ` ${formatCount(sharedName.count)} open cells are named ${sharedName.name}; the first is taken.` : '';
    return `${label}: cell ${formatCount(held.cell)}${named}, of ${ofField(held.category, held.field)}, ${given}.${shared}`;
  }

  /** Read the obs name of the cell held for the (i) (`cellName` answers null for a name it could not read). */
  function learnName(cell) {
    if (known.cell === cell) return;
    known = { cell, name: null };
    context().cellName(cell, { signal }).then(name => {
      if (signal.aborted || known.cell !== cell) return;
      known = { cell, name };
      draw();
    }, error => {
      if (!isCancellation(error)) throw error;
    });
  }

  /** Draw the value held, with what the data offers now. */
  function draw() {
    const held = valueNow();
    if (held?.cell !== madeCell) {
      how = 'picked';
      madeCell = null;
    }
    const field = fieldNow();
    const offered = fieldsOffered();
    const fieldMissing = field !== null && !offered.includes(field);
    setOptions(fieldSelect, choiceChildren(
      field === null ? [optionOf('', '—', true)] : [],
      fieldChoices(),
      fieldMissing ? [missingOption(field)] : [],
    ));
    fieldSelect.value = field ?? '';
    fieldMark.set(fieldMissing ? missingMark('field missing') : null);
    setControlAvailability(fieldSelect, offered.length === 0 && field === null ? cellUnavailable(null) : null);

    const groups = field === null ? [] : context().labelingCategories(field);
    const gone = held !== null && (context().groupsGone?.(entry, getRecord()) ?? []).length > 0;
    const categoryMissing = gone || (held !== null && groups.length > 0 && !groups.some(group => group.id === held.category));
    // Last of its name: a category of the same name (a cluster of the same number) is another choice than the one held.
    const missing = categoryMissing ? [missingOption(held.category)] : [];
    const choices = [
      ...(held === null ? [optionOf('', groups.length === 0 && field !== null ? 'Reading…' : 'Choose…', true)] : []),
      ...(held !== null && groups.length === 0 && !categoryMissing ? [optionOf(held.category, held.category)] : []),
      ...groups.map(group => optionOf(group.id, group.name)),
      ...missing,
      // The file's root, after every category (a category of the same name is the first of that value, so it is never
      // taken for it), offered while the field shown holds it.
      ...(stored !== null && field !== null && refusalOf(stored.cell, field) === null ? [storedRoot()] : []),
    ];
    setOptions(categorySelect, choices);
    if (categoryMissing) categorySelect.selectedIndex = choices.indexOf(missing[0]);
    else categorySelect.value = held === null ? '' : held.category;
    categoryMark.set(categoryMissing ? missingMark('category missing') : null);

    const unavailable = cellUnavailable(field);
    setControlAvailability(categorySelect, field === null ? unavailable : null);
    setControlAvailability(pickButton, picking !== null ? null : context().pickCellUnavailable() ?? unavailable);
    setControlAvailability(nameButton, unavailable);
    setControlAvailability(findButton, unavailable);
    pickButton.setAttribute('aria-pressed', String(picking !== null));

    const word = picking !== null ? CELL_STATE_WORDS.picking
      : held === null ? '' : held.cell === null ? CELL_STATE_WORDS.earliest : CELL_STATE_WORDS[how];
    if (stateWord.textContent !== word) stateWord.textContent = word;
    clearButton.hidden = held === null || held.cell === null || picking !== null || categoryMissing;
    if (held !== null && held.cell !== null) learnName(held.cell);
    showInvalid();
    const text = sentence(held);
    if (now.textContent !== text) now.textContent = text;
  }

  /** Commit a value made here, and how its cell was given. */
  function take(next, given) {
    markInvalid(null);
    how = given;
    madeCell = next?.cell ?? null;
    commit(next);
    draw();
  }

  /** The held cell in `field`: its category there, once that field's values are read. */
  function moveCellTo(field) {
    const held = valueNow();
    const category = context().cellOf(held.cell).categoryIn(field);
    if (category === undefined) {
      // Its values are being read (asking for its categories reads them): taken once they are.
      fieldForCell = field;
      context().labelingCategories(field);
      return;
    }
    fieldForCell = null;
    if (category === null) {
      fieldSelect.value = held.field;
      markInvalid(`This cell has no category in ${fieldShown(field)}`);
      announce(`This cell has no category in ${fieldShown(field)}.`);
      return;
    }
    markInvalid(null);
    take({ field, category, cell: held.cell }, how);
  }

  fieldSelect.addEventListener('change', () => {
    const field = fieldSelect.value;
    const held = valueNow();
    markInvalid(null);
    if (held !== null && held.cell !== null) {
      moveCellTo(field);
      return;
    }
    // A category belongs to its field: another field leaves nothing chosen, and shows that field's categories.
    shownField = field;
    if (held !== null) commit(null);
    draw();
  }, { signal });

  categorySelect.addEventListener('change', () => {
    if (categorySelect.selectedOptions[0]?.dataset.storedRoot === 'true' && stored !== null) {
      const field = fieldNow();
      const refusal = refusalOf(stored.cell, field);
      if (refusal !== null) {
        announce(refusal);
        draw();
        return;
      }
      const category = context().cellOf(stored.cell).categoryIn(field);
      known = { cell: stored.cell, name: stored.name };
      take({ field, category, cell: stored.cell }, 'stored');
      announce(`${label}: the file's root, cell ${formatCount(stored.cell)} (${stored.name}), of ${ofField(category, field)}.`);
      return;
    }
    if (categorySelect.value === '') return;
    markInvalid(null);
    take({ field: fieldNow(), category: categorySelect.value, cell: null }, 'picked');
  }, { signal });

  clearButton.addEventListener('click', () => {
    const held = valueNow();
    take({ ...held, cell: null }, 'picked');
    announce(`${label}: the earliest cell of ${ofField(held.category, held.field)}.`);
  }, { signal });

  /** Whether the control takes `original` in the field shown: null, or the sentence that refuses it. */
  function refusalOf(original, field) {
    const cell = context().cellOf(original);
    if (!cell.open) return `${label}: cell ${formatCount(original)} is not open.`;
    const category = cell.categoryIn(field);
    if (category === undefined) return `${label}: the categories of ${fieldShown(field)} are still being read.`;
    if (category === null) return `${label}: that cell has no category in ${fieldShown(field)}.`;
    return null;
  }

  pickButton.addEventListener('click', () => {
    if (picking !== null) {
      picking.cancel();
      return;
    }
    const field = fieldNow();
    picking = context().pickCell({
      label,
      announce,
      accept: original => refusalOf(original, field),
      onPicked: ({ original }) => {
        const category = context().cellOf(original).categoryIn(field);
        take({ field, category, cell: original }, 'picked');
        announce(`${label}: a cell of ${ofField(category, field)}.`);
      },
      onEnded: () => {
        picking = null;
        if (!signal.aborted) draw();
      },
    });
    draw();
  }, { signal });

  const closeName = () => {
    naming?.abort();
    naming = null;
    nameRow.hidden = true;
    actions.hidden = false;
    nameButton.setAttribute('aria-expanded', 'false');
    nameInput.removeAttribute('aria-invalid');
    nameInput.removeAttribute('title');
  };
  nameButton.addEventListener('click', () => {
    nameRow.hidden = false;
    actions.hidden = true;
    nameButton.setAttribute('aria-expanded', 'true');
    focusField(nameInput);
  }, { signal });

  /** Find the cell named as typed: the first open cell of that name by original position. */
  async function find() {
    const name = nameInput.value.trim();
    if (name === '' || findButton.disabled) return;
    naming?.abort();
    const asked = new AbortController();
    naming = asked;
    const field = fieldNow();
    let found;
    let failed = null;
    try {
      found = await context().cellsNamed(name, { signal: asked.signal });
    } catch (error) {
      if (isCancellation(error) || asked.signal.aborted || signal.aborted) return;
      failed = `${label}: the obs names could not be read: ${error.message}`;
    }
    if (asked.signal.aborted || signal.aborted) return;
    const refusal = failed ?? (found.length === 0 ? `${label}: no open cell is named ${name}.` : refusalOf(found[0], field));
    if (refusal !== null) {
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.title = refusal;
      announce(refusal);
      return;
    }
    const category = context().cellOf(found[0]).categoryIn(field);
    sharedName = { name, count: found.length };
    known = { cell: found[0], name };
    closeName();
    take({ field, category, cell: found[0] }, 'named');
    announce(`${label}: cell ${formatCount(found[0])} (${name}), of ${ofField(category, field)}.`);
    nameButton.focus();
  }
  findButton.addEventListener('click', () => { void find(); }, { signal });
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void find();
    } else if (event.key === 'Escape') {
      // The name line's own Escape: it closes, and nothing else on the page hears it.
      event.preventDefault();
      event.stopPropagation();
      closeName();
      nameButton.focus();
    }
  }, { signal });
  nameInput.addEventListener('input', () => {
    nameInput.removeAttribute('aria-invalid');
    nameInput.removeAttribute('title');
  }, { signal });

  /** A refusal of the form, or of a field the held cell has no category in, marked on the field select. */
  function markInvalid(reason) {
    if (invalid !== null && fieldSelect.title === invalid) fieldSelect.removeAttribute('title');
    invalid = reason;
    showInvalid();
  }

  /** The refusal held, on the field select; a select marked as holding a missing choice stays marked so. */
  function showInvalid() {
    if (invalid !== null) {
      fieldSelect.setAttribute('aria-invalid', 'true');
      fieldSelect.title = invalid;
    } else if (!fieldSelect.hasAttribute('aria-describedby')) {
      fieldSelect.removeAttribute('aria-invalid');
    }
  }

  /** Ask the file for the root it stores (the context reads it once a dataset): offered when it names a cell. */
  function readStored() {
    context().storedCell?.({ signal }).then(found => {
      if (signal.aborted || (found?.cell === stored?.cell && found?.name === stored?.name)) return;
      stored = found;
      draw();
    }, error => {
      if (!isCancellation(error)) throw error;
    });
  }

  draw();
  readStored();
  return {
    block,
    set: () => draw(),
    refreshChoices() {
      if (fieldForCell !== null && valueNow()?.cell != null) moveCellTo(fieldForCell);
      // The data may have changed under the cell (another dataset, whose cell of that position is another): its
      // name is asked again.
      known = { cell: null, name: null };
      draw();
      // And another dataset's root is its own (the context keeps what it read of each).
      readStored();
    },
    markInvalid,
    focus: () => fieldSelect.focus(),
    destroy() {
      picking?.cancel();
      naming?.abort();
      abort.abort();
    },
  };
}
