/**
 * @fileoverview Cut into ranges (Color by, New field from this one, on a
 * continuous field or a gene): a new categorical field whose categories are
 * ranges of the selected numbers, made by the action `field.cut` as one step.
 *
 * **Cut** is at values the person types, or into quantiles, parts of as many cells.
 * Below it each range stands with the cells in it and a box for its label,
 * which is the range itself when left empty; they are what the action will
 * make, worked out by the same functions (`numeric-cut.js`). **New field**
 * names the field made (by default "<field> (cut)", numbered when taken). A
 * number that is none is refused on its box as it is left (`refuseEntry`). A
 * refusal of the action is said on the status line and the dialog stays
 * open.
 *
 * @module ui/modules/cut-field-dialog
 */

import { wireAppDialog } from '../components/app-dialog.js';
import { fitNames } from '../components/name-list.js';
import { acceptField, refuseEntry } from '../core/focus-field.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { isQuietFailure, reportActionFailure } from '../../actions/control-dispatch.js';
import { fieldWords } from '../../actions/definitions/params.js';
import { finishStepsInSlices } from '../../analysis/shared/concurrency-utils.js';
import { getFiniteMinMax } from '../../analysis/shared/number-utils.js';
import { cutSteps, edgesOfParts, rangeLabels } from '../../state/managers/field/numeric-cut.js';
import { makeUniqueLabel } from '../../utils/label-utils.js';
import { FieldSource } from '../../utils/field-constants.js';
import { formatCount, formatCountOf, parseDecimalText } from '../../../utils/format-units.js';
import { failureSentence } from '../../../utils/errors.js';

const IDS = Object.freeze({
  dialog: 'cut-field-dialog',
  form: 'cut-field-form',
  source: 'cut-field-source',
  by: 'cut-field-by',
  edges: 'cut-field-edges',
  parts: 'cut-field-parts',
  rows: 'cut-field-rows',
  name: 'cut-field-name',
  status: 'cut-field-status',
  apply: 'cut-field-apply',
});

function requireById(ownerDocument, id) {
  const element = ownerDocument.getElementById(id);
  if (element === null) throw new TypeError(`The Cut into ranges dialog requires #${id}.`);
  return element;
}

/**
 * The values typed, ascending, each once, or why they cannot be read
 * (`refusal`). They stand apart by spaces, semicolons or a comma and a space;
 * beside another value, a comma within a number is read as in every decimal
 * box, by how large the field's values get (`parseDecimalText`). Alone, "5,10"
 * can be one number or two, so both ways to type it are said.
 *
 * @param {string} text
 * @param {number} reaches - The largest size a value of the field has, its sign aside
 * @returns {{edges: number[]}|{refusal: string}}
 */
function edgesTyped(text, reaches) {
  const words = text.split(/[\s;]+/).map(word => word.replace(/,$/, '')).filter(word => word !== '');
  const values = words.map(word => parseDecimalText(word, { reaches }));
  if (!values.every(Number.isFinite)) return { refusal: 'The values are numbers, a space between them.' };
  if (words.length === 1 && words[0].includes(',')) {
    return { refusal: `"${words[0]}" can be one value or several: type ${values[0]} or ${words[0].replaceAll(',', ' ').trim()}.` };
  }
  return { edges: [...new Set(values)].sort((a, b) => a - b) };
}

/**
 * @param {{ownerDocument?: Document, state: object, actions?: ReturnType<typeof getActions>}} options
 * @returns {{open: (source: 'obs'|'var', fieldIndex: number, opener?: HTMLElement|(() => HTMLElement|null)|null) => void, destroy: () => void}}
 */
