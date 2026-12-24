/**
 * @fileoverview The one control kit for the sidebar, its floating panels and
 * the analysis windows.
 *
 * Static markup in `index.html` and every JavaScript builder produce the same
 * elements and classes, so a control looks, reads and behaves the same
 * wherever it is drawn. The standard these builders implement is written down
 * in `assets/css/README.md` ("Sidebar control standard"); the classes they set
 * are styled only in `assets/css/components/_controls.css` and `_buttons.css`.
 *
 * Every builder returns plain DOM and wires at most the listener the caller
 * passes in. Visibility is always the `hidden` attribute, never an inline
 * `display`, and every disclosure owns its `aria-expanded`/`aria-controls`.
 *
 * @module ui/components/controls
 */

import { setControlAvailability } from '../../utils/control-availability.js';
import { defineControlReadout } from '../../utils/control-readout.js';
import { runBeforeNextFrame } from '../../../rendering/frame-phases.js';
import { createDomId } from '../../utils/dom-id.js';
import { renderInfoTip } from './info-tips.js';
import { parseDecimalText } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { fitNames } from './name-list.js';
import { shapedText } from './shape.js';
import { webLink, writeText } from '../../utils/dom-utils.js';
import { ContractError } from '../../../utils/errors.js';

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new ContractError('control-text', `${label} must be exact non-empty text`);
  }
  return value;
}

function requireLabelText(value) {
  requireText(value, 'Control label');
  // Labels sit above their control, so they never end in a colon.
  if (value.endsWith(':')) {
    throw new ContractError('control-label-colon', `Control label "${value}" must not end with a colon`);
  }
  return value;
}

function optionalFunction(value, label) {
  if (value !== undefined && value !== null && typeof value !== 'function') {
    throw new ContractError('control-function', `${label} must be a function`);
  }
  return typeof value === 'function' ? value : null;
}

function idPrefix(text) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const named = /^[a-z]/.test(slug) ? slug : slug === '' ? 'control' : `control-${slug}`;
  return named.slice(0, 32).replace(/-+$/, '');
}

/**
 * A field: its label above the control it names. The label is a real
 * `<label for>`, so clicking it focuses the control and the control is
 * announced by its visible name. A field that needs explaining names a tip:
 * the explanation lives in the (i) beside the label, never in a help line.
 *
 * @param {object} options
 * @param {string} options.label - Visible label, sentence case, no colon.
 * @param {HTMLElement} options.control - The input, select or textarea.
 * @param {string} [options.tip] - Registry key of the field's (i) tip.
 * @param {HTMLElement} [options.mark] - The control's mark (`control-mark.js`), on the label's line.
 * @param {string} [options.className] - Extra class for the block.
 * @returns {HTMLDivElement}
 */
export function createField({ label, control, tip, mark, className }) {
  requireLabelText(label);
  if (!(control instanceof HTMLElement)) {
    throw new ContractError('field-control-missing', 'A field requires its control element');
  }
  const block = document.createElement('div');
  block.className = className ? `control-block ${className}` : 'control-block';
  if (!control.id) control.id = createDomId(idPrefix(label));
  const labelEl = document.createElement('label');
  labelEl.htmlFor = control.id;
  labelEl.textContent = label;
  if (tip === undefined && mark === undefined) {
    block.appendChild(labelEl);
  } else {
    const info = tip === undefined ? null : createInfoTip({ tip, label: `About ${lowerFirst(label)}` });
    const row = document.createElement('div');
    row.className = 'field-label-row';
    row.append(labelEl, ...(info === null ? [] : [info.button]), ...(mark === undefined ? [] : [mark]));
    block.append(row, ...(info === null ? [] : [info.popover]));
  }
  block.appendChild(control);
  return block;
}

/**
 * A native select with the standard box style.
 *
 * @param {object} options
 * @param {Array<{value: string, label: string, selected?: boolean}>} options.options
 * @param {string} [options.name]
 * @param {string} [options.id]
 * @param {(value: string) => void} [options.onChange]
 * @returns {HTMLSelectElement}
 */
export function createSelect({ options, name, id, onChange }) {
  if (!Array.isArray(options)) throw new ContractError('select-options-missing', 'A select requires its options');
  const select = document.createElement('select');
  select.className = 'obs-select';
  if (name !== undefined) select.name = requireText(name, 'Select name');
  if (id !== undefined) select.id = requireText(id, 'Select id');
  for (const entry of options) {
    const option = document.createElement('option');
    option.value = String(entry.value);
    option.textContent = requireText(entry.label, 'Option label');
    if (entry.selected === true) option.selected = true;
    select.appendChild(option);
  }
  const handler = optionalFunction(onChange, 'Select change handler');
  if (handler) select.addEventListener('change', () => handler(select.value));
  return select;
}

/**
 * Coalesce a stream of calls to one per animation frame, always with the
 * latest arguments. A slider fires `input` for every pixel the thumb moves —
 * several times per frame on a fast pointer — and nothing it drives can show
 * more than one value per frame.
 *
 * The call runs at the top of the next frame, before the viewer draws it
 * (`rendering/frame-phases.js`), so the value is on screen that same frame;
 * a plain animation frame would run after the viewer and show it a frame late.
 *
 * @template {unknown[]} A
 * @param {(...args: A) => void} fn
 * @returns {((...args: A) => void) & { flush: () => void, cancel: () => void }}
 */
export function coalesceToFrame(fn) {
  if (typeof fn !== 'function') throw new ContractError('coalesce-function', 'coalesceToFrame requires a function');
  let cancelFrame = null;
  let pending = null;
  const run = () => {
    cancelFrame = null;
    const args = pending;
    pending = null;
    if (args !== null) fn(...args);
  };
  const scheduled = (...args) => {
    pending = args;
    if (cancelFrame === null) cancelFrame = runBeforeNextFrame(run);
  };
  scheduled.flush = () => {
    if (cancelFrame !== null) cancelFrame();
    run();
  };
  scheduled.cancel = () => {
    if (cancelFrame !== null) cancelFrame();
    cancelFrame = null;
    pending = null;
  };
  return scheduled;
}

