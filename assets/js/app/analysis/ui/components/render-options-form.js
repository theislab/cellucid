/**
 * @fileoverview An analysis form drawn from its options schema
 * (`option-schema.js`): the essentials, always shown, then one collapsed
 * "More options" disclosure holding a collapsed disclosure per group. Each
 * header counts the options changed from their defaults ("2 changed"); a
 * Reset link puts them back. An option whose `when` does not hold is hidden.
 * Every control carries its (i) tip; no explanation is drawn under a
 * control.
 *
 * The form holds one options record. It never runs anything: the caller
 * places the Run button after `root` and reads `getValue()`. The record it
 * is given (at first, `setValue`) is held to its shape alone and shown as it
 * is: a choice the data does not offer (the key of a column the dataset no
 * longer holds) is listed as the choice held, marked invalid, and stays
 * until a person changes it; the caller says why beside its Run button. What
 * a person enters is checked against the data (`commit`). A choice the data
 * rules out (`unusable`) stays in its control, drawn disabled with its
 * reason, so a person sees every flavour and why one is off; a value held
 * when the data rules it out stays held until a person changes it (a flag
 * that is on can still be turned off).
 *
 * Which disclosures are open is the viewer's, not the analysis's: it is
 * reported through `onViewChange` and saved in the session's `view` record.
 *
 * @module analysis/ui/components/render-options-form
 */

import { setControlAvailability } from '../../../utils/control-availability.js';
import {
  createDisclosure,
  createField,
  createInfoTip,
  createInfoRow,
  createDecimalInput,
  createSegmented,
  createSelect,
  createSwitch,
  buttonClassName,
  markMissingChoice,
  missingChoiceLabel,
  readDecimalInput,
  writeDecimalInput
} from '../../../ui/components/controls.js';
import { createDomId } from '../../../utils/dom-id.js';
import { createGroupPicker } from './group-picker.js';
import { createCategoriesPicker } from './categories-picker.js';
import { createCellControl } from './cell-control.js';
import { createGeneSetEditor } from './gene-set-editor.js';
import { formatCount } from '../../../../utils/format-units.js';
import { choiceUnusable, choicesOf, describeValue, reconcileChoices, sameOptionValue } from '../../options/option-schema.js';
import { focusField } from '../../../ui/core/focus-field.js';

/**
 * The context call that lists the choices of each kind whose value names
 * something the data holds (a latent space, an embedding, a graph, a
 * matrix, a labeling, a pseudotime, a gene column, a result): one native select a kind,
 * Automatic first.
 */
export const DATA_CHOICES = Object.freeze({
  latent: 'arrayChoices',
  embedding: 'embeddingChoices',
  graph: 'arrayChoices',
  expression: 'matrixChoices',
  labeling: 'labelingChoices',
  pseudotime: 'pseudotimeChoices',
  genes: 'genesChoices',
  result: 'resultChoices',
});

/** The choice of a select that leaves it to the data; what it resolves to is said in its label. */
const AUTOMATIC_CHOICE = 'auto';

/** What Automatic reads of a reference not open yet: its arrays are known once it is (said short: a select is one line). */
const REFERENCE_NOT_OPEN = 'Automatic: when open';

/**
 * The value of the `<option>` of an explicit none (`false`,
 * `option-schema.js` `explicitNone`): no key holds a NUL character (an
 * HDF5 or Zarr name is a path segment, and no file system's holds one), so
 * it names no field a select also lists.
 */
const EXPLICIT_NONE_CHOICE = '\u0000none';

/** The value of the `<option>` that opens several labelings as toggles (`labelings`): a NUL names no field, as above. */
const SEVERAL_CHOICE = '\u0000several';

/** The first option of a select a person must choose from (`required`), shown until one is chosen. */
const CHOOSE_LABEL = 'Choose…';

/** How the form holds its record: a draft (`option-schema.js` `validate`'s `draft`). */
const DRAFT = Object.freeze({ draft: true });

/** A choice the data rules out, as its control shows it: its label, then why ("Seurat v3 · needs counts"). */
function unusableLabel(label, reason) {
  return `${label} · ${reason}`;
}

/** One `<option>`; a choice the data rules out is drawn disabled, with its reason in its label. */
function optionElement(value, label, unusable = null) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = unusable === null ? label : unusableLabel(label, unusable);
  option.disabled = unusable !== null;
  return option;
}

/**
 * The children of a select of the data's choices: the choices with no
 * `group` as options, then each group's under a heading of its name (an
 * `<optgroup>`, in the order its first choice comes). A choice says where it
 * is from by its group ("Computed"), so its own label is the name alone and
 * holds no more words than the select shows.
 *
 * @param {HTMLOptionElement[]} first - Options before the choices (Automatic)
 * @param {Array<{value: string, label: string, unusable?: string|null, group?: string|null}>} choices
 * @param {HTMLOptionElement[]} last - Options after them (a value the data no longer offers)
 * @returns {Array<HTMLOptionElement|HTMLOptGroupElement>}
 */
function choiceChildren(first, choices, last) {
  /** @type {Map<string, HTMLOptGroupElement>} */
  const groups = new Map();
  const loose = [];
  for (const choice of choices) {
    const option = optionElement(choice.value, choice.label, choice.unusable ?? null);
    const name = choice.group ?? null;
    if (name === null) {
      loose.push(option);
      continue;
    }
    let group = groups.get(name);
    if (group === undefined) {
      group = document.createElement('optgroup');
      group.label = name;
      groups.set(name, group);
    }
    group.append(option);
  }
  return [...first, ...loose, ...groups.values(), ...last];
}

/** What a select's option shows and does, with the heading it is under (null for none). */
const optionShape = option => [option.value, option.textContent, option.disabled, option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : null];

