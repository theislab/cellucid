/**
 * @fileoverview The Dataset box at the top of the Session panel.
 *
 * It describes the dataset that is open, and only that one: every value is
 * written from the dataset's own identity (`metadata`), where it is stored
 * (`data/anndata-storage.js`), what its data mapping uses, and -- for data
 * read in place from a host -- how much of it has been read
 * (`data/transfer-log.js`). Showing a dataset, a load in progress or no
 * dataset rewrites the whole box, so nothing of an earlier dataset is ever
 * left in it.
 *
 * Layout: the name; one summary line (cells, genes, the dimensions of its
 * maps); where it is read from
 * (format and host); for a format read once into this browser (an `.rds`, a
 * MatrixMarket folder), one line saying where it is kept; for a dataset some
 * of which was not read, one line saying how many of its columns (parts, for
 * a file converted) with each and its reason behind the (i); while it is
 * this browser's copy, opened because its host did not answer
 * (`data/link-copy.js`), a line saying it was not checked
 * against the host, with Check, or that the host has another version, with
 * Open new version; the description, two lines with "More"; the bytes read
 * so far while it is read in place; while the requests to its host are
 * spaced apart (a host that stopped answering for a while:
 * `formats/io/hosts.js`), a line saying so with Forget, which sends them
 * unspaced again; and a "Details" disclosure with the rest
 * (source, citation, format, size, where it is kept, obs fields,
 * embeddings, layers, raw, neighbor graph, latent space, vector fields). Long values wrap; nothing is cut with an ellipsis.
 *
 * A request for in-place data that fails for a moment and is made again is
 * said once, calmly, as a notification that closes when bytes arrive again
 * (while the dataset is still opening, its opening progress says so instead).
 *
 * @module ui/modules/dataset-card
 */

import { renderFactList } from '../components/controls.js';
import { getTransferLog } from '../../../data/transfer-log.js';
import { forgetHostPace, hostPaceNow } from '../../../data/host-link-memory.js';
import { realmHosts } from '../../../formats/io/hosts.js';
import { INPUT_FORMATS, inputFormat } from '../../../data/input-formats.js';
import { notices } from '../../../utils/notices.js';
import { getOpeningProgress } from '../../../data/opening-progress.js';
import { leftOutNotes, missingCount, missingNotes } from '../../../data/anndata-storage.js';
import { onMissingParts } from '../../../data/anndata-reader-client.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { READ_IN_PARTS_INSTEAD, wholeReadKept, wholeReadLine } from '../../../data/whole-read-notice.js';
import { formatAgo, formatBytes, formatCount, formatCountOf, countNoun, formatShare, formatCompactCount } from '../../../utils/format-units.js';
import { describeSubsampleMethod } from '../../../data/subsample.js';
import { onAbort } from '../../../utils/abort.js';
import { NO_DATASET_LABEL } from '../../../words/no-dataset.js';
import { dimensionsLabel } from '../../../words/dimension-names.js';
import { writeText } from '../../utils/dom-utils.js';

const CARD_DOM_KEYS = Object.freeze([
  'root',
  'spinner',
  'name',
  'summary',
  'cells',
  'genes',
  'maps',
  'origin',
  'conversion',
  'leftOut',
  'leftOutText',
  'leftOutNotes',
  'copy',
  'copyText',
  'copyButton',
  'copyFacts',
  'descriptionBlock',
  'description',
  'descriptionToggle',
  'read',
  'pace',
  'paceText',
  'paceForget',
  'details',
  'detailsList',
]);

/**
 * The names a file opened without a source of its own is given: its input
 * format's label (`data/anndata-file-source.js`), "AnnData (.h5ad)", "R
 * object (.rds)".
 */
const GENERIC_SOURCE_NAMES = new Set(INPUT_FORMATS.map(format => format.label));

/** A description longer than this many characters is shown two lines at a time. */
const DESCRIPTION_FOLD_CHARS = 120;

/** Bytes that arrived this recently mean the dataset is being read now. */
const RECEIVING_MS = 1500;

function requireDom(dom) {
  if (dom === null || typeof dom !== 'object') {
    throw new TypeError('The Dataset box requires its DOM elements.');
  }
  for (const key of CARD_DOM_KEYS) {
    if (dom[key] === null || typeof dom[key] !== 'object') {
      throw new TypeError(`The Dataset box requires its ${key} element.`);
    }
  }
  return dom;
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * How a stored dataset is named, by its input format (`input-formats.js`):
 * "h5ad file", "Zarr v2 folder", "Zarr ZIP", "Loom (.loom)", "MuData Zarr
 * v3 folder", "Cell Ranger outs/ folder", "R object (.rds)" (that one read
 * once into this browser says so on a line of its own: `describeConversion`).
 *
 * @param {import('../../../data/anndata-storage.js').AnnDataStorage} storage
 * @returns {string}
 */
