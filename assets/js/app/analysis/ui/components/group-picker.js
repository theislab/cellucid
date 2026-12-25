/**
 * @fileoverview The one picker of several of a list: the groups (categories)
 * of a field in every form, the fields Quick shows. A summary
 * button ("All 25 groups", "Alpha, Beta", "12 of 25 groups") opens a searchable
 * checklist with each group's cell count, where it is known, All / None / Invert, and a
 * `small` flag on groups under the analysis's minimum.
 *
 * A name chosen that is not among the groups (`gone`: `options/named-groups.js`)
 * stands first in the list, checked and flagged `missing`; the button names it,
 * with the mark beside the button. The next change made here is a choice among the groups there
 * are, and leaves it out.
 *
 * The button is named by the field's label and the state it shows ("Groups
 * to test 2 of 3 groups"): `aria-labelledby` the label the form shows and
 * the button's own text, so the name says what is picked and never drifts
 * from what is shown.
 *
 * The checklist lives in the top layer (the Popover API), so no window or
 * scrolling panel clips it; on a phone (≤ 720 px) the stylesheet shows it as
 * a bottom sheet. It lists any number of groups: only the rows in view are
 * built.
 *
 * The form shows the picker its groups and its value again after every change,
 * also of what a person did not do (a price, the browser's storage). A row
 * stays the same element for as long as it offers the same group, ticked or
 * not, and what moves a row waits for a press on one, so a tick is never lost.
 *
 * Value: `{ mode: 'all' }` or `{ mode: 'subset', ids: [...] }` (the
 * `groups` option kind of `options/option-schema.js`). Every group checked
 * is `all`.
 *
 * With `asList` it makes a list instead of choosing among the groups of a
 * whole (the numeric fields a plot draws): none is "None", every one checked
 * is the list of them, and the ids stay in the order they were checked. What
 * it lists has no cells and no color of its own: the row is its name.
 *
 * @module analysis/ui/components/group-picker
 */

import { createDomId } from '../../../utils/dom-id.js';
import { buttonClassName, createGroupSwatch } from '../../../ui/components/controls.js';
import { createControlMark, missingMark } from '../../../ui/components/control-mark.js';
import { bindListKeys } from '../../../ui/components/list-keys.js';
import { nameList } from '../../../ui/components/name-list.js';
import { createPressHold } from '../../../ui/core/press-hold.js';
import { placeChildren, writeText } from '../../../utils/dom-utils.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';

/** A row's height until one is laid out: the stylesheet sets it. */
const ESTIMATED_ROW_HEIGHT_PX = 28;
/** Between the panel and its button, and between the panel and the window's edge. */
const PANEL_GAP_PX = 4;
const WINDOW_MARGIN_PX = 8;
const OVERSCAN_ROWS = 8;

/**
 * @param {object} options
 * @param {string} options.label - What is picked ("Groups to test"); the
 *   panel's accessible name.
 * @param {string} [options.labelId] - The id of the label the form shows for
 *   what is picked: with the state shown, the button's name.
 * @param {HTMLButtonElement|null} [options.toggle] - An icon button that opens
 *   the list, beside the heading of what it changes, instead of the button
 *   that shows the state: it has a name of its own, and its tooltip says the
 *   state
 * @param {Array<{id: string, name: string, count?: number|null, color?: string, missing?: boolean}>} options.groups - `count` left out: it
 *   has no cells of its own, or how many is not known here; none is shown. `missing`: a list's entry that is no choice
 *   any more, to uncheck
 * @param {{mode: 'all'}|{mode: 'subset', ids: string[]}} [options.value]
 * @param {number|null} [options.minCells] - Groups with fewer cells are
 *   flagged `small`
 * @param {string} [options.noun='groups']
 * @param {string|null} [options.allText] - What every group listed is
 *   called where it means more than they ("The rest": Group B beside the
 *   categories of Group A); null: "All 25 groups", or "All groups" while none is known.
 *   One group alone is called by its name
 * @param {boolean} [options.asList] - The value is the list of what is
 *   checked, in the order it was, always `{mode: 'subset', ids}`
 * @param {(value: object) => void} [options.onChange] - Called at every tick
 * @param {(value: object) => void} [options.onClose] - Called once the list
 *   has closed with another choice than it opened with, where a choice costs
 *   too much to be taken at every tick
 * @returns {{ root: HTMLDivElement, toggle: HTMLButtonElement, getValue: () => object,
 *   setValue: (value: object, gone?: ReadonlyArray<string>) => void, setGroups: (groups: object[], minCells?: number|null, gone?: ReadonlyArray<string>) => void,
 *   open: () => void, close: () => void, destroy: () => void }}
 */
