/**
 * @fileoverview What a history's script calls the columns, the cells and the
 * genes: a field as it is called at a step, a column as an expression of an
 * AnnData, and the cells a view shows as conditions on `obs`.
 *
 * A condition says what the recorded filters say, and what only the page
 * knows is answered apart (`left`), so the script can name it: a sample of a
 * category's cells, the outliers of a category in the plot, cells hidden one
 * by one.
 *
 * @module app/history/exports/script/names
 */

import { formatCountOf } from '../../../../utils/format-units.js';
import { getBasePageIdFromRestOf, isRestOfPageId } from '../../../analysis/shared/page-derivation-utils.js';
import { highlightColumn } from '../../model.js';
import { python } from './python.js';

/**
 * A field as it is called at a moment of the history, by how a state's value
 * names it (`state/domains/fields.js`).
 *
 * @param {any} overlays - The `field-overlays` value then
 * @param {{source: string, key?: string, user?: string}} ref
 * @returns {string|null} null for a field the value does not hold
 */
export function fieldName(overlays, ref) {
  if (ref.user !== undefined) return overlays?.userFields.find(item => item.id === ref.user)?.key ?? null;
  return overlays?.renamedFields.find(entry => entry.source === ref.source && entry.key === ref.key)?.name ?? ref.key ?? null;
}

/** A column of an element, as the fields list names one: `X_pca[3]`, `palantir_fate_probabilities[Beta]`. */
const ELEMENT_COLUMN = /^([A-Za-z0-9_.-]+)\[(.+)\]$/;

/**
 * A field of the cells as an expression of an AnnData.
 *
 * @param {string} data
 * @param {string} name
 */
export function columnCode(data, name) {
  const of = ELEMENT_COLUMN.exec(name);
  if (of === null) return `${data}.obs[${python(name)}]`;
  const held = `${data}.obsm[${python(of[1])}]`;
  // A number is the place of a column in an array, or the name of one in a table (a chromosome's arm).
  return /^\d+$/.test(of[2]) ? `pd.DataFrame(${held}, index=${data}.obs_names).rename(columns=str)[${python(of[2])}]` : `${held}[${python(of[2])}]`;
}

/**
 * The columns of the dataset whose groups a state's filters and its changes
 * of the fields name, each by the key the state has for it. The lines name a
 * group by its text, as Cellucid shows it, whatever the column holds.
 *
 * @param {{filters: any, overlays: any}} state - The values then
 * @returns {string[]}
 */
export function groupsNamed({ filters, overlays }) {
  const hidden = (filters?.views ?? []).flat().filter(entry => entry.hidden !== undefined).map(({ field }) => (field.user === undefined ? field : { source: 'obs', key: fieldName(overlays, field) }));
  return [
    ...hidden.filter(({ source, key }) => source === 'obs' && typeof key === 'string').map(({ key }) => key),
    ...[...(overlays?.renamedCategories ?? []), ...(overlays?.categoryOrders ?? [])].filter(({ source }) => source === 'obs').map(({ field }) => field),
    ...(overlays?.userFields ?? []).filter(item => item.deleted !== true && item.operation !== undefined && item.sourceField?.kind === 'categorical-obs')
      .flatMap(({ operation, sourceField }) => [operation.sourceKey, sourceField?.sourceKey]).filter(key => typeof key === 'string'),
  ];
}

/**
 * The lines that call the groups of some columns of an AnnData as Cellucid
 * shows them (`as_shown`).
 *
 * @param {string} data
 * @param {string[]} names
 * @returns {string[]}
 */
export function asShownCode(data, names) {
  const plain = names.filter(name => !ELEMENT_COLUMN.test(name));
  // A column of an array is numbers; one of a table may hold groups.
  const tables = names.filter(name => ELEMENT_COLUMN.test(name) && columnCode(data, name).startsWith(`${data}.`));
  return [
    ...(plain.length > 1 ? [`for name in ${python(plain)}:`, `    ${data}.obs[name] = as_shown(${data}.obs[name])`] : plain.map(name => `${data}.obs[${python(name)}] = as_shown(${data}.obs[${python(name)}])`)),
    ...tables.map(name => `${columnCode(data, name)} = as_shown(${columnCode(data, name)})`),
  ];
}

/**
 * How the script calls an element: an element of one modality of a MuData on the cells is `<modality>:<name>`, as the
 * page names it and as `cells_of` (`python.js`) holds it; any other by its own name.
 *
 * @param {{slot: string, key: string, modality?: string|null}} element
 */
export const elementName = ({ slot, key, modality }) => (typeof modality === 'string' && ['obs', 'obsm', 'obsp'].includes(slot) ? `${modality}:${key}` : key);

