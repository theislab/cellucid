/**
 * Toy actions whose result is prepared (`prepares`), on the fake page of the
 * history tests (`history-fake-page.mjs`: `a` filters, `b` colors, `c`
 * analysis, a camera, a theme). Not a test itself.
 *
 * - `sum.run` ("Sum"): c from a and b as its plan read them (`of` says which
 *   of the two it reads, so its reading is narrowed). It may require `base.run`
 *   first (`base`, when b is 0) and `mark.set` (`mark`).
 * - `base.run` ("Base"): b = a + 1, prepared too.
 * - `mark.set` ("Mark"): the theme switched, at once; `fail` refuses it.
 * - `keyed.make` ("Make"): one result under a key of a keyed domain (every
 *   result of the page in one value, `KEYED_DOMAIN`), computed from the
 *   results under other keys (`from`); `keyed.read` ("Read") reads one at
 *   once. The domain's owner says which part of its value a step made and
 *   which it read (`keyedOwner`), as the owner of data a computation adds
 *   to a dataset does.
 *
 * Each `prepare` is held open until the test releases it (`work()` resolves
 * once the next one is waiting: no timer), unless the page is made with
 * `hold: false`. `log` lists the stages in the order they ran.
 */
import { defineAction } from '../../assets/js/app/actions/catalog.js';
import { ActionRefused } from '../../assets/js/app/actions/dispatcher.js';
import { referencedHashes, valuesAt } from '../../assets/js/app/history/tree.js';
import { makePage } from '../history-fake-page.mjs';

const SUM_PARAMS = Object.freeze({
  type: 'object', additionalProperties: false,
  properties: {
    of: { type: 'string', enum: ['a', 'b', 'both'], default: 'both' },
    base: { type: 'boolean', default: false },
    mark: { type: 'string', enum: ['no', 'yes', 'fail'], default: 'no' },
  },
});
const NONE = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });

export const SUM = defineAction({
  type: 'sum.run', title: 'Sum', summary: 'c from a and b, after long work.', group: 'T', params: SUM_PARAMS,
  touches: ['analysis'], reads: ['filters', 'colors'], effect: 'state', prepares: true, rerun: true,
  describe: params => `c from ${params.of}`, code: params => `sum(${JSON.stringify(params.of)})`,
});
export const BASE = defineAction({
  type: 'base.run', title: 'Base', summary: 'b from a, after long work.', group: 'T', params: NONE,
  touches: ['colors'], reads: ['filters'], effect: 'view', prepares: true,
  describe: () => 'b from a', code: () => 'base()',
});
export const MARK = defineAction({
  type: 'mark.set', title: 'Mark', summary: 'The theme switched, at once.', group: 'T',
  params: { type: 'object', additionalProperties: false, properties: { fail: { type: 'boolean', default: false } } },
  touches: ['layout'], reads: [], effect: 'layout', describe: () => 'theme switched', code: () => 'mark()',
});

/** The domain that holds every result of `keyed.make`, one a key: `{[key]: {id, from: [ids]}}`. */
export const KEYED_DOMAIN = 'gene-sets';
const KEYS = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f']);
const KEY = Object.freeze({ type: 'string', enum: [...KEYS] });

export const MAKE = defineAction({
  type: 'keyed.make', title: 'Make', summary: 'A result under a key, from the results under other keys, after long work.', group: 'T',
  params: {
    type: 'object', additionalProperties: false, required: ['key'],
    properties: { key: KEY, from: { type: 'array', items: KEY, uniqueItems: true, default: [] }, v: { type: 'integer', default: 0 } },
  },
  touches: [KEYED_DOMAIN], reads: [KEYED_DOMAIN], effect: 'state', prepares: true, rerun: true,
  describe: params => `made ${params.key}`, code: params => `make(${JSON.stringify(params.key)})`,
});
export const READ = defineAction({
  type: 'keyed.read', title: 'Read', summary: 'c from the result under a key, at once.', group: 'T',
  params: { type: 'object', additionalProperties: false, required: ['key'], properties: { key: KEY } },
  touches: ['analysis'], reads: [KEYED_DOMAIN], effect: 'state', describe: params => `read ${params.key}`, code: params => `read(${JSON.stringify(params.key)})`,
});

export const PREPARED_DEFINITIONS = Object.freeze([SUM, BASE, MARK, MAKE, READ]);