/**
 * A labeled range slider with its value readout.
 *
 * `onInput` runs at most once per frame while the thumb moves (see
 * {@link coalesceToFrame}); `onCommit` runs once when the user lets go. The
 * readout is an `<output for>` updated in the same frame, so it never lags
 * behind or runs ahead of what the slider drives. `flush()` runs the move no
 * frame has run yet now: an owner that ends a drag on an event of its own
 * (the window's `pointerup`, which comes before the slider's `change`) calls
 * it first, so the end sees the thumb's last position.
 *
 * @param {object} options
 * @param {string} options.label
 * @param {number} options.min
 * @param {number} options.max
 * @param {number} options.step
 * @param {number} options.value
 * @param {(value: number) => string} options.format - Readout text.
 * @param {(value: number) => void} [options.onInput]
 * @param {(value: number) => void} [options.onCommit]
 * @param {string} [options.id]
 * @returns {{ root: HTMLDivElement, input: HTMLInputElement, readout: HTMLOutputElement, setValue: (value: number) => void, flush: () => void }}
 */
export function createSliderField({
  label,
  min,
  max,
  step,
  value,
  format,
  onInput,
  onCommit,
  id
}) {
  requireLabelText(label);
  for (const [name, number] of [['min', min], ['max', max], ['step', step], ['value', value]]) {
    if (typeof number !== 'number' || !Number.isFinite(number)) {
      throw new ContractError('slider-number', `Slider ${name} must be a finite number`);
    }
  }
  if (typeof format !== 'function') throw new ContractError('slider-format-missing', 'A slider requires a readout format');
  const inputHandler = optionalFunction(onInput, 'Slider input handler');
  const commitHandler = optionalFunction(onCommit, 'Slider commit handler');

  const input = document.createElement('input');
  input.type = 'range';
  input.id = id === undefined ? createDomId(idPrefix(label)) : requireText(id, 'Slider id');
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);

  const readout = document.createElement('output');
  readout.className = 'slider-value';
  readout.setAttribute('for', input.id);

  const labelEl = document.createElement('label');
  labelEl.htmlFor = input.id;
  labelEl.textContent = label;

  const row = document.createElement('div');
  row.className = 'slider-row';
  row.appendChild(input);
  row.appendChild(readout);

  const root = document.createElement('div');
  root.className = 'control-block';
  root.appendChild(labelEl);
  root.appendChild(row);

  const read = () => Number(input.value);
  // Its readout of any position, for the history as for the row (`app/utils/control-readout.js`).
  const readoutOf = defineControlReadout(input, value => format(Number(value)));
  const paint = () => {
    readout.textContent = readoutOf(input.value);
    input.setAttribute('aria-valuetext', readout.textContent);
  };
  const frame = coalesceToFrame(() => {
    paint();
    inputHandler?.(read());
  });
  input.addEventListener('input', () => frame());
  input.addEventListener('change', () => {
    frame.flush();
    commitHandler?.(read());
  });
  paint();

  return {
    root,
    input,
    readout,
    setValue(next) {
      input.value = String(next);
      frame.cancel();
      paint();
    },
    flush: () => frame.flush()
  };
}

/**
 * A box a person types a decimal number into, read the same in every locale:
 * a text field with the decimal keypad (`inputmode="decimal"`), never
 * `<input type="number">`. A number box of a page marked English refuses a
 * typed decimal comma in Firefox ("12,5" reads as empty), and Chromium shows
 * it in the system's locale, so a value the page wrote can read back wrong.
 * The text is read by `parseDecimalText` (a point or a comma,
 * `readDecimalInput`) and always written with a point (`writeDecimalInput`).
 * Static markup uses the same attributes (`index.html`: `type="text"
 * inputmode="decimal" autocomplete="off" spellcheck="false"`). A whole
 * number box stays `type="number"` with an integer `step`.
 *
 * @param {{id?: string, className?: string, value?: number|null, placeholder?: string, title?: string, ariaLabel?: string}} [options]
 * @returns {HTMLInputElement}
 */
export function createDecimalInput({ id, className = 'obs-select', value = null, placeholder, title, ariaLabel } = {}) {
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.className = className;
  if (id !== undefined) input.id = requireText(id, 'Decimal box id');
  if (placeholder !== undefined) input.placeholder = placeholder;
  if (title !== undefined) input.title = title;
  if (ariaLabel !== undefined) input.setAttribute('aria-label', requireText(ariaLabel, 'Decimal box label'));
  writeDecimalInput(input, value);
  return input;
}

/**
 * The number a decimal box holds (`createDecimalInput`), typed with a point
 * or a comma; NaN when it holds none (empty included). A box whose values
 * have a largest size says it (`reaches`), so thousands typed with a comma are
 * told from a decimal comma (`parseDecimalText`).
 *
 * @param {HTMLInputElement} input
 * @param {{reaches?: number}} [options]
 * @returns {number}
 */
export function readDecimalInput(input, options) {
  return parseDecimalText(input.value, options);
}

/**
 * The number a whole-number box (`type="number"`) holds: null when it is
 * empty, NaN when it holds text the engine does not read as a number
 * ("10,000" in Firefox). Its `value` is empty in both, so a box that means
 * "automatic" or "no limit" when empty would take the second for the first.
 *
 * @param {HTMLInputElement} input
 * @returns {number|null}
 */
export function readWholeInput(input) {
  if (input.validity.badInput) return NaN;
  return input.value.trim() === '' ? null : Number(input.value);
}

/**
 * Call `entered` each time a whole-number box was given something: on its `change`, and as it is left after an edit
 * that told none. Firefox keeps the box's `value` empty while it holds text it does not read as a number, so such text
 * typed into an empty box, and taken out of it again, is no change to it.
 *
 * @param {HTMLInputElement} input
 * @param {() => void} entered
 * @param {{signal: AbortSignal}} options
 */
