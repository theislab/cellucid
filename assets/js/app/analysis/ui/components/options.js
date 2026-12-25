/**
 * Plot Options Rendering
 *
 * UI component for rendering plot-specific options panel
 * based on the current plot type's option schema. What is written on a plot
 * (its title, its axes' names and ends) stands in a fold of its own after the
 * options of how it is drawn.
 */

import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { createDecimalInput, createDisclosure, createField, readDecimalInput, writeDecimalInput } from '../../../ui/components/controls.js';
import { acceptField, refuseEntry } from '../../../ui/core/focus-field.js';
import { UNREAD_NUMBER } from '../../../../utils/format-units.js';
import { createDomId } from '../../../utils/dom-id.js';
import { ContractError } from '../../../../utils/errors.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { hasSamples, pairsOffered } from '../../plots/sample-brackets.js';
import { isSamePair } from '../../stats/sample-comparisons.js';
import { isListOfPairs } from '../../core/analysis-types.js';
import { createGroupPicker } from './group-picker.js';

/**
 * Digits a readout needs to show every value a step can reach.
 * @param {number} step
 * @returns {number}
 */
function stepDigits(step) {
  const text = String(step);
  const exponent = text.match(/e-(\d+)$/);
  if (exponent) return Math.min(6, Number(exponent[1]));
  const fraction = text.split('.')[1];
  return fraction === undefined ? 0 : Math.min(6, fraction.length);
}

/**
 * A field label bound to the control it names.
 * @param {string} text
 * @param {string} controlId
 * @returns {HTMLLabelElement}
 */
function createOptionLabel(text, controlId) {
  const label = document.createElement('label');
  label.textContent = text;
  label.htmlFor = controlId;
  return label;
}

/** What an empty box says: the plot has its own. */
const AUTOMATIC = 'Automatic';

/** The fold the options of a `group` stand in. */
const FOLDS = Object.freeze({
  names: Object.freeze({ title: 'Title and axes', tip: 'plot-names', className: 'plot-names' }),
});

// =============================================================================
// PLOT OPTIONS RENDERING
// =============================================================================


/**
 * Ensure a stable, unique ID prefix for plot option inputs within a container.
 * This prevents duplicate IDs when multiple modals/windows are open.
 * @param {HTMLElement} container
 * @param {string|undefined|null} providedPrefix
 * @returns {string}
 */
function getOrCreatePlotOptionsIdPrefix(container, providedPrefix) {
  if (providedPrefix !== undefined && providedPrefix !== null) {
    if (
      typeof providedPrefix !== 'string' ||
      providedPrefix.length === 0 ||
      providedPrefix.trim() !== providedPrefix
    ) {
      throw new ContractError('plot-options-id-prefix', 'Plot options idPrefix must be exact non-empty text');
    }
    container.dataset.plotOptionsIdPrefix = providedPrefix;
    return providedPrefix;
  }

  const existing = container.dataset.plotOptionsIdPrefix;
  if (existing !== undefined) {
    if (existing.length === 0) {
      throw new ContractError('plot-options-id-prefix', 'Stored plot options idPrefix must be non-empty');
    }
    return existing;
  }

  // Minted by the page's one id generator, so ids made from it are known as this page's own.
  const next = createDomId('plotopts');
  container.dataset.plotOptionsIdPrefix = next;
  return next;
}

/**
 * The control of one plot option: its row in the panel, and what shows
 * another value in it. A value the option does not take is refused.
 *
 * @typedef {{def: object, row: HTMLElement, show: (value: unknown) => void, offer?: (pageData: unknown) => void}} PlotOptionControl
 *   `offer`: of a control whose choices are the drawn data's, or that some data has no use for
 */

/** Why an option that `needs` samples is off where the values drawn are of cells. */
const NEEDS_SAMPLES = 'Choose a field under Samples: brackets compare samples. Of thousands of single cells, nearly every pair differs.';

