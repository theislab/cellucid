/**
 * @fileoverview What agents are sent of each dataset: the person's switch
 * "Agents see names and summaries only", kept per dataset in this browser,
 * whether they were told once what agents send (the notice), and which
 * groups and fields an agent shaped by naming cells (the shape tracker).
 *
 * Free reading is the default: an agent reads names, counts and summaries,
 * and, when it asks, values of cells and pictures of the plot; what it reads
 * goes to its provider with the conversation. With the switch on for the
 * dataset shown, no tool result carries a value of a single cell, a
 * statistic that is one cell's own value (a minimum, a maximum, a median), a
 * picture that draws single cells, or a summary of a group an agent shaped
 * by naming cells; a picture of a plot of groups is a summary, and is sent.
 * The tool call (`bridge/tool-call.js`) refuses or leaves them out
 * (`bridge/data-guard.js`), for the chat bar and the connector alike, since
 * both run their calls there. Every place that says what the switch keeps
 * out says it in the words below (`SUMMARIES_ONLY_PICTURES_OUT`,
 * `SUMMARIES_ONLY_PICTURED`): the settings and the notice, what an agent is
 * told and its instructions, a turn's Sent line. It is not anonymization: a
 * summary of a very small group (a narrow range, a filter, a rare category)
 * can still reveal its cells' values, and the docs say so.
 *
 * The switch is the person's, never an action: no agent can turn it off. An
 * agent app's local server started with `--summaries-only` turns it on for
 * each dataset its agent works on (`bridge/agent-calls.js`).
 * It is kept by the dataset's identity (the id saved states and My datasets
 * key on, the history's `dataset.id`) in `localStorage`
 * (`cellucid:agent-data`), so it holds for that dataset whenever it is shown
 * in this browser, in every tab (each write merges into what is stored, and
 * a tab hears another's change, `storage`); a dataset with no identity
 * (nothing names it) keeps it for this page only, as does a browser that
 * keeps no site data.
 *
 * **Shaped by an agent** (`createShapeTracker`): a highlight group an agent
 * made by naming cells (`highlight.cells` of `origin: 'agent'`), a column an
 * agent pushed (`field.push`, `field.consensus`), and what is made from them
 * (a field made from pages holding such a group, a page combined from one,
 * a copy or a rename of such a field, a group made from such a field's
 * categories or range, a computed result's labeling of cells named by such
 * a page or field or grouped by such a field). Groups are known by their ids
 * (kept through undo, redo and renames, never reused), fields by every name
 * they had, and pages holding such a group by every name they had (a result
 * or an analysis names the page it was asked of as it was then called; a
 * page the person later calls by such a name is held to it too). A computed
 * result is of its fields as they are called now, so another field given a
 * name one of them had says nothing of it. It is
 * followed from the dispatcher's events for this page; a saved state loaded
 * later starts unknown.
 *
 * @module app/agent/data-scope
 */

import { getCurrentHistory, subscribeCurrentHistory } from '../history/current.js';
import { onKeptElsewhere, webStorage } from '../../utils/web-storage.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { indexOf, pageKey } from '../compute/computed-value.js';
import { groupsNamedNow } from '../compute/candidates.js';

export const AGENT_DATA_STORAGE_KEY = 'cellucid:agent-data';

/** The switch as the person sees it. */
export const SUMMARIES_ONLY_LABEL = 'Agents see names and summaries only';

/** Where the person finds the switch again (the notice and the refusals say it). */
export const SUMMARIES_ONLY_PLACE = 'Permissions… in the chat settings or Agents panel';

/**
 * The pictures the switch keeps out: those whose marks are single cells (the
 * view, a scatter or a histogram of the cells), as the guard classes a picture
 * by its marks (`bridge/data-guard.js` `picturesSent`).
 */
export const SUMMARIES_ONLY_PICTURES_OUT = 'pictures that draw single cells';

/** What a picture the switch lets through shows: a plot whose every mark is a group (a bar a category, a dot a group and gene). */
export const SUMMARIES_ONLY_PICTURED = 'a plot of groups';

