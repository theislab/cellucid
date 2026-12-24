/**
 * @fileoverview The `highlights` state domain: highlight pages and their
 * groups of cells.
 *
 * Value:
 *
 *     {active: pageId|null,              // the page shown
 *      pages: [{
 *        id, name, color: '#rrggbb',
 *        groups: [{
 *          id, type, label, enabled,      // type: annotation, lasso, knn, proximity,
 *                                         //   combined, category, range
 *          cells: Uint32Array,            // original positions, ascending (cell-positions.js)
 *          field?: {source, key, of?},    // category and range groups: the field they
 *          category?: label,              //   were made from (its key as shown; `of`:
 *          range?: {min, max},            //   its numbered groups, `fields.js`), the
 *                                         //   category, or the range
 *          known?: count                  // where the field follows a gene (its range, a
 *                                         //   category of a cut of it): how many open cells,
 *                                         //   the first ones, the gene was known for
 *        }, …]
 *      }, …]}
 *
 * Page and group ids are kept (`page_<n>`, `highlight_<n>`): analysis
 * settings name pages by id, and a restored page is the same page. The id
 * counters are not part of the value; a restore never lowers them, so an id
 * is never reused on another branch.
 *
 * Python and R read this shape from a saved history to apply highlights to an
 * AnnData (`apply_cellucid_session_to_anndata`, `cellucid_apply_session`):
 * each group's label and its cells by original position.
 *
 * Restore lays each group's cells over the cells open now (a cell that is not
 * open is not shown; a group keeps it, one with no cell open too), binds a
 * category or range group to its field by name, and publishes the pages as a
 * session restore does (`_recomputeHighlightArray`, the page and highlight
 * events). A group made from one of a column's numbered groups, which came out
 * different here, keeps its cells and its label and names no category.
 *
 * @module app/state/domains/highlights
 */

import { openCellList, originalCellList } from './cell-positions.js';
import { sameValue } from './same-value.js';
import { leftOutOf, loadFields, showsGroupsOf, whenGenesListed } from './fields.js';
import { reportLeftOut } from './left-out.js';
import { pagesTaken } from './analysis.js';
import { createRestOfPageId } from '../../analysis/shared/page-derivation-utils.js';
import { cellsNamedBy } from '../../compute/methods/define-method.js';
import { scopesOfPage } from '../../analysis/shared/cell-scope.js';
import {
  DUPLICATE_CATEGORY_POSITION,
  describeCategory,
  indexCategoryPositions,
} from '../../session/schema-contract.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';

/** Each page's id in a value, with the id its canonical form gives it (`page_1`, … in order). */
function canonicalPageIds(value) {
  return new Map(value.pages.map((page, index) => [page.id, `page_${index + 1}`]));
}

/**
 * Each generated page id as another domain's value writes it, with what it
 * reads in canonical form (`idNames`, `app/actions/domains.js`): the page, the
 * cells outside it, and it as a scope of cells (`scopesOfPage`).
 */
export function pageIdNames(value) {
  return new Map([...canonicalPageIds(value)].flatMap(([id, name]) => {
    const names = scopesOfPage(name);
    return [[id, name], [createRestOfPageId(id), createRestOfPageId(name)], ...scopesOfPage(id).map((scope, at) => [scope, names[at]])];
  }));
}

/**
 * The value with its generated ids renamed in order (`page_1`, … and
 * `highlight_1`, …), what a comparison of two values made by the same steps
 * reads (`app/actions/domains.js` `canonical`): the counters behind the ids
 * are never lowered, so the same steps applied again make other ids. How many
 * cells a gene was read for (`known`) is the page's reading, no step's.
 */
export function canonicalHighlights(value) {
  const pages = canonicalPageIds(value);
  let group = 0;
  return {
    active: value.active === null ? null : (pages.get(value.active) ?? value.active),
    pages: value.pages.map(page => ({
      ...page, id: pages.get(page.id), groups: page.groups.map(({ known, ...each }) => ({ ...each, id: `highlight_${++group}`, ...(known === undefined ? {} : { known: null }) })),
    })),
  };
}

/**
 * Whether `b` is `a` but for the groups that follow a gene, which hold more
 * of its cells since it was read for more (`known`).
 */
function followedHighlights(a, b) {
  if (a.pages.length !== b.pages.length) return false;
  const without = value => ({
    ...value,
    pages: value.pages.map((page, p) => ({
      ...page,
      groups: page.groups.map((group, g) => {
        const [was, is] = [a, b].map(each => each.pages[p].groups[g]?.known);
        return was === undefined || is === undefined || is <= was ? group : { ...group, known: null, cells: null };
      }),
    })),
  });
  return sameValue(without(a), without(b));
}

