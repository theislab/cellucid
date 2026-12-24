/**
 * @fileoverview Which cells a run is of, and how their number is said: the
 * one rule of it, for every form of Compute and of Analysis, every action an
 * agent or a notebook calls, and every replay.
 *
 * **What is hidden is not computed.** A form's Cells starts on Automatic
 * (`cell-scope.js` `AUTOMATIC_CELLS`): the cells the view in focus
 * shows while it hides any, else every open cell. A highlight page, or some
 * categories of a field, is its cells by the same rule: those the view shows
 * while it hides any, else every one. Every open cell is asked for in so many
 * words (`all`), and takes the hidden ones too.
 *
 * Such a choice is what a form holds and what a call asks for; it is never
 * what a run is recorded with: the run takes the one it stands for as it
 * starts (`cellsTaken`), which says whether it is of the cells shown or of
 * every one (`cell-scope.js` `cellScopeParts`). So a step, a result, the
 * code and Run again name the cells they are of, and none is of others
 * because another filter is on.
 *
 * How many cells a run takes is said on a line of its own above the form's
 * status line whenever they are not simply every cell the view shows and the
 * dataset has open (`cellsLines`): "10,084 of 11,769 cells", of the open ones,
 * or, of a page or categories some of whose cells are hidden, "1,204 of 1,530
 * shown in CD14 monocytes". With nothing hidden and every open cell taken,
 * the form says their number where it always does.
 *
 * A result keeps the cells it ran on. A filter changed since leaves it as it
 * is: not out of date, not made again unasked, and said to be of other cells
 * than are shown (`cellsApart`), with how many each is, wherever the result
 * is listed or shown. Run again takes the cells shown then. A result asked of
 * every open cell is of those whatever the view hides, so nothing is said of
 * it.
 *
 * @module analysis/shared/cells-taken
 */

import { cellSetDigest } from '../../../data/cell-identity.js';
import { formatCount, formatCountOf, formatNames } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { cellScopeOf, cellScopeParts, pageNamedBy } from './cell-scope.js';

/**
 * How many of the open cells the view in focus shows. In a grid of views it
 * is the focused one's: its filters are the ones a person is looking at.
 *
 * @param {{getFilteredCount: () => {shown: number, total: number}}} state
 * @returns {{shown: number, open: number}}
 */
export function cellsShown(state) {
  const { shown, total } = state.getFilteredCount();
  return { shown, open: total };
}

/** Whether the view in focus hides any open cell. @param {Parameters<typeof cellsShown>[0]} state */
function hidesCells(state) {
  const { shown, open } = cellsShown(state);
  return shown < open;
}

/**
 * A set of the file's cells: how many, and which (`data/cell-identity.js`
 * `cellSetDigest`; null: every cell of the file).
 *
 * @typedef {{readonly n: number, readonly digest: string|null}} CellSet
 *
 * The cells the view in focus showed when it was asked: a set, with a byte an
 * open cell (0: hidden), never changed once given out, and a `revision` that
 * moves exactly when the set does.
 *
 * @typedef {CellSet & {readonly cells: Uint8Array, readonly revision: number}} VisibleCells
 *
 * What an analysis without a Run drew, or is about to: which of the open
 * cells it is of (null for every one), or why it draws none.
 *
 * @typedef {{of: {name: string|null, text: string, words: string}|null, none: string|null}} DrawnOf
 */

/** The open cells a byte a cell marks (0: none), as ascending original positions. */
export function originalsMarked(identity, marks) {
  let n = 0;
  for (let i = 0; i < marks.length; i++) if (marks[i] !== 0) n++;
  const positions = new Uint32Array(n);
  for (let i = 0, at = 0; i < marks.length; i++) if (marks[i] !== 0) positions[at++] = i;
  return identity.toOriginal(positions).sort();
}

