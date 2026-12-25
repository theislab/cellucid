/**
 * @fileoverview The branch graph in the sidebar: a
 * virtualised tree of the rows `graph-layout.js` lays out. Only the rows in
 * view (plus a few above and below, and the row with the keyboard focus)
 * exist in the page, so a history of any length opens, scrolls and takes a
 * new step in time with the display: the rows are kept by key and written
 * again only when what they show changed.
 *
 * **A row is its label's line.** The label takes the row's width; when the
 * step was is in its hover hint and its details. A label longer than the row
 * (a name a person typed) wraps rather than being cut, and the row grows:
 * each row's height is measured when it is drawn (one line until then), and
 * the rows above the view keep their place while heights settle.
 *
 * **Interaction.** A click only selects a row (and gives
 * it the keyboard focus); Shift+click extends the selection over consecutive
 * rows of one line. A double-click (a double tap on a touch screen) shows
 * the step. The row's `›` button opens or closes its details, inline under
 * it. The toggle expands a stub, a turn, a group or a run.
 *
 * **Keyboard** (the tree pattern): ↑/↓ move (with Shift, extend the
 * selection), →/← expand or go in / collapse or go to the parent, Home/End,
 * Enter shows, Space opens the details, F2 renames, Delete deletes (asks),
 * Shift+F10 or the Menu key opens the row's menu, `[`/`]` previous/next
 * fork, Alt+↑/↓ show the previous/next step, Ctrl/⌘+G groups the selection,
 * Ctrl/⌘+Shift+B branches from the selected step, `/` searches.
 *
 * **Accessible.** `role="tree"` with `aria-multiselectable`; each row a
 * `treeitem` with its level, its place among its siblings, whether it is
 * expanded and selected, and a name that says the step, its branch, who
 * acted, when, and what starts there.
 *
 * @module ui/modules/state/graph
 */

import { layoutGraph, rowOfStep, revealPlan, selectedSteps } from './graph-layout.js';
import { describeRow, rowMark } from './model.js';
import { ROW_MARKS } from './shared.js';
import { REST_MS } from '../../components/full-text-reveal.js';
import { createShape, shapeMarkup } from '../../components/shape.js';
import { isPanelShown } from '../../core/visibility-gate.js';
import { StyleManager } from '../../../../utils/style-manager.js';
import { isValueEntry } from '../../../../utils/key-ownership.js';
import { stepInWords } from '../../../history/model.js';
import { debounce } from '../../../../utils/debounce.js';
import { mediaMatches } from '../../../../utils/media-query.js';
import { writeText } from '../../../utils/dom-utils.js';

/** Rows drawn beyond the view on each side. */
const OVERSCAN = 8;
/** Two taps on one row within this long are a double tap. */
const DOUBLE_TAP_MS = 350;
const TIME_REFRESH_MS = 30_000;

/** A small chevron the details button draws (decorative). */
const DETAILS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg>';
const CHAT_ICON = shapeMarkup('arrow-up-right');
const MORE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

/**
 * @param {object} options
 * @param {HTMLElement} options.container - the scrolling tree (`#history-graph`)
 * @param {HTMLButtonElement} options.where - the "Shown: step 12 ↑" pill
 * @param {object} options.handlers
 * @param {(row: object) => void} options.handlers.show - double-click, Enter
 * @param {(row: object, close: () => void) => HTMLElement} options.handlers.details - its details' content
 * @param {(row: object, anchor: Element, selection: {steps: string[], problem: string|null}, at?: {x: number, y: number}|null) => void} options.handlers.menu -
 *   `at`: the pointer, for a context menu
 * @param {(row: object) => void} options.handlers.rename
 * @param {(row: object) => void} options.handlers.remove
 * @param {(selection: {steps: string[], problem: string|null}) => void} options.handlers.group
 * @param {(row: object) => void} options.handlers.branchHere
 * @param {(turnId: string) => boolean} options.handlers.canOpenChat - whether a chat here holds the turn
 * @param {(turnId: string) => void} options.handlers.openChat
 * @param {() => void} options.handlers.search
 * @param {(selection: {steps: string[], problem: string|null}) => void} [options.handlers.selectionChanged]
 * @param {boolean} [options.expandAll] - every branch expanded (the branch map's graph)
 * @param {() => number} [options.now]
 */
