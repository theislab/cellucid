/**
 * @fileoverview State domains: the units the open dataset's state is kept,
 * compared, undone and saved in.
 *
 * Every piece of state a person can change belongs to exactly one domain. A
 * domain's owner provides `capture()` (its current value) and
 * `restore(value)` (put that value back). The history keeps a step's touched
 * domains before and after it; a session file holds every domain at the
 * steps it keeps; the state fingerprint is the digest of every domain.
 *
 * A domain value is plain data plus immutable typed arrays: fields, genes,
 * categories and views by name, cells by original position. A value is never
 * changed after capture: an owner whose arrays are edited in place copies
 * them into the value (`domains/README.md` in `app/state/`).
 *
 * @module app/actions/domains
 */

/**
 * Every domain, in the order a full restore applies them (each after what it
 * depends on): `[id, name, description]`. The name is what a person reads
 * where a step or a comparison lists the parts it changed.
 *
 * `cells` comes first: reading other cells makes the dataset's state again
 * (every other value names cells by original position, so it applies to
 * whatever cells are open), and a restore that reads them captures every
 * domain again before comparing the next (`REREADING_DOMAINS`). `computed`
 * comes next: the arrays it presents are named by the data mapping, the
 * views, the colorings and the filters as the file's own are, so they are
 * there before any of those is put back (and leave only once all are:
 * `settle`).
 */
export const DOMAINS = Object.freeze([
  ['cells', 'Open cells', 'Which cells are open (every cell, or a subsample) and how many of them genes are read for.'],
  ['computed', 'Computed data', 'The results of computations the dataset is shown with (clusterings, embeddings, neighbor graphs, scores), each by its recipe.'],
  ['mapping', 'Data mapping', 'Which stored arrays are plotted and read (the data mapping).'],
  ['expression', 'Expression values', 'The values the genes are shown and analyzed in: normalized to 10,000 counts per cell or to the median of the cells\' totals, log1p, or as stored.'],
  ['field-overlays', 'Fields and labels', 'Field and category renames, deleted fields, user-defined fields with their values.'],
  ['gene-sets', 'Gene sets', 'Gene sets pushed by a notebook or made in the app.'],
  ['views', 'Views', 'Kept views, their layout, the focused view, camera lock, the representation each view shows.'],
  ['active-field', 'Active field', 'What each view is colored by (a field or a gene).'],
  ['filters', 'Filters', 'Category visibility, continuous ranges, outlier and missing-value filters, per view.'],
  ['colors', 'Colors', 'Category colors, color maps, color ranges, log scale, zero gray, per view.'],
  ['visibility', 'Hidden cells', 'Cells hidden one by one (the cell visibility mask), per view.'],
  ['highlights', 'Highlights', 'Highlight pages and their groups of cells.'],
  ['camera', 'Camera', 'The camera of each view and the navigation mode.'],
  ['camera-path', 'Camera path', 'Camera path keyframes and their playback settings.'],
  ['settings', 'Settings', 'Render, navigation and overlay settings (every stable control of the sidebar).'],
  ['analysis', 'Analysis', 'The analyses of the panel and of each window: their settings and results.'],
  ['layout', 'Layout', 'Docked and floating panels, analysis windows\' places and sizes, open sections, sidebar, theme.'],
]);

export const DOMAIN_IDS = Object.freeze(DOMAINS.map(([id]) => id));

/**
 * The domains whose value is one entry per view (`{views: [live, kept 1, …]}`,
 * `app/state/domains/view-list.js`): what a kept view carries of its own.
 */
export const PER_VIEW_DOMAINS = Object.freeze(['active-field', 'filters', 'colors', 'visibility', 'camera']);

/**
 * The domains whose change is part of an analysis a methods section reports
 * (what the data means, what is shown of it, what was computed); the others
 * only present it (the camera, panels, render settings, kept views, colors).
 * A step that changes one is listed in the methods text, in its sentence
 * (`catalog.js` `sentence`); the history model holds this list for Python
 * and R (`x-methodDomains`).
 */
export const METHOD_DOMAINS = Object.freeze(new Set([
  'computed', 'mapping', 'expression', 'field-overlays', 'gene-sets', 'active-field', 'filters', 'visibility', 'highlights', 'analysis',
]));

/**
 * The domains whose restore reads the dataset again (`cells`): every other
 * domain's value may come out of it changed (cells not open are left out of
 * a value), so a restore captures every domain again after one.
 */
export const REREADING_DOMAINS = Object.freeze(['cells']);