export function describeStorageFormat(storage) {
  const format = inputFormat(storage.format);
  if (format.id === 'h5ad') return 'h5ad file';
  if (format.container === 'zarr') {
    const version = storage.zarrVersion === null ? '' : ` v${storage.zarrVersion}`;
    const name = format.id === 'zarr' ? 'Zarr' : format.label;
    return storage.layout === 'zip' ? `${name}${version} ZIP` : `${name}${version} folder`;
  }
  return format.label;
}

/** Whether a stored dataset is AnnData as written, or another format read as AnnData. */
function isStoredAnnData(storage) {
  return storage.format === 'h5ad' || storage.format === 'zarr';
}

/**
 * Where a dataset is read from, as one short line: "h5ad file · this
 * computer", "Zarr v2 folder · theislab.github.io", and for a dataset a host
 * program serves its viewer, the program: "Seurat object (.rds) · R",
 * "h5ad file · Jupyter".
 *
 * @param {import('../../../data/anndata-storage.js').AnnDataStorage|null} storage
 * @param {string|null} [host] - The program serving the viewer ("Python",
 *   "Jupyter", "R"), or null
 * @returns {string}
 */
export function describeOrigin(storage, host = null) {
  if (storage === null) {
    return host ?? '';
  }
  const where = host ?? (storage.remote ? (hostOf(storage.url) ?? storage.url) : 'this computer');
  return `${describeStorageFormat(storage)} · ${where}`;
}

/**
 * How a dataset read once into this browser was read and where it is kept, as
 * one short line; '' for any other dataset (`data/whole-read-notice.js`).
 *
 * @param {import('../../../data/anndata-storage.js').AnnDataStorage|null} storage
 * @returns {string}
 */
export function describeConversion(storage) {
  const conversion = storage?.conversion ?? null;
  return conversion === null ? '' : wholeReadLine(conversion);
}

/**
 * What of a dataset was not read, as one short line ('' when all of it was)
 * and the sentence that says of each what it is and why: what a conversion
 * passed over, then the columns the reader could not read. A file read in
 * place leaves out nothing but columns; a converted one any part. After
 * them, the defaults of the file's own that no longer fit it.
 *
 * @param {import('../../../data/anndata-storage.js').AnnDataStorage|null} storage
 * @returns {{line: string, notes: string[]}}
 */
export function describeLeftOut(storage) {
  const notes = leftOutNotes(storage);
  const conversion = storage?.conversion ?? null;
  const noun = conversion === null || conversion.arrays !== undefined ? 'column' : 'part';
  const unmet = storage?.unmetDefaults ?? [];
  const missing = missingCount(storage);
  const line = [
    missing === 0 ? null : `${formatCountOf(missing, 'part')} missing`,
    notes.length === 0 ? null : `${formatCountOf(notes.length, noun)} not read`,
    unmet.length === 0 ? null : `${formatCountOf(unmet.length, 'default')} not used`,
  ].filter(Boolean).join(' · ');
  return { line, notes: [...missingNotes(storage), ...notes, ...unmet] };
}

/**
 * The bytes read in place so far, as one line, against the file's size when
 * the host states it ("12 MB of 868 MB read in 90 requests"): reading only
 * what the views need is what the line shows.
 *
 * @param {{bytes: number, requests: number, total?: number|null}} entry
 * @param {boolean} receiving
 * @returns {string}
 */
export function describeRead(entry, receiving) {
  const of = Number.isFinite(entry.total) && entry.total > 0 && entry.bytes < entry.total ? ` of ${formatBytes(entry.total)}` : '';
  const amount = `${formatBytes(entry.bytes)}${of} read in ${formatCountOf(entry.requests, 'request')}`;
  return receiving ? `Reading… ${amount}` : amount;
}

function listNames(names) {
  if (names.length === 0) return 'None';
  return names.join(', ');
}

/**
 * The detail rows of one dataset, label and value, from what is known about
 * it. A row whose fact is unknown is left out.
 *
 * @param {Object} metadata - The dataset identity
 * @param {Object|null} storage
 * @param {Object|null} mapping - `describeMapping()`'s facts, or null
 * @param {number|null} [countedEdges] - The graph's edges, once they were read
 * @param {Object|null} [cells] - The cells open (`getCellSubset()`)
 * @param {{kept: number, of: number}|null} [graphShare] - How much of the
 *   graph a subsample keeps, once it was read (`subsampleGraphShare`)
 * @returns {Array<{label: string, value: string, href?: string}>}
 */
