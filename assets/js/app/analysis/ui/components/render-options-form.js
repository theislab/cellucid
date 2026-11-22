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
import { createGeneSetEditor } from './gene-set-editor.js';
import { formatCount } from '../../../../utils/format-units.js';
import { choiceUnusable, choicesOf, describeValue, reconcileChoices, sameOptionValue } from '../../options/option-schema.js';

/**
 * The context call that lists the choices of each kind whose value names
 * something the data holds (a latent space, a graph, a matrix, a labeling,
 * a gene column, a result): one native select a kind, Automatic first.
 */
export const DATA_CHOICES = Object.freeze({
  latent: 'arrayChoices',
  graph: 'arrayChoices',
  expression: 'matrixChoices',
  labeling: 'labelingChoices',
  genes: 'genesChoices',
  result: 'resultChoices',
});

/** The choice of a select that leaves it to the data; what it resolves to is said in its label. */
const AUTOMATIC_CHOICE = 'auto';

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
 * Give a select these options. The data a form reads is read again on every
 * change of it (a result landing, a price), so a select whose options are
 * the same keeps its elements: one a person has open, or is on with the
 * keyboard, stays as it is.
 *
 * @param {HTMLSelectElement} select
 * @param {HTMLOptionElement[]} options
 */
function setOptions(select, options) {
  const now = [...select.options];
  const same = now.length === options.length && now.every((option, at) => (
    option.value === options[at].value && option.textContent === options[at].textContent && option.disabled === options[at].disabled
  ));
  if (!same) select.replaceChildren(...options);
}

function labelBlock(entry, control) {
  // A label for a control that is not itself labelable (a segmented strip, a
  // chip row, a picker): the label names the group by aria-labelledby.
  const block = document.createElement('div');
  block.className = 'control-block';
  const row = document.createElement('div');
  row.className = 'field-label-row';
  const label = document.createElement('span');
  label.className = 'field-label';
  label.id = createDomId(`option-${entry.key}`);
  label.textContent = entry.label;
  const info = createInfoTip({ tip: entry.tip, label: `About ${entry.label.toLowerCase()}` });
  row.append(label, info.button);
  block.append(row, info.popover, control);
  if (!control.hasAttribute('aria-label')) control.setAttribute('aria-labelledby', label.id);
  return block;
}