/**
 * Domains whose value follows another's: an owner re-derives it when the
 * other changes, with no action of its own (the analyses' page selections
 * follow the highlight pages: a page removed leaves every selection, a page
 * made joins a selection that held every page; `comparison-module.js`
 * `onPagesChanged`). The history captures a derived domain with the domain
 * it follows, after an action and after a restore, so the change is part of
 * the step that caused it and never one made outside the history.
 * `derived → [the domains it follows]`.
 *
 * What names a computed array follows `computed`: an array that leaves, or
 * that another one replaces under its key, takes with it what was held of
 * it (the data mapping no longer names it and the views move off it, a view
 * colored by it is colored by nothing, its filter and its colors go, a
 * highlight group made from it keeps its cells and names it no more;
 * `app/compute/computed-data.js`, `state/managers/field/dataset-fields.js`).
 */
const FOLLOWS_COMPUTED = Object.freeze(['computed']);
export const DERIVED_DOMAINS = Object.freeze({
  mapping: FOLLOWS_COMPUTED,
  views: FOLLOWS_COMPUTED,
  'active-field': FOLLOWS_COMPUTED,
  filters: FOLLOWS_COMPUTED,
  colors: FOLLOWS_COMPUTED,
  highlights: FOLLOWS_COMPUTED,
  analysis: Object.freeze(['highlights']),
});

/** `ids` with every domain that follows one of them, directly or through another (`DERIVED_DOMAINS`), in domain order. */
export function withDerivedDomains(ids) {
  const out = new Set(ids);
  for (let grew = true; grew;) {
    grew = false;
    for (const [derived, follows] of Object.entries(DERIVED_DOMAINS)) {
      if (out.has(derived) || !follows.some(id => out.has(id))) continue;
      out.add(derived);
      grew = true;
    }
  }
  return DOMAIN_IDS.filter(id => out.has(id));
}

const NAMES = new Map(DOMAINS.map(([id, name]) => [id, name]));
const DESCRIPTIONS = new Map(DOMAINS.map(([id, , description]) => [id, description]));

/** What a domain is called where a person reads it ("Open cells", "Filters"). */
export function domainName(id) {
  const name = NAMES.get(id);
  if (name === undefined) throw new RangeError(`There is no state domain "${id}"`);
  return name;
}

/** What a domain holds, in one sentence. */
export function domainDescription(id) {
  const description = DESCRIPTIONS.get(id);
  if (description === undefined) throw new RangeError(`There is no state domain "${id}"`);
  return description;
}

/**
 * A domain's owner: what `createDomainRegistry` documents, member by member.
 *
 * @typedef {{capture: Function, restore: Function, settle?: Function, describe?: Function,
 *   canonical?: Function, absent?: Function, partRead?: Function, partMade?: Function, part?: Function,
 *   named?: boolean, holds?: Function}} DomainOwner
 */

/**
 * The registry the page fills at startup: one owner per domain.
 *
 * An owner whose values carry generated parts (ids from a counter that is
 * never lowered, creation times) gives `canonical(value)`: the value with
 * those renamed in order and dropped, so the same steps applied again
 * compare equal. Verify and a delete's "did this input change" compare
 * canonical forms (`history.js`); a restore always puts the value itself back.
 *
 * An owner whose domain means one value when a saved state does not hold it
 * (a file written before the domain, or by hand) gives `absent()`: that
 * value. A saved state restored onto the open dataset puts it back with the
 * rest (`history.js` `readSaved`), so one file restores one state whatever
 * was shown before (the Expression values: as stored). Without
 * `absent`, a saved state that does not hold the domain keeps its value
 * shown.
 *
 * An owner whose value holds more than one thing a step can make or read on
 * its own (an entry per view; every result of a kind under its key) says
 * which part a step is about, and gives that part of any value:
 * - `partRead(of)`: which part of the value the step read, as a small plain
 *   value (JSON), or undefined for the whole value;
 * - `partMade(of)`: which part the step made, or undefined when it made none
 *   that stands on its own (the whole value is what it left);
 * - `part(value, which, names)`: that part of `value` (what one of the two
 *   answered), plain data compared by content; undefined when `value` has
 *   none. An owner whose value names categories by the labels they are
 *   shown under says `named: true`, and is given `names`, the
 *   `field-overlays` value of the state `value` is in, to tell the part by
 *   what no rename changes (undefined where it is not at hand: the part is
 *   then told in the labels the value holds).
 * `of` is the step's own facts (`app/history/parts.js`): `{type, params,
 * outcome, views, before, after, found, arrays, genes}`, its action,
 * parameters and outcome as recorded, the `views` value it ran with, this
 * domain's value before and after it (undefined when it did not change the
 * domain), any domain as the step found it (`found(domain)`), and the
 * stored arrays and the genes its parameters name (`[{slot, key}]`, gene
 * names; read from the action's parameter schema: `app/actions/param-names.js`
 * `arraysNamed`, `namesMapped`). A step whose
 * input differs only outside the part it read is not stale, a step is looked
 * at for as long as the part it made is in the value shown, and the step
 * named as the cause is the one that changed that part (`provenance.js`); a
 * delete applies a step again for an input only when the part it read
 * changed (`delete-restore.js`). The per-view owners say the entry of the
 * view the step acted in (`app/state/domains/view-list.js`).
 *
 * **What compares reads no array.** `canonical`, `partRead`, `partMade` and
 * `part` are given a value's shape (`app/history/value-pool.js` `shapeOf`):
 * the value itself, with each typed array named by its digest,
 * `{"$array": "<digest>"}`. They read and rebuild structure and pass such a
 * name on as they would the array, never looking inside it: the history may
 * keep the array in the browser's storage, and two arrays are the same
 * exactly when their digests are. `restore` and `describe` are given values
 * whole.
 *
 * An owner whose value holds stored arrays a step can name by slot and key
 * (a computed column a view is colored by, a computed graph the mapping is
 * set to) gives `holds(value, {slot, key})`: whether `value` presents that
 * array. A step whose parameters name an array the value shown holds reads
 * the domain, whatever its action declares (`history.js`): the hash is
 * recorded with its other inputs, and with `partRead` answering that array
 * the step is out of date once another array is under the key, or none.
 * No action is listed anywhere for it: the parameter's schema says what it
 * names.
 *
 * An owner whose restore must keep something the value it leaves named until
 * the other domains are back gives `settle()`: its `restore(value)` then only
 * adds what `value` names to what it holds, and `settle()` drops what the
 * value now put back does not name. The history calls it once every domain of
 * a move is back (`history.js` `putBack`), in domain order, so a domain
 * restored later (the data mapping, the views, the coloring) never names
 * something its owner has already let go. Between the two, `capture()`
 * answers the value put back.
 * @returns {{
 *   provide: (id: string, owner: DomainOwner) => () => void,
 *   owner: (id: string) => DomainOwner,
 *   has: (id: string) => boolean,
 *   settle: (ids: Iterable<string>) => Promise<void>,
 *   missing: () => string[],
 * }}
 */