export function describeDetails(metadata, storage, mapping, countedEdges = null, cells = null, graphShare = null) {
  const rows = [];
  const source = metadata.source ?? null;
  // A format's label ("AnnData (.h5ad)") says no more than Format does, and
  // a source that is the file itself says no more than File does.
  const sourceIsFile = source !== null && storage !== null && (
    (source.url !== undefined && source.url === storage.url) ||
    (source.url === undefined && source.name === storage.name)
  );
  if (source !== null && !sourceIsFile && (source.url || !GENERIC_SOURCE_NAMES.has(source.name))) {
    rows.push({ label: 'Source', value: source.name, ...(source.url ? { href: source.url } : {}) });
  }
  if (metadata.citation !== undefined) {
    rows.push({
      label: 'Citation',
      value: metadata.citation.text,
      ...(metadata.citation.url ? { href: metadata.citation.url } : {}),
    });
  }
  if (storage !== null) {
    rows.push({ label: 'File', value: storage.name, ...(storage.remote ? { href: storage.url } : {}) });
    rows.push({ label: 'Format', value: isStoredAnnData(storage) ? `AnnData, ${describeStorageFormat(storage)}` : describeStorageFormat(storage) });
    if (storage.bytes !== null) rows.push({ label: 'Size', value: formatBytes(storage.bytes) });
    const conversion = storage.conversion ?? null;
    let read;
    if (conversion !== null) {
      const how = conversion.arrays !== undefined
        ? `Its matrix once, whole (it is stored in one piece, ${formatBytes(conversion.arrays.bytes)} unpacked), the rest in parts`
        : conversion.whole === false
          ? 'Its structure once, its arrays in place'
          : 'Whole, once, from start to end (it cannot be read in parts)';
      read = storage.remote
        ? `${how}, from ${hostOf(storage.url) ?? storage.url}`
        : `${how}, from this computer; nothing is uploaded`;
    } else {
      read = storage.remote
        ? `In place from ${hostOf(storage.url) ?? storage.url}, as views need it`
        : 'From this computer; nothing is uploaded';
    }
    rows.push({ label: 'Read', value: read });
    if (conversion?.matrices !== undefined) {
      rows.push({ label: 'Matrices', value: conversion.matrices.map(({ matrix, file }) => `${expressionMatrixName(matrix)} is ${file}`).join('; ') });
    }
    if (conversion !== null) {
      if (conversion.readAs !== undefined) rows.push({ label: 'Read as', value: conversion.readAs });
      rows.push({ label: 'Kept', value: wholeReadKept(conversion) });
      if (conversion.whole !== false || conversion.arrays !== undefined) rows.push({ label: 'Read in parts', value: READ_IN_PARTS_INSTEAD });
    }
  }
  const stats = metadata.stats;
  // A subsample: how many of the file's cells are open, and how they were chosen.
  rows.push(cells?.kept != null
    ? { label: 'Cells', value: `${formatCount(cells.kept.length)} of ${formatCount(cells.nObs)} (${describeSubsampleMethod(cells.spec)}${cells.autoFit !== null ? ', fitted to this device' : ''})` }
    : { label: 'Cells', value: formatCount(cells?.nObs ?? stats.n_cells) });
  const droplets = storage?.droplets ?? null;
  if (droplets !== null && droplets.atLeast !== null) {
    rows.push({ label: 'Droplets', value: `${formatCount(droplets.kept)} of ${formatCount(droplets.of)}: those with at least ${formatCountOf(droplets.atLeast, 'molecule')}` });
  }
  rows.push({ label: 'Genes', value: formatCount(mapping?.genes ?? stats.n_genes) });
  rows.push({
    label: 'Obs fields',
    value: `${formatCount(stats.n_obs_fields)} (${formatCount(stats.n_categorical_fields)} categorical, `
      + `${formatCount(stats.n_continuous_fields)} continuous)`,
  });
  if (mapping !== null) {
    rows.push({
      label: 'Embeddings',
      value: mapping.embeddings.shown.length === 0
        ? 'None'
        : `${listNames(mapping.embeddings.shown)}`
          + (mapping.embeddings.arrays > mapping.embeddings.shown.length
            ? ` (${formatCount(mapping.embeddings.shown.length)} of ${formatCountOf(mapping.embeddings.arrays, 'obsm array')})`
            : ''),
    });
    if (mapping.modality !== undefined && mapping.modality !== null) {
      rows.push({ label: 'Modality', value: describeModalities(mapping.modality, mapping.modalities ?? []) });
    }
    if (mapping.layers !== null) rows.push({ label: 'Layers', value: listNames(mapping.layers) });
    if (mapping.raw !== null) {
      rows.push({ label: 'Raw', value: mapping.raw === false ? 'None' : formatCountOf(mapping.raw, 'gene') });
    }
  }
  const graph = mapping === null ? graphOf(stats) : mapping.graph;
  const graphValue = describeGraph(graph !== null && graph.edges === null && countedEdges !== null ? { edges: countedEdges } : graph);
  rows.push({
    label: 'Neighbor graph',
    value: graph !== null && cells?.kept != null && graphShare !== null
      ? `${graphValue} (${describeGraphShare(graphShare)})`
      : graphValue,
  });
  if (mapping !== null) {
    rows.push({ label: 'Latent space', value: mapping.latent ?? 'None' });
    rows.push({ label: 'Vector fields', value: listNames(mapping.vectorFields) });
  }
  return rows;
}