/** The last answer of `visibleCellsNow` by state, with what it was taken from. */
const VISIBLE = new WeakMap();

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** @returns {VisibleCells} */
function visibleCells(identity, cells, revision) {
  let n = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i] !== 0) n++;
  /** @type {string|null|undefined} */
  let digest;
  return {
    cells, revision, n,
    get digest() {
      if (digest === undefined) digest = n === identity.nOriginal ? null : cellSetDigest(identity.nOriginal, originalsMarked(identity, cells));
      return digest;
    },
  };
}

/**
 * Which cells the view in focus shows now (`VisibleCells`). The page changes
 * its transparency in place, on every visibility pass (a recolor runs one):
 * one answer is kept a state, shared by every form of it, so a pass that left
 * the set as it was costs one comparison, a change one copy, and the digest
 * is worked out only when it is asked for. Null without a transparency.
 *
 * @param {{categoryTransparency?: Uint8Array, _transparencyEpoch?: number, cellIdentity?: any}|null} state
 * @returns {VisibleCells|null}
 */
export function visibleCellsNow(state) {
  const transparency = state?.categoryTransparency;
  if (!(transparency instanceof Uint8Array)) return null;
  const identity = state.cellIdentity;
  const epoch = state._transparencyEpoch ?? 0;
  const kept = VISIBLE.get(state);
  if (kept !== undefined && kept.array === transparency && kept.epoch === epoch && kept.identity === identity) return kept.visible;
  const visible = kept !== undefined && kept.identity === identity && sameBytes(kept.visible.cells, transparency)
    ? kept.visible
    : visibleCells(identity, transparency.slice(), (kept?.visible.revision ?? 0) + 1);
  VISIBLE.set(state, { array: transparency, epoch, identity, visible });
  return visible;
}

/**
 * Every open cell, as a set.
 * @param {{n: number, isSubset: boolean, digest: string}} identity - The open cells (`data/cell-identity.js`)
 * @returns {CellSet}
 */
export const openCells = identity => ({ n: identity.n, digest: identity.isSubset ? identity.digest : null });

/**
 * The part of the dataset a run is of, where a choice or the pages it
 * compares name one: a highlight page's cells, those of several, or of some
 * categories. Which open cells they are, and what they are called.
 *
 * @typedef {Object} NamedCells
 * @property {ArrayLike<number>} cells - Their open positions, ascending, each once; the same list while they are the same
 * @property {'page'|'pages'|'category'|'categories'} kind
 * @property {string|null} name - The page's name, or the category's; null of several
 *
 * What a run asks for the part it is of: undefined of the whole dataset,
 * null where which cells those are is not known now (a page there is not,
 * categories whose codes are to be read).
 * @typedef {() => NamedCells|null|undefined} PartOf
 */

/** The cells at open positions, as a set. @returns {CellSet} */
function cellsAt(identity, positions) {
  /** @type {string|null|undefined} */
  let digest;
  return {
    n: positions.length,
    get digest() {
      if (digest === undefined) digest = positions.length === identity.nOriginal ? null : cellSetDigest(identity.nOriginal, identity.toOriginal(Uint32Array.from(positions)).sort());
      return digest;
    },
  };
}

/** Every cell of each list of cells a choice names, as a set. */
const EVERY = new WeakMap();
/** The last answer of `visibleAmong` for each list, with the visible cells it was taken from. */
const AMONG = new WeakMap();

/** Every cell a choice names, as a set. @returns {CellSet} */
function everyOf(group, identity) {
  let set = EVERY.get(group.cells);
  if (set === undefined) EVERY.set(group.cells, set = cellsAt(identity, group.cells));
  return set;
}

/**
 * Those of a list of open cells that a view shows, as a set. One answer is
 * kept a list, so what asks again (the line above Run, a list of results) of
 * the same cells costs nothing; the digest is worked out only when asked for.
 *
 * @param {VisibleCells} visible
 * @param {ArrayLike<number>} positions - Ascending, each once
 * @param {any} identity
 * @returns {CellSet}
 */