export function createGroupPicker({
  label,
  labelId = null,
  toggle: ownToggle = null,
  groups: initialGroups,
  value: initialValue = { mode: 'all' },
  minCells: initialMinCells = null,
  noun = 'groups',
  allText = null,
  asList = false,
  onChange = null,
  onClose = null,
}) {
  if (typeof label !== 'string' || label.length === 0) throw new TypeError('A group picker needs its label');
  if (ownToggle === null && (typeof labelId !== 'string' || labelId.length === 0)) throw new TypeError('A group picker is named by its field\'s label: it needs the label\'s id');
  if (onChange !== null && typeof onChange !== 'function') throw new TypeError('Group picker onChange must be a function');
  if (onClose !== null && typeof onClose !== 'function') throw new TypeError('Group picker onClose must be a function');

  let groups = [];
  let minCells = null;
  /** @type {Set<string>} */
  let checked = new Set();
  /** The names chosen that no group has now. @type {string[]} */
  let gone = [];
  /**
   * "Every group" as its own intent: it holds while the groups are not known
   * yet (loading) and whatever groups arrive, until the user unchecks one.
   */
  let all = initialValue?.mode !== 'subset';
  let filtered = [];
  /** Every group's name, those a search leaves out too: a row reads the same through a search. */
  let names = nameList([]);
  const abort = new AbortController();
  const { signal } = abort;

  const root = document.createElement('div');
  root.className = 'group-picker';

  const state = document.createElement('span');
  const toggle = ownToggle ?? document.createElement('button');
  if (ownToggle === null) {
    toggle.type = 'button';
    toggle.className = 'obs-select group-picker-toggle';
    state.id = createDomId('group-picker-state');
    toggle.appendChild(state);
    toggle.setAttribute('aria-labelledby', `${labelId} ${state.id}`);
  }
  const panelId = createDomId('group-picker');
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panelId);
  const mark = createControlMark(toggle);
  root.append(toggle, mark.root);

  const panel = document.createElement('div');
  panel.className = 'group-picker-panel';
  panel.id = panelId;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', label);
  panel.setAttribute('popover', 'auto');

  const grip = document.createElement('div');
  grip.className = 'group-picker-grip';
  grip.setAttribute('aria-hidden', 'true');

  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'obs-select group-picker-search';
  search.placeholder = `Search ${noun}`;
  search.setAttribute('aria-label', `Search ${noun}`);
  search.autocomplete = 'off';

  const actions = document.createElement('div');
  actions.className = 'group-picker-actions';
  const actionButton = (text, onClick) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = buttonClassName('quiet');
    button.textContent = text;
    button.addEventListener('click', onClick, { signal });
    actions.appendChild(button);
    return button;
  };

  const summary = document.createElement('p');
  summary.className = 'group-picker-summary';
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');

  const list = document.createElement('div');
  list.className = 'group-picker-list';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', label);
  list.tabIndex = -1;
  const topSpacer = document.createElement('div');
  const bottomSpacer = document.createElement('div');
  const rows = document.createElement('div');
  list.append(topSpacer, rows, bottomSpacer);

  const footer = document.createElement('div');
  footer.className = 'group-picker-footer';
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'btn btn-compact';
  done.textContent = 'Done';
  footer.appendChild(done);

  panel.append(grip, search, actions, summary, list, footer);
  root.appendChild(panel);

  /** What is checked, what no group has any more last. Ids kept while the groups are still unknown are not dropped. */
  const checkedIds = () => [...(groups.length === 0 || asList
    ? checked
    : groups.filter(group => checked.has(group.id)).map(group => group.id)), ...gone];

  const readValue = () => (all ? { mode: 'all' } : { mode: 'subset', ids: checkedIds() });

  /** After a manual change: every group checked is "all" again. */
  const settleAll = () => {
    all = !asList && groups.length > 0 && groups.every(group => checked.has(group.id));
  };

  /** Whether a group has fewer cells than the analysis needs. */
  const isSmall = group => minCells !== null && group.count !== null && group.count < minCells;

  const updateSummary = () => {
    const total = groups.length;
    const names = new Map(groups.filter(group => checked.has(group.id)).map(group => [group.id, group.name]));
    const there = asList ? [...checked].filter(id => names.has(id)).map(id => names.get(id)) : [...names.values()];
    const chosen = [...there, ...gone];
    const count = chosen.length;
    // What is chosen and no longer there: of several, how many, for their names say nothing of it.
    const missing = gone.length + groups.filter(group => group.missing === true && checked.has(group.id)).length;
    mark.set(missing === 0 ? null : missingMark(count === 1 ? undefined : `${formatCount(missing)} missing`));
    // One or two groups are named; more are counted, and all of them said as such. A list is what was chosen, never "all".
    const every = there.length === total && gone.length === 0 && !asList;
    let said = count === 0 && asList ? 'None' : `${formatCount(there.length)} of ${formatCount(total)} ${noun}`;
    if (every && total !== 1) said = allText ?? (total === 0 ? `All ${noun}` : total === 2 ? `Both ${noun}` : `All ${formatCount(total)} ${noun}`);
    else if (count > 0 && count <= 2) said = chosen.join(', ');
    writeText(state, said);
    toggle.title = ownToggle !== null
      ? `${label}: ${said}`
      : count > 2 && !every ? chosen.join(', ') : '';
    const small = minCells === null ? 0 : groups.filter(isSmall).length;
    const smallText = small > 0 ? ` · ${formatCount(small)} small` : '';
    const goneText = gone.length > 0 ? ` · ${formatCount(gone.length)} missing` : '';
    writeText(summary, `${formatCount(there.length)} of ${formatCount(total)} selected${smallText}${goneText}`);
  };

  /** A change made here is a choice among the groups there are: what was gone is let go. */
  const emit = () => {
    if (gone.length > 0) {
      const inList = rows.contains(document.activeElement);
      gone = [];
      filterGroups();
      renderWindow(true);
      // The row the keyboard was on is one of those let go: it goes on from the first.
      if (inList && !rows.contains(document.activeElement)) rows.querySelector('input')?.focus({ preventScroll: true });
    }
    settleAll();
    updateSummary();
    onChange?.(readValue());
  };

  const addFlag = (row, text, title) => {
    const flag = document.createElement('span');
    flag.className = 'analysis-chip analysis-chip-warning';
    flag.textContent = text;
    flag.title = title;
    row.appendChild(flag);
  };

  /** What each row offers, and its parts. @type {WeakMap<Element, {group: object, small: boolean, box: HTMLInputElement, name: HTMLElement}>} */
  const offers = new WeakMap();
  const keyOf = group => (group.gone === true ? `gone ${group.name}` : `group ${group.id}`);
  const isTicked = group => group.gone === true || checked.has(group.id);

  const buildRow = group => {
    const row = document.createElement('label');
    row.className = 'group-picker-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    const name = document.createElement('span');
    name.className = 'group-picker-name';
    names.write(name, group.name);
    offers.set(row, { group, small: isSmall(group), box, name });
    if (group.gone === true) {
      box.checked = true;
      box.dataset.gone = group.name;
      row.append(box, name);
      addFlag(row, 'missing', 'Not among the choices any more');
      return row;
    }
    row.dataset.groupId = group.id;
    box.checked = checked.has(group.id);
    box.dataset.groupId = group.id;
    if (group.count === null && group.color === null) {
      row.append(box, name);
      if (group.missing === true) addFlag(row, 'missing', 'Not among the choices any more');
      return row;
    }
    const count = document.createElement('span');
    count.className = 'group-picker-count';
    count.textContent = group.count === null ? '' : formatCount(group.count);
    row.append(box, createGroupSwatch(group.color), name, count);
    if (isSmall(group)) addFlag(row, 'small', `Fewer than ${formatCountOf(minCells, 'cell')}`);
    return row;
  };

  /** The groups' rows: the ones there already where they offer the same, their ticks set. */
  const rowsOf = groupsInView => {
    const there = new Map([...rows.children].filter(row => offers.has(row)).map(row => [keyOf(offers.get(row).group), row]));
    return groupsInView.map(group => {
      const row = there.get(keyOf(group));
      const offered = row === undefined ? null : offers.get(row);
      const same = offered !== null && offered.small === isSmall(group)
        && ['name', 'count', 'color', 'missing'].every(part => offered.group[part] === group[part]);
      if (!same) return buildRow(group);
      names.write(offered.name, group.name);
      offered.box.checked = isTicked(group);
      return row;
    });
  };

  let renderedStart = 0;
  let renderedEnd = 0;
  // Rows that stay are the same elements, the focused one with them; `force`
  // draws also where the same stretch of the list is in view: other groups or
  // other ticks.
  const renderWindow = (force = false) => {
    const rowHeight = rows.querySelector('.group-picker-row')?.offsetHeight || ESTIMATED_ROW_HEIGHT_PX;
    const viewport = list.clientHeight || rowHeight * 10;
    const start = Math.max(0, Math.floor(list.scrollTop / rowHeight) - OVERSCAN_ROWS);
    const end = Math.min(filtered.length, Math.ceil((list.scrollTop + viewport) / rowHeight) + OVERSCAN_ROWS);
    if (!force && start === renderedStart && end === renderedEnd) return;
    topSpacer.style.height = `${start * rowHeight}px`;
    bottomSpacer.style.height = `${(filtered.length - end) * rowHeight}px`;
    renderedStart = start;
    renderedEnd = end;
    if (filtered.length > 0) {
      placeChildren(rows, rowsOf(filtered.slice(start, end)));
      names.keep(rows.querySelectorAll('.group-picker-name'));
      return;
    }
    names.keep([]);
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = groups.length === 0 ? `No ${noun}.` : 'No matches.';
    rows.replaceChildren(empty);
  };
  const redraw = createPressHold(rows, signal);

  const filterGroups = () => {
    const query = search.value.trim().toLowerCase();
    const rowsNow = gone.length === 0 ? groups : [...gone.map(name => ({ name, gone: true })), ...groups];
    names = nameList(rowsNow.map(({ name }) => name), names);
    filtered = query.length === 0
      ? rowsNow
      : rowsNow.filter(group => group.name.toLowerCase().includes(query));
  };
  /** A new search starts at the top of its matches. */
  const applyFilter = () => {
    filterGroups();
    list.scrollTop = 0;
    renderWindow(true);
  };

  list.addEventListener('scroll', () => renderWindow(), { signal, passive: true });
  list.addEventListener('change', event => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement)) return;
    if (box.dataset.groupId !== undefined) {
      // A group that went while its row was pressed is no choice any more.
      if (!groups.some(group => group.id === box.dataset.groupId)) return;
      if (box.checked) checked.add(box.dataset.groupId);
      else checked.delete(box.dataset.groupId);
    } else if (box.dataset.gone === undefined) {
      return;
    }
    emit();
  }, { signal });
  search.addEventListener('input', applyFilter, { signal });
  bindListKeys(rows, {
    row: '.group-picker-row',
    showEnd: last => {
      list.scrollTop = last ? list.scrollHeight : 0;
      renderWindow();
    },
    signal,
  });

  // All / None / Invert act on the groups the search shows.
  const groupsListed = () => filtered.filter(group => group.gone !== true);
  actionButton('All', () => { for (const group of groupsListed()) checked.add(group.id); renderWindow(true); emit(); });
  actionButton('None', () => { for (const group of groupsListed()) checked.delete(group.id); renderWindow(true); emit(); });
  actionButton('Invert', () => {
    for (const group of groupsListed()) {
      if (checked.has(group.id)) checked.delete(group.id);
      else checked.add(group.id);
    }
    renderWindow(true);
    emit();
  });

  /**
   * The open panel under its button, or over it where it does not fit under
   * it and there is more room; never past the window's edge, its list
   * scrolling in what is left.
   */
  const place = () => {
    const rect = toggle.getBoundingClientRect();
    const width = Math.max(rect.width, 260);
    const left = Math.min(Math.max(WINDOW_MARGIN_PX, rect.left), Math.max(WINDOW_MARGIN_PX, window.innerWidth - width - WINDOW_MARGIN_PX));
    const below = window.innerHeight - rect.bottom - PANEL_GAP_PX - WINDOW_MARGIN_PX;
    const above = rect.top - PANEL_GAP_PX - WINDOW_MARGIN_PX;
    panel.style.setProperty('--group-picker-room', 'none');
    const over = panel.offsetHeight > below && above > below;
    panel.style.setProperty('--group-picker-room', `${over ? above : below}px`);
    panel.style.setProperty('--group-picker-left', `${left}px`);
    panel.style.setProperty('--group-picker-width', `${width}px`);
    if (over) {
      panel.style.setProperty('--group-picker-top', 'auto');
      panel.style.setProperty('--group-picker-bottom', `${window.innerHeight - rect.top + PANEL_GAP_PX}px`);
    } else {
      panel.style.setProperty('--group-picker-top', `${rect.bottom + PANEL_GAP_PX}px`);
      panel.style.setProperty('--group-picker-bottom', 'auto');
    }
  };

  /** What was checked as the list opened, for `onClose`. */
  let openedWith = '';
  const checkedNow = () => JSON.stringify(checkedIds());

  // Each opening starts on an empty search, every group listed from the top, the cursor in the search: in the task
  // that opens the list, so what is typed at once lands in the search and stays (the popover's `toggle` event comes
  // a task later in every browser).
  const open = () => {
    if (panel.matches(':popover-open')) return;
    panel.showPopover();
    openedWith = checkedNow();
    search.value = '';
    applyFilter();
    place();
    search.focus({ preventScroll: true });
  };
  const close = () => {
    if (panel.matches(':popover-open')) panel.hidePopover();
  };

  toggle.addEventListener('click', () => {
    if (panel.matches(':popover-open')) close();
    else open();
  }, { signal });
  done.addEventListener('click', () => {
    close();
    toggle.focus();
  }, { signal });
  panel.addEventListener('toggle', event => {
    const opened = event.newState === 'open';
    toggle.setAttribute('aria-expanded', String(opened));
    if (!opened && onClose !== null && checkedNow() !== openedWith) onClose(readValue());
  }, { signal });
  window.addEventListener('resize', () => {
    if (panel.matches(':popover-open')) place();
  }, { signal, passive: true });

  const setGroups = (nextGroups, nextMinCells = minCells, nextGone = []) => {
    if (!Array.isArray(nextGroups)) throw new TypeError('Group picker groups must be an array');
    const next = nextGroups.map(group => ({
      id: String(group.id),
      name: String(group.name),
      count: group.count == null ? null : Number(group.count),
      color: typeof group.color === 'string' ? group.color : null,
      missing: group.missing === true,
    }));
    // The same groups again (the form refreshes after every change): the
    // list, its scroll and its checks stay as the user left them.
    const same = next.length === groups.length && nextMinCells === minCells && next.every((group, i) =>
      group.id === groups[i].id && group.name === groups[i].name && group.count === groups[i].count && group.color === groups[i].color && group.missing === groups[i].missing)
      && nextGone.length === gone.length && nextGone.every((name, i) => name === gone[i]);
    if (same) return;
    const chosen = [...checked, ...gone];
    groups = next;
    minCells = nextMinCells;
    gone = [...nextGone];
    const known = new Set(groups.map(group => group.id));
    if (all) {
      checked = new Set(known);
    } else {
      const lost = new Set(gone);
      checked = new Set(chosen.filter(id => !lost.has(id) && (groups.length === 0 || known.has(id))));
    }
    filterGroups();
    updateSummary();
    redraw(() => renderWindow(true));
  };

  /** Show a value; `nextGone`: the names of it that no group has now, as for `setGroups`. */
  const setValue = (value, nextGone = []) => {
    if (value?.mode !== 'all' && !(value?.mode === 'subset' && Array.isArray(value.ids))) {
      throw new TypeError('Group picker value must be { mode: "all" } or { mode: "subset", ids }');
    }
    gone = [...nextGone];
    all = value.mode === 'all';
    checked = new Set(all ? groups.map(group => group.id) : value.ids.filter(id => !gone.includes(id)));
    filterGroups();
    updateSummary();
    redraw(() => renderWindow(true));
  };

  setGroups(initialGroups ?? [], initialMinCells);
  setValue(initialValue);

  return {
    root,
    toggle,
    getValue: readValue,
    setValue,
    setGroups,
    open,
    close,
    destroy() {
      close();
      abort.abort();
      root.remove();
    },
  };
}