/**
 * The modality genes are read of, then the others, each with how many cells
 * it holds where it does not hold every one: "RNA; also sketch (300 of 2,000 cells)".
 *
 * @param {string} shown
 * @param {ReadonlyArray<{name: string, share: string|null}>} modalities
 * @returns {string}
 */
function describeModalities(shown, modalities) {
  const named = ({ name, share }) => (share === null ? name : `${name} (${share})`);
  const others = modalities.filter(({ name }) => name !== shown).map(named);
  return [
    named(modalities.find(({ name }) => name === shown) ?? { name: shown, share: null }),
    ...(others.length === 0 ? [] : [`also ${others.join(', ')}`]),
  ].join('; ');
}

function graphOf(stats) {
  return stats.has_connectivity ? { edges: stats.n_edges } : null;
}

/**
 * How much of its neighbor graph a subsample keeps: the share of the open
 * cells' edges that join two open cells (the others lead to cells left out,
 * and cannot be drawn).
 *
 * @param {{kept: number, of: number}} share
 * @returns {string}
 */
export function describeGraphShare({ kept, of }) {
  if (of === 0) return 'no edge of the open cells';
  return `${formatShare(kept, of)} of the open cells' edges; the others lead to cells not open`;
}

/**
 * @param {{edges: number|null}|null} graph
 * @returns {string}
 */
export function describeGraph(graph) {
  if (graph === null) return 'None';
  if (graph.edges === null) return 'Present, counted when it is first drawn';
  return `${formatCompactCount(graph.edges)} ${countNoun(graph.edges, 'edge')}`;
}

/** Why a copy is not checked, by what the host answered (`data/link-copy.js` `UncheckedCopy.why`). */
const UNCHECKED = Object.freeze({
  offline: () => 'This computer is offline',
  silent: ({ host }) => `${host} does not answer`,
  page: ({ host }) => `A web page answered in place of ${host}, as on a network that asks you to sign in`,
  answer: ({ host }) => `${host} could not say which version it has now`,
  unversioned: ({ host }) => `${host} does not say which version it has now`,
});

/**
 * What the Dataset box says of a dataset opened from this browser's copy:
 * its line (`where` names the host; `line` with its name, `short` where that
 * does not fit), the line's button, and the facts behind it. Null once the
 * host said the copy is its version.
 *
 * @param {import('../../../data/link-copy.js').UncheckedCopy|null} copy
 * @param {number} [now]
 * @returns {{line: string, short: string, action: string, facts: string}|null}
 */
export function describeCopy(copy, now = Date.now()) {
  if (copy === null || copy.state === 'same') return null;
  const { host } = copy;
  const version = `the version ${host} had ${formatAgo(copy.checkedAt, now).long}`;
  if (copy.state === 'changed') {
    return {
      line: `Changed at ${host}`,
      short: 'Changed',
      action: 'Open new version',
      facts: `${host} has another version now. What is open, and all that is computed on it, is of this browser's copy: ${version}.`,
    };
  }
  const refused = copy.refusal === null ? '' : ` ${copy.refusal.message}`;
  return {
    line: `Not checked against ${host}`,
    short: 'Kept copy, not checked',
    action: copy.checking ? 'Checking…' : 'Check',
    facts: `${UNCHECKED[copy.why](copy)}, so this browser's copy is open: ${version}.${refused} ` +
      'It is checked again when the connection is back, and when a part it does not hold is read.',
  };
}

/**
 * @param {Object} options
 * @param {Object} options.dom - The box's elements (`CARD_DOM_KEYS`)
 * @param {(sourceType: string, datasetId: string) => Object|null} options.describeStorage
 *   Where the dataset is stored, or null when its source does not say
 * @param {(sourceType: string) => string|null} [options.describeHost] - The
 *   program serving the viewer a source belongs to ("Python", "Jupyter",
 *   "R"), or null for any other source
 * @param {() => Object|null} options.describeMapping - What the open
 *   dataset's mapping uses (`{genes, graph, embeddings: {shown, dimensions, arrays},
 *   layers, raw, latent, vectorFields}`), or null without a mapping
 * @param {(sourceType: string, datasetId: string) => import('../../../data/link-copy.js').UncheckedCopy|null} [options.copyOf] -
 *   The copy the dataset is read from while its host was not asked, or null
 * @param {() => void} [options.openNewVersion] - Opens the dataset shown as its host has it now
 * @param {Object} [options.log] - The Transfers log
 * @param {{now: (url: string) => ({origin: string, short: string, line: string, why: string}|null),
 *   watch: (listener: () => void) => (() => void), forget: (origin: string) => void}} [options.pace] - The pace
 *   the requests to a host are spaced at now, its changes, and its Forget (`data/host-link-memory.js`)
 * @param {import('../../../utils/notices.js').NoticeCards} [options.notifications]
 * @param {{active: boolean}} [options.opening] - The page's opening progress
 */
