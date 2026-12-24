/**
 * @fileoverview What the names a history uses are called in an object that
 * earlier applies renamed columns and categories of: the one rule of an
 * apply, the same in cellucid-python (`anndata_session/_names.py`) and
 * cellucid-r (`R/session-names.R`), and of a replay (`replay.js`).
 *
 * A history calls every column and every category what its dataset called it
 * when the history began, and says beside it what the person calls it at a
 * step. The object an apply meets may hold another name by then. Each apply
 * that renamed something recorded it (`uns['cellucid']['history_applied']`,
 * `Provenance.renamed`): the renames of one apply are made at once, and one
 * that made categories one lists every one of them, that whose name they took
 * as renamed to itself. Undoing the records one after another gives the names
 * the object had at every time (`namesOverTime`).
 *
 * - **Which time a history speaks of** (`readNames`). One applied to the
 *   object before speaks of a time before its first apply. Of the times left,
 *   the ones that held the most of the names the step uses; in the dataset
 *   open in the page, whose names it shows, now when it is one of them.
 * - A name those times read as one column (or category) is that one, whatever
 *   it is called now. Read as two, it is not applied, and its row says which
 *   two. A name none of them held is the one another rename of the step calls
 *   so (a category renamed, and renamed again in a copy that held the first
 *   name), else the one any other time called so.
 * - **What the step leaves** (`planNames`). Each column and category it names
 *   gets its name at the step. One it does not name keeps the name it has,
 *   but for a name an apply on the step's line of the history gave (the step
 *   applied then leads to this one, or this one to it): the person took that
 *   rename back, and it is called again what it was before it.
 * - Two categories become one only where the step makes them one. Those an
 *   earlier apply made one stay one: renamed together, or, where the step
 *   calls them two names, not at all.
 *
 * Pure; every name is a text (a category's its label's,
 * `model.js` `categoryLabelText`).
 *
 * @module app/history/names-held
 */

/** @typedef {{history: string, step: string, branch: string, renamed: ReadonlyArray<{kind: string, column: string|null, from: string, to: string}>}} Applied - An earlier apply, as `history_applied` keeps it (`Provenance`) */

/**
 * The names an object had at every time: `times[n]`, once its last `n`
 * applies are undone, each name then to the place of its column (or category)
 * now; `renamers`, by place, the applies that renamed it (each by its index in
 * `applied`), the last first.
 *
 * @param {ReadonlyArray<string>} now - Its obs columns, or one column's categories, as it holds them
 * @param {ReadonlyArray<Applied>} applied - Every earlier apply, oldest first
 * @param {string|null} [column] - The column whose categories they are, as the object calls it; null for the columns
 * @returns {{times: Array<Map<string, number>>, renamers: number[][]}}
 */
export function namesOverTime(now, applied, column = null) {
  let name = column;
  let at = new Map(now.map((label, place) => [label, place]));
  const times = [at];
  /** @type {number[][]} */
  const renamers = now.map(() => []);
  for (let index = applied.length - 1; index >= 0; index--) {
    const { renamed } = applied[index];
    const made = renamed.filter(entry => (column === null ? entry.kind === 'column' : entry.kind === 'category' && entry.column === name));
    if (made.length > 0) {
      const given = new Set(made.map(entry => entry.to));
      const before = new Map([...at].filter(([label]) => !given.has(label)));
      for (const { from, to } of made) {
        const place = at.get(to);
        if (place === undefined) continue;
        before.set(from, place);
        if (from !== to && !renamers[place].includes(index)) renamers[place].push(index);
      }
      at = before;
    }
    times.push(at);
    if (column !== null) name = renamed.find(entry => entry.kind === 'column' && entry.to === name)?.from ?? name;
  }
  return { times, renamers };
}

/**
 * Each name a column had at some time and has not now, with the one it has:
 * what a record of the object that knows the column by an earlier name is
 * found under.
 *
 * @param {ReadonlyArray<string>} now - The object's obs columns
 * @param {ReadonlyArray<Applied>} applied - Every earlier apply, oldest first
 * @returns {Array<[string, string]>}
 */
export function earlierNames(now, applied) {
  const pairs = new Map();
  for (const at of namesOverTime(now, applied).times) {
    for (const [was, place] of at) if (was !== now[place]) pairs.set(`${was}\u0000${now[place]}`, [was, now[place]]);
  }
  return [...pairs.values()];
}

/**
 * What the categories of a column that earlier applies renamed are called now:
 * those they renamed, by the records alone (the column is not read).
 *
 * @param {ReadonlyArray<Applied>} applied - Every earlier apply, oldest first
 * @param {string} column - The column, as the object calls it
 * @returns {string[]}
 */
