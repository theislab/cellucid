/**
 * @fileoverview The head of an analysis's result: the rows a read gives that
 * names no number of its own (`analysis.result` without `top`), and those a
 * run answers an agent with.
 *
 * A result counts its rows a group (each group's markers, each side of a
 * comparison), so one number for all would be a page of a few groups or a
 * book of many. The head is about as many rows whatever the groups, and
 * still some of every group.
 *
 * Pure (importable in Node).
 * @module analysis/shared/result-head
 */

/** About how many rows a head has in all. */
export const HEAD_ROWS = 40;

/** The fewest rows it has of each group (where the result has as many). */
export const HEAD_ROWS_OF_EACH = 5;

/**
 * The head of a table read by how many rows of each group it gives: with as
 * many of each as come to `HEAD_ROWS` in all, and never fewer than
 * `HEAD_ROWS_OF_EACH`. A group may have fewer rows than are asked for, so the
 * number is found by asking.
 *
 * @template {{rows: ReadonlyArray<unknown>}} Table
 * @param {(top: number) => Table} read
 * @returns {Table}
 */
export function headOf(read) {
  let top = HEAD_ROWS;
  let table = read(top);
  while (table.rows.length > HEAD_ROWS && top > HEAD_ROWS_OF_EACH) {
    top = Math.max(HEAD_ROWS_OF_EACH, Math.floor(top * HEAD_ROWS / table.rows.length));
    table = read(top);
  }
  return table;
}
