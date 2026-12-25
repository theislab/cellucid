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
 * A choice begun and not finished (the field of "Categories of…" with no
 * category checked) is no value yet: the record keeps the one before, which
 * the control no longer shows. `unfinished()` names it, and `onChange` is
 * called with the record as it stands when one begins or is given up, so
 * the caller holds its Run until the form shows what it would run.
 *
 * So is a value an option refuses (a number below its least): its box shows
 * it, marked with the reason, while the record keeps the one before. A run
 * would take that one unsaid, so Run asks `holdRun()` first: while a box is
 * refused it answers true and puts the keyboard in that box, its disclosures
 * opened and the reason said there. `refused()` says which option and why;
 * the line at Run says `REFUSED_VALUE_LINE`, words of a known length, with
 * the reason behind its (i), and `onRefused` is called when it changes. A
 * refused value that another option's change makes right is taken.
 *
 * Names of genes a person gives are taken by those of the data. While these
 * are still read, the control shows what was given and the record keeps the
 * value before: `naming()` says which option waits and settles once it is
 * taken, the option's part of the form is busy until then, `onNaming` is
 * called when one begins to, and the caller holds its Run until then.
 *
 * What of it is open is how a person arranges the page, no setting of the
 * analysis: it is reported through `onViewChange` and kept in the page's
 * layout (`options/form-folds.js`).
 *
 * @module analysis/ui/components/render-options-form
 */

import { readCommonNames } from '../../../../data/library/dataset-common-names.js';
import { bindTypedGenes } from './typed-genes.js';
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
  onWholeEntered,
  readDecimalInput,
  readWholeInput,
  writeDecimalInput
} from '../../../ui/components/controls.js';
import { holdBusy } from '../../../ui/components/busy.js';
import { createControlMark, markElement, missingMark } from '../../../ui/components/control-mark.js';
import { placeChildren, writeText } from '../../../utils/dom-utils.js';
import { createDomId } from '../../../utils/dom-id.js';
import { createGroupPicker } from './group-picker.js';
import { createCategoriesPicker } from './categories-picker.js';
import { createComparisonControl } from './comparison-control.js';
import { choiceChildren, missingOption, optionElement, setOptions, unusableLabel } from './select-options.js';
import { createCellControl } from './cell-control.js';
import { createGeneSetEditor } from './gene-set-editor.js';
import { createLibraryControl } from './library-control.js';
import { UNREAD_NUMBER, formatCount } from '../../../../utils/format-units.js';
import { lowerFirst, upperFirst } from '../../../../utils/text-case.js';
import { AMONG_OF_NAMED, choiceUnusable, choicesOf, describeValue, heldNameKey, heldNameOf, reconcileChoices, sameOptionValue } from '../../options/option-schema.js';
import { AUTOMATIC_CELLS, cellScopeParts, pageNamedBy } from '../../shared/cell-scope.js';
import { acceptField, focusField, refuseField } from '../../../ui/core/focus-field.js';
import { ALL_OPEN_CELLS, VISIBLE_CELLS } from '../../../../words/data-names.js';

/**
 * The toggles of a row, one a value and in this order: a value keeps its toggle while others come and go beside it, so
 * the one a person is on stays theirs while the data is read again.
 *
 * @param {HTMLElement} row
 * @param {ReadonlyArray<string>} values
 * @returns {HTMLButtonElement[]}
 */
function flagButtons(row, values) {
  const there = new Map([...row.children].map(button => [/** @type {HTMLElement} */ (button).dataset.value, /** @type {HTMLButtonElement} */ (button)]));
  const buttons = values.map(value => {
    const kept = there.get(value);
    if (kept !== undefined) return kept;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'analysis-flag';
    button.dataset.value = value;
    return button;
  });
  placeChildren(row, buttons);
  return buttons;
}

/** What the line at a form's Run says while a box shows what its option refuses. */
export const REFUSED_VALUE_LINE = 'A value needs correcting';

/** What it says where Run would be refused for what the options name, and there are no shorter words for why: the refusal's own sentence is behind the line's (i) and on Run. */
export const REFUSED_RUN_LINE = 'Cannot run as set';