export function renamedCategories(applied, column) {
  let name = column;
  const made = [];
  for (const { renamed } of [...applied].reverse()) {
    const of = name;
    made.unshift(renamed.filter(entry => entry.kind === 'category' && entry.column === of));
    name = renamed.find(entry => entry.kind === 'column' && entry.to === of)?.from ?? of;
  }
  let labels = /** @type {string[]} */ ([]);
  for (const entries of made) {
    const from = new Set(entries.map(entry => entry.from));
    labels = [...new Set([...labels.filter(label => !from.has(label)), ...entries.map(entry => entry.to)])];
  }
  return labels;
}

/** The names of a place at one time. */
const namesOf = (at, place) => [...at].filter(([, held]) => held === place).map(([name]) => name);

/**
 * How a history's names read in an object (the module's comment).
 *
 * @typedef {{place: number|null, among: number[]}} Place - `place` null and `among` empty where no time held the
 *   name; `among` the places it had where they differ
 * @typedef {Object} NamesRead
 * @property {(name: string) => Place} at - The place of a name at the times the history may speak of
 * @property {(name: string) => Place} ever - The same at any time
 * @property {(place: number) => string[][]} called - The names of a place at each of the times the history may speak of
 * @property {(place: number, onLine: (apply: number) => boolean) => string[]|null} before - The names of a place before
 *   the last applies that renamed it, as far back as `onLine` takes them; null when it does not take the last
 */

/**
 * @param {ReadonlyArray<string>} now
 * @param {ReadonlyArray<Applied>} applied
 * @param {Object} of
 * @param {string} of.history - The history's id
 * @param {ReadonlyArray<string>} of.names - The names of these the step uses
 * @param {string|null} [of.column] - `namesOverTime`'s
 * @param {boolean} [of.shown] - The object is the dataset open in the page
 * @param {ReadonlySet<string>} [of.brought] - Names the apply itself brings (a computed column it writes): each is that
 * @returns {NamesRead}
 */
export function readNames(now, applied, { history, names, column = null, shown = false, brought = new Set() }) {
  const { times, renamers } = namesOverTime(now, applied, column);
  const first = applied.findIndex(record => record.history === history);
  const open = first < 0 ? times : times.slice(applied.length - first);
  const holding = open.map(at => names.filter(name => at.has(name)).length);
  const most = Math.max(...holding);
  let likely = open.filter((_, index) => holding[index] === most);
  if (shown && likely[0] === times[0]) likely = [times[0]];
  const read = among => name => {
    if (brought.has(name)) return { place: now.indexOf(name), among: [] };
    const places = [...new Set(among.filter(at => at.has(name)).map(at => at.get(name)))].sort((a, b) => a - b);
    return places.length === 1 ? { place: places[0], among: [] } : { place: null, among: places };
  };
  return {
    at: read(likely),
    ever: read(times),
    called: place => likely.map(at => namesOf(at, place).filter(name => !brought.has(name) || now[place] === name)),
    before: (place, onLine) => {
      let since = null;
      for (const index of renamers[place]) {
        if (!onLine(index)) break;
        since = index;
      }
      return since === null ? null : namesOf(times[applied.length - since], place);
    },
  };
}

/**
 * One rename of a step, or one name it takes back, as the apply leaves it:
 * `place` in the object (null: `among` says which it can be, none when the
 * object has no such name), `name`, what that is called once the apply is made
 * (of a rename of a rename, the last), and `status`: `write`; `unchanged`, it
 * is called so already; `said`, another writes the same; `absent`; `several`;
 * `together`, the object holds it as one with others the step calls another
 * name (`held`: what they were called); `taken`, another has the name;
 * `locked`.
 *
 * @typedef {{place: number|null, among: number[], name: string, status: string, held: string[]}} PlannedName
 */

/**
 * What a step's renames do to the columns of an object, or to one column's
 * categories: `entries`, of each rename; `back`, of each name taken back;
 * `after`, the names once the apply is made, by place; `joined`, those of
 * them two or more places have.
 *
 * @param {ReadonlyArray<string>} now
 * @param {NamesRead} read
 * @param {ReadonlyArray<{from: string, to: string}>} renames - The step's, in its order
 * @param {Object} rules
 * @param {boolean} rules.merges - Whether two may become one (categories do, columns never)
 * @param {(apply: number, place: number) => boolean} rules.onLine - Whether the step applied by an earlier apply (its
 *   index) and this one are on one line of one history, which knows what is at the place
 * @param {boolean} [rules.locked] - Whether the apply may rename none of them
 * @returns {{entries: PlannedName[], back: PlannedName[], after: string[], joined: Set<string>}}
 */