export function createDomainRegistry() {
  const owners = new Map();
  return Object.freeze({
    provide(id, owner) {
      if (!DOMAIN_IDS.includes(id)) throw new RangeError(`There is no state domain "${id}"`);
      if (owners.has(id)) throw new Error(`State domain "${id}" already has an owner`);
      if (owner === null || typeof owner !== 'object' || typeof owner.capture !== 'function'
        || typeof owner.restore !== 'function') {
        throw new TypeError(`State domain "${id}" owner needs capture() and restore(value)`);
      }
      if (owner.canonical !== undefined && typeof owner.canonical !== 'function') {
        throw new TypeError(`State domain "${id}" owner's canonical must be a function of a value`);
      }
      if (owner.absent !== undefined && typeof owner.absent !== 'function') {
        throw new TypeError(`State domain "${id}" owner's absent must be a function giving the value a saved state without the domain means`);
      }
      if (owner.settle !== undefined && typeof owner.settle !== 'function') {
        throw new TypeError(`State domain "${id}" owner's settle must be a function that drops what the value put back no longer names`);
      }
      for (const name of ['partRead', 'partMade', 'part', 'holds']) {
        if (owner[name] !== undefined && typeof owner[name] !== 'function') throw new TypeError(`State domain "${id}" owner's ${name} must be a function`);
      }
      if ((owner.partRead !== undefined || owner.partMade !== undefined) !== (owner.part !== undefined)) {
        throw new TypeError(`State domain "${id}" owner says which part a step read or made (partRead, partMade) exactly when it gives that part of a value (part)`);
      }
      if (owner.holds !== undefined && owner.partRead === undefined) {
        throw new TypeError(`State domain "${id}" owner says which stored arrays its value holds (holds) only when it says which part a step that names one read (partRead)`);
      }
      owners.set(id, owner);
      return () => { if (owners.get(id) === owner) owners.delete(id); };
    },
    owner(id) {
      const owner = owners.get(id);
      if (owner === undefined) throw new Error(`State domain "${id}" has no owner yet`);
      return owner;
    },
    has: id => owners.has(id),
    /**
     * Settle the owners of `ids` that have `settle`, in domain order: what
     * whoever restored those domains does once every one of them is back.
     * Each is settled even when one before it failed; the first failure is
     * thrown once all were asked.
     * @param {Iterable<string>} ids
     */
    async settle(ids) {
      const asked = new Set(ids);
      let failure = null;
      for (const id of DOMAIN_IDS) {
        const owner = asked.has(id) ? owners.get(id) : undefined;
        if (typeof owner?.settle !== 'function') continue;
        try {
          await owner.settle();
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure !== null) throw failure.error;
    },
    missing: () => DOMAIN_IDS.filter(id => !owners.has(id)),
  });
}