export function onWholeEntered(input, entered, options) {
  let edited = false;
  input.addEventListener('input', () => { edited = true; }, options);
  input.addEventListener('change', () => {
    edited = false;
    entered();
  }, options);
  input.addEventListener('blur', () => {
    if (!edited) return;
    edited = false;
    entered();
  }, options);
}

/**
 * Show `value` in a decimal box, with a point (empty for null).
 *
 * @param {HTMLInputElement} input
 * @param {number|null} value
 */
export function writeDecimalInput(input, value) {
  if (value !== null && !Number.isFinite(value)) throw new ContractError('decimal-box-number', 'A decimal box shows a finite number or nothing.');
  input.value = value === null ? '' : String(value);
}

/**
 * A checkbox and its option text. The label wraps the input, so the whole row
 * is the target and the input is named by the visible text.
 *
 * @param {object} options
 * @param {string} options.label - Option text, sentence case.
 * @param {boolean} [options.checked=false]
 * @param {string} [options.name]
 * @param {string} [options.id]
 * @param {(checked: boolean) => void} [options.onChange]
 * @returns {{ root: HTMLLabelElement, input: HTMLInputElement }}
 */
export function createCheckbox({ label, checked = false, name, id, onChange }) {
  requireLabelText(label);
  if (typeof checked !== 'boolean') throw new ContractError('checkbox-flag', 'Checkbox state must be boolean');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = id === undefined ? createDomId(idPrefix(label)) : requireText(id, 'Checkbox id');
  if (name !== undefined) input.name = requireText(name, 'Checkbox name');
  input.checked = checked;
  const root = document.createElement('label');
  root.className = 'checkbox-inline';
  root.htmlFor = input.id;
  root.appendChild(input);
  root.appendChild(document.createTextNode(label));
  const handler = optionalFunction(onChange, 'Checkbox change handler');
  if (handler) input.addEventListener('change', () => handler(input.checked));
  return { root, input };
}

/**
 * An on/off switch: a `role="switch"` button whose visible label is its name.
 * Use it for a setting that takes effect immediately; a checkbox is for an
 * option that is read when something else runs.
 *
 * @param {object} options
 * @param {string} options.label
 * @param {boolean} [options.checked=false]
 * @param {(checked: boolean) => void} [options.onChange]
 * @returns {{ root: HTMLButtonElement, setChecked: (checked: boolean) => void, setLabel: (label: string) => void }}
 */
export function createSwitch({ label, checked = false, onChange }) {
  requireLabelText(label);
  const root = document.createElement('button');
  root.type = 'button';
  root.className = 'switch';
  root.setAttribute('role', 'switch');
  const track = document.createElement('span');
  track.className = 'switch-track';
  track.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'switch-label';
  text.textContent = label;
  root.appendChild(track);
  root.appendChild(text);
  const setChecked = next => {
    if (typeof next !== 'boolean') throw new ContractError('switch-flag', 'Switch state must be boolean');
    // Set again to what it shows, nothing on the page changes (a legend updated in place).
    if (root.getAttribute('aria-checked') !== String(next)) root.setAttribute('aria-checked', String(next));
  };
  setChecked(checked);
  const handler = optionalFunction(onChange, 'Switch change handler');
  root.addEventListener('click', () => {
    const next = root.getAttribute('aria-checked') !== 'true';
    setChecked(next);
    handler?.(next);
  });
  /** The label again: a switch the data turns off says why beside its name. */
  const setLabel = next => {
    requireLabelText(next);
    text.textContent = next;
  };
  return { root, setChecked, setLabel };
}

/** The button variants and their classes (`components/_buttons.css`). */
const BUTTON_VARIANT_CLASSES = Object.freeze({
  primary: 'btn-primary',
  secondary: null,
  quiet: 'btn-quiet',
  'quiet-primary': 'btn-quiet btn-quiet-primary',
  danger: 'btn-danger',
});

/**
 * The class list of a button of one variant, for markup built by a template
 * or an element helper rather than by `createButton` (one variant table for
 * both, so no module spells a variant's classes by hand).
 *
 * @param {'primary'|'secondary'|'quiet'|'quiet-primary'|'danger'} variant
 * @param {string} [className] - Extra hook class for the caller.
 * @returns {string}
 */
export function buttonClassName(variant, className) {
  if (!Object.hasOwn(BUTTON_VARIANT_CLASSES, variant)) {
    throw new ContractError('button-variant-unknown', `Unknown button variant "${variant}"`);
  }
  return ['btn', BUTTON_VARIANT_CLASSES[variant], className].filter(Boolean).join(' ');
}

/**
 * A button. Controls get quieter the deeper they sit:
 * - `primary`: the one action that commits a panel's work (run, export, load);
 * - `secondary`: every other action of a panel, a dialog or a card;
 * - `quiet`: an action nested inside something smaller than a panel — a list
 *   item's row or details, a chat turn, a row of a dialog's list;
 * - `quiet-primary`: the one main action of such a nested area (accent text,
 *   never filled);
 * - `danger`: the confirmation that destroys something, wherever it is asked
 *   (it appears only once the person asked for the removal).
 *
 * @param {object} options
 * @param {string} options.label - Sentence case; CSS sets the visual case.
 * @param {'primary'|'secondary'|'quiet'|'quiet-primary'|'danger'} [options.variant='secondary']
 * @param {string} [options.title]
 * @param {string} [options.ariaLabel] - When the visible words need the row's subject ("Open Pancreas").
 * @param {string} [options.className] - Extra hook class for the caller.
 * @param {string} [options.shape] - A mark beside the label (`shape.js`): a menu's caret, "opens elsewhere".
 * @param {'start'|'end'} [options.shapeAt='end'] - Which side of the label the mark is on.
 * @param {(event: MouseEvent) => void} [options.onClick]
 * @returns {HTMLButtonElement}
 */
