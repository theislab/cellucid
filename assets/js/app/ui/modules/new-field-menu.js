/**
 * @fileoverview New field from this one (Color by, the first button of each of
 * its rows, named for what the row holds): a menu of the fields that can be
 * made from the one the row holds, each with what it makes. The three rows
 * share the words, so what one makes is called the same in another, and an
 * item that opens a window has the window's name.
 *
 * What cannot be made now stays listed, off, with why in the place of what it
 * makes. The menu's look, keys and focus are `openMenu`'s; a dialog an item
 * opens gives the focus back to the row's button.
 *
 * @module ui/modules/new-field-menu
 */

import { openMenu } from '../components/menu.js';

/** What can be made from a field, in the order a row lists them. */
const MAKES = {
  duplicate: { label: 'Duplicate', makes: 'The same field, yours to rename and change' },
  cut: { label: 'Cut into ranges…', makes: 'Categories from ranges of its values, such as low and high' },
  group: { label: 'Group categories…', makes: 'Several categories as one, such as clusters by cell type' },
  combine: { label: 'Combine with another field…', makes: 'A category for each combination cells have' },
  table: { label: 'Add facts from a table…', makes: 'What a CSV says of each category, such as age or dose' },
};

/**
 * Open the menu of a row's button.
 *
 * @param {HTMLElement} button
 * @param {Partial<Record<keyof typeof MAKES, {run: () => void, refusal?: string|null}>>} offers - What this row can make; `refusal`: why
 *   it cannot now
 */
export function openNewFieldMenu(button, offers) {
  const items = Object.entries(MAKES).flatMap(([name, { label, makes }]) => {
    const offer = offers[/** @type {keyof typeof MAKES} */ (name)];
    if (offer === undefined) return [];
    const refusal = offer.refusal ?? null;
    return [{ label, hint: refusal ?? makes, title: refusal ?? '', disabled: refusal !== null, run: offer.run }];
  });
  openMenu({ anchor: button, items, label: button.title, className: 'new-field-menu' });
}