export function initDatasetCard({
  dom,
  describeStorage,
  describeMapping,
  describeHost = () => null,
  describeCells = () => null,
  describeGraphShare = () => Promise.resolve(null),
  copyOf = () => null,
  openNewVersion = () => {},
  log = getTransferLog(),
  pace = { now: hostPaceNow, watch: listener => realmHosts.watchPace(listener), forget: forgetHostPace },
  notifications = notices,
  opening = getOpeningProgress(),
}) {
  const elements = requireDom(dom);
  if (typeof describeStorage !== 'function' || typeof describeMapping !== 'function') {
    throw new TypeError('The Dataset box requires describeStorage and describeMapping.');
  }
  const ownerDocument = elements.root.ownerDocument;
  const view = ownerDocument.defaultView;
  const lifecycle = new AbortController();
  /** What the box shows: null for no dataset. */
  let shown = null;
  let readUrl = null;
  let retryNotice = null;
  let readFrame = null;
  let descriptionOpen = false;
  let loadedEdges = null;
  /** How much of the graph in use the subsample keeps, once it was read. */
  let graphShare = null;
  let graphShareRequest = 0;
  /**
   * The box sits above the Session panel's controls, and parts of it change
   * on their own while a dataset stays shown: the read line ("Reading… 7.5 MB
   * of 22 MB read in 8 requests" wraps to two lines where its plain total
   * takes one, and drops "Reading…" 1.5 s after the last bytes), and the
   * whole box while the dataset is read again (Apply in Cells to open): its
   * facts give way to "Reading … again…" and come back. Each change would move
   * every control below it, under a pointer aimed at one: a click would land
   * below a button that had moved up, and do nothing. So the
   * read line keeps the most room it took for the dataset shown, and the box
   * keeps its room while that dataset is read again; a newly shown dataset
   * starts afresh.
   */
  let readLineHeld = 0;
  let boxHeld = 0;
  /** The copy shown (`copyOf`), what stops hearing it, and the notice of its host's new version. */
  let copy = null;
  let stopHearingCopy = () => {};
  let changedNotice = null;
  /** Whether the pace line was shown for the dataset shown (it then keeps its room), and the host it names. */
  let paceShown = false;
  let pacedOrigin = null;
  /** The dataset shown when a loading began (it may be the one read again), or null. */
  let shownBeforeLoading = null;
  /** The name of the synthetic cells shown (the Benchmark's), or null: they are no dataset. */
  let syntheticName = null;

  /**
   * Keep `element` at least as tall as it is now, past `held` px; the room
   * now held. Its exact height: a whole-pixel one moved what is below by the
   * fraction. One not laid out (hidden) holds nothing.
   */
  function holdHeight(element, held) {
    const height = element.offsetHeight > 0 ? element.getBoundingClientRect().height : 0;
    if (!(height > held)) return held;
    element.style.minHeight = `${height}px`;
    return height;
  }

  function releaseReadLine() {
    if (readLineHeld > 0) elements.read.style.minHeight = '';
    readLineHeld = 0;
  }

  function releaseBox() {
    if (boxHeld > 0) elements.root.style.minHeight = '';
    boxHeld = 0;
  }

  function setDescription(text) {
    const has = text.length > 0;
    elements.descriptionBlock.hidden = !has;
    writeText(elements.description, text);
    const folds = text.length > DESCRIPTION_FOLD_CHARS;
    elements.descriptionToggle.hidden = !folds;
    descriptionOpen = false;
    applyDescriptionFold(folds);
  }

  function applyDescriptionFold(folds) {
    elements.description.dataset.folded = String(folds && !descriptionOpen);
    elements.descriptionToggle.setAttribute('aria-expanded', String(descriptionOpen));
    writeText(elements.descriptionToggle, descriptionOpen ? 'Less' : 'More');
  }

  elements.descriptionToggle.addEventListener('click', () => {
    descriptionOpen = !descriptionOpen;
    applyDescriptionFold(true);
  }, { signal: lifecycle.signal });

  function renderDetails(metadata, storage, cells = null) {
    let mapping = null;
    try {
      mapping = describeMapping();
    } catch {
      mapping = null;
    }
    const rows = describeDetails(metadata, storage, mapping, loadedEdges, cells, graphShare);
    // The graph's value is found again when its edges are counted.
    renderFactList(elements.detailsList, rows.map(row => (row.label === 'Neighbor graph' ? { ...row, id: 'dataset-connectivity' } : row)));
    writeText(elements.genes, formatCompactCount(mapping?.genes ?? metadata.stats.n_genes));
    // With none on, the plot says so, and what to do (`empty-view.js`).
    const on = mapping?.embeddings.dimensions ?? [];
    writeText(elements.maps, on.length === 0 ? '' : ` · ${dimensionsLabel(on)}`);
  }

  /** Each dataset starts with its Details closed. */
  function collapseDetails() {
    const header = elements.details.querySelector('.disclosure-header');
    const content = elements.detailsList.parentElement;
    header?.setAttribute('aria-expanded', 'false');
    if (content !== null) content.hidden = true;
  }

  function dismissNotice(notice) {
    if (notice === null) return;
    try {
      notifications.dismiss(notice);
    } catch (error) {
      if (error?.code !== 'notification-missing') throw error;
    }
  }

  function clearRetryNotice() {
    dismissNotice(retryNotice);
    retryNotice = null;
  }

  /**
   * A line that ended: it keeps its room (`shown`: it was shown for this
   * dataset), saying nothing and out of reach, and a focus on its button
   * goes on to the control under it.
   */
  function idleLine(line, button, wasShown) {
    const focused = button.ownerDocument?.activeElement === button;
    line.hidden = !wasShown;
    line.dataset.idle = String(wasShown);
    if (focused) elements.details.querySelector('.disclosure-header')?.focus();
  }

  /** The copy's line (`describeCopy`); a host's new version is also told where the box is not in sight. */
  function renderCopy() {
    const said = describeCopy(copy);
    writeText(elements.copyFacts, said?.facts ?? '');
    if (said === null) {
      idleLine(elements.copy, elements.copyButton, copy !== null);
      return;
    }
    elements.copy.hidden = false;
    elements.copy.dataset.idle = 'false';
    elements.copy.dataset.state = copy.state;
    elements.copy.title = said.facts;
    writeText(elements.copyButton, said.action);
    elements.copyButton.disabled = copy.state === 'unchecked' && copy.checking;
    fitCopyLine(said);
    if (copy.state === 'changed' && changedNotice === null) {
      changedNotice = notifications.warning(`${copy.name} changed at ${copy.host} since this browser kept it. The earlier version stays open.`, {
        category: 'data', duration: 0, title: 'A new version', action: { label: said.action, run: openNewVersion },
      });
    }
  }

  /** The line in one row: with the host's name, or without it where that does not fit (the line above it names the host). */
  function fitCopyLine({ line, short }) {
    writeText(elements.copyText, line);
    if (elements.copy.scrollWidth > elements.copy.clientWidth) writeText(elements.copyText, short);
  }

  /** Follow the copy the dataset shown is read from (null: none). */
  function followCopy(next) {
    if (next === copy) return;
    stopHearingCopy();
    dismissNotice(changedNotice);
    changedNotice = null;
    copy = next;
    stopHearingCopy = copy === null ? () => {} : copy.subscribe(() => renderCopy());
  }

  elements.copyButton.addEventListener('click', async () => {
    const asked = copy;
    if (asked === null) return;
    if (asked.state === 'changed') {
      openNewVersion();
      return;
    }
    await asked.check();
    // The answer to a person who asked: the line alone would look unchanged.
    if (asked === copy && asked.state === 'unchecked') {
      notifications.info(`${UNCHECKED[asked.why](asked)}. This browser's copy stays open.${asked.refusal === null ? '' : ` ${asked.refusal.message}`}`, { category: 'data' });
    }
  }, { signal: lifecycle.signal });
  if (typeof view.ResizeObserver === 'function') {
    let fittedAt = /** @type {number|null} */ (null);
    let frame = 0;
    // In the next frame, never while sizes are told: a line rewritten there changes a size again, which an engine
    // reports as an error of the page.
    const sizes = new view.ResizeObserver(([{ contentRect: { width } }]) => {
      if (width === fittedAt) return;
      fittedAt = width;
      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(() => {
        const said = describeCopy(copy);
        if (said !== null) fitCopyLine(said);
      });
    });
    sizes.observe(elements.root);
    onAbort(lifecycle.signal, () => {
      sizes.disconnect();
      view.cancelAnimationFrame(frame);
    });
  }

  /**
   * The pace line: shown while the requests to the dataset's host are
   * spaced apart. It keeps its room once shown for a dataset, as the read
   * line does (the controls below do not move when the pace relaxes to
   * none), saying nothing then.
   */
  function renderPace() {
    const now = readUrl === null ? null : pace.now(readUrl);
    pacedOrigin = now?.origin ?? null;
    if (now === null) {
      idleLine(elements.pace, elements.paceForget, paceShown);
      return;
    }
    paceShown = true;
    elements.pace.hidden = false;
    elements.pace.dataset.idle = 'false';
    writeText(elements.paceText, now.short);
    elements.pace.title = now.why;
    elements.paceForget.setAttribute('aria-label', `Forget the spacing of requests to ${now.host}`);
  }

  function releasePace() {
    paceShown = false;
    pacedOrigin = null;
    elements.pace.hidden = true;
    elements.pace.dataset.idle = 'false';
    writeText(elements.paceText, '');
  }

  elements.paceForget.addEventListener('click', () => {
    if (pacedOrigin !== null) pace.forget(pacedOrigin);
  }, { signal: lifecycle.signal });
  onAbort(lifecycle.signal, pace.watch(() => renderPace()));

  function renderRead() {
    readFrame = null;
    // The card was destroyed while this frame waited: a notice posted now
    // would outlive it, with nothing left to dismiss it.
    if (lifecycle.signal.aborted) return;
    renderPace();
    const entry = readUrl === null ? null : log.entryFor(readUrl);
    if (entry === null || entry.bytes === 0) {
      elements.read.hidden = true;
      writeText(elements.read, '');
      clearRetryNotice();
      return;
    }
    const age = entry.lastArrivalAt === null ? Infinity : view.performance.now() - entry.lastArrivalAt;
    const receiving = age < RECEIVING_MS;
    elements.read.hidden = false;
    writeText(elements.read, describeRead(entry, receiving));
    readLineHeld = holdHeight(elements.read, readLineHeld);
    // While the dataset opens, its opening progress says it is retrying.
    if (entry.retrying !== null && !opening.active) {
      const message = `Reading ${entry.label} again: a request did not complete. Cellucid keeps trying.`;
      if (retryNotice === null) {
        retryNotice = notifications.info(message, { category: 'data', duration: 0, title: 'Retrying a read' });
      }
    } else {
      clearRetryNotice();
    }
    // "Reading…" becomes the plain total once bytes stop arriving: the box
    // redraws when the last arrival is `RECEIVING_MS` old, and a redraw that
    // finds a later arrival waits for what is left of that one's window.
    // Waiting a whole window from this redraw instead left "Reading…" up for
    // nearly two windows whenever bytes arrived just after it (a first gene
    // read settled 1.5 s late in some runs and not others).
    if (receiving) scheduleRead(RECEIVING_MS - age);
  }

  function scheduleRead(delay = 0) {
    if (readFrame !== null) return;
    const timer = view.setTimeout(() => {
      readFrame = { frame: view.requestAnimationFrame(renderRead) };
    }, delay);
    readFrame = { timer };
  }

  function cancelRead() {
    if (readFrame === null) return;
    if (readFrame.timer !== undefined) view.clearTimeout(readFrame.timer);
    if (readFrame.frame !== undefined) view.cancelAnimationFrame(readFrame.frame);
    readFrame = null;
  }

  onAbort(lifecycle.signal, log.subscribe(() => scheduleRead()));

  function setState(state) {
    elements.root.dataset.state = state;
    elements.root.setAttribute('aria-busy', String(state === 'loading'));
    elements.spinner.hidden = state !== 'loading';
  }

  function hideFacts() {
    elements.summary.hidden = true;
    elements.origin.hidden = true;
    elements.descriptionBlock.hidden = true;
    elements.read.hidden = true;
    elements.pace.hidden = true;
    elements.copy.hidden = true;
    writeText(elements.copyFacts, '');
    renderLeftOut(null);
    elements.details.hidden = true;
    writeText(elements.cells, '');
    writeText(elements.genes, '');
    writeText(elements.origin, '');
    elements.conversion.hidden = true;
    writeText(elements.conversion, '');
    setConversionPlace(null);
    writeText(elements.description, '');
    elements.detailsList.replaceChildren();
  }

  /**
   * Where a dataset read whole once is kept, on the line's own attributes:
   * `data-kept` (`opfs`: this browser's storage, `memory`: this tab),
   * `data-persistent` (kept for later visits) and `data-reused` (opened from
   * what an earlier opening kept); none for any other dataset.
   */
  function setConversionPlace(conversion) {
    const line = elements.conversion;
    if (conversion === null) {
      delete line.dataset.kept;
      delete line.dataset.persistent;
      delete line.dataset.reused;
      return;
    }
    line.dataset.kept = conversion.kept;
    line.dataset.persistent = String(conversion.kept === 'opfs' && conversion.persistent === true);
    line.dataset.reused = String(conversion.reused === true);
  }

  /** What of the file was not read or not used: how much on the line, each part and why behind its (i). */
  function renderLeftOut(storage) {
    const { line, notes } = describeLeftOut(storage);
    elements.leftOut.hidden = line.length === 0;
    writeText(elements.leftOutText, line);
    elements.leftOutNotes.replaceChildren(...notes.map(note => {
      const item = ownerDocument.createElement('li');
      item.textContent = note;
      return item;
    }));
  }

  /** The reads of the open dataset found parts of it missing, or there again. */
  function readMissing() {
    if (shown === null) return;
    let storage;
    try {
      storage = describeStorage(shown.sourceType, shown.metadata.id);
    } catch {
      return;
    }
    shown = { ...shown, storage };
    renderLeftOut(storage);
  }

  onAbort(lifecycle.signal, onMissingParts(readMissing));

  /** No dataset is open. */
  function showNone() {
    shownBeforeLoading = null;
    syntheticName = null;
    releaseReadLine();
    releasePace();
    releaseBox();
    shown = null;
    readUrl = null;
    loadedEdges = null;
    graphShare = null;
    followCopy(null);
    clearRetryNotice();
    hideFacts();
    writeText(elements.name, NO_DATASET_LABEL);
    setState('empty');
  }

  /**
   * A dataset is being opened; `label` says which ("Opening data.h5ad…").
   *
   * @param {string} label
   */
  function showLoading(label) {
    if (typeof label !== 'string' || label.length === 0) {
      throw new TypeError('A loading Dataset box needs its label.');
    }
    if (shown !== null) {
      shownBeforeLoading = { id: shown.metadata.id, sourceType: shown.sourceType, name: shown.metadata.name };
      boxHeld = holdHeight(elements.root, boxHeld);
    }
    shown = null;
    readUrl = null;
    loadedEdges = null;
    graphShare = null;
    clearRetryNotice();
    hideFacts();
    writeText(elements.name, label);
    setState('loading');
  }

  /**
   * Show one open dataset.
   *
   * @param {Object} metadata - Its identity
   * @param {string} sourceType
   */
  function show(metadata, sourceType) {
    const sameDataset = shown !== null && shown.metadata.id === metadata.id && shown.sourceType === sourceType;
    const readAgain = shownBeforeLoading !== null && shownBeforeLoading.id === metadata.id && shownBeforeLoading.sourceType === sourceType;
    shownBeforeLoading = null;
    syntheticName = null;
    if (!sameDataset) {
      loadedEdges = null;
      graphShare = null;
    }
    // Another dataset: its read line takes the room it needs.
    if (!sameDataset && !readAgain) {
      releaseReadLine();
      releasePace();
    }
    let storage = null;
    try {
      storage = describeStorage(sourceType, metadata.id);
    } catch {
      storage = null;
    }
    let cells = null;
    try {
      cells = describeCells(sourceType, metadata.id);
    } catch {
      cells = null;
    }
    shown = { metadata, sourceType, storage, cells };
    writeText(elements.name, metadata.name);
    // A subsample: the cells open of the cells in the file.
    writeText(elements.cells, cells?.kept != null
      ? `${formatCompactCount(cells.kept.length)} of ${formatCompactCount(cells.nObs)}`
      : formatCompactCount(cells?.nObs ?? metadata.stats.n_cells));
    elements.summary.hidden = false;
    const origin = describeOrigin(storage, describeHost(sourceType));
    writeText(elements.origin, origin);
    elements.origin.hidden = origin.length === 0;
    const conversion = describeConversion(storage);
    writeText(elements.conversion, conversion);
    elements.conversion.hidden = conversion.length === 0;
    setConversionPlace(storage?.conversion ?? null);
    renderLeftOut(storage);
    followCopy(copyOf(sourceType, metadata.id));
    renderCopy();
    if (!sameDataset) {
      setDescription(metadata.description);
      collapseDetails();
    }
    elements.details.hidden = false;
    renderDetails(metadata, storage, cells);
    readUrl = storage?.remote ? storage.url : null;
    if (!sameDataset) clearRetryNotice();
    renderRead();
    setState('ready');
    // Its facts are back: the box is as tall as they make it.
    releaseBox();
  }

  /**
   * Synthetic cells are shown (the Benchmark's): no dataset is open, and the
   * box names what is drawn instead ("Synthetic · Atlas-like · 300K"), with
   * no facts, since nothing was read.
   *
   * @param {string} name
   */
  function showSynthetic(name) {
    if (typeof name !== 'string' || name.length === 0) {
      throw new TypeError('Synthetic cells are shown by their name.');
    }
    showNone();
    syntheticName = name;
    writeText(elements.name, name);
    setState('ready');
  }

  /**
   * The name of what the box shows: the open dataset's, the one still shown
   * while another opens, the synthetic cells', or null when nothing is
   * shown. A figure is titled and named by it.
   *
   * @returns {string|null}
   */
  function shownName() {
    return shown?.metadata.name ?? shownBeforeLoading?.name ?? syntheticName;
  }

  /** The mapping changed (another graph, gene list, latent space): rewrite the facts. */
  function refreshFacts() {
    if (shown === null) return;
    renderDetails(shown.metadata, shown.storage, shown.cells);
  }

  /**
   * The edges of the graph in use were read and counted.
   *
   * @param {number} edges
   */
  function showLoadedConnectivityEdges(edges) {
    if (!Number.isSafeInteger(edges) || edges < 0) {
      throw new TypeError('Connectivity edge count must be a non-negative integer.');
    }
    loadedEdges = edges;
    graphShare = null;
    refreshFacts();
    // A subsample: how much of the graph it keeps, now that it was read.
    if (shown?.cells?.kept == null) return;
    const request = ++graphShareRequest;
    const { metadata, sourceType } = shown;
    Promise.resolve(describeGraphShare(sourceType, metadata.id)).then(share => {
      if (request !== graphShareRequest || shown?.metadata !== metadata) return;
      graphShare = share;
      refreshFacts();
    }, () => {});
  }

  showNone();

  return Object.freeze({
    show,
    showLoading,
    showNone,
    showSynthetic,
    shownName,
    refreshFacts,
    showLoadedConnectivityEdges,
    destroy() {
      lifecycle.abort();
      cancelRead();
      clearRetryNotice();
      followCopy(null);
    },
  });
}