export function createGraph({ container, where, handlers, expandAll = false, now = () => Date.now() }) {
  const ownerDocument = container.ownerDocument;
  const controller = new AbortController();
  const { signal } = controller;
  container.setAttribute('role', 'tree');
  container.setAttribute('aria-multiselectable', 'true');
  const sizer = ownerDocument.createElement('div');
  sizer.className = 'hg-sizer';
  container.replaceChildren(sizer);
  const hint = ownerDocument.createElement('div');
  hint.className = 'hg-hint';
  hint.setAttribute('role', 'tooltip');
  hint.id = `${container.id}-hint`;
  hint.hidden = true;
  container.after(hint);

  /** What the graph shows: the history, the layout and the state of the person's choices. */
  let view = null;
  let historyId = null;
  let layout = { rows: [], headRow: -1, columns: 1, steps: 0, undone: 0, matches: null, kept: 0 };
  /** The last layout and the view it was laid out from (the next one may extend it). */
  let laidOut = null;
  let layoutOptions = {};
  const expandedForks = new Set();
  const collapsedTurns = new Set();
  const expandedGroups = new Set();
  const expandedRuns = new Set();
  /** key → index in layout.rows */
  let indexOf = new Map();
  /** Measured row heights by key (rows not drawn yet count one line). */
  const heights = new Map();
  let offsets = new Float64Array(1);
  /** The rows' total last written as the tree's `--hg-total`. */
  let writtenTotal = null;
  let baseHeight = 28;
  /** Rows drawn: key → {element, signature, parts} */
  const drawn = new Map();
  /** Row elements scrolled out of view, kept to draw the next rows in (scrolling builds no element). */
  const spare = [];
  let focusKey = null;
  /** Whether a new layout took the row that has the keyboard's focus, and the next drawing gives it to `focusKey`'s. */
  let focusMoves = false;
  let anchorKey = null;
  let detailsKey = null;
  let detailsElement = null;
  /** Draws again when the tree, or the details open in it, are another size. */
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null;
  let detailsSignature = null;
  /**
   * The history changed since the details were built: they are built again,
   * unless someone is writing in them (a field focused, or a note's editor
   * open), then once that ends. A redraw for any other reason (the panel's
   * busy state, the clock, memory) keeps them as they are, so a control in
   * them is never replaced under the pointer or the keyboard.
   */
  let detailsStale = false;
  /** The history version (`options.version`) the details were last told of. */
  let detailsVersion = null;
  let lastHead = null;
  /** The width the labels last wrapped at: the tree's, and whether the scrollbar strip is kept clear. */
  let lastWidth = '';
  let lastTap = { key: null, at: 0 };
  /** When a double tap last showed a row: the dblclick a browser may send for the same taps is not a second. */
  let tapShownAt = -Infinity;

  // ---------------------------------------------------------------- layout

  /**
   * Lay the rows out again. `changed`: the history changed (not the rows
   * opened), so a history that only took new steps is laid out from the
   * layout before (`layoutGraph`'s appends): the rows kept keep their keys'
   * places and their offsets.
   */
  function relayout(changed = false) {
    const before = layout;
    const focusedRow = focusKey === null ? undefined : before.rows[indexOf.get(focusKey)];
    if (view === null) {
      layout = { rows: [], headRow: -1, columns: 1, steps: 0, undone: 0, matches: null, kept: 0 };
    } else {
      const forks = expandAll ? new Set(view.branches().map(branch => branch.id)) : expandedForks;
      const options = { ...layoutOptions, expandedForks: forks, collapsedTurns, expandedGroups, expandedRuns };
      const same = laidOut !== null && laidOut.view.id === view.id && laidOut.offDomains === offDomainsKey(layoutOptions) && !expandAll;
      layout = layoutGraph(view, options, changed && same ? laidOut : null);
      laidOut = { view, layout, offDomains: offDomainsKey(layoutOptions) };
    }
    const kept = layout.kept ?? 0;
    if (kept > 0) {
      for (let index = kept; index < before.rows.length; index++) indexOf.delete(before.rows[index].key);
      for (let index = kept; index < layout.rows.length; index++) indexOf.set(layout.rows[index].key, index);
    } else {
      indexOf = new Map(layout.rows.map((row, index) => [row.key, index]));
    }
    if (focusKey !== null && !indexOf.has(focusKey)) focusKey = rowInPlaceOf(focusedRow);
    if (anchorKey !== null && !indexOf.has(anchorKey)) anchorKey = null;
    if (detailsKey !== null && !indexOf.has(detailsKey)) closeDetailsNow();
    computeOffsets(kept);
  }

  /**
   * The row to focus for one the new layout has not: where the keyboard is on it, the row that holds its steps now
   * (a run they were folded into), else the step shown; null where the focus is elsewhere.
   */
  function rowInPlaceOf(row) {
    if (row === undefined || !(drawn.get(row.key)?.element.contains(ownerDocument.activeElement) ?? false)) return null;
    const holder = row.stepIds.map(id => rowOfStep(layout.rows, id)).find(index => index !== -1);
    const key = holder === undefined ? currentKey() : layout.rows[holder].key;
    focusMoves = key !== null;
    return key;
  }

  /** The domains not recorded now, as a key: a layout from another set lays out again. */
  function offDomainsKey(options) {
    return [...(options?.offDomains ?? [])].sort().join(' ');
  }

  /** Each row's top from row `from` on (the rows above keep theirs). */
  function computeOffsets(from = 0) {
    const rows = layout.rows;
    if (offsets.length < rows.length + 1) {
      const grown = new Float64Array(Math.max(rows.length + 1, offsets.length * 2));
      grown.set(offsets.subarray(0, Math.min(offsets.length, from + 1)));
      offsets = grown;
    }
    let at = from === 0 ? 0 : offsets[from];
    for (let index = from; index < rows.length; index++) {
      offsets[index] = at;
      at += heights.get(rows[index].key) ?? baseHeight;
    }
    offsets[rows.length] = at;
    // On the tree itself: its own height follows it (up to its most), and the sizer inherits it. Written only
    // when it moved: each write makes the page lay the tree out again before its next measure.
    if (writtenTotal !== at) {
      writtenTotal = at;
      StyleManager.setVariable(container, '--hg-total', `${at}px`);
    }
  }

  /** The first row whose bottom is below `y`. */
  function rowAt(y) {
    let lo = 0;
    let hi = layout.rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1] <= y) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo);
  }

  // ---------------------------------------------------------------- drawing

  /**
   * Everything a drawn row shows, read from the row, its words and the
   * graph's state: `writeRow` writes the row from this and from nothing
   * else, and the row's signature is this as text, so a change of anything
   * the row shows (whether its details are open included) writes it again,
   * and a draw that changes none writes nothing.
   */
  function rowFacts(row, words) {
    // The flags' marks (`ROW_MARKS`), in the order they are drawn.
    const flags = [];
    if (row.kind === 'step') {
      if (row.step.bookmark) flags.push('bookmark');
      if ((row.step.notes?.length ?? 0) > 0) flags.push('note');
      if (row.stale !== null || row.flagged) flags.push('stale');
    } else if (row.kind === 'fork') {
      if (row.branch.id === view.mainBranch) flags.push('bookmark');
      if (row.branch.locked) flags.push('locked');
    } else if ((row.kind === 'group' && (row.group.notes?.length ?? 0) > 0) || (row.kind === 'turn' && (row.turn?.notes?.length ?? 0) > 0)) {
      flags.push('note');
    }
    return {
      key: row.key,
      kind: row.kind,
      position: row.position ?? '',
      dim: row.dim,
      level: row.level,
      setSize: row.setSize,
      posInSet: row.posInSet,
      expanded: row.expanded,
      indent: row.indent,
      column: row.column,
      color: row.color,
      segments: row.segments.map(segment => ({ part: segment.part, column: segment.column, color: segment.color, faded: segment.faded })),
      elbow: row.elbow === null ? null : { from: row.elbow.from, color: row.elbow.color },
      mark: rowMark(row),
      flags,
      label: words.label,
      meta: words.meta,
      badge: words.badge,
      origin: row.kind === 'step' ? row.step.by?.origin ?? '' : '',
      name: words.name,
      chat: row.kind === 'turn' && handlers.canOpenChat(row.turnId),
      details: row.kind === 'paused' ? null : { noun: detailsNoun(row), open: detailsKey === row.key },
      branchMenu: row.kind === 'fork' ? row.branch.name : null,
    };
  }

  /** A row's facts as one text, the same for the same facts. */
  const signatureOf = facts => JSON.stringify(facts);

  function buildRow() {
    const element = ownerDocument.createElement('div');
    element.className = 'hg-row';
    element.setAttribute('role', 'treeitem');
    element.tabIndex = -1;
    const line = ownerDocument.createElement('div');
    line.className = 'hg-line';
    const rail = ownerDocument.createElement('span');
    rail.className = 'hg-rail';
    rail.setAttribute('aria-hidden', 'true');
    const toggle = ownerDocument.createElement('span');
    toggle.className = 'hg-toggle';
    toggle.setAttribute('aria-hidden', 'true');
    toggle.append(createShape(ROW_MARKS.toggle, ownerDocument));
    const flags = ownerDocument.createElement('span');
    flags.className = 'hg-flags';
    flags.setAttribute('aria-hidden', 'true');
    const label = ownerDocument.createElement('span');
    label.className = 'hg-label';
    const meta = ownerDocument.createElement('span');
    meta.className = 'hg-meta';
    meta.setAttribute('aria-hidden', 'true');
    const badge = ownerDocument.createElement('span');
    badge.className = 'history-badge';
    badge.setAttribute('aria-hidden', 'true');
    const tools = ownerDocument.createElement('span');
    tools.className = 'hg-tools';
    // The row's words take their own column; its buttons keep one line at the
    // row's end, in the same place on every kind of row. The label leads the
    // words (`hg-lead`, with the toggle and the flags): what follows it, a
    // count or a badge, never takes its width.
    const lead = ownerDocument.createElement('span');
    lead.className = 'hg-lead';
    lead.append(toggle, flags, label);
    const words = ownerDocument.createElement('span');
    words.className = 'hg-words';
    words.append(lead, meta, badge);
    line.append(rail, words, tools);
    element.append(line);
    return { element, signature: null, parts: { line, rail, toggle, flags, label, meta, badge, tools } };
  }

  function laneSpan(className, column, color, faded) {
    const span = ownerDocument.createElement('span');
    span.className = `${className} lane-${color}${faded ? ' is-faded' : ''}`;
    StyleManager.setVariable(span, '--hg-column', column);
    return span;
  }

  function toolButton(className, label, html, data = {}) {
    const button = ownerDocument.createElement('button');
    button.type = 'button';
    button.className = `hg-tool ${className}`;
    button.tabIndex = -1;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = html;
    for (const [key, value] of Object.entries(data)) button.dataset[key] = value;
    // A tool that opens a menu says so, and whether it is open (`openMenu` keeps it).
    if (data.action === 'menu') {
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
    }
    return button;
  }

  /** Write a drawn row from its facts (`rowFacts`), and from nothing else. */
  function writeRow(entry, facts) {
    const { element, parts } = entry;
    element.dataset.key = facts.key;
    element.dataset.kind = facts.kind;
    element.dataset.position = facts.position;
    element.dataset.dim = String(facts.dim);
    // Never two hyphens together: that separator is a minted id's (`dom-id.js`).
    element.id = `${container.id}-row-${facts.key.replace(/[^a-zA-Z0-9_-]|-(?=-)/g, '_')}`;
    element.setAttribute('aria-level', String(facts.level));
    element.setAttribute('aria-setsize', String(facts.setSize));
    element.setAttribute('aria-posinset', String(facts.posInSet));
    element.setAttribute('aria-label', facts.name);
    if (facts.expanded === null) element.removeAttribute('aria-expanded');
    else element.setAttribute('aria-expanded', String(facts.expanded));
    if (facts.position === 'head') element.setAttribute('aria-current', 'step');
    else element.removeAttribute('aria-current');
    StyleManager.setVariable(element, '--hg-indent', facts.indent);
    StyleManager.setVariable(element, '--hg-row-column', facts.column);
    element.className = `hg-row lane-${facts.color}`;

    // The lanes: the line segments through the row, the stub's elbow, the node.
    const rail = [];
    for (const segment of facts.segments) {
      rail.push(laneSpan(`hg-seg hg-seg-${segment.part}`, segment.column, segment.color, segment.faded));
    }
    if (facts.elbow !== null) {
      const elbow = laneSpan('hg-elbow', facts.elbow.from, facts.elbow.color, false);
      StyleManager.setVariable(elbow, '--hg-elbow-span', facts.column - facts.elbow.from);
      rail.push(elbow);
    }
    const node = laneSpan(`hg-node hg-node-${facts.kind}`, facts.column, facts.color, facts.dim);
    node.dataset.mark = facts.mark;
    node.append(createShape(ROW_MARKS[facts.mark], ownerDocument));
    rail.push(node);
    parts.rail.replaceChildren(...rail);

    parts.toggle.dataset.toggle = facts.expanded === null ? '' : 'true';
    if (facts.expanded === null) delete parts.toggle.dataset.expanded;
    else parts.toggle.dataset.expanded = String(facts.expanded);

    parts.flags.dataset.marks = facts.flags.join(' ');
    parts.flags.replaceChildren(...facts.flags.map(flag => createShape(ROW_MARKS[flag], ownerDocument)));
    parts.flags.hidden = facts.flags.length === 0;
    // Words change in their text node: WebKit sends no click to a row whose
    // text under the press was replaced (`utils/dom-utils.js` `writeText`).
    writeText(parts.label, facts.label);
    writeText(parts.meta, facts.meta);
    parts.meta.hidden = facts.meta === '';
    writeText(parts.badge, facts.badge ?? '');
    parts.badge.hidden = facts.badge === null;
    parts.badge.dataset.origin = facts.origin;

    // The row's buttons stay the same elements while the row is rewritten (its words, its
    // name): one under the pointer or with the focus is never replaced by a copy.
    const tools = [];
    if (facts.chat) tools.push(rowTool(parts, 'hg-chat', `Show this turn in the chat`, CHAT_ICON, 'chat'));
    if (facts.details !== null) {
      const details = rowTool(parts, 'hg-details-btn', `Details of ${facts.details.noun}`, DETAILS_ICON, 'details');
      details.setAttribute('aria-expanded', String(facts.details.open));
      tools.push(details);
    }
    if (facts.branchMenu !== null) tools.push(rowTool(parts, 'hg-more', `Branch “${facts.branchMenu}”: actions`, MORE_ICON, 'menu'));
    const current = [...parts.tools.children];
    if (current.length !== tools.length || current.some((element, index) => element !== tools[index])) parts.tools.replaceChildren(...tools);
  }

  /** One of a row's buttons (`action`), kept by the row's parts and only relabeled when it is written again. */
  function rowTool(parts, className, label, html, action) {
    parts.buttons ??= new Map();
    let button = parts.buttons.get(action);
    if (button === undefined) {
      button = toolButton(className, label, html, { action });
      parts.buttons.set(action, button);
    } else if (button.getAttribute('aria-label') !== label) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    return button;
  }

  function detailsNoun(row) {
    switch (row.kind) {
      case 'step': return stepInWords(row.step);
      case 'fork': return `branch “${row.branch.name}”`;
      case 'turn': return 'this turn';
      case 'group': return `group “${row.group.name}”`;
      default: return 'these steps';
    }
  }

  /**
   * The tree's box as the page last laid it out, read before a draw writes
   * anything: a measure read after a write makes the page lay itself out
   * again inside the frame, once for every read that follows a write. `most`
   * is the tallest the tree grows (its `max-height`: its height is its rows'
   * total up to that, `_state.css`), so the height it takes once a draw has
   * written a new total is known without reading it again.
   */
  function readBox() {
    const height = container.clientHeight;
    const width = container.clientWidth;
    const scrollTop = container.scrollTop;
    const most = Number.parseFloat(ownerDocument.defaultView?.getComputedStyle(container).maxHeight ?? '');
    return { height, width, scrollTop, most: Number.isFinite(most) ? most : Infinity, total: offsets[layout.rows.length] };
  }

  /**
   * The height of the tree in view for rows `total` tall: as laid out while the total is the one it was laid
   * out at, else its rows' total up to its most (0 while the tree is not laid out: its panel closed).
   */
  function viewHeight(box, total) {
    if (box.height === 0 || total === box.total) return box.height;
    return Math.min(total, box.most);
  }

  /** Where the tree is scrolled to with row `index` in view (`block`: 'nearest' or 'center'), from `top`. */
  function revealedTop({ index, block }, top, view) {
    const rowTop = offsets[index];
    const rowBottom = offsets[index + 1];
    const wanted = block === 'center' ? rowTop - (view - (rowBottom - rowTop)) / 2
      : rowTop < top ? rowTop
        : rowBottom > top + view ? rowBottom - view
          : top;
    return Math.max(0, Math.min(wanted, offsets[layout.rows.length] - view));
  }

  /**
   * Draw the rows in view, the row with the focus, and the details' row;
   * measure them; with `reveal` (`{index, block}`), scroll row `index` into
   * view. Every measure is read before the writes it decides: the tree's box
   * first, then the heights of the rows written (one layout, of what this
   * draw wrote), and nothing after the rows are placed. A scroll the settled
   * heights call for is the last write, once the tree's height holds it.
   */
  function draw({ reveal = null } = {}) {
    const rows = layout.rows;
    const box = readBox();
    // While the tree scrolls, its rows end clear of the overlay scrollbar's
    // strip (CSS, `[data-overflows]`): WebKit takes the clicks there once its
    // scrollbar has shown, over the Details buttons at the rows' ends. Its
    // height is its rows' total up to its most, so it scrolls exactly when the
    // total passes the most (the height laid out is a whole pixel, and of the
    // total before this draw).
    const overflows = offsets[rows.length] > box.most;
    const width = `${box.width}${overflows ? ' less the strip' : ''}`;
    const rewrapped = width !== lastWidth;
    if (rewrapped) {
      // Labels wrap again at another width: every height is measured afresh,
      // the drawn rows' below as well as the rows written again (a row whose
      // words did not change kept the one-line height until it was, so a
      // label that wraps at the new width overlapped the row under it and
      // the last row was cut off by the tree's own height).
      lastWidth = width;
      heights.clear();
      computeOffsets();
    }
    // A tree the page has not laid out (its panel closed) has nothing in view to reveal a row in.
    const revealing = box.height > 0 ? reveal : null;
    let top = box.scrollTop;
    if (revealing !== null) {
      // The page laid the tree out at its rows' total just now (`readBox`): set before anything else is written,
      // the scroll costs no layout of its own.
      const revealed = revealedTop(revealing, top, viewHeight(box, offsets[rows.length]));
      if (Math.abs(revealed - top) >= 1) {
        container.scrollTop = revealed;
        top = revealed;
      }
    }
    if (container.hasAttribute('data-overflows') !== overflows) container.toggleAttribute('data-overflows', overflows);
    const bottom = top + Math.max(viewHeight(box, offsets[rows.length]), baseHeight * 4);
    let first = rows.length === 0 ? 0 : Math.max(0, rowAt(top) - OVERSCAN);
    let last = rows.length === 0 ? -1 : Math.min(rows.length - 1, rowAt(bottom) + OVERSCAN);
    const wanted = new Set();
    for (let index = first; index <= last; index++) wanted.add(index);
    for (const key of [focusKey, detailsKey]) if (key !== null && indexOf.has(key)) wanted.add(indexOf.get(key));
    for (const [key, entry] of drawn) {
      const index = indexOf.get(key);
      if (index === undefined || !wanted.has(index)) {
        if (entry.element.contains(ownerDocument.activeElement) && index !== undefined) continue;
        entry.element.remove();
        drawn.delete(key);
        if (entry.details === undefined) {
          entry.signature = null;
          entry.top = null;
          spare.push(entry);
        }
      }
    }
    const nowAt = now();
    const changed = [];
    // The drawn rows stay in the document in the tree's order (a screen
    // reader and the browser's own find walk the DOM): each goes after the
    // one before it, moved only when it is not there already.
    const focused = ownerDocument.activeElement;
    let previous = null;
    for (const index of [...wanted].sort((a, b) => a - b)) {
      const row = rows[index];
      let entry = drawn.get(row.key);
      if (entry === undefined) {
        entry = spare.pop() ?? buildRow();
        drawn.set(row.key, entry);
      }
      const next = previous === null ? sizer.firstChild : previous.nextSibling;
      if (entry.element !== next) sizer.insertBefore(entry.element, next);
      previous = entry.element;
      const facts = rowFacts(row, describeRow(row, { view, now: nowAt }));
      const signature = signatureOf(facts);
      if (entry.signature !== signature) {
        writeRow(entry, facts);
        entry.signature = signature;
        changed.push(row.key);
      }
      entry.row = row;
      writeSelection(entry, row, index);
      placeDetails(entry, row);
    }
    // Measure what changed, every measure before any write that follows.
    let moved = rows.length;
    const toMeasure = rewrapped ? [...drawn.keys()] : changed;
    if (detailsKey !== null && drawn.has(detailsKey) && !toMeasure.includes(detailsKey)) toMeasure.push(detailsKey);
    // A row's height as laid out, to the fraction of a pixel: rows placed by whole pixels each end a fraction
    // below the next row's top, and the last one past the tree's height, which then scrolls by that fraction.
    for (const key of toMeasure) {
      const height = drawn.get(key).element.getBoundingClientRect().height;
      if (height > 0 && heights.get(key) !== height) {
        heights.set(key, height);
        moved = Math.min(moved, indexOf.get(key));
      }
    }
    // Where the tree is scrolled, read with the measures (their layout): a total written before it may have
    // shortened what it can scroll.
    if (toMeasure.length > 0) top = container.scrollTop;
    // Write: the heights settled, the scroll that keeps the rows in place (or the row to reveal in view), every
    // drawn row's place, the pill.
    let scrollTop = top;
    if (moved < rows.length) {
      // Keep the first row in view where it was while the rows above settle (or the row to reveal in view).
      const anchorIndex = rowAt(top);
      const within = top - offsets[anchorIndex];
      computeOffsets(moved);
      const target = revealing !== null ? revealedTop(revealing, top, viewHeight(box, offsets[rows.length])) : offsets[anchorIndex] + within;
      if (Math.abs(top - target) >= 1) scrollTop = target;
    }
    for (const [key, entry] of drawn) {
      const at = offsets[indexOf.get(key)];
      if (entry.top !== at) {
        entry.top = at;
        StyleManager.setVariable(entry.element, '--hg-top', `${at}px`);
      }
    }
    const shown = viewHeight(box, offsets[rows.length]);
    writeWhere(Math.max(0, Math.min(scrollTop, offsets[rows.length] - shown)), shown);
    // A row moved while focused loses focus: give it back.
    if (focusMoves) {
      focusMoves = false;
      drawn.get(focusKey)?.element.focus({ preventScroll: true });
    } else if (focused instanceof HTMLElement && focused !== ownerDocument.activeElement && focused.isConnected) focused.focus({ preventScroll: true });
    // The scroll last: the page lays the tree out at its new height to hold it, the layout the frame would make
    // anyway, with nothing written after it.
    if (scrollTop !== top) container.scrollTop = scrollTop;
  }

  function writeSelection(entry, row, index) {
    const selected = String(isSelected(index));
    if (entry.element.getAttribute('aria-selected') !== selected) entry.element.setAttribute('aria-selected', selected);
    const tab = row.key === (focusKey ?? currentKey()) ? 0 : -1;
    if (entry.element.tabIndex !== tab) entry.element.tabIndex = tab;
  }

  /** The row the tree's one tab stop is on when nothing is focused: the step shown. */
  function currentKey() {
    return layout.headRow === -1 ? layout.rows[0]?.key ?? null : layout.rows[layout.headRow].key;
  }

  function selectionRange() {
    if (focusKey === null || !indexOf.has(focusKey)) return null;
    const focus = indexOf.get(focusKey);
    const anchor = anchorKey !== null && indexOf.has(anchorKey) ? indexOf.get(anchorKey) : focus;
    return { anchor, focus };
  }

  function isSelected(index) {
    const range = selectionRange();
    if (range === null) return false;
    const [from, to] = range.anchor <= range.focus ? [range.anchor, range.focus] : [range.focus, range.anchor];
    if (index < from || index > to) return false;
    return layout.rows[index].chain === layout.rows[range.anchor].chain;
  }

  function selection() {
    const range = selectionRange();
    if (range === null) return { steps: [], problem: 'Choose a step first.' };
    return selectedSteps(layout.rows, range.anchor, range.focus);
  }

  function placeDetails(entry, row) {
    if (row.key !== detailsKey) {
      if (entry.details !== undefined) {
        entry.details.remove();
        entry.details = undefined;
      }
      return;
    }
    // What the details show, without the clock's words (a row's name says "4 minutes ago", which moves on by itself).
    const words = signatureOf(rowFacts(row, { ...describeRow(row, { view, now: 0 }), name: '' }));
    // A field of the details in use (`utils/key-ownership.js`), or a note being written, keeps them as they are.
    const editing = detailsElement !== null && ((detailsElement.contains(ownerDocument.activeElement)
      && isValueEntry(ownerDocument.activeElement))
      || detailsElement.querySelector('.history-note-editor') !== null);
    if (detailsElement === null || ((detailsSignature !== words || detailsStale) && !editing)) {
      detailsStale = false;
      const next = handlers.details(row, () => closeDetails(true));
      next.classList.add('hg-details');
      next.setAttribute('role', 'group');
      next.setAttribute('aria-label', `Details of ${detailsNoun(row)}`);
      const keepFocus = detailsElement?.contains(ownerDocument.activeElement) ?? false;
      dropDetailsElement();
      detailsElement = next;
      detailsSignature = words;
      resize?.observe(next);
      if (keepFocus) entry.element.focus({ preventScroll: true });
    }
    if (detailsElement.parentElement !== entry.element) entry.element.append(detailsElement);
    entry.details = detailsElement;
  }

  /** "Shown: step 12 ↑" while the step shown is out of view, the tree scrolled to `scrollTop` and `shown` tall. */
  function writeWhere(scrollTop, shown) {
    let words = null;
    if (layout.headRow !== -1 && layout.rows.length > 0 && shown > 0) {
      const above = offsets[layout.headRow + 1] <= scrollTop;
      const below = offsets[layout.headRow] >= scrollTop + shown;
      if (above || below) {
        words = { text: `Step shown ${above ? '↑' : '↓'}`, label: `Scroll to the step shown, ${stepInWords(view.step(view.headId))}` };
      }
    }
    if (where.hidden !== (words === null)) where.hidden = words === null;
    if (words === null) return;
    writeText(where, words.text);
    if (where.title !== words.label) {
      where.title = words.label;
      where.setAttribute('aria-label', words.label);
    }
  }

  let frame = null;
  function schedule() {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (!signal.aborted) draw();
    });
  }

  // ---------------------------------------------------------------- moving through rows

  function focusIndex(index, { extend = false, scroll = 'nearest' } = {}) {
    const row = layout.rows[index];
    if (row === undefined) return;
    if (!extend) anchorKey = row.key;
    focusKey = row.key;
    draw({ reveal: { index, block: scroll } });
    drawn.get(row.key)?.element.focus({ preventScroll: true });
    handlers.selectionChanged?.(selection());
  }

  function setExpanded(row, expanded) {
    const sets = { fork: [expandedForks, row.branch?.id], group: [expandedGroups, row.group?.id], run: [expandedRuns, row.key] };
    if (row.kind === 'turn') {
      if (expanded) collapsedTurns.delete(row.key);
      else collapsedTurns.add(row.key);
    } else if (sets[row.kind] !== undefined) {
      const [set, key] = sets[row.kind];
      if (expanded) set.add(key);
      else set.delete(key);
    } else {
      return;
    }
    relayout();
    draw();
  }

  function rowFromEvent(event) {
    const element = event.target instanceof Element ? event.target.closest('.hg-row') : null;
    if (element === null || !container.contains(element)) return null;
    const index = indexOf.get(element.dataset.key);
    return index === undefined ? null : { element, index, row: layout.rows[index] };
  }

  function toggleDetails(row) {
    if (detailsKey === row.key) closeDetails(false);
    else {
      closeDetailsNow();
      detailsKey = row.key;
      focusKey = row.key;
      anchorKey = row.key;
      draw();
      drawn.get(row.key)?.element.scrollIntoView({ block: 'nearest' });
    }
  }

  function dropDetailsElement() {
    if (detailsElement === null) return;
    resize?.unobserve(detailsElement);
    detailsElement.remove();
  }

  function closeDetailsNow() {
    dropDetailsElement();
    detailsElement = null;
    detailsKey = null;
    detailsSignature = null;
  }

  function closeDetails(refocus) {
    const key = detailsKey;
    closeDetailsNow();
    if (key !== null) heights.delete(key);
    computeOffsets();
    draw();
    if (refocus && key !== null) drawn.get(key)?.element.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- events

  // A note's editor closed, or the focus left a field of the details: details the history changed meanwhile are
  // built now (`placeDetails` keeps them while they are written in).
  for (const type of ['history-editor-closed', 'focusout']) {
    container.addEventListener(type, () => {
      if (detailsStale) schedule();
    }, { signal });
  }

  container.addEventListener('scroll', () => {
    hideHint();
    // The rows moved under a pointer resting on the tree: the hint of the row under it once the scroll rests.
    if (pointerAt !== null) showHintSoon();
    schedule();
  }, { signal, passive: true });

  container.addEventListener('click', event => {
    const hit = rowFromEvent(event);
    if (hit === null) return;
    const tool = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (tool !== null && hit.element.contains(tool) && !(detailsElement?.contains(tool) ?? false)) {
      event.preventDefault();
      switch (tool.dataset.action) {
        case 'details': toggleDetails(hit.row); return;
        case 'menu': handlers.menu(hit.row, tool, selection()); return;
        case 'chat': handlers.openChat(hit.row.turnId); return;
        default: return;
      }
    }
    if (detailsElement?.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest('[data-toggle="true"]')) {
      setExpanded(hit.row, !hit.row.expanded);
      return;
    }
    focusIndex(hit.index, { extend: event.shiftKey && anchorKey !== null });
  }, { signal });

  container.addEventListener('dblclick', event => {
    const hit = rowFromEvent(event);
    if (hit === null || detailsElement?.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest('[data-action], [data-toggle="true"]')) return;
    event.preventDefault();
    if (event.timeStamp - tapShownAt < DOUBLE_TAP_MS) return;
    handlers.show(hit.row);
  }, { signal });

  // A double tap on a touch screen shows, as a double-click does (browsers do not all send dblclick for taps).
  container.addEventListener('pointerup', event => {
    if (event.pointerType !== 'touch') return;
    const hit = rowFromEvent(event);
    if (hit === null || detailsElement?.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest('[data-action], [data-toggle="true"]')) return;
    // By when the taps were made: on a busy page the second is heard of long after.
    const at = event.timeStamp;
    if (lastTap.key === hit.row.key && at - lastTap.at < DOUBLE_TAP_MS) {
      lastTap = { key: null, at: 0 };
      tapShownAt = at;
      handlers.show(hit.row);
    } else {
      lastTap = { key: hit.row.key, at };
    }
  }, { signal });

  container.addEventListener('contextmenu', event => {
    const hit = rowFromEvent(event);
    if (hit === null || detailsElement?.contains(event.target)) return;
    event.preventDefault();
    if (!isSelected(hit.index)) focusIndex(hit.index);
    // At the pointer; from the keyboard (the Menu key's contextmenu has no point), under the row.
    handlers.menu(hit.row, hit.element, selection(), event.clientX === 0 && event.clientY === 0 ? null : { x: event.clientX, y: event.clientY });
  }, { signal });

  container.addEventListener('keydown', event => {
    if (detailsElement?.contains(event.target)) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDetails(true);
      }
      return;
    }
    const hit = rowFromEvent(event);
    // Keys belong to the row itself; a button inside it keeps its own (Enter, Space press it).
    if (hit === null || event.target !== hit.element) return;
    const { row, index } = hit;
    const rows = layout.rows;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    let handled = true;
    if (mod && !event.altKey && key.toLowerCase() === 'g' && !event.shiftKey) handlers.group(selection());
    else if (mod && event.shiftKey && key.toLowerCase() === 'b') handlers.branchHere(row);
    else if (event.altKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
      // The step before or after on the rows, shown without its details.
      const step = stepRowFrom(index, key === 'ArrowUp' ? -1 : 1);
      if (step !== -1) {
        focusIndex(step);
        handlers.show(rows[step]);
      }
    } else if (mod || event.altKey) handled = false;
    else {
      switch (key) {
        case 'ArrowDown': focusIndex(Math.min(rows.length - 1, index + 1), { extend: event.shiftKey }); break;
        case 'ArrowUp': focusIndex(Math.max(0, index - 1), { extend: event.shiftKey }); break;
        case 'Home': focusIndex(0, { extend: event.shiftKey }); break;
        case 'End': focusIndex(rows.length - 1, { extend: event.shiftKey }); break;
        case 'PageDown': focusIndex(Math.min(rows.length - 1, rowAt(offsets[index] + container.clientHeight)), { extend: event.shiftKey }); break;
        case 'PageUp': focusIndex(Math.max(0, rowAt(Math.max(0, offsets[index] - container.clientHeight))), { extend: event.shiftKey }); break;
        case 'ArrowRight':
          if (row.expanded === false) setExpanded(row, true);
          else if (row.expanded === true && rows[index + 1]?.parent === row.key) focusIndex(index + 1);
          break;
        case 'ArrowLeft':
          if (row.expanded === true) setExpanded(row, false);
          else if (row.parent !== null && indexOf.has(row.parent)) focusIndex(indexOf.get(row.parent));
          break;
        case 'Enter': handlers.show(row); break;
        case ' ': if (row.kind !== 'paused') toggleDetails(row); break;
        case 'F2': handlers.rename(row); break;
        case 'Delete': case 'Backspace': handlers.remove(row); break;
        case 'ContextMenu': handlers.menu(row, hit.element, selection()); break;
        case 'F10': if (event.shiftKey) handlers.menu(row, hit.element, selection()); else handled = false; break;
        case '[': case ']': {
          const step = key === '[' ? -1 : 1;
          for (let at = index + step; at >= 0 && at < rows.length; at += step) {
            if (rows[at].kind === 'fork' || rows[at].forks > 0) { focusIndex(at); break; }
          }
          break;
        }
        case '/': handlers.search(); break;
        case 'Escape':
          if (detailsKey !== null) closeDetails(true);
          else if (anchorKey !== focusKey) { anchorKey = focusKey; draw(); handlers.selectionChanged?.(selection()); } else handled = false;
          break;
        default: handled = false;
      }
    }
    if (handled) event.preventDefault();
  }, { signal });

  container.addEventListener('focusin', event => {
    const hit = rowFromEvent(event);
    if (hit === null || hit.element !== event.target) return;
    focusKey = hit.row.key;
    for (const entry of drawn.values()) entry.element.tabIndex = entry.element === hit.element ? 0 : -1;
  }, { signal });

  where.addEventListener('click', () => {
    if (layout.headRow === -1) return;
    focusIndex(layout.headRow, { scroll: 'center' });
  }, { signal });

  function stepRowFrom(index, step) {
    for (let at = index + step; at >= 0 && at < layout.rows.length; at += step) {
      if (layout.rows[at].kind === 'step') return at;
    }
    return -1;
  }

  // The hover hint (a fine pointer only, asked as the pointer arrives): the exact time, who acted, and how the
  // row works.
  const finePointer = () => {
    const view = ownerDocument.defaultView;
    return typeof view?.matchMedia === 'function' && mediaMatches(view, '(hover: hover) and (pointer: fine)');
  };
  // The hint shows once the pointer rested on a row for REST_MS, for the row under it then: a scroll moves the
  // rows under a pointer that stays where it is, and no engine is bound to say so by a pointer event (Firefox says
  // nothing until the pointer moves), so a scroll hides the hint and asks again from where the pointer last was.
  // The row's and the tree's boxes are read before the hint is written; the hint's own height, once its words
  // are in, is the one measure that follows a write.
  /** Where a fine pointer over the tree last was (client coordinates), or null while it is elsewhere. @type {{x: number, y: number}|null} */
  let pointerAt = null;
  /** The row a hint can be shown for under `target`: none on a paused row or within the details. */
  function hintedRow(target) {
    const hit = rowFromEvent({ target });
    return hit === null || hit.row.kind === 'paused' || (detailsElement?.contains(target) ?? false) ? null : hit;
  }
  const showHintSoon = debounce(() => {
    if (pointerAt === null) return;
    const hit = hintedRow(ownerDocument.elementFromPoint(pointerAt.x, pointerAt.y));
    if (hit === null) return;
    const box = hit.element.getBoundingClientRect();
    const host = container.getBoundingClientRect();
    const hostTop = container.offsetTop;
    const words = describeRow(hit.row, { view, now: now() });
    hint.textContent = `${words.hint ? `${words.hint} · ` : ''}Double-click to show · › details`;
    hint.dataset.key = hit.row.key;
    hint.hidden = false;
    const height = hint.offsetHeight;
    // Under the row's first line, or over the row when that would leave the graph's box.
    const under = box.top - host.top + Math.min(box.height, baseHeight);
    const at = under + height > host.height ? Math.max(0, box.top - host.top - height) : under;
    StyleManager.setVariable(hint, '--hg-hint-top', `${hostTop + at}px`);
  }, REST_MS);
  function hideHint() {
    showHintSoon.cancel();
    // Every scroll asks: written only when shown, so a scroll's draw reads a page laid out.
    if (!hint.hidden) hint.hidden = true;
  }
  container.addEventListener('pointerover', event => {
    if (!finePointer()) return;
    pointerAt ??= { x: 0, y: 0 };
    pointerAt.x = event.clientX;
    pointerAt.y = event.clientY;
    const hit = hintedRow(event.target);
    if (hit === null) { hideHint(); return; }
    if (hint.dataset.key === hit.row.key && !hint.hidden) return;
    hideHint();
    showHintSoon();
  }, { signal });
  container.addEventListener('pointermove', event => {
    if (pointerAt === null) return;
    pointerAt.x = event.clientX;
    pointerAt.y = event.clientY;
  }, { signal, passive: true });
  container.addEventListener('pointerleave', () => {
    pointerAt = null;
    hideHint();
  }, { signal });
  container.addEventListener('pointerdown', hideHint, { signal });

  // A label longer than the row wraps again when the sidebar's width changes, and the rows below open details move
  // as the details grow and shrink on their own (a note's editor opened, its field dragged taller: `placeDetails`).
  resize?.observe(container);

  // The clock moves a row's name on by itself ("4 minutes ago"): a draw
  // writes again only the rows whose words it changed (each row's signature
  // holds everything it shows and says, `rowFacts`), so a refresh that
  // changes none writes nothing.
  const timer = setInterval(() => {
    if (view === null || !container.isConnected || !isPanelShown(container)) return;
    schedule();
  }, TIME_REFRESH_MS);

  // ---------------------------------------------------------------- API

  return {
    /**
     * Draw `next` (a history view, or null). A step not drawn by the person
     * here moves the history: the details of the row left close, and the
     * step shown is scrolled into view.
     * @param {import('./history-source.js').HistoryView|null} next
     * @param {object} options - `layoutGraph` options: filter, offDomains, effectOf
     */
    render(next, options) {
      if ((next?.id ?? null) !== historyId) {
        historyId = next?.id ?? null;
        for (const set of [expandedForks, collapsedTurns, expandedGroups, expandedRuns]) set.clear();
        heights.clear();
        focusKey = null;
        anchorKey = null;
        lastHead = null;
        closeDetailsNow();
        for (const entry of drawn.values()) entry.element.remove();
        drawn.clear();
        spare.length = 0;
        container.scrollTop = 0;
        laidOut = null;
      }
      view = next;
      layoutOptions = options;
      if (options?.version !== detailsVersion) {
        detailsVersion = options?.version;
        detailsStale = true;
      }
      const rowHeight = Number.parseFloat(ownerDocument.defaultView?.getComputedStyle(container).getPropertyValue('--hg-row-height')) || baseHeight;
      // Another row height places every row again.
      if (rowHeight !== baseHeight) laidOut = null;
      baseHeight = rowHeight;
      relayout(true);
      if (container.hidden !== (view === null)) container.hidden = view === null;
      const headMoved = view !== null && lastHead !== null && view.headId !== lastHead;
      if (headMoved && detailsKey !== null && !(layout.rows[indexOf.get(detailsKey)]?.stepIds.includes(view.headId) ?? false)) {
        const keep = detailsElement?.contains(ownerDocument.activeElement) ?? false;
        if (!keep) closeDetailsNow();
      }
      // A step not drawn by the person here brings the step shown into view.
      const revealHead = view !== null && (lastHead === null || headMoved) && layout.headRow !== -1;
      draw({ reveal: revealHead ? { index: layout.headRow, block: 'nearest' } : null });
      lastHead = view?.headId ?? null;
      return layout;
    },
    get layout() { return layout; },
    selection,
    /** Open the stubs, groups, turn and run holding `stepId`, select its row and scroll to it. */
    reveal(stepId, { details = false } = {}) {
      if (view === null || view.step(stepId) === undefined) return false;
      const plan = revealPlan(view, stepId);
      for (const fork of plan.forks) expandedForks.add(fork);
      for (const group of plan.groups) expandedGroups.add(group);
      relayout();
      let index = rowOfStep(layout.rows, stepId);
      for (let tries = 0; tries < 2 && index !== -1 && layout.rows[index].kind !== 'step'; tries++) {
        setExpanded(layout.rows[index], true);
        index = rowOfStep(layout.rows, stepId);
      }
      if (index === -1) return false;
      focusIndex(index, { scroll: 'center' });
      if (details && detailsKey !== layout.rows[index].key) toggleDetails(layout.rows[index]);
      return true;
    },
    /** Expand or collapse a turn's rows (the chat's "3 steps ↗"). */
    revealTurn(turnId) {
      const index = layout.rows.findIndex(row => row.kind === 'turn' && row.turnId === turnId);
      if (index === -1) return false;
      if (!layout.rows[index].expanded) setExpanded(layout.rows[index], true);
      focusIndex(indexOf.get(layout.rows[index].key), { scroll: 'center' });
      return true;
    },
    /** Expand or collapse the row `key` (a stub, a turn, a group or a run). */
    toggle(key) {
      const row = layout.rows[indexOf.get(key)];
      if (row !== undefined && row.expanded !== null) setExpanded(row, !row.expanded);
    },
    focus() {
      const key = focusKey ?? currentKey();
      if (key !== null && indexOf.has(key)) focusIndex(indexOf.get(key));
    },
    destroy() {
      controller.abort();
      if (frame !== null) cancelAnimationFrame(frame);
      clearInterval(timer);
      resize?.disconnect();
      hideHint();
      hint.remove();
      closeDetailsNow();
      drawn.clear();
      container.replaceChildren();
    },
  };
}
