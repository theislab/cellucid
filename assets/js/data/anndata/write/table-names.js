/**
 * The names of a table as a copy writes them, where they are not the ones it
 * is stored with: its columns' (`namedColumns`: a person's name for a gene
 * program, in the usages of the cells and the scores of the genes alike), and
 * those its text holds (`renamedTable`).
 *
 * A table of `uns` whose text names the categories of an obs column (an
 * `uns.table` element, `app/compute/structures.js`: the sender and the
 * receiver of an interaction), presented with those categories under the
 * names a copy gives them. The copy reads it as it reads the table it
 * stands for (`copy.js`), a range of rows at a time.
 *
 * Text is read however the object stores it: anndata's array of text, a
 * nullable one, or a categorical (pandas users make one of a column that
 * repeats itself), whose categories alone are named anew.
 *
 * @module data/anndata/write/table-names
 */

import { isArrayNode, isGroup } from '../../../formats/store.js';
import { attributeValue, encodingType, textArrayOf } from '../elements.js';
import { valueArray, viewArray, viewGroup } from '../views/view-nodes.js';

/**
 * @typedef {Object} TableNames - What of a table a copy names anew
 * @property {ReadonlyArray<string>} columns - Its columns that name categories
 * @property {ReadonlyMap<string, string>} names - Each category's name in the table to the one it is written under;
 *   every name at once, so two may change places
 */

/** Whether a table's column holds text, as one of the kinds `renamedTable` reads. */
export const holdsText = column => column !== null && column !== undefined
  && (textArrayOf(column) !== null || (isGroup(column) && encodingType(column) === 'categorical'));

/** A group with some of its members presented otherwise. */
const withMembers = (group, members) => viewGroup({
  path: group.path,
  real: group,
  attrs: group.attrs,
  children: () => new Map(group.keys().map(key => [key, () => (members.has(key) ? members.get(key)(group.get(key)) : group.get(key))])),
});

/**
 * The table with its columns that name categories naming them anew.
 *
 * @param {Object} table - A `dataframe` group
 * @param {TableNames} change
 * @returns {Object}
 */
export function renamedTable(table, { columns, names }) {
  const text = array => viewArray(array, {
    read: async (selection, options) => Array.from(await array.read(selection, options), value => names.get(value) ?? value),
  });
  const column = node => {
    if (isArrayNode(node)) return text(node);
    return withMembers(node, new Map([[encodingType(node) === 'categorical' ? 'categories' : 'values', text]]));
  };
  return withMembers(table, new Map(columns.map(name => [name, column])));
}

/**
 * The table with its columns called `names`, by their places in the order it
 * declares them.
 *
 * @param {Object} table - A `dataframe` group
 * @param {ReadonlyArray<string>} names - One a column
 * @returns {Object}
 */
export function namedColumns(table, names) {
  const to = new Map(attributeValue(table, 'column-order').map((name, place) => [String(name), names[place]]));
  return viewGroup({
    path: table.path,
    real: table,
    attrs: { ...table.attrs, 'column-order': [...names] },
    ownAttributes: ['column-order'],
    children: () => new Map(table.keys().map(key => [to.get(key) ?? key, () => table.get(key)])),
  });
}

/**
 * An element with every value of it read: the same node, its arrays in
 * memory. What a save into a folder writes in place of the folder's own
 * element, whose files it removes first.
 *
 * @param {Object} node
 * @param {Object} readOptions
 * @returns {Promise<Object>}
 */
export async function elementInMemory(node, readOptions) {
  if (isArrayNode(node)) {
    const { path, dtype, shape, attrs } = node;
    return valueArray({ path, dtype, shape, attrs, values: await node.read(undefined, readOptions) });
  }
  await node.load(undefined, readOptions);
  const members = [];
  for (const key of node.keys()) members.push([key, await elementInMemory(node.get(key), readOptions)]);
  return viewGroup({ path: node.path, attrs: node.attrs, children: new Map(members.map(([key, member]) => [key, () => member])) });
}