/**
 * Count the ids of pages and groups on from before the first ones a step
 * made (its value `after`, of `before`), so that step applied again gives
 * them again (`remake`, `app/actions/domains.js`); the function answered
 * counts on from where the counters stood.
 */
function countFromBefore(state, before, after) {
  const pages = value => value.pages.map(page => page.id);
  const groups = value => value.pages.flatMap(page => page.groups.map(group => group.id));
  const counters = /** @type {const} */ ([['_highlightPageIdCounter', pages], ['_highlightIdCounter', groups]]);
  const ends = counters.map(([counter, idsOf]) => {
    const [had, has] = [before, after].map(value => idsOf(value).map(id => Number(id.slice(id.lastIndexOf('_') + 1))));
    const first = Math.min(...has.filter(id => !had.includes(id)));
    const stood = state[counter];
    if (Number.isFinite(first) && had.every(id => id < first)) state[counter] = first - 1;
    return () => { state[counter] = Math.max(state[counter], stood); };
  });
  return () => { for (const end of ends) end(); };
}

/**
 * Which part of the value a step read (`partRead`, `app/history/parts.js`):
 * the pages it took, by id, and whether it took their cells. A computation
 * and a field made from pages name them in their parameters, an analysis in
 * what its result was computed on or in its settings (`analysis.js`
 * `pagesTaken`). So a page made, changed or deleted beside them leaves the
 * step up to date, as does a rename, a color or the page shown. Undefined
 * (every page) for a step that names none, or one its pages do not hold.
 *
 * @param {{type: string|null, params: any, outcome: any, found: (domain: string) => any, left: (domain: string) => any}} of
 * @returns {{pages: string[], cells: boolean}|undefined}
 */
function highlightsPartRead(of) {
  if (of.type?.startsWith('analysis.')) return pagesTaken(of) ?? EVERY_PAGE;
  const names = of.type === 'field.create-from-pages' ? of.params.pages.map(each => each.page) : [cellsNamedBy(of.params?.cells).page];
  const there = of.found('highlights')?.pages ?? [];
  const ids = names.map(name => there.find(page => page.name === name)?.id);
  return ids.includes(undefined) ? EVERY_PAGE : { pages: ids, cells: true };
}

/** The part of a step whose record does not say which pages it took. */
const EVERY_PAGE = Object.freeze({ pages: null, cells: true });

/**
 * That part of a value (its shape): for each page the step took, the cells
 * of its groups switched on (a group switched off holds none of the page's
 * cells) by their digests, in the digests' order; null for a page that is
 * not there. Where any page may be what it took, those with cells. Undefined
 * for no value.
 *
 * @param {any} value
 * @param {{pages: Array<string|null>|null, cells: boolean}} which
 */
export function highlightsPart(value, which) {
  if (!Array.isArray(value?.pages)) return undefined;
  const cellsOf = page => page.groups.filter(group => group.enabled !== false).map(group => group.cells.$array).sort();
  if (which.pages === null) return value.pages.map(cellsOf).filter(cells => cells.length > 0);
  return which.pages.map(id => {
    const page = value.pages.find(each => each.id === id);
    return page === undefined ? null : which.cells ? cellsOf(page) : [];
  });
}

/** The part `which`, said of `value`, in the ids of the value's canonical form (`canonicalPart`, `app/actions/domains.js`). */
function canonicalHighlightsPart(which, value) {
  const ids = canonicalPageIds(value);
  return which.pages === null ? which : { ...which, pages: which.pages.map(id => ids.get(id) ?? null) };
}

/**
 * Bind field-owned highlight groups to the field and category they name.
 *
 * `fieldIndex` and `categoryIndex` are positions, and nothing pins a
 * position: re-exporting the same cells with one more obs column shifts every
 * field after it, and one more category every category after it.
 * `fieldKey` and `categoryName` are the stable identity, so both positions are
 * derived from the names, the way a filter is (`filters.js`).
 * A name that is gone is refused by name, never re-bound to whatever now sits
 * at the old position.
 *
 * @param {object} state
 * @param {{allowDeleted?: boolean}} [options] - Whether a deleted field binds
 *   (a history step restores a group whose field was deleted after it was
 *   made; a session file names only fields that are shown)
 * @returns {(group: {type: string, fieldKey: string, fieldSource: string, categoryName?: unknown}, context: string) =>
 *   {fieldIndex: number, categoryIndex: number|null}}
 */
