/**
 * Publish what a person makes in the viewer to the host program (Python, R)
 * as viewer-protocol results (`data/viewer-protocol.js`), so a notebook pulls
 * it into its object in one call:
 *
 * - every highlight group of every page (`highlight`);
 * - every user-defined obs field: categoricals -- labels, annotations,
 *   clusters, merged categories, community consensus -- (`categorical`, with
 *   the colors each category is shown in, in the view in focus, so a pull
 *   writes them as `uns['<key>_colors']`) and continuous fields, copied or
 *   pushed (`continuous`);
 * - every obs column a computation made (origin `computed`, id the key the
 *   page finds it by, `obs/<key>`): Leiden's labels, a score (Gene
 *   signature's among them), a count, a flag, as the page lists it
 *   (`categorical` or `continuous`, by its field's kind), so a notebook's
 *   pull writes it under its key;
 * - the gene sets: those a notebook pushed and those of the shown marker
 *   genes result (`registries/derived-results.js`), and each set the person
 *   scored (origin `computed`: the set a computed score names, Gene
 *   signature's and Compute's alike), there as long as its score is. A set
 *   scored as it was pushed, or as the markers list it, goes once, under the
 *   first of these;
 * - the cells the filters leave visible (`visibility`), and the cells open
 *   (`subset`, the dataset's cell identity);
 * - what the person calls columns of the dataset and categories of them
 *   (`names`), with the history that calls them so: a pull renames the
 *   object's own as an apply of the session does. A computed column goes under
 *   the names it is shown by;
 * - what the page holds and does not send, by name and why (`unsent`): a
 *   computed column whose values are not in this browser, a computed element
 *   that is no column of `obs`. A pull then says what it did not write.
 *
 * Results go out as they change: every change of state schedules one pass
 * that sends each result whose content changed since it was last sent and a
 * removal for each that is gone, each with the next revision. A pass first
 * waits for the burst of changes to end (a filter drag, a restore), so one
 * gesture is one message per result.
 *
 * `resync` is the snapshot: every field a session restore left unloaded is
 * read first, then every result is sent and the `results` inventory ends it.
 * A computed column not read yet is read in the background only when its
 * result's values are in this browser (`computed-data.js` `statusOf`):
 * reading one that is not would have the page make it again, a run nobody
 * asked for. Once sent, a column whose field the page releases
 * (`state/managers/field/residency.js`) stays as the host holds it until its
 * result or what the host is told of it (its name, categories, colors)
 * changes; then it is read again. A field whose read fails is not read
 * again until the page lists it anew.
 * It runs after the dataset opened and whenever the channel opens again. A
 * host thus always holds every result as of the last event it read, and
 * answers from that without asking: a notebook widget hears the viewer only
 * between cells, where nothing can wait for an answer. A field a session
 * restore leaves unloaded later is read in the background, then sent.
 *
 * An action of the host is answered once what it made is sent (`sendNow`,
 * `host-channel.js`): a script that holds the answer pulls the result.
 *
 * Every event carries this page's epoch for the dataset it shows: drawn at
 * random when the page starts and again whenever a dataset opens
 * (`datasetOpened`), with revisions counted from 1 in each. A host keeps one
 * epoch's results, so a reloaded page, or the viewer shown again in another
 * notebook output, replaces what the host kept instead of being outranked by
 * the older page's higher revisions. The inventory names the host's dataset
 * the epoch describes; while the person has another dataset open in the
 * viewer it names none, lists nothing, and no result is sent: the host's
 * cell positions describe its own dataset.
 *
 * Cells inside the app are subset positions; the results carry original
 * positions (`CellIdentity.originalValues`), and a field's values cover the open
 * cells (`cells` the open cells' original positions, or every cell when all
 * are open).
 *
 * @module app/viewer-host/results
 */

import { FieldKind, FieldSource } from '../utils/field-constants.js';
import { elementKey, indexOf, pageKey } from '../compute/computed-value.js';
import { categoryLabelText } from '../history/model.js';
import { geneIdentities, geneIndexOf, resolveGenes } from '../analysis/shared/gene-sets.js';
import { geneSetsAsked } from '../compute/methods/index.js';
import { randomHex } from '../../utils/byte-text.js';
import { defaultCategoryColors } from '../utils/category-state.js';
import { hexOfBytes } from '../../utils/hex-color.js';
import { debounce } from '../../utils/debounce.js';
import { isCancellation } from '../../utils/abort.js';
import { followCurrentHistory } from './history-events.js';