/** What a pair is called in the list and on its button. */
const pairName = ([a, b]) => `${a} – ${b}`;

/** The list of the pairs a plot has, with those chosen checked; a pair chosen that the plot has no more is said as missing. */
function pairsControl({ key, label, onChoice }) {
  let offered = [];
  let chosen = [];
  const row = document.createElement('div');
  row.className = 'control-block';
  const heading = document.createElement('label');
  heading.id = createDomId('plot-pairs');
  heading.textContent = label;
  const picker = createGroupPicker({
    label, labelId: heading.id, noun: 'pairs', asList: true, groups: [], value: { mode: 'subset', ids: [] },
    onChange: ({ ids }) => onChoice([...offered, ...chosen].filter((pair, at, all) => ids.includes(pairName(pair)) && all.findIndex(other => isSamePair(other, pair)) === at)),
  });
  row.append(heading, picker.root);
  const draw = () => {
    /** As the plot names it, whichever of the two was named first. */
    const named = chosen.map(pair => offered.find(other => isSamePair(other, pair)) ?? pair);
    const gone = named.filter(pair => !offered.includes(pair)).map(pairName);
    picker.setGroups(offered.map(pair => ({ id: pairName(pair), name: pairName(pair) })), null, gone);
    picker.setValue({ mode: 'subset', ids: named.map(pairName) }, gone);
  };
  return {
    row,
    show(value) {
      if (!isListOfPairs(value)) throw new ContractError('plot-option-value-type', `Pairs option ${key} must be a list of pairs of names`);
      chosen = value;
      draw();
    },
    offer(pageData) {
      offered = pairsOffered(pageData);
      draw();
    },
  };
}

/** A select over the choices an option declares; gives what shows one of them. */
function selectControl({ key, def, input, onChoice }) {
  const optionDefinitions = Object.hasOwn(def, 'options') ? def.options : undefined;
  if (!Array.isArray(optionDefinitions) || optionDefinitions.length === 0) {
    throw new ContractError('plot-option-choices', `Select option ${key} requires a non-empty options array`);
  }
  const choices = optionDefinitions.map(opt => {
    const label = opt !== null && typeof opt === 'object' && Object.hasOwn(opt, 'label') ? opt.label : undefined;
    if (typeof label !== 'string' || label.length === 0) {
      throw new ContractError('plot-option-choice', `Select option ${key} contains an invalid choice`);
    }
    return { label, value: Object.hasOwn(opt, 'value') ? opt.value : undefined };
  });
  for (const [index, choice] of choices.entries()) {
    const option = document.createElement('option');
    option.value = `${index}`;
    option.textContent = choice.label;
    input.appendChild(option);
  }
  onChoice(input, () => {
    const choice = choices[input.selectedIndex];
    if (!choice) {
      throw Object.assign(new RangeError(`Select option ${key} has no selected schema value`), { code: 'plot-option-value-not-a-choice' });
    }
    return choice.value;
  });
  return value => {
    const index = choices.findIndex(choice => Object.is(choice.value, value));
    if (index < 0) {
      throw Object.assign(new RangeError(`Select option ${key} does not define its current value`), { code: 'plot-option-value-not-a-choice' });
    }
    input.selectedIndex = index;
  };
}

/** The limits a numeric option declares: finite, in order, with a positive step. */
function numericLimits(key, def) {
  const [min, max, step] = ['min', 'max', 'step'].map(name => (Object.hasOwn(def, name) ? def[name] : undefined));
  if (![min, max, step].every(Number.isFinite) || min >= max || step <= 0) {
    throw Object.assign(new RangeError(`Numeric option ${key} requires finite min < max and a positive step`), { code: 'plot-option-range' });
  }
  return { min, max, step };
}