export function createHighlightFieldBinder(state, { allowDeleted = false } = {}) {
  const lookups = new Map();
  // One name index per category field for the whole pass.
  const categoryPositions = new Map();

  function lookupFor(source) {
    let lookup = lookups.get(source);
    if (lookup !== undefined) return lookup;
    const data = source === 'obs' ? state.obsData : state.varData;
    if (data === null || typeof data !== 'object' || !Array.isArray(data.fields)) {
      throw new ContractError('highlight-field-inventory', `Highlight field binding requires the current ${source} field inventory.`);
    }
    /** By key, the positions of the fields of it: the one there is, and any deleted before its name was taken again. */
    lookup = { fields: data.fields, byKey: new Map() };
    data.fields.forEach((field, index) => {
      if (field === null || typeof field !== 'object' || typeof field.key !== 'string' || field.key.length === 0) {
        throw new ContractError('highlight-field-inventory-entry', `Current ${source} field inventory entry ${index} must be a field with a key.`);
      }
      const of = lookup.byKey.get(field.key) ?? [];
      if (field._isDeleted === true) of.push(index);
      else if (of.length > 0 && data.fields[of[0]]._isDeleted !== true) throw new ContractError('highlight-field-inventory-twice', `Current ${source} field inventory contains duplicate key "${field.key}".`);
      else of.unshift(index);
      lookup.byKey.set(field.key, of);
    });
    lookups.set(source, lookup);
    return lookup;
  }

  function positionsOf(field) {
    let positions = categoryPositions.get(field);
    if (positions === undefined) {
      positions = indexCategoryPositions(field.categories);
      categoryPositions.set(field, positions);
    }
    return positions;
  }

  /** Whether a group can be of `field`: its kind is the group's, and it has the group's category. */
  function isOf(field, { type, categoryName }) {
    return type === 'category' ? field.kind === 'category' && Array.isArray(field.categories) && positionsOf(field).has(categoryName) : field.kind === 'continuous';
  }

  return function bindHighlightField(group, context) {
    const source = group.fieldSource;
    const { fields, byKey } = lookupFor(source);
    const of = byKey.get(group.fieldKey) ?? [];
    // A group made of a field deleted since is of that one, whatever took its name.
    const fieldIndex = (of.length > 1 ? of.find(index => isOf(fields[index], group)) : undefined) ?? of[0];
    if (fieldIndex === undefined || (!allowDeleted && fields[fieldIndex]._isDeleted === true)) {
      throw Object.assign(new RangeError(
        `${context} was saved on the ${source} field "${group.fieldKey}", `
        + 'which the dataset that is open now does not have.'
      ), { code: 'highlight-field-gone' });
    }
    const field = fields[fieldIndex];
    const requiredKind = group.type === 'category' ? 'category' : 'continuous';
    if (field.kind !== requiredKind) {
      throw new ContractError('highlight-field-kind-changed',
        `${context} was saved on the ${source} field "${group.fieldKey}" as a `
        + `${requiredKind} field, and that field is "${String(field.kind)}" in `
        + 'the dataset that is open now.'
      );
    }
    if (group.type !== 'category') return { fieldIndex, categoryIndex: null };
    if (!Array.isArray(field.categories)) {
      throw new ContractError('highlight-category-inventory', `${context} requires the category inventory of the ${source} field "${group.fieldKey}".`);
    }
    const categoryIndex = positionsOf(field).get(group.categoryName);
    // Refused for every field: a category group holds cells of its category,
    // and it is restored on the cells it was made on, so they hold it.
    if (categoryIndex === undefined) {
      throw Object.assign(new RangeError(
        `${context} was saved on the category ${describeCategory(group.categoryName)} of the ${source} field `
        + `"${group.fieldKey}", which that field no longer has.`
      ), { code: 'highlight-category-gone' });
    }
    if (categoryIndex === DUPLICATE_CATEGORY_POSITION) {
      throw new ContractError('highlight-category-ambiguous',
        `${context} names the category ${describeCategory(group.categoryName)} of the ${source} field `
        + `"${group.fieldKey}", and that field lists it more than once.`
      );
    }
    return { fieldIndex, categoryIndex };
  };
}

/**
 * The obs fields that category groups name whose categories are found only
 * when they are loaded (a text or boolean column): loaded before binding.
 *
 * @param {object} state
 * @param {Iterable<{type: string, fieldSource: string, fieldKey: string}>} groups
 * @returns {number[]} Their positions
 */