/**
 * The cells a view shows.
 *
 * @param {{filters: any, visibility: any, overlays: any, view: number, elsewhere?: string|null, withheld?: boolean}} state - The
 *   values then, and the view's place; `elsewhere`: the modality its genes are of, where the script holds another; `withheld`: for a reader sent names and summaries only, since a range's bound left at the field's
 *   own end is one cell's value
 * @param {string} data - The object the conditions are of
 * @param {() => string[]} layer - The layer argument of the values genes are shown in
 * @returns {{conditions: string[], left: string[]}}
 */
export function shownCells({ filters, visibility, overlays, view, elsewhere = null, withheld = false }, data, layer) {
  const conditions = [];
  const left = [];
  for (const entry of filters?.views?.[view] ?? []) {
    if (entry.off === true) continue;
    const name = fieldName(overlays, entry.field);
    if (name === null) continue;
    if (elsewhere !== null && entry.field.source === 'var') {
      left.push(`the range of ${name}, a feature of the modality ${elsewhere}, which the script does not hold`);
      continue;
    }
    const column = entry.field.source === 'var'
      ? `sc.get.obs_df(${[data, python([name]), ...layer()].join(', ')})[${python(name)}]` : columnCode(data, name);
    if (entry.hidden !== undefined) conditions.push(`~${column}.isin(${python(entry.hidden.map(String))})`);
    if (entry.missingHidden === true) conditions.push(`${column}.notna()`);
    if (entry.range !== undefined && withheld) left.push(`the range of ${name}, whose bounds are not told while the dataset is set to names and summaries only`);
    else if (entry.range !== undefined) conditions.push(`${column}.between(${entry.range.min}, ${entry.range.max})`);
    for (const { category, count } of entry.limits ?? []) left.push(`only ${formatCountOf(count, 'cell')} of ${python(String(category))} (${name}) were shown, drawn by Cellucid`);
    if (entry.outlier !== undefined && entry.outlierOff !== true) left.push(`cells far from their category's middle in the plot were hidden (${name})`);
  }
  const hidden = visibility?.views?.[view]?.length ?? 0;
  if (hidden > 0) left.push(`${formatCountOf(hidden, 'cell')} ${hidden === 1 ? 'was' : 'were'} hidden one by one`);
  return { conditions, left };
}

/**
 * The cells of a highlight page as a condition on the columns that applying
 * the session writes, one for each of its groups that is on.
 *
 * @param {any} highlights - The value then
 * @param {string} id - A page's, or its rest's (every cell not on it)
 * @param {string} data
 * @returns {{condition: string, columns: string[], name: string}|null}
 */
export function pageCells(highlights, id, data) {
  const rest = isRestOfPageId(id);
  const page = highlights?.pages.find(each => each.id === (rest ? getBasePageIdFromRestOf(id) : id));
  if (page === undefined) return null;
  const columns = page.groups.filter(group => group.enabled !== false).map(group => highlightColumn(page.name, page.id, group.label, group.id));
  const any = columns.length === 1 ? `${data}.obs[${python(columns[0])}]` : `${data}.obs[${python(columns)}].any(axis=1)`;
  return { condition: rest ? `~${any}` : any, columns, name: rest ? `the rest of ${page.name}` : page.name };
}

/** How many cells a run read, as the end of a line. */
export const cellsSaid = count => (Number.isSafeInteger(count) ? `  # ${formatCountOf(count, 'cell')} in Cellucid` : '');

/** How a result records the library's own tables its genes were found by: `gene-names-human 2026-12-01`. */
const OWN_TABLE = /^(gene-names|orthologs)-[a-z-]+ [0-9A-Za-z._-]+$/;

/**
 * The library's tables a result's genes were found by, wherever its record
 * says them.
 *
 * @param {unknown} record
 * @returns {{names: string|null, orthologs: string|null}} Each as the path of its file in the library
 */
export function tablesRead(record) {
  const found = { names: null, orthologs: null };
  const look = value => {
    if (typeof value === 'string') {
      const kind = OWN_TABLE.exec(value)?.[1];
      if (kind === undefined) return;
      const [entry, version] = value.split(' ');
      found[kind === 'orthologs' ? 'orthologs' : 'names'] = `${entry}/${version}/${entry}.tsv.gz`;
    } else if (value !== null && typeof value === 'object' && !ArrayBuffer.isView(value)) Object.values(value).forEach(look);
  };
  look(record);
  return found;
}

/**
 * The obs column an analysis took each cell's total from, which it scaled
 * the cells or sized the samples by; null where it summed the genes itself.
 *
 * @param {any} result - An analysis's result as the state holds it: its objects written as `keys` and `values`
 * @returns {string|null}
 */
export function totalsColumn(result) {
  let found = null;
  const look = value => {
    if (found !== null || value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
    const { keys, values } = value;
    if (Array.isArray(keys) && Array.isArray(values)) {
      const at = keys.includes('totals') && keys.includes('normalize') ? keys.indexOf('field') : keys.indexOf('libraryField');
      if (at >= 0 && typeof values[at] === 'string') found = values[at];
    }
    Object.values(value).forEach(look);
  };
  look(result?.payload);
  return found;
}