/** How long a burst of changes may go quiet before its results are sent. */
const SETTLE_MS = 120;

/** The `_operation.type` of a field a notebook pushed (the `field.push` action). */
export const NOTEBOOK_PUSH_OPERATION = 'notebook-push';

function sameFingerprint(a, b) {
  if (a === null || b === null || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    if (!Object.is(a[index], b[index])) return false;
  }
  return true;
}

/** Text as the protocol carries it: trimmed, no control characters, never empty. */
function cleanText(value, otherwise) {
  // eslint-disable-next-line no-control-regex
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return text.length > 0 ? text : otherwise;
}

function itemKey(kind, id) {
  return `${kind}\u0000${id}`;
}

/** The cells (subset positions) whose visibility byte is 1, and a digest of them; null when every cell is. */
function visibleCells(transparency) {
  const n = transparency.length;
  let visible = 0;
  for (let index = 0; index < n; index++) visible += transparency[index];
  if (visible === n) return { cells: null, digest: n };
  const cells = new Uint32Array(visible);
  let at = 0;
  let hash = 0x811c9dc5;
  for (let index = 0; index < n; index++) {
    if (transparency[index] === 1) {
      cells[at++] = index;
      hash = Math.imul(hash ^ index, 0x01000193) >>> 0;
    }
  }
  return { cells, digest: `${visible}:${hash}` };
}

/**
 * The colors a categorical field is shown in, in the view in focus (the
 * fields `state.getFields()` gives are that view's), one `#rrggbb` a category
 * in its order: the color the person or an agent gave a category there, else
 * the one it opens with -- its `palette`, else Cellucid's own by position
 * (`defaultCategoryColors`). The rule a session's apply writes
 * `uns['<key>_colors']` by (`history/exports/anndata-copy.js`
 * `shownCategoryColors`), read from what is drawn.
 */
function shownColors(field) {
  const count = field.categories.length;
  const own = field._categoryColors;
  const bytes = own instanceof Uint8Array && own.length === count * 3 ? own : defaultCategoryColors(field);
  const colors = new Array(count);
  for (let index = 0; index < count; index++) colors[index] = hexOfBytes(bytes[index * 3], bytes[index * 3 + 1], bytes[index * 3 + 2]);
  return colors;
}

/** A new epoch: 64 random bits as 16 lowercase hexadecimal characters. */
function drawEpoch() {
  return randomHex(8);
}

/**
 * The meta of an obs field's result: its key as the page shows it, its
 * categories and the colors they are shown in (a categorical), and who made
 * it. Null for a field the protocol carries no result of (a categorical
 * whose categories are not listed yet, any kind but the two).
 */
function fieldMeta(field, id, origin) {
  const key = cleanText(field.key, id);
  if (field.kind === FieldKind.CATEGORY) {
    if (!Array.isArray(field.categories)) return null;
    // The colors go in the fingerprint with the rest of meta: a recolor sends the field again.
    return { key, categories: field.categories.map(category => String(category)), colors: shownColors(field), origin };
  }
  return field.kind === FieldKind.CONTINUOUS ? { key, origin } : null;
}

/** The result kind of an obs field of the kind `kind`. */
function resultKindOf(kind) {
  return kind === FieldKind.CATEGORY ? 'categorical' : 'continuous';
}

/**
 * @param {{
 *   state: Object,
 *   viewerHostSource: Object,
 *   getCellIdentity: () => import('../../data/cell-identity.js').CellIdentity,
 *   computed: {
 *     mounted: () => import('../compute/computed-value.js').ComputedValue,
 *     statusOf: (id: string) => {made: boolean}|null,
 *     subscribe: (listener: () => void) => () => void,
 *   },
 *   history: Parameters<typeof followCurrentHistory>[0],
 * }} options
 *   The host's dataset the viewer shows comes from
 *   `viewerHostSource.getShownHostDataset()`. `computed` is the page's
 *   computed data (`app/compute/computed-data.js`): what the reader
 *   presents, whether a result's values are in this browser, and a word
 *   after every mount. `history`: the page's current history
 *   (`history/current.js`), which the names are of.
 */
