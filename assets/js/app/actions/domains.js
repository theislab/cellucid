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

import { ContractError } from '../../utils/errors.js';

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
  ['expression', 'Expression values', 'The values the genes are shown in: normalized to 10,000 counts per cell or to the median of the cells\' totals, log1p, or as stored.'],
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
  ['figure', 'Figure page', 'The figure page: its size, its rows and its panels, each with the picture it was drawn as.'],
  ['layout', 'Layout', 'Docked and floating panels, the open row of Analysis and of its options, analysis windows\' places and sizes, open sections, sidebar, theme.'],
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
 * (`catalog.js` `sentence`), unless its action only shows (`effect`); the history model holds this list for Python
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
 * `onPagesChanged`, and their settings the names the person gives fields,
 * genes and categories, `analysis/options/followed-names.js`). The history
 * captures a derived domain with the domain it follows, after an action and
 * after a restore, so the change is part of the step that caused it and
 * never one made outside the history.
 * `derived → [the domains it follows]`.
 *
 * What names a computed array follows `computed`: an array that leaves, or
 * that another one replaces under its key, takes with it what was held of
 * it (the data mapping no longer names it and the views move off it, a view
 * colored by it is colored by nothing, its filter and its colors go, the
 * names given to its numbered groups too, a highlight group made from it
 * keeps its cells and names it no more; `app/compute/computed-data.js`,
 * `state/managers/field/dataset-fields.js`, `state/domains/fields.js`).
 */