/**
 * Build the control of the option `key`.
 *
 * @param {{key: string, def: object, inputId: string, onEdit: () => void, onChange: (key: string, value: unknown) => void}} option
 *   `onEdit`: a person changed what the control shows, whatever comes of it
 * @returns {PlotOptionControl} Showing nothing yet
 */
function createPlotOption({ key, def, inputId, onEdit, onChange }) {
  if (!def || typeof def !== 'object') {
    throw new ContractError('plot-option-definition', `Plot option ${key} must be an object`);
  }
  const type = Object.hasOwn(def, 'type') ? def.type : undefined;
  const labelText = Object.hasOwn(def, 'label') ? def.label : undefined;
  if (typeof labelText !== 'string' || labelText.length === 0) {
    throw new ContractError('plot-option-label', `Plot option ${key} must define a non-empty label`);
  }
  const onChoice = (input, read) => input.addEventListener('change', () => {
    onEdit();
    onChange(key, read());
  });
  const row = document.createElement('div');
  row.className = 'control-block';

  switch (type) {
    case 'select': {
      const input = document.createElement('select');
      input.className = 'obs-select';
      input.id = inputId;
      const show = selectControl({ key, def, input, onChoice });
      return {
        def, row: createField({ label: labelText, control: input, tip: def.tip }), show,
        ...(def.needs === 'samples' ? { offer: pageData => setControlAvailability(input, hasSamples(pageData) ? null : NEEDS_SAMPLES) } : {}),
      };
    }

    case 'pairs':
      return { def, ...pairsControl({ key, label: labelText, onChoice: value => { onEdit(); onChange(key, value); } }) };

    case 'checkbox': {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.id = inputId;
      onChoice(input, () => input.checked);
      // The option text is the checkbox's own label, wrapping it.
      const checkLabel = document.createElement('label');
      checkLabel.className = 'checkbox-inline';
      checkLabel.htmlFor = input.id;
      checkLabel.appendChild(input);
      checkLabel.appendChild(document.createTextNode(labelText));
      row.appendChild(checkLabel);
      return {
        def,
        row,
        show(value) {
          if (typeof value !== 'boolean') throw new ContractError('plot-option-value-type', `Checkbox option ${key} must be boolean`);
          input.checked = value;
        },
      };
    }

    case 'range':
    case 'number': {
      const { min, max, step } = numericLimits(key, def);
      const takes = value => Number.isFinite(value) && value >= min && value <= max;
      // A number with a fractional step is typed in a decimal box, read
      // the same in every locale (`createDecimalInput`).
      const decimal = type === 'number' && !Number.isInteger(step);
      const input = decimal ? createDecimalInput({ id: inputId }) : document.createElement('input');
      if (!decimal) {
        input.type = type;
        input.className = type === 'range' ? '' : 'obs-select';
        input.id = inputId;
        input.min = `${min}`;
        input.max = `${max}`;
        input.step = `${step}`;
      }
      onChoice(input, () => {
        const next = decimal ? readDecimalInput(input, { reaches: Math.max(-min, max) }) : input.valueAsNumber;
        if (!takes(next)) {
          throw Object.assign(new RangeError(`Numeric option ${key} produced an out-of-range value`), { code: 'plot-option-value-out-of-range' });
        }
        return next;
      });
      row.appendChild(createOptionLabel(labelText, inputId));
      let readout = null;
      if (type === 'range') {
        // A range shows its value beside the track, at the precision its
        // step can reach; the drag only updates the readout, the release
        // commits.
        const digits = stepDigits(step);
        const valueDisplay = document.createElement('span');
        valueDisplay.className = 'slider-value';
        readout = value => { valueDisplay.textContent = formatDecimal(value, digits); };
        input.addEventListener('input', () => readout(input.valueAsNumber));
        const rangeRow = document.createElement('div');
        rangeRow.className = 'slider-row';
        rangeRow.appendChild(input);
        rangeRow.appendChild(valueDisplay);
        row.appendChild(rangeRow);
      } else {
        row.appendChild(input);
      }
      return {
        def,
        row,
        show(value) {
          if (!takes(value)) {
            throw Object.assign(new RangeError(`Numeric option ${key} value must be within its declared range`), { code: 'plot-option-value-out-of-range' });
          }
          if (decimal) writeDecimalInput(input, value);
          else input.valueAsNumber = value;
          readout?.(value);
        },
      };
    }

    case 'limit': {
      // An end of an axis: a number, or nothing for the plot's own. What reads as neither stands in the box, refused.
      const input = createDecimalInput({ id: inputId, placeholder: AUTOMATIC });
      input.addEventListener('change', () => {
        const next = input.value.trim() === '' ? null : readDecimalInput(input);
        if (Number.isNaN(next)) {
          refuseEntry(input, `${labelText} ${UNREAD_NUMBER}`);
          return;
        }
        acceptField(input);
        onEdit();
        onChange(key, next);
      });
      row.classList.add('plot-axis-end');
      row.append(createOptionLabel(labelText, inputId), input);
      return {
        def,
        row,
        show(value) {
          acceptField(input);
          writeDecimalInput(input, value);
        },
      };
    }

    case 'text': {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'obs-select';
      input.id = inputId;
      input.placeholder = AUTOMATIC;
      onChoice(input, () => input.value);
      row.appendChild(createOptionLabel(labelText, inputId));
      row.appendChild(input);
      return {
        def,
        row,
        show(value) {
          if (typeof value !== 'string') throw new ContractError('plot-option-value-type', `Text option ${key} must be a string`);
          input.value = value;
        },
      };
    }

    default:
      throw Object.assign(new RangeError(`Unknown plot option type for ${key}: ${String(type)}`), { code: 'plot-option-type-unknown' });
  }
}

