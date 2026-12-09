/**
 * @fileoverview Replaying a recorded history on the dataset shown ("run my
 * workflow on my next sample"): a saved history's branch (a session file, or
 * a saved state of this browser; of this dataset or of another) is applied
 * again by name, in a new tracker whose start says where it comes from
 * (`start.kind 'replay'`, a `Link`, the report and the name mapping kept;
 * `history.js` `replay`). Each step's parameters are brought to this
 * catalog's version first (`upgradeParams`), then the mapping's names put
 * in place of the recorded ones (`mapParams`). A step that does not match
 * here is kept in the new tracker, flagged with the reason, never dropped.
 *
 * A step that makes stored arrays (a column, an embedding, a graph: its
 * outcome's `arrays`) may make them under other keys here than where it was
 * recorded (a key the file here already stores is never replaced). From that
 * step on, the replay's later steps name what this replay made, never the
 * file's array of the recorded name: the mapping the replay applies gains
 * `arrays: [{slot, modality?, from, to}]` as its steps land (`mappingWithArrays`). The
 * pairs hold for the steps after the one that made them and are worked out
 * again by every replay, so they are no part of the mapping a tracker keeps
 * or a person gives.
 *
 * Pure (importable in Node): a saved history's plan, the name mapping, the
 * step a parameter names in the replay, how a report is said, and where a
 * replayed tracker comes from. An action is applied again by its parameters;
 * a squashed step or a change made outside the actions names no action, so
 * on the dataset it was recorded on its values are put back (a step of the
 * same kind), and on another it is flagged, never dropped.
 *
 * @module app/history/replay
 */

import { assembleHistory } from '../session/history-file.js';
import { HISTORY_ID_PATTERNS, nameKey, OUTSIDE_CHANGE_TYPE, REPLAY_OUTCOMES } from './model.js';
import { formatCountOf } from '../../utils/format-units.js';
import { awaitWithSignal } from '../../utils/abort.js';
import { namesMapped } from '../actions/param-names.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { arraysMadeBy } from '../compute/computed-value.js';

/**
 * The plan of a replay from a saved history (`history.snapshot()`'s shape, a
 * model `History`): the steps on the path from a tracker's root to a
 * branch's tip (the tracker shown and its main branch unless named; the root,
 * which records no action, left out), the `Link` the new tracker keeps, and
 * its default name.
 *
 * @param {{activeTracker: string, trackers: object[]}} saved
 * @param {{tracker?: string|null, branch?: string|null, saved?: string|null, file?: string|null}} [choice]
 * @returns {{steps: object[], from: object, name: string}}
 */
export function replayPlanOf(saved, { tracker: trackerRef = null, branch: branchRef = null, saved: savedId = null, file = null } = {}) {
  const trackers = saved?.trackers ?? [];
  const tracker = trackerRef === null
    ? trackers.find(record => record.id === saved.activeTracker)
    : trackers.find(record => record.id === trackerRef || nameKey(record.name) === nameKey(trackerRef));
  if (tracker === undefined) {
    if (trackerRef === null) throw new RangeError('This history names an active tracker it does not hold, so it cannot be replayed.');
    throw new RangeError(`This history has no tracker "${trackerRef}"; its trackers are ${trackers.map(record => `"${record.name}"`).join(', ')}.`);
  }
  const branches = tracker.branches ?? [];
  const branch = branchRef === null
    ? branches.find(record => record.id === tracker.mainBranch)
    : branches.find(record => record.id === branchRef || nameKey(record.name) === nameKey(branchRef));
  if (branch === undefined) {
    if (branchRef === null) throw new RangeError('This history names a main branch it does not hold, so it cannot be replayed.');
    throw new RangeError(`The tracker "${tracker.name}" has no branch "${branchRef}"; its branches are ${branches.map(record => `"${record.name}"`).join(', ')}.`);
  }
  const byId = new Map(tracker.steps.map(step => [step.id, step]));
  const path = [];
  const seen = new Set();
  for (let id = branch.tip; id !== null; id = byId.get(id).parent) {
    if (!byId.has(id) || seen.has(id)) throw new RangeError('This history\'s steps do not lead from its first step to its branch\'s tip, so it cannot be replayed.');
    seen.add(id);
    path.push(byId.get(id));
  }
  path.reverse();
  if (path[0].id !== tracker.rootId) throw new RangeError('This history\'s steps do not lead from its first step to its branch\'s tip, so it cannot be replayed.');
  const dataset = { id: tracker.dataset?.id ?? null, name: tracker.dataset?.name ?? null };
  const fromName = dataset.name ?? dataset.id;
  return {
    steps: path.slice(1),
    from: {
      dataset,
      tracker: { id: tracker.id, name: tracker.name },
      branch: { id: branch.id, name: branch.name },
      step: branch.tip,
      file,
      saved: savedId,
    },
    name: fromName === null ? `Replay of ${tracker.name}` : `Replay of ${fromName}`,
  };
}