export function createButton({ label, variant = 'secondary', title, ariaLabel, className, shape, shapeAt = 'end', onClick }) {
  requireText(label, 'Button label');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = buttonClassName(variant, className);
  if (shape === undefined) button.textContent = label;
  else button.append(...shapedText(requireText(shape, 'Button shape'), label, { at: shapeAt }));
  if (title !== undefined) button.title = requireText(title, 'Button title');
  if (ariaLabel !== undefined) button.setAttribute('aria-label', requireText(ariaLabel, 'Button accessible name'));
  const handler = optionalFunction(onClick, 'Button click handler');
  if (handler) button.addEventListener('click', handler);
  return button;
}

/**
 * An icon-only button. Its accessible name and its hover tooltip are the same
 * words, so a pointer user reads what a screen reader announces.
 *
 * @param {object} options
 * @param {string} options.label - Accessible name and tooltip.
 * @param {string} options.icon - Inline SVG markup (decorative).
 * @param {'neutral'|'danger'} [options.tone='neutral']
 * @param {string} [options.className] - Extra hook class for the caller.
 * @param {(event: MouseEvent) => void} [options.onClick]
 * @returns {HTMLButtonElement}
 */
export function createIconButton({ label, icon, tone = 'neutral', className, onClick }) {
  requireText(label, 'Icon button label');
  requireText(icon, 'Icon markup');
  if (tone !== 'neutral' && tone !== 'danger') {
    throw new ContractError('button-tone-unknown', `Unknown icon button tone "${tone}"`);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = ['icon-btn', tone === 'danger' ? 'icon-btn-danger' : null, className]
    .filter(Boolean).join(' ');
  button.setAttribute('aria-label', label);
  button.title = label;
  // The glyph is decoration: the button is named by its label.
  button.innerHTML = icon.startsWith('<svg ') && !icon.includes('aria-hidden')
    ? icon.replace('<svg ', '<svg aria-hidden="true" focusable="false" ')
    : icon;
  const handler = optionalFunction(onClick, 'Icon button click handler');
  if (handler) button.addEventListener('click', handler);
  return button;
}

/** Shared decorative icons, so one action draws one glyph everywhere. */
export const ICONS = Object.freeze({
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  rename: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  delete: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>',
  // A row's menu of further actions (a branch's actions).
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>'
});

/**
 * A segmented control: two to four mutually exclusive settings in one
 * bordered strip, each a toggle button with `aria-pressed`.
 *
 * @param {object} options
 * @param {string} options.label - Accessible name of the group.
 * @param {Array<{value: string, label: string}>} options.options
 * @param {string} options.value
 * @param {(value: string) => void} [options.onChange]
 * @returns {{ root: HTMLDivElement, setValue: (value: string) => void }}
 */
export function createSegmented({ label, options, value, onChange }) {
  requireLabelText(label);
  if (!Array.isArray(options) || options.length < 2) {
    throw new ContractError('segments-too-few', 'A segmented control requires at least two options');
  }
  const root = document.createElement('div');
  root.className = 'segmented';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', label);
  const buttons = options.map(option => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'segmented-btn';
    button.dataset.value = requireText(String(option.value), 'Segment value');
    button.textContent = requireText(option.label, 'Segment label');
    root.appendChild(button);
    return button;
  });
  const setValue = next => {
    if (!buttons.some(button => button.dataset.value === next)) {
      throw Object.assign(new RangeError(`Segmented control has no option "${next}"`), { code: 'segment-unknown' });
    }
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.value === next));
    }
  };
  setValue(value);
  const handler = optionalFunction(onChange, 'Segmented change handler');
  root.addEventListener('click', event => {
    const button = event.target.closest?.('.segmented-btn');
    if (!button || !root.contains(button)) return;
    if (button.getAttribute('aria-pressed') === 'true') return;
    setValue(button.dataset.value);
    handler?.(button.dataset.value);
  });
  return { root, setValue };
}

/**
 * An (i) button and the tip it opens, rendered from the tip registry. The
 * document's info-popover controller opens and positions it like any static
 * tip; the caller places the button beside its heading or control and the
 * popover anywhere in the same panel.
 *
 * @param {object} options
 * @param {string} options.tip - A key of the tip registry (info-tips.js).
 * @param {string} options.label - The button's accessible name ("About …").
 * @returns {{ button: HTMLButtonElement, popover: HTMLDivElement }}
 */
export function createInfoTip({ tip, label }) {
  requireLabelText(label);
  const popoverId = createDomId(`info-${tip}`);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'info-btn';
  button.id = `${popoverId}-trigger`;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-controls', popoverId);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  const glyph = document.createElement('span');
  glyph.setAttribute('aria-hidden', 'true');
  glyph.textContent = 'i';
  button.appendChild(glyph);
  const popover = document.createElement('div');
  popover.className = 'info-tooltip';
  popover.id = popoverId;
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-labelledby', button.id);
  popover.tabIndex = -1;
  popover.hidden = true;
  renderInfoTip(popover, tip);
  return { button, popover };
}

/**
 * A group's color beside its name: the legend's square, to read and not to
 * change. The name says which group it is, so a screen reader passes over it.
 *
 * @param {string|null} color - A CSS color; null while none is known
 * @param {Document} [owner]
 * @returns {HTMLSpanElement}
 */
export function createGroupSwatch(color, owner = document) {
  const swatch = owner.createElement('span');
  swatch.className = 'group-swatch';
  swatch.setAttribute('aria-hidden', 'true');
  if (color !== null) swatch.style.backgroundColor = color;
  return swatch;
}

