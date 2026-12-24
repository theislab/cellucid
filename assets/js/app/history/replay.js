/**
 * @fileoverview Replaying a recorded history on the dataset shown ("run my
 * workflow on my next sample"): a saved history's branch (a session file, or
 * a saved state of this browser; of this dataset or of another) is applied
 * again by name, in a new history whose start says where it comes from
 * (`start.kind 'replay'`, a `Link`, the report and the name mapping kept;
 * `history.js` `replay`). Each step's parameters, recorded with the
 * version of its action this catalog is at (another version is not applied:
 * `actions/catalog.js` `stepOfAnotherVersion`), have the mapping's names put
 * in place of the recorded ones (`mapParams`). A step that does not match
 * here is kept in the new history, flagged with the reason, never dropped.
 *
 * A step that makes stored arrays (a column, an embedding, a graph: its
 * outcome's `arrays`) may make them under other keys here than where it was
 * recorded (a key the file here already stores is never replaced). From that
 * step on, the replay's later steps name what this replay made, never the
 * file's array of the recorded name: the mapping the replay applies gains
 * `arrays: [{slot, modality?, from, to}]` as its steps land (`mappingWithArrays`). The
 * pairs hold for the steps after the one that made them and are worked out
 * again by every replay, so they are no part of the mapping a history keeps
 * or a person gives.
 *
 * So are the names of a dataset that holds an earlier apply's (a copy saved
 * from the history, or an object it was applied to): a column or a category
 * the steps call by its recorded name is the one the dataset calls otherwise
 * now, read by the rule every apply reads names by (`names-held.js`,
 * `mappingOverRenames`). A step names what it is of by the name it had then,
 * so a rename moves the mapping on, whether or not it lands here
 * (`mappingAfter`).
 *
 * An analysis runs on settings that steps before its run chose. Where one of
 * those did not apply here, the run would compute on what the page happens to
 * hold, under the recorded step's name: it is not run (`unsetFor`).
 *
 * Pure (importable in Node): a saved history's plan, the name mapping, the
 * step a parameter names in the replay, how a report is said, and where a
 * replayed history comes from. An action is applied again by its parameters;
 * a squashed step or a change made outside the actions names no action, so
 * on the dataset it was recorded on its values are put back (a step of the
 * same kind), and on another it is flagged, never dropped.
 *
 * @module app/history/replay
 */

import { assembleHistory } from '../session/history-file.js';
import { cellsApart } from '../session/same-cells.js';
import { HISTORY_ID_PATTERNS, idNumber, nameKey, OUTSIDE_CHANGE_TYPE, REPLAY_OUTCOMES } from './model.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { awaitWithSignal } from '../../utils/abort.js';
import { upperFirst } from '../../utils/text-case.js';
import { analysesRunOn } from '../actions/definitions/analysis.js';
import { namesMapped } from '../actions/param-names.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { arraysMadeBy } from '../compute/computed-value.js';
import { namesOverTime, readNames, renamedCategories } from './names-held.js';

/**
 * The plan of a replay from saved histories (`history.snapshot()`'s shape, a
 * model `Histories`): the steps on the path from a history's root to a
 * branch's tip (the history shown and its main branch unless named; the root,
 * which records no action, left out), the `Link` the new history keeps, and
 * its default name.
 *
 * @param {{activeHistory: string, histories: object[]}} saved
 * @param {{history?: string|null, branch?: string|null, saved?: string|null, file?: string|null}} [choice]
 * @returns {{steps: object[], from: object, name: string}}
 */
export function replayPlanOf(saved, { history: historyRef = null, branch: branchRef = null, saved: savedId = null, file = null } = {}) {
  const histories = saved?.histories ?? [];
  const history = historyRef === null
    ? histories.find(record => record.id === saved.activeHistory)
    : histories.find(record => record.id === historyRef || nameKey(record.name) === nameKey(historyRef));
  if (history === undefined) {
    if (historyRef === null) throw Object.assign(new RangeError('This saved state names an active history it does not hold, so it cannot be replayed.'), { code: 'replay-active-history-missing' });
    throw Object.assign(new RangeError(`This saved state has no history "${historyRef}"; its histories are ${histories.map(record => `"${record.name}"`).join(', ')}.`), { code: 'replay-history-unknown' });
  }
  const branches = history.branches ?? [];
  const branch = branchRef === null
    ? branches.find(record => record.id === history.mainBranch)
    : branches.find(record => record.id === branchRef || nameKey(record.name) === nameKey(branchRef));
  if (branch === undefined) {
    if (branchRef === null) throw Object.assign(new RangeError('This history names a main branch it does not hold, so it cannot be replayed.'), { code: 'replay-main-branch-missing' });
    throw Object.assign(new RangeError(`The history "${history.name}" has no branch "${branchRef}"; its branches are ${branches.map(record => `"${record.name}"`).join(', ')}.`), { code: 'replay-branch-unknown' });
  }
  const byId = new Map(history.steps.map(step => [step.id, step]));
  const path = [];
  const seen = new Set();
  for (let id = branch.tip; id !== null; id = byId.get(id).parent) {
    if (!byId.has(id) || seen.has(id)) throw Object.assign(new RangeError('This history\'s steps do not lead from its first step to its branch\'s tip, so it cannot be replayed.'), { code: 'replay-steps-broken' });
    seen.add(id);
    path.push(byId.get(id));
  }
  path.reverse();
  if (path[0].id !== history.rootId) throw Object.assign(new RangeError('This history\'s steps do not lead from its first step to its branch\'s tip, so it cannot be replayed.'), { code: 'replay-steps-broken' });
  const dataset = { id: history.dataset?.id ?? null, name: history.dataset?.name ?? null };
  const fromName = dataset.name ?? dataset.id;
  return {
    steps: path.slice(1),
    from: {
      dataset,
      history: { id: history.id, name: history.name },
      branch: { id: branch.id, name: branch.name },
      step: branch.tip,
      file,
      saved: savedId,
    },
    name: fromName === null ? `Replay of ${history.name}` : `Replay of ${fromName}`,
  };
}