const FOLLOWS_COMPUTED = Object.freeze(['computed']);
export const DERIVED_DOMAINS = Object.freeze({
  mapping: FOLLOWS_COMPUTED,
  'field-overlays': FOLLOWS_COMPUTED,
  views: FOLLOWS_COMPUTED,
  'active-field': FOLLOWS_COMPUTED,
  filters: FOLLOWS_COMPUTED,
  colors: FOLLOWS_COMPUTED,
  highlights: FOLLOWS_COMPUTED,
  analysis: Object.freeze(['field-overlays', 'highlights']),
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

/**
 * What an action of a domain may arrange as it shows what it did: one of the
 * analyses opens the row it draws in, or the option groups of its form, which
 * is the page's `layout`. The history keeps it with the action's step
 * (`history.js` `recorder.after`),
 * never as a change made outside it. It is no domain the action touches: a
 * panel the person moves while an analysis runs waits for nothing, is their
 * own step, and stays where they put it when the run fails.
 * `domain → [the domains arranged]`.
 */
const ARRANGES = Object.freeze({ analysis: Object.freeze(['layout']) });

/** The domains an action that touches `ids` may arrange beside them (`ARRANGES`). */
export function domainsArranged(ids) {
  return DOMAIN_IDS.filter(id => !ids.includes(id) && ids.some(touched => ARRANGES[touched]?.includes(id)));
}

/**
 * The domains whose value may be another once `id` was put back, which the
 * history captures again before it compares the next: every one after a
 * domain that reads the dataset again, else `id` and what follows it, and
 * the camera with the views. A view that comes to show a representation of
 * another dimension navigates as it last did at that dimension
 * (`rendering/viewer.js` `applyDimensionNavigationDefault`), so its camera is
 * put back even where both states hold the same one. An action that shows a
 * view so says that it touches both.
 */
export function movedByRestoreOf(id) {
  if (REREADING_DOMAINS.includes(id)) return DOMAIN_IDS;
  const moved = withDerivedDomains([id]);
  return moved.includes('views') ? DOMAIN_IDS.filter(each => each === 'camera' || moved.includes(each)) : moved;
}

const NAMES = new Map(DOMAINS.map(([id, name]) => [id, name]));
const DESCRIPTIONS = new Map(DOMAINS.map(([id, , description]) => [id, description]));

/** What a domain is called where a person reads it ("Open cells", "Filters"). */
export function domainName(id) {
  const name = NAMES.get(id);
  if (name === undefined) throw Object.assign(new RangeError(`There is no state domain "${id}"`), { code: 'state-domain-unknown' });
  return name;
}

/** What a domain holds, in one sentence. */
export function domainDescription(id) {
  const description = DESCRIPTIONS.get(id);
  if (description === undefined) throw Object.assign(new RangeError(`There is no state domain "${id}"`), { code: 'state-domain-unknown' });
  return description;
}

/**
 * A domain's owner: what `createDomainRegistry` documents, member by member.
 *
 * @typedef {{capture: Function, restore: Function, settle?: Function, describe?: Function,
 *   canonical?: Function, absent?: Function, partRead?: Function, partTaken?: Function, partMade?: Function, partOver?: Function, part?: Function, canonicalPart?: Function,
 *   named?: boolean, idNames?: Function, namesPages?: boolean, holds?: Function, passing?: Function, remake?: Function}} DomainOwner
 */

/**
 * The registry the page fills at startup: one owner per domain.
 *
 * An owner whose values carry generated parts (ids from a counter that is
 * never lowered, creation times) gives `canonical(value)`: the value with
 * those renamed in order and made neutral, so the same steps applied again
 * compare equal. It is a value of the same domain: a key its record requires
 * (`state/domains/records.js`) stays, holding a value that says nothing
 * (null), and is never left out, since `describe` is given canonical forms
 * too. Verify and a delete's "did this input change" compare
 * canonical forms (`history.js`), and Verify describes what differs by them;
 * a restore always puts the value itself back.
 * Where other domains' values name such an id, their canonical form names it
 * the same way: a user field's in every domain, and a highlight page's, as the
 * `highlights` owner's `idNames(value)` maps it, in a domain whose owner says
 * `namesPages: true` (the analyses).
 *
 * Such an owner also gives `remake(before, after)`, called before a delete
 * applies again the step that made the second value (its shape, below) of the
 * first: until the function it answers is called, what the owner makes takes
 * the ids the step gave then. The steps below, which name them and are not
 * applied again, go on naming the same thing.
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
 * - `partTaken(of)`: for a step whose result is prepared, that part with what
 *   else of the domain it began with (an analysis's own settings): a change
 *   of it while the step ran is said, one made since is none. `partRead` where
 *   the owner says nothing else;
 * - `partMade(of)`: which part the step made, or undefined when it made none
 *   that stands on its own (the whole value is what it left);
 * - `partOver(of)`: the place of what the step made (the keys a result is
 *   mounted under), whatever holds it: a step before it that changed that
 *   place wrote what this one wrote over. `partMade` where the owner says
 *   nothing else;
 * - `part(value, which, names)`: that part of `value` (what one of these
 *   answered), plain data compared by content; undefined when `value` has
 *   none. An owner whose value names categories by the labels they are
 *   shown under says `named: true`, and is given `names`, the
 *   `field-overlays` value of the state `value` is in, to tell the part by
 *   what no rename changes (undefined where it is not at hand: the part is
 *   then told in the labels the value holds).
 * - `canonicalPart(which, value)`: for an owner whose parts name something
 *   by a generated id of its own value (a highlight page), `which` in the
 *   ids `canonical(value)` gives them, null for one that is not there.
 * `of` is the step's own facts (`app/history/parts.js`): `{type, params,
 * outcome, views, before, after, found, left, arrays, genes}`, its action,
 * parameters and outcome as recorded, the `views` value it ran with, this
 * domain's value before and after it (undefined when it did not change the
 * domain), any domain as the step found it (`found(domain)`) or as it left
 * one it changed (`left(domain)`, else undefined), and the stored arrays and the genes its parameters name (`[{slot, key}]`, gene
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
 *
 * A value still to be put back is the domain's already: while a dataset read
 * again gets back what was made on it, one domain after another
 * (`session/view-carry.js`), `owe(id, value)` makes `owner(id).capture()`
 * answer that value until its release is called, so whoever reads the state
 * meanwhile (a step recorded, the next reading of other cells) takes what the
 * person made, never what is not back yet.
 *
 * An owner whose value follows what the page reads by itself (a cut of a gene
 * the page reads for more cells) gives `followed(a, b)`: whether `b` is `a`
 * (their shapes) but for that. It is no change either.
 *
 * An owner whose value can move by itself for a while (the camera while a
 * camera path plays) gives `passing()`: whether it does now. Such a value is
 * no change made outside the history: it is recorded where it comes to rest,
 * by whoever records that (`history.js` `healOutsideChange`).
 * @returns {{
 *   provide: (id: string, owner: DomainOwner) => () => void,
 *   owner: (id: string) => DomainOwner,
 *   has: (id: string) => boolean,
 *   owe: (id: string, value: unknown) => () => void,
 *   settle: (ids: Iterable<string>) => Promise<string[]>,
 *   missing: () => string[],
 * }}
 */
export function createDomainRegistry() {
  const owners = new Map();
  /** By domain, the value it is owed (`owe`). @type {Map<string, {value: unknown}>} */
  const owed = new Map();
  return Object.freeze({
    provide(id, owner) {
      if (!DOMAIN_IDS.includes(id)) throw Object.assign(new RangeError(`There is no state domain "${id}"`), { code: 'state-domain-unknown' });
      if (owners.has(id)) throw Object.assign(new Error(`State domain "${id}" already has an owner`), { code: 'state-domain-owned' });
      if (owner === null || typeof owner !== 'object' || typeof owner.capture !== 'function'
        || typeof owner.restore !== 'function') {
        throw new ContractError('state-domain-owner', `State domain "${id}" owner needs capture() and restore(value)`);
      }
      if (owner.canonical !== undefined && typeof owner.canonical !== 'function') {
        throw new ContractError('state-domain-canonical', `State domain "${id}" owner's canonical must be a function of a value`);
      }
      if (owner.absent !== undefined && typeof owner.absent !== 'function') {
        throw new ContractError('state-domain-absent-value', `State domain "${id}" owner's absent must be a function giving the value a saved state without the domain means`);
      }
      if (owner.settle !== undefined && typeof owner.settle !== 'function') {
        throw new ContractError('state-domain-settle', `State domain "${id}" owner's settle must be a function that drops what the value put back no longer names`);
      }
      for (const name of ['partRead', 'partTaken', 'partMade', 'partOver', 'part', 'canonicalPart', 'holds', 'passing', 'followed', 'remake']) {
        if (owner[name] !== undefined && typeof owner[name] !== 'function') throw new ContractError('state-domain-owner-function', `State domain "${id}" owner's ${name} must be a function`);
      }
      if ((owner.partRead !== undefined || owner.partMade !== undefined) !== (owner.part !== undefined)) {
        throw new ContractError('state-domain-parts', `State domain "${id}" owner says which part a step read or made (partRead, partMade) exactly when it gives that part of a value (part)`);
      }
      if (owner.holds !== undefined && owner.partRead === undefined) {
        throw new ContractError('state-domain-holds', `State domain "${id}" owner says which stored arrays its value holds (holds) only when it says which part a step that names one read (partRead)`);
      }
      owners.set(id, owner);
      return () => { if (owners.get(id) === owner) owners.delete(id); };
    },
    owner(id) {
      const owner = owners.get(id);
      if (owner === undefined) throw Object.assign(new Error(`State domain "${id}" has no owner yet`), { code: 'state-domain-not-owned' });
      const waiting = owed.get(id);
      return waiting === undefined ? owner : Object.create(owner, { capture: { value: () => waiting.value } });
    },
    /** The value a domain is about to be put back to, answered by its `capture` until the release returned is called, or a later one takes its place. */
    owe(id, value) {
      const waiting = { value };
      owed.set(id, waiting);
      return () => { if (owed.get(id) === waiting) owed.delete(id); };
    },
    has: id => owners.has(id),
    /**
     * Settle the owners of `ids` that have `settle`, in domain order: what
     * whoever restored those domains does once every one of them is back.
     * Each is settled even when one before it failed; the first failure is
     * thrown once all were asked.
     * @param {Iterable<string>} ids
     * @returns {Promise<string[]>} Those whose value may be another since: an owner that answers `false` moved nothing
     */
    async settle(ids) {
      const asked = new Set(ids);
      const moved = [];
      let failure = null;
      for (const id of DOMAIN_IDS) {
        const owner = asked.has(id) ? owners.get(id) : undefined;
        if (typeof owner?.settle !== 'function') continue;
        try {
          if (await owner.settle() !== false) moved.push(id);
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure !== null) throw failure.error;
      return moved;
    },
    missing: () => DOMAIN_IDS.filter(id => !owners.has(id)),
  });
}