/** A short text that names `text` (the ids of a result's inputs), so a result's id does not grow with its ancestry. */
function digest(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/**
 * The owner of the keyed domain over `state.made`. A step that made a result
 * says so in its outcome (`result`, the id): the part it made is that result;
 * the part it read is the results it was made from and what its key held.
 * A step that read one says which (`read`).
 */
export function keyedOwner(state) {
  state.made = {};
  const resultOf = (value, id) => Object.values(value ?? {}).find(result => result.id === id) ?? null;
  return {
    capture: () => state.made,
    restore: value => { state.made = value; },
    partMade: of => (typeof of.outcome?.result === 'string' ? { result: of.outcome.result } : undefined),
    partRead: of => {
      if (typeof of.outcome?.read === 'string') return { results: [of.outcome.read], key: null };
      const made = Object.entries(of.after ?? {}).find(([, result]) => result.id === of.outcome?.result);
      return made === undefined ? undefined : { results: made[1].from, key: made[0] };
    },
    partOver: of => {
      const made = Object.entries(of.after ?? {}).find(([, result]) => result.id === of.outcome?.result);
      return made === undefined ? undefined : { results: [], key: made[0] };
    },
    part: (value, which) => (which.result !== undefined
      ? resultOf(value, which.result)
      : { results: which.results.map(id => resultOf(value, id)), under: which.key === null ? null : value?.[which.key] ?? null }),
  };
}

/** Provide `keyed.make` and `keyed.read` over `state.made`; `prepare` is the long work of a make. */
export function provideKeyed(dispatcher, state, prepare = async planned => planned) {
  dispatcher.provide('keyed.make', (params, { planned }) => {
    state.made = { ...state.made, [planned.key]: { id: planned.id, from: planned.from } };
    return { result: planned.id };
  }, {
    plan: ({ key, from, v }) => {
      const missing = from.find(each => state.made[each] === undefined);
      if (missing !== undefined) throw new ActionRefused(`There is no result under ${missing} yet`, { code: 'no-such-result' });
      const ids = from.map(each => state.made[each].id);
      const id = `${key}${v}~${digest(ids.join('+'))}`;
      return { key, id, from: ids };
    },
    prepare,
  });
  dispatcher.provide('keyed.read', ({ key }) => {
    if (state.made[key] === undefined) throw new ActionRefused(`There is no result under ${key} yet`, { code: 'no-such-result' });
    state.c = state.made[key].id;
    return { read: state.made[key].id };
  });
}

const READS_OF = Object.freeze({ a: ['filters'], b: ['colors'], both: ['filters', 'colors'] });

/** The long work under way, in the order it began; `next()` resolves the next one once it is waiting. */
function workQueue() {
  const begun = [];
  const waiting = [];
  return {
    enter(type, planned, signal) {
      return new Promise((resolve, reject) => {
        const work = { type, planned, signal, release: () => resolve(), fail: error => reject(error) };
        const waiter = waiting.shift();
        if (waiter === undefined) begun.push(work); else waiter(work);
      });
    },
    next: () => (begun.length > 0 ? Promise.resolve(begun.shift()) : new Promise(resolve => waiting.push(resolve))),
  };
}

/**
 * Provide the toy actions on `dispatcher` over `state`.
 * @returns {{log: string[], work: () => Promise<{type: string, planned: object, signal: AbortSignal, release: () => void, fail: (error: Error) => void}>}}
 */
export function providePrepared(dispatcher, state, { hold = true } = {}) {
  const log = [];
  const works = workQueue();
  const prepare = type => async (planned, { signal }) => {
    log.push(`${type} prepare`);
    if (hold) await works.enter(type, planned, signal);
    return planned;
  };
  dispatcher.provide('sum.run', (params, { planned, prepared }) => {
    log.push('sum.run apply');
    state.c = (prepared.of === 'b' ? 0 : planned.a * 10) + (prepared.of === 'a' ? 0 : planned.b);
    return { c: state.c };
  }, {
    requires: ({ base, mark }) => [
      ...(base && state.b === 0 ? [{ type: 'base.run', params: {} }] : []),
      ...(mark === 'no' ? [] : [{ type: 'mark.set', params: { fail: mark === 'fail' } }]),
    ],
    plan: ({ of }) => {
      log.push('sum.run plan');
      if (state.a < 0) throw new ActionRefused('a is negative, so there is nothing to sum', { code: 'method-option-value' });
      return { reads: READS_OF[of], of, a: state.a, b: state.b };
    },
    prepare: prepare('sum.run'),
  });
  dispatcher.provide('base.run', (params, { planned }) => {
    log.push('base.run apply');
    state.b = planned.a + 1;
    return { b: state.b };
  }, {
    plan: () => {
      log.push('base.run plan');
      return { a: state.a };
    },
    prepare: prepare('base.run'),
  });
  dispatcher.provide('mark.set', ({ fail }) => {
    if (fail) throw new ActionRefused('The theme is locked', { code: 'theme-not-shown' });
    log.push('mark.set apply');
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
  });
  provideKeyed(dispatcher, state, prepare('keyed.make'));
  return { log, work: works.next };
}

/** A history on the fake page with the toy actions (`makePage`'s answer, with `log` and `work`). */
export async function preparedPage({ hold = true, extra = [], provide = () => {}, ...options } = {}) {
  let toys;
  const made = await makePage({
    ...options,
    owners: state => ({ [KEYED_DOMAIN]: keyedOwner(state) }),
    extra: [...PREPARED_DEFINITIONS, ...extra],
    provide: (dispatcher, page) => {
      toys = providePrepared(dispatcher, page.state, { hold });
      provide(dispatcher, page);
    },
  });
  return { ...made, ...toys };
}

/** The values the pool holds that no history's record, nothing shown and no head refers to. */
export function looseValues(history) {
  const head = history.active === null ? {} : valuesAt(history.active, history.active.headId);
  const referenced = new Set([...Object.values(history.shownHashes()), ...Object.values(head)]);
  for (const tree of history.allHistories()) referencedHashes(tree, referenced);
  return history.pool.hashes().filter(hash => !referenced.has(hash));
}