/**
 * A control with its (i) beside it: the control and the info button share one
 * row, and the popover follows the row. Explanations live in the tip, never
 * in a help line under the control.
 *
 * @param {HTMLElement} control - A switch, checkbox label or similar row.
 * @param {{ button: HTMLButtonElement, popover: HTMLDivElement }} info - From
 *   {@link createInfoTip}.
 * @returns {HTMLDivElement}
 */
export function createInfoRow(control, info) {
  if (!(control instanceof HTMLElement)) {
    throw new ContractError('info-row-control-missing', 'An info row requires its control element');
  }
  if (!(info?.button instanceof HTMLElement) || !(info?.popover instanceof HTMLElement)) {
    throw new ContractError('info-row-tip', 'An info row requires the pair createInfoTip returns');
  }
  const block = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'checkbox-info-row';
  row.append(control, info.button);
  block.append(row, info.popover);
  return block;
}

/**
 * A sub-section heading inside a panel, with an optional info button beside
 * it. The group that follows is labeled by the heading.
 *
 * @param {object} options
 * @param {string} options.title - Sentence case, no colon.
 * @param {HTMLElement} [options.info] - An `.info-btn` to place after the title.
 * @returns {{ root: HTMLDivElement, heading: HTMLHeadingElement, body: HTMLDivElement }}
 */
export function createGroup({ title, info }) {
  requireLabelText(title);
  const root = document.createElement('div');
  root.className = 'control-group';
  root.setAttribute('role', 'group');
  const header = document.createElement('div');
  header.className = 'control-group-header';
  const heading = document.createElement('h3');
  heading.className = 'section-title';
  heading.id = createDomId(idPrefix(title));
  heading.textContent = title;
  header.appendChild(heading);
  if (info !== undefined) {
    if (!(info instanceof HTMLElement) || !info.classList.contains('info-btn')) {
      throw new ContractError('group-info-button', 'A group info control must be an .info-btn');
    }
    header.appendChild(info);
  }
  root.setAttribute('aria-labelledby', heading.id);
  const body = document.createElement('div');
  body.className = 'control-group-body';
  root.appendChild(header);
  root.appendChild(body);
  return { root, heading, body };
}

/**
 * A status line: one sentence about the state of the control above it.
 * It is a polite live region, so a change is announced without moving focus.
 * It is never hidden while empty: a live region must already be in the
 * accessibility tree when its first message arrives.
 *
 * `set` says a sentence. `move` says one that moves (how far a run is): what
 * a person sees follows it, and what is read out is `announced`, which
 * changes more seldom.
 *
 * @param {object} [options]
 * @param {'muted'|'info'|'success'|'warning'|'danger'} [options.tone='muted']
 * @param {string} [options.text]
 * @returns {{ root: HTMLParagraphElement, set: (text: string, tone?: string) => void, move: (text: string, announced: string, tone?: string) => void }}
 */
export function createStatusLine({ tone = 'muted', text = '' } = {}) {
  const root = document.createElement('p');
  root.className = 'status-line';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  const set = (nextText, nextTone = tone) => {
    if (typeof nextText !== 'string') throw new ContractError('status-text', 'Status text must be a string');
    if (!STATUS_TONES.has(nextTone)) throw new ContractError('status-tone-unknown', `Unknown status tone "${nextTone}"`);
    // Unchanged text is not rewritten: rewriting it replaces the text node,
    // which a browser's scroll anchoring can take as a change of content.
    if (root.dataset.tone !== nextTone) root.dataset.tone = nextTone;
    if (root.childElementCount > 0 || root.textContent !== nextText) root.textContent = nextText;
  };
  const move = (nextText, announced, nextTone = tone) => {
    if (!STATUS_TONES.has(nextTone)) throw new ContractError('status-tone-unknown', `Unknown status tone "${nextTone}"`);
    if (root.dataset.tone !== nextTone) root.dataset.tone = nextTone;
    if (root.childElementCount !== 2) {
      const heard = document.createElement('span');
      heard.className = 'sr-only';
      const seen = document.createElement('span');
      seen.setAttribute('aria-hidden', 'true');
      root.replaceChildren(heard, seen);
    }
    const [heard, seen] = root.children;
    if (heard.textContent !== announced) heard.textContent = announced;
    if (seen.textContent !== nextText) seen.textContent = nextText;
  };
  set(text, tone);
  return { root, set, move };
}

const STATUS_TONES = new Set(['muted', 'info', 'success', 'warning', 'danger']);

/**
 * A status line with its detail behind the (i) beside it: the line says the
 * state in a few words of a known length, so it stays on one line in the
 * narrowest panel, and the (i) holds the rest (the exact numbers, where the
 * setting lives, why), first under the tip's title. `set` writes the two
 * together, so the detail never says another state than the line; while the
 * line is empty, or says all there is (a null detail), its (i) is hidden.
 * `root.hidden` hides both. `row` holds the line and its (i), for an action
 * that belongs on the same line.
 *
 * @param {object} options
 * @param {string} options.tip - A key of the tip registry (info-tips.js)
 * @param {string} options.label - The (i)'s accessible name ("About …")
 * @param {'muted'|'info'|'success'|'warning'|'danger'} [options.tone='muted']
 * @returns {{ root: HTMLDivElement, row: HTMLDivElement, line: HTMLParagraphElement, set: (text: string, detail: string|null, tone?: string) => void }}
 */
export function createDetailedStatusLine({ tip, label, tone = 'muted' }) {
  const status = createStatusLine({ tone });
  const info = createInfoTip({ tip, label });
  const detail = document.createElement('p');
  detail.className = 'info-tip-now status-line-detail';
  detail.dataset.infoTipLive = '';
  info.popover.querySelector('.info-tip-header')?.after(detail);
  const row = document.createElement('div');
  row.className = 'status-line-row';
  row.append(status.root, info.button);
  info.button.hidden = true;
  const root = document.createElement('div');
  root.className = 'status-line-detailed';
  root.append(row, info.popover);
  return {
    root,
    row,
    line: status.root,
    set(text, detailText, nextTone = tone) {
      if (detailText !== null && typeof detailText !== 'string') throw new ContractError('status-detail', 'Status detail must be a string, or null where the line says it all');
      status.set(text, nextTone);
      if (detail.textContent !== (detailText ?? '')) detail.textContent = detailText ?? '';
      // An empty line (a live region stays in the tree while it says nothing) has nothing to detail.
      info.button.hidden = text === '' || detailText === null;
    },
  };
}

