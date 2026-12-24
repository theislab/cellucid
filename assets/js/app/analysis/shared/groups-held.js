/**
 * @fileoverview The groups the options of one analysis name, held to those
 * there are (`options/named-groups.js`): an analysis with a form
 * (`FormBasedAnalysisUI`) and Detailed keep them by this one implementation.
 *
 * With each option that names numbered clusters goes the digest of the
 * groups they were chosen among (`groupsOf` of the analysis's settings
 * record): a cluster of that number is another one once they were computed
 * again. A choice, by a person or an action, is of the groups there are now.
 *
 * @module analysis/shared/groups-held
 */

import { categoryDisplayName } from '../../actions/targets/names.js';
import { awaitWithSignal } from '../../../utils/abort.js';
import { ContractError } from '../../../utils/errors.js';
import { isPlainRecord } from '../../../utils/exact-record.js';
import { groupsAsHeld, groupsGone, groupsNamed, requireGroupsThere } from '../options/named-groups.js';
import { sameOptionValue, withFollowers } from '../options/option-schema.js';

/** @typedef {import('../options/named-groups.js').ListedGroups} ListedGroups */

/**
 * A settings record's `groupsOf`, checked: the digest of the clusters each of
 * some options that name categories was set among.
 *
 * @param {unknown} groupsOf
 * @param {ReturnType<typeof import('../options/option-schema.js').defineOptions>} schema
 * @param {Record<string, any>} options
 * @param {string} title - The analysis's
 */
export function requireGroupsOf(groupsOf, schema, options, title) {
  const held = isPlainRecord(groupsOf) ? Object.entries(/** @type {Record<string, unknown>} */ (groupsOf)) : [];
  if (held.length === 0 || held.some(([key, of]) => !schema.keys.includes(key) || groupsNamed(schema.entry(key), options[key], options) === null || typeof of !== 'string' || of === '')) {
    throw new ContractError('analysis-form-groups-of', `${title}'s groupsOf must give options that name clusters the digest of those they were set among`);
  }
}

/**
 * @param {object} how
 * @param {() => ReturnType<typeof import('../options/option-schema.js').defineOptions>} how.schema
 * @param {(entry: any, options: Record<string, any>) => (ListedGroups|null)} how.listed - The groups there are for an option now
 * @param {(entry: any, options: Record<string, any>) => Promise<unknown>} how.read - Reads those `listed` does not know yet
 * @param {(entry: any, options: Record<string, any>, label: string, of: string|undefined) => string} how.nameNow - What the
 *   page calls the group an option's field has under `label` in the file (`options/followed-names.js` `labelNow`)
 * @param {() => void} [how.onNumbered] - An option names numbered clusters from now on
 */
export function createGroupsHeld({ schema, listed, read, nameNow, onNumbered = () => {} }) {
  /** Of each option that names numbered clusters, the digest of the groups they were chosen among. @type {Record<string, string>} */
  let chosenOf = {};

  /** What an option names of its groups that is not there, or null. */
  function gone(entry, options) {
    const named = groupsNamed(entry, options[entry.key], options);
    return named === null ? null : groupsGone(named, listed(entry, options), chosenOf[entry.key]);
  }

  /** A choice among the groups there are now, by a person or an action: the numbered ones it names are of these. */
  function choose(entry, options) {
    const of = groupsNamed(entry, options[entry.key], options) === null ? undefined : listed(entry, options)?.of;
    if (typeof of !== 'string') {
      delete chosenOf[entry.key];
      return;
    }
    chosenOf[entry.key] = of;
    onNumbered();
  }

  return {
    gone,
    choose,

    /** The digest of the clusters the option `key` names, undefined where it names none. */
    of: key => chosenOf[key],

    /**
     * Read the groups the options `keys` name some of, so that each name is
     * held to those there are.
     * @param {Record<string, any>} options
     * @param {ReadonlyArray<string>} keys
     * @param {{signal?: AbortSignal|null}} [how]
     */
    async readNamed(options, keys, { signal = null } = {}) {
      for (const entry of schema().entries) {
        if (keys.includes(entry.key) && listed(entry, options)?.names === null) await awaitWithSignal(read(entry, options), signal);
      }
    },

    /**
     * `options` with those `given` by an action checked for the groups they
     * name: what follows one set here and was not given with it follows
     * (`withFollowers`), each group is named as the data has it, and one that
     * is not there is refused.
     * @param {Record<string, any>} options
     * @param {Record<string, any>|null} before
     * @param {ReadonlyArray<string>} given
     * @param {object} context
     */
    settled(options, before, given, context) {
      const own = schema();
      const changed = given.filter(key => before === null || !sameOptionValue(before[key], options[key]));
      let next = withFollowers(own, options, changed, given, context);
      for (const key of given) {
        const entry = own.entry(key);
        const there = listed(entry, next);
        const value = groupsAsHeld(entry, next[key], there, label => nameNow(entry, next, label, there?.of));
        if (value !== next[key]) next = { ...next, [key]: value };
      }
      // In their shape first (a draft: one a run needs may still be unchosen): what names categories is held to
      // those there are before the rest of the data is.
      next = own.normalize(next, undefined, null, { draft: true });
      for (const key of given) requireGroupsThere(own.entry(key), next, listed(own.entry(key), next));
      return next;
    },

    /**
     * The groups a picker lists, with those chosen that hold no cell of the
     * ones counted (a page without them, filtered cells): the field has them,
     * so they are chosen still.
     * @template {{id: string}} G
     * @param {any} entry
     * @param {Record<string, any>} options
     * @param {G[]} groups
     */
    withEmpty(entry, options, groups) {
      if (entry === null || groups.length === 0) return groups;
      const named = groupsNamed(entry, options[entry.key], options);
      if (named === null) return groups;
      const known = new Set([...groups.map(({ id }) => id), ...(gone(entry, options)?.names ?? [])]);
      const empty = named.names.filter(name => !known.has(name));
      return empty.length === 0 ? groups : [...groups, ...empty.map(id => ({ id, name: categoryDisplayName(id), count: 0 }))];
    },

    /** Whether an option names numbered clusters now. */
    numbered: options => Object.keys(chosenOf).some(key => groupsNamed(schema().entry(key), options[key], options) !== null),

    /** The digests of the options that name numbered clusters now, as a settings record holds them: `{groupsOf}`, or nothing. */
    settings(options) {
      const held = Object.entries(chosenOf).filter(([key]) => groupsNamed(schema().entry(key), options[key], options) !== null);
      return held.length === 0 ? {} : { groupsOf: Object.fromEntries(held) };
    },

    /** Take a settings record's `groupsOf` (checked, `requireGroupsOf`; undefined for none). */
    restore(groupsOf) {
      chosenOf = { ...groupsOf };
      if (groupsOf !== undefined) onNumbered();
    },
  };
}