/** What the switch keeps out, and what it does not do, in three sentences (the settings, the docs). */
export const SUMMARIES_ONLY_CAVEAT = `With it on, agents are sent no values of single cells, no extremes (a minimum, a maximum, a median) and no ${SUMMARIES_ONLY_PICTURES_OUT}. `
  + `A picture of ${SUMMARIES_ONLY_PICTURED} is sent. `
  + 'It is not anonymization: a summary of a very small group can still reveal its cells\' values.';

/** The key a dataset with no identity is kept under, for this page only. */
const UNNAMED = '\u0000page';

function emptyRecord() {
  return { summariesOnly: false, noticed: false };
}

function readStored(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(AGENT_DATA_STORAGE_KEY) ?? 'null');
    const datasets = parsed?.datasets;
    if (datasets === null || typeof datasets !== 'object' || Array.isArray(datasets)) return new Map();
    const out = new Map();
    for (const [id, value] of Object.entries(datasets)) {
      if (value === null || typeof value !== 'object') continue;
      const record = { summariesOnly: value.summariesOnly === true, noticed: value.noticed === true };
      if (record.summariesOnly || record.noticed) out.set(id, record);
    }
    return out;
  } catch {
    return new Map();
  }
}

/**
 * The per-dataset records kept in this browser.
 *
 * @param {{storage?: Storage|null, win?: {addEventListener?: Function, removeEventListener?: Function}|null}} [options] -
 *   left out: `localStorage`, and this window's `storage` events (another tab's change)
 */
export function createAgentDataStore({ storage, win = storage === undefined ? globalThis.window ?? null : null } = {}) {
  const store = () => (storage === undefined ? webStorage('localStorage') : storage);
  /** What this page knows: the stored records, and those kept for this page only (none stored). */
  let records = readStored(store());
  const pageOnly = new Map();
  const listeners = createListenerSet('what agents are sent of a dataset');
  const keyOf = id => (typeof id === 'string' && id !== '' ? id : UNNAMED);

  function notify() {
    listeners.notify();
  }

  function recordOf(key) {
    return pageOnly.get(key) ?? records.get(key) ?? emptyRecord();
  }

  /** Write one dataset's record into what is stored now (another tab may have written others since). */
  function persist(key, record) {
    const storage = store();
    let written = false;
    if (key !== UNNAMED && storage !== null) {
      try {
        const now = readStored(storage);
        if (record.summariesOnly || record.noticed) now.set(key, record);
        else now.delete(key);
        storage.setItem(AGENT_DATA_STORAGE_KEY, JSON.stringify({ datasets: Object.fromEntries(now) }));
        records = now;
        pageOnly.delete(key);
        written = true;
      } catch {
        // A browser that keeps no site data: kept for this page below.
      }
    }
    if (!written) pageOnly.set(key, record);
  }

  function update(id, change) {
    const key = keyOf(id);
    const before = recordOf(key);
    const next = { ...before, ...change };
    if (next.summariesOnly === before.summariesOnly && next.noticed === before.noticed) return before;
    persist(key, next);
    notify();
    return next;
  }

  // Another tab changed the records: what this page shows and enforces follows.
  const hearNoMore = onKeptElsewhere(AGENT_DATA_STORAGE_KEY, () => {
    records = readStored(store());
    notify();
  }, win);

  return Object.freeze({
    /** `{summariesOnly, noticed}` of the dataset `id` (null: one with no identity, this page's). */
    get: id => ({ ...recordOf(keyOf(id)) }),
    /** Switch "names and summaries only" on or off for the dataset `id`. */
    setSummariesOnly: (id, on) => update(id, { summariesOnly: on === true }),
    /** The person was told what agents send of the dataset `id`. */
    markNoticed: id => update(id, { noticed: true }),
    /** Whether the dataset `id` is kept for this page only (it has no identity). */
    pageOnly: id => keyOf(id) === UNNAMED,
    subscribe(listener) {
      return listeners.add(listener);
    },
    destroy() {
      hearNoMore();
      listeners.clear();
    },
  });
}

let pageStore = null;

/** This page's store (`localStorage`), made on first use. */
export function agentDataStore() {
  pageStore ??= createAgentDataStore();
  return pageStore;
}