/** What a control shows once a person changed it, until it is shown a value again: the change may be refused. */
const EDITED = Symbol('edited');

/**
 * What each panel shows: its plot type, the controls by option with the value
 * each shows, and the folds some stand in, by group.
 *
 * @type {WeakMap<HTMLElement, {plotTypeId: string, onChange: Function, controls: Map<string, PlotOptionControl & {shows: unknown}>,
 *   folds: Map<string, ReturnType<typeof createDisclosure>>}>}
 */
const panels = new WeakMap();

/** Take the plot options out of `container`, which may hold something else too. */
export function clearPlotOptions(container) {
  const { controls, folds } = panels.get(container) ?? { controls: new Map(), folds: new Map() };
  for (const { row } of controls.values()) row.remove();
  for (const { root } of folds.values()) root.remove();
  panels.delete(container);
}

/**
 * Show the options of a plot type in a panel, those its other options offer
 * now (`showWhen`). Shown again for the same plot type, a control that is
 * still offered stays the one it was, with its focus and what is being typed
 * in it: every change shows the panel again, and a person who moves a slider
 * by its keys is on it still.
 *
 * @param {HTMLElement} container - Options container
 * @param {string} plotTypeId - Current plot type ID
 * @param {Object} currentOptions - Current option values
 * @param {Function} onChange - Callback when option changes
 * @param {{ idPrefix?: string, pageData?: unknown }} [renderOptions] - `pageData`: what the plot shown is drawn of
 */