function fieldsToLoadForHighlightBinding(state, groups) {
  const fields = Array.isArray(state.obsData?.fields) ? state.obsData.fields : [];
  const named = new Set([...groups].filter(group => group.type === 'category' && group.fieldSource === 'obs').map(group => group.fieldKey));
  return fields.flatMap((field, index) => (named.has(field?.key) && field.kind === 'category' && field.categories === null ? [index] : []));
}

function suffixOf(id, prefix) {
  const match = new RegExp(`^${prefix}([1-9]\\d*)$`).exec(id);
  return match === null ? 0 : Number(match[1]);
}

/** One group as a value holds it; `fields`: the obs fields, which name the numbered groups they show. */
function captureGroup(group, identity, fields) {
  const out = {
    id: group.id,
    type: group.type,
    label: group.label,
    enabled: group.enabled !== false,
    cells: originalCellList(identity, group.cellIndices),
  };
  if (group.type === 'category') {
    const of = group.fieldSource === 'obs' ? fields[group.fieldIndex]?._groupsOf ?? null : null;
    out.field = { source: group.fieldSource, key: group.fieldKey, ...(of === null ? {} : { of }) };
    out.category = group.categoryName;
  } else if (group.type === 'range') {
    out.field = { source: group.fieldSource, key: group.fieldKey };
    out.range = { min: group.rangeMin, max: group.rangeMax };
  }
  if (group.known !== undefined) out.known = group.known;
  return out;
}

/** Two values' pages and groups compared, the cells by content. */
function sameHighlights(a, b) {
  if (a.active !== b.active || a.pages.length !== b.pages.length) return false;
  for (let p = 0; p < a.pages.length; p++) {
    const x = a.pages[p];
    const y = b.pages[p];
    if (x.id !== y.id || x.name !== y.name || x.color !== y.color || x.groups.length !== y.groups.length) return false;
    for (let g = 0; g < x.groups.length; g++) {
      const { cells: cellsX, ...restX } = x.groups[g];
      const { cells: cellsY, ...restY } = y.groups[g];
      if (JSON.stringify(restX) !== JSON.stringify(restY)) return false;
      if (cellsX !== cellsY && (cellsX.length !== cellsY.length || cellsX.some((cell, i) => cell !== cellsY[i]))) return false;
    }
  }
  return true;
}

/**
 * @param {{state: object, refreshUi: () => void}} options
 */