/**
 * Read a saved history whole, every chunk or record checked, and give its
 * plan (`replayPlanOf`) with what wrote it (`stamps`, null when the source
 * says nothing: `history.replay` flags the steps it recorded with an action
 * this catalogue cannot replay as recorded) and the cells it was saved on
 * (`savedOn`, its header; null when the source says nothing). Its values are
 * read to be checked and then dropped.
 *
 * @param {{readEager: () => Promise<{history: object}>, readRest: () => Promise<unknown>,
 *   cancel: (reason: unknown) => Promise<void>, stamps?: {app: object, actions: object[]|null}, header?: object}} source - `SavedHistorySource`
 * @param {{signal?: AbortSignal|null, history?: string|null, branch?: string|null, saved?: string|null, file?: string|null}} [options]
 */
export async function readReplayPlan(source, { signal = null, ...choice } = {}) {
  try {
    // A read changes nothing: a Stop ends it at once, wherever it is (the source is canceled below).
    const eager = await awaitWithSignal(source.readEager(), signal);
    const rest = await awaitWithSignal(source.readRest(), signal);
    // Parameters that name arrays only the rest holds come with it (`history-file.js` `assembleHistory`).
    // What wrote it goes with the plan: the steps it recorded with an action this catalogue cannot replay are flagged.
    // So does what it says of the cells it was saved on: a step that names cells by position asks whether they are here.
    return { ...replayPlanOf(assembleHistory(eager, rest).history, choice), stamps: source.stamps ?? null, savedOn: source.header ?? null };
  } catch (error) {
    await Promise.resolve(source.cancel?.(error)).catch(() => {});
    throw error;
  }
}

/** Whether a schema is of the name of a step of the history (`history.step.revert`'s `step`). */
const namesStep = schema => schema?.type === 'string' && schema.pattern === HISTORY_ID_PATTERNS.step.source;

/**
 * `value` with each step its schema names, at any depth (`history.step.revert`'s
 * `step`; the results an analysis compares, each by the step that made it),
 * put through `visit(id)`; the same value where none is another.
 */
function withSteps(schema, value, visit) {
  if (value === null || value === undefined || schema === undefined) return value;
  if (namesStep(schema)) return typeof value === 'string' ? visit(value) : value;
  if (Array.isArray(value)) {
    const items = value.map(item => withSteps(schema.items, item, visit));
    return items.some((item, at) => item !== value[at]) ? items : value;
  }
  if (typeof value !== 'object' || ArrayBuffer.isView(value) || schema.properties === undefined) return value;
  let out = value;
  for (const [key, sub] of Object.entries(schema.properties)) {
    const now = withSteps(sub, value[key], visit);
    if (now !== value[key]) out = { ...out, [key]: now };
  }
  return out;
}

/**
 * `params` with each step it names put as the replay made it (`made`: source
 * step → step made), or kept when `kept(id)` says the step is there as it is
 * (a step before the replayed ones on the path shown). Returns
 * `{params}`, or `{missing: id}` naming a step the replay did not make.
 *
 * @param {*} definition
 * @param {*} params
 * @param {Map<string, string>} made
 * @param {(id: string) => boolean} [kept]
 */
export function stepParamsIn(definition, params, made, kept = () => false) {
  let missing = null;
  const out = withSteps(definition.params, params, id => {
    if (made.has(id)) return made.get(id);
    if (!kept(id)) missing ??= id;
    return id;
  });
  return missing === null ? { params: out } : { missing };
}

/** Whether a schema holds a list of cells or of one value per cell (`x-cells`, `x-values`), at any depth. */
function holdsCells(schema) {
  if (schema === null || typeof schema !== 'object') return false;
  if (schema['x-cells'] === true || schema['x-values'] === true) return true;
  if (Object.values(schema.properties ?? {}).some(holdsCells)) return true;
  if (holdsCells(schema.items)) return true;
  return Array.isArray(schema.oneOf) && schema.oneOf.some(holdsCells);
}

const NAMES_CELLS = new WeakMap();

/**
 * Whether an action's parameters name cells by their original positions (a
 * selection, a pushed column: `x-cells`, `x-values`). Such a step applies
 * only where the cells are those it was recorded on (`session/same-cells.js`):
 * a position elsewhere is another cell, whatever the dataset's id and the
 * number of its cells (`history.js` `replaySteps`).
 * @param {{params: object}} definition
 */
export function namesCells(definition) {
  let named = NAMES_CELLS.get(definition);
  if (named === undefined) {
    named = holdsCells(definition.params);
    NAMES_CELLS.set(definition, named);
  }
  return named;
}