/**
 * Give a select these children (options, and headings of options). The data
 * a form reads is read again on every change of it (a result landing, a
 * price), so a select whose options are the same, under the same headings,
 * keeps its elements: one a person has open, or is on with the keyboard,
 * stays as it is.
 *
 * @param {HTMLSelectElement} select
 * @param {Array<HTMLOptionElement|HTMLOptGroupElement>} children
 */
function setOptions(select, children) {
  const now = [...select.options].map(optionShape);
  const next = children.flatMap(child => (child instanceof HTMLOptGroupElement ? [...child.children] : [child])).map(optionShape);
  const same = now.length === next.length && now.every((shape, at) => shape.every((part, i) => part === next[at][i]));
  if (!same) select.replaceChildren(...children);
}

function labelBlock(entry, control, labelId = createDomId(`option-${entry.key}`)) {
  // A label for a control that is not itself labelable (a segmented strip, a
  // chip row, a picker): the label names the group by aria-labelledby. A
  // control that names a part of itself by it passes the label's id.
  const block = document.createElement('div');
  block.className = 'control-block';
  const row = document.createElement('div');
  row.className = 'field-label-row';
  const label = document.createElement('span');
  label.className = 'field-label';
  label.id = labelId;
  label.textContent = entry.label;
  const info = createInfoTip({ tip: entry.tip, label: `About ${entry.label.toLowerCase()}` });
  row.append(label, info.button);
  block.append(row, info.popover, control);
  if (!control.hasAttribute('aria-label')) control.setAttribute('aria-labelledby', label.id);
  return block;
}

/**
 * A field of `entry` around a select (`createField`), and the id of the label
 * it shows: what a picker beside the select is named by.
 *
 * @param {{key: string, label: string, tip?: string}} entry
 * @param {HTMLSelectElement} select
 */
function labelledSelectField(entry, select) {
  const block = createField({ label: entry.label, control: select, tip: entry.tip, className: 'field-select' });
  const label = /** @type {HTMLLabelElement} */ (block.querySelector('label'));
  label.id = createDomId(`option-${entry.key}`);
  return { block, labelId: label.id };
}

/**
 * @param {object} options
 * @param {ReturnType<import('../../options/option-schema.js').defineOptions>} options.schema
 * @param {object} options.value - A valid options record
 * @param {object} [options.context] - What the data offers; passed to
 *   choices, `when`, `check`, a choice's `unusable` and data-dependent
 *   defaults. For `groups` options: `groupsFor(entry, record)` →
 *   `[{id, name, count, color}]` and `minCellsFor(entry, record)`; for
 *   `gene-sets`: `getGenes()` and `getMarkerSets()`,
 *   `getNotebookSets()` and `getBuiltInSets()` (one set of an option of one,
 *   `single`); for `variable`: `createVariableControl(entry,
 *   value, onChange)` → `{root, set, refresh?, destroy?}` (`refresh`: list
 *   the data's variables again, keeping what is chosen); for `dataset`:
 *   `createDatasetControl(entry, value, onChange)` → `{root, set,
 *   markInvalid, focus, destroy}`; for an option of another dataset
 *   (`source: 'reference'`), its kind's call on `reference`, that dataset's
 *   own context (null while it is not open: Automatic only, a value held
 *   as named); for `cells`:
 *   `cellsChoices()` → `{pages: [name], fields: [key]}` and
 *   `categoriesOf(field)` → `[{id, name, count, color}]`; for `categories`
 *   and `cell`, the fields `labelingChoices` lists (their keys as a
 *   labeling names them) and `labelingCategories(field)` → `[{id, name,
 *   count, color}]` ([] while they are counted), with
 *   `defaultCategoricalField()` → the key shown before one is chosen, or
 *   null; for `cell` also `cellOf(original)` → `{open, categoryIn(field)}`
 *   (a cell's category in a field as the legend shows it, null for none,
 *   undefined while the field's values are read), `cellName(original,
 *   {signal})` → a promise of its obs name or null, `cellsNamed(name,
 *   {signal})` → a promise of the original positions of the open cells so
 *   named (ascending), `pickCell({label, accept, onPicked, onEnded,
 *   announce})` → `{cancel}` (`app/ui/modules/cell-pick.js`) and
 *   `pickCellUnavailable()` → why no cell can be picked on the plot, or
 *   null (`cell-control.js`). For each kind
 *   whose value names what the data holds, the call of `DATA_CHOICES`
 *   (`arrayChoices` for `latent` and `graph`, `embeddingChoices`, `matrixChoices`,
 *   `labelingChoices`, `pseudotimeChoices`, `genesChoices`, `resultChoices`), each
 *   `(entry, record)` → `{automatic, choices: [{value, label, unusable?, group?}]}`:
 *   what the data offers (`group`: the heading a choice is listed under,
 *   such as "Computed"), and the words of what leaving it to the data
 *   reads now ("Automatic: layers['counts']"). Optional: `resolvedChoice(entry,
 *   record)` → the choice a select's `auto` resolves to now (for a `cell`
 *   whose cell is the earliest of its category, `{cell}`), or null;
 *   `familyCounts(entry, record)` → `{[choice]: genes}` of a `flags`
 *   option whose choices are gene families, or null for any other.
 * @param {{more?: boolean, groups?: string[]}} [options.view] - Open
 *   disclosures
 * @param {(record: object, key: string) => void} [options.onChange]
 * @param {(view: {more: boolean, groups: string[]}) => void} [options.onViewChange]
 */