function visibleAmong(visible, positions, identity) {
  const kept = AMONG.get(positions);
  if (kept?.visible === visible) return kept.set;
  let n = 0;
  for (let i = 0; i < positions.length; i++) if (visible.cells[positions[i]] !== 0) n++;
  const shown = () => {
    const out = new Uint32Array(n);
    for (let i = 0, at = 0; at < n; i++) if (visible.cells[positions[i]] !== 0) out[at++] = positions[i];
    return out;
  };
  /** @type {CellSet|undefined} */
  let set;
  const answer = { n, get digest() { return (set ??= cellsAt(identity, n === positions.length ? positions : shown())).digest; } };
  AMONG.set(positions, { visible, set: answer });
  return answer;
}

/**
 * The cells value a run takes now: Automatic, a page and categories as what
 * they stand for, which says whether that is of the cells the view shows or
 * of every one; a value that says so already as it is. A view that hides
 * every cell leaves them on the visible cells, of which there are none: the
 * run is refused, never quietly made on the hidden ones.
 *
 * @param {unknown} cells - A Cells or Within option's value
 * @param {Parameters<typeof cellsShown>[0]} state
 * @returns {any}
 */
export function cellsTaken(cells, state) {
  const { named, among } = cellScopeParts(cells);
  if (among !== null || cells === undefined) return cells;
  return cellScopeOf({ named, among: hidesCells(state) ? 'visible' : 'all' });
}

/**
 * The visible cells a run of these takes, as a set: every one the view
 * shows, or those of the part it is of. Null for a run that takes no visible
 * cells, and where which cells those are is not known now.
 *
 * @param {unknown} cells - The cells as a run takes them (`cellsTaken`)
 * @param {Parameters<typeof visibleCellsNow>[0]} state
 * @param {PartOf} partOf
 * @param {() => VisibleCells|null} [shown] - What the view shows: now, unless a drawing keeps what it showed before
 * @returns {CellSet|null}
 */
export function visibleTaken(cells, state, partOf, shown = () => visibleCellsNow(state)) {
  const visible = cellScopeParts(cells).among === 'visible' ? shown() : null;
  const part = visible === null ? null : partOf();
  if (part === null || part === undefined) return part === null ? null : visible;
  return visibleAmong(visible, part.cells, /** @type {any} */ (state).cellIdentity);
}

/**
 * How many open cells a run takes, and, where it is of a part of the
 * dataset, of how many (`group`), with what those are called.
 *
 * @typedef {{cells: number, group: {cells: number, kind: NamedCells['kind'], name: string|null}|null}} CellCount
 */

/**
 * How many open cells a run of these cells takes, where that is known with
 * no read; null where it is not.
 *
 * @param {unknown} cells - A Cells or Within option's value
 * @param {Parameters<typeof cellsShown>[0]} state
 * @param {PartOf} partOf
 * @returns {CellCount|null}
 */
export function cellsCounted(cells, state, partOf) {
  const taken = cellsTaken(cells, state);
  const { among } = cellScopeParts(taken);
  const part = partOf();
  if (part === undefined) {
    const { shown, open } = cellsShown(state);
    return { cells: among === 'all' ? open : shown, group: null };
  }
  const visible = part === null || among === 'all' ? null : visibleTaken(taken, /** @type {any} */ (state), () => part);
  if (part === null || (visible === null && among === 'visible')) return null;
  return { cells: visible?.n ?? part.cells.length, group: { cells: part.cells.length, kind: part.kind, name: part.name } };
}

/** The last answer of `cellsCountedRead` for the visible cells, or for a list of cells a choice names. */
const COUNTED_READ = new WeakMap();

/**
 * How many of the cells a run takes genes are read for: `cellsCounted` among
 * the first `sample.cells` open cells, which are all such a run takes. One
 * answer is kept a list, as `visibleAmong` keeps its own.
 *
 * @param {unknown} cells - A Cells or Within option's value
 * @param {Parameters<typeof cellsShown>[0]} state
 * @param {PartOf} partOf
 * @param {{cells: number}} sample - The cells genes are read for (`shared/gene-sample-cells.js`)
 * @returns {number|null} Null where `cellsCounted` is
 */
