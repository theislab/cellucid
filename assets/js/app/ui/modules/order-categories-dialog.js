/**
 * @fileoverview Order categories (a categorical legend's **Order**, *By
 * hand…*): the order a field's categories are listed in, in the legend, the
 * figures, the plots and every list of its groups, set by the action
 * `category.order` as one step.
 *
 * One row per category, its swatch, name and cells, moved by its grip or
 * dragged (`ui/row-reorder.js`); the buttons above order them all at once
 * (default, by name, most cells first, reversed), as a start or as the
 * answer. **As text** is the same list as one name a line, to edit, or to
 * paste from a paper or a script: the categories named come first and the
 * others follow. One status line says how many categories there are, or the
 * names the field does not have.
 *
 * @module ui/modules/order-categories-dialog
 */

import { wireAppDialog } from '../components/app-dialog.js';
import { createGroupSwatch } from '../components/controls.js';
import { fitNames } from '../components/name-list.js';
import { bindRowReorder, createRowGrip } from '../row-reorder.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { isQuietFailure, reportActionFailure } from '../../actions/control-dispatch.js';
import { categoryDisplayName, isUnnamedCategory, listNames, plainSentence, quoteName } from '../../actions/targets/names.js';
import { categoryOrderOf, orderByCells, orderByName, orderWithFirst } from '../../utils/category-order.js';
import { rgbToCss } from '../../../data/palettes.js';
import { formatCompactCount, formatCountOf } from '../../../utils/format-units.js';
import { failureSentence } from '../../../utils/errors.js';

const IDS = Object.freeze({
  dialog: 'order-categories-dialog',
  form: 'order-categories-form',
  source: 'order-categories-source',
  presets: 'order-categories-presets',
  rows: 'order-categories-rows',
  text: 'order-categories-text',
  asText: 'order-categories-as-text',
  status: 'order-categories-status',
  apply: 'order-categories-apply',
});

/**
 * The categories the lines of `text` name, in their order, and the lines
 * that name none: a category is named as the legend shows it.
 *
 * @param {string} text
 * @param {ReadonlyArray<string>} names
 * @returns {{first: number[], unknown: string[]}}
 */
function categoriesNamed(text, names) {
  const indexOf = new Map(names.map((name, index) => [name.trim(), index]));
  const first = new Set();
  const unknown = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.trim();
    if (name === '') continue;
    const index = indexOf.get(name);
    if (index === undefined) unknown.push(name);
    else first.add(index);
  }
  return { first: [...first], unknown };
}

/**
 * @param {{ownerDocument?: Document, state: object, actions?: ReturnType<typeof getActions>}} options
 * @returns {{open: (fieldIndex: number, opener?: HTMLElement|(() => HTMLElement|null)|null) => void, destroy: () => void}}
 */