export function renderOptionsForm({
  schema,
  value,
  context = {},
  view = { more: false, groups: [] },
  onChange = null,
  onViewChange = null,
}) {
  // A form is a draft: an option it needs (`required`) may be left unchosen until it runs.
  let record = schema.normalize(value, undefined, null, DRAFT);
  let currentContext = context;
  /** How many times the form was given the data again (`setContext`): a control that lists the data itself re-lists it once each. */
  let contextChanges = 0;
  const openGroups = new Set(view.groups ?? []);
  let moreOpen = view.more === true;
  const abort = new AbortController();

  const root = document.createElement('div');
  root.className = 'analysis-options-form';
  root.dataset.options = schema.id;
  const essentials = document.createElement('div');
  essentials.className = 'analysis-options-essentials';
  root.appendChild(essentials);

  /**
   * Each option's control: its block, `set` to show a value, and what its kind has of `refreshChoices` (choices the
   * data offers), `markInvalid` (a refusal said on it; null clears it), `focus` and `destroy`.
   * @type {Map<string, {block: HTMLElement, set: (value: unknown) => void, refreshChoices?: () => void,
   *   markInvalid?: (reason: string|null) => void, focus?: () => void, destroy?: () => void}>}
   */
  const controls = new Map();

  const commit = (key, next) => {
    if (sameOptionValue(record[key], next)) return;
    const candidate = { ...record, [key]: next };
    const reason = schema.refuse(key, next, candidate, currentContext, DRAFT);
    if (reason !== null) {
      const control = controls.get(key);
      control?.markInvalid?.(reason);
      return;
    }
    controls.get(key)?.markInvalid?.(null);
    record = candidate;
    reconcileDependents(key);
    refresh();
    onChange?.(structuredClone(record), key);
  };

  /** The dependent choices follow a change (`option-schema.js` `reconcileChoices`). */
  const reconcileDependents = changedKey => {
    record = reconcileChoices(schema, record, currentContext, changedKey);
  };

  /**
   * Draw in its control each value of `keys` (every option when null) that is not what `before` held. A control is
   * `set` only when its value comes from outside: one whose value stays keeps what a person has open in it (Several…
   * on one field, a type chosen before its variable, an entry refused and still in its box), since `set` draws a
   * control afresh from its value alone.
   */
  const showChanged = (before, keys = null) => {
    for (const [key, control] of controls) {
      if ((keys !== null && keys.has(key)) || !sameOptionValue(before[key], record[key])) control.set(record[key]);
    }
  };

  const buildControl = entry => {
    const key = entry.key;
    switch (entry.kind) {
      case 'select': {
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const refreshChoices = () => {
          // Choices not known yet show the value held, until they are. A value the choices do not offer (a column
          // the dataset no longer holds) is listed as held and marked missing: the select never shows another
          // choice than the record has.
          const offered = choicesOf(entry, currentContext, record);
          const held = offered !== null && record[key] !== '' && !offered.some(choice => choice.value === record[key]);
          const choices = offered === null ? [{ value: record[key], label: '…' }] : held ? [...offered, { value: record[key], label: missingChoiceLabel(record[key]) }] : offered;
          markMissingChoice(select, held);
          // Automatic says what it resolves to now, once a price has said it.
          const resolved = currentContext.resolvedChoice?.(entry, record) ?? null;
          const resolvedLabel = resolved === null ? null : choices.find(choice => choice.value === resolved)?.label ?? null;
          setOptions(select, choices.map(choice => optionElement(
            choice.value,
            choice.value === AUTOMATIC_CHOICE && resolvedLabel !== null ? `${choice.label}: ${resolvedLabel}` : choice.label,
            choiceUnusable(choice, currentContext, record),
          )));
          select.value = record[key];
          setControlAvailability(select, choices.length === 0 ? `no choice of ${entry.label} fits this result` : null);
        };
        select.addEventListener('change', () => commit(key, select.value), { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, className: 'field-select' });
        refreshChoices();
        return { block, set: v => { select.value = v; }, refreshChoices, focus: () => select.focus() };
      }
      case 'segmented': {
        const choices = choicesOf(entry, currentContext, record) ?? [];
        const segmented = createSegmented({
          label: entry.label,
          options: choices.map(choice => ({ value: choice.value, label: choice.label })),
          value: record[key],
          onChange: next => commit(key, next),
        });
        segmented.root.removeAttribute('aria-label');
        const buttons = /** @type {HTMLButtonElement[]} */ ([...segmented.root.querySelectorAll('.segmented-btn')]);
        // A setting the data rules out cannot be pressed; its name says why. The one held stays pressed.
        const refreshChoices = () => {
          for (const [at, choice] of choices.entries()) {
            const reason = choiceUnusable(choice, currentContext, record);
            const button = buttons[at];
            button.disabled = reason !== null && record[key] !== choice.value;
            button.title = reason ?? '';
            if (reason === null) button.removeAttribute('aria-label');
            else button.setAttribute('aria-label', unusableLabel(choice.label, reason));
          }
        };
        refreshChoices();
        return { block: labelBlock(entry, segmented.root), set: v => segmented.setValue(v), refreshChoices };
      }
      case 'number': {
        if (entry.values !== undefined) {
          // One of a few numbers: a choice, not a box to type in.
          const select = createSelect({ name: key, options: entry.values.map(value => ({ value: String(value), label: String(value) })) });
          select.value = String(record[key]);
          select.addEventListener('change', () => commit(key, Number(select.value)), { signal: abort.signal });
          const block = createField({ label: entry.label, control: select, tip: entry.tip, className: 'field-select' });
          return { block, set: v => { select.value = String(v); }, focus: () => select.focus() };
        }
        // A whole number in a number box; a decimal in a decimal box, read
        // the same in every locale (`createDecimalInput`). A number that may
        // be nothing is nothing while its box is empty.
        const nullable = entry.nullable === true;
        const integer = entry.integer === true;
        let input;
        if (integer) {
          input = document.createElement('input');
          input.type = 'number';
          input.className = 'obs-select analysis-number-input';
          input.step = '1';
          if (entry.min !== undefined) input.min = String(entry.min);
          if (entry.max !== undefined) input.max = String(entry.max);
          input.inputMode = 'numeric';
        } else {
          input = createDecimalInput({ className: 'obs-select analysis-number-input' });
        }
        input.name = key;
        const write = value => {
          if (value === null) input.value = '';
          else if (integer) input.value = String(value);
          else writeDecimalInput(input, value);
        };
        if (nullable && typeof entry.defaultText === 'string') input.placeholder = entry.defaultText;
        write(record[key]);
        const markInvalid = reason => {
          if (reason === null) {
            input.removeAttribute('aria-invalid');
            input.removeAttribute('title');
          } else {
            input.setAttribute('aria-invalid', 'true');
            input.title = reason;
          }
        };
        input.addEventListener('change', () => {
          const empty = input.value.trim() === '';
          const parsed = nullable && empty ? null : integer ? (empty ? NaN : Number(input.value)) : readDecimalInput(input);
          commit(key, parsed);
          if (parsed !== null && !Number.isFinite(parsed)) markInvalid(`${entry.label} must be a number`);
        }, { signal: abort.signal });
        const block = createField({ label: entry.label, control: input, tip: entry.tip });
        return { block, set: v => { write(v); markInvalid(null); }, markInvalid, focus: () => focusField(input) };
      }
      case 'numbers': {
        // A list typed in one box, the numbers apart by commas, semicolons or spaces and each written with a point (the
        // comma separates); a list that may be nothing is nothing while its box is empty. A preset fills it with one press.
        const nullable = entry.nullable === true;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'obs-select analysis-numbers-input';
        input.name = key;
        input.spellcheck = false;
        input.autocomplete = 'off';
        input.inputMode = 'decimal';
        if (nullable && typeof entry.defaultText === 'string') input.placeholder = entry.defaultText;
        const write = value => { input.value = value === null ? '' : value.map(String).join(', '); };
        write(record[key]);
        const markInvalid = reason => {
          if (reason === null) {
            input.removeAttribute('aria-invalid');
            input.removeAttribute('title');
          } else {
            input.setAttribute('aria-invalid', 'true');
            input.title = reason;
          }
        };
        input.addEventListener('change', () => {
          const words = input.value.split(/[\s,;]+/).filter(word => word !== '');
          // A word that is no number is kept as NaN, so the option's own rule refuses it and says why.
          commit(key, nullable && words.length === 0 ? null : words.map(word => (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(word) ? Number(word) : NaN)));
        }, { signal: abort.signal });
        const block = createField({ label: entry.label, control: input, tip: entry.tip });
        if (entry.preset !== undefined) {
          const preset = document.createElement('button');
          preset.type = 'button';
          preset.className = buttonClassName('quiet', 'analysis-numbers-preset');
          preset.textContent = entry.preset.label;
          preset.setAttribute('aria-label', `${entry.label}: ${entry.preset.label} (${describeValue(entry, entry.preset.value)})`);
          preset.addEventListener('click', () => {
            write(entry.preset.value);
            markInvalid(null);
            commit(key, [...entry.preset.value]);
          }, { signal: abort.signal });
          // On the label's row, after its (i): the label names the list, the button one list it can be.
          /** @type {HTMLElement} */ (block.querySelector('.field-label-row')).append(preset);
        }
        return { block, set: v => { write(v); markInvalid(null); }, markInvalid, focus: () => focusField(input) };
      }
      case 'boolean': {
        const toggle = createSwitch({ label: entry.label, checked: record[key], onChange: next => commit(key, next) });
        const info = createInfoTip({ tip: entry.tip, label: `About ${entry.label.toLowerCase()}` });
        return { block: createInfoRow(toggle.root, info), set: v => toggle.setChecked(v) };
      }
      // A dataset by its name: the row's control (`app/compute/ui/reference-field.js`), which says what the name opens.
      case 'dataset': {
        if (typeof currentContext.createDatasetControl !== 'function') throw new TypeError(`Option "${key}" needs context.createDatasetControl`);
        const control = currentContext.createDatasetControl(entry, record[key], next => commit(key, next));
        return {
          block: control.root,
          set: v => control.set(v),
          markInvalid: reason => control.markInvalid(reason),
          focus: () => control.focus(),
          destroy: () => control.destroy(),
        };
      }
      case 'text': {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'obs-select';
        input.name = key;
        input.spellcheck = false;
        input.autocomplete = 'off';
        // A text that may be nothing is nothing while its box is empty.
        const nullable = entry.nullable === true;
        if (nullable && typeof entry.defaultText === 'string') input.placeholder = entry.defaultText;
        input.value = record[key] ?? '';
        const markInvalid = reason => {
          if (reason === null) {
            input.removeAttribute('aria-invalid');
            input.removeAttribute('title');
          } else {
            input.setAttribute('aria-invalid', 'true');
            input.title = reason;
          }
        };
        input.addEventListener('change', () => {
          const text = input.value.trim();
          commit(key, nullable && text === '' ? null : text);
        }, { signal: abort.signal });
        const block = createField({ label: entry.label, control: input, tip: entry.tip });
        return { block, set: v => { input.value = v ?? ''; markInvalid(null); }, markInvalid };
      }
      case 'latent':
      case 'embedding':
      case 'graph':
      case 'expression':
      case 'labeling':
      case 'pseudotime':
      case 'genes':
      case 'result': {
        // What the data holds, stored and computed alike; the first choice leaves it to the data and says what that
        // reads now, or, on an option a person must name (`required`), asks for one. An explicit none (a labeling's, an
        // embedding's) is a choice of its own after it. A value the data does not offer (a column removed since) is
        // listed as held and marked missing.
        const call = DATA_CHOICES[entry.kind];
        const none = entry.explicitNone ?? null;
        // An option of the reference's arrays offers the reference's (`context.reference`, null while it is not open).
        const ofReference = entry.source === 'reference';
        const optionValue = value => (value === null ? '' : value === false && none !== null ? EXPLICIT_NONE_CHOICE : String(value));
        const recordValue = text => (text === '' ? null : text === EXPLICIT_NONE_CHOICE && none !== null ? false : text);
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const refreshChoices = () => {
          const own = ofReference ? currentContext.reference ?? null : currentContext;
          if (own !== null && typeof own[call] !== 'function') throw new TypeError(`Option "${key}" needs context${ofReference ? '.reference' : ''}.${call}`);
          const { automatic, choices } = own === null ? { automatic: REFERENCE_NOT_OPEN, choices: [] } : own[call](entry, record);
          const value = record[key];
          const held = value !== null && !(value === false && none !== null) && !choices.some(choice => choice.value === value);
          // A value of a reference not open is held as named: whether the reference has it is not known yet.
          markMissingChoice(select, held && own !== null);
          const firstOption = optionElement('', entry.required === true ? CHOOSE_LABEL : automatic);
          firstOption.disabled = entry.required === true;
          setOptions(select, choiceChildren(
            [firstOption, ...(none === null ? [] : [optionElement(EXPLICIT_NONE_CHOICE, none.label)])],
            choices,
            held ? [optionElement(optionValue(value), own === null ? describeValue(entry, value) : missingChoiceLabel(describeValue(entry, value)))] : [],
          ));
          select.value = optionValue(value);
        };
        select.addEventListener('change', () => commit(key, recordValue(select.value)), { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, className: 'field-select' });
        refreshChoices();
        return { block, set: v => { select.value = optionValue(v); }, refreshChoices, focus: () => select.focus() };
      }
      case 'labelings': {
        // Several labelings: one select as a labeling's (Automatic, the explicit none, each field a list of one), and
        // "Several…", which opens the fields as toggles under it. The last field on stays on: none is the select's.
        const none = entry.explicitNone ?? null;
        const ofReference = entry.source === 'reference';
        const own = () => (ofReference ? currentContext.reference ?? null : currentContext);
        const offered = () => {
          const context = own();
          if (context === null) return { automatic: REFERENCE_NOT_OPEN, reads: null, choices: [] };
          if (typeof context.labelingChoices !== 'function') throw new TypeError(`Option "${key}" needs context${ofReference ? '.reference' : ''}.labelingChoices`);
          return context.labelingChoices(entry, record);
        };
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const row = document.createElement('div');
        row.className = 'analysis-flag-row';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', entry.label);
        /** Whether the toggles are open: a list of more than one, or "Several…" chosen. */
        let several = Array.isArray(record[key]) && record[key].length > 1;
        const refreshChoices = () => {
          const { automatic, choices } = offered();
          const value = record[key];
          const list = Array.isArray(value) ? value : [];
          if (list.length > 1) several = true;
          if (!Array.isArray(value)) several = false;
          const isOffered = item => choices.some(choice => choice.value === item);
          // A field named that the data does not offer (a column removed since) is listed as held and marked missing.
          const heldOne = !several && list.length === 1 && !isOffered(list[0]) ? list[0] : null;
          markMissingChoice(select, heldOne !== null && own() !== null);
          setOptions(select, choiceChildren(
            [optionElement('', automatic), ...(none === null ? [] : [optionElement(EXPLICIT_NONE_CHOICE, none.label)])],
            choices,
            [
              ...(heldOne === null ? [] : [optionElement(heldOne, own() === null ? heldOne : missingChoiceLabel(heldOne))]),
              optionElement(SEVERAL_CHOICE, 'Several…', choices.length < 2 && !several ? 'needs two fields' : null),
            ],
          ));
          select.value = value === null ? '' : value === false ? EXPLICIT_NONE_CHOICE : several ? SEVERAL_CHOICE : list[0];
          row.hidden = !several;
          const values = [...choices.map(choice => choice.value), ...list.filter(item => !isOffered(item))];
          const kept = [...row.children];
          const same = kept.length === values.length && kept.every((button, at) => /** @type {HTMLElement} */ (button).dataset.value === values[at]);
          const buttons = same ? /** @type {HTMLButtonElement[]} */ (kept) : values.map(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'analysis-flag';
            button.dataset.value = item;
            button.textContent = isOffered(item) || own() === null ? item : missingChoiceLabel(item);
            return button;
          });
          buttons.forEach(button => {
            const pressed = list.includes(/** @type {string} */ (button.dataset.value));
            const last = pressed && list.length === 1;
            button.disabled = last;
            if (last) button.title = `The one field carried: choose ${none === null ? 'another first' : `${none.label} to carry none`}`;
            else button.removeAttribute('title');
            button.setAttribute('aria-pressed', String(pressed));
          });
          if (!same) row.replaceChildren(...buttons);
        };
        select.addEventListener('change', () => {
          if (select.value !== SEVERAL_CHOICE) {
            several = false;
            commit(key, select.value === '' ? null : select.value === EXPLICIT_NONE_CHOICE && none !== null ? false : [select.value]);
            return;
          }
          several = true;
          const value = record[key];
          const { reads, choices } = offered();
          // Opened from Automatic or the none: the field Automatic reads is the first one on.
          const start = Array.isArray(value) ? value : [reads ?? choices[0]?.value].filter(item => typeof item === 'string');
          if (start.length > 0 && !sameOptionValue(start, value)) commit(key, start);
          else refreshChoices();
        }, { signal: abort.signal });
        row.addEventListener('click', event => {
          const target = /** @type {Element} */ (event.target);
          const button = /** @type {HTMLButtonElement|null} */ (target.closest?.('.analysis-flag'));
          if (!button || !row.contains(button) || button.disabled) return;
          const item = button.dataset.value;
          const list = Array.isArray(record[key]) ? record[key] : [];
          commit(key, list.includes(item) ? list.filter(each => each !== item) : [...list, item]);
        }, { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, className: 'field-select' });
        block.append(row);
        refreshChoices();
        // A value set from outside (a session, Reset, the data changing it) is drawn as it holds: several open as toggles.
        return { block, set: v => { several = Array.isArray(v) && v.length > 1; refreshChoices(); }, refreshChoices, focus: () => select.focus() };
      }
      case 'cells': {
        // One select says which cells; "Categories of…" opens the field and its categories under it.
        if (typeof currentContext.cellsChoices !== 'function' || typeof currentContext.categoriesOf !== 'function') {
          throw new TypeError(`Option "${key}" needs context.cellsChoices and context.categoriesOf`);
        }
        const CATEGORIES = 'categories';
        const which = createSelect({ name: key, options: [{ value: 'all', label: 'All open cells' }] });
        const fieldOf = value => (value !== null && typeof value === 'object' ? value.field : null);
        const { block, labelId } = labelledSelectField(entry, which);
        const categories = createCategoriesPicker({
          label: entry.label,
          labelId,
          fields: () => currentContext.cellsChoices().fields,
          categoriesOf: field => currentContext.categoriesOf(field),
          every: true,
          onChange: (next, { counted }) => {
            drawn = next;
            if (!counted) {
              commit(key, next);
              return;
            }
            // A field chosen while its categories were counted takes them all once they are: the form is drawing.
            record = { ...record, [key]: next };
            onChange?.(structuredClone(record), key);
          },
        });
        const option = (value, label) => {
          const element = document.createElement('option');
          element.value = value;
          element.textContent = label;
          return element;
        };
        /** The value last drawn: a value set from outside (a session) drops a field still waiting for its categories. */
        let drawn = record[key];
        const refreshChoices = () => {
          const { pages, fields } = currentContext.cellsChoices();
          const held = record[key];
          if (!sameOptionValue(held, drawn)) categories.forget();
          drawn = held;
          const page = typeof held === 'string' && held.startsWith('page:') ? held : null;
          const waiting = categories.pending() !== null;
          which.replaceChildren(
            option('all', 'All open cells'), option('visible', 'Visible cells'),
            ...[...new Set([...pages.map(name => `page:${name}`), ...(page === null ? [] : [page])])].map(value => option(value, `Page: ${value.slice('page:'.length)}`)),
            ...(fields.length > 0 || fieldOf(held) !== null || waiting ? [option(CATEGORIES, 'Categories of…')] : []),
          );
          const name = fieldOf(held);
          which.value = name === null && !waiting ? held : CATEGORIES;
          categories.root.hidden = name === null && !waiting;
          if (waiting) categories.refresh();
          else if (name !== null) categories.show(held);
        };
        which.addEventListener('change', () => {
          categories.forget();
          if (which.value !== CATEGORIES) {
            commit(key, which.value);
            return;
          }
          categories.root.hidden = false;
          categories.choose(currentContext.cellsChoices().fields[0]);
        }, { signal: abort.signal });
        block.append(categories.root);
        refreshChoices();
        return { block, set: () => refreshChoices(), refreshChoices, focus: () => which.focus(), destroy: () => categories.destroy() };
      }
      case 'categories': {
        // None named (found by the method, or every cell, as the option says), or some categories of a field: one
        // select, and "Categories of…" opens the field and its categories under it, none checked until a person checks
        // one (a fate is named, never assumed).
        for (const call of ['labelingChoices', 'labelingCategories', 'defaultCategoricalField']) {
          if (typeof currentContext[call] !== 'function') throw new TypeError(`Option "${key}" needs context.${call}`);
        }
        const FOUND = 'found';
        const CATEGORIES = 'categories';
        // Categories a person must name offer no choice of none: "Choose…" stands until some are.
        const which = createSelect({ name: key, options: [{ value: FOUND, label: entry.required === true ? CHOOSE_LABEL : describeValue(entry, null) }, { value: CATEGORIES, label: 'Categories of…' }] });
        which.options[0].disabled = entry.required === true;
        const fieldsOffered = () => currentContext.labelingChoices(entry, record).choices.map(choice => choice.value);
        const { block, labelId } = labelledSelectField(entry, which);
        const categories = createCategoriesPicker({
          label: entry.label,
          labelId,
          fields: fieldsOffered,
          categoriesOf: field => currentContext.labelingCategories(field),
          every: false,
          onChange: next => {
            drawn = next;
            commit(key, next);
          },
        });
        /**
         * The field "Categories of…" opens with: the field of a cell another option of the form holds (the root's:
         * its fates are of the same labeling), else the one shown by default, else the first.
         */
        const openingField = () => {
          const offered = fieldsOffered();
          const ofCell = schema.entries.filter(other => other.kind === 'cell').map(other => record[other.key]?.field).find(field => offered.includes(field));
          const preferred = currentContext.defaultCategoricalField();
          return ofCell ?? (offered.includes(preferred) ? preferred : offered[0] ?? null);
        };
        let drawn = record[key];
        const refreshChoices = () => {
          const held = record[key];
          if (!sameOptionValue(held, drawn)) categories.forget();
          drawn = held;
          const waiting = categories.pending() !== null;
          which.value = held === null && !waiting ? FOUND : CATEGORIES;
          categories.root.hidden = held === null && !waiting;
          setControlAvailability(which.options[1], fieldsOffered().length === 0 && held === null ? 'this dataset has no categorical field' : null);
          if (waiting) categories.refresh();
          else if (held !== null) categories.show(held);
        };
        which.addEventListener('change', () => {
          categories.forget();
          if (which.value === FOUND) {
            commit(key, null);
            refreshChoices();
            return;
          }
          const field = openingField();
          if (field === null) return;
          categories.root.hidden = false;
          categories.choose(field);
        }, { signal: abort.signal });
        block.append(categories.root);
        refreshChoices();
        return { block, set: () => refreshChoices(), refreshChoices, focus: () => which.focus(), destroy: () => categories.destroy() };
      }
      case 'cell': {
        const control = createCellControl({ entry, getContext: () => currentContext, getRecord: () => record, commit: next => commit(key, next) });
        return control;
      }
      case 'flags': {
        const row = document.createElement('div');
        row.className = 'analysis-flag-row';
        row.setAttribute('role', 'group');
        const refreshChoices = () => {
          const choices = choicesOf(entry, currentContext, record) ?? [];
          // Gene families say how many genes of the matrix read each one names ("Mitochondrial (13)").
          const counts = currentContext.familyCounts?.(entry, record) ?? null;
          // The same choices keep their buttons, so the one a person is on stays theirs while the data is read again.
          const kept = [...row.children];
          const same = kept.length === choices.length && kept.every((button, at) => /** @type {HTMLElement} */ (button).dataset.value === choices[at].value);
          const buttons = same ? /** @type {HTMLButtonElement[]} */ (kept) : choices.map(choice => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'analysis-flag';
            button.dataset.value = choice.value;
            return button;
          });
          choices.forEach((choice, at) => {
            const button = buttons[at];
            const count = counts?.[choice.value];
            const text = count === undefined ? choice.label : `${choice.label} (${formatCount(count)})`;
            if (button.textContent !== text) button.textContent = text;
            const pressed = record[key].includes(choice.value);
            // A flag the data rules out cannot be turned on, and says why; one that is on can still be turned off.
            const reason = choiceUnusable(choice, currentContext, record);
            button.disabled = reason !== null && !pressed;
            const title = reason ?? choice.title ?? '';
            if (title === '') button.removeAttribute('title');
            else button.title = title;
            button.setAttribute('aria-pressed', String(pressed));
          });
          if (!same) row.replaceChildren(...buttons);
        };
        row.addEventListener('click', event => {
          const target = /** @type {Element} */ (event.target);
          const button = /** @type {HTMLElement|null} */ (target.closest?.('.analysis-flag'));
          if (!button || !row.contains(button)) return;
          const valueOf = button.dataset.value;
          const next = record[key].includes(valueOf)
            ? record[key].filter(item => item !== valueOf)
            : [...record[key], valueOf];
          commit(key, next);
        }, { signal: abort.signal });
        refreshChoices();
        return { block: labelBlock(entry, row), set: () => refreshChoices(), refreshChoices };
      }
      case 'groups': {
        const groupsFor = currentContext.groupsFor;
        if (typeof groupsFor !== 'function') throw new TypeError(`Option "${key}" needs context.groupsFor`);
        const labelId = createDomId(`option-${entry.key}`);
        const picker = createGroupPicker({
          label: entry.label,
          labelId,
          groups: groupsFor(entry, record),
          value: record[key],
          minCells: currentContext.minCellsFor?.(entry, record) ?? null,
          onChange: next => commit(key, next),
        });
        const refreshChoices = () => {
          picker.setGroups(currentContext.groupsFor(entry, record), currentContext.minCellsFor?.(entry, record) ?? null);
          const next = picker.getValue();
          if (!sameOptionValue(next, record[key])) record = { ...record, [key]: next };
        };
        return {
          block: labelBlock(entry, picker.root, labelId),
          set: v => picker.setValue(v),
          refreshChoices,
          destroy: () => picker.destroy(),
        };
      }
      case 'gene-sets': {
        if (typeof currentContext.getGenes !== 'function') throw new TypeError(`Option "${key}" needs context.getGenes`);
        // One set left to Automatic is drawn as the set it reads then; edited, it is a set of its own.
        const shown = value => (value === null && entry.automatic !== undefined ? structuredClone(entry.automatic) : value);
        const editor = createGeneSetEditor({
          value: shown(record[key]),
          getGenes: () => currentContext.getGenes(),
          getIdentities: typeof currentContext.getGeneIdentities === 'function' ? () => currentContext.getGeneIdentities() : null,
          getMarkerSets: typeof currentContext.getMarkerSets === 'function' ? () => currentContext.getMarkerSets() : null,
          getNotebookSets: typeof currentContext.getNotebookSets === 'function' ? () => currentContext.getNotebookSets() : null,
          getBuiltInSets: typeof currentContext.getBuiltInSets === 'function' ? () => currentContext.getBuiltInSets() : null,
          single: entry.single === true,
          onChange: next => commit(key, next),
        });
        return {
          block: labelBlock(entry, editor.root),
          set: v => editor.setValue(shown(v)),
          refreshChoices: () => editor.refresh(),
          destroy: () => editor.destroy(),
        };
      }
      case 'variable': {
        if (typeof currentContext.createVariableControl !== 'function') {
          throw new TypeError(`Option "${key}" needs context.createVariableControl`);
        }
        const control = currentContext.createVariableControl(entry, record[key], next => commit(key, next));
        // The control lists the data's variables itself: it lists them again when the form is given the data again.
        let listed = contextChanges;
        return {
          block: control.root,
          set: v => control.set(v),
          refreshChoices: () => {
            if (listed === contextChanges) return;
            listed = contextChanges;
            control.refresh?.();
          },
          destroy: () => control.destroy?.()
        };
      }
      default:
        throw new RangeError(`No control for option kind ${entry.kind}`);
    }
  };

  for (const entry of schema.group('essentials')) {
    const control = buildControl(entry);
    control.block.dataset.option = entry.key;
    controls.set(entry.key, control);
    essentials.appendChild(control.block);
  }

  const countText = keys => (keys.length === 0 ? '' : `${keys.length} changed`);
  const addCount = header => {
    const count = document.createElement('span');
    count.className = 'disclosure-desc analysis-options-changed';
    header.insertBefore(count, header.querySelector('.disclosure-chevron'));
    return count;
  };

  let more = null;
  let moreCount = null;
  let resetButton = null;
  const groupParts = [];
  if (schema.groups.length > 0) {
    more = createDisclosure({
      title: 'More options',
      expanded: moreOpen,
      className: 'disclosure-inline analysis-more-options',
      onToggle: expanded => {
        moreOpen = expanded;
        reportView();
      },
    });
    moreCount = addCount(more.header);
    resetButton = document.createElement('button');
    resetButton.type = 'button';
    resetButton.className = buttonClassName('quiet', 'analysis-options-reset');
    resetButton.textContent = 'Reset to defaults';
    resetButton.addEventListener('click', () => {
      const defaults = schema.defaults(currentContext);
      const before = record;
      const reset = new Set(schema.entries.filter(entry => entry.group !== 'essentials').map(entry => entry.key));
      for (const key of reset) record = { ...record, [key]: defaults[key] };
      reconcileDependents(null);
      // Every option put back is drawn as its default; an essential only when reconciling changed it.
      showChanged(before, reset);
      refresh();
      onChange?.(structuredClone(record), null);
    }, { signal: abort.signal });
    more.content.appendChild(resetButton);
    for (const group of schema.groups) {
      if (group.flat) {
        // Its options stand under "More options" as they are: nothing more to open, and no count of its own.
        const content = document.createElement('div');
        content.className = 'analysis-options-essentials';
        content.dataset.group = group.id;
        for (const entry of schema.group(group.id)) {
          const control = buildControl(entry);
          control.block.dataset.option = entry.key;
          controls.set(entry.key, control);
          content.appendChild(control.block);
        }
        groupParts.push({ group, part: { root: content, setExpanded: () => {} }, count: { textContent: '' } });
        more.content.appendChild(content);
        continue;
      }
      const part = createDisclosure({
        title: group.title,
        tip: group.tip ?? undefined,
        expanded: openGroups.has(group.id),
        className: 'disclosure-inline analysis-options-group',
        onToggle: expanded => {
          if (expanded) openGroups.add(group.id);
          else openGroups.delete(group.id);
          reportView();
        },
      });
      part.root.dataset.group = group.id;
      const count = addCount(part.header);
      for (const entry of schema.group(group.id)) {
        const control = buildControl(entry);
        control.block.dataset.option = entry.key;
        controls.set(entry.key, control);
        part.content.appendChild(control.block);
      }
      groupParts.push({ group, part, count });
      more.content.appendChild(part.root);
    }
    root.appendChild(more.root);
  }

  function reportView() {
    onViewChange?.({ more: moreOpen, groups: schema.groups.map(g => g.id).filter(id => openGroups.has(id)) });
  }

  function refresh() {
    for (const entry of schema.entries) {
      const control = controls.get(entry.key);
      control.refreshChoices?.();
      control.block.hidden = !(entry.when === undefined || entry.when(record, currentContext) === true);
    }
    let total = 0;
    for (const { group, part, count } of groupParts) {
      const changed = schema.changedKeys(record, currentContext, group.id);
      total += changed.length;
      count.textContent = countText(changed);
      part.root.hidden = schema.group(group.id).every(entry => controls.get(entry.key).block.hidden);
    }
    if (moreCount !== null) moreCount.textContent = countText({ length: total });
    if (resetButton !== null) resetButton.hidden = total === 0;
  }

  refresh();

  return {
    root,
    essentials,
    getValue: () => structuredClone(record),
    /** Show another record (a restored session, a preset). */
    setValue(next) {
      record = schema.normalize(next, undefined, null, DRAFT);
      for (const [key, control] of controls) control.set(record[key]);
      refresh();
    },
    /**
     * The data changed (a dataset, a field's categories, the genes): every control lists its choices again, and only
     * a value the data changed is drawn afresh, so what a person has open stays open.
     */
    setContext(next) {
      currentContext = next;
      contextChanges += 1;
      const before = record;
      reconcileDependents(null);
      showChanged(before);
      refresh();
      return structuredClone(record);
    },
    getView: () => ({ more: moreOpen, groups: schema.groups.map(g => g.id).filter(id => openGroups.has(id)) }),
    setView(next) {
      moreOpen = next?.more === true;
      openGroups.clear();
      for (const id of next?.groups ?? []) openGroups.add(id);
      more?.setExpanded(moreOpen);
      for (const { group, part } of groupParts) part.setExpanded(openGroups.has(group.id));
    },
    /** Open the disclosures holding an option and focus it. */
    reveal(key) {
      const entry = schema.entry(key);
      if (entry.group !== 'essentials') {
        moreOpen = true;
        more?.setExpanded(true);
        openGroups.add(entry.group);
        groupParts.find(item => item.group.id === entry.group)?.part.setExpanded(true);
        reportView();
      }
      controls.get(key)?.focus?.();
    },
    destroy() {
      abort.abort();
      for (const control of controls.values()) control.destroy?.();
      root.remove();
    },
  };
}