export function cellsCountedRead(cells, state, partOf, { cells: bound }) {
  const taken = cellsTaken(cells, state);
  const part = partOf();
  const visible = cellScopeParts(taken).among === 'visible' ? visibleCellsNow(/** @type {any} */ (state)) : null;
  if (part === null) return null;
  if (part === undefined && visible === null) return bound;
  const list = part?.cells ?? null;
  const of = list ?? /** @type {VisibleCells} */ (visible);
  const kept = COUNTED_READ.get(of);
  if (kept?.bound === bound && kept.visible === visible) return kept.n;
  let n = 0;
  if (list === null) {
    for (let cell = 0; cell < bound; cell++) if (visible.cells[cell] !== 0) n++;
  } else {
    for (let i = 0; i < list.length && list[i] < bound; i++) if (visible === null || visible.cells[list[i]] !== 0) n++;
  }
  COUNTED_READ.set(of, { bound, visible, n });
  return n;
}

/**
 * A number of cells against the open ones, or a page's: "10,084 of 11,769 cells".
 *
 * @param {number} cells
 * @param {number} open
 */
export const cellsOfOpen = (cells, open) => `${formatCount(cells)} of ${formatCountOf(open, 'cell')}`;

/** What a part of the dataset is called in a sentence: by its name, else what it is. */
const groupName = ({ name, kind }) => name ?? `the ${kind} chosen`;

/** What a title calls the visible cells of a page or of categories. */
const visibleOf = name => `visible cells of ${name}`;

/**
 * How a result of a highlight page's cells says them (as `cellsOfResult`):
 * every one of its `cells`, or the `shown` ones the view showed; null where
 * they are every open cell. `of` is what the words name, for them to be said
 * again once it is renamed (`result-names.js`), here and of categories.
 *
 * @param {{page: string, cells: number, shown: number|null, open: number}} of
 */
export function saidOfPage(of) {
  const { page, cells, shown, open } = of;
  const some = shown !== null && shown !== cells;
  const count = some ? shown : cells;
  if (count === open) return null;
  const text = cellsOfOpen(count, open);
  return some ? { name: visibleOf(page), text, words: `the ${formatCount(count)} of ${formatCountOf(cells, 'cell')} of ${page} the view showed, ${text}`, of }
    : { name: page, text, words: `the cells of ${page}, ${text}`, of };
}

/**
 * How a result within the categories of a field says its cells: of those
 * named, or of every one (null), together or `each` by itself.
 *
 * @param {{field: string, categories: string[]|null, each: boolean, shown: string|null}} of - `shown`: only the cells
 *   the view showed, their number of the open ones (`cellsOfOpen`); null: every one
 */
export function saidOfCategories(of) {
  const { field, categories, each, shown } = of;
  const names = categories === null ? null : formatNames(categories);
  const whose = `${each ? (names === null ? 'each category' : `each of ${names}`) : names ?? 'every category'} of ${field}`;
  const name = each ? null : names;
  if (shown !== null) return { name: name === null ? null : visibleOf(name), text: shown, words: `the cells the view showed of ${whose}, ${shown}`, of };
  return { name, text: names !== null ? 'Chosen categories' : each ? 'Each category' : 'Every category', words: each ? whose : `the cells of ${whose}`, of };
}

/**
 * Which of the open cells a result is of, where it is not every one, from
 * what it was computed on (`shared/result-provenance.js`): its number in the
 * line's words (`text`), which they are with it (`words`, as "computed
 * on" is followed), and what a title calls them (`name`; null where only the
 * analysis can name them). Null for a result of every open cell, and for
 * one within the categories of a field, which its analysis names
 * (Differential expression).
 *
 * @param {unknown} cells - The Cells or Within the result was made with; null where the analysis has no such option
 * @param {{cells: {open: number}|null, visible: {cells: number}|null, pages: ReadonlyArray<{name: string, cells: number|null}>}} provenance
 * @param {{ofPages?: boolean}} [how] - `ofPages`: it compares the cells of the pages recorded with it
 * @returns {{name: string|null, text: string, words: string}|null}
 */