/**
 * An empty state: what a list or panel shows while it has nothing to show,
 * and, where there is one, what to do about it.
 *
 * @param {string} text
 * @returns {HTMLParagraphElement}
 */
export function createEmptyState(text) {
  const root = document.createElement('p');
  root.className = 'empty-state';
  root.textContent = requireText(text, 'Empty state text');
  return root;
}

/**
 * @typedef {Object} FactRow - One row of a Details table: a short label and
 *   its short value
 * @property {string} label - A word or two ("Seed", "Chosen by")
 * @property {string} value - The fact itself, short
 * @property {string|null} [title] - The longer text behind the value (its
 *   tooltip): why, and what follows
 * @property {string} [href] - The value is a link there (an http(s) address;
 *   any other leaves the value as text)
 * @property {string[]} [lines] - Several facts: the row takes the table's
 *   whole width, each fact on its own line
 * @property {string} [id] - The value's element id (a value a test or a
 *   later update finds)
 */

/**
 * Fill a Details table (`dl.fact-list`, under a `.details-disclosure`): a
 * label and its value per row, side by side; a value with `href` is a link
 * opening in a new tab, one with `lines` takes the whole width under its
 * label, and `title` is the tooltip of the value. Every row is rewritten.
 *
 * @param {HTMLDListElement} list
 * @param {ReadonlyArray<FactRow>} rows
 */
export function renderFactList(list, rows) {
  if (!list || typeof list.replaceChildren !== 'function') throw new ContractError('fact-list-element', 'A fact list needs its <dl>');
  if (!Array.isArray(rows)) throw new ContractError('fact-rows-list', 'Fact rows must be an array');
  const doc = list.ownerDocument;
  const nodes = [];
  for (const row of rows) {
    const term = doc.createElement('dt');
    term.textContent = requireText(row.label, 'Fact label');
    const value = doc.createElement('dd');
    if (row.id !== undefined) value.id = row.id;
    if (row.lines !== undefined) {
      term.className = 'fact-list-wide';
      value.className = 'fact-list-wide';
      for (const line of row.lines) {
        const fact = doc.createElement('div');
        fact.textContent = line;
        value.appendChild(fact);
      }
    } else {
      // A dataset's own text names these (its citation, its source).
      const link = webLink(row.href, row.value, doc);
      if (link === null) value.textContent = row.value;
      else value.appendChild(link);
    }
    if (typeof row.title === 'string' && row.title !== '') value.title = row.title;
    nodes.push(term, value);
  }
  list.replaceChildren(...nodes);
}

/**
 * A table of facts of its own, filled (`renderFactList`).
 *
 * @param {ReadonlyArray<FactRow>} rows
 * @param {Document} [owner]
 * @returns {HTMLDListElement}
 */
export function createFactList(rows, owner = document) {
  const list = owner.createElement('dl');
  list.className = 'fact-list';
  renderFactList(list, rows);
  return list;
}

/**
 * A row of a `.list-box` that the person chooses for an action (Remove
 * selected): a checkbox named by the row's name, the name (one line, whole
 * where it is pointed at: `full-text-reveal.js`), a size or count at the right, and one
 * line of facts under the name. A row that cannot be chosen has its
 * checkbox disabled and says why in its facts. Rows carry no listeners; the
 * list delegates `change`.
 *
 * @param {object} options
 * @param {string} options.name
 * @param {string} [options.size] - A short figure at the right ("388 MB")
 * @param {string} options.meta - The facts under the name
 * @param {string|null} [options.unavailable=null] - Why the row cannot be
 *   ticked (`setControlAvailability`), or null
 * @returns {{ root: HTMLLabelElement, checkbox: HTMLInputElement }}
 */
export function createSelectItem({ name, size, meta, unavailable = null }) {
  requireText(name, 'Selectable row name');
  requireText(meta, 'Selectable row facts');
  if (unavailable !== null && typeof unavailable !== 'string') {
    throw new ContractError('row-unavailable-reason', 'Selectable row unavailability must be a reason or null');
  }
  const root = document.createElement('label');
  root.className = 'select-item';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  setControlAvailability(checkbox, unavailable);
  const body = document.createElement('span');
  body.className = 'select-item-body';
  const head = document.createElement('span');
  head.className = 'select-item-head';
  const nameEl = document.createElement('span');
  nameEl.className = 'select-item-name';
  nameEl.textContent = name;
  head.appendChild(nameEl);
  if (size !== undefined) {
    const sizeEl = document.createElement('span');
    sizeEl.className = 'select-item-size';
    sizeEl.textContent = requireText(size, 'Selectable row size');
    head.appendChild(sizeEl);
  }
  const metaEl = document.createElement('span');
  metaEl.className = 'select-item-meta';
  metaEl.textContent = meta;
  body.append(head, metaEl);
  root.append(checkbox, body);
  return { root, checkbox };
}

/**
 * A collapsible sub-section: a full-width header button that shows and hides
 * the region under it. The button carries `aria-expanded` and
 * `aria-controls`; the region is hidden with the `hidden` attribute.
 *
 * @param {object} options
 * @param {string} options.title
 * @param {string} [options.description] - A short status beside the title
 *   (a count, the current choice); never an explanation, which goes in `tip`.
 * @param {string} [options.tip] - Registry key of an (i) beside the header.
 * @param {boolean} [options.expanded=false]
 * @param {(expanded: boolean) => void} [options.onToggle]
 * @param {string} [options.className] - Extra class for the item.
 * @returns {{ root: HTMLDivElement, header: HTMLButtonElement, content: HTMLDivElement, setExpanded: (expanded: boolean) => void }}
 */