export function initCutFieldDialog({ ownerDocument = document, state, actions = getActions() }) {
  const dom = Object.fromEntries(Object.entries(IDS).map(([key, id]) => [key, requireById(ownerDocument, id)]));
  const owner = wireAppDialog(dom.dialog, { ofDataset: true, onClose: letGo });
  const controller = new AbortController();
  const { signal } = controller;
  /** @type {{ref: {source: 'obs'|'var', key: string}, values: Float32Array|Float64Array, reaches: number}|null} The numbers the dialog cuts, and the largest size one has. */
  let shown = null;
  /** The ranges on show: what the action is asked for, or null while there are none. */
  let cut = null;
  /** The preview under way, ended by a newer one. @type {AbortController|null} */
  let preview = null;
  let busy = false;

  const byParts = () => dom.by.value === 'parts';
  const labelBoxes = () => [...dom.rows.querySelectorAll('input')];

  /**
   * What the box of the cut chosen holds: the values, or how many parts; else
   * why it is neither (`refusal`), null while it holds nothing yet.
   *
   * @returns {{edges: number[]}|{parts: number}|{refusal: string|null}}
   */
  function cutTyped() {
    if (byParts()) {
      const parts = dom.parts.valueAsNumber;
      return Number.isInteger(parts) && parts >= 2 ? { parts } : { refusal: 'Type a whole number of parts, 2 or more.' };
    }
    const typed = edgesTyped(dom.edges.value, shown.reaches);
    return 'edges' in typed && typed.edges.length === 0 ? { refusal: null } : typed;
  }

  /** The dialog is closed: the numbers it held and the count under way go. */
  function letGo() {
    preview?.abort();
    preview = null;
    shown = null;
    cut = null;
    dom.rows.replaceChildren();
  }

  function renderApply() {
    dom.apply.disabled = busy || cut === null || dom.name.value.trim() === '';
  }

  /** Show the ranges of `edges` with their cells; the labels typed stay with their place in the list. */
  function renderRanges(edges, counts) {
    const typed = labelBoxes().map(input => input.value);
    dom.rows.replaceChildren(...rangeLabels(edges).map((range, at) => {
      const row = ownerDocument.createElement('div');
      row.className = 'cut-field-row';
      const words = ownerDocument.createElement('span');
      words.className = 'group-categories-category';
      words.textContent = range;
      const cells = ownerDocument.createElement('span');
      cells.className = 'order-categories-cells';
      cells.textContent = formatCount(counts[at]);
      const input = ownerDocument.createElement('input');
      input.type = 'text';
      input.className = 'obs-select';
      input.placeholder = range;
      input.value = typed[at] ?? '';
      input.setAttribute('aria-label', `The label of ${range}`);
      row.append(words, cells, input);
      return row;
    }));
    fitNames(dom.rows.querySelectorAll('.group-categories-category'));
  }

  /** Work out the ranges asked for and show them; the latest asked wins. */
  async function update() {
    preview?.abort();
    preview = null;
    cut = null;
    renderApply();
    if (shown === null) return;
    const { values } = shown;
    const typed = cutTyped();
    if ('refusal' in typed) {
      dom.rows.replaceChildren();
      dom.status.textContent = typed.refusal ?? 'Type the values to cut at, a space between them.';
      return;
    }
    const parts = 'parts' in typed ? typed.parts : null;
    const mine = new AbortController();
    preview = mine;
    try {
      const edges = 'edges' in typed ? typed.edges : await edgesOfParts(values, parts, mine.signal);
      if (preview !== mine) return;
      if (edges.length === 0) {
        dom.rows.replaceChildren();
        dom.status.textContent = 'Every cell with a value has the same one: there are no parts to cut it into.';
        return;
      }
      const { counts, missing } = await finishStepsInSlices(cutSteps(values, edges, null, 0), { signal: mine.signal });
      if (preview !== mine) return;
      renderRanges(edges, counts);
      const fewer = parts !== null && counts.length < parts ? '; equal values stay together' : '';
      const without = missing === 0 ? '' : `; ${formatCountOf(missing, 'cell has no value and no category', 'cells have no value and no category')}`;
      dom.status.textContent = `${formatCountOf(counts.length, 'range')}${fewer}${without}.`;
      cut = typed;
      renderApply();
    } catch (error) {
      if (preview !== mine) return;
      dom.rows.replaceChildren();
      dom.status.textContent = failureSentence(error);
    }
  }

  /** Open the dialog for the numeric column of the cells, or the gene, at `fieldIndex`. */
  function open(source, fieldIndex, opener = null) {
    const field = (source === FieldSource.VAR ? state.getVarFields() : state.getFields())[fieldIndex];
    if (field?.kind !== 'continuous' || !ArrayBuffer.isView(field.values)) return;
    const { min, max } = getFiniteMinMax(field.values);
    shown = { ref: { source, key: field.key }, values: field.values, reaches: Math.max(-min, max) };
    dom.source.textContent = `${fieldWords(shown.ref)}: each cell takes the range its value lies in; a value at a cut is in the lower one.`;
    dom.by.value = 'edges';
    // A gene's first question: which cells express it.
    dom.edges.value = source === FieldSource.VAR ? '0' : '';
    dom.parts.value = '4';
    for (const box of [dom.edges, dom.parts]) acceptField(box);
    dom.edges.hidden = false;
    dom.parts.hidden = true;
    dom.rows.replaceChildren();
    const taken = state.getFields().filter(each => each && each._isDeleted !== true).map(each => each.key);
    dom.name.value = makeUniqueLabel(`${field.key} (cut)`, taken);
    busy = false;
    owner.open(opener);
    void update();
  }

  async function apply() {
    if (cut === null || busy) return;
    const boxes = labelBoxes();
    const labels = boxes.map(input => input.value.trim() || input.placeholder);
    const named = boxes.some(input => input.value.trim() !== '');
    const opening = owner.opening();
    busy = true;
    renderApply();
    try {
      await actions.dispatch('field.cut', { field: shown.ref, ...cut, ...(named ? { labels } : {}), name: dom.name.value.trim() });
      opening.close();
    } catch (error) {
      if (opening.isShown() && error instanceof ActionRefused && !isQuietFailure(error)) dom.status.textContent = failureSentence(error);
      else reportActionFailure(error, { failure: 'The numbers could not be cut into ranges', category: 'filter' });
    }
    if (!opening.isShown()) return;
    busy = false;
    renderApply();
  }

  dom.by.addEventListener('change', () => {
    dom.edges.hidden = byParts();
    dom.parts.hidden = !byParts();
  }, { signal });
  for (const control of [dom.by, dom.edges, dom.parts]) {
    control.addEventListener(control === dom.by ? 'change' : 'input', () => void update(), { signal });
  }
  for (const box of [dom.edges, dom.parts]) {
    box.addEventListener('change', () => {
      const typed = shown === null ? null : cutTyped();
      if (typed !== null && 'refusal' in typed && typed.refusal !== null) refuseEntry(box, typed.refusal);
    }, { signal });
  }
  dom.name.addEventListener('input', renderApply, { signal });
  dom.form.addEventListener('submit', event => {
    event.preventDefault();
    void apply();
  }, { signal });

  return {
    open,
    destroy() {
      preview?.abort();
      controller.abort();
      owner.destroy();
    },
  };
}