export function cellsOfResult(cells, provenance, { ofPages = false } = {}) {
  const { named, among } = cellScopeParts(cells);
  if (cells === null || (named === null && among === 'all')) return null;
  const open = provenance.cells?.open ?? 0;
  const said = (count, which, name) => (count === open ? null : { name, text: cellsOfOpen(count, open), words: `${which}, ${cellsOfOpen(count, open)}` });
  // One page compared with no other is named, as the page a choice of cells names.
  const compared = named === null && ofPages && provenance.pages.length === 1 && provenance.pages[0].name !== null;
  if (named === null && !compared) return said(provenance.visible?.cells ?? 0, `the cells the view showed${ofPages ? ' of the pages compared' : ''}`, 'visible cells');
  const shown = among === 'visible' ? provenance.visible?.cells ?? null : null;
  // A page a run is of is the last of the pages recorded with it.
  const page = compared || pageNamedBy(named) !== null ? provenance.pages.at(-1) : undefined;
  if (page !== undefined) return saidOfPage({ page: page.name, cells: page.cells ?? 0, shown, open });
  return shown === null ? { name: null, text: 'Chosen categories', words: 'the cells of the categories chosen' }
    : said(shown, 'the cells the view showed of the categories chosen', null);
}

/**
 * What is said of a result of other cells than are shown.
 *
 * @typedef {Object} CellsApart
 * @property {string} text - In the words of a line
 * @property {string} sentence - With how many each is
 * @property {boolean} none - Whether the view shows none of them now, so that a run would have none to take
 */

/**
 * What a result of other cells than are shown says after its sentence: how
 * to have it of those shown, or, where none is, what that needs first.
 *
 * @param {Pick<CellsApart, 'none'>} apart
 * @param {string} run - The sentence of the run, or the drawing, that takes the cells shown
 * @param {string} [again] - What makes it anew, as a sentence about it begins
 */
export const againWords = ({ none }, run, again = 'Run it again') => (none ? `Show some of them to ${lowerFirst(again)}.` : run);

/** What a line says of a result of other cells than are shown (`cellsApart`), and where something else stands on it. */
export const CELLS_APART = 'of other cells than are shown';
export const CELLS_APART_SHORT = 'of other cells';

/**
 * What is said of a result of other cells than a run asked the same would
 * take now: in the words of a line (`text`) and in a sentence with how many
 * each is. Null where they are the same cells. The sets are compared by their
 * number first, so their digests are read only where that is the same.
 *
 * How many cells a part of the dataset held when the result ran is not said:
 * it may have been changed since (the result is then out of date).
 *
 * @param {CellSet} of - The cells it is of
 * @param {CellSet} now - The cells a run asked the same takes now
 * @param {{cells: number, group: string|null}} whole - How many cells they are some of now: the open ones, or those of
 *   the part they are of (`group`, what it is called)
 * @param {string} when - When it took them
 * @returns {CellsApart|null}
 */
function cellsApart(of, now, { cells: every, group }, when) {
  if (of === now || (of.n === now.n && of.digest === now.digest)) return null;
  const ran = of.n === every ? (group === null ? 'every open cell' : `every cell of ${group}`)
    : `the ${group === null ? cellsOfOpen(of.n, every) : `${formatCountOf(of.n, 'cell')} of ${group}`} the view showed ${when}`;
  const shown = now.n === every ? 'every one now' : now.n === 0 ? 'none now' : now.n === of.n ? 'as many now, not the same ones' : `${formatCount(now.n)} now`;
  return { text: CELLS_APART, sentence: `It is of ${ran}; the view shows ${shown}.`, none: now.n === 0 };
}

/**
 * `cellsApart` of a result asked of `made`, held against the cells `asked`
 * takes now, where both name the same part of the dataset (the caller knows
 * whether they do): a result of the visible cells, or one of every cell a
 * form asks for with nothing said of the hidden ones. Null where `asked` says
 * which of the cells it takes and `made` took the other, and while which
 * cells those are is not known.
 *
 * @param {object} asking
 * @param {unknown} asking.made - The cells the result was made with
 * @param {unknown} asking.asked - Those asked for now: a form's choice, or `made` itself (Run again)
 * @param {CellSet|null} asking.visible - The visible cells the result took, where it took some
 * @param {CellSet|null} asking.every - The open cells it took, where it took every one
 * @param {string} [asking.when] - When it took them, as a sentence ends with it
 * @param {Parameters<typeof visibleCellsNow>[0] & Parameters<typeof cellsShown>[0]} state
 * @param {PartOf} partOf - As it is now
 */