export function createDisclosure({ title, description, tip, expanded = false, onToggle, className }) {
  requireLabelText(title);
  if (typeof expanded !== 'boolean') throw new ContractError('disclosure-flag', 'Disclosure state must be boolean');
  const root = document.createElement('div');
  root.className = className ? `disclosure ${className}` : 'disclosure';
  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'disclosure-header';
  const titleEl = document.createElement('span');
  titleEl.className = 'disclosure-title';
  titleEl.textContent = title;
  header.appendChild(titleEl);
  if (description !== undefined) {
    const descEl = document.createElement('span');
    descEl.className = 'disclosure-desc';
    descEl.textContent = requireText(description, 'Disclosure description');
    header.appendChild(descEl);
  }
  const chevron = document.createElement('span');
  chevron.className = 'disclosure-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  header.appendChild(chevron);
  const content = document.createElement('div');
  content.className = 'disclosure-content';
  content.id = createDomId(idPrefix(title));
  if (tip === undefined) {
    root.appendChild(header);
  } else {
    // The (i) is the header's sibling, never nested in the toggle button.
    const info = createInfoTip({ tip, label: `About ${lowerFirst(title)}` });
    const row = document.createElement('div');
    row.className = 'disclosure-header-row';
    row.append(header, info.button);
    root.append(row, info.popover);
  }
  root.appendChild(content);
  const setExpanded = bindDisclosure({ header, content, expanded, onToggle });
  return { root, header, content, setExpanded };
}

/**
 * Wire an existing disclosure header button to the region it shows and hides
 * (static or template markup with the `.disclosure` classes). Sets
 * `aria-controls`, owns `aria-expanded` and the region's `hidden`.
 *
 * @param {object} options
 * @param {HTMLButtonElement} options.header
 * @param {HTMLElement} options.content
 * @param {boolean} [options.expanded=false]
 * @param {(expanded: boolean) => void} [options.onToggle]
 * @param {AbortSignal} [options.signal]
 * @returns {(expanded: boolean) => void} Applies a new expanded state.
 */
export function bindDisclosure({ header, content, expanded = false, onToggle, signal }) {
  if (!header || String(header.localName ?? header.tagName).toLowerCase() !== 'button') {
    throw new ContractError('disclosure-header', 'A disclosure header must be a button');
  }
  if (!content || typeof content.setAttribute !== 'function') {
    throw new ContractError('disclosure-region', 'A disclosure requires its content region');
  }
  if (!content.id) content.id = createDomId('disclosure');
  header.setAttribute('aria-controls', content.id);
  const setExpanded = next => {
    if (typeof next !== 'boolean') throw new ContractError('disclosure-flag', 'Disclosure state must be boolean');
    header.setAttribute('aria-expanded', String(next));
    content.hidden = !next;
  };
  setExpanded(expanded);
  const handler = optionalFunction(onToggle, 'Disclosure toggle handler');
  header.addEventListener('click', () => {
    const next = header.getAttribute('aria-expanded') !== 'true';
    setExpanded(next);
    handler?.(next);
  }, signal === undefined ? undefined : { signal });
  return setExpanded;
}

/**
 * The list-item control that has keyboard focus inside `list`, as where it
 * is (`createListItem` rows carrying their item's id in `dataset[idKey]`):
 * its item, its kind (checkbox or remove), its row's position. Null when the
 * focus is elsewhere.
 *
 * @param {HTMLElement} list
 * @param {string} idKey
 */
function captureListItemFocus(list, idKey) {
  const active = document.activeElement ?? null;
  if (active === null || active === document.body || !list.contains?.(active)) return null;
  const row = active.closest?.('.list-item') ?? null;
  if (row === null) return { id: null, kind: null, position: -1 };
  return {
    id: row.dataset[idKey] ?? null,
    kind: active.classList.contains('list-item-remove') ? '.list-item-remove' : 'input[type="checkbox"]',
    position: [...list.children].indexOf(row),
  };
}

/**
 * Put the focus back after `list` was rebuilt: on the same control of the
 * same item, else (the item went) on that control of the row now in its
 * place, else on the list itself, so a keyboard user is never dropped to
 * the page.
 *
 * @param {HTMLElement} list
 * @param {ReturnType<typeof captureListItemFocus>} captured
 * @param {string} idKey
 */
export function restoreListItemFocus(list, captured, idKey) {
  if (captured === null) return;
  const rows = [...list.querySelectorAll('.list-item')];
  const row = (captured.id === null ? undefined : rows.find(item => item.dataset[idKey] === captured.id))
    ?? (captured.position < 0 ? undefined : rows[Math.min(captured.position, rows.length - 1)])
    ?? null;
  const target = captured.kind === null ? null : row?.querySelector(captured.kind) ?? null;
  if (target !== null) {
    target.focus({ preventScroll: true });
    return;
  }
  if (!list.hasAttribute('tabindex')) list.tabIndex = -1;
  list.focus({ preventScroll: true });
}

/**
 * One row of a `.list-box` that a person switches on and off and removes (an
 * active filter, a highlighted group): its switch, its name and, when given,
 * its count in a column of its own (as the legend's rows have), which a long
 * name never pushes out of sight; then its remove button. A row carries no
 * listeners: the list delegates `change` and `click` and finds the row by its
 * `data-*` id.
 *
 * @param {{text: string, enabled: boolean, noun: string, count?: string|null, countTitle?: string|null}} options -
 *   `noun`: what the row is ("filter", "highlight"), in the names of its switch and its remove button; `count`: what
 *   the row counts, as a number (`36,214`); `countTitle`: what it is, said whole
 * @returns {{root: HTMLDivElement, checkbox: HTMLInputElement, remove: HTMLButtonElement}}
 */