/**
 * Read a saved history whole, every chunk or record checked, and give its
 * plan (`replayPlanOf`) with what wrote it (`stamps`, null when the source
 * says nothing: `history.replay` flags the steps it recorded with an action
 * this catalogue cannot replay as recorded). Its values are read to be
 * checked and then dropped.
 *
 * @param {{readEager: () => Promise<{history: object}>, readRest: () => Promise<unknown>,
 *   cancel: (reason: unknown) => Promise<void>, stamps?: {app: object, actions: object[]|null}}} source - `SavedHistorySource`
 * @param {{signal?: AbortSignal|null, tracker?: string|null, branch?: string|null, saved?: string|null, file?: string|null}} [options]
 */
export async function readReplayPlan(source, { signal = null, ...choice } = {}) {
  try {
    // A read changes nothing: a Stop ends it at once, wherever it is (the source is canceled below).
    const eager = await awaitWithSignal(source.readEager(), signal);
    const rest = await awaitWithSignal(source.readRest(), signal);
    // Parameters that name arrays only the rest holds come with it (`history-file.js` `assembleHistory`).
    // What wrote it goes with the plan: the steps it recorded with an action this catalogue cannot replay are flagged.
    return { ...replayPlanOf(assembleHistory(eager, rest).history, choice), stamps: source.stamps ?? null };
  } catch (error) {
    await Promise.resolve(source.cancel?.(error)).catch(() => {});
    throw error;
  }
}

/**
 * The parameters of an action that name a step of the history (`history.step.revert`'s
 * `step`): in a replay each names the step the replay made of it (`stepParamsIn`).
 */