export function createHighlightsDomain({ state, refreshUi }) {
  function capture() {
    const identity = state.cellIdentity;
    return {
      active: state.getActivePageId() ?? null,
      pages: state.getHighlightPages().map(page => ({
        id: page.id,
        name: page.name,
        color: page.color,
        groups: page.highlightedGroups.map(group => captureGroup(group, identity, state.obsData?.fields ?? [])),
      })),
    };
  }

  async function restore(value, { signal = null } = {}) {
    if (value === null || typeof value !== 'object' || !Array.isArray(value.pages)) {
      throw new ContractError('highlights-pages-list', 'The highlights to restore must list their pages.');
    }
    if (sameHighlights(capture(), value)) return;
    const named = value.pages.flatMap(page => page.groups.filter(group => group.field !== undefined)
      .map(group => ({ type: group.type, fieldSource: group.field.source, fieldKey: group.field.key })));
    // A range over a feature of another modality is of a gene of that name.
    const genes = named.filter(({ fieldSource }) => fieldSource === 'var').map(({ fieldKey }) => ({ source: 'var', key: fieldKey }));
    if (genes.length > 0) await whenGenesListed(state, genes, signal);
    const loads = fieldsToLoadForHighlightBinding(state, named);
    const fields = state.obsData.fields;
    await loadFields(state, loads.map(() => ({ source: 'obs' })), loads.map(index => ({ field: fields[index], index })), signal);
    const identity = state.cellIdentity;
    const bind = createHighlightFieldBinder(state, { allowDeleted: true });
    const fieldNamed = new Map(fields.map(field => [field?.key, field]));
    const left = [];
    let pageCounter = state._highlightPageIdCounter;
    let groupCounter = state._highlightIdCounter;
    const pages = value.pages.map((page, pageIndex) => {
      pageCounter = Math.max(pageCounter, suffixOf(page.id, 'page_'));
      const groups = [];
      for (const group of page.groups) {
        groupCounter = Math.max(groupCounter, suffixOf(group.id, 'highlight_'));
        const positions = openCellList(identity, group.cells);
        const restored = {
          id: group.id,
          type: group.type,
          label: group.label,
          enabled: group.enabled,
          cellIndices: positions,
          cellCount: positions.length,
        };
        const from = group.field;
        if (from?.of !== undefined && fieldNamed.has(from.key) && !showsGroupsOf(fieldNamed.get(from.key), from.of)) {
          restored.type = 'combined';
          left.push({ domain: 'highlights', ...leftOutOf(fieldNamed.get(from.key)), of: from.of, what: /** @type {'highlight'} */ ('highlight') });
        } else if (from !== undefined) {
          const binding = bind(
            { type: group.type, fieldSource: group.field.source, fieldKey: group.field.key, categoryName: group.category },
            `The highlight "${group.label}" on page "${page.name}" (page ${pageIndex + 1})`,
          );
          restored.fieldKey = group.field.key;
          restored.fieldIndex = binding.fieldIndex;
          restored.fieldSource = group.field.source;
          if (group.type === 'category') {
            restored.categoryIndex = binding.categoryIndex;
            restored.categoryName = group.category;
          } else {
            restored.rangeMin = group.range.min;
            restored.rangeMax = group.range.max;
          }
          if (group.known !== undefined || (group.type === 'range' && group.field.source === 'var')) {
            if (!Number.isSafeInteger(group.known) || group.known < 0) {
              throw new ContractError('highlight-cells-known', `The highlight "${group.label}" to restore must say how many open cells its gene was known for.`);
            }
            restored.known = group.known;
          }
        }
        groups.push(restored);
      }
      return { id: page.id, name: page.name, color: page.color, highlightedGroups: groups };
    });
    if (value.active !== null && !pages.some(page => page.id === value.active)) {
      throw Object.assign(new RangeError(`The highlight page shown, "${value.active}", is not among the pages to restore.`), { code: 'highlights-shown-page' });
    }
    state.highlightPages = pages;
    state.activePageId = value.active;
    state._highlightPageIdCounter = pageCounter;
    state._highlightIdCounter = groupCounter;
    state._recomputeHighlightArray();
    state._notifyHighlightPageChange();
    state._notifyHighlightChange();
    refreshUi();
    reportLeftOut(left);
  }

  return {
    capture,
    restore,
    // A range or a category of a gene put back as it was when fewer cells of it were read follows to those read now.
    settle: () => state.followCellsKnown(),
    followed: followedHighlights,
    canonical: canonicalHighlights,
    idNames: pageIdNames,
    remake: (before, after) => countFromBefore(state, before, after),
    partRead: highlightsPartRead,
    part: highlightsPart,
    canonicalPart: canonicalHighlightsPart,
    describe(a, b) {
      const lines = [];
      const pagesA = new Map(a.pages.map(page => [page.id, page]));
      const pagesB = new Map(b.pages.map(page => [page.id, page]));
      for (const [id, page] of pagesB) {
        const was = pagesA.get(id);
        if (was === undefined) {
          lines.push(`Highlight page "${page.name}" added`);
          continue;
        }
        if (was.name !== page.name) lines.push(`Highlight page "${was.name}" renamed "${page.name}"`);
        if (was.color !== page.color) lines.push(`Highlight page "${page.name}" recolored`);
        const groupsA = new Map(was.groups.map(group => [group.id, group]));
        const groupsB = new Map(page.groups.map(group => [group.id, group]));
        for (const [groupId, group] of groupsB) {
          const before = groupsA.get(groupId);
          if (before === undefined) lines.push(`"${group.label}" highlighted (${formatCountOf(group.cells.length, 'cell')}) on "${page.name}"`);
          else if (before.enabled !== group.enabled) lines.push(`"${group.label}" ${group.enabled ? 'shown' : 'hidden'} on "${page.name}"`);
          else if (before.label !== group.label) lines.push(`"${before.label}" renamed "${group.label}"`);
          else if (before.cells.length !== group.cells.length) lines.push(`"${group.label}" now ${formatCountOf(group.cells.length, 'cell')}`);
        }
        for (const [groupId, group] of groupsA) if (!groupsB.has(groupId)) lines.push(`"${group.label}" removed from "${page.name}"`);
      }
      for (const [id, page] of pagesA) if (!pagesB.has(id)) lines.push(`Highlight page "${page.name}" removed`);
      if (a.active !== b.active && pagesB.has(b.active)) lines.push(`Highlight page "${pagesB.get(b.active).name}" shown`);
      return lines;
    },
  };
}