/** What a box a person types in has of the form's refusals: marked with one, the keyboard put in it, and one said there. */
const boxRefusal = input => ({
  markInvalid(reason) {
    if (reason === null) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('title');
      acceptField(input);
    } else {
      input.setAttribute('aria-invalid', 'true');
      input.title = reason;
    }
  },
  focus: () => focusField(input),
  sayRefused: reason => refuseField(input, reason),
});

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
  'held-comparison': 'comparisonChoices',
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
  const info = createInfoTip({ tip: entry.tip, label: `About ${lowerFirst(entry.label)}` });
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
 *   every option that names categories (`options/named-groups.js`),
 *   optional: `groupsGone(entry, record)` → the names it holds that are not
 *   there, shown as missing, and `groupsChosen(entry, record)`, told each
 *   choice made in the form; for `gene-sets`: `getGenes()` and `getMarkerSets()`,
 *   `getNotebookSets()` and `getBuiltInSets()` (one set of an option of one,
 *   `single`); for `library`, and for `gene-sets` that offer the library's,
 *   optional: `geneOrganism()` → `human`, `mouse` or null, whose entries the
 *   list shows first, and `fileBeside(entry)` → the file beside the dataset an `automatic` of
 *   `beside` reads, or null; for `fields`: `numericFields()` →
 *   the keys of the numeric columns of the cells; for `variable`: `createVariableControl(entry,
 *   value, onChange, onNaming)` → `{root, set, refresh?, naming?, handOn?, destroy?}` (`refresh`: list
 *   the data's variables again, keeping what is chosen; `onNaming`: a gene
 *   entered waits for names still read); for `dataset`:
 *   `createDatasetControl(entry, value, onChange)` → `{root, set,
 *   markInvalid, focus, destroy}`; for an option of another dataset
 *   (`source: 'reference'`), its kind's call on `reference`, that dataset's
 *   own context (null while it is not open: Automatic only, a value held
 *   as named); for `cells`:
 *   `cellsChoices()` → `{pages: [name], fields: [{value, label, group?}]}` and
 *   `categoriesOf(field)` → `[{id, name, count, color}]`; for `categories`,
 *   `comparison` and `cell`, the fields `labelingChoices` lists (their keys as a
 *   labeling names them) and `labelingCategories(field)` → `[{id, name,
 *   count, color}]` ([] while they are counted), for `comparison` also
 *   `referenceAmong(field, names)` → the place of the reference among those
 *   (`DataLayer.referenceAmong`), with
 *   `defaultCategoricalField()` → the key shown before one is chosen, or
 *   null, and for one that finds a control by name (`automatic: 'control'`)
 *   `controlChoice(entry, record)` → `{automatic, reads}`: its words, and the
 *   `{field, categories}` it reads (null: none is found, undefined while the
 *   categories are read), with `controlsAmong(categories)` → those of a
 *   field's that are named like one; for `cell` also `cellOf(original)` → `{open, categoryIn(field)}`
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
 *   `labelingChoices`, `pseudotimeChoices`, `genesChoices`, `resultChoices`, and by
 *   the text of their names, `option-schema.js` `heldNameKey`, `comparisonChoices`
 *   and `heldResultChoices`), each
 *   `(entry, record)` → `{automatic, choices: [{value, label, unusable?, group?}]}`:
 *   what the data offers (`group`: the heading a choice is listed under,
 *   such as "Computed"), and the words of what leaving it to the data
 *   reads now ("Automatic: layers['counts']"). Optional: `readInstead(entry,
 *   record)` → what a run reads there in place of that, as its price found it
 *   (its key, null for what the run computes first; undefined where it reads
 *   that); `resolvedChoice(entry,
 *   record)` → the choice a select's `auto` resolves to now (for a `cell`
 *   whose cell is the earliest of its category, `{cell}`), or null;
 *   `familyCounts(entry, record)` → `{[choice]: genes}` of a `flags`
 *   option whose choices are gene families, or null for any other.
 * @param {{more?: boolean, groups?: string[]}} [options.view] - Open
 *   disclosures
 * @param {(record: object, key: string) => void} [options.onChange]
 * @param {(view: {more: boolean, groups: string[]}) => void} [options.onViewChange]
 * @param {() => void} [options.onRefused] - What `refused()` answers changed
 * @param {() => void} [options.onNaming] - What a person gave waits for the names of the genes (`naming()`)
 */