/**
 * `value` with each one cell its schema names put through `visit`: one by
 * original position (`x-cell`, at any depth), and one by its obs name (the
 * name beside an `x-cell` form in a `oneOf`: `definitions/analysis.js`
 * `CELL_OF_CATEGORY`). `visit({path, by, value})` answers whether that cell
 * is put to null; the same value where none is.
 */
function oneCellsVisited(schema, value, path, visit) {
  if (value === null || value === undefined || schema === null || typeof schema !== 'object') return value;
  // A position is an integer; whatever else the value is, it names no cell by position.
  if (schema['x-cell'] === true) return Number.isInteger(value) && visit({ path, by: 'position', value }) ? null : value;
  if (Array.isArray(schema.oneOf)) {
    // A name beside a position form: the cell of that name.
    if (typeof value === 'string' && schema.oneOf.some(form => form?.['x-cell'] === true)) return visit({ path, by: 'name', value }) ? null : value;
    // The value is of one form: the first form that names a cell in it.
    for (const form of schema.oneOf) {
      let named = false;
      const out = oneCellsVisited(form, value, path, cell => {
        named = true;
        return visit(cell);
      });
      if (named) return out;
    }
  }
  if (Array.isArray(value)) {
    let out = value;
    value.forEach((item, index) => {
      const next = oneCellsVisited(schema.items, item, `${path}[${index}]`, visit);
      if (next !== item) {
        if (out === value) out = [...value];
        out[index] = next;
      }
    });
    return out;
  }
  if (typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  let out = value;
  for (const [key, inner] of Object.entries(schema.properties ?? {})) {
    if (!Object.hasOwn(value, key)) continue;
    const next = oneCellsVisited(inner, value[key], path === '' ? key : `${path}.${key}`, visit);
    if (next !== value[key]) {
      if (out === value) out = { ...value };
      out[key] = next;
    }
  }
  return out;
}

/** Whether a schema names one cell by its original position (`x-cell`), at any depth. */
function holdsOneCell(schema) {
  if (schema === null || typeof schema !== 'object') return false;
  if (schema['x-cell'] === true) return true;
  if (Object.values(schema.properties ?? {}).some(holdsOneCell)) return true;
  if (holdsOneCell(schema.items)) return true;
  return Array.isArray(schema.oneOf) && schema.oneOf.some(holdsOneCell);
}

const NAMES_ONE_CELL = new WeakMap();

/**
 * Whether these parameters of an action name one cell or more, each by its
 * position or its obs name (`withoutCellsElsewhere`).
 *
 * @param {{params: object}} definition
 * @param {object} params
 */
export function namesOneCell(definition, params) {
  let named = NAMES_ONE_CELL.get(definition);
  if (named === undefined) {
    named = holdsOneCell(definition.params);
    NAMES_ONE_CELL.set(definition, named);
  }
  if (!named) return false;
  let found = false;
  oneCellsVisited(definition.params, params, '', () => {
    found = true;
    return false;
  });
  return found;
}

/**
 * An action's parameters as a replay on other cells applies them
 * (`session/same-cells.js`), for each one cell they name (a root, beside the
 * category it is in):
 *
 * - by its original position (`x-cell`): left out (null), since the position
 *   names another cell there;
 * - by its obs name: kept where an open cell of the dataset shown has that
 *   name (`cellsNamed`, the lookup a run makes of it), else left out.
 *
 * The step itself stays portable, unlike one naming a list of cells
 * (`namesCells`), since the parameter's null has a meaning there (a root:
 * the earliest cell of its category, which travels beside it and is mapped
 * as any category). On the cells it was recorded on the cell is kept
 * (`history.js` `replaySteps`).
 *
 * @param {{params: object}} definition
 * @param {object} params - At this catalog's version
 * @param {{cellsNamed?: ((name: string, options: {signal: AbortSignal|null}) => Promise<ArrayLike<number>>)|null,
 *   signal?: AbortSignal|null}} [options] - `cellsNamed`: the open cells of the dataset shown with that obs name (none
 *   given: no cell has a name, every one named is left out)
 * @returns {Promise<{params: object, cleared: Array<{path: string, by: 'position'|'name'}>}>} `cleared`: each
 *   parameter that named a cell left out (`root.cell`), in schema order, and how it named it; empty, and `params`
 *   itself, when none was
 */
export async function withoutCellsElsewhere(definition, params, { cellsNamed = null, signal = null } = {}) {
  if (!namesOneCell(definition, params)) return { params, cleared: [] };
  const names = new Set();
  oneCellsVisited(definition.params, params, '', cell => {
    if (cell.by === 'name') names.add(cell.value);
    return false;
  });
  const here = new Set();
  for (const name of names) {
    if (cellsNamed !== null && (await cellsNamed(name, { signal })).length > 0) here.add(name);
  }
  const cleared = [];
  const out = oneCellsVisited(definition.params, params, '', cell => {
    if (cell.by === 'name' && here.has(cell.value)) return false;
    cleared.push({ path: cell.path, by: cell.by });
    return true;
  });
  return { params: out, cleared };
}

/** The dataset a step was recorded on, as a sentence names it on the dataset shown (`here`): both may have one name. */
function recordedOn(there, here) {
  if (there === null) return 'the dataset it was recorded on';
  return there === here ? `the "${there}" it was recorded on` : `"${there}"`;
}

/** That the cells are not known to be the same, and why, as a clause. */
function notConfirmed(answer) {
  return `these cells cannot be confirmed to be the same, because ${cellsApart(answer)}`;
}

/**
 * Why a step that names cells by their positions (`namesCells`) is not
 * applied on the dataset shown, and what to do.
 *
 * @param {import('../session/same-cells.js').CellsAnswer} answer - Of cells that are not the same
 * @param {{there: string|null, here: string|null}} names - The name of the dataset it was recorded on, and of the one shown
 * @returns {string}
 */
export function otherCellsReason(answer, { there, here }) {
  const why = answer.same === false && answer.why === 'count' ? `${cellsApart(answer)}, so these are other cells` : notConfirmed(answer);
  return `It names cells of ${recordedOn(there, here)} by their positions. ${upperFirst(why)}. `
    + 'Make it again here, or replay on the file it was recorded on.';
}

/**
 * What a replay's report says of a step applied on other cells without
 * those it named (`withoutCellsElsewhere`): which parameters, how each
 * named its cell, and why it is left out.
 *
 * @param {Array<{path: string, by: 'position'|'name'}>} cleared
 * @param {import('../session/same-cells.js').CellsAnswer} answer - Of cells that are not the same
 * @param {{there: string|null, here: string|null}} names - The name of the dataset it was recorded on, and of the one shown
 */
export function cellsLeftOutNote(cleared, answer, { there, here }) {
  const where = recordedOn(there, here);
  const listed = paths => (paths.length === 1 ? paths[0] : `${paths.slice(0, -1).join(', ')} and ${paths.at(-1)}`);
  const why = {
    position: answer.same === false && answer.why === 'count' ? 'by its position, which is another cell here' : `by its position, and ${notConfirmed(answer)}`,
    name: 'by its name, which no open cell has here',
  };
  const sentences = [];
  for (const by of /** @type {const} */ (['position', 'name'])) {
    const paths = cleared.filter(cell => cell.by === by).map(cell => cell.path);
    if (paths.length === 0) continue;
    sentences.push(`${listed(paths)} named a cell of ${where} ${why[by]}, so it was applied without ${paths.length === 1 ? 'it' : 'them'} (null).`);
  }
  return sentences.join(' ');
}

/** A category called by a number alone, as a clustering calls its clusters. */
const NUMBER_ALONE = /^\d+$/;

/**
 * What a replay's report says of a step applied on another dataset that
 * names a category by a number alone: a clustering numbers its clusters, the
 * largest first, so the recorded cluster 0 and this dataset's are two groups
 * of cells with one name, and a name given to the one is put on the other. A
 * category the person's mapping names is the one they meant. Null when
 * the step names none.
 *
 * @param {{params: object}} definition
 * @param {object} params - As they are applied here
 * @param {{categories?: Array<{field: string, from: string, to: string}>}|null} mapping - The person's
 * @returns {string|null}
 */
export function numberedCategoriesNote(definition, params, mapping) {
  /** @type {Map<string|null, Set<string>>} */
  const numbered = new Map();
  namesMapped(definition, params, {
    mapGene: () => null,
    mapArray: () => null,
    mapCategory: (field, label) => {
      if (NUMBER_ALONE.test(label) && !(mapping?.categories ?? []).some(entry => entry.to === label)) {
        numbered.set(field, new Set([...(numbered.get(field) ?? []), label]));
      }
      return label;
    },
  });
  if (numbered.size === 0) return null;
  const named = [...numbered].map(([field, labels]) => `${[...labels].map(label => `"${label}"`).join(', ')}${field === null ? '' : ` in ${field}`}`);
  return `It names ${named.join(' and ')} by number. Clusters are numbered anew in every dataset, so check that this is the same group of cells here.`;
}

/** Whether a recorded step names an action a replay applies again (not the root, an outside change or a squashed step). */
export function isReplayable(step) {
  return step?.kind === 'action' && typeof step.type === 'string' && step.type !== OUTSIDE_CHANGE_TYPE;
}

// ---------------------------------------------------------------------------
// Names mapped ("Use instead")

function lookup(list, from) {
  return list.find(entry => entry.from === from)?.to ?? null;
}

/**
 * The stored arrays a step's action said it made (its outcome's `arrays`,
 * a ladder's rungs' one after another: `compute/computed-value.js`
 * `arraysMadeBy`), each as `{slot, key}`, with `modality` for a modality's
 * own element (as the action names it), in the order the action lists
 * them, which its parameters fix: the same action with the same parameters
 * lists the same outputs in the same order on any dataset. Null when it
 * names none, or names them in another form.
 *
 * @param {unknown} outcome - an action's outcome, or a step's recorded one
 * @returns {Array<{slot: string, key: string, modality?: string}>|null}
 */
export function arraysOfOutcome(outcome) {
  const arrays = arraysMadeBy(outcome);
  if (!Array.isArray(arrays) || arrays.length === 0) return null;
  const named = arrays.every(entry => entry !== null && typeof entry === 'object'
    && typeof entry.slot === 'string' && entry.slot !== '' && typeof entry.key === 'string' && entry.key !== ''
    && (entry.modality === undefined || entry.modality === null || (typeof entry.modality === 'string' && entry.modality !== '')));
  return named ? arrays.map(entry => (typeof entry.modality === 'string' ? { slot: entry.slot, key: entry.key, modality: entry.modality } : { slot: entry.slot, key: entry.key })) : null;
}

/** Whether a pair of the mapping (`{slot, modality, from, to}`, `modality` left out for the dataset's) is of the element `{slot, modality}`. */
const pairOf = (pair, slot, modality) => pair.slot === slot && (pair.modality ?? null) === modality;

/**
 * The mapping a replay applies from here on, once a step has landed:
 * `mapping` with a pair `{slot, modality, from, to}` for each array the
 * step made under another key than its source step did (`recorded`,
 * `made`: the two outcomes, compared output by output, each of one slot of
 * one modality), named as a later step's parameters name it, as the cells
 * present it (`element-slots.js` `presentedRef`, which `param-names.js`
 * `namesMapped` reads: `modality` left out for the dataset's own and for a
 * modality's per-cell element, whose key holds it), and without the
 * pair of a recorded key it made under that same key (the name means here
 * what it meant there). The same object when nothing changes; null stays
 * null then.
 *
 * @param {object|null} mapping
 * @param {unknown} recorded - the source step's outcome
 * @param {unknown} made - the outcome of the step applied here
 * @returns {object|null}
 */
export function mappingWithArrays(mapping, recorded, made) {
  const from = arraysOfOutcome(recorded);
  const to = arraysOfOutcome(made);
  // Outputs that do not line up (another count, another slot or modality) say nothing of which became which.
  if (from === null || to === null || from.length !== to.length
    || from.some((entry, index) => entry.slot !== to[index].slot || (entry.modality ?? null) !== (to[index].modality ?? null))) return mapping;
  let arrays = mapping?.arrays ?? [];
  let changed = false;
  from.forEach((recordedEntry, index) => {
    const entry = presentedRef(recordedEntry);
    const toKey = presentedRef(to[index]).key;
    const at = arrays.findIndex(pair => pairOf(pair, entry.slot, entry.modality) && pair.from === entry.key);
    const same = entry.key === toKey;
    if (same ? at === -1 : at !== -1 && arrays[at].to === toKey) return;
    arrays = arrays.filter((_, position) => position !== at);
    if (!same) arrays.push(entry.modality === null ? { slot: entry.slot, from: entry.key, to: toKey } : { slot: entry.slot, modality: entry.modality, from: entry.key, to: toKey });
    changed = true;
  });
  return changed ? { fields: [], categories: [], genes: [], ...mapping, arrays } : mapping;
}

/**
 * The parameters of a step that sets groups without their field, with that
 * field put in beside them. The step says it (`of`), and it is another one
 * than the settings hold where the step is applied again: on another dataset,
 * or after a step before it was deleted.
 */
function withFieldOfGroups(definition, params) {
  const options = definition.params.properties?.options?.properties;
  if (params.of === undefined || options === undefined) return params;
  const beside = Object.entries(params.of).filter(([key]) => options[key] !== undefined && params.options?.[key] === undefined);
  if (beside.length === 0) return params;
  const { of, ...given } = params;
  const others = Object.entries(of).filter(([key]) => !beside.some(([put]) => put === key));
  return { ...given, options: { ...Object.fromEntries(beside), ...params.options }, ...(others.length === 0 ? {} : { of: Object.fromEntries(others) }) };
}

/**
 * `params` with the mapping's names in place of the recorded ones: an obs
 * field's key (`fields`), a gene's (`genes`), each category label of a
 * field (`categories`, by the field's recorded key), and the key of a stored
 * array an earlier step of the replay made under another key (`arrays`, by
 * its slot), wherever the action's parameter schema names them. The field of
 * groups set without it goes with them, mapping or none
 * (`withFieldOfGroups`). Nothing else changes.
 *
 * A parameter names a stored array as a field of the cells (`{source:
 * 'obs', key}`: slot `obs`), as an embedding (`{key, columns}`: slot
 * `obsm`), or as a string its schema annotates with its slot (`'x-array'`).
 * A column of the cells follows the array pair of its key first (the
 * recorded name names what the replay made), then the person's `fields`.
 *
 * @param {{params: object}} definition
 * @param {object} params
 * @param {{fields?: Array<{from: string, to: string}>, categories?: Array<{field: string, from: string, to: string}>,
 *   genes?: Array<{from: string, to: string}>, arrays?: Array<{slot: string, modality?: string, from: string, to: string}>}|null} mapping
 */
export function mapParams(definition, params, mapping) {
  const whole = withFieldOfGroups(definition, params);
  const fields = mapping?.fields ?? [];
  const genes = mapping?.genes ?? [];
  const categories = mapping?.categories ?? [];
  const arrays = mapping?.arrays ?? [];
  if (fields.length + genes.length + categories.length + arrays.length === 0) return whole;
  return namesMapped(definition, whole, {
    mapGene: key => lookup(genes, key),
    mapCategory: (field, label) => (field === null ? label : categories.find(entry => entry.field === field && entry.from === label)?.to ?? label),
    mapArray: (slot, key, modality = null) => arrays.find(entry => pairOf(entry, slot, modality ?? null) && entry.from === key)?.to
      ?? (slot === 'obs' && (modality ?? null) === null ? lookup(fields, key) : null),
  });
}

/** The names of the dataset the parameters of `steps` give: its obs columns, and the categories of each. */
function namesUsed(steps, definitionOf) {
  const fields = new Set();
  /** @type {Map<string, Set<string>>} */
  const categories = new Map();
  for (const step of steps) {
    const definition = step.type === null || step.type === undefined ? null : definitionOf(step.type);
    if (definition === null) continue;
    namesMapped(definition, step.params ?? {}, {
      mapGene: () => null,
      mapArray: (slot, key, modality = null) => { if (slot === 'obs' && (modality ?? null) === null) fields.add(key); return null; },
      mapCategory: (field, label) => {
        if (field !== null) categories.set(field, new Set([...(categories.get(field) ?? []), label]));
        return label;
      },
    });
  }
  return { fields, categories };
}

/**
 * The mapping a replay starts from: `mapping`, and beside its pairs one for
 * each column and category the recorded names of which the dataset calls
 * otherwise since an earlier apply (`names-held.js`), marked `held`. A name of
 * two readings gets none: the step that gives it says what it does not find.
 *
 * @param {object|null} mapping - The person's
 * @param {object[]} steps - The recorded steps, first first
 * @param {{columns: ReadonlyArray<string>, applied: ReadonlyArray<import('./names-held.js').Applied>}} here - The obs
 *   columns of the dataset, and what earlier applies to it renamed, oldest first
 * @param {{history: string, definitionOf: (type: string) => object|null}} of - The history the steps are of
 * @returns {object|null}
 */
export function mappingOverRenames(mapping, steps, { columns, applied }, { history, definitionOf }) {
  if (!applied.some(({ renamed }) => renamed.length > 0)) return mapping;
  const used = namesUsed(steps, definitionOf);
  /** Each name some time held, to the name now of what the history calls so. */
  const nowOf = (now, names, column = null) => {
    const read = readNames(now, applied, { history, names, column, shown: true });
    const every = new Set(namesOverTime(now, applied, column).times.flatMap(at => [...at.keys()]));
    return [...every].flatMap(name => {
      const { place, among } = read.at(name);
      const at = place ?? (among.length > 0 ? null : read.ever(name).place);
      return at === null ? [] : [[name, now[at]]];
    });
  };
  const fields = [...(mapping?.fields ?? [])];
  const categories = [...(mapping?.categories ?? [])];
  for (const [field, column] of nowOf(columns, [...used.fields])) {
    if (field !== column && !fields.some(pair => pair.from === field)) fields.push({ from: field, to: column, held: true });
    const labels = renamedCategories(applied, column);
    if (labels.length === 0) continue;
    for (const [from, to] of nowOf(labels, [...(used.categories.get(field) ?? [])], column)) {
      if (from !== to && !categories.some(pair => pair.field === field && pair.from === from)) categories.push({ field, from, to, held: true });
    }
  }
  return { genes: [], arrays: [], ...mapping, fields, categories };
}

/** What a recorded rename calls something else: the list of names it is of, the field of a category, both names. */
function renameOf({ type, params, outcome }) {
  if (type === 'category.rename') return { of: 'categories', field: params.field.key, from: params.category, to: params.name };
  const to = type === 'field.rename' ? params.name : type === 'field.revert-name' ? outcome?.name : undefined;
  return typeof to === 'string' ? { of: params.field.source === 'var' ? 'genes' : 'fields', field: null, from: params.field.key, to } : null;
}

/** The actions that make a field of a field, its categories called as the field's are. */
const FIELD_OF_FIELD = new Set(['field.duplicate', 'field.group', 'field.cut', 'category.merge', 'category.delete']);

/** The categories a step that makes a field of a field calls so itself. */
const labelsGiven = ({ type, params, outcome }) => new Set(type === 'field.group' ? [...params.groups.map(group => group.label), params.rest] : [outcome.merged]);

/**
 * The mapping for the steps after `step`: the names they give, to the ones
 * here. A step lands under its own names or under others, and what it made
 * is called what it is called here:
 *
 * - an array under another key (`mappingWithArrays`), a field made of another
 *   and the category a merge makes, under another name;
 * - what a rename calls something else, the same where it landed. Where it was
 *   refused, though what it is of is here, that keeps its name, and the steps
 *   after it still mean it.
 *
 * A name a landed step gives is no longer the name of something the dataset
 * held. The same object when nothing changes; null stays null then.
 *
 * @param {object|null} mapping
 * @param {object} step - The recorded step
 * @param {{outcome: unknown}|{refused: true}|null} result - What it did here; null where nothing says
 * @returns {object|null}
 */
export function mappingAfter(mapping, step, result) {
  if (result === null || step.kind !== 'action' || step.status === 'unapplicable') return mapping;
  const landed = 'outcome' in result;
  const recorded = /** @type {{name?: string, merged?: string}|null} */ (step.outcome ?? null);
  const made = /** @type {{name?: string, merged?: string}|null} */ (landed ? result.outcome : null);
  let next = landed ? mappingWithArrays(mapping, step.outcome, made) : mapping;
  /** Put `pairs` in place of the pairs `replaced` picks of a list of names. */
  const put = (of, replaced, pairs) => {
    const list = next?.[of] ?? [];
    if (pairs.length === 0 && !list.some(replaced)) return;
    next = { fields: [], categories: [], genes: [], ...next, [of]: [...list.filter(pair => !replaced(pair)), ...pairs] };
  };
  const pair = (from, to, field = null) => (from === to ? [] : [{ ...(field === null ? {} : { field }), from, to, held: true }]);

  // The columns it computed are its own, not the dataset's of those names.
  const columns = new Set(landed ? (arraysOfOutcome(recorded) ?? []).map(presentedRef).filter(({ slot, modality }) => slot === 'obs' && modality === null).map(({ key }) => key) : []);
  put('fields', each => each.held === true && columns.has(each.from), []);
  put('categories', each => each.held === true && columns.has(each.field), []);

  const rename = renameOf(step);
  if (rename !== null) {
    const { of, field, from, to } = rename;
    const named = name => each => each.from === name && (of !== 'categories' || each.field === field);
    const list = next?.[of] ?? [];
    const array = of === 'fields' ? (next?.arrays ?? []).find(each => pairOf(each, 'obs', null) && each.from === from) : undefined;
    const here = made?.name ?? array?.to ?? list.find(named(from))?.to ?? from;
    // The person's own word for a name stands where the rename did not land.
    const chosen = !landed && list.some(each => named(to)(each) && each.held !== true);
    put(of, each => named(from)(each) || (named(to)(each) && !chosen), chosen ? [] : pair(to, here, field));
    if (array !== undefined) put('arrays', each => each === array, []);
    if (of === 'fields') {
      const moved = (next?.categories ?? []).filter(each => each.field === from).map(each => ({ ...each, field: to }));
      put('categories', each => each.field === from || (each.field === to && each.held === true), moved);
    }
  } else if (step.type === 'field.from-table' && landed) {
    // Its columns are called so here too, whatever the dataset's of those names were called.
    const given = new Set(step.params.columns.map(({ name }) => name));
    put('fields', each => given.has(each.from), []);
    put('categories', each => given.has(each.field), []);
  } else if (step.type === 'field.combine' && typeof recorded?.name === 'string' && typeof made?.name === 'string') {
    const to = recorded.name;
    put('fields', each => each.from === to, pair(to, made.name));
    put('categories', each => each.field === to && each.held === true, []);
  } else if (FIELD_OF_FIELD.has(step.type) && typeof recorded?.name === 'string' && typeof made?.name === 'string') {
    const { key: of, source } = step.params.field;
    const to = recorded.name;
    // A gene's copy is called as a gene; the categories cut from one are a column of the cells.
    put(source === 'var' && step.type !== 'field.cut' ? 'genes' : 'fields', each => each.from === to, pair(to, made.name));
    if (to !== of) {
      const given = labelsGiven(step);
      const alike = (next?.categories ?? []).filter(each => each.field === of && !given.has(each.from)).map(each => ({ ...each, field: to }));
      put('categories', each => each.field === to && each.held === true, alike);
    }
    if (typeof recorded.merged === 'string' && typeof made.merged === 'string') {
      put('categories', each => each.field === to && each.from === recorded.merged, pair(recorded.merged, made.merged, to));
    }
  }
  return next;
}

/**
 * What of an analysis a replay did not put in place, with the step that did
 * where it was recorded: `options` by key, `PAGES` for the pages it compares
 * and `RESULT` for a run's result. `analysis` null: of any analysis, by a
 * change that names no action.
 * @typedef {{analysis: string|null, where: 'panel'|number|null, options: ReadonlyArray<string>|null, step: object}} Unset
 */

const PAGES = 'pages';
const RESULT = 'result';

/** What a step puts in place of an analysis (`Unset`'s, without the step), or null. */
function putInPlace({ type, params }) {
  const analysis = params?.analysis ?? /^analysis\.([a-z-]+)\.set$/.exec(type)?.[1];
  const of = options => ({ analysis, where: params.in ?? 'panel', options });
  if (type === 'analysis.pages.set') return of([PAGES]);
  if (type === 'analysis.run') return of([RESULT]);
  return type.startsWith('analysis.') && type.endsWith('.set') && params.options !== undefined ? of(Object.keys(params.options)) : null;
}

/**
 * What of the analyses is not in place after `step`: what it would have set,
 * where it did not land; less what it set again, where it did. A window opened
 * or copied holds the settings of what it was opened from.
 *
 * @param {ReadonlyArray<Unset>} unset
 * @param {object} step - The recorded step
 * @param {boolean} landed - Whether it applied here, or changed nothing here
 * @returns {ReadonlyArray<Unset>}
 */
export function unsetAfter(unset, step, landed) {
  // Where it was recorded it set nothing either.
  if (step.status === 'unapplicable') return unset;
  if (!isReplayable(step)) {
    if (!step.touches.includes('analysis')) return unset;
    return landed ? [] : [...unset, { analysis: null, where: null, options: null, step }];
  }
  const set = putInPlace(step);
  if (set !== null) {
    const left = unset.flatMap(each => {
      if (each.options === null || each.analysis !== set.analysis || each.where !== set.where) return [each];
      const options = each.options.filter(option => !set.options.includes(option));
      return options.length === 0 ? [] : [{ ...each, options }];
    });
    return landed ? left : [...left, { ...set, step }];
  }
  if (!landed) return unset;
  const { type, params, outcome } = step;
  const from = type === 'analysis.window.copy' ? params.window : type === 'analysis.open' && params.window === true ? 'panel' : null;
  if (from !== null) {
    const opened = unset.filter(each => each.where === from && (params.analysis === undefined || each.analysis === params.analysis));
    return [...unset, ...opened.map(each => ({ ...each, where: outcome?.window ?? null }))];
  }
  if (type !== 'analysis.window.close') return unset;
  // The windows after the one closed are each one number lower.
  return unset.filter(each => each.where !== params.window)
    .map(each => (typeof each.where === 'number' && each.where > params.window ? { ...each, where: each.where - 1 } : each));
}

/**
 * Why a step that computes on an analysis's settings, or shows its result, is
 * not applied here: the first of them not in place (`unsetAfter`); null where
 * all are, and for any other step.
 *
 * @param {ReadonlyArray<Unset>} unset
 * @param {object} step - The recorded step
 * @param {(domain: string) => any} before - The values the step finds here
 * @returns {string|null}
 */
export function unsetFor(unset, step, before) {
  const { type, params } = step;
  const shows = type === 'figure.panel.add' && typeof params?.analysis === 'string';
  if (unset.length === 0 || (type !== 'analysis.run' && !shows)) return null;
  const read = shows ? [{ analysis: params.analysis, where: params.in ?? 'panel' }] : analysesRunOn(params, before);
  const gone = unset.find(each => (each.analysis === null || read.some(of => of.analysis === each.analysis && of.where === each.where))
    && (shows || each.options === null || each.options.some(option => option !== RESULT)));
  if (gone === undefined) return null;
  const from = `step ${idNumber(gone.step.id)}, “${gone.step.label}”`;
  return shows
    ? `The result it shows was not made here (${from}, was not applied), so nothing was added.`
    : `The settings it ran on were not put in place here (${from}, was not applied), so it was not run: set them, then run it.`;
}

/**
 * The key a name missing in a replay is chosen by: the same name missing in
 * several steps (a gene colored by twice) is chosen once.
 * @param {{kind: string, name: string, field: string|null}} missing - `ReplayEntry.missing`
 */
export function missingKey(missing) {
  return `${missing.kind}\u0000${missing.field ?? ''}\u0000${missing.name}`;
}

/**
 * `mapping` with the names chosen in a replay's report ("Use instead") put
 * in: each a recorded name and the name to use here. A name missing in the
 * replay is the one the step gave after the mapping, so a name the mapping
 * already put in is mapped again from the recorded one; a category is
 * named by its field's recorded key, as the mapping names it (`mapParams`).
 *
 * The array pairs of an earlier replay are left out: each replay works them
 * out again as its steps land (`mappingWithArrays`).
 *
 * @param {{fields: object[], categories: object[], genes: object[]}|null} mapping - the replayed history's (`start.mapping`)
 * @param {Array<{missing: {kind: 'field'|'category'|'gene', name: string, field: string|null}, to: string}>} choices
 * @returns {{fields: Array<{from: string, to: string}>, categories: Array<{field: string, from: string, to: string}>,
 *   genes: Array<{from: string, to: string}>}}
 */
export function mappingWith(mapping, choices) {
  const out = {
    fields: [...(mapping?.fields ?? [])],
    categories: [...(mapping?.categories ?? [])],
    genes: [...(mapping?.genes ?? [])],
  };
  const put = (list, entry, same) => {
    const at = list.findIndex(same);
    if (at === -1) list.push(entry); else list[at] = entry;
  };
  for (const { missing, to } of choices) {
    if (typeof to !== 'string' || to === '') continue;
    if (missing.kind === 'category') {
      const field = out.fields.find(entry => entry.to === missing.field)?.from ?? missing.field;
      const from = out.categories.find(entry => entry.field === field && entry.to === missing.name)?.from ?? missing.name;
      put(out.categories, { field, from, to }, entry => entry.field === field && entry.from === from);
    } else {
      const list = missing.kind === 'gene' ? out.genes : out.fields;
      const from = list.find(entry => entry.to === missing.name)?.from ?? missing.name;
      put(list, { from, to }, entry => entry.from === from);
    }
  }
  return out;
}

/**
 * A replay's report in numbers and in one sentence (the State panel's status
 * line, the progress notification's last word). `noted`: the steps applied
 * with something to check, which their notes say.
 *
 * @param {Array<{outcome: string, note?: string|null}>} report
 */
export function summarizeReplay(report) {
  const count = outcome => report.filter(entry => entry.outcome === outcome).length;
  const counts = Object.fromEntries(REPLAY_OUTCOMES.map(outcome => [outcome, count(outcome)]));
  const total = report.length;
  const matched = counts.applied + counts.unchanged;
  const noted = report.filter(entry => entry.outcome === 'applied' && (entry.note ?? null) !== null).length;
  const parts = [];
  if (counts.unmatched > 0) parts.push(`${formatCountOf(counts.unmatched, 'step')} did not match`);
  if (counts.skipped > 0) parts.push(`${formatCountOf(counts.skipped, 'change')} made outside the steps ${counts.skipped === 1 ? 'was' : 'were'} skipped`);
  if (noted > 0) parts.push(`${formatCount(noted)} to check`);
  let text;
  if (counts.stopped > 0) {
    text = `Replay stopped: ${matched} of ${formatCountOf(total, 'step')} applied`;
    if (parts.length > 0) text += `; ${parts.join('; ')}`;
  } else if (total === 0) {
    text = 'Replayed: the history has no steps.';
  } else if (parts.length === 0) {
    text = `Replayed ${formatCountOf(total, 'step')}; every one matched`;
  } else {
    text = `Replayed ${formatCountOf(total, 'step')}: ${matched} applied; ${parts.join('; ')}`;
  }
  if (!text.endsWith('.')) text += '.';
  return { total, ...counts, noted, text, tone: counts.unmatched + counts.stopped + counts.skipped + noted > 0 ? 'warning' : 'success' };
}