export function renderPlotOptions(container, plotTypeId, currentOptions = {}, onChange, renderOptions = {}) {
  if (!container || typeof container.appendChild !== 'function' || !container.dataset) {
    throw new ContractError('plot-options-container', 'Plot options container must be an HTML element');
  }
  if (typeof plotTypeId !== 'string' || plotTypeId.length === 0) {
    throw new ContractError('plot-options-plot-type', 'Plot type ID must be a non-empty string');
  }
  if (!currentOptions || typeof currentOptions !== 'object' || Array.isArray(currentOptions)) {
    throw new ContractError('plot-options-record', 'Current plot options must be an object');
  }
  if (typeof onChange !== 'function') {
    throw new ContractError('plot-options-on-change', 'Plot options onChange callback is required');
  }
  if (!renderOptions || typeof renderOptions !== 'object' || Array.isArray(renderOptions)) {
    throw new ContractError('plot-options-record', 'Plot render options must be an object');
  }
  if (panels.get(container)?.plotTypeId !== plotTypeId) clearPlotOptions(container);
  const idPrefix = getOrCreatePlotOptionsIdPrefix(container, renderOptions.idPrefix);

  const plotType = PlotRegistry.get(plotTypeId);
  if (!plotType) {
    throw Object.assign(new RangeError(`Unknown plot type: ${plotTypeId}`), { code: 'analysis-plot-type-unknown' });
  }
  const optionSchema = Object.hasOwn(plotType, 'optionSchema')
    ? plotType.optionSchema
    : undefined;
  if (
    optionSchema === null ||
    typeof optionSchema !== 'object' ||
    Array.isArray(optionSchema)
  ) {
    throw new ContractError('plot-option-schema',
      `Plot type ${plotTypeId} optionSchema must be a non-null, non-array object`
    );
  }
  const defaultOptions = Object.hasOwn(plotType, 'defaultOptions')
    ? plotType.defaultOptions
    : undefined;
  if (
    defaultOptions === null ||
    typeof defaultOptions !== 'object' ||
    Array.isArray(defaultOptions)
  ) {
    throw new ContractError('plot-default-options',
      `Plot type ${plotTypeId} defaultOptions must be a non-null, non-array object`
    );
  }
  const panel = panels.get(container) ?? { plotTypeId, onChange, controls: new Map(), folds: new Map() };
  panel.onChange = onChange;
  panels.set(container, panel);
  const { controls } = panel;
  const visible = PlotRegistry.getVisibleOptions(plotTypeId, currentOptions);
  for (const [key, { def, row }] of controls) {
    if (Object.hasOwn(visible, key) && visible[key] === def) continue;
    row.remove();
    controls.delete(key);
  }
  for (const [key, def] of Object.entries(visible)) {
    const value = (Object.hasOwn(currentOptions, key) ? currentOptions[key] : undefined)
      ?? (Object.hasOwn(defaultOptions, key) ? defaultOptions[key] : undefined);
    const kept = controls.get(key);
    kept?.offer?.(renderOptions.pageData);
    if (kept !== undefined && Object.is(kept.shows, value)) continue;
    const control = kept ?? {
      ...createPlotOption({
        key,
        def,
        inputId: `${idPrefix}-analysis-opt-${key}`,
        onEdit: () => { control.shows = EDITED; },
        onChange: (option, next) => panel.onChange(option, next),
      }),
      shows: EDITED,
    };
    control.show(value);
    if (kept === undefined) control.offer?.(renderOptions.pageData);
    control.shows = value;
    controls.set(key, control);
  }
  // In the schema's order; a row that stays is never moved, which would take its focus.
  const inOrder = (host, rows) => {
    let next = null;
    for (const row of rows.reverse()) {
      if (row.parentNode !== host) host.insertBefore(row, next);
      next = row;
    }
  };
  const rowsOf = group => Object.keys(visible).map(key => controls.get(key)).filter(({ def }) => def.group === group).map(({ row }) => row);
  const groups = Object.keys(FOLDS).filter(group => rowsOf(group).length > 0);
  for (const group of groups) {
    if (!panel.folds.has(group)) {
      // At the foot of a column that scrolls: opened, what it holds comes into view.
      const fold = createDisclosure({ ...FOLDS[group], onToggle: open => { if (open) fold.root.scrollIntoView({ block: 'nearest' }); } });
      panel.folds.set(group, fold);
    }
    inOrder(panel.folds.get(group).content, rowsOf(group));
  }
  inOrder(container, [...rowsOf(undefined), ...groups.map(group => panel.folds.get(group).root)]);
}