// --------------------------------------------------------------- Shaped

/** Nothing shaped (no tracker: a test in Node, a page starting). */
const NOTHING_SHAPED = Object.freeze({ page: () => false, field: () => false });

/**
 * Field actions whose field (the outcome's `name`; a rename's `name`; each of a table's `columns`) holds the
 * cells of the field they name: another name of it, a copy, a grouping, what a table says of its categories, a cut,
 * its combination with another, an edit.
 */
const FIELD_FROM_FIELD = new Set(['field.rename', 'field.revert-name', 'field.duplicate', 'field.group', 'field.from-table', 'field.cut', 'field.combine', 'category.merge', 'category.delete']);

/** Highlight actions that make a group from a field (its categories, its range). */
const FROM_FIELD = new Set(['highlight.category', 'highlight.range']);

/**
 * Which groups and fields an agent shaped by naming cells, followed from the
 * dispatcher's events (module overview).
 *
 * @param {{
 *   actions: {subscribe: (listener: (event: object) => void) => () => void},
 *   state: {getHighlightPages?: () => object[]}|null,
 *   history?: () => object|null,
 *   computed?: {value: () => import('../compute/computed-value.js').ComputedValue}|null,
 * }} options - `computed`: the page's computed data, whose results' labelings are shaped when the groups their
 *   numbers are of are (`compute/candidates.js` `groupsNamedNow`); null on a page that computes nothing
 */
export function createShapeTracker({ actions, state, history = getCurrentHistory, computed = null }) {
  /** dataset key → {groups: Set<group id>, fields: Set<field key>, pages: Set<a name a shaped page had>} */
  const byDataset = new Map();

  function marks() {
    const key = history()?.dataset?.id ?? UNNAMED;
    let entry = byDataset.get(key);
    if (entry === undefined) {
      entry = { groups: new Set(), fields: new Set(), pages: new Set() };
      byDataset.set(key, entry);
    }
    return entry;
  }

  function pageNamed(name) {
    return (state?.getHighlightPages?.() ?? []).find(page => page.name === name) ?? null;
  }

  /**
   * Whether the page called `name` holds a group an agent shaped, or a page that held one went by that name before
   * it was renamed or deleted (a result or an analysis asked of it names it so, whatever page is called so now).
   */
  function pageShaped(name) {
    const { groups, pages } = marks();
    if (pages.has(name)) return true;
    return (pageNamed(name)?.highlightedGroups ?? []).some(group => groups.has(group.id));
  }

  /**
   * Whether the field `key` was shaped by an agent, or is a computed result's labeling whose numbers are of groups
   * an agent shaped (`groupsNamedNow`: the fields and page its cells and groups were named by), followed through what
   * that result was computed from; `seen`: the results asked about already on this path.
   */
  function fieldShaped(key, seen = new Set()) {
    if (typeof key !== 'string') return false;
    if (marks().fields.has(key)) return true;
    const value = computed?.value() ?? null;
    const held = value === null ? undefined : indexOf(value).byKey.get(pageKey({ slot: 'obs', key }));
    if (held === undefined || seen.has(held.result.id)) return false;
    seen.add(held.result.id);
    const { fields, pages } = groupsNamedNow(state, held.result);
    return pages.some(pageShaped) || fields.some(field => fieldShaped(field, seen));
  }

  /** Of the pages called `pageNames`, the names of those holding a group an agent shaped, kept as such pages' names. */
  function keepShapedNames(pageNames) {
    for (const name of pageNames) if (typeof name === 'string' && pageShaped(name)) marks().pages.add(name);
  }

  function markGroup(pageName, label) {
    const group = (pageNamed(pageName)?.highlightedGroups ?? []).find(each => each.label === label);
    if (group !== undefined) marks().groups.add(group.id);
  }

  function markPage(pageName) {
    for (const group of pageNamed(pageName)?.highlightedGroups ?? []) marks().groups.add(group.id);
  }

  const off = actions.subscribe(event => {
    if (event.meta?.internal) return;
    const { kind, type, params = {}, outcome = null } = event;
    const byAgent = event.meta?.origin === 'agent';
    try {
      // A page renamed or deleted goes by its old name no more: a result or an analysis asked of it still names it.
      if (kind === 'start' && (type === 'highlight.page.rename' || type === 'highlight.page.delete')) {
        keepShapedNames(type === 'highlight.page.rename' ? [params.page] : params.pages ?? []);
      }
      if (kind !== 'done') return;
      if (type === 'highlight.cells' && byAgent && outcome !== null) markGroup(outcome.page, outcome.group);
      else if ((type === 'field.push' || type === 'field.consensus') && byAgent) marks().fields.add(params.key);
      else if (FROM_FIELD.has(type) && fieldShaped(params.field?.key) && outcome !== null) {
        // A range makes one group; categories, one group each.
        for (const label of type === 'highlight.category' ? outcome.groups : [outcome.group]) markGroup(outcome.page, label);
      }
      else if (type === 'highlight.page.combine' && outcome !== null && (params.pages ?? []).some(pageShaped)) markPage(outcome.page);
      else if (type === 'field.create-from-pages' && (params.pages ?? []).some(entry => pageShaped(entry.page))) marks().fields.add(params.key);
      else if (FIELD_FROM_FIELD.has(type) && (params.fields ?? [params.field]).some(field => fieldShaped(field?.key))) {
        // Every name it had stays marked: an undo of a rename brings the old name back. A column
        // made from it (a copy, a grouping, a file's column edited into a new one) is shaped too.
        const names = type === 'field.from-table' ? params.columns.map(column => column.name) : [type === 'field.rename' ? params.name : outcome?.name];
        for (const name of names) if (typeof name === 'string') marks().fields.add(name);
      }
    } catch (error) {
      console.error('[agents] following what an agent shaped failed', error);
    }
  });

  return Object.freeze({
    /** Whether the page `name` holds a group an agent shaped, or a page holding one was called so. */
    page: pageShaped,
    /** Whether the field `key` was shaped by an agent, or is a computed labeling of groups one shaped. */
    field: key => fieldShaped(key),
    destroy: off,
  });
}