/**
 * @param {object} options
 * @param {ReturnType<import('../../options/option-schema.js').defineOptions>} options.schema
 * @param {object} options.value - A valid options record
 * @param {object} [options.context] - What the data offers; passed to
 *   choices, `when`, `check`, a choice's `unusable` and data-dependent
 *   defaults. For `groups` options: `groupsFor(entry, record)` →
 *   `[{id, name, count, color}]` and `minCellsFor(entry, record)`; for
 *   `gene-sets`: `getGenes()` and `getMarkerSets()` and
 *   `getNotebookSets()`; for `variable`: `createVariableControl(entry,
 *   value, onChange)` → `{root, set, destroy?}`; for `cells`:
 *   `cellsChoices()` → `{pages: [name], fields: [key]}` and
 *   `categoriesOf(field)` → `[{id, name, count, color}]`. For each kind
 *   whose value names what the data holds, the call of `DATA_CHOICES`
 *   (`arrayChoices` for `latent` and `graph`, `matrixChoices`,
 *   `labelingChoices`, `genesChoices`, `resultChoices`), each
 *   `(entry, record)` → `{automatic, choices: [{value, label, unusable?}]}`:
 *   what the data offers, and the words of what leaving it to the data
 *   reads now ("Automatic: layers['counts']"). Optional: `resolvedChoice(entry,
 *   record)` → the choice a select's `auto` resolves to now, or null;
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
  let record = schema.normalize(value);
  let currentContext = context;
  const openGroups = new Set(view.groups ?? []);
  let moreOpen = view.more === true;
  const abort = new AbortController();

  const root = document.createElement('div');
  root.className = 'analysis-options-form';
  root.dataset.options = schema.id;
  const essentials = document.createElement('div');
  essentials.className = 'analysis-options-essentials';
  root.appendChild(essentials);

  /** @type {Map<string, {block: HTMLElement, set: (value: unknown) => void, refreshChoices?: () => void, destroy?: () => void}>} */
  const controls = new Map();

  const commit = (key, next) => {
    if (sameOptionValue(record[key], next)) return;
    const candidate = { ...record, [key]: next };
    const reason = schema.refuse(key, next, candidate, currentContext);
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
        const buttons = [...segmented.root.querySelectorAll('.segmented-btn')];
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
        return { block, set: v => { write(v); markInvalid(null); }, markInvalid, focus: () => input.focus() };
      }
      case 'boolean': {
        const toggle = createSwitch({ label: entry.label, checked: record[key], onChange: next => commit(key, next) });
        const info = createInfoTip({ tip: entry.tip, label: `About ${entry.label.toLowerCase()}` });
        return { block: createInfoRow(toggle.root, info), set: v => toggle.setChecked(v) };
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
      case 'graph':
      case 'expression':
      case 'labeling':
      case 'genes':
      case 'result': {
        // What the data holds, stored and computed alike; the first choice leaves it to the data and says what that
        // reads now. A value the data does not offer (a column removed since) is listed as held and marked missing.
        const call = DATA_CHOICES[entry.kind];
        const select = createSelect({ name: key, options: [{ value: '', label: '—' }] });
        const refreshChoices = () => {
          if (typeof currentContext[call] !== 'function') throw new TypeError(`Option "${key}" needs context.${call}`);
          const { automatic, choices } = currentContext[call](entry, record);
          const held = record[key] !== null && !choices.some(choice => choice.value === record[key]);
          markMissingChoice(select, held);
          setOptions(select, [
            optionElement('', automatic),
            ...choices.map(choice => optionElement(choice.value, choice.label, choice.unusable ?? null)),
            ...(held ? [optionElement(record[key], missingChoiceLabel(describeValue(entry, record[key])))] : []),
          ]);
          select.value = record[key] ?? '';
        };
        select.addEventListener('change', () => commit(key, select.value === '' ? null : select.value), { signal: abort.signal });
        const block = createField({ label: entry.label, control: select, tip: entry.tip, className: 'field-select' });
        refreshChoices();
        return { block, set: v => { select.value = v ?? ''; }, refreshChoices, focus: () => select.focus() };
      }
      case 'cells': {
        // One select says which cells; "Categories of…" opens the field and its categories under it.
        if (typeof currentContext.cellsChoices !== 'function' || typeof currentContext.categoriesOf !== 'function') {
          throw new TypeError(`Option "${key}" needs context.cellsChoices and context.categoriesOf`);
        }
        const CATEGORIES = 'categories';
        const which = createSelect({ name: key, options: [{ value: 'all', label: 'All open cells' }] });
        const field = createSelect({ name: `${key}-field`, options: [{ value: '', label: '—' }] });
        field.setAttribute('aria-label', `${entry.label}: field`);
        const fieldOf = value => (value !== null && typeof value === 'object' ? value.field : null);
        const valueOf = (name, ids) => ({ field: name, categories: ids });
        const picker = createGroupPicker({
          label: `${entry.label}: categories`,
          noun: 'categories',
          groups: [],
          value: { mode: 'all' },
          onChange: next => {
            const name = field.value;
            const groups = currentContext.categoriesOf(name);
            const ids = next.mode === 'all' ? groups.map(group => group.id) : next.ids;
            if (name !== '' && ids.length > 0) commit(key, valueOf(name, ids));
          },
        });
        const under = document.createElement('div');
        under.className = 'compute-cells-categories';
        under.append(field, picker.root);
        const option = (value, label) => {
          const element = document.createElement('option');
          element.value = value;
          element.textContent = label;
          return element;
        };
        const refreshChoices = () => {
          const { pages, fields } = currentContext.cellsChoices();
          const held = record[key];
          const page = typeof held === 'string' && held.startsWith('page:') ? held : null;
          which.replaceChildren(
            option('all', 'All open cells'), option('visible', 'Visible cells'),
            ...[...new Set([...pages.map(name => `page:${name}`), ...(page === null ? [] : [page])])].map(value => option(value, `Page: ${value.slice('page:'.length)}`)),
            ...(fields.length > 0 || fieldOf(held) !== null ? [option(CATEGORIES, 'Categories of…')] : []),
          );
          const name = fieldOf(held);
          which.value = name === null ? held : CATEGORIES;
          under.hidden = name === null;
          if (name === null) return;
          field.replaceChildren(...[...new Set([...fields, name])].map(each => option(each, each)));
          field.value = name;
          const groups = currentContext.categoriesOf(name);
          picker.setGroups(groups);
          // Every category is the picker's "all"; while they are still counted the value stands as it is.
          const chosen = held.categories.filter(id => groups.length === 0 || groups.some(group => group.id === id));
          picker.setValue(groups.length > 0 && chosen.length === groups.length ? { mode: 'all' } : { mode: 'subset', ids: chosen });
        };
        const chooseField = name => {
          const groups = currentContext.categoriesOf(name);
          if (groups.length > 0) commit(key, valueOf(name, groups.map(group => group.id)));
          else {
            // Its categories are being counted: shown now, the value follows once they are (`refreshChoices`).
            pendingField = name;
            under.hidden = false;
            field.replaceChildren(...[...new Set([...currentContext.cellsChoices().fields, name])].map(each => option(each, each)));
            field.value = name;
            picker.setGroups([]);
          }
        };
        let pendingField = null;
        which.addEventListener('change', () => {
          pendingField = null;
          if (which.value !== CATEGORIES) commit(key, which.value);
          else chooseField(currentContext.cellsChoices().fields[0]);
        }, { signal: abort.signal });
        field.addEventListener('change', () => chooseField(field.value), { signal: abort.signal });
        const block = createField({ label: entry.label, control: which, tip: entry.tip, className: 'field-select' });
        block.append(under);
        refreshChoices();
        return {
          block,
          set: () => refreshChoices(),
          refreshChoices: () => {
            // A field chosen while its categories were counted takes them all once they are known.
            if (pendingField !== null && currentContext.categoriesOf(pendingField).length > 0) {
              const name = pendingField;
              pendingField = null;
              record = { ...record, [key]: valueOf(name, currentContext.categoriesOf(name).map(group => group.id)) };
              onChange?.(structuredClone(record), key);
            }
            if (pendingField === null) refreshChoices();
          },
          focus: () => which.focus(),
          destroy: () => picker.destroy(),
        };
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
          const button = event.target.closest?.('.analysis-flag');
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
        const picker = createGroupPicker({
          label: entry.label,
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
          block: labelBlock(entry, picker.root),
          set: v => picker.setValue(v),
          refreshChoices,
          destroy: () => picker.destroy(),
        };
      }
      case 'gene-sets': {
        if (typeof currentContext.getGenes !== 'function') throw new TypeError(`Option "${key}" needs context.getGenes`);
        const editor = createGeneSetEditor({
          value: record[key],
          getGenes: () => currentContext.getGenes(),
          getIdentities: typeof currentContext.getGeneIdentities === 'function' ? () => currentContext.getGeneIdentities() : null,
          getMarkerSets: typeof currentContext.getMarkerSets === 'function' ? () => currentContext.getMarkerSets() : null,
          getNotebookSets: typeof currentContext.getNotebookSets === 'function' ? () => currentContext.getNotebookSets() : null,
          onChange: next => commit(key, next),
        });
        return {
          block: labelBlock(entry, editor.root),
          set: v => editor.setValue(v),
          refreshChoices: () => editor.refresh(),
          destroy: () => editor.destroy(),
        };
      }
      case 'variable': {
        if (typeof currentContext.createVariableControl !== 'function') {
          throw new TypeError(`Option "${key}" needs context.createVariableControl`);
        }
        const control = currentContext.createVariableControl(entry, record[key], next => commit(key, next));
        return {
          block: control.root,
          set: v => control.set(v),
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
      const essentialKeys = new Set(schema.group('essentials').map(entry => entry.key));
      for (const entry of schema.entries) {
        if (!essentialKeys.has(entry.key)) record = { ...record, [entry.key]: defaults[entry.key] };
      }
      reconcileDependents(null);
      for (const [key, control] of controls) control.set(record[key]);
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
      record = schema.normalize(next);
      for (const [key, control] of controls) control.set(record[key]);
      refresh();
    },
    /** The data changed (a dataset, a field's categories, the genes). */
    setContext(next) {
      currentContext = next;
      reconcileDependents(null);
      for (const [key, control] of controls) control.set(record[key]);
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