export function resultCellsApart({ made, asked, visible, every, when = 'when it ran' }, state, partOf) {
  const { among } = cellScopeParts(made);
  const { among: askedAmong } = cellScopeParts(asked);
  if (among === null || (askedAmong !== null && askedAmong !== among)) return null;
  const part = partOf();
  if (part === null) return null;
  const identity = /** @type {any} */ (state).cellIdentity;
  // Of a part that changed since, the result is out of date: every cell of it is every one now.
  const all = part === undefined ? openCells(identity) : everyOf(part, identity);
  const of = among === 'visible' ? visible : part === undefined ? every : all;
  const taken = cellsTaken(asked, state);
  const now = cellScopeParts(taken).among === 'visible' ? visibleTaken(taken, state, () => part) : all;
  return of === null || now === null ? null : cellsApart(of, now, { cells: all.n, group: part === undefined ? null : groupName(part) }, when);
}

/**
 * Why a run of these cells is refused, or nothing drawn of them, where they
 * are none, and what to do.
 *
 * @param {string|null} label - The label of the option that says which cells it is of ("Cells", "Within"); null for a
 *   drawing of its pages, which has none
 * @param {string|null} every - Its choice of every open cell
 * @param {{cells: number, kind?: NamedCells['kind'], name?: string|null}|null} [group] - How many cells the part it is of
 *   holds, hidden ones among them (`CellCount`); null of the whole dataset
 */
export function noCellWords(label, every, group = null) {
  const pages = label === null || group?.kind === 'pages';
  const of = pages ? group?.name ?? 'the pages chosen' : `what ${label} names`;
  if (group !== null && group.cells === 0) return `No open cell is in ${of}. Choose ${pages ? 'others' : `another, or ${every}`}.`;
  return `The view shows no cell${group === null ? '' : ` of ${of}`}. Show some${label === null ? '' : `, or set ${label} to ${every}`}.`;
}

/**
 * The line that says how many cells a run takes: of a part of the dataset
 * the view hides some of, how many of its cells are shown; else how many of
 * the open cells. None where the form needs none: every open cell is taken and
 * the view hides none.
 *
 * A page or a category has a name of any length, and the line is one line of
 * a narrow panel, so there it is given in full and in fewer words, for the
 * form to say the fullest that fits (`ui/components/cells-line.js`): the
 * control beside it has the name.
 *
 * A run that reads genes while they are read for a sample of the open cells
 * takes no other: how many of the cells asked for those are is then the line.
 *
 * @param {CellCount|null} counted - How many the run takes; null while that is not known
 * @param {Parameters<typeof cellsShown>[0]} state
 * @param {number|null} [read] - How many of them genes are read for (`cellsCountedRead`); null: every one, or none is read
 * @returns {string[]} The fullest first; none where there is no line
 */
export function cellsLines(counted, state, read = null) {
  if (counted === null) return [];
  const { cells, group } = counted;
  if (read !== null && read < cells) {
    const many = `${cellsOfOpen(read, cells)} read`;
    return [...(group === null || group.name === null ? [] : [`Genes read for ${cellsOfOpen(read, cells)} of ${group.name}`]), `Genes read for ${cellsOfOpen(read, cells)}`, many];
  }
  if (group !== null && cells < group.cells) {
    const many = `${formatCount(cells)} of ${formatCount(group.cells)} shown`;
    return [...(group.name === null ? [] : [`${many} in ${group.name}`]), `${many} in the ${group.kind}`, many];
  }
  const { shown, open } = cellsShown(state);
  return cells === open && shown === open ? [] : [cellsOfOpen(cells, open)];
}