export function createViewerHostResults({ state, viewerHostSource, getCellIdentity, computed, history }) {
  if (typeof getCellIdentity !== 'function') {
    throw new TypeError('Viewer host results need the open dataset\'s cell identity');
  }
  if (typeof computed?.mounted !== 'function' || typeof computed.statusOf !== 'function' || typeof computed.subscribe !== 'function') {
    throw new TypeError('Viewer host results need the page\'s computed data');
  }
  let epoch = drawEpoch();
  let revision = 0;
  /** @type {Map<string, {kind: string, id: string, revision: number, fingerprint: unknown[]}>} */
  const sent = new Map();
  // Results are sent once the changes settle (`SETTLE_MS` without another).
  const flushWhenSettled = debounce(() => {
    try {
      flush();
    } catch (error) {
      console.error('[ViewerHostResults] Sending results to the host failed:', error);
    }
  }, SETTLE_MS);
  let visibilityDirty = true;
  let visibility = { cells: null, digest: 0 };
  let colorBy = null;
  let started = false;
  /** The fields the last pass found to read before they are sent, and the read under way. */
  let unread = [];
  let loading = null;
  /** Fields whose read failed: not read again (a field listed anew is another object). */
  const unreadable = new WeakSet();

  const accepts = type => viewerHostSource.acceptsEvent(type);

  function fieldOrigin(field) {
    return field._operation?.type === NOTEBOOK_PUSH_OPERATION ? 'notebook' : 'user';
  }

  /** The item of a loaded obs field (`extra` leads its fingerprint), or null when it carries none. */
  function fieldItem(field, id, origin, extra) {
    const meta = fieldMeta(field, id, origin);
    if (meta === null) return null;
    const values = field.kind === FieldKind.CATEGORY ? field.codes : field.values;
    if (!ArrayBuffer.isView(values)) return null;
    return { kind: resultKindOf(field.kind), id, meta, cells: null, values, fingerprint: [...extra, values, JSON.stringify(meta)] };
  }

  /**
   * The computed obs column `field` is, by the key the page finds it by:
   * its id on the channel and its result's id; null for any other field (a
   * file's own column, one the open file stores whole, a column of an obsm
   * element).
   */
  function computedColumnOf(field, mounted) {
    if (field._isUserDefined === true) return null;
    const key = field._originalKey || field.key;
    if (typeof key !== 'string' || !state.isComputedArray('obs', key)) return null;
    const id = elementKey({ slot: 'obs', key });
    const found = indexOf(mounted).byKey.get(id);
    return found === undefined ? null : { id, result: found.result.id };
  }

  /**
   * The obs fields' items: each user-defined field and each computed column
   * the page has read. A field not read yet is in `toRead` when it is read
   * to be sent: a user-defined one, or a computed column whose values are in
   * this browser and whose result was not sent as it stands (one the page has
   * not shown yet, whose categories only its read lists, among them); a
   * computed column sent as it stands and released since is `kept` (present,
   * not sent again). A computed column that is none of these has no values
   * here: its id is in `noValues`.
   */
  function fieldItems() {
    const items = [];
    const toRead = [];
    const noValues = [];
    const mounted = computed.mounted();
    for (const field of state.getFields() ?? []) {
      if (field === null || field === undefined || field._isDeleted === true) continue;
      if (field._isUserDefined === true) {
        if (field._fieldSource !== FieldSource.OBS) continue;
        if (field.loaded !== true) {
          if (!unreadable.has(field)) toRead.push(field);
          continue;
        }
        const item = fieldItem(field, field._userDefinedId, fieldOrigin(field), []);
        if (item !== null) items.push(item);
        continue;
      }
      const column = computedColumnOf(field, mounted);
      if (column === null) continue;
      if (field.loaded === true) {
        const item = fieldItem(field, column.id, 'computed', [column.result]);
        if (item !== null) items.push(item);
        continue;
      }
      const kind = resultKindOf(field.kind);
      const meta = fieldMeta(field, column.id, 'computed');
      const previous = sent.get(itemKey(kind, column.id));
      if (meta !== null && previous !== undefined && previous.fingerprint[0] === column.result && previous.fingerprint[2] === JSON.stringify(meta)) {
        items.push({ kind, id: column.id, kept: true, fingerprint: previous.fingerprint });
      } else if (computed.statusOf(column.result)?.made === true && !unreadable.has(field)) {
        toRead.push(field);
      } else {
        noValues.push(column.id);
      }
    }
    return { items, toRead, noValues };
  }

  /** What the page holds and does not send, each with why (`VIEWER_UNSENT_REASONS`). */
  function unsentItems(noValues) {
    const mounted = computed.mounted();
    const reasons = new Map(noValues.map(id => [id, 'no-values']));
    for (const { elements, neededBy } of mounted.results) {
      for (const element of elements) {
        // `uns` holds how a result was made. What is computed on the way (a graph, a latent space) is named where the
        // person ran it, and not where another action needed it first.
        const answers = element.role !== 'intermediate' || neededBy === undefined;
        if (element.slot !== 'obs' && element.slot !== 'uns' && answers) reasons.set(pageKey(element), 'not-obs');
      }
    }
    return Array.from(reasons, ([id, reason]) => ({
      kind: 'unsent', id, meta: { reason }, cells: new Uint32Array(0), values: null, fingerprint: [reason],
    }));
  }

  /**
   * What the person calls columns of the dataset and categories of them, each by the dataset's own name (`names`);
   * null while no history says it, whose names they are.
   */
  function namesItem() {
    const at = historyFollowed.standing();
    if (at === null || at.branch === null) return null;
    const { fields, categories } = state.getRenameRegistry().toEntries();
    const { byKey } = indexOf(computed.mounted());
    const ofDataset = (source, key) => source === FieldSource.OBS && !byKey.has(elementKey({ slot: 'obs', key }));
    const names = {
      columns: fields.filter(({ source, key }) => ofDataset(source, key)).map(({ key, name }) => ({ key, name })),
      categories: categories.filter(({ source, field }) => ofDataset(source, field))
        .map(({ field, category, name }) => ({ column: field, category: categoryLabelText(category), name: categoryLabelText(name) })),
    };
    return {
      kind: 'names',
      id: 'names',
      meta: { history: at.history, branch: at.branch, step: at.head, ...names },
      cells: new Uint32Array(0),
      values: null,
      // The step alone is no change of the names: the one they were sent at is on the same line of the history.
      fingerprint: [at.history, at.branch, JSON.stringify(names)],
    };
  }

  /**
   * The gene sets: those the page holds as its own, then each set a computed
   * score names, once. Genes go by identifier (the var index), as every gene
   * crossing a boundary, with the names the viewer shows beside them only
   * when they differ (a var column names the genes); one of a scored set the
   * dataset does not have goes as the person gave it.
   */
  function geneSetItems() {
    const { idOf } = geneIdentities(state.varData);
    const items = [];
    const sentSets = new Set();
    const add = (id, { name, description, genes }, origin) => {
      const ids = genes.map(gene => idOf(gene));
      const content = JSON.stringify([name, ids]);
      if (origin === 'computed' && sentSets.has(content)) return;
      sentSets.add(content);
      const meta = { name, description, genes: ids, symbols: ids.some((gene, i) => gene !== genes[i]) ? [...genes] : null, origin };
      items.push({ kind: 'geneSet', id, meta, cells: new Uint32Array(0), values: null, fingerprint: [JSON.stringify(meta)] });
    };
    for (const { id, set, origin } of state.getDerivedResults().getGeneSets()) add(id, set, origin);
    for (const result of computed.mounted().results) {
      for (const set of geneSetsAsked(result)) {
        const { resolved, unmatched, ambiguous } = resolveGenes(set.genes, geneIndexOf(state.varData));
        const genes = [...resolved, ...unmatched, ...ambiguous.map(({ requested }) => requested)];
        // The key of its score is its own and stays when the set is scored again.
        add(`${pageKey(result.elements[0])}:${set.name}`, { name: cleanText(set.name, 'Gene set'), description: '', genes: [...new Set(genes)] }, 'computed');
      }
    }
    return items;
  }

  /**
   * Every result now, in subset positions: highlights, user-defined fields,
   * computed obs columns, the names of the dataset's, what is not sent, gene
   * sets, visibility, the open cells.
   */
  function collect() {
    const identity = getCellIdentity();
    const items = [];
    items.push({
      kind: 'subset',
      id: 'open',
      meta: { digest: identity.digest },
      cells: null,
      values: null,
      fingerprint: [identity.digest],
    });
    for (const page of state.getHighlightPages()) {
      const color = state.getHighlightPageColor(page.id);
      for (const group of page.highlightedGroups) {
        // One with no cell open has nothing to say of the open cells: it is sent once it has.
        if (group.cellIndices.length === 0) continue;
        const meta = {
          label: cleanText(group.label, group.id),
          tool: group.type,
          pageId: page.id,
          pageName: cleanText(page.name, page.id),
          color,
          enabled: group.enabled === true,
        };
        items.push({
          kind: 'highlight',
          id: group.id,
          meta,
          cells: group.cellIndices,
          values: null,
          fingerprint: [group.cellIndices, JSON.stringify(meta)],
        });
      }
    }
    const fields = fieldItems();
    unread = fields.toRead;
    items.push(...fields.items, ...unsentItems(fields.noValues));
    const names = namesItem();
    if (names !== null) items.push(names);
    items.push(...geneSetItems());
    if (visibilityDirty) {
      visibility = visibleCells(state.categoryTransparency);
      visibilityDirty = false;
    }
    items.push({
      kind: 'visibility',
      id: 'visible',
      meta: {},
      cells: visibility.cells,
      values: null,
      fingerprint: [visibility.digest],
    });
    return { identity, items };
  }

  /** The result of one item, its cells named by original position. */
  function resultOf(item, identity, itemRevision) {
    let values = item.values;
    if (values !== null && item.kind === 'continuous' && !(values instanceof Float32Array) && !(values instanceof Float64Array)) {
      values = Float32Array.from(values);
    }
    // Named by original position, ascending, values with their cells:
    // `cells` null is every open cell (values in open order).
    let cells;
    ({ cells, values } = identity.originalValues(item.kind === 'subset' ? null : item.cells, values));
    if (cells !== null && !(cells instanceof Uint32Array)) cells = Uint32Array.from(cells);
    return {
      epoch,
      revision: itemRevision,
      kind: item.kind,
      id: item.id,
      nObs: identity.nOriginal,
      meta: item.meta,
      cells,
      values,
    };
  }

  function reportColorBy(force) {
    const active = state.getActiveField();
    // A gene by its identifier (the var index), as every gene crossing a
    // boundary, with the name the viewer shows only when it differs.
    const field = active === null || active === undefined ? null
      : (state.activeFieldSource === 'var' ? geneIdentities(state.varData).idOf(active.key) : active.key);
    // A gene read for a sample of the open cells (`genes`): how many.
    const sample = state.activeFieldSource === 'var' ? state.geneSampleOfField(active) : null;
    const next = field === null
      ? { field: null, source: null, symbol: null, cells_read: null }
      : { field, source: state.activeFieldSource, symbol: field === active.key ? null : active.key, cells_read: sample === null ? null : sample.cells };
    if (
      !force && colorBy !== null && colorBy.field === next.field && colorBy.source === next.source
      && colorBy.symbol === next.symbol && colorBy.cells_read === next.cells_read
    ) return;
    colorBy = next;
    if (accepts('color_by')) viewerHostSource.notifyColorBy(next);
  }

  /** Send every result that changed since it was last sent, and every removal. */
  function flush() {
    flushWhenSettled.cancel();
    if (!started || !viewerHostSource.isConnected()) return null;
    // Another dataset is open: nothing of it describes the host's cells.
    if (viewerHostSource.getShownHostDataset() === null) return null;
    reportColorBy(false);
    if (!accepts('result')) return null;
    const collected = collect();
    if (unread.length > 0 && loading === null) {
      // Not read yet (restored, or computed and not shown): read in the background, then sent.
      loading = readFields(unread).finally(() => {
        loading = null;
        schedule();
      });
    }
    const present = new Set();
    for (const item of collected.items) {
      const key = itemKey(item.kind, item.id);
      present.add(key);
      if (item.kept === true) continue;
      const previous = sent.get(key);
      if (previous !== undefined && sameFingerprint(previous.fingerprint, item.fingerprint)) continue;
      // One result the protocol refuses (a label it cannot carry) is
      // reported and left out; every other result still reaches the host.
      try {
        const result = resultOf(item, collected.identity, revision + 1);
        viewerHostSource.notifyResult(result);
      } catch (error) {
        console.error(`[ViewerHostResults] The ${item.kind} result "${item.id}" could not be sent:`, error);
        present.delete(key);
        continue;
      }
      revision += 1;
      sent.set(key, { kind: item.kind, id: item.id, revision, fingerprint: item.fingerprint });
    }
    for (const [key, entry] of [...sent]) {
      if (present.has(key)) continue;
      revision += 1;
      sent.delete(key);
      if (accepts('result_removed')) {
        viewerHostSource.notifyResultRemoved({ epoch, revision, kind: entry.kind, id: entry.id });
      }
    }
    return collected;
  }

  function schedule() {
    if (!started) return;
    flushWhenSettled();
  }

  function inventory(identity, dataset) {
    return {
      epoch,
      dataset,
      revision,
      nObs: identity.nOriginal,
      items: [...sent.values()].map(entry => ({ kind: entry.kind, id: entry.id, revision: entry.revision })),
    };
  }

  /**
   * Read each of `fields` the page still lists and has not read. One that
   * fails is reported and not read again (one the page stopped may be read
   * again); the others are still read.
   */
  async function readFields(fields) {
    for (const field of fields) {
      const index = (state.getFields() ?? []).indexOf(field);
      if (index < 0 || field.loaded === true) continue;
      try {
        await state.ensureFieldLoaded(index, { silent: true });
      } catch (error) {
        // A read the page stopped (another dataset, the open cells changed) is no failure of the field.
        if (isCancellation(error)) continue;
        unreadable.add(field);
        console.error(`[ViewerHostResults] Reading the field "${field.key}" to send it failed:`, error);
      }
    }
  }

  const historyFollowed = followCurrentHistory(history, schedule);
  const unsubscribers = [
    historyFollowed.stop,
    state.on('highlight:changed', schedule),
    state.on('page:changed', schedule),
    state.on('field:changed', schedule),
    // A category recolored (the legend, an undo, an agent, a notebook): a
    // categorical result carries its colors. A change of the view in focus
    // reaches the pass through `visibility:changed` (`setActiveView`).
    state.on('colors:changed', schedule),
    // The gene shown read for more of the open cells (`color_by` `cells_read`).
    state.on('gene-sample:changed', schedule),
    state.on('visibility:changed', () => {
      visibilityDirty = true;
      schedule();
    }),
    state.getDerivedResults().onChange(schedule),
    // A computed result mounted, made or gone (`computed-data.js` `subscribe`).
    computed.subscribe(schedule),
  ];

  const api = Object.freeze({
    /**
     * The snapshot: every result again, then the inventory. The dataset
     * opened (or was opened again), or the channel opened again; the host's
     * copy is replaced whole.
     */
    async resync() {
      started = true;
      const dataset = viewerHostSource.getShownHostDataset();
      if (dataset === null) {
        // Another dataset: the host learns it, and holds nothing of it.
        sent.clear();
        if (viewerHostSource.isConnected() && accepts('results')) {
          viewerHostSource.notifyResults(inventory(getCellIdentity(), null));
        }
        return;
      }
      // Nothing counts as sent while the fields are read (a computed column
      // released since is read again), and every result is sent after.
      sent.clear();
      await readFields(fieldItems().toRead);
      sent.clear();
      visibilityDirty = true;
      colorBy = null;
      const collected = flush();
      if (collected !== null && accepts('results')) {
        viewerHostSource.notifyResults(inventory(collected.identity, dataset));
      }
    },

    /**
     * Send now what the page holds: what changed since the last pass, and
     * each field it has to read first once read.
     *
     * @returns {Promise<void>}
     */
    async sendNow() {
      try {
        flush();
        if (loading === null) return;
        await loading;
        flush();
      } catch (error) {
        console.error('[ViewerHostResults] Sending results to the host failed:', error);
      }
    },

    /**
     * A dataset opened in this page (the host's, or another the person
     * chose): a new epoch, whose snapshot follows once the results were
     * sent once (`resync`), at once.
     *
     * @returns {Promise<void>}
     */
    async datasetOpened() {
      flushWhenSettled.cancel();
      epoch = drawEpoch();
      revision = 0;
      sent.clear();
      if (started) await api.resync();
    },

    dispose() {
      flushWhenSettled.cancel();
      for (const unsubscribe of unsubscribers) unsubscribe();
    },
  });
  return api;
}