function stepParamsOf(definition) {
  const out = [];
  for (const [key, schema] of Object.entries(definition.params?.properties ?? {})) {
    if (schema?.type === 'string' && schema.pattern === HISTORY_ID_PATTERNS.step.source) out.push(key);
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
  let out = params;
  for (const key of stepParamsOf(definition)) {
    const id = params[key];
    if (typeof id !== 'string') continue;
    if (made.has(id)) out = { ...out, [key]: made.get(id) };
    else if (!kept(id)) return { missing: id };
  }
  return { params: out };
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
 * only on the dataset it was recorded on: another dataset lists its cells in
 * its own order, so a position there is another cell, even with the same
 * number of cells (`history.js` `replaySteps`).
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
 * An action's parameters as a replay on another dataset applies them, for
 * each one cell they name (a root, beside the category it is in):
 *
 * - by its original position (`x-cell`): left out (null). Another dataset
 *   lists its cells in its own order, so the position names another cell
 *   there;
 * - by its obs name: kept where an open cell of the dataset shown has that
 *   name (`cellsNamed`, the lookup a run makes of it), else left out.
 *
 * The step itself stays portable, unlike one naming a list of cells
 * (`namesCells`), since the parameter's null has a meaning there (a root:
 * the earliest cell of its category, which travels beside it and is mapped
 * as any category). On the dataset it was recorded on the cell is kept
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
  let named = NAMES_ONE_CELL.get(definition);
  if (named === undefined) {
    named = holdsOneCell(definition.params);
    NAMES_ONE_CELL.set(definition, named);
  }
  if (!named) return { params, cleared: [] };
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

/**
 * What a replay's report says of a step applied on another dataset without
 * the cells it named (`withoutCellsElsewhere`): which parameters, how each
 * named its cell, and why it is left out.
 *
 * @param {Array<{path: string, by: 'position'|'name'}>} cleared
 * @param {string|null} datasetName - The dataset the step was recorded on
 */
export function cellsLeftOutNote(cleared, datasetName) {
  const where = datasetName === null ? 'the dataset it was recorded on' : `"${datasetName}"`;
  const listed = paths => (paths.length === 1 ? paths[0] : `${paths.slice(0, -1).join(', ')} and ${paths.at(-1)}`);
  const why = { position: 'by its position, which is another cell here', name: 'by its name, which no open cell has here' };
  const sentences = [];
  for (const by of /** @type {const} */ (['position', 'name'])) {
    const paths = cleared.filter(cell => cell.by === by).map(cell => cell.path);
    if (paths.length === 0) continue;
    sentences.push(`${listed(paths)} named a cell of ${where} ${why[by]}, so it was applied without ${paths.length === 1 ? 'it' : 'them'} (null).`);
  }
  return sentences.join(' ');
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
 * `params` with the mapping's names in place of the recorded ones: an obs
 * field's key (`fields`), a gene's (`genes`), each category label of a
 * field (`categories`, by the field's recorded key), and the key of a stored
 * array an earlier step of the replay made under another key (`arrays`, by
 * its slot), wherever the action's parameter schema names them. Nothing
 * else changes.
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
 *   genes?: Array<{from: string, to: string}>, arrays?: Array<{slot: string, modality?: string, from: string, to: string}>}} mapping
 */
export function mapParams(definition, params, mapping) {
  const fields = mapping?.fields ?? [];
  const genes = mapping?.genes ?? [];
  const categories = mapping?.categories ?? [];
  const arrays = mapping?.arrays ?? [];
  if (fields.length + genes.length + categories.length + arrays.length === 0) return params;
  return namesMapped(definition, params, {
    mapGene: key => lookup(genes, key),
    mapCategory: (field, label) => (field === null ? label : categories.find(entry => entry.field === field && entry.from === label)?.to ?? label),
    mapArray: (slot, key, modality = null) => arrays.find(entry => pairOf(entry, slot, modality ?? null) && entry.from === key)?.to
      ?? (slot === 'obs' && (modality ?? null) === null ? lookup(fields, key) : null),
  });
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
 * @param {{fields: object[], categories: object[], genes: object[]}|null} mapping - the replayed tracker's (`start.mapping`)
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
 * line, the progress notification's last word).
 *
 * @param {Array<{outcome: string}>} report
 */
export function summarizeReplay(report) {
  const count = outcome => report.filter(entry => entry.outcome === outcome).length;
  const counts = Object.fromEntries(REPLAY_OUTCOMES.map(outcome => [outcome, count(outcome)]));
  const total = report.length;
  const matched = counts.applied + counts.unchanged;
  const parts = [];
  if (counts.unmatched > 0) parts.push(`${formatCountOf(counts.unmatched, 'step')} did not match`);
  if (counts.skipped > 0) parts.push(`${formatCountOf(counts.skipped, 'change')} made outside the steps ${counts.skipped === 1 ? 'was' : 'were'} skipped`);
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
  return { total, ...counts, text, tone: counts.unmatched + counts.stopped + counts.skipped > 0 ? 'warning' : 'success' };
}