export function initOrderCategoriesDialog({ ownerDocument = document, state, actions = getActions() }) {
  const dom = Object.fromEntries(Object.entries(IDS).map(([key, id]) => {
    const element = ownerDocument.getElementById(id);
    if (element === null) throw new TypeError(`The Order categories dialog requires #${id}.`);
    return [key, element];
  }));
  const owner = wireAppDialog(dom.dialog, { ofDataset: true, onClose: letGo });
  const controller = new AbortController();
  const { signal } = controller;
  /** The field shown: its key, its categories by name, swatch and cells, and the order the rows stand in. */
  let shown = null;
  /** The rows drawn now: their listeners go with them. */
  let drawn = new AbortController();
  let busy = false;

  const inFile = () => shown.names.map((_, index) => index);
  const identity = order => order ?? inFile();

  /** The order the dialog gives: the rows', or the one the text names. */
  function orderNow() {
    if (dom.text.hidden) return { order: shown.order, unknown: [] };
    const { first, unknown } = categoriesNamed(dom.text.value, shown.names);
    return { order: identity(orderWithFirst(first, shown.order)), unknown };
  }

  /** The dialog is closed: the field it held and its rows go. */
  function letGo() {
    drawn.abort();
    shown = null;
    dom.rows.replaceChildren();
    dom.text.value = '';
  }

  function drawStatus() {
    const { unknown } = orderNow();
    dom.status.textContent = unknown.length === 0
      ? `${formatCountOf(shown.names.length, 'category', 'categories')}, listed from the top.`
      : plainSentence(`Not in ${quoteName(shown.key)}: ${listNames(unknown)}.`);
    setControlAvailability(dom.apply, unknown.length > 0 ? 'name only categories the field has' : busy ? 'the order is being given' : null);
  }

  function drawRows() {
    drawn.abort();
    drawn = new AbortController();
    dom.rows.replaceChildren(...shown.order.map(index => {
      const row = ownerDocument.createElement('div');
      row.className = 'order-categories-row';
      row.setAttribute('role', 'listitem');
      const name = ownerDocument.createElement('span');
      name.className = 'group-categories-category';
      name.textContent = shown.names[index];
      name.classList.toggle('is-unnamed', shown.unnamed[index]);
      const cells = ownerDocument.createElement('span');
      cells.className = 'order-categories-cells';
      cells.textContent = formatCompactCount(shown.cells[index]);
      row.append(createRowGrip(ownerDocument, 'category', shown.names[index]), createGroupSwatch(shown.colors[index], ownerDocument), name, cells);
      return row;
    }));
    fitNames(dom.rows.querySelectorAll('.group-categories-category'));
    bindRowReorder({
      container: dom.rows,
      kind: 'category',
      nameAt: place => shown.names[shown.order[place]],
      move: (from, to) => {
        const next = [...shown.order];
        next.splice(to, 0, ...next.splice(from, 1));
        show(next);
      },
      signal: drawn.signal,
    });
  }

  /** Show the categories in `order`, as rows and as text. */
  function show(order) {
    shown.order = order;
    const { scrollTop } = dom.rows;
    drawRows();
    dom.rows.scrollTop = scrollTop;
    dom.text.value = order.map(index => shown.names[index]).join('\n');
    drawStatus();
  }

  const PRESETS = {
    default: () => inFile(),
    name: () => identity(orderByName(shown.names)),
    cells: () => identity(orderByCells(shown.cells)),
    reverse: () => [...orderNow().order].reverse(),
  };

  function showText(asText) {
    dom.text.hidden = !asText;
    dom.rows.hidden = asText;
    dom.asText.setAttribute('aria-pressed', String(asText));
  }

  /** Open the dialog for the categorical obs field at `fieldIndex`. */
  function open(fieldIndex, opener = null) {
    const field = state.getFields()[fieldIndex];
    if (field?.kind !== 'category' || !Array.isArray(field.categories)) return;
    shown = {
      key: field.key,
      names: field.categories.map(categoryDisplayName),
      unnamed: field.categories.map(isUnnamedCategory),
      colors: field.categories.map((_, index) => rgbToCss(state.getColorForCategory(field, index))),
      cells: state.computeCategoryCountsForField(field).total,
      order: [],
    };
    busy = false;
    dom.source.textContent = `${field.key}: the order its categories are listed in, everywhere.`;
    showText(false);
    show([...categoryOrderOf(field)]);
    owner.open(opener);
  }

  async function apply() {
    const { order, unknown } = orderNow();
    if (busy || unknown.length > 0) return;
    const opening = owner.opening();
    const { key } = shown;
    busy = true;
    drawStatus();
    try {
      await actions.dispatch('category.order', {
        field: { source: 'obs', key },
        order: order.every((index, place) => index === place) ? 'default' : order.map(index => shown.names[index]),
      });
      opening.close();
    } catch (error) {
      if (opening.isShown()) {
        busy = false;
        drawStatus();
      }
      if (opening.isShown() && error instanceof ActionRefused && !isQuietFailure(error)) dom.status.textContent = failureSentence(error);
      else reportActionFailure(error, { failure: `The categories of ${quoteName(key)} could not be ordered`, category: 'filter' });
    }
  }

  dom.presets.addEventListener('click', event => {
    const preset = event.target.closest('button[data-order]')?.dataset.order;
    if (preset !== undefined) show(PRESETS[preset]());
  }, { signal });
  dom.asText.addEventListener('click', () => {
    const asText = dom.text.hidden;
    if (!asText) show([...orderNow().order]);
    showText(asText);
    if (asText) dom.text.focus();
    drawStatus();
  }, { signal });
  dom.text.addEventListener('input', drawStatus, { signal });
  dom.form.addEventListener('submit', event => {
    event.preventDefault();
    void apply();
  }, { signal });

  return {
    open,
    destroy() {
      drawn.abort();
      controller.abort();
      owner.destroy();
    },
  };
}
