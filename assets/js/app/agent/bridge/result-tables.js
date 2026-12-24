/**
 * @fileoverview A list of like objects as a table: its columns once and a row
 * for each, the shape `analysis.result` answers in. A model pays for every
 * character of a result, and in a list of fields, groups or steps the names
 * said again by each object are much of it.
 *
 *     [{"label":"T","cells":7},{"label":"B","cells":3},{"label":"NK","cells":2}]
 *     {"columns":["label","cells"],"rows":[["T",7],["B",3],["NK",2]]}
 *
 * - Nothing is left out: `asLists` gives back what `asTables` was given. A
 *   key only some of the objects have is a column whose name ends in `?`,
 *   null in the row of one without it; where such an object holds a null of
 *   its own there, the list stays a list.
 * - A value every row shares is said in every row: told once beside the
 *   table, it is read as missing (the developer docs, "Decisions: agents").
 * - A list of fewer than `TABLE_MIN_ROWS`, and one a table would not make
 *   shorter, stays as it is.
 *
 * One place makes the tables (`mcp-content.js` `toolResultOf`), so every tool
 * answers so, in the chat and to every outside agent; `resultValueOf` beside
 * it reads them, and the Python package does (`_agent_viewer.py`).
 *
 * @module app/agent/bridge/result-tables
 */

/** The fewest objects a table is made of. */
const TABLE_MIN_ROWS = 3;

/** The end of a column's name that only some rows have. */
const SOME_ROWS = '?';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `list`, whose values are written already, as a table, or null where it is none. */
function tableOf(list) {
  if (list.length < TABLE_MIN_ROWS || !list.every(isObject)) return null;
  const keys = [...new Set(list.flatMap(item => Object.keys(item)))];
  if (keys.some(key => key.endsWith(SOME_ROWS))) return null;
  const partial = new Set(keys.filter(key => !list.every(item => Object.hasOwn(item, key))));
  if (list.some(item => [...partial].some(key => Object.hasOwn(item, key) && item[key] === null))) return null;
  return {
    columns: keys.map(key => (partial.has(key) ? `${key}${SOME_ROWS}` : key)),
    rows: list.map(item => keys.map(key => (Object.hasOwn(item, key) ? item[key] : null))),
  };
}

/** `json` with `write` done to each value it holds: an object keeps its own keys, `__proto__` among them. */
function eachValue(json, write) {
  if (Array.isArray(json)) return json.map(write);
  return Object.fromEntries(Object.entries(json).map(([key, value]) => [key, write(value)]));
}

/**
 * `json` with each of its lists of like objects as a table, where that is shorter.
 * @param {unknown} json - A JSON value
 * @returns {unknown}
 */
export function asTables(json) {
  if (json === null || typeof json !== 'object') return json;
  const written = eachValue(json, asTables);
  const table = Array.isArray(written) ? tableOf(written) : null;
  return table !== null && JSON.stringify(table).length < JSON.stringify(written).length ? table : written;
}

/** Whether `json` is a table `asTables` wrote: no action answers with an object of these two keys alone (a test holds it). */
function isTable(json) {
  const { columns, rows, ...more } = json;
  return Array.isArray(columns) && Array.isArray(rows) && Object.keys(more).length === 0;
}

/**
 * What `asTables` was given, from what it wrote.
 * @param {unknown} json
 * @returns {unknown}
 */
export function asLists(json) {
  if (json === null || typeof json !== 'object') return json;
  if (Array.isArray(json) || !isTable(json)) return eachValue(json, asLists);
  const { columns, rows } = /** @type {{columns: string[], rows: unknown[][]}} */ (json);
  return rows.map(row => Object.fromEntries(columns.flatMap((column, index) => {
    const partial = column.endsWith(SOME_ROWS);
    if (partial && row[index] === null) return [];
    return [[partial ? column.slice(0, -SOME_ROWS.length) : column, asLists(row[index])]];
  })));
}