export function renderOptionsForm({
  schema,
  value,
  context = {},
  view = { more: false, groups: [] },
  onChange = null,
  onViewChange = null,
  onRefused = null,
  onNaming = null,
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
   * data offers), `markInvalid` (a refusal said on it; null clears it), `unfinished` (the field a choice begun
   * and not finished stands at, or null), `naming` (settles once what was given is taken by the names still read, or
   * null), `handOn` (take it as it was given), `focus`, `sayRefused` (the reason said at the box) and `destroy`.
   * @type {Map<string, {block: HTMLElement, set: (value: unknown) => void, refreshChoices?: () => void, unfinished?: () => string|null,
   *   naming?: () => Promise<void>|null, handOn?: () => void, markInvalid?: (reason: string|null) => void, focus?: () => void, sayRefused?: (reason: string) => void, destroy?: () => void}>}
   */
  const controls = new Map();

  /** What the option `key` was given waits for the names of the genes. */
  const waitsForNames = key => {
    const { block, naming } = controls.get(key);
    void holdBusy(block, naming);
    onNaming?.();
  };

  /** The categories the option `key` holds that the data does not have (`options/named-groups.js`), to be shown as missing. */
  const goneOf = key => currentContext.groupsGone?.(schema.entry(key), record) ?? [];

  /** What each option refused of what its control was given and still shows, the record holding the value before. */
  const refusals = new Map();

  /** Mark the control of `key` with why its option refuses `value`, or with nothing (null: the control shows what the record holds). */
  const mark = (key, reason, value = undefined) => {
    const before = refusals.get(key)?.reason ?? null;
    controls.get(key)?.markInvalid?.(reason);
    if (reason === null) refusals.delete(key);
    else refusals.set(key, { reason, value });
    if (reason !== before) onRefused?.();
  };

  /**
   * Take what the control of `key` was given into the record, or mark it with why its option refuses it.
   * @returns {boolean} Whether the record changed
   */
  const take = (key, next) => {
    // The value held, given again over one that was refused: nothing changes, and the refusal no longer holds. The
    // same names are another choice where the ones held are gone: cluster 3 of the clusters there are now.
    if (sameOptionValue(record[key], next) && goneOf(key).length === 0) {
      mark(key, null);
      return false;
    }
    const candidate = { ...record, [key]: next };
    const reason = Number.isNaN(next)
      ? `${schema.entry(key).label} ${UNREAD_NUMBER}`
      : schema.refuse(key, next, candidate, currentContext, DRAFT);
    if (reason !== null) {
      mark(key, reason, next);
      return false;
    }
    record = candidate;
    currentContext.groupsChosen?.(schema.entry(key), record);
    mark(key, null);
    reconcileDependents(key);
    showChanged(candidate);
    takeRefused();
    return true;
  };

  /** Try again what was refused, after another option or the data changed: a least above its most is right once the most is raised. */
  const takeRefused = () => {
    for (const [key, { value }] of [...refusals]) take(key, value);
  };

  const commit = (key, next) => {
    if (!take(key, next)) return;
    refresh();
    onChange?.(structuredClone(record), key);
  };

  /** Draw in its control what the record holds of `key`. */
  const show = key => {
    controls.get(key).set(record[key]);
    mark(key, null);
  };

  /** What a choice begun earlier comes to once its field's categories are counted: the form is drawing, and draws nothing again. */
  const takeCounted = (key, next) => {
    record = { ...record, [key]: next };
    currentContext.groupsChosen?.(schema.entry(key), record);
    onChange?.(structuredClone(record), key);
  };

  /** A choice of `key` was begun or given up: its record stands, and the caller asks what is `unfinished`. */
  const tellUnfinished = key => onChange?.(structuredClone(record), key);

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
    for (const key of controls.keys()) {
      if ((keys !== null && keys.has(key)) || !sameOptionValue(before[key], record[key])) show(key);
    }
  };

  const buildControl = entry => {
    const key = entry.key;
    switch (entry.kind) {
      case 'select': {
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const mark = createControlMark(select);
        const refreshChoices = () => {
          // Choices not known yet show the value held, until they are. A value the choices do not offer (a column
          // the dataset no longer holds, a cluster of another run) is listed as held and marked missing, after them:
          // the select never shows another choice than the record has.
          const offered = choicesOf(entry, currentContext, record);
          const held = offered !== null && record[key] !== '' && (goneOf(key).length > 0 || !offered.some(choice => choice.value === record[key]));
          // A page is held by its id, which says nothing to a person.
          const named = entry.scope === true ? 'Deleted page' : record[key];
          const choices = offered === null ? [{ value: record[key], label: '…' }] : offered;
          mark.set(held ? missingMark() : null);
          // Automatic says what it resolves to now, once a price has said it.
          const resolved = currentContext.resolvedChoice?.(entry, record) ?? null;
          const resolvedLabel = resolved === null ? null : choices.find(choice => choice.value === resolved)?.label ?? null;
          setOptions(select, choiceChildren([], choices.map(choice => ({
            value: choice.value,
            label: choice.value === AUTOMATIC_CHOICE && resolvedLabel !== null ? `${choice.label}: ${resolvedLabel}` : choice.label,
            unusable: choiceUnusable(choice, currentContext, record), group: choice.group,
          })), held ? [missingOption(record[key], named)] : []));
          if (held) select.selectedIndex = choices.length;
          else select.value = record[key];
          setControlAvailability(select, choices.length === 0 ? `no choice of ${entry.label} fits this result` : null);
        };
        select.addEventListener('change', () => commit(key, select.value), { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, mark: mark.root, className: 'field-select' });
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
        const reaches = Math.max(-(entry.min ?? entry.above ?? -Infinity), entry.max ?? Infinity);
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
        const entered = () => {
          const read = integer ? readWholeInput(input) : input.value.trim() === '' ? null : readDecimalInput(input, { reaches });
          commit(key, read);
          // The box shows the number taken ("1,250" as 1250), so what a comma was read as is seen.
          if (read !== null && sameOptionValue(record[key], read)) write(read);
        };
        if (integer) onWholeEntered(input, entered, { signal: abort.signal });
        else input.addEventListener('change', entered, { signal: abort.signal });
        const block = createField({ label: entry.label, control: input, tip: entry.tip });
        return { block, set: write, ...boxRefusal(input) };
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
            commit(key, [...entry.preset.value]);
          }, { signal: abort.signal });
          // On the label's row, after its (i): the label names the list, the button one list it can be.
          /** @type {HTMLElement} */ (block.querySelector('.field-label-row')).append(preset);
        }
        return { block, set: write, ...boxRefusal(input) };
      }
      case 'boolean': {
        const toggle = createSwitch({ label: entry.label, checked: record[key], onChange: next => commit(key, next) });
        const info = createInfoTip({ tip: entry.tip, label: `About ${lowerFirst(entry.label)}` });
        const block = createInfoRow(toggle.root, info);
        if (entry.off === undefined) return { block, set: v => toggle.setChecked(v) };
        // A switch the data turns off (`off`) is drawn off and disabled, its reason in place of its label (the label
        // and the reason together would wrap at the narrowest sidebar) and its name the two, as a choice the data
        // rules out is named; the record keeps its value, so the switch shows it again once the data offers what it
        // needs.
        const refreshChoices = () => {
          const reason = entry.off(currentContext, record);
          toggle.setLabel(reason === null ? entry.label : upperFirst(reason));
          if (reason === null) toggle.root.removeAttribute('aria-label');
          else toggle.root.setAttribute('aria-label', unusableLabel(entry.label, reason));
          toggle.setChecked(reason === null ? record[key] : false);
          setControlAvailability(toggle.root, reason);
        };
        refreshChoices();
        return { block, set: () => refreshChoices(), refreshChoices };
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
      // A file of the library or a person's own: a list to choose from, and what was chosen in a line.
      case 'library': {
        const control = createLibraryControl({
          entry, value: record[key], organism: () => currentContext.geneOrganism?.() ?? null, beside: () => currentContext.fileBeside?.(entry) ?? null,
          commit: next => commit(key, next),
        });
        return {
          block: control.block,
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
        const take = text => commit(key, nullable && text === '' ? null : text);
        // A list of genes takes the names people use for them (`PD-1`), where the form says which genes there are.
        const said = entry.genes !== true || typeof currentContext.shownGenes !== 'function' ? null
          : bindTypedGenes({ input, genes: () => currentContext.shownGenes(), read: readCommonNames, take, signal: abort.signal, onNaming: () => waitsForNames(key) });
        if (said === null) input.addEventListener('change', () => take(input.value.trim()), { signal: abort.signal });
        const block = createField({ label: entry.label, control: input, tip: entry.tip });
        if (said !== null) block.append(said.line);
        return { block, set: v => { input.value = v ?? ''; }, ...(said === null ? {} : { naming: said.naming, handOn: said.handOn }), ...boxRefusal(input) };
      }
      case 'latent':
      case 'embedding':
      case 'graph':
      case 'expression':
      case 'labeling':
      case 'pseudotime':
      case 'genes':
      case 'result':
      case 'held-comparison': {
        // What the data holds, stored and computed alike; the first choice leaves it to the data and says what that
        // reads now, or, on an option a person must name (`required`), asks for one. An explicit none (a labeling's, an
        // embedding's) is a choice of its own after it. A value the data does not offer (a column removed since) is
        // listed as held and marked missing.
        const call = DATA_CHOICES[entry.kind];
        const none = entry.explicitNone ?? null;
        // An option of the reference's arrays offers the reference's (`context.reference`, null while it is not open).
        const ofReference = entry.source === 'reference';
        const compared = entry.kind === 'held-comparison';
        const optionValue = value => (value === null ? '' : value === false && none !== null ? EXPLICIT_NONE_CHOICE : compared ? heldNameKey(value) : String(value));
        const recordValue = text => (text === '' ? null : text === EXPLICIT_NONE_CHOICE && none !== null ? false : compared ? heldNameOf(text) : text);
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const mark = createControlMark(select);
        const refreshChoices = () => {
          const own = ofReference ? currentContext.reference ?? null : currentContext;
          if (own !== null && typeof own[call] !== 'function') throw new TypeError(`Option "${key}" needs context${ofReference ? '.reference' : ''}.${call}`);
          const { automatic: found, choices } = own === null ? { automatic: REFERENCE_NOT_OPEN, choices: [] } : own[call](entry, record);
          const instead = own?.readInstead?.(entry, record);
          const automatic = instead === undefined ? found : `Automatic: ${instead ?? 'computes one'}`;
          const value = record[key];
          const held = value !== null && !(value === false && none !== null) && !choices.some(choice => choice.value === (compared ? heldNameKey(value) : value));
          // A value of a reference not open is held as named: whether the reference has it is not known yet.
          mark.set(held && own !== null ? missingMark() : null);
          const firstOption = optionElement('', entry.required === true ? CHOOSE_LABEL : automatic);
          firstOption.disabled = entry.required === true;
          setOptions(select, choiceChildren(
            [firstOption, ...(none === null ? [] : [optionElement(EXPLICIT_NONE_CHOICE, none.label)])],
            choices,
            held ? [(own === null ? optionElement : missingOption)(optionValue(value), describeValue(entry, value))] : [],
          ));
          select.value = optionValue(value);
        };
        select.addEventListener('change', () => commit(key, recordValue(select.value)), { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, mark: mark.root, className: 'field-select' });
        refreshChoices();
        return { block, set: v => { select.value = optionValue(v); }, refreshChoices, focus: () => select.focus() };
      }
      case 'labelings':
      case 'held-results': {
        // Several labelings, or results of the history: one select as a labeling's (Automatic, or Choose… of ones a person must name; the explicit
        // none; each field a list of one), and "Several…", which opens the fields as toggles under it. The last field on
        // stays on: none is the select's.
        const none = entry.explicitNone ?? null;
        // A result is named by its step and analysis: the select and the toggles hold that name as one text.
        const results = entry.kind === 'held-results';
        const call = results ? 'heldResultChoices' : 'labelingChoices';
        const textsOf = value => (Array.isArray(value) ? (results ? value.map(heldNameKey) : value) : []);
        const commitTexts = texts => commit(key, results ? texts.map(heldNameOf) : texts);
        const missingText = text => (results ? describeValue(entry, [heldNameOf(text)]) : text);
        /** Fields a person turns on themselves: none is on until one is, for no field stands in for a choice of none. */
        const theirs = entry.required === true || entry.automatic === 'none';
        const ofReference = entry.source === 'reference';
        const own = () => (ofReference ? currentContext.reference ?? null : currentContext);
        const offered = () => {
          const context = own();
          if (context === null) return { automatic: REFERENCE_NOT_OPEN, reads: null, choices: [] };
          if (typeof context[call] !== 'function') throw new TypeError(`Option "${key}" needs context${ofReference ? '.reference' : ''}.${call}`);
          return context[call](entry, record);
        };
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const mark = createControlMark(select);
        const row = document.createElement('div');
        row.className = 'analysis-flag-row';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', entry.label);
        /** Whether the toggles are open: a list of more than one, or "Several…" chosen (of `theirs`, with none on yet). */
        let several = Array.isArray(record[key]) && record[key].length > 1;
        const refreshChoices = () => {
          const { automatic, choices } = offered();
          const value = record[key];
          const list = textsOf(value);
          if (list.length > 1) several = true;
          if (!Array.isArray(value) && !(theirs && value === null)) several = false;
          const isOffered = item => choices.some(choice => choice.value === item);
          const whyNot = item => choices.find(choice => choice.value === item)?.unusable ?? null;
          // A field named that the data does not offer (a column removed since) is listed as held and marked missing.
          const heldOne = !several && list.length === 1 && !isOffered(list[0]) ? list[0] : null;
          mark.set(heldOne !== null && own() !== null ? missingMark() : null);
          const firstOption = optionElement('', entry.required === true ? CHOOSE_LABEL : automatic);
          firstOption.disabled = entry.required === true;
          setOptions(select, choiceChildren(
            [firstOption, ...(none === null ? [] : [optionElement(EXPLICIT_NONE_CHOICE, none.label)])],
            choices,
            [
              ...(heldOne === null ? [] : [(own() === null ? optionElement : missingOption)(heldOne, missingText(heldOne))]),
              optionElement(SEVERAL_CHOICE, 'Several…', choices.filter(choice => (choice.unusable ?? null) === null).length < 2 && !several ? `needs two ${results ? 'results' : 'fields'}` : null),
            ],
          ));
          select.value = several ? SEVERAL_CHOICE : value === null ? '' : value === false ? EXPLICIT_NONE_CHOICE : list[0];
          row.hidden = !several;
          const buttons = flagButtons(row, [...choices.map(choice => choice.value), ...list.filter(item => !isOffered(item))]);
          buttons.forEach(button => {
            const item = /** @type {string} */ (button.dataset.value);
            const text = choices.find(choice => choice.value === item)?.label ?? missingText(item);
            const missing = !isOffered(item) && own() !== null;
            if (button.firstChild?.textContent !== text || (button.childElementCount > 0) !== missing) button.replaceChildren(text, ...(missing ? [markElement(missingMark())] : []));
            const pressed = list.includes(item);
            const last = pressed && list.length === 1;
            // One that cannot be taken, or not beside those on, says why, as in the select; one on already can be turned off.
            const reason = pressed ? null : whyNot(item);
            button.disabled = last || reason !== null;
            if (last) button.title = `The one ${results ? 'result' : 'field'} on: turn another on first${none === null ? '' : `, or choose ${none.label}`}`;
            else if (reason !== null) button.title = reason;
            else button.removeAttribute('title');
            if (reason === null) button.removeAttribute('aria-label');
            else button.setAttribute('aria-label', unusableLabel(text, reason));
            button.setAttribute('aria-pressed', String(pressed));
          });
        };
        select.addEventListener('change', () => {
          if (select.value !== SEVERAL_CHOICE) {
            several = false;
            const chosen = select.value === '' ? null : select.value === EXPLICIT_NONE_CHOICE && none !== null ? false : [results ? heldNameOf(select.value) : select.value];
            // The one that was on as a toggle: the value stays, and the toggles close.
            if (sameOptionValue(chosen, record[key])) refreshChoices();
            else commit(key, chosen);
            return;
          }
          several = true;
          const value = record[key];
          const { reads, choices } = offered();
          // Opened from Automatic or the explicit none: the field Automatic reads, else the first offered, is on.
          const start = Array.isArray(value) ? textsOf(value) : theirs ? [] : [reads ?? choices.find(choice => (choice.unusable ?? null) === null)?.value].filter(item => typeof item === 'string');
          if (start.length > 0 && !(Array.isArray(value) && sameOptionValue(start, textsOf(value)))) commitTexts(start);
          else refreshChoices();
        }, { signal: abort.signal });
        row.addEventListener('click', event => {
          const target = /** @type {Element} */ (event.target);
          const button = /** @type {HTMLButtonElement|null} */ (target.closest?.('.analysis-flag'));
          if (!button || !row.contains(button) || button.disabled) return;
          const item = button.dataset.value;
          const list = textsOf(record[key]);
          commitTexts(list.includes(item) ? list.filter(each => each !== item) : [...list, item]);
        }, { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, mark: mark.root, className: 'field-select' });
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
        const NAMED = Object.freeze({ all: ALL_OPEN_CELLS, visible: VISIBLE_CELLS });
        const which = createSelect({ name: key, options: [{ value: 'all', label: NAMED.all }] });
        const fieldOf = value => (value !== null && typeof value === 'object' ? value.field : null);
        const { block, labelId } = labelledSelectField(entry, which);
        const categories = createCategoriesPicker({
          label: entry.label,
          labelId,
          fields: () => currentContext.cellsChoices().fields,
          categoriesOf: field => currentContext.categoriesOf(field),
          goneOf: () => goneOf(key),
          every: true,
          onChange: (next, { counted }) => {
            drawn = next;
            if (counted) takeCounted(key, next);
            else commit(key, next);
          },
          onWaiting: () => tellUnfinished(key),
        });
        /** The value last drawn: a value set from outside (a session) drops a field still waiting for its categories. */
        let drawn = record[key];
        const refreshChoices = () => {
          const { pages, fields } = currentContext.cellsChoices();
          const held = record[key];
          if (!sameOptionValue(held, drawn)) categories.forget();
          drawn = held;
          const page = pageNamedBy(held) === null ? null : held;
          const waiting = categories.pending() !== null;
          // Automatic says which of the two it stands for now.
          const stands = NAMED[currentContext.resolvedChoice?.(entry, record)];
          setOptions(which, [
            optionElement(AUTOMATIC_CELLS, stands === undefined ? 'Automatic' : `Automatic: ${stands}`),
            optionElement('all', NAMED.all), optionElement('visible', NAMED.visible),
            ...[...new Set([...pages.map(name => `page:${name}`), ...(page === null ? [] : [page])])].map(value => optionElement(value, `Page: ${pageNamedBy(value)}${AMONG_OF_NAMED[cellScopeParts(value).among] ?? ''}`)),
            ...(fields.length > 0 || fieldOf(held) !== null || waiting ? [optionElement(CATEGORIES, 'Categories of…')] : []),
          ]);
          const name = fieldOf(held);
          which.value = name === null && !waiting ? held : CATEGORIES;
          categories.root.hidden = name === null && !waiting;
          if (waiting) categories.refresh();
          else if (name !== null) categories.show(held);
        };
        which.addEventListener('change', () => {
          const given = categories.pending() !== null;
          categories.forget();
          if (which.value !== CATEGORIES) {
            const chosen = which.value;
            commit(key, chosen);
            refreshChoices();
            if (given) tellUnfinished(key);
            return;
          }
          categories.root.hidden = false;
          categories.choose(currentContext.cellsChoices().fields[0].value);
        }, { signal: abort.signal });
        block.append(categories.root);
        refreshChoices();
        return { block, set: () => refreshChoices(), refreshChoices, unfinished: () => categories.pending(), focus: () => which.focus(), destroy: () => categories.destroy() };
      }
      case 'categories': {
        // None named (found by the method, or every cell, as the option says), or some categories of a field: one
        // select, and "Categories of…" opens the field and its categories under it, none checked until a person checks
        // one (a fate is named, never assumed).
        const finds = entry.automatic === 'control';
        for (const call of ['labelingChoices', 'labelingCategories', 'defaultCategoricalField', ...(finds ? ['controlChoice', 'controlsAmong'] : [])]) {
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
          fields: () => currentContext.labelingChoices(entry, record).choices,
          categoriesOf: field => currentContext.labelingCategories(field),
          goneOf: () => goneOf(key),
          every: false,
          ...(finds ? { first: names => currentContext.controlsAmong(names) } : {}),
          onChange: next => {
            drawn = next;
            commit(key, next);
          },
          onWaiting: () => tellUnfinished(key),
        });
        /**
         * The field "Categories of…" opens with: the field of the control found by its name; the field of a cell
         * another option of the form holds (the root's: its fates are of the same labeling); else the one shown by
         * default, else the first.
         */
        const openingField = () => {
          const offered = fieldsOffered();
          const found = finds ? currentContext.controlChoice(entry, record).reads?.field : undefined;
          if (offered.includes(found)) return found;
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
          if (finds) {
            // What Automatic reads now; where it finds none, a person must name one.
            const { automatic, reads } = currentContext.controlChoice(entry, record);
            writeText(which.options[0], reads === null ? CHOOSE_LABEL : automatic);
            which.options[0].disabled = reads === null;
          }
          which.value = held === null && !waiting ? FOUND : CATEGORIES;
          categories.root.hidden = held === null && !waiting;
          setControlAvailability(which.options[1], fieldsOffered().length === 0 && held === null ? 'this dataset has no categorical field' : null);
          if (waiting) categories.refresh();
          else if (held !== null) categories.show(held);
        };
        which.addEventListener('change', () => {
          const given = categories.pending() !== null;
          categories.forget();
          if (which.value === FOUND) {
            commit(key, null);
            refreshChoices();
            if (given) tellUnfinished(key);
            return;
          }
          const field = openingField();
          if (field === null) return;
          categories.root.hidden = false;
          categories.choose(field);
        }, { signal: abort.signal });
        block.append(categories.root);
        refreshChoices();
        return { block, set: () => refreshChoices(), refreshChoices, unfinished: () => categories.pending(), focus: () => which.focus(), destroy: () => categories.destroy() };
      }
      // Set in the field's legend, and recorded by the step: nothing to choose here.
      case 'order':
        return { block: document.createElement('div'), set: () => {}, destroy: () => {} };
      case 'comparison': {
        for (const call of ['labelingChoices', 'labelingCategories', 'referenceAmong']) {
          if (typeof currentContext[call] !== 'function') throw new TypeError(`Option "${key}" needs context.${call}`);
        }
        return createComparisonControl({
          entry,
          getValue: () => record[key],
          fields: () => currentContext.labelingChoices(entry, record).choices,
          categoriesOf: field => currentContext.labelingCategories(field),
          referenceAmong: (field, names) => currentContext.referenceAmong(field, names),
          goneOf: () => goneOf(key),
          onChange: (next, { counted }) => (counted ? takeCounted : commit)(key, next),
          onWaiting: () => tellUnfinished(key),
        });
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
          const buttons = flagButtons(row, choices.map(choice => choice.value));
          choices.forEach((choice, at) => {
            const button = buttons[at];
            const count = counts?.[choice.value];
            const text = count === undefined ? choice.label : `${choice.label} (${formatCount(count)})`;
            writeText(button, text);
            const pressed = record[key].includes(choice.value);
            // A flag the data rules out cannot be turned on, and says why; one that is on can still be turned off.
            const reason = choiceUnusable(choice, currentContext, record);
            button.disabled = reason !== null && !pressed;
            const title = reason ?? choice.title ?? '';
            if (title === '') button.removeAttribute('title');
            else button.title = title;
            button.setAttribute('aria-pressed', String(pressed));
          });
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
          allText: entry.allLabel ?? null,
          onChange: next => commit(key, next),
        });
        const refreshChoices = () => picker.setGroups(currentContext.groupsFor(entry, record), currentContext.minCellsFor?.(entry, record) ?? null, goneOf(key));
        return {
          block: labelBlock(entry, picker.root, labelId),
          set: v => picker.setValue(v, goneOf(key)),
          refreshChoices,
          destroy: () => picker.destroy(),
        };
      }
      case 'fields': {
        if (typeof currentContext.numericFields !== 'function') throw new TypeError(`Option "${key}" needs context.numericFields`);
        const labelId = createDomId(`option-${entry.key}`);
        // A field named that the dataset no longer holds stays in the list, marked missing, for a person to uncheck.
        const listed = () => {
          const offered = currentContext.numericFields();
          const known = new Set(offered);
          return [
            ...record[key].filter(field => !known.has(field)).map(field => ({ id: field, name: field, missing: true })),
            ...offered.map(field => ({ id: field, name: field })),
          ];
        };
        const picker = createGroupPicker({
          label: entry.label,
          labelId,
          groups: listed(),
          value: { mode: 'subset', ids: record[key] },
          noun: 'fields',
          asList: true,
          onChange: next => commit(key, next.ids),
        });
        const show = () => {
          picker.setGroups(listed());
          picker.setValue({ mode: 'subset', ids: record[key] });
        };
        return { block: labelBlock(entry, picker.root, labelId), set: show, refreshChoices: show, destroy: () => picker.destroy() };
      }
      case 'gene-sets': {
        if (typeof currentContext.getGenes !== 'function') throw new TypeError(`Option "${key}" needs context.getGenes`);
        // One set left to Automatic is drawn as the set it reads then; edited, it is a set of its own.
        const shown = value => (value === null && entry.automatic !== undefined ? structuredClone(entry.automatic) : value);
        const editor = createGeneSetEditor({
          value: shown(record[key]),
          getGenes: () => currentContext.getGenes(),
          getIdentities: typeof currentContext.getGeneIdentities === 'function' ? () => currentContext.getGeneIdentities() : null,
          findNames: typeof currentContext.findGeneNames === 'function' ? (names, options) => currentContext.findGeneNames(names, options) : null,
          features: currentContext.geneFeatures ?? null,
          readNames: typeof currentContext.getGeneIdentities === 'function' ? readCommonNames : null,
          getMarkerSets: typeof currentContext.getMarkerSets === 'function' ? () => currentContext.getMarkerSets() : null,
          getNotebookSets: typeof currentContext.getNotebookSets === 'function' ? () => currentContext.getNotebookSets() : null,
          getBuiltInSets: typeof currentContext.getBuiltInSets === 'function' ? () => currentContext.getBuiltInSets() : null,
          getOrganism: typeof currentContext.geneOrganism === 'function' ? () => currentContext.geneOrganism() : null,
          single: entry.single === true,
          onChange: next => commit(key, next),
          onNaming: () => waitsForNames(key),
        });
        return {
          block: labelBlock(entry, editor.root),
          set: v => editor.setValue(shown(v)),
          refreshChoices: () => editor.refresh(),
          naming: editor.naming,
          handOn: editor.handOn,
          destroy: () => editor.destroy(),
        };
      }
      case 'variable': {
        if (typeof currentContext.createVariableControl !== 'function') {
          throw new TypeError(`Option "${key}" needs context.createVariableControl`);
        }
        const control = currentContext.createVariableControl(entry, record[key], next => commit(key, next), () => waitsForNames(key));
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
          naming: () => control.naming?.() ?? null,
          handOn: () => control.handOn?.(),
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
    count.className = 'disclosure-desc disclosure-notice analysis-options-changed';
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

  /**
   * What the caller offers under an option (`context.besideOption`): a button that does it, handed what chooses a
   * value of the option.
   */
  function drawBeside(entry, control) {
    const beside = currentContext?.besideOption?.(entry, record) ?? null;
    let button = control.block.querySelector(':scope > .analysis-option-beside');
    if (beside === null) {
      button?.remove();
      return;
    }
    if (button === null) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = buttonClassName('quiet', 'analysis-option-beside');
      // What it does is asked at the press: the offer changes with the record.
      button.addEventListener('click', () => currentContext.besideOption(entry, record)?.onPress(button, value => {
        commit(entry.key, value);
        show(entry.key);
      }), { signal: abort.signal });
      control.block.append(button);
    }
    writeText(button, beside.label);
    button.title = beside.title;
  }

  function refresh() {
    for (const entry of schema.entries) {
      const control = controls.get(entry.key);
      control.refreshChoices?.();
      control.block.hidden = entry.kind === 'order' || !(entry.when === undefined || entry.when(record, currentContext) === true);
      if (!control.block.hidden) drawBeside(entry, control);
    }
    let total = 0;
    for (const { group, part, count } of groupParts) {
      const changed = schema.changedKeys(record, currentContext, group.id);
      total += changed.length;
      writeText(count, countText(changed));
      part.root.hidden = schema.group(group.id).every(entry => controls.get(entry.key).block.hidden);
    }
    if (moreCount !== null) writeText(moreCount, countText({ length: total }));
    if (resetButton !== null) resetButton.hidden = total === 0;
  }

  refresh();

  /** The first option shown whose control holds what it refuses, and why; null when none does. */
  const refused = () => {
    for (const [key, control] of controls) {
      const refusal = refusals.get(key);
      if (refusal !== undefined && !control.block.hidden) return { key, reason: refusal.reason };
    }
    return null;
  };

  /** Open the disclosures holding an option and focus it. */
  const reveal = key => {
    const entry = schema.entry(key);
    if (entry.group !== 'essentials') {
      moreOpen = true;
      more?.setExpanded(true);
      openGroups.add(entry.group);
      groupParts.find(item => item.group.id === entry.group)?.part.setExpanded(true);
      reportView();
    }
    controls.get(key)?.focus?.();
  };

  return {
    root,
    essentials,
    refused,
    reveal,
    /** Whether a person's Run waits: a control shows what its option refuses (`refused`), which gets the keyboard. */
    holdRun() {
      const held = refused();
      if (held !== null) {
        reveal(held.key);
        controls.get(held.key).sayRefused?.(held.reason);
      }
      return held !== null;
    },
    getValue: () => structuredClone(record),
    /** The first option shown whose choice is begun and not finished, with the field it stands at; null when none is. */
    unfinished() {
      for (const [key, control] of controls) {
        const field = control.block.hidden ? null : control.unfinished?.() ?? null;
        if (field !== null) return { key, field };
      }
      return null;
    },
    /** The first option shown that waits for the names of the genes a person gave it, and what settles once it is taken; null when none does. */
    naming() {
      for (const [key, control] of controls) {
        const read = control.block.hidden ? null : control.naming?.() ?? null;
        if (read !== null) return { key, read };
      }
      return null;
    },
    /** Take what waits for its names as it was given: the form goes. */
    handOn() {
      for (const control of controls.values()) control.handOn?.();
    },
    /** Show another record (a restored session, a preset). */
    setValue(next) {
      const before = record;
      record = schema.normalize(next, undefined, null, DRAFT);
      for (const [key, control] of controls) {
        // What a person gave and waits for its names follows the value before it, which this record still holds.
        if ((control.naming?.() ?? null) !== null && sameOptionValue(before[key], record[key])) continue;
        show(key);
      }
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
      takeRefused();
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
    destroy() {
      abort.abort();
      for (const control of controls.values()) control.destroy?.();
      root.remove();
    },
  };
}

