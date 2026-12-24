/**
 * @fileoverview The options of a select that lists what the data holds, drawn
 * alike wherever a form has one (`render-options-form.js`, the field of a
 * cell in `cell-control.js`, the field of some categories in
 * `categories-picker.js`): each choice by its name, under the heading that
 * says where it is from ("Computed", "Your fields"), one the data rules out
 * disabled with why, one held that the data no longer offers under "Missing",
 * and a select whose options are the same left as it is.
 *
 * @module analysis/ui/components/select-options
 */

import { MISSING_HEADING } from '../../../ui/components/control-mark.js';

/** A choice the data rules out, as its control shows it: its label, then why ("Seurat v3 · needs counts"). */
export function unusableLabel(label, reason) {
  return `${label} · ${reason}`;
}

/** A value held that the choices no longer offer, after them: its name alone, under a heading that says it is missing. */
export function missingOption(value, label = value) {
  const group = document.createElement('optgroup');
  group.label = MISSING_HEADING;
  group.append(optionElement(value, label));
  return group;
}

/** One `<option>`; a choice the data rules out is drawn disabled, with its reason in its label. */
export function optionElement(value, label, unusable = null) {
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
 * @param {Array<HTMLOptionElement|HTMLOptGroupElement>} last - What comes after them (a value the data no longer offers)
 * @returns {Array<HTMLOptionElement|HTMLOptGroupElement>}
 */
export function choiceChildren(first, choices, last) {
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
 * stays as it is. What is chosen is then set by its value or its place, for
 * an element given here may not be the one shown.
 *
 * @param {HTMLSelectElement} select
 * @param {Array<HTMLOptionElement|HTMLOptGroupElement>} children
 */
export function setOptions(select, children) {
  const now = [...select.options].map(optionShape);
  const next = children.flatMap(child => (child instanceof HTMLOptGroupElement ? [...child.children] : [child])).map(optionShape);
  const same = now.length === next.length && now.every((shape, at) => shape.every((part, i) => part === next[at][i]));
  if (!same) select.replaceChildren(...children);
}