export function planNames(now, read, renames, { merges, onLine, locked = false }) {
  // 1. The place each rename is of: at the history's own time, else through another rename, else at any time.
  const found = renames.map(({ from }) => ({ ...read.at(from), late: false, followed: false }));
  const unread = index => found[index].place === null && found[index].among.length === 0;
  for (let again = true; again;) {
    again = false;
    renames.forEach(({ from }, index) => {
      if (!unread(index)) return;
      const first = renames.findIndex(({ from: was, to }, other) => other !== index && to === from && was !== to && found[other].place !== null);
      if (first < 0) return;
      found[index].place = found[first].place;
      found[first].followed = true;
      again = true;
    });
  }
  renames.forEach(({ from }, index) => {
    if (unread(index)) found[index] = { ...read.ever(from), late: true, followed: false };
  });
  /** @type {PlannedName[]} */
  const entries = renames.map(({ to }, index) => ({
    place: found[index].place, among: found[index].among, name: to, held: [],
    status: found[index].place !== null ? 'write' : found[index].among.length > 0 ? 'several' : 'absent',
  }));

  // 2. The name each place gets: the one the last of its renames says, where the step calls it one name.
  /** @type {Map<number, string>} */
  const target = new Map();
  const named = new Set(entries.flatMap(({ place }) => (place === null ? [] : [place])));
  for (const place of named) {
    const of = entries.flatMap((entry, index) => (entry.place === place ? [index] : []));
    const late = of.filter(index => found[index].late);
    const names = new Set((late.length > 0 ? late : of).filter(index => !found[index].followed).map(index => renames[index].to));
    const said = new Set([...of.map(index => renames[index].from), ...names]);
    // Ones an earlier apply made one, of which the step names some and leaves the others their own names.
    const apart = late.length > 0 ? undefined : read.called(place).find(called => called.some(name => !said.has(name)));
    if (names.size === 1 && apart === undefined) {
      const [name] = names;
      target.set(place, name);
      for (const index of of) entries[index].name = name;
    } else {
      const held = apart ?? of.map(index => renames[index].from);
      for (const index of of) Object.assign(entries[index], { status: 'together', held });
    }
  }

  // 3. The names taken back: ones the step's line gave, which the step does not say.
  /** @type {PlannedName[]} */
  const back = [];
  now.forEach((name, place) => {
    const were = named.has(place) ? null : read.before(place, apply => onLine(apply, place));
    if (were === null || (were.length === 1 && were[0] === name)) return;
    const together = were.length > 1;
    if (!together) target.set(place, were[0]);
    for (const was of were) if (was !== name) back.push({ place, among: [], name: was, status: together ? 'together' : 'write', held: were });
  });
  const every = [...entries, ...back];

  // 4. No two of one name, but categories the step makes one.
  const refuse = (place, status) => {
    target.delete(place);
    for (const entry of every) if (entry.place === place && entry.status === 'write') entry.status = status;
  };
  if (locked) for (const [place, name] of target) if (name !== now[place]) refuse(place, 'locked');
  /** Whether the name a place has once the apply is made is the step's own word for it. */
  const says = place => target.has(place)
    || (!every.some(entry => entry.place === place) && read.called(place).every(called => called.every(name => name === now[place])));
  let after = [];
  /** @type {Map<string, number[]>} */
  let places = new Map();
  for (let again = true; again;) {
    again = false;
    after = now.map((name, place) => target.get(place) ?? name);
    places = new Map();
    after.forEach((name, place) => places.set(name, [...(places.get(name) ?? []), place]));
    for (const those of places.values()) {
      if (those.length === 1 || (merges && those.every(says))) continue;
      const changed = [...target.keys()].filter(place => those.includes(place) && after[place] !== now[place]);
      // Of columns that all come to the name, the first has it.
      for (const place of !merges && changed.length === those.length ? changed.slice(1) : changed) {
        refuse(place, 'taken');
        again = true;
      }
    }
  }

  // 5. What each comes to.
  const written = new Set();
  for (const entry of every) {
    if (entry.status !== 'write') continue;
    if (now[/** @type {number} */ (entry.place)] === entry.name) entry.status = 'unchanged';
    else if (written.has(entry.place)) entry.status = 'said';
    written.add(entry.place);
  }
  return { entries, back, after, joined: new Set([...places].filter(([, those]) => those.length > 1).map(([name]) => name)) };
}
