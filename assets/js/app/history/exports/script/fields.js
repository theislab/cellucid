/**
 * @fileoverview What a step did to the fields of the cells, as lines of
 * pandas: a column or a category renamed, categories merged, grouped or put
 * in order, a number cut into ranges, a column copied. A column Cellucid
 * alone holds (made from highlight pages, by a vote, pushed by a notebook)
 * is read from the session file instead (`asked`), as is a cut whose bounds
 * its reader is not told: a bound can be one cell's value.
 *
 * @module app/history/exports/script/fields
 */

import { sameValue as same } from '../../../state/domains/same-value.js';
import { columnCode, fieldName } from './names.js';
import { python } from './python.js';

/** The lines that make a field of the person's own, or null for one only its session holds. */
function madeField(item, from, data, layer) {
  const target = `${data}.obs[${python(item.key)}]`;
  const { operation } = item;
  const relabel = names => [`${target} = renamed(${columnCode(data, from)}, ${python(names)})`];
  switch (operation?.type) {
    case 'merge-categories': return relabel({ [operation.fromCategoryLabel]: operation.mergedCategoryLabel, [operation.toCategoryLabel]: operation.mergedCategoryLabel });
    case 'delete-to-unassigned': return relabel({ [operation.deletedCategoryLabel]: operation.unassignedLabel });
    case 'group-categories': {
      const names = Object.fromEntries(operation.groups.flatMap(({ label, categories }) => categories.map(name => [name, label])));
      if (operation.restLabel === null) return relabel(names);
      const kept = `${columnCode(data, from)}.isin(${python(Object.keys(names))}) | ${columnCode(data, from)}.isna()`;
      return [`${target} = renamed(${columnCode(data, from)}.astype(object).where(${kept}, ${python(operation.restLabel)}), ${python(names)})`];
    }
    case 'cut': {
      const values = item.sourceField?.kind === 'gene-expression'
        ? `sc.get.obs_df(${[data, python([from]), ...layer()].join(', ')})[${python(from)}]` : columnCode(data, from);
      return [`${target} = pd.cut(${values}, [-np.inf, ${operation.edges.join(', ')}, np.inf], labels=${python(item.categories)})`];
    }
    case 'copy-field': {
      if (item.sourceField?.kind === 'gene-expression' || operation.source === 'var') return [`${target} = sc.get.obs_df(${[data, python([from]), ...layer()].join(', ')})[${python(from)}]`];
      return [`${target} = ${columnCode(data, from)}`];
    }
    default: return null;
  }
}

/** Two lists of categories of one column as the names that changed, or null where they are not the same ones renamed. */
function namesChanged(before, after) {
  if (before.length !== after.length) return null;
  return Object.fromEntries(before.flatMap((name, index) => (name === after[index] ? [] : [[name, after[index]]])));
}

/**
 * What a step did to the fields.
 *
 * @param {{before: any, after: any, params: any, data: string, layer: () => string[], elsewhere?: string|null, withheld?: boolean}} of -
 *   `before`, `after`: the `field-overlays` values around it; `params`: the step's; `elsewhere`: the modality its
 *   genes are of, where the script holds another; `withheld`: for a reader sent names and summaries only
 * @returns {{lines: string[], asked: string[], columns: string[], left: string[]}} `asked`: the columns to read from
 *   the session; `columns`: those the lines write; `left`: what the lines do not say
 */
export function fieldEdits({ before, after, params, data, layer, elsewhere = null, withheld = false }) {
  const lines = [];
  const left = [];
  const asked = [];
  /** The columns written. */
  const columns = [];
  const user = new Map((before?.userFields ?? []).map(item => [item.id, item]));
  /** The field a new one was made from: the one its action named, as it was called then, else its root column. */
  const madeFrom = item => params?.field?.key ?? item.operation?.sourceKey ?? item.sourceField?.sourceKey ?? null;
  /** Write the lines that make a field of another, or ask the session for it. */
  const make = (item, from) => {
    const untold = withheld && item.operation?.type === 'cut';
    if (untold) left.push(`the bounds ${item.key} was cut at, which are not told while the dataset is set to names and summaries only`);
    const foreign = elsewhere !== null && (item.sourceField?.kind === 'gene-expression' || item.operation?.source === 'var');
    const made = from === null || untold || foreign ? null : madeField(item, from, data, layer);
    if (made === null) asked.push(item.key);
    else lines.push(...made);
  };
  for (const item of after.userFields) {
    const was = user.get(item.id);
    if (item.deleted === true || (was !== undefined && same(was, item))) continue;
    columns.push(item.key);
    if (was === undefined || was.deleted === true) {
      make(item, madeFrom(item));
      continue;
    }
    if (was.key !== item.key) lines.push(`${data}.obs = ${data}.obs.rename(columns=${python({ [was.key]: item.key })})`);
    if (same(was.codes, item.codes) && item.categories !== undefined) {
      const names = namesChanged(was.categories, item.categories);
      if (names !== null && Object.keys(names).length > 0) lines.push(`${data}.obs[${python(item.key)}] = renamed(${data}.obs[${python(item.key)}], ${python(names)})`);
    } else if (!same(was.operation, item.operation) || !same(was.codes, item.codes)) {
      make(item, item.key);
    }
    if (item.order !== undefined && !same(was.order, item.order)) lines.push(`${data}.obs[${python(item.key)}] = ordered(${data}.obs[${python(item.key)}], ${python(item.order.map(String))})`);
  }
  const nameNow = ref => fieldName(after, ref);
  const nameWas = ref => fieldName(before, ref);
  for (const { source, key } of [...after.renamedFields, ...(before?.renamedFields ?? [])]) {
    const [was, now] = [nameWas({ source, key }), nameNow({ source, key })];
    if (was === now) continue;
    columns.push(was, now);
    const line = source === 'var' ? `${data}.var_names = ${data}.var_names.to_series().replace(${python({ [was]: now })})` : `${data}.obs = ${data}.obs.rename(columns=${python({ [was]: now })})`;
    if (!lines.includes(line)) lines.push(line);
  }
  /** Each category called otherwise now than before, by field. */
  const renamedNow = new Map();
  const shownAs = (value, entry) => value?.renamedCategories.find(each => each.source === entry.source && each.field === entry.field && each.category === entry.category)?.name ?? String(entry.category);
  for (const entry of [...after.renamedCategories, ...(before?.renamedCategories ?? [])]) {
    const [was, now] = [shownAs(before, entry), shownAs(after, entry)];
    if (was !== now) renamedNow.set(entry.field, { ...renamedNow.get(entry.field), [was]: now });
  }
  for (const [field, names] of renamedNow) {
    columns.push(nameNow({ source: 'obs', key: field }));
    const column = `${data}.obs[${python(nameNow({ source: 'obs', key: field }))}]`;
    lines.push(`${column} = renamed(${column}, ${python(names)})`);
  }
  for (const entry of after.categoryOrders ?? []) {
    const was = before?.categoryOrders?.find(each => each.source === entry.source && each.field === entry.field);
    if (was !== undefined && same(was.categories, entry.categories)) continue;
    const column = `${data}.obs[${python(nameNow({ source: entry.source, key: entry.field }))}]`;
    lines.push(`${column} = ordered(${column}, ${python(entry.categories.map(category => shownAs(after, { source: entry.source, field: entry.field, category })))})`);
  }
  return { lines, asked, columns, left };
}