let pageShapes = null;

/** The page's shape tracker (`initAgents`), or null to stop following. */
export function setShapeTracker(tracker) {
  pageShapes = tracker;
}

/**
 * What agents may be sent now: the dataset shown (its identity and name,
 * null while none is), whether it is set to names and summaries only, and
 * what an agent shaped there (`shaped.page(name)`, `shaped.field(key)`).
 *
 * @param {{store?: ReturnType<typeof createAgentDataStore>|null, history?: () => object|null,
 *   shapes?: {page: Function, field: Function}|null}} [options] - `store` left out: this page's
 *   (`agentDataStore`); `shapes` left out: this page's tracker
 * @returns {{dataset: {id: string|null, name: string|null}|null, summariesOnly: boolean,
 *   shaped: {page: (name: string) => boolean, field: (key: string) => boolean}}}
 */
export function dataScopeNow({ store = null, history = getCurrentHistory, shapes = null } = {}) {
  const shown = history()?.dataset ?? null;
  const shaped = shapes ?? pageShapes ?? NOTHING_SHAPED;
  // No dataset shown: nothing to send, and no store to open (a page starting, a test in Node).
  if (shown === null) return { dataset: null, summariesOnly: false, shaped };
  const dataset = { id: shown.id ?? null, name: shown.name ?? null };
  return { dataset, summariesOnly: (store ?? agentDataStore()).get(dataset.id).summariesOnly, shaped };
}

/**
 * Hear when what agents may be sent changes: the switch (here or in another
 * tab), or another dataset shown. Returns the unsubscribe.
 *
 * @param {() => void} listener
 * @param {{store?: ReturnType<typeof createAgentDataStore>, subscribeHistory?: (listener: () => void) => () => void}} [options]
 */
export function subscribeDataScope(listener, { store = agentDataStore(), subscribeHistory = subscribeCurrentHistory } = {}) {
  const offStore = store.subscribe(listener);
  const offHistory = subscribeHistory(listener);
  return () => {
    offStore();
    offHistory();
  };
}