export function createListItem(options) {
  requireListItem(options);
  const root = document.createElement('div');
  root.className = 'list-item';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  const text = document.createElement('span');
  text.className = 'list-item-text';
  const remove = createIconButton({
    label: `Remove this ${options.noun}`,
    icon: ICONS.close,
    tone: 'danger',
    className: 'list-item-remove'
  });
  root.appendChild(checkbox);
  root.appendChild(text);
  /** @type {ListItemParts} */
  const parts = { checkbox, text, count: null, remove };
  if (options.count != null) {
    parts.count = document.createElement('span');
    parts.count.className = 'list-item-count';
    root.appendChild(parts.count);
  }
  root.appendChild(remove);
  listItemParts.set(root, parts);
  writeListItem(root, options);
  return { root, checkbox, remove };
}

/**
 * @typedef {{checkbox: HTMLInputElement, text: HTMLElement, count: HTMLElement|null, remove: HTMLElement}} ListItemParts
 */

/** The elements of each row `createListItem` made. @type {WeakMap<HTMLElement, ListItemParts>} */
const listItemParts = new WeakMap();

/** The names each list shows. @type {WeakMap<HTMLElement, import('./name-list.js').NameList>} */
const listNames = new WeakMap();

/** The empty-state line `syncListItems` put in each list. @type {WeakMap<HTMLElement, HTMLElement>} */
const listEmptyStates = new WeakMap();

function requireListItem({ text, enabled, noun, count = null, countTitle = null }) {
  requireText(text, 'List item text');
  requireText(noun, 'List item noun');
  if (typeof enabled !== 'boolean') throw new ContractError('list-item-flag', 'List item state must be boolean');
  if (count !== null) requireText(count, 'List item count');
  if (countTitle !== null) requireText(countTitle, 'List item count title');
}

/**
 * Show `options` in a row `createListItem` made, keeping its elements: a
 * list that follows its items on every frame changes a row's words and
 * state where they are, so a press on it keeps its click
 * (`ui/core/press-hold.js`) and its focus.
 *
 * @param {HTMLElement} root
 * @param {{text: string, enabled: boolean, noun: string, count?: string|null, countTitle?: string|null}} options
 */
function writeListItem(root, options) {
  requireListItem(options);
  const { text, enabled, noun, count = null, countTitle = null } = options;
  const parts = /** @type {ListItemParts} */ (listItemParts.get(root));
  if (enabled) delete root.dataset.disabled;
  else root.dataset.disabled = 'true';
  if (parts.checkbox.checked !== enabled) parts.checkbox.checked = enabled;
  parts.checkbox.setAttribute('aria-label', `Apply ${noun}: ${text}`);
  parts.checkbox.title = enabled ? `Turn this ${noun} off` : `Turn this ${noun} on`;
  writeText(parts.text, text);
  // Every row has one: each is named for its own item, like its checkbox.
  parts.remove.setAttribute('aria-label', `Remove ${noun}: ${text}`);
  if (count === null) {
    parts.count?.remove();
    parts.count = null;
    return;
  }
  if (parts.count === null) {
    parts.count = document.createElement('span');
    parts.count.className = 'list-item-count';
    root.insertBefore(parts.count, parts.remove);
  }
  writeText(parts.count, count);
  if (countTitle !== null) parts.count.title = countTitle;
  else if (parts.count.title) parts.count.removeAttribute('title');
}

/**
 * Show `items` in a list box of `createListItem` rows, each row carrying its
 * item's id in `dataset[idKey]`: a row whose item stays keeps its elements
 * and its place, written again in place; an item new to the list gets a row
 * where it belongs; a row whose item went is removed. A list redrawn on
 * every frame (its counts) and by a change made elsewhere (an undo, an
 * agent) so never replaces what a press or the keyboard is on; the focus on
 * a row that went moves as `restoreListItemFocus` says. With no items the
 * list says `empty`, or holds nothing when it is null.
 *
 * @param {HTMLElement} list
 * @param {ReadonlyArray<{id: string, text: string, enabled: boolean, noun: string, count?: string|null, countTitle?: string|null}>} items
 * @param {{idKey: string, empty: string|null}} options
 */
export function syncListItems(list, items, { idKey, empty }) {
  const focused = captureListItemFocus(list, idKey);
  if (items.length === 0) {
    if (empty === null) {
      if (list.children.length > 0) list.replaceChildren();
    } else {
      const shown = listEmptyStates.get(list);
      if (!(shown !== undefined && list.children.length === 1 && list.children[0] === shown && shown.textContent === empty)) {
        const line = createEmptyState(empty);
        listEmptyStates.set(list, line);
        list.replaceChildren(line);
      }
    }
  } else {
    /** @type {Map<string, HTMLElement>} */
    const rows = new Map();
    for (const child of list.children) {
      const row = /** @type {HTMLElement} */ (child);
      if (listItemParts.has(row) && row.dataset[idKey] !== undefined) rows.set(row.dataset[idKey], row);
    }
    const wanted = items.map((item) => {
      const { id, ...options } = item;
      let row = rows.get(id);
      if (row === undefined) {
        row = createListItem(options).root;
        row.dataset[idKey] = id;
      } else {
        writeListItem(row, options);
        rows.delete(id);
      }
      return row;
    });
    const kept = new Set(wanted);
    for (const child of [...list.children]) {
      if (!kept.has(/** @type {HTMLElement} */ (child))) child.remove();
    }
    // A row is moved only when it is out of place: a move ends a press on it.
    wanted.forEach((row, at) => {
      if (list.children[at] === row) return;
      const next = list.children[at] ?? null;
      if (next === null) list.appendChild(row);
      else list.insertBefore(row, next);
    });
    listNames.set(list, fitNames(wanted.map(row => listItemParts.get(row).text), listNames.get(list)));
  }
  if (focused !== null && !list.contains(document.activeElement)) restoreListItemFocus(list, focused, idKey);
}
