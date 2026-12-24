/**
 * The apply plan of "Save AnnData with this state…"
 * (`app/history/exports/anndata-copy.js`) against the shared expected plan
 * cellucid-python and cellucid-r compare with too
 * (`history-golden.expected.json` `apply.sequence`): the golden history's
 * head, the head again, its bookmark and another branch's tip, applied one
 * after another to the same dataset, row for row; the provenance the first
 * records; and the changes a copy writes for them (the columns' values, the
 * renames in place, `uns['cellucid']`), applied here as the copy places
 * them (`data/anndata/write/copy.js`: a change of a column's name in its
 * place, one of the same name replaced in place, a new one after the rest),
 * so each plan is made against what the one before it wrote; the computed
 * results of the golden's branch of computations among them (each element
 * the file carries written, the one that travels as its recipe not, a
 * computed column relabeled as a stored one is, the record of what was
 * written), and what a computed element is written over. Then the
 * cases the golden does not hold: a subsample's unknown cells, a name a
 * file cannot hold, a dataset's own column never replaced, a gene set's
 * column replaced in place, kept when it is the dataset's own, on the gene
 * axis the step's mapping reads (`raw.var` for `raw.X`: the golden's "Raw
 * genes" branch, `apply.raw`), absent when the mapping reads no expression
 * matrix, and the step's expression values recorded in the provenance
 * (never applied). Then the computed elements the golden
 * does not hold (a key held in another letter case, an element written only
 * with a latent that is not applied, a modality's element, a gene-axis
 * element's cells), and Marker genes results written as scanpy keeps them
 * (`uns['rank_genes_groups']`: its values, its numbering past keys the
 * object holds, written once, replaced only with overwrite; what is left
 * out and why).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ownLabelsHeld, readOwn } from '../assets/js/app/compute/own-fields.js';
import {
  COMPUTED_COLUMN_NAMES_PATH, COMPUTED_FOLDED_ROW_PATH, HISTORY_GOLDEN_EXPECTED_PATH, HISTORY_GOLDEN_MUDATA_EXPECTED_PATH, HISTORY_GOLDEN_MUDATA_SESSION_PATH, HISTORY_GOLDEN_NAMES_EXPECTED_PATH,
  HISTORY_GOLDEN_NAMES_SESSION_PATH, goldenSession,
} from '../scripts/generate-history-golden.mjs';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import { pathTo, valuesAt } from '../assets/js/app/history/tree.js';
import {
  COLORS_NOTE, COMPUTED_KEY, COPY_NOTES, GENE_SETS_UNS_ONLY_NOTE, HISTORY_APPLIED_KEY, PRESENTATION_NOTE, RECIPE_ONLY_NOTES, REMOVED_IN_PLACE_NOTE,
  REPLACED_IN_PLACE_NOTE, chooseStep, computedApplied, geneSetColumns, historyApplied, inPlaceSummary, planAnnDataCopy, unwritableName,
} from '../assets/js/app/history/exports/anndata-copy.js';
import { requireElementKey } from '../assets/js/data/anndata/write/names.js';
import { GENE_SET_PREFIX } from '../assets/js/data/anndata/reserved-names.js';
import {
  ANALYSES_KEY, ANALYSIS_NOTE, analysesApplied,
} from '../assets/js/app/history/exports/anndata-copy.js';
import { leftOutResultOf } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { geneIdentities } from '../assets/js/app/analysis/shared/gene-sets.js';
import { goldenCodeOf } from './helpers/golden-code.mjs';
import { analysesValue, f32, f64, markersEnvelope as markersOf } from './helpers/markers-envelope.mjs';
import { requireUnsValue } from '../assets/js/data/anndata/write/changes.js';
import { sayFailure } from '../assets/js/utils/errors.js';
import { COMPUTE_AGAIN, pagaAligned } from '../assets/js/data/anndata/paga-record.js';
import { columnNamesWithin, renamedGrouping } from '../assets/js/data/anndata/grouping-names.js';
import { elementPath, modalityKey } from '../assets/js/data/anndata/element-slots.js';
import { elementKey } from '../assets/js/app/compute/computed-value.js';
import { elementOfKey } from '../assets/js/data/anndata/cellucid-records.js';
import { movedGroupingKey } from '../assets/js/data/anndata/structure-homes.js';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { enrichmentEnvelopeOf, enrichmentOptionsOf, libraryFixture } from './helpers/golden-enrichment.mjs';
import { resultCode } from '../assets/js/data/kept/result-code.js';

const expected = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));

/**
 * The golden dataset as a copy target, its obs columns as a copy holds them;
 * `var` and `rawVar` its var and raw.var columns by name, `geneNames` the
 * genes of the axis the step's mapping reads (var's; raw's for `apply.raw`).
 */
function goldenTarget({ known = null } = {}) {
  const { dataset } = expected;
  const columns = new Map(Object.entries(dataset.obs).map(([name, { categories, codes }]) => [
    name, { kind: 'categorical', categories: [...categories], codes: Int8Array.from(codes), ordered: false },
  ]));
  return {
    nObs: dataset.n_obs,
    order: [...columns.keys()],
    columns,
    cellucid: null,
    // Root uns keys other than cellucid (a column's colors, `<column>_colors`), as stored.
    uns: new Map(),
    var: new Map(),
    rawVar: new Map(),
    // The arrays it stores beside its columns, as slot/key (a computed element is written among them).
    elements: new Set(Object.keys(dataset.obsm).map(key => `obsm/${key}`)),
    known,
    geneNames: [...dataset.var_names],
  };
}

/** The frames of a target's gene axes, by the slot a copy's `varAxis` names. */
const geneFrameOf = (state, slot) => (slot === 'raw.var' ? state.rawVar : state.var);

/**
 * A computed element of the golden as the result `computed` mounts under
 * `name` holds it: the one an apply with overwrite replaced later
 * (`computed.replaced`) or took off the object (`computed.removed`), or what
 * every tip applied in order leaves.
 */
function elementOf(name, computed = null) {
  const result = computed?.results.find(each => each.elements.some(element => `${element.slot}/${element.key}` === name));
  return expected.computed.replaced[result?.id]?.[name] ?? expected.computed.removed[result?.id]?.[name] ?? expected.computed.elements[name];
}

/**
 * A computed obs column of the golden over every cell, as a reader presents
 * it on the dataset's rows: a categorical, numbers (none as NaN), or a
 * nullable column (a masked cell under its mask). `computed`: the step's
 * value, whose result under the key it is.
 */
function computedColumnOf(key, computed = null) {
  const element = elementOf(`obs/${key}`, computed);
  if (element.categories !== undefined) return { kind: 'categorical', categories: [...element.categories], codes: Int8Array.from(element.codes), ordered: false };
  if (element.encoding !== undefined) {
    const mask = Uint8Array.from(element.values, value => (value === null ? 1 : 0));
    const values = element.encoding === 'nullable-boolean' ? Uint8Array.from(element.values, Boolean) : Int32Array.from(element.values, value => value ?? 0);
    return { kind: element.encoding, values, mask };
  }
  return { kind: 'numbers', values: Float64Array.from(element.values, value => value ?? Number.NaN) };
}

/** The code behind the values a golden's file carries of the result `id`, or null when it carries its recipe only. */
const heldCode = (results, id) => {
  const held = results.find(result => result.id === id);
  return held.carried ? held.code : null;
};

/**
 * A modality's own columns of `state`, by the names the page shows them, each
 * with its home: the elements `<modality>:obs/<key>`, their values among
 * `state.columns` under `<modality>:<key>`.
 */
const modalityColumnsOf = state => [...state.elements ?? []].map(elementOfKey)
  .filter(({ slot, modality }) => slot === 'obs' && modality !== null).map(({ key, modality }) => ({ name: modalityKey(modality, key), key, modality }));

/** The `CopyTarget` the planner reads, over the dataset `state`, at a step that mounts `computed`. */
function copyTarget(state, computed = null) {
  return {
    nObs: state.nObs,
    modalities: state.modalities ?? null,
    obsColumns: [...state.order, ...modalityColumnsOf(state).map(({ name }) => name)],
    column: async name => state.columns.get(name) ?? null,
    // As `copy-target.js` reads them: text colors, a modality's column's in its uns, null for none or another form.
    colors: async name => {
      const home = modalityColumnsOf(state).find(column => column.name === name);
      const own = home === undefined ? null : state.modalityUns?.[home.modality]?.get(`${home.key}_colors`);
      const held = own ?? state.uns.get(`${name}_colors`);
      return Array.isArray(held) && held.every(color => typeof color === 'string') ? [...held] : null;
    },
    cellucid: state.cellucid,
    // What earlier saves into the folder wrote, each with its element's own mark (`copy-target.js`).
    inPlace: state.inPlace ?? [],
    known: state.known,
    keysOf: ({ slot, modality }) => {
      if (slot === 'obs' && modality === null) return [...state.order];
      if (slot === 'uns' && modality === null) return [...state.uns.keys()];
      const at = modality === null ? `${slot}/` : `${modality}:${slot}/`;
      const elements = [...state.elements].filter(name => name.startsWith(at)).map(name => name.slice(at.length));
      if (slot === 'uns') elements.push(...state.modalityUns?.[modality]?.keys() ?? []);
      // A gene frame's columns: the computed ones written into it, and the gene sets' columns.
      return (slot === 'var' || slot === 'raw.var') && modality === null ? [...elements, ...geneFrameOf(state, slot).keys()] : elements;
    },
    columnsOf: element => state.tables?.get(elementPath(element)) ?? null,
    analysisRecord: async key => state.uns.get(key) ?? null,
    geneIdOf: () => name => name,
    // The values of a computed result are at hand when the golden file carries them.
    carried: ({ id }) => heldCode(expected.computed.results, id),
    computedColumn: async ({ key }) => computedColumnOf(key, computed),
    geneNames: state.geneNames,
  };
}

/**
 * Apply a copy's changes to `state` as the copy places them (`copy.js`
 * `copyFrame`), after the computed elements it writes (`written`: the
 * reader presents them as the file's own: a column after the stored ones).
 * The records that name a column name it as `changes.groupingNames` says and
 * its categories as `changes.groupingCategories` does, and one keyed by its
 * column moves, as `copy.js` `copyUns` writes them (which
 * `anndata-copy-contract.test.mjs` holds to the golden's chains). A change of
 * a modality's own column (`modality`) is made to the column of that
 * modality, and its colors are placed in the modality's `uns`.
 */
function applyChanges(state, changes, written = [], computed = null) {
  for (const { slot, key } of written) {
    if (slot === 'obs') {
      if (!state.order.includes(key)) state.order.push(key);
      state.columns.set(key, computedColumnOf(key, computed));
    } else if (slot === 'uns') state.uns.set(key, elementOf(`uns/${key}`, computed).value);
    else state.elements.add(`${slot}/${key}`);
  }
  for (const { modality, name, from = name, column } of changes.obs.filter(change => (change.modality ?? null) !== null)) {
    const held = state.columns.get(modalityKey(modality, from));
    state.elements.delete(`${modality}:obs/${from}`);
    state.columns.delete(modalityKey(modality, from));
    state.elements.add(`${modality}:obs/${name}`);
    state.columns.set(modalityKey(modality, name), column ?? held);
  }
  for (const [modality, values] of Object.entries(changes.modalityUns ?? {})) {
    const own = (state.modalityUns ??= {})[modality] ??= new Map();
    for (const [key, value] of Object.entries(values)) {
      if (value === null) {
        own.delete(key);
        state.elements.delete(`${modality}:uns/${key}`);
      } else own.set(key, value);
    }
  }
  const obs = changes.obs.filter(change => (change.modality ?? null) === null);
  const renamedFrom = new Map(obs.filter(change => change.from !== undefined).map(change => [change.from, change]));
  const byName = new Map(obs.filter(change => change.from === undefined).map(change => [change.name, change]));
  const order = [];
  const columns = new Map();
  for (const name of state.order) {
    const renamed = renamedFrom.get(name);
    if (renamed !== undefined) {
      order.push(renamed.name);
      columns.set(renamed.name, renamed.column ?? state.columns.get(name));
    } else {
      order.push(name);
      columns.set(name, byName.get(name)?.column ?? state.columns.get(name));
      byName.delete(name);
    }
  }
  for (const [name, change] of byName) {
    order.push(name);
    columns.set(name, change.column);
  }
  for (const { name } of modalityColumnsOf(state)) columns.set(name, state.columns.get(name));
  state.order = order;
  state.columns = columns;
  const names = new Map(Object.entries(changes.groupingNames ?? {}));
  // A record of a modality keyed by its column moves with it.
  for (const element of [...state.elements ?? []].map(elementOfKey).filter(({ slot, modality }) => slot === 'uns' && modality !== null)) {
    const to = movedGroupingKey(element.key, columnNamesWithin(names, element.modality));
    if (to === null) continue;
    state.elements.delete(elementKey(element));
    state.elements.add(elementKey({ ...element, key: to }));
  }
  const { held = {}, written: brought = {} } = changes.groupingCategories ?? {};
  const uns = new Map();
  for (const [key, value] of state.uns) {
    if (Object.hasOwn(changes.uns ?? {}, key)) continue;
    const to = movedGroupingKey(key, names) ?? key;
    if (to === key && uns.has(key)) continue;
    uns.set(to, renamedGrouping(value, { columns: names, categoriesOf: column => (brought[`uns/${key}`] ?? held)[column] ?? null }));
  }
  state.uns = uns;
  // The gene-set columns, on the frame of the gene axis the copy names (`varAxis`: `var`, or `raw` for raw.var).
  for (const change of changes.var) geneFrameOf(state, changes.varAxis === 'raw' ? 'raw.var' : 'var').set(change.name, change.column);
  for (const [key, value] of Object.entries(changes.uns ?? {})) {
    if (value === null) state.uns.delete(key);
    else state.uns.set(key, value);
  }
  if (changes.cellucid !== undefined) state.cellucid = { ...(state.cellucid ?? {}), ...changes.cellucid };
}

/** The names golden's histories, as its file holds them, and a domain's value at a step. */
async function openedNames() {
  const file = await openHistoryFile(new Blob([readFileSync(HISTORY_GOLDEN_NAMES_SESSION_PATH)]), { signal: null, onProgress: null });
  const { history, values } = await file.readEager();
  const rest = await file.readRest();
  const every = new Map([...values, ...rest.values]);
  return { ...history, valueOf: (choice, domain) => every.get(valuesAt(choice.live, choice.step)[domain]) };
}

async function golden() {
  const session = await goldenSession();
  const valueOf = (choice, domain) => session.values.get(valuesAt(choice.live, choice.step)[domain]);
  return { session, valueOf };
}

const plain = value => JSON.parse(JSON.stringify(value));

/**
 * The colors a copy writes (`<column>_colors`): its `uns` changes without the
 * Marker genes records the golden head's result writes beside them
 * (`uns['rank_genes_groups']`, held by the tests of that record below).
 */
const colorsIn = uns => Object.fromEntries(Object.entries(uns ?? {}).filter(([key]) => !/^rank_genes_groups(_\d+)?$/.test(key)));

test('the golden apply sequence: every plan row for row, one after another on the same dataset', async () => {
  const { session, valueOf } = await golden();
  const state = goldenTarget();
  const provenances = [];
  for (const entry of expected.apply.sequence) {
    const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
    assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect, `${entry.name}: the step chosen`);
    const made = await planAnnDataCopy({
      choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state, valueOf(choice, 'computed')),
      sessionSha256: expected.sha256, version: '0.9.7', appliedAt: '2026-11-05T10:00:00.000Z', overwrite: entry.overwrite,
    });
    assert.deepEqual(plain(made.plan.rows), entry.rows, `${entry.name}: the rows`);
    assert.deepEqual(made.plan.requires, entry.requires, `${entry.name}: what the step requires`);
    assert.equal(made.provenance !== null, entry.applied, `${entry.name}: applied`);
    assert.equal(made.changes.varAxis ?? null, entry.var_axis, `${entry.name}: the gene axis of the gene sets' columns`);
    assert.deepEqual(made.changes.var.map(change => ({ name: change.name, values: [...change.column.values].map(Boolean) })), entry.var_columns, `${entry.name}: the var columns`);
    if (made.provenance !== null) provenances.push(made.provenance);
    applyChanges(state, made.changes, made.computed.written, valueOf(choice, 'computed'));
  }
  // The first apply records what the expected provenance holds, and the web's own stamp.
  const [first] = provenances;
  for (const [key, value] of Object.entries(expected.apply.provenance)) assert.deepEqual(first[key], value, `provenance.${key}`);
  assert.equal(first.package, 'web');
  assert.equal(first.cellucid_version, '0.9.7');
  assert.equal(first.applied_at, '2026-11-05T10:00:00.000Z');
  // history_applied holds every apply that wrote, oldest first, as the packages read it.
  assert.deepEqual(historyApplied(state.cellucid), provenances);
  assert.equal(state.cellucid[HISTORY_APPLIED_KEY], JSON.stringify(provenances));
  // The computed results written are recorded, each with its recipe and the elements of it the dataset holds; what
  // the cut's apply took off the object (the dendrogram of the groups it refined) is gone, from the record too.
  assert.deepEqual(computedApplied(state.cellucid), expected.computed.record);
  const removedNames = Object.values(expected.computed.removed).flatMap(Object.keys);
  assert.deepEqual(removedNames, ['uns/dendrogram_leiden_R']);
  for (const name of removedNames) assert.ok(!state.uns.has(name.slice('uns/'.length)), name);
  // The first clustering was relabeled as the step says: its first cluster renamed in place.
  assert.deepEqual(state.columns.get('leiden_2').categories.slice(0, 2), ['T-like', '1']);
  assert.deepEqual([...state.columns.get('leiden_2').codes], expected.computed.elements['obs/leiden_2'].codes);
  // Each Marker genes result written as scanpy keeps it, with the shared record's values, and listed as Cellucid's.
  const listed = value => JSON.parse(JSON.stringify(value, (_, item) => (ArrayBuffer.isView(item) ? Array.from(item, each => (Number.isNaN(each) ? null : each)) : item)));
  for (const [key, record] of Object.entries(expected.apply.analyses)) assert.deepEqual(listed(state.uns.get(key)), record, `uns['${key}']`);
  assert.deepEqual(analysesApplied(state.cellucid), expected.apply.analyses_applied);
});

test('the golden chains: on a fresh object, each tip\'s computed and renamed-column rows one after another, and the record of computed results the last apply leaves', async () => {
  const { session, valueOf } = await golden();
  assert.deepEqual(expected.apply.chains.map(chain => chain.name), ['held', 'renamed', 'followed']);
  for (const chain of expected.apply.chains) {
    const state = goldenTarget();
    // The object's own records (what the copy renames is the writer's: `anndata-copy-contract.test.mjs`).
    if (chain.seed !== null) state.cellucid = structuredClone(chain.seed);
    for (const [key, value] of Object.entries(chain.seed_uns ?? {})) state.uns.set(key, structuredClone(value));
    for (const entry of chain.steps) {
      const where = `${chain.name}, ${entry.name}`;
      const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
      assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect, `${where}: the step chosen`);
      const made = await planAnnDataCopy({
        choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state, valueOf(choice, 'computed')),
        sessionSha256: expected.sha256, version: '0.9.7', appliedAt: '2026-11-05T10:00:00.000Z', overwrite: false,
      });
      assert.deepEqual(plain(made.plan.rows).filter(row => row.kind === 'computed' || row.kind === 'column-renamed'), entry.rows, `${where}: the rows`);
      assert.equal(made.provenance !== null, entry.applied, `${where}: applied`);
      applyChanges(state, made.changes, made.computed.written, valueOf(choice, 'computed'));
    }
    assert.deepEqual(computedApplied(state.cellucid), chain.computed, `${chain.name}: the record of computed results`);
    // The records that name a column name it as the object holds it; one keyed by a column is under its new key.
    for (const [key, members] of Object.entries(chain.uns)) {
      assert.ok(state.uns.has(key), `${chain.name}: uns['${key}']`);
      for (const [path, value] of Object.entries(members)) {
        const held = path === '' ? state.uns.get(key) : path.split('/').reduce((at, member) => at?.[member], state.uns.get(key));
        assert.deepEqual(ArrayBuffer.isView(held) ? Array.from(held) : held, value, `${chain.name}: uns['${key}'] ${path}`);
      }
    }
    for (const key of chain.uns_absent) assert.ok(!state.uns.has(key), `${chain.name}: no uns['${key}']`);
  }
});

test('the names golden: steps applied one after another to an object that holds the names of the applies before, each name read as the history means it', async () => {
  const names = JSON.parse(readFileSync(HISTORY_GOLDEN_NAMES_EXPECTED_PATH, 'utf8'));
  const { histories, activeHistory, valueOf } = await openedNames();
  for (const chain of names.chains) {
    const state = goldenTarget();
    for (const [index, entry] of chain.steps.entries()) {
      const where = `${chain.name}, ${index + 1}: ${entry.step}`;
      const choice = chooseStep(histories, { activeHistory, history: entry.history, step: entry.step });
      const made = await planAnnDataCopy({
        choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: names.sha256, version: '0.9.7', appliedAt: '2026-12-22T10:00:00.000Z',
      });
      const { rows, obs } = entry.open ?? entry;
      assert.deepEqual(plain(made.plan.rows).filter(row => row.kind !== 'presentation'), rows, where);
      assert.equal(made.provenance !== null, rows.some(row => row.status === 'write'), `${where}: applied`);
      applyChanges(state, made.changes);
      for (const [name, { was, categories }] of Object.entries(obs)) {
        const { codes } = expected.dataset.obs[was];
        const { categories: held, codes: now } = state.columns.get(name);
        assert.deepEqual(held, [...new Set(categories)], `${where}: ${name}`);
        assert.deepEqual([...now].map(code => held[code]), codes.map(code => categories[code]), `${where}: the cells of ${name}`);
      }
      assert.equal(state.order.length, Object.keys(expected.dataset.obs).length, `${where}: no column more`);
    }
  }
});

test('the with rule: the tip that prepares the counts, on a dataset that holds an obsm[\'X_pca\'] of its own, writes neither that latent space nor its loadings and record', async () => {
  const { session, valueOf } = await golden();
  const entry = expected.apply.with;
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
  assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect);
  const state = goldenTarget();
  for (const [slot, keys] of Object.entries(entry.holds)) for (const key of keys) state.elements.add(`${slot}/${key}`);
  const made = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
  assert.deepEqual(plain(made.plan.rows), entry.rows);
  assert.deepEqual(made.plan.requires, entry.requires);
  assert.equal(made.provenance !== null, entry.applied);
  assert.equal(made.changes.varAxis, entry.var_axis);
  assert.deepEqual(made.changes.var.map(change => ({ name: change.name, values: [...change.column.values].map(Boolean) })), entry.var_columns);
  // What is not applied is left out of the copy, as each row says.
  const left = entry.rows.filter(row => row.kind === 'computed' && row.status === 'not-applied').map(row => row.name);
  assert.deepEqual(made.computed.left.map(({ slot, key }) => `${slot}/${key}`), left);
});

test('the follows rule and the eigenvalues\' with rule, on the golden: each case\'s computed rows on a fresh dataset, as the packages plan them', async () => {
  const { session, valueOf } = await golden();
  assert.ok(expected.apply.follows.length > 0);
  for (const entry of expected.apply.follows) {
    const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
    assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect, `${entry.name}: the step chosen`);
    const state = goldenTarget();
    // What the dataset holds of its own: an obs column (its stored clustering's values under the key), an array.
    for (const [slot, keys] of Object.entries(entry.holds ?? {})) {
      for (const key of keys) {
        if (slot !== 'obs') {
          state.elements.add(`${slot}/${key}`);
          continue;
        }
        state.order.push(key);
        state.columns.set(key, { ...state.columns.get('leiden') });
      }
    }
    const made = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
    assert.deepEqual(plain(made.plan.rows).filter(row => row.kind === 'computed'), entry.rows, `${entry.name}: the computed rows`);
    // What is not applied is left out of the copy, as each row says.
    assert.deepEqual(made.computed.left.map(({ slot, key }) => `${slot}/${key}`), entry.rows.filter(row => row.status === 'not-applied').map(row => row.name), entry.name);
  }
});

test('what follows a gene: a cut, the cut merged, a range of the gene and a category of the cut are written with the cells they hold', async () => {
  const { session, valueOf } = await golden();
  const entry = expected.apply.ranges;
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
  assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect);
  const state = goldenTarget();
  const made = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
  assert.deepEqual(plain(made.plan.rows), entry.rows);
  assert.deepEqual(made.plan.requires, entry.requires);
  assert.equal(made.provenance !== null, entry.applied);
  assert.equal(made.changes.varAxis ?? null, entry.var_axis);
  applyChanges(state, made.changes);
  for (const [name, { categories, codes }] of Object.entries(entry.obs)) {
    assert.deepEqual([...state.columns.get(name).categories], categories, name);
    assert.deepEqual([...state.columns.get(name).codes], codes, name);
  }
  for (const [name, cells] of Object.entries(entry.highlights)) {
    assert.deepEqual([...state.columns.get(name).values].flatMap((held, cell) => (held ? [cell] : [])), cells, name);
  }
});

test('the raw rule: a step whose data mapping reads the raw matrix marks its gene sets on raw.var, a gene var lacks too, and nothing again once written', async () => {
  const { session, valueOf } = await golden();
  const entry = expected.apply.raw;
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
  assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect);
  assert.equal(valueOf(choice, 'mapping').expression, 'raw');
  // The dataset with its raw matrix: the gene names the viewer lists are raw's, one a row of raw.var.
  const state = goldenTarget();
  state.geneNames = [...expected.dataset.raw.var_names];
  const plan = () => planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
  const made = await plan();
  assert.deepEqual(plain(made.plan.rows), entry.rows);
  assert.deepEqual(made.plan.requires, entry.requires);
  assert.equal(made.provenance !== null, entry.applied);
  assert.equal(made.changes.varAxis, entry.var_axis);
  assert.deepEqual(made.changes.var.map(change => ({ name: change.name, values: [...change.column.values].map(Boolean) })), entry.var_columns);
  assert.deepEqual(made.leftOut, []);
  applyChanges(state, made.changes);
  assert.deepEqual([...state.var.keys()], [], 'var keeps its columns as stored');
  assert.deepEqual([...state.rawVar.keys()], entry.var_columns.map(column => column.name));
  // Applied again: the set is there, its column too; a raw.var column of that name beside no applied set is the dataset's own.
  const again = await plan();
  assert.equal(again.plan.rows.find(row => row.kind === 'gene-set').status, 'unchanged');
  assert.deepEqual(again.changes.var, []);
  const own = goldenTarget();
  own.geneNames = [...expected.dataset.raw.var_names];
  own.rawVar.set(entry.var_columns[0].name, { kind: 'booleans', values: new Uint8Array(own.geneNames.length) });
  const kept = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(own), sessionSha256: expected.sha256, version: '0.9.7' });
  assert.deepEqual(kept.changes.var, []);
  assert.deepEqual(kept.leftOut, [`The gene set "Raw markers" has no raw.var column: the raw.var column "${entry.var_columns[0].name}" is the dataset's own.`]);
});

/** The MuData golden, its session read, and a target over the main golden's dataset holding its modalities' columns. */
async function mudataGolden() {
  const mudata = JSON.parse(readFileSync(HISTORY_GOLDEN_MUDATA_EXPECTED_PATH, 'utf8'));
  const file = await openHistoryFile(new Blob([readFileSync(HISTORY_GOLDEN_MUDATA_SESSION_PATH)]), { signal: null, onProgress: null });
  const eager = await file.readEager();
  const rest = await file.readRest();
  const values = new Map([...eager.values, ...(rest.values ?? new Map())]);
  /** The dataset with each modality's own columns, as the reader presents them (`rna:cell_type`). */
  const state = () => {
    const held = { ...goldenTarget(), modalities: Object.keys(mudata.dataset.mod) };
    for (const [modality, { obs = {} }] of Object.entries(mudata.dataset.mod)) {
      for (const [key, { categories, codes }] of Object.entries(obs)) {
        held.elements.add(`${modality}:obs/${key}`);
        held.columns.set(`${modality}:${key}`, { kind: 'categorical', categories: [...categories], codes: Int8Array.from(codes), ordered: false });
      }
    }
    return held;
  };
  const target = held => ({ ...copyTarget(held), carried: ({ id }) => heldCode(mudata.computed.results, id) });
  /** Place what a copy writes of the computed elements: on the modality each is of, or the dataset's (a root uns key among its keys). */
  const place = (held, written) => {
    for (const element of written) {
      if (element.slot === 'uns' && element.modality === null) held.uns.set(element.key, null);
      else held.elements.add(elementKey(element));
    }
  };
  return { mudata, values, history: eager.history, state, target, place };
}

test('the MuData golden: each result planned on the modality it read, on the cells it ran on, and nothing again once written', async () => {
  const { mudata, values, history: { histories, activeHistory }, state: fresh, target: targetOf, place } = await mudataGolden();
  const state = fresh();
  const target = () => targetOf(state);
  for (const entry of mudata.apply.sequence) {
    const choice = chooseStep(histories, { activeHistory, history: entry.history, branch: entry.branch, step: entry.step });
    assert.deepEqual({ history: choice.history.id, branch: choice.branch, step: choice.step }, entry.expect, `${entry.name}: the step chosen`);
    const made = await planAnnDataCopy({
      choice, valueOf: domain => values.get(valuesAt(choice.live, choice.step)[domain]), target: target(),
      sessionSha256: mudata.sha256, version: '0.9.7', appliedAt: '2026-11-05T10:00:00.000Z', overwrite: entry.overwrite,
    });
    assert.deepEqual(plain(made.plan.rows), entry.rows, `${entry.name}: the rows`);
    assert.equal(made.provenance !== null, entry.applied, `${entry.name}: applied`);
    place(state, made.computed.written);
    if (made.changes.cellucid !== undefined) state.cellucid = { ...(state.cellucid ?? {}), ...made.changes.cellucid };
  }
  assert.deepEqual(computedApplied(state.cellucid), mudata.computed.record);
});

test('the MuData golden\'s follows rule: a modality\'s graph of groups is held to the modality\'s own column, as the packages plan it', async () => {
  const { mudata, values, history: { histories, activeHistory }, state: fresh, target } = await mudataGolden();
  assert.ok(mudata.apply.follows.length > 0);
  for (const entry of mudata.apply.follows) {
    const choice = chooseStep(histories, { activeHistory });
    const state = fresh();
    if (entry.column === null) {
      state.elements.delete('rna:obs/cell_type');
      state.columns.delete('rna:cell_type');
    } else {
      state.columns.set('rna:cell_type', { kind: 'categorical', categories: [...entry.column.categories], codes: Int8Array.from(entry.column.codes), ordered: false });
    }
    const made = await planAnnDataCopy({
      choice, valueOf: domain => values.get(valuesAt(choice.live, choice.step)[domain]), target: target(state),
      sessionSha256: mudata.sha256, version: '0.9.7', appliedAt: '2026-11-05T10:00:00.000Z',
    });
    assert.deepEqual(plain(made.plan.rows).filter(row => row.kind === 'computed'), entry.rows, entry.name);
  }
});

test('a modality\'s own column renamed, relabeled and recolored is changed in its modality, its records with it, and nothing again once written', async () => {
  const { mudata, values, history: { histories, activeHistory }, state: fresh, target, place } = await mudataGolden();
  const { branch, step, rows, again, modality, was, key, column, color, renamed, computed } = mudata.apply.columns;
  const state = fresh();
  const choice = chooseStep(histories, { activeHistory, branch });
  assert.equal(choice.step, step);
  const plan = () => planAnnDataCopy({
    choice, valueOf: domain => values.get(valuesAt(choice.live, choice.step)[domain]), target: target(state),
    sessionSha256: mudata.sha256, version: '0.9.7', appliedAt: '2026-11-05T10:00:00.000Z',
  });
  const made = await plan();
  assert.deepEqual(plain(made.plan.rows), rows);
  // The change is the modality's, by its key there; the provenance and the record name it as the page does.
  const [change] = made.changes.obs;
  assert.deepEqual([made.changes.obs.length, change.modality, change.from, change.name], [1, modality, was, key]);
  assert.deepEqual({ categories: change.column.categories, codes: [...change.column.codes] }, column);
  const at = column.categories.indexOf(color.category);
  assert.deepEqual([Object.keys(made.changes.modalityUns), made.changes.modalityUns[modality][`${key}_colors`][at], made.changes.uns], [[modality], color.color, undefined]);
  assert.deepEqual(made.provenance.renamed, renamed);
  const [[now, before]] = Object.entries(computed);
  const listed = () => computedApplied(state.cellucid).flatMap(entry => entry.keys);
  place(state, made.computed.written);
  applyChanges(state, made.changes);
  assert.ok(state.elements.has(now) && !state.elements.has(before) && listed().includes(now) && !listed().includes(before));
  const second = await plan();
  assert.deepEqual(plain(second.plan.rows), again);
  assert.equal(second.provenance, null);
});

test('computed elements: written where the dataset lacks the key, never over a key of its own, replaced only when an earlier apply wrote it', async () => {
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, branch: 'Computed' });
  const plan = (state, options = {}) => planAnnDataCopy({
    choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7', ...options,
  });
  const rowsOf = made => Object.fromEntries(made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row]));
  // A fresh dataset: what the file carries is written, what travels as its recipe is said with how to get it.
  const fresh = await plan(goldenTarget());
  const atTip = valueOf(choice, 'computed').results.map(result => result.id);
  const ofTip = expected.computed.results.filter(result => atTip.includes(result.id));
  const carried = ofTip.filter(result => result.carried).flatMap(result => result.keys);
  const recipes = ofTip.filter(result => !result.carried).flatMap(result => result.keys);
  assert.deepEqual(fresh.computed.written.map(({ slot, key }) => `${slot}/${key}`), carried);
  assert.deepEqual(fresh.computed.left.map(({ slot, key }) => `${slot}/${key}`), recipes);
  assert.deepEqual(fresh.computed.written.map(ref => ref.modality), carried.map(() => null));
  assert.equal(rowsOf(fresh)['obs/leiden_r0.5'].note, RECIPE_ONLY_NOTES.final);
  assert.equal(rowsOf(fresh)['obsp/connectivities'].cells, expected.computed.scope.cells.length);
  assert.equal(rowsOf(fresh)['uns/neighbors'].cells, null);
  assert.deepEqual(JSON.parse(fresh.changes.cellucid[COMPUTED_KEY]), expected.computed.record.filter(entry => atTip.includes(entry.id)));
  // A column and an array the dataset holds of its own under those keys are never replaced, overwrite or not.
  for (const overwrite of [false, true]) {
    const own = goldenTarget();
    own.order.push('leiden_2');
    own.columns.set('leiden_2', computedColumnOf('leiden_2'));
    own.elements.add('obsm/X_umap_2');
    const made = await plan(own, { overwrite });
    const rows = rowsOf(made);
    assert.equal(rows['obs/leiden_2'].status, 'not-applied');
    assert.equal(rows['obs/leiden_2'].note, COPY_NOTES.takenElement({ slot: 'obs', key: 'leiden_2' }));
    assert.equal(rows['obsm/X_umap_2'].note, COPY_NOTES.takenElement({ slot: 'obsm', key: 'X_umap_2' }));
    assert.equal(rows['uns/leiden_2'].status, 'write', 'the rest of its result is written');
    // The record names what the dataset holds of each result, and nothing it does not.
    const [, clustering] = JSON.parse(made.changes.cellucid[COMPUTED_KEY]);
    assert.deepEqual(clustering.keys, ['uns/leiden_2']);
  }
  // An element an earlier apply wrote from another computation: kept without overwrite, replaced with it.
  const earlier = goldenTarget();
  earlier.elements.add('obsm/X_umap_2');
  const other = { id: 'f'.repeat(64), code: resultCode('umap'), method: 'umap', recipe: { method: 'umap' }, keys: ['obsm/X_umap_2', 'uns/umap_old'], tables: [], follows: [] };
  earlier.cellucid = { [COMPUTED_KEY]: JSON.stringify([other]) };
  const kept = rowsOf(await plan(earlier));
  assert.equal(kept['obsm/X_umap_2'].status, 'not-applied');
  assert.equal(kept['obsm/X_umap_2'].note, COPY_NOTES.ownedElement({ slot: 'obsm', key: 'X_umap_2' }));
  const replaced = await plan(earlier, { overwrite: true });
  assert.equal(rowsOf(replaced)['obsm/X_umap_2'].status, 'replace');
  const record = JSON.parse(replaced.changes.cellucid[COMPUTED_KEY]);
  assert.deepEqual(record[0], { ...other, keys: ['uns/umap_old'] }, 'the earlier result keeps the elements it still holds');
  assert.deepEqual(record.find(entry => entry.method === 'umap' && entry.id !== other.id).keys, ['obsm/X_umap_2', 'uns/umap_2']);
});

test('computed elements: the same result by another version of a method is other values, kept without overwrite and replaced with it', async () => {
  const R = 'a'.repeat(64);
  const rowsOf = made => Object.fromEntries(made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]));
  const names = ['obsm/X_pca', 'varm/PCs', 'uns/pca', 'var/highly_variable'];
  const code = resultCode('pca');
  const earlier = `pca:${'0'.repeat(16)}`;
  const holding = recorded => {
    const state = goldenTarget();
    for (const name of names.filter(each => !each.startsWith('uns/'))) state.elements.add(name);
    state.uns.set('pca', {});
    state.cellucid = { [COMPUTED_KEY]: JSON.stringify([{ id: R, code: recorded, method: 'pca', recipe: { method: 'pca' }, keys: names, tables: [], follows: [] }]) };
    return state;
  };
  const statuses = status => Object.fromEntries(names.map(name => [name, status]));
  // Applied again: the same id and the same code are the same values.
  assert.deepEqual(rowsOf(await planComputedValue([decomposition(R)], holding(code))), statuses('unchanged'));
  // Written before the method was mended: not what is applied now.
  assert.deepEqual(rowsOf(await planComputedValue([decomposition(R)], holding(earlier))), statuses('not-applied'));
  const replaced = await planComputedValue([decomposition(R)], holding(earlier), { overwrite: true });
  assert.deepEqual(rowsOf(replaced), statuses('replace'));
  assert.deepEqual(JSON.parse(replaced.changes.cellucid[COMPUTED_KEY]).map(entry => [entry.id, entry.code, entry.keys]), [[R, code, names]]);
  // One element of it replaced alone: the object holds the result by both, each entry the elements it has by its code.
  const one = await planComputedValue([{ ...decomposition(R), elements: decomposition(R).elements.slice(3) }], holding(earlier), { overwrite: true });
  assert.deepEqual(JSON.parse(one.changes.cellucid[COMPUTED_KEY]).map(entry => [entry.id, entry.code, entry.keys]), [[R, earlier, names.slice(0, 3)], [R, code, names.slice(3)]]);
});

test('a record this version cannot read is refused by one rule, and the sentence says how to delete it', async () => {
  // Each entry read whole by the model: one of another version ("tracker"), a list of anything else, no list, no JSON, no text.
  const unreadable = [
    [HISTORY_APPLIED_KEY, '[{"session_sha256": "a", "tracker": "t1"}]'], [HISTORY_APPLIED_KEY, '["s1"]'], [HISTORY_APPLIED_KEY, 7],
    [COMPUTED_KEY, '{"not": "a list"}'], [ANALYSES_KEY, 'not JSON'],
  ];
  for (const [key, text] of unreadable) {
    const target = { ...smallTarget(), cellucid: { [key]: text } };
    const refusal = await smallPlan(target, { colors: { views: [[]] } }).then(() => null, error => error);
    assert.equal(refusal?.code, 'object-record', `${key}: ${text}`);
    // A person can act on it: said as it is, not as a problem inside Cellucid.
    assert.ok(sayFailure(refusal).includes(`del adata.uns['cellucid']['${key}']`), sayFailure(refusal));
  }
});

test('the head written: labels, user fields, highlights and gene sets as the expected values say', async () => {
  const { session, valueOf } = await golden();
  const state = goldenTarget();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const made = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
  applyChanges(state, made.changes);
  const { values, dataset } = expected;
  assert.deepEqual(state.order, [...Object.keys(dataset.obs), 'score', 'cell_type (merged)', 'cellucid_highlight__QC__Doublets']);
  // NK cell renamed NK in place: codes kept, the category's label changed.
  const cellType = state.columns.get('cell_type');
  assert.deepEqual(cellType.categories, ['B cell', 'T cell', 'NK']);
  assert.deepEqual([...cellType.codes], dataset.obs.cell_type.codes);
  // The score: float32, NaN where it holds no value.
  const score = state.columns.get('score');
  assert.equal(score.kind, 'numbers');
  assert.ok(score.values instanceof Float32Array);
  const scoreAt = new Map(values.score.cells.map((cell, i) => [cell, values.score.values[i]]));
  for (let cell = 0; cell < dataset.n_obs; cell++) {
    const want = scoreAt.get(cell) ?? null;
    if (want === null) assert.ok(Number.isNaN(score.values[cell]), `score at ${cell}`);
    else assert.equal(score.values[cell], Math.fround(want), `score at ${cell}`);
  }
  const merged = state.columns.get('cell_type (merged)');
  assert.deepEqual(merged.categories, values.merged.categories);
  assert.deepEqual([...merged.codes], values.merged.codes);
  const doublets = state.columns.get('cellucid_highlight__QC__Doublets');
  assert.equal(doublets.kind, 'booleans');
  assert.deepEqual([...doublets.values.keys()].filter(cell => doublets.values[cell] === 1), values.doublets);
  // The gene set by name in uns['cellucid'], and as a var column.
  assert.deepEqual(state.cellucid.gene_sets, {
    'T cell markers': { genes: ['CD3E', 'NKG7'], description: 'From Claude', origin: 'session', pulled_from: 'viewer', id: 'T cell markers' },
  });
  assert.deepEqual([...state.var.get(`${GENE_SET_PREFIX}T_cell_markers`).values], dataset.var_names.map(gene => (['CD3E', 'NKG7'].includes(gene) ? 1 : 0)));
  assert.deepEqual(made.leftOut, []);
  // An R object holds every float as a double: the score read back at that width holds the same values;
  // one value other than the session's is another column.
  const scoreAgain = async () => (await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' }))
    .plan.rows.find(row => row.kind === 'user-field' && row.name === 'score').status;
  const wide = Float64Array.from(score.values);
  state.columns.set('score', { ...score, values: wide });
  assert.equal(await scoreAgain(), 'unchanged');
  wide[wide.findIndex(value => !Number.isNaN(value))] += 1;
  assert.equal(await scoreAgain(), 'not-applied');
  // Integers are the same numbers at any width and sign, a 64-bit one (read as BigInts) by its value too: the
  // highlight's membership read back at 64 bits is the one planned, at 32 bits as well.
  const doubletsAgain = async () => (await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' }))
    .plan.rows.find(row => row.kind === 'highlight' && row.name === 'cellucid_highlight__QC__Doublets').status;
  const membership = state.columns.get('cellucid_highlight__QC__Doublets');
  assert.equal(await doubletsAgain(), 'unchanged');
  for (const values of [BigInt64Array.from(membership.values, BigInt), Int32Array.from(membership.values)]) {
    state.columns.set('cellucid_highlight__QC__Doublets', { ...membership, values });
    assert.equal(await doubletsAgain(), 'unchanged', values.constructor.name);
  }
});

test('a subsample: the cells not open are unknown, missing in a field and <NA> in a highlight', async () => {
  const { session, valueOf } = await golden();
  const known = Uint32Array.from({ length: 300 }, (_, i) => 2 * i);
  const state = goldenTarget({ known });
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const made = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
  const column = name => made.changes.obs.find(change => change.name === name).column;
  const doublets = column('cellucid_highlight__QC__Doublets');
  assert.equal(doublets.kind, 'nullable-boolean');
  for (let cell = 0; cell < 600; cell++) assert.equal(doublets.mask[cell], cell % 2 === 0 ? 0 : 1, `mask at ${cell}`);
  const row = made.plan.rows.find(entry => entry.name === 'cellucid_highlight__QC__Doublets');
  assert.equal(row.cells, expected.values.doublets.filter(cell => cell % 2 === 0).length);
  const merged = column('cell_type (merged)');
  for (let cell = 1; cell < 600; cell += 2) assert.equal(merged.codes[cell], -1, `merged at ${cell}`);
  assert.equal(made.plan.rows.find(entry => entry.name === 'cell_type (merged)').cells, 300);
  const score = column('score');
  for (let cell = 1; cell < 600; cell += 2) assert.ok(Number.isNaN(score.values[cell]), `score at ${cell}`);
  // A copy of a column of the file names it, and holds what the page reads of it on the open cells.
  const copied = {
    id: 'user_obs_value_1', source: 'obs', kind: 'continuous', key: 'count (copy)', deleted: false, purged: false, createdAt: 0,
    sourceField: { kind: 'continuous-obs', sourceKey: 'count', sourceIndex: 3 }, operation: { type: 'copy-field', source: 'obs', sourceKey: 'count' },
  };
  const open = Uint32Array.of(1, 4);
  const { changes } = await smallPlan({ ...smallTarget(), known: open }, {
    'field-overlays': { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [copied] },
  }, { copiedValues: async field => (field.id === copied.id ? { cells: open, values: Float32Array.of(1, 4) } : null) });
  assert.deepEqual([...changes.obs.find(change => change.name === 'count (copy)').column.values], [NaN, 1, NaN, NaN, 4, NaN]);
});

test('a column the dataset holds of its own is never replaced, and an unwritable name is refused in one sentence', async () => {
  const { session, valueOf } = await golden();
  const state = goldenTarget();
  state.order.push('score');
  state.columns.set('score', { kind: 'numbers', values: new Float32Array(600) });
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const made = await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7' });
  const score = made.plan.rows.find(entry => entry.name === 'score');
  assert.equal(score.status, 'not-applied');
  assert.equal(score.note, COPY_NOTES.takenColumn('score'));
  assert.ok(!made.changes.obs.some(change => change.name === 'score'));
  assert.equal(unwritableName(made.plan, requireElementKey), null);
  const slash = { rows: [{ kind: 'gene-set', name: 'CD4+/CD8+ T', status: 'write' }] };
  assert.equal(unwritableName(slash, requireElementKey), COPY_NOTES.unwritableName('gene-set', 'CD4+/CD8+ T'));
});

test('the provenance records the step\'s expression values, never applied; null for a session without them; another shape refused', async () => {
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const plan = (expression, state = goldenTarget()) => planAnnDataCopy({
    choice, valueOf: domain => (domain === 'expression' ? expression : valueOf(choice, domain)),
    target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7',
  });
  // The golden head holds the opening's values (as stored), as the expected provenance says: a state holds the proteins' values only where they are not raw.
  const fixed = { rule: 'fixed', sum: 10_000, cells: null };
  assert.deepEqual(valueOf(choice, 'expression'), { normalize: false, log1p: false, target: fixed });
  assert.deepEqual(expected.apply.provenance.expression, { normalize: false, log1p: false, target: fixed, proteins: 'raw' });
  const state = goldenTarget();
  // A median: the number used and the cells it was taken over are recorded.
  const median = { rule: 'median', sum: 2471.5, cells: 40_000 };
  const shown = await plan({ normalize: true, log1p: true, target: median, proteins: 'clr' }, state);
  assert.deepEqual(shown.provenance.expression, { normalize: true, log1p: true, target: median, proteins: 'clr' });
  // Recorded, never applied: no change touches the expression matrix (obs and
  // var columns on the gene axis named, the colors of the categorical field
  // written and the Marker genes record, what the records that name one call the category renamed, only).
  assert.deepEqual(Object.keys(shown.changes).sort(), ['cellucid', 'groupingCategories', 'obs', 'uns', 'var', 'varAxis']);
  assert.deepEqual(colorsIn(shown.changes.uns), { 'cell_type (merged)_colors': ['#ff9900', '#0077c8'] });
  applyChanges(state, shown.changes);
  assert.deepEqual(historyApplied(state.cellucid).map(record => record.expression), [{ normalize: true, log1p: true, target: median, proteins: 'clr' }]);
  assert.deepEqual((await plan({ normalize: true, log1p: false, target: fixed, proteins: 'raw' })).provenance.expression, { normalize: true, log1p: false, target: fixed, proteins: 'raw' });
  assert.equal((await plan(undefined)).provenance.expression, null);
  assert.deepEqual((await plan({ normalize: true, log1p: false, target: fixed })).provenance.expression, { normalize: true, log1p: false, target: fixed, proteins: 'raw' });
  await assert.rejects(plan({ normalize: true, target: fixed }), { code: 'record-keys-not-exact' });
  await assert.rejects(plan({ normalize: true, log1p: 1, target: fixed, proteins: 'raw' }), { code: 'expression-transform' });
  await assert.rejects(plan({ normalize: true, log1p: false, target: { rule: 'median', sum: 0, cells: 2 }, proteins: 'raw' }), { code: 'expression-target' });
});

test('a column\'s colors go with it as the packages write them: a field\'s palette, none for another column, carried by a rename and a merge', async () => {
  // The rule of cellucid-python's write_columns and cellucid-r's .colors_state, case for case.
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const n = expected.dataset.n_obs;
  const field = (id, key, categories, palette) => ({
    id, source: 'obs', kind: 'category', key, deleted: false, purged: false, createdAt: 0, sourceField: null,
    operation: { type: 'annotation' }, categories, codes: { cells: null, values: Uint8Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 0 : 255)) },
    sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette,
  });
  const plan = (state, overlays, highlights = { active: null, pages: [] }, options = {}) => planAnnDataCopy({
    choice, valueOf: domain => (domain === 'field-overlays' ? overlays : domain === 'highlights' ? highlights : valueOf(choice, domain)),
    target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7', ...options,
  });
  const overlays = ({ renamedFields = [], renamedCategories = [], userFields = [] }) => ({ renamedFields, renamedCategories, deletedFields: [], userFields });
  const state = goldenTarget();
  state.order.push('label');
  state.columns.set('label', { kind: 'strings', values: Array.from({ length: n }, (_, i) => `x${i % 2}`) });
  state.uns.set('plain_colors', ['#000000', '#111111']);
  state.uns.set('cellucid_highlight__QC__Gate_colors', ['#000000']);
  state.uns.set('cell_type_colors', ['#aa0000', '#00aa00', '#0000aa']);
  state.uns.set('leiden_colors', ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666']);
  state.uns.set('cluster_colors', ['#999999']);
  state.uns.set('label_colors', ['#444444', '#555555']);
  const renames = {
    renamedFields: [{ source: 'obs', key: 'leiden', name: 'cluster' }],
    // B cell merges into T cell, in B cell's place: the category keeps B cell's color.
    renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'B cell', name: 'T cell' }, { source: 'obs', field: 'label', category: 'x1', name: 'y' }],
  };
  const made = await plan(state, overlays({
    ...renames,
    userFields: [field('user_cat_1', 'annotation', ['a', 'unused'], ['#dc2626', '#2563eb']), field('user_cat_2', 'plain', ['x'], null)],
  }), { active: 'page_1', pages: [{ id: 'page_1', name: 'QC', color: '#e41a1c', groups: [{ id: 'highlight_1', type: 'lasso', label: 'Gate', enabled: true, cells: Uint32Array.of(0, 1) }] }] });
  assert.deepEqual(colorsIn(made.changes.uns), {
    'cell_type_colors': ['#aa0000', '#0000aa'],
    // A text column relabeled: Scanpy colors it by its sorted labels, which the rename reorders.
    'label_colors': null,
    'leiden_colors': null,
    'cluster_colors': ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'],
    // Every category, used or not; a field without a palette: Cellucid's own
    // colors; a column of no categories (a highlight) takes none.
    'annotation_colors': ['#dc2626', '#2563eb'],
    'plain_colors': ['#ff9900'],
    'cellucid_highlight__QC__Gate_colors': null,
  });
  applyChanges(state, made.changes);
  assert.deepEqual(state.columns.get('cell_type').categories, ['T cell', 'NK cell']);
  // Applied again: unchanged, colors as they are.
  state.uns.set('annotation_colors', ['#dc2626', '#000000']);
  const again = await plan(state, overlays({ ...renames, userFields: [field('user_cat_1', 'annotation', ['a', 'unused'], ['#dc2626', '#2563eb'])] }));
  assert.equal(again.provenance, null);
  assert.equal(again.changes.uns, undefined);
  // Replaced (overwrite): the new palette replaces the colors.
  const other = field('user_cat_1', 'annotation', ['a', 'unused'], ['#111111', '#222222']);
  other.codes = { cells: null, values: new Uint8Array(n) };
  const replaced = await plan(state, overlays({ ...renames, userFields: [other] }), undefined, { overwrite: true });
  assert.equal(replaced.plan.rows.find(row => row.name === 'annotation').status, 'replace');
  assert.deepEqual(colorsIn(replaced.changes.uns), { annotation_colors: ['#111111', '#222222'] });

  // The order categories are listed in, of a column and of a field of the person's own, is said and changes neither.
  const ordered = await plan(goldenTarget(), {
    ...overlays({ userFields: [{ ...field('user_cat_1', 'annotation', ['a', 'unused'], null), order: ['unused', 'a'] }] }),
    categoryOrders: [{ source: 'obs', field: 'cell_type', categories: ['T cell', 'NK cell', 'B cell'] }],
  });
  assert.deepEqual(ordered.plan.rows.filter(row => row.kind === 'categories-ordered').map(({ name, from, status, note }) => [name, from, status, note]), [
    ['cell_type', ['T cell', 'NK cell', 'B cell'], 'not-applied', COPY_NOTES.order], ['annotation', ['unused', 'a'], 'not-applied', COPY_NOTES.order],
  ]);
  const inOrder = goldenTarget();
  const was = structuredClone(inOrder.columns.get('cell_type'));
  applyChanges(inOrder, ordered.changes);
  assert.deepEqual(inOrder.columns.get('cell_type'), was);
  assert.deepEqual(inOrder.columns.get('annotation').categories, ['a', 'unused']);

  // A merge drops colors that did not cover the categories; a rename alone leaves them.
  const short = goldenTarget();
  short.uns.set('cell_type_colors', ['#aa0000', '#00aa00']);
  short.uns.set('leiden_colors', ['#111111']);
  const merged = await plan(short, overlays({ renamedCategories: [
    { source: 'obs', field: 'cell_type', category: 'NK cell', name: 'T cell' }, { source: 'obs', field: 'leiden', category: '0', name: 'zero' },
  ] }));
  assert.deepEqual(colorsIn(merged.changes.uns), { cell_type_colors: null });

  // A rename or a relabel of a column the dataset does not hold is not applied, saying so.
  const lacking = await plan(goldenTarget(), overlays({
    renamedFields: [{ source: 'obs', key: 'ghost', name: 'spirit' }],
    renamedCategories: [{ source: 'obs', field: 'phantom', category: 'a', name: 'b' }],
  }));
  const notApplied = lacking.plan.rows
    .filter(row => row.status === 'not-applied' && row.kind !== 'presentation')
    .map(row => [row.kind, row.name, row.note]);
  assert.deepEqual(notApplied, [
    ['column-renamed', 'spirit', COPY_NOTES.absentColumn('ghost')],
    ['categories-renamed', 'b', COPY_NOTES.absentColumn('phantom')],
  ]);
});

test('a field\'s colors are the ones the view in focus shows, as the packages write them', async () => {
  // The colors a person or an agent gave a field's categories reach
  // uns['<key>_colors']: in the view in focus at the step, each category
  // recolored there, the rest in the colors it opens with -- its palette,
  // else Cellucid's own colors by position. Another view's colors stay how
  // the data was shown; a dataset column recolored in the view in focus
  // takes its colors too.
  const { session, valueOf } = await golden();
  // A step whose colors differ from the history's opening (a color map), so the plan has a colors row.
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, step: 's14' });
  const n = expected.dataset.n_obs;
  const field = (id, key, categories, palette) => ({
    id, source: 'obs', kind: 'category', key, deleted: false, purged: false, createdAt: 0, sourceField: null,
    operation: { type: 'group' }, categories, codes: { cells: null, values: Uint8Array.from({ length: n }, (_, i) => i % categories.length) },
    sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette,
  });
  const recolor = (id, ...pairs) => ({ field: { source: 'obs', user: id }, colors: pairs.map(([category, color]) => ({ category, color })) });
  const overlays = { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [
    field('user_cat_1', 'stage', ['early', 'mid', 'late'], null), field('user_cat_2', 'fate', ['a', 'b'], ['#dc2626', '#16a34a']),
  ] };
  const live = [recolor('user_cat_1', ['early', '#111111'])];
  const kept = [
    { field: { source: 'obs', key: 'cell_type' }, colors: [{ category: 'B cell', color: '#000000' }] },
    recolor('user_cat_1', ['late', '#008080'], ['early', '#808080'], ['absent', '#ffffff']),
    recolor('user_cat_2', ['b', '#ffd700']),
  ];
  const plan = (focus, colors = { views: [live, kept] }, state = goldenTarget()) => planAnnDataCopy({
    choice,
    valueOf: domain => (domain === 'field-overlays' ? overlays : domain === 'colors' ? colors
      : domain === 'views' ? { ...valueOf(choice, 'views'), focus } : valueOf(choice, domain)),
    target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7',
  });
  const kept1 = await plan(1);
  assert.deepEqual(colorsIn(kept1.changes.uns), {
    // The dataset column recolored in the view in focus.
    cell_type_colors: ['#000000', '#0077c8', '#ad50e0'],
    stage_colors: ['#808080', '#0077c8', '#008080'], fate_colors: ['#dc2626', '#ffd700'],
  });
  const [columnRow, row] = kept1.plan.rows.filter(entry => entry.domain === 'colors');
  assert.deepEqual([columnRow.kind, columnRow.name, columnRow.status], ['column-colors', 'cell_type', 'write']);
  assert.deepEqual([row.status, row.note], ['not-applied', COLORS_NOTE]);
  // Recolored in another view only: not written.
  assert.deepEqual(colorsIn((await plan(0)).changes.uns), { stage_colors: ['#111111', '#0077c8', '#ad50e0'], fate_colors: ['#dc2626', '#16a34a'] });
  // Applied again: the dataset column holds those colors (unchanged), the presentation row still says they went.
  const state = goldenTarget();
  applyChanges(state, kept1.changes);
  const again = await plan(1, undefined, state);
  assert.deepEqual(again.plan.rows.filter(entry => entry.domain === 'colors').map(entry => [entry.kind, entry.status, entry.note]), [
    ['column-colors', 'unchanged', null], ['presentation', 'not-applied', COLORS_NOTE]]);
  // Nothing recolored: the colors the fields open with.
  const none = await plan(0, { views: [[]] });
  assert.deepEqual(colorsIn(none.changes.uns), { stage_colors: ['#ff9900', '#0077c8', '#ad50e0'], fate_colors: ['#dc2626', '#16a34a'] });
  assert.equal(none.plan.rows.find(entry => entry.domain === 'colors').note, PRESENTATION_NOTE);
  await assert.rejects(plan(1, { views: [[]] }), { code: 'copy-colors-focus-outside' });
  await assert.rejects(plan(0, { views: [[recolor('user_cat_1', ['early', '#FFFFFF'])]] }), { code: 'copy-colors-value' });
});

/**
 * cellucid-python's `_small()` as a copy target: `cell_type` (B, T, NK),
 * `leiden` ("0", "1", "2"), `label` (text) and `count` (numbers), six cells.
 */
function smallTarget() {
  const columns = new Map([
    ['cell_type', { kind: 'categorical', categories: ['B', 'T', 'NK'], codes: Int8Array.of(0, 1, 1, 2, 0, 1), ordered: false }],
    ['leiden', { kind: 'categorical', categories: ['0', '1', '2'], codes: Int8Array.of(0, 1, 2, 0, 1, 2), ordered: false }],
    ['label', { kind: 'strings', values: ['x0', 'x1', 'x0', 'x1', 'x0', 'x1'] }],
    ['count', { kind: 'numbers', values: Float64Array.of(0, 1, 2, 3, 4, 5) }],
  ]);
  return {
    nObs: 6, order: [...columns.keys()], columns, cellucid: null, uns: new Map(), var: new Map(), rawVar: new Map(), known: null,
    geneNames: ['G1', 'G2'],
  };
}

/**
 * Plan a step of the golden that holds a colors value against `state`, with the domains given (the data domains empty
 * otherwise); `history`: the id of another history it is said to be of.
 */
async function smallPlan(state, given, targetOverrides = {}, { history = null, ...options } = {}) {
  const { session, valueOf } = await golden();
  const chosen = chooseStep(session.histories, { activeHistory: session.activeHistory, step: 's14' });
  const choice = history === null ? chosen : { ...chosen, history: { ...chosen.history, id: history } };
  const empty = {
    'field-overlays': { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [] },
    highlights: { active: null, pages: [] },
    'gene-sets': { sets: [] },
  };
  return planAnnDataCopy({
    choice,
    valueOf: domain => (Object.hasOwn(given, domain) ? given[domain] : Object.hasOwn(empty, domain) ? empty[domain] : valueOf(choice, domain)),
    target: { ...copyTarget(state), ...targetOverrides }, sessionSha256: expected.sha256, version: '0.9.7', ...options,
  });
}

const datasetRecolor = (key, ...pairs) => ({ field: { source: 'obs', key }, colors: pairs.map(([category, color]) => ({ category, color })) });

test('a recolored dataset column is written with the colors it is shown in, as the packages write it', async () => {
  // cellucid-python's test of the same name, input for input: the
  // categories recolored, the rest in the colors the column opens with --
  // Scanpy's colors for it, as drawn (#rgb widened, alpha dropped), else
  // Cellucid's own by position. Applied again: unchanged.
  const colors = { views: [[
    datasetRecolor('cell_type', ['T', '#123456']),
    datasetRecolor('leiden', ['1', '#00ff00']),
    datasetRecolor('label', ['x0', '#ffffff']),
    datasetRecolor('count', ['absent', '#ffffff']),
  ]] };
  const state = smallTarget();
  state.uns.set('cell_type_colors', ['#AA0000', '#0a0', '#0000aaff']);
  state.uns.set('leiden_colors', ['#111111']); // fewer than its 3 categories: the viewer opens it in Cellucid's colors
  const made = await smallPlan(state, { colors });
  assert.deepEqual(made.plan.rows.filter(row => row.domain === 'colors').map(row => [row.kind, row.name, row.status, row.note]), [
    ['column-colors', 'cell_type', 'write', null],
    ['column-colors', 'leiden', 'write', null],
    ['column-colors', 'label', 'not-applied', COPY_NOTES.notCategoricalColors('label')],
    ['column-colors', 'count', 'not-applied', COPY_NOTES.notCategoricalColors('count')],
    ['presentation', 'Colors', 'not-applied', COLORS_NOTE],
  ]);
  assert.deepEqual(colorsIn(made.changes.uns), {
    cell_type_colors: ['#aa0000', '#123456', '#0000aa'],
    leiden_colors: ['#ff9900', '#00ff00', '#ad50e0'],
  });
  assert.notEqual(made.provenance, null);
  assert.deepEqual(made.provenance.skipped.filter(entry => entry.kind === 'column-colors').map(entry => entry.name), ['label', 'count']);
  applyChanges(state, made.changes);
  const again = await smallPlan(state, { colors });
  assert.equal(again.provenance, null);
  assert.equal(again.changes.uns, undefined);
  assert.deepEqual(again.plan.rows.filter(row => row.kind === 'column-colors').map(row => row.status), ['unchanged', 'unchanged', 'not-applied', 'not-applied']);
  // A column the dataset lacks says why.
  const lacking = await smallPlan(smallTarget(), { colors: { views: [[datasetRecolor('ghost', ['a', '#ffffff'])]] } });
  assert.deepEqual(lacking.plan.rows.find(row => row.kind === 'column-colors').note, COPY_NOTES.absentColumn('ghost'));
});

test('a recolored dataset column renamed in the session takes its colors by its new labels, as the packages write it', async () => {
  // The colors value names a dataset column by the key the dataset gives it
  // and its categories by the labels shown at the step: the column renamed
  // and a category relabeled by the same apply are written under the new
  // names, the colors in the column's order; a label the column lacks is
  // said, the others written.
  const state = smallTarget();
  state.uns.set('cell_type_colors', ['#aa0000', '#00aa00', '#0000aa']);
  const made = await smallPlan(state, {
    'field-overlays': {
      renamedFields: [{ source: 'obs', key: 'cell_type', name: 'kind' }],
      renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'B', name: 'Bcell' }],
      deletedFields: [], userFields: [],
    },
    colors: { views: [[datasetRecolor('cell_type', ['Bcell', '#101010'], ['ghost', '#202020'])]] },
  });
  applyChanges(state, made.changes);
  assert.deepEqual(state.columns.get('kind').categories, ['Bcell', 'T', 'NK']);
  assert.deepEqual(state.uns.get('kind_colors'), ['#101010', '#00aa00', '#0000aa']);
  assert.equal(state.uns.has('cell_type_colors'), false);
  const [row] = made.plan.rows.filter(entry => entry.kind === 'column-colors');
  assert.deepEqual([row.name, row.status, row.note], ['kind', 'write', COPY_NOTES.missingCategories('kind', ['ghost'])]);
  // Only labels the column lacks: nothing to write.
  const only = await smallPlan(smallTarget(), { colors: { views: [[datasetRecolor('leiden', ['9', '#202020'], ['8', '#303030'])]] } });
  const [lone] = only.plan.rows.filter(entry => entry.kind === 'column-colors');
  assert.deepEqual([lone.status, lone.note], ['not-applied', COPY_NOTES.missingCategories('leiden', ['9', '8'])]);
  // A merge by the same apply: the category takes its first source's opening color.
  const merged = smallTarget();
  merged.uns.set('cell_type_colors', ['#aa0000', '#00aa00', '#0000aa']);
  const merging = await smallPlan(merged, {
    'field-overlays': { renamedFields: [], renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'B', name: 'NK' }], deletedFields: [], userFields: [] },
    colors: { views: [[datasetRecolor('cell_type', ['T', '#123456'])]] },
  });
  assert.deepEqual(colorsIn(merging.changes.uns), { cell_type_colors: ['#aa0000', '#123456'] });
});

test('a gene set\'s var column: replaced in place with overwrite, never over the dataset\'s own, none when the mapping reads no genes', async () => {
  const { session, valueOf } = await golden();
  const column = `${GENE_SET_PREFIX}T_cell_markers`;
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const plan = (state, options = {}) => planAnnDataCopy({
    choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state), sessionSha256: expected.sha256, version: '0.9.7', ...options,
  });
  // An earlier apply wrote the set with other genes, and its column after another var column.
  const state = goldenTarget();
  const genes = expected.dataset.var_names;
  const marking = names => Uint8Array.from(genes, gene => (names.includes(gene) ? 1 : 0));
  state.var.set('highly_variable', { kind: 'booleans', values: Uint8Array.from(genes, () => 1) });
  applyChanges(state, (await plan(state)).changes);
  state.cellucid = { ...state.cellucid, gene_sets: { 'T cell markers': { ...state.cellucid.gene_sets['T cell markers'], genes: ['LYZ'] } } };
  state.var.set(column, { kind: 'booleans', values: marking(['LYZ']) });
  const kept = await plan(state);
  assert.equal(kept.plan.rows.find(row => row.kind === 'gene-set').status, 'not-applied');
  assert.deepEqual(kept.changes.var, []);
  const replaced = await plan(state, { overwrite: true });
  assert.equal(replaced.plan.rows.find(row => row.kind === 'gene-set').status, 'replace');
  assert.deepEqual(replaced.changes.var.map(change => [change.name, [...change.column.values]]), [[column, [...marking(['CD3E', 'NKG7'])]]]);
  applyChanges(state, replaced.changes);
  assert.deepEqual([...state.var.keys()], ['highly_variable', column], 'replaced in its place');

  // A var column of that name the dataset holds beside no set an apply wrote: its own, kept.
  const own = goldenTarget();
  own.var.set(column, { kind: 'booleans', values: marking([]) });
  const made = await plan(own);
  assert.equal(made.plan.rows.find(row => row.kind === 'gene-set').status, 'write');
  assert.deepEqual(made.changes.var, []);
  assert.deepEqual(made.leftOut, [`The gene set "T cell markers" has no var column: the var column "${column}" is the dataset's own.`]);

  // A mapping that reads no expression matrix: no genes to mark, the set in uns only, said so.
  const none = goldenTarget();
  none.geneNames = null;
  const noGenes = await planAnnDataCopy({
    choice, valueOf: domain => (domain === 'mapping' ? { ...valueOf(choice, domain), expression: null } : valueOf(choice, domain)),
    target: copyTarget(none), sessionSha256: expected.sha256, version: '0.9.7',
  });
  assert.deepEqual(noGenes.changes.var, []);
  assert.equal(noGenes.changes.varAxis, undefined);
  assert.ok(noGenes.changes.cellucid.gene_sets['T cell markers']);
  assert.deepEqual(noGenes.leftOut, [GENE_SETS_UNS_ONLY_NOTE]);
});

test('gene-set var columns are named over every set of the step, so a set\'s column does not depend on which are written', () => {
  const columns = geneSetColumns([{ name: 'T cells' }, { name: 'T-cells' }, { name: '***' }, { name: 'T cells!' }]);
  assert.deepEqual([...columns.values()], [
    'cellucid_gene_set__T_cells', 'cellucid_gene_set__T_cells_2', 'cellucid_gene_set__gene_set', 'cellucid_gene_set__T_cells_3',
  ]);
});

// ---------------------------------------------------------------------------
// Computed elements the golden does not hold

/** A plan of the golden's head with the step's `computed` value replaced, every result's values at hand. */
async function planComputedValue(results, state, options = {}) {
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  return planAnnDataCopy({
    choice, valueOf: domain => (domain === 'computed' ? { results, inputs: {} } : valueOf(choice, domain)),
    target: { ...copyTarget(state), carried: result => result.code }, sessionSha256: expected.sha256, version: '0.9.7', ...options,
  });
}

/** A PCA-like result on 300 cells: its latent, loadings and record, a gene selection, of a modality when given. */
function decomposition(id, modality = null) {
  const element = (slot, key, structure) => ({ slot, key, modality, role: 'intermediate', structure, digest: 'd', about: {} });
  return {
    id, code: resultCode('pca'), method: 'pca', asked: { type: 'compute.pca', v: 1, params: {} },
    recipe: { method: 'pca', scope: { cells: 'c'.repeat(64), n: 300 }, inputs: [] },
    elements: [element('obsm', 'X_pca', 'obsm.latent'), element('varm', 'PCs', 'varm.loadings'), element('uns', 'pca', 'uns.decomposition'),
      element('var', 'highly_variable', 'var.selection')],
    summary: {},
  };
}

test('computed elements: a key held in another letter case is never written over, an element written with a latent goes only with it, and an element on an axis counts the cells it was computed on', async () => {
  const rowsOf = made => Object.fromEntries(made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row]));
  // Fresh: every element written; on an axis (cells or genes) its row counts the scope's cells, an uns record none.
  const fresh = rowsOf(await planComputedValue([decomposition('a'.repeat(64))], goldenTarget()));
  assert.deepEqual(Object.values(fresh).map(row => [row.name, row.status, row.cells]), [
    ['obsm/X_pca', 'write', 300], ['varm/PCs', 'write', 300], ['uns/pca', 'write', null], ['var/highly_variable', 'write', 300],
  ]);
  // The object holds `x_pca`: a file system takes it and `X_pca` for one folder, so neither the latent nor
  // what is written only with it (the loadings, the record) is written; the gene selection is.
  const folded = goldenTarget();
  folded.elements.add('obsm/x_pca');
  const made = await planComputedValue([decomposition('a'.repeat(64))], folded, { overwrite: true });
  const rows = rowsOf(made);
  for (const name of ['obsm/X_pca', 'varm/PCs', 'uns/pca']) assert.equal(rows[name].status, 'not-applied', name);
  assert.equal(rows['var/highly_variable'].status, 'write');
  assert.deepEqual(made.computed.left.map(ref => `${ref.slot}/${ref.key}`), ['obsm/X_pca', 'varm/PCs', 'uns/pca']);
  assert.deepEqual(JSON.parse(made.changes.cellucid[COMPUTED_KEY])[0].keys, ['var/highly_variable']);
  // The rows every writer plans for the golden's PCA on an object built so (`computed-folded-row.json`, which
  // cellucid-python and cellucid-r compare with too).
  const shared = JSON.parse(readFileSync(COMPUTED_FOLDED_ROW_PATH, 'utf8'));
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, branch: shared.branch });
  const built = goldenTarget();
  for (const [slot, keys] of Object.entries(shared.holds)) for (const key of keys) built.elements.add(`${slot}/${key}`);
  const planned = rowsOf(await planAnnDataCopy({ choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(built), sessionSha256: expected.sha256, version: '0.9.7', overwrite: true }));
  assert.deepEqual(shared.rows.map(row => plain(planned[row.name])), shared.rows);
  // A modality's elements are planned against the modality's own: its X_pca is taken there, not at the root.
  const modal = goldenTarget();
  modal.elements.add('rna:obsm/X_pca');
  const ofModality = rowsOf(await planComputedValue([decomposition('b'.repeat(64), 'rna')], modal));
  assert.equal(ofModality['rna:obsm/X_pca'].note, COPY_NOTES.takenElement({ slot: 'obsm', key: 'X_pca', modality: 'rna' }));
  assert.equal(ofModality['rna:varm/PCs'].note, COPY_NOTES.writtenWith({ slot: 'obsm', key: 'X_pca', modality: 'rna' }));
  const root = goldenTarget();
  root.elements.add('obsm/X_pca');
  assert.equal(rowsOf(await planComputedValue([decomposition('b'.repeat(64), 'rna')], root))['rna:obsm/X_pca'].status, 'write');
});

/**
 * A PAGA-like result by the groups of `groups`: a graph of groups and each group's size, each recording the
 * labeling its result read (`about.groups`, `about.categories`), of a modality when given.
 */
function abstraction(id, groups, categories, modality = null) {
  const about = { encoding: 'dict', groups, categories };
  const element = (key, structure) => ({ slot: 'uns', key, modality, role: 'final', structure, digest: 'd', about });
  return {
    id, code: resultCode('paga'), method: 'paga', asked: { type: 'compute.paga', v: 1, params: {} },
    recipe: { method: 'paga', scope: { cells: null, n: 6 }, inputs: [{ role: 'groups', slot: 'obs', key: groups, modality, from: 'dataset', columns: null }] },
    elements: [element('paga', 'uns.abstraction'), element(`${groups}_sizes`, 'uns.sizes')], summary: {},
  };
}

/** A clustering computed by the session: its obs column, the small object's `leiden` categories. */
function clustering(id, key) {
  return {
    id, code: resultCode('leiden'), method: 'leiden', asked: { type: 'compute.leiden', v: 1, params: {} }, recipe: { method: 'leiden', scope: { cells: null, n: 6 }, inputs: [] },
    elements: [{ slot: 'obs', key, modality: null, role: 'final', structure: 'obs.labels', digest: 'd', about: {} }], summary: {},
  };
}

test('the follows rule: a graph of groups and its sizes are written only where their column, as the apply leaves it, holds the categories they were computed by', async () => {
  const PAGA = 'b'.repeat(64);
  const overlays = (renamedFields = [], renamedCategories = []) => ({ renamedFields, renamedCategories, deletedFields: [], userFields: [] });
  const renamed = (category, name) => ({ source: 'obs', field: 'leiden', category, name });
  /** The computed rows of a plan of `results` against `state` with the session's renames, every result's values at hand. */
  const rowsOf = async (results, state, fieldOverlays = overlays(), more = {}, options = {}) => {
    const made = await smallPlan(state, { computed: { results, inputs: {} }, 'field-overlays': fieldOverlays }, { carried: result => result.code, ...more }, options);
    return { made, rows: made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status, row.note]) };
  };
  const both = (status, note = null) => [['uns/paga', status, note], ['uns/leiden_sizes', status, note]];
  /** Not applied, each row saying why by the categories it recorded and those the column holds now: the one rule's. */
  const staleNote = (recorded, now) => pagaAligned({ key: 'paga', groups: 'leiden', n: recorded.length, recorded, again: COMPUTE_AGAIN }, now);
  const fresh = () => ({ ...smallTarget(), elements: new Set() });

  // The column holds the categories: written, and recorded as Cellucid's.
  const written = await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], fresh());
  assert.deepEqual(written.rows, both('write'));
  // The record keeps, with each element by the groups, the labeling it was computed by: what a later apply holds it to.
  const { recipe } = abstraction(PAGA, 'leiden', ['0', '1', '2']);
  assert.deepEqual(JSON.parse(written.made.changes.cellucid[COMPUTED_KEY])[0], {
    id: PAGA, code: resultCode('paga'), method: 'paga', recipe, keys: ['uns/paga', 'uns/leiden_sizes'], tables: [],
    follows: [{ key: 'uns/paga', groups: 'leiden', categories: ['0', '1', '2'] }, { key: 'uns/leiden_sizes', groups: 'leiden', categories: ['0', '1', '2'] }],
  });
  // A category the session renames counts as itself.
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], fresh(), overlays([], [renamed('2', 'two')]))).rows, both('write'));
  // Two categories the session merges: other categories, so neither is written, and neither is recorded.
  const merged = await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], fresh(), overlays([], [renamed('1', '0')]));
  assert.deepEqual(merged.rows, both('not-applied', staleNote(['0', '1', '2'], ['0', '2'])));
  assert.deepEqual(merged.made.computed.left.map(ref => ref.key), ['paga', 'leiden_sizes']);
  assert.equal(merged.made.changes.cellucid?.[COMPUTED_KEY], undefined);
  // Another column under the key: other categories, or the same ones in another order.
  const foreign = fresh();
  foreign.columns.set('leiden', { kind: 'categorical', categories: ['0', '1', '2', '3'], codes: Int8Array.of(0, 1, 2, 3, 0, 1), ordered: false });
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], foreign)).rows,
    both('not-applied', staleNote(['0', '1', '2'], ['0', '1', '2', '3'])));
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['1', '0', '2'])], fresh())).rows,
    both('not-applied', staleNote(['1', '0', '2'], ['0', '1', '2'])));
  // The column renamed by the session takes them along: written, the records that name it and the record of computed
  // results naming it by its new name, the sizes under the key of that name.
  const followed = await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], fresh(), overlays([{ source: 'obs', key: 'leiden', name: 'clusters' }]));
  assert.deepEqual(followed.rows, both('write'));
  assert.deepEqual(followed.made.changes.groupingNames, { leiden: 'clusters' });
  assert.deepEqual(JSON.parse(followed.made.changes.cellucid[COMPUTED_KEY])[0], {
    id: PAGA, code: resultCode('paga'), method: 'paga', recipe, keys: ['uns/paga', 'uns/clusters_sizes'], tables: [],
    follows: [{ key: 'uns/paga', groups: 'clusters', categories: ['0', '1', '2'] }, { key: 'uns/clusters_sizes', groups: 'clusters', categories: ['0', '1', '2'] }],
  });
  // A column the object does not have; a column of numbers holds no categories.
  const absent = COPY_NOTES.groupingAbsent({ slot: 'obs', key: 'leiden' });
  const without = fresh();
  without.order = without.order.filter(name => name !== 'leiden');
  without.columns.delete('leiden');
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], without)).rows, both('not-applied', absent));
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'count', ['0', '1'])], fresh())).rows.map(row => row[2]), [
    "uns['paga'] is by the groups of obs['count'], which this dataset does not hold as categories.",
    "uns['count_sizes'] is by the groups of obs['count'], which this dataset does not hold as categories.",
  ]);
  // A grouping the session computed: held to as the apply writes it, and not written when it is not.
  const LEIDEN = 'c'.repeat(64);
  const computedLeiden = { computedColumn: async ({ key }) => (key === 'leiden' ? fresh().columns.get('leiden') : null) };
  assert.deepEqual((await rowsOf([clustering(LEIDEN, 'leiden'), abstraction(PAGA, 'leiden', ['0', '1', '2'])], without, overlays(), computedLeiden)).rows,
    [['obs/leiden', 'write', null], ...both('write')]);
  assert.deepEqual((await rowsOf([clustering(LEIDEN, 'leiden'), abstraction(PAGA, 'leiden', ['0', '1', '2'])], fresh(), overlays(), computedLeiden)).rows, [
    ['obs/leiden', 'not-applied', COPY_NOTES.takenElement({ slot: 'obs', key: 'leiden' })],
    ...both('not-applied', COPY_NOTES.groupingNotApplied({ slot: 'obs', key: 'leiden' })),
  ]);
  // A modality's own: by its modality's column (read as the page presents it, rna:leiden), written where the
  // modality has it with the categories recorded, in order; the dataset's own column of that name is another.
  const ofModality = (status, note = null) => [['rna:uns/paga', status, note], ['rna:uns/leiden_sizes', status, note]];
  const modal = { ...fresh(), modalities: ['rna'] };
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'], 'rna')], modal)).rows,
    ofModality('not-applied', COPY_NOTES.groupingAbsent({ slot: 'obs', key: 'leiden', modality: 'rna' })));
  modal.elements.add('rna:obs/leiden');
  modal.columns.set('rna:leiden', { ...modal.columns.get('leiden') });
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'], 'rna')], modal, overlays([], [renamed('1', '0')]))).rows, ofModality('write'));
  modal.columns.set('rna:leiden', { kind: 'categorical', categories: ['0', '2', '1'], codes: Int8Array.of(0, 1, 2, 0, 1, 2), ordered: false });
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'], 'rna')], modal)).rows,
    ofModality('not-applied', staleNote(['0', '1', '2'], ['0', '2', '1'])));
  modal.columns.set('rna:leiden', { ...modal.columns.get('count') });
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'], 'rna')], modal)).rows.map(row => row[1]), ['not-applied', 'not-applied']);
  // One the object holds already from its result is held to its column as the apply leaves it: kept while the column
  // holds its categories (the object's own column too, where the grouping is not applied), taken off the object with
  // why by the apply that merges two of them, and out of the record; one held by none of its results is the object's.
  const merge = overlays([], [renamed('1', '0')]);
  const holding = (keys = ['uns/paga', 'uns/leiden_sizes'], more = []) => {
    const state = fresh();
    for (const name of keys) {
      const [, modality, slot, key] = /^(?:(\w+):)?(\w+)\/(.+)$/.exec(name);
      if (slot === 'uns' && modality === undefined) state.uns.set(key, [1]);
      else state.elements.add(name);
    }
    // Each element by the groups of leiden's categories, with that labeling, as the apply that wrote it recorded it.
    const follows = keys.map(key => ({ key, groups: 'leiden', categories: ['0', '1', '2'] }));
    state.cellucid = { [COMPUTED_KEY]: JSON.stringify([{ id: PAGA, code: resultCode('paga'), method: 'paga', recipe: { method: 'paga' }, keys, tables: [], follows }, ...more]) };
    return state;
  };
  const mergedNote = staleNote(['0', '1', '2'], ['0', '2']);
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], holding())).rows, both('unchanged'));
  assert.deepEqual((await rowsOf([clustering(LEIDEN, 'leiden'), abstraction(PAGA, 'leiden', ['0', '1', '2'])], holding(), overlays(), computedLeiden)).rows, [
    ['obs/leiden', 'not-applied', COPY_NOTES.takenElement({ slot: 'obs', key: 'leiden' })], ...both('unchanged'),
  ]);
  const stale = await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], holding(), merge);
  assert.deepEqual(stale.rows, both('remove', mergedNote));
  assert.deepEqual([stale.made.changes.uns.paga, stale.made.changes.uns.leiden_sizes], [null, null]);
  assert.deepEqual(stale.made.computed.left.map(ref => ref.key), ['paga', 'leiden_sizes']);
  assert.equal(stale.made.changes.cellucid[COMPUTED_KEY], '[]');
  assert.ok(stale.made.provenance !== null && !stale.made.provenance.skipped.some(entry => entry.name.startsWith('uns/')));
  const removedState = holding();
  applyChanges(removedState, stale.made.changes);
  assert.ok(!removedState.uns.has('paga') && !removedState.uns.has('leiden_sizes'));
  // A step that no longer mounts the result: held to the column by the labeling the object's record keeps. Kept while
  // the column holds those categories (a category renamed counts as itself), taken off the object by the apply that
  // merges two of them, and out of the record; one the object does not hold, or holds of its own, is left as it is.
  assert.deepEqual((await rowsOf([], holding(), overlays([], [renamed('2', 'two')]))).rows, []);
  const unmounted = await rowsOf([], holding(), merge);
  assert.deepEqual(unmounted.rows, both('remove', mergedNote));
  assert.deepEqual([unmounted.made.changes.uns.paga, unmounted.made.changes.uns.leiden_sizes], [null, null]);
  assert.equal(unmounted.made.changes.cellucid[COMPUTED_KEY], '[]');
  const notHeld = holding();
  notHeld.uns.delete('paga');
  assert.deepEqual((await rowsOf([], notHeld, merge)).rows, [['uns/leiden_sizes', 'remove', mergedNote]]);
  // A category an earlier apply renamed counts as itself, whether or not this step renames it too.
  const renamedEarlier = holding();
  renamedEarlier.columns.set('leiden', { ...renamedEarlier.columns.get('leiden'), categories: ['0', '1', 'two'] });
  renamedEarlier.cellucid[HISTORY_APPLIED_KEY] = JSON.stringify([{
    session_sha256: '0'.repeat(64), history: 't-0b7c6f0e-3c1a-4a52-9d1e-5f2b8c4a7e10', branch: 'b0', step: 's1', applied_at: '2026-11-05T10:00:00.000Z', cellucid_version: '0.9.7',
    package: 'python', columns: [], renamed: [{ kind: 'category', column: 'leiden', from: '2', to: 'two' }], skipped: [], expression: null, session: null,
  }]);
  assert.deepEqual((await rowsOf([], renamedEarlier)).rows, []);
  assert.deepEqual((await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], renamedEarlier)).rows, both('unchanged'));
  assert.deepEqual((await rowsOf([], renamedEarlier, merge)).rows, both('remove', staleNote(['0', '1', '2'], ['0', '2'])));
  // Another result of the step under the key, not applied over the earlier one's: the earlier one held to its column.
  const OTHER = 'e'.repeat(64);
  assert.deepEqual((await rowsOf([abstraction(OTHER, 'leiden', ['0', '1', '2'])], holding(), merge)).rows, [
    ['uns/paga', 'not-applied', COPY_NOTES.ownedElement({ slot: 'uns', key: 'paga' })], ['uns/leiden_sizes', 'not-applied', COPY_NOTES.ownedElement({ slot: 'uns', key: 'leiden_sizes' })],
    ...both('remove', mergedNote),
  ]);
  // Its grouping a clustering an earlier apply wrote, replaced with overwrite by one of other categories: removed.
  const L0 = 'd'.repeat(64);
  const replacing = holding(undefined, [{ id: L0, code: resultCode('leiden'), method: 'leiden', recipe: { method: 'leiden' }, keys: ['obs/leiden'], tables: [], follows: [] }]);
  // A computed column as the page presents it: the dataset's, or a modality's under `<modality>:<key>`.
  const fourGroups = { computedColumn: async ({ key }) => (key === 'leiden' || key === 'rna:leiden' ? { ...foreign.columns.get('leiden') } : null) };
  assert.deepEqual((await rowsOf([clustering(LEIDEN, 'leiden'), abstraction(PAGA, 'leiden', ['0', '1', '2'])], replacing, overlays(), fourGroups, { overwrite: true })).rows, [
    ['obs/leiden', 'replace', 'Written by an earlier apply from another computation; replaced.'],
    ...both('remove', staleNote(['0', '1', '2'], ['0', '1', '2', '3'])),
  ]);
  // A modality's own, its modality's grouping replaced: taken out of the modality's uns.
  const modalHolding = holding(['rna:uns/paga', 'rna:uns/leiden_sizes'], [{ id: L0, code: resultCode('leiden'), method: 'leiden', recipe: { method: 'leiden' }, keys: ['rna:obs/leiden'], tables: [], follows: [] }]);
  modalHolding.elements.add('rna:obs/leiden');
  const modalClustering = { ...clustering(LEIDEN, 'leiden'), elements: clustering(LEIDEN, 'leiden').elements.map(element => ({ ...element, modality: 'rna' })) };
  const modalStale = await rowsOf([modalClustering, abstraction(PAGA, 'leiden', ['0', '1', '2'], 'rna')], modalHolding, overlays(), fourGroups, { overwrite: true });
  assert.deepEqual(modalStale.rows.slice(1), ofModality('remove', staleNote(['0', '1', '2'], ['0', '1', '2', '3'])));
  assert.deepEqual(modalStale.made.changes.modalityUns, { rna: { paga: null, leiden_sizes: null } });
  assert.equal(modalStale.made.changes.uns?.paga, undefined);
  // In a save into the folder its grouping relabels only where an earlier save wrote the column; an element an
  // earlier save wrote is removed under its mark, the folder's own is a change only a copy makes.
  const folder = holding();
  earlierSave(folder, 'obs/leiden', L0);
  earlierSave(folder, 'uns/paga', PAGA);
  const inFolder = await rowsOf([abstraction(PAGA, 'leiden', ['0', '1', '2'])], folder, merge, {}, { inPlace: true });
  assert.deepEqual(inFolder.rows, [
    ['uns/paga', 'remove', mergedNote],
    ['uns/leiden_sizes', 'not-applied', COPY_NOTES.folderOwnFollower({ slot: 'uns', key: 'leiden_sizes' }, mergedNote)],
  ]);
  assert.deepEqual(inFolder.made.save.remove, [{ slot: 'uns', key: 'paga', modality: null, id: PAGA }]);
  assert.equal(inFolder.made.changes.uns?.paga, undefined);
  assert.deepEqual(inPlaceSummary(inFolder.made).removes, ['uns/paga']);
  assert.ok(inPlaceSummary(inFolder.made).copyOnly.includes('removing uns/leiden_sizes'));
  assert.deepEqual(JSON.parse(inFolder.made.changes.cellucid[COMPUTED_KEY]).map(entry => [entry.id.slice(0, 1), entry.keys]), [['b', ['uns/leiden_sizes']]]);
  // An element that follows a labeling and does not say which is the session's defect.
  const unsaid = abstraction(PAGA, 'leiden', ['0', '1', '2']);
  unsaid.elements = unsaid.elements.map(element => ({ ...element, about: { encoding: 'dict' } }));
  await assert.rejects(rowsOf([unsaid], fresh()), { code: 'copy-labeling-unnamed' });
});

test('what was computed by numbered clusters is written, and stays in the object, only beside those clusters: another run gives its clusters the same numbers, so their values say which they are', async () => {
  const [PAGA, DENSITY, FIRST, SECOND] = ['b', 'a', 'c', 'd'].map(letter => letter.repeat(64));
  const overlays = { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [] };
  const [column, names] = [{ slot: 'obs', key: 'leiden' }, ['0', '1', '2']];
  const changed = COPY_NOTES.groupingChanged(column);
  /** The clusters a run put under `leiden`, its values `of`. */
  const clusters = (id, of) => ({ ...clustering(id, 'leiden'), elements: clustering(id, 'leiden').elements.map(element => ({ ...element, digest: of })) });
  const readsOf = (result, of) => ({ ...result, clusters: { [result.recipe.inputs[0].role]: { of } } });
  const paga = of => readsOf(abstraction(PAGA, 'leiden', names), of);
  // A record that names the column and not its categories: where the cells of each group lie densest.
  const density = of => readsOf({
    id: DENSITY, code: resultCode('embedding-density'), method: 'embedding-density', asked: { type: 'compute.embedding-density', v: 1, params: {} }, summary: {},
    recipe: { method: 'embedding-density', scope: { cells: null, n: 6 }, inputs: [{ role: 'groupby', slot: 'obs', key: 'leiden', modality: null, from: { result: FIRST }, columns: null }] },
    elements: [{ slot: 'uns', key: 'umap_density_params', modality: null, role: 'params', structure: 'uns.record', digest: 'd', about: { encoding: 'dict' } }],
  }, of);
  const markersBy = (of, scores = null) => markersOf(['G1', 'G2', 'G1'], {
    groups: names, scores, metadata: { groupBy: 'leiden', grouping: { field: 'leiden', columns: [{ key: 'leiden', modality: null, made: true, of }], categories: names } },
  });
  const markers = markersBy('first');
  const file = await libraryFixture('signals-human', 'gene-sets');
  const enrichment = await enrichmentEnvelopeOf({
    markers, shown: MARKER_OPTIONS.defaults({}), options: enrichmentOptionsOf({ method: 'ora', minCells: 0, minSize: 1, geneSets: file.value }),
    file: { ...file, data: { sets: [{ name: 'Second', genes: ['G2'] }, { name: 'Both', genes: ['G1', 'G2'] }] } },
  });
  const [tested, none] = [analysesValue(markers, enrichment), { windows: [], docked: null }];
  const written = { kind: 'categorical', categories: names, codes: Int8Array.of(2, 1, 0, 2, 1, 0), ordered: false };
  /** A plan of `results` and `analysis` against `state`; its rows but those of what is presentation, a written one without the cells its result is of. */
  const planOf = async (results, analysis, state, options = {}) => {
    const made = await smallPlan(state, { computed: { results, inputs: {} }, 'field-overlays': overlays, analysis }, { carried: result => result.code, computedColumn: async () => written }, options);
    return { made, rows: made.plan.rows.filter(row => ['computed', 'analysis-result'].includes(row.kind)).map(row => [row.name, row.status, ['write', 'unchanged'].includes(row.status) ? null : row.note]) };
  };
  const without = () => {
    const state = { ...smallTarget(), elements: new Set() };
    state.order = state.order.filter(name => name !== 'leiden');
    state.columns.delete('leiden');
    return state;
  };
  const all = [paga('first'), density('first')];
  const each = (status, note = null) => ['uns/paga', 'uns/leiden_sizes', 'uns/umap_density_params', 'uns/rank_genes_groups', 'uns/enrichment'].map(name => [name, status, note]);

  // Beside the clusters they were computed by: written.
  const first = await planOf([clusters(FIRST, 'first'), ...all], tested, without());
  assert.deepEqual(first.rows, [['obs/leiden', 'write', null], ...each('write')]);
  // The clusters of another run stand under the name, as many and with the same numbers: none is written, and why.
  const replaced = await planOf([clusters(SECOND, 'second'), ...all], tested, without());
  assert.deepEqual(replaced.rows, [['obs/leiden', 'write', null], ...each('not-applied', changed)]);
  assert.deepEqual([replaced.made.changes.uns, replaced.made.changes.cellucid[ANALYSES_KEY]], [undefined, undefined]);
  // The object's record says of each by which it is.
  const { [COMPUTED_KEY]: computed, [ANALYSES_KEY]: analyses } = first.made.changes.cellucid;
  assert.deepEqual(JSON.parse(computed).flatMap(entry => entry.follows).map(({ key, groups, of }) => [key, groups, of]), [['uns/paga', 'leiden', 'first'], ['uns/leiden_sizes', 'leiden', 'first']]);
  assert.deepEqual(JSON.parse(analyses).map(entry => entry.clusters), [{ groups: 'leiden', of: 'first' }, { groups: 'leiden', of: 'first' }]);
  // A column of the object's own is no clusters of the session's: the ones the step holds not applied over it, or removed there.
  const other = COPY_NOTES.groupingNotApplied(column);
  assert.deepEqual((await planOf([clusters(FIRST, 'first'), ...all], tested, { ...smallTarget(), elements: new Set() })).rows,
    [['obs/leiden', 'not-applied', COPY_NOTES.takenElement(column)], ...each('not-applied', other)]);
  assert.deepEqual((await planOf(all, tested, { ...smallTarget(), elements: new Set() })).rows, each('not-applied', other));
  // Which clusters were read not known (their values were nowhere): by their names, as a column of names is.
  assert.deepEqual((await planOf([clusters(SECOND, 'second'), paga(null)], none, without())).rows.slice(1), each('write').slice(0, 2));

  // In the object already: kept while it holds those clusters, taken off by the apply that writes others over them,
  // whether or not the step still holds the results.
  const holding = without();
  for (const { slot, key } of first.made.computed.written.filter(ref => ref.slot === 'uns')) holding.uns.set(key, [slot]);
  holding.order.push('leiden');
  holding.columns.set('leiden', written);
  applyChanges(holding, first.made.changes);
  assert.deepEqual((await planOf([clusters(FIRST, 'first'), ...all], tested, holding, { overwrite: true })).rows, [['obs/leiden', 'unchanged', null], ...each('unchanged')]);
  assert.deepEqual((await planOf([], none, holding, { overwrite: true })).rows, []);
  const over = ['obs/leiden', 'replace', COPY_NOTES.replacedElement];
  const taken = await planOf([clusters(SECOND, 'second')], none, holding, { overwrite: true });
  assert.deepEqual(taken.rows, [over, ...each('remove', changed).filter(([name]) => name !== 'uns/umap_density_params')]);
  assert.deepEqual([taken.made.changes.uns.rank_genes_groups, taken.made.changes.uns.enrichment, taken.made.changes.cellucid[ANALYSES_KEY]], [null, null, '[]']);
  const stale = await planOf([clusters(SECOND, 'second'), ...all], tested, holding, { overwrite: true });
  assert.deepEqual(stale.rows.filter(([, status]) => status !== 'not-applied'), [over, ...each('remove', changed)]);
  assert.deepEqual(stale.rows.filter(([, status]) => status === 'not-applied'), each('not-applied', changed).slice(3));
  // Results of the new clusters take the place of the old ones'.
  const again = analysesValue(markersBy('second', [f32([3, 1, 0]), f32([5, 2, 2]), f32([0, 0, 0])]));
  assert.deepEqual((await planOf([clusters(SECOND, 'second')], again, holding, { overwrite: true })).rows.slice(-2),
    [['uns/rank_genes_groups', 'replace', COPY_NOTES.replacedAnalysis], ['uns/enrichment', 'remove', changed]]);
  // The same values by the new clusters are theirs from then on.
  const equal = await planOf([clusters(SECOND, 'second')], analysesValue(markersBy('second')), holding, { overwrite: true });
  assert.deepEqual(equal.rows.slice(-2), [['uns/rank_genes_groups', 'unchanged', null], ['uns/enrichment', 'remove', changed]]);
  assert.deepEqual(JSON.parse(equal.made.changes.cellucid[ANALYSES_KEY]).map(entry => [entry.key, entry.clusters.of]), [['rank_genes_groups', 'second']]);
  // A save into the folder takes off what an earlier save into it wrote; the folder's own is a change only a copy makes.
  for (const [name, id] of [['obs/leiden', FIRST], ['uns/rank_genes_groups', 'uns:rank_genes_groups']]) earlierSave(holding, name, id);
  const folder = await planOf([clusters(SECOND, 'second')], none, holding, { inPlace: true });
  assert.deepEqual(folder.rows.slice(-2), [
    ['uns/rank_genes_groups', 'remove', changed], ['uns/enrichment', 'not-applied', COPY_NOTES.folderOwnFollower({ slot: 'uns', key: 'enrichment' }, changed)],
  ]);
  assert.deepEqual(folder.made.save.remove, [{ slot: 'uns', key: 'rank_genes_groups', modality: null, id: 'uns:rank_genes_groups' }]);
  assert.deepEqual(JSON.parse(folder.made.changes.cellucid[ANALYSES_KEY]).map(entry => entry.key), ['enrichment']);
  // The clusters under another name: what is by them names them so, in the object's record too.
  const moved = { ...overlays, renamedFields: [{ source: 'obs', key: 'leiden', name: 'groups' }] };
  const renamed = await smallPlan(holding, { computed: { results: [clusters(FIRST, 'first')], inputs: {} }, 'field-overlays': moved, analysis: none }, { carried: result => result.code, computedColumn: async () => written });
  assert.deepEqual(JSON.parse(renamed.changes.cellucid[ANALYSES_KEY]).map(entry => entry.clusters), [{ groups: 'groups', of: 'first' }, { groups: 'groups', of: 'first' }]);
});

test('the follows rule over a field of the person\'s own an earlier apply wrote: replaced by the field with the same cells in each group, what is by it stays, under the categories\' new names; with other cells it is taken off the object', async () => {
  const PAGA = 'b'.repeat(64);
  const codes = Uint8Array.of(0, 1, 2, 0, 1, 2);
  const elements = ['uns/paga', 'uns/mine_sizes'];
  const follows = categories => elements.map(key => ({ key, groups: 'mine', categories }));
  // The object as an earlier apply of the field left it.
  const state = { ...smallTarget(), elements: new Set() };
  state.order.push('mine');
  state.columns.set('mine', { kind: 'categorical', categories: ['x', 'y', 'z'], codes: Int8Array.from(codes), ordered: false });
  for (const name of elements) state.uns.set(name.slice(4), [1]);
  state.cellucid = {
    [COMPUTED_KEY]: JSON.stringify([{ id: PAGA, code: resultCode('paga'), method: 'paga', recipe: { method: 'paga' }, keys: elements, tables: [], follows: follows(['x', 'y', 'z']) }]),
    [HISTORY_APPLIED_KEY]: JSON.stringify([{
      session_sha256: '0'.repeat(64), history: 't-0b7c6f0e-3c1a-4a52-9d1e-5f2b8c4a7e10', branch: 'b0', step: 's1', applied_at: '2026-11-05T10:00:00.000Z', cellucid_version: '0.9.7',
      package: 'python', columns: ['mine'], renamed: [], skipped: [], expression: null, session: null,
    }]),
  };
  const field = { id: 'user_cat_1', key: 'mine', kind: 'category' };
  const { values } = await readOwn(ownLabelsHeld({ ...field, categories: ['x', 'y', 'z'], codes: { cells: null, values: codes } }), { digest: null, n: 6, originals: null });
  const paga = abstraction(PAGA, 'mine', ['x', 'y', 'z']);
  paga.recipe = { ...paga.recipe, inputs: [{ role: 'groups', slot: 'obs', key: 'mine', modality: null, from: { own: 'd'.repeat(64) }, columns: null }] };
  paga.own = { groups: { field: field.id, values } };
  /** What the apply of the field, now of `categories` and `now`, does to the elements; `mounted`: whether the step mounts their result. */
  const applied = async (categories, now, mounted, options = {}) => {
    const userFields = [{
      ...field, source: 'obs', deleted: false, purged: false, createdAt: 0, sourceField: null, operation: { type: 'annotation' }, categories, codes: { cells: null, values: now },
      sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette: null,
    }];
    const made = await smallPlan(state, {
      computed: { results: mounted ? [paga] : [], inputs: {} }, 'field-overlays': { renamedFields: [], renamedCategories: [], deletedFields: [], userFields },
    }, { carried: result => result.code }, { overwrite: true, ...options });
    const record = made.changes.cellucid?.[COMPUTED_KEY];
    return {
      rows: made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status, row.note]),
      follows: record === undefined ? null : JSON.parse(record).flatMap(entry => entry.follows),
    };
  };
  const all = (status, note) => elements.map(name => [name, status, note]);
  const column = { slot: 'obs', key: 'mine' };
  const swapped = Uint8Array.of(1, 0, 2, 0, 1, 2);
  for (const mounted of [true, false]) {
    const kept = mounted ? all('unchanged', null) : [];
    assert.deepEqual(await applied(['x', 'y', 'z'], codes, mounted), { rows: kept, follows: null });
    assert.deepEqual(await applied(['x', 'Y', 'z'], codes, mounted), { rows: kept, follows: follows(['x', 'Y', 'z']) });
    // Not replaced, the column is the earlier apply's.
    assert.deepEqual(await applied(['x', 'y', 'z'], swapped, mounted, { overwrite: false }), { rows: kept, follows: null });
    assert.deepEqual(await applied(['x', 'y', 'z'], swapped, mounted), { rows: all('remove', COPY_NOTES.groupingChanged(column)), follows: [] });
  }
});

test('the records that name a column name each category as the object calls it once the apply is made, whatever it was called when they were computed: the object\'s own, a computed result\'s, a Marker genes and an Enrichment result\'s, applied once or again', async () => {
  const TREE = 'a'.repeat(64);
  /** A dendrogram as scanpy keeps it, its leaves in another order than the categories. */
  const treeOf = (groups, categories) => {
    const ordered = [categories[2], categories[0], categories[1]];
    return { groupby: [groups], linkage: [0.5, 1.5], categories_ordered: ordered, dendrogram_info: { ivl: [...ordered], leaves: [2, 0, 1] } };
  };
  const scope = { cells: null, n: 6 };
  /** A computed dendrogram by `groups`, whose categories were `categories` at its run. */
  const resultOf = (groups, categories, own = null) => ({
    id: TREE, code: resultCode('dendrogram'), method: 'dendrogram', asked: { type: 'compute.dendrogram', v: 1, params: {} }, summary: {},
    recipe: { method: 'dendrogram', scope, inputs: [{ role: 'groupby', slot: 'obs', key: groups, modality: null, from: own === null ? 'dataset' : { own: 'd'.repeat(64) }, columns: null }] },
    elements: [{ slot: 'uns', key: `dendrogram_${groups}`, modality: null, role: 'final', structure: 'uns.hierarchy', digest: 'd', about: { encoding: 'dict', groups, categories } }],
    ...(own === null ? {} : { own: { groupby: { ...own, categories } } }),
  });
  const renaming = (field, renames, columns = []) => ({
    renamedFields: columns.map(([key, name]) => ({ source: 'obs', key, name })), deletedFields: [], userFields: [],
    renamedCategories: renames.map(([category, name]) => ({ source: 'obs', field, category, name })),
  });
  /** Apply a step to `state`: its computed rows, and the leaves each dendrogram of the object names after. */
  const apply = async (state, results, overlays, history = null) => {
    const value = { results, inputs: {} };
    const made = await smallPlan(state, { computed: value, 'field-overlays': overlays, analysis: { windows: [], docked: null } }, { carried: result => result.code }, { history });
    // What the page presents over the object: the run's own values, by the names of the run, but for those left out.
    const left = new Set(made.computed.left.map(ref => ref.key));
    for (const { elements } of results) for (const { key, about } of elements) if (!left.has(key)) state.uns.set(key, treeOf(about.groups, about.categories));
    applyChanges(state, made.changes);
    const trees = Object.fromEntries([...state.uns].filter(([key]) => key.startsWith('dendrogram_')).map(([key, record]) => {
      assert.deepEqual(record.dendrogram_info.ivl, record.categories_ordered, key);
      return [key, record.categories_ordered];
    }));
    return { made, trees, rows: made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]) };
  };
  const fresh = () => ({ ...smallTarget(), elements: new Set() });
  const none = renaming('leiden', []);
  // A history begun on the copy, opened again.
  const LATER = 't-6e2d9b41-7c05-4f8a-9b3e-1d4c8a70f562';

  // A category renamed: in the object's own record and in the one the step brings, each by the names it holds.
  const state = fresh();
  state.uns.set('dendrogram_cell_type', treeOf('cell_type', ['B', 'T', 'NK']));
  state.uns.set('markers', { params: { groupby: 'cell_type', reference: 'NK' }, names: { $records: { rows: 1, fields: [{ name: 'B', values: ['G1'] }] } } });
  const named = { ...none, renamedCategories: [
    { source: 'obs', field: 'leiden', category: '2', name: 'two' }, { source: 'obs', field: 'cell_type', category: 'NK', name: 'Natural killer' }] };
  const first = await apply(state, [resultOf('leiden', ['0', '1', '2'])], named);
  assert.deepEqual(first.rows, [['uns/dendrogram_leiden', 'write']]);
  assert.deepEqual(first.trees, { dendrogram_cell_type: ['Natural killer', 'B', 'T'], dendrogram_leiden: ['two', '0', '1'] });
  assert.equal(state.uns.get('markers').params.reference, 'Natural killer');
  // The same step again: nothing changes, and the values the page presents over the record it wrote are named so too.
  const again = await apply(state, [resultOf('leiden', ['0', '1', '2'])], named);
  assert.deepEqual([again.rows, again.made.provenance], [[['uns/dendrogram_leiden', 'unchanged']], null]);
  assert.deepEqual(again.trees.dendrogram_leiden, ['two', '0', '1']);
  // Renamed further, by a step that does not mount the result; then computed on the copy opened again, by its names.
  assert.deepEqual((await apply(state, [], renaming('leiden', [['two', 'Two'], ['0', 'zero']]))).trees.dendrogram_leiden, ['Two', 'zero', '1']);
  const reopened = await apply(Object.assign(state, { uns: new Map(), cellucid: { [HISTORY_APPLIED_KEY]: state.cellucid[HISTORY_APPLIED_KEY] } }), [resultOf('leiden', ['zero', '1', 'Two'])], none, LATER);
  assert.deepEqual([reopened.rows, reopened.trees.dendrogram_leiden], [[['uns/dendrogram_leiden', 'write']], ['Two', 'zero', '1']]);
  // By the names of the first run, two renames ago, too.
  state.uns = new Map();
  state.cellucid = { [HISTORY_APPLIED_KEY]: state.cellucid[HISTORY_APPLIED_KEY] };
  const oldest = await apply(state, [resultOf('leiden', ['0', '1', '2'])], none, LATER);
  assert.deepEqual([oldest.rows, oldest.trees.dendrogram_leiden], [[['uns/dendrogram_leiden', 'write']], ['Two', 'zero', '1']]);

  // Two categories that take each other's names in one apply; the record each follows is told by the names' order.
  const swapped = fresh();
  assert.deepEqual((await apply(swapped, [resultOf('leiden', ['0', '1', '2'])], renaming('leiden', [['0', '1'], ['1', '0']]))).trees.dendrogram_leiden, ['2', '1', '0']);
  assert.deepEqual((await apply(swapped, [resultOf('leiden', ['0', '1', '2'])], renaming('leiden', [['0', '1'], ['1', '0']]))).rows, [['uns/dendrogram_leiden', 'unchanged']]);

  // The column renamed as well: the record is under its new key the first time and the second, and nothing is written again.
  const moved = fresh();
  const both = renaming('leiden', [['2', 'two']], [['leiden', 'clusters']]);
  assert.deepEqual((await apply(moved, [resultOf('leiden', ['0', '1', '2'])], both)).trees, { dendrogram_clusters: ['two', '0', '1'] });
  assert.deepEqual(moved.uns.get('dendrogram_clusters').groupby, ['clusters']);
  const second = await smallPlan(moved, { computed: { results: [resultOf('leiden', ['0', '1', '2'])], inputs: {} }, 'field-overlays': both, analysis: { windows: [], docked: null } }, { carried: result => result.code });
  assert.deepEqual(second.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]), [['uns/dendrogram_leiden', 'unchanged']]);
  assert.equal(second.provenance, null);
  // Two of its categories made one then: the record it moved to is taken off, under the key it has.
  const merged = await smallPlan(moved, { computed: { results: [resultOf('leiden', ['0', '1', '2'])], inputs: {} }, 'field-overlays': renaming('leiden', [['1', '0']], [['leiden', 'clusters']]), analysis: { windows: [], docked: null } }, { carried: result => result.code });
  assert.deepEqual(merged.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]), [['uns/dendrogram_clusters', 'remove']]);
  assert.equal(merged.changes.uns.dendrogram_clusters, null);

  // By a field of the person's own, renamed since with a category of it: its names now, the first time and again.
  const codes = Uint8Array.of(0, 1, 2, 0, 1, 2);
  const field = {
    id: 'user_cat_1', key: 'mine', kind: 'category', source: 'obs', deleted: false, purged: false, createdAt: 0, sourceField: null, operation: { type: 'annotation' },
    categories: ['x', 'y', 'z'], codes: { cells: null, values: codes }, sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette: null,
  };
  const { values } = await readOwn(ownLabelsHeld(field), { digest: null, n: 6, originals: null });
  const mine = resultOf('mine', ['x', 'y', 'z'], { field: field.id, values });
  const shown = { ...none, userFields: [{ ...field, key: 'Types', categories: ['x', 'Y', 'z'] }] };
  const owned = fresh();
  assert.deepEqual((await apply(owned, [mine], shown)).trees, { dendrogram_Types: ['z', 'x', 'Y'] });
  const ownAgain = await smallPlan(owned, { computed: { results: [mine], inputs: {} }, 'field-overlays': shown, analysis: { windows: [], docked: null } }, { carried: result => result.code });
  assert.deepEqual([ownAgain.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]), ownAgain.provenance], [[['uns/dendrogram_mine', 'unchanged']], null]);

  // A Marker genes result names its groups by the places it kept: the labels it showed at the run are of then.
  const markers = markersOf(['G1', 'G2', 'G1'], {
    groups: ['0', '1', '2'], reference: '1',
    metadata: { groupBy: 'leiden', grouping: { field: 'leiden', columns: [{ key: 'leiden', modality: null }], categories: ['0', '1', '2'] } },
  });
  // An enrichment made of it, its groups those tested, names them as the record beside it does.
  const file = await libraryFixture('signals-human', 'gene-sets');
  const enrichmentOf = result => enrichmentEnvelopeOf({
    markers: result, shown: MARKER_OPTIONS.defaults({}), options: enrichmentOptionsOf({ method: 'ora', minCells: 0, minSize: 1, geneSets: file.value }),
    file: { ...file, data: { sets: [{ name: 'Second', genes: ['G2'] }, { name: 'Both', genes: ['G1', 'G2'] }] } },
  });
  const setsNamed = ({ params, table }) => [params.groupby, table.$frame.columns.find(column => column.name === 'group').values];
  const analysis = analysesValue(markers, await enrichmentOf(markers));
  const tested = fresh();
  const step = renaming('leiden', [['0', 'zero'], ['1', 'one']], [['leiden', 'clusters']]);
  const namesOf = ({ params, names }) => [params.groupby, params.reference, names.$records.fields.map(each => each.name)];
  const ran = await smallPlan(tested, { computed: { results: [], inputs: {} }, 'field-overlays': step, analysis }, {});
  assert.deepEqual(namesOf(ran.changes.uns.rank_genes_groups), ['clusters', 'one', ['zero']]);
  assert.deepEqual(setsNamed(ran.changes.uns.enrichment), ['clusters', ['zero', 'zero']]);
  applyChanges(tested, ran.changes);
  const ranAgain = await smallPlan(tested, { computed: { results: [], inputs: {} }, 'field-overlays': step, analysis }, {});
  assert.deepEqual(analysisRows(ranAgain).map(row => row.status), ['unchanged', 'unchanged', 'not-applied']);
  // Renamed further on the copy opened again, by a step that holds neither result: the records the object holds follow.
  applyChanges(tested, (await smallPlan(tested, { computed: { results: [], inputs: {} }, 'field-overlays': renaming('clusters', [['zero', 'null']]), analysis: { windows: [], docked: null } }, {}, { history: LATER })).changes);
  assert.deepEqual(namesOf(tested.uns.get('rank_genes_groups')), ['clusters', 'one', ['null']]);
  assert.deepEqual(setsNamed(tested.uns.get('enrichment')), ['clusters', ['null', 'null']]);
  // Of a field of the person's own, by its names now while it says the same of each cell; else as at the run.
  const ownMarkers = async said => {
    const result = markersOf(['G1', 'G2', 'G1'], {
      groups: ['x', 'y', 'z'], reference: 'y',
      metadata: { groupBy: 'mine', grouping: { field: 'mine', columns: [{ key: 'mine', modality: null, user: field.id, ...said }], categories: ['x', 'y', 'z'] } },
    });
    return analysesValue(result, await enrichmentOf(result));
  };
  for (const [said, want] of [[{ values }, ['Types', 'Y', ['x']]], [{ values: 'of other cells' }, ['Types', 'y', ['x']]], [{}, ['Types', 'y', ['x']]]]) {
    const made = await smallPlan(fresh(), { computed: { results: [], inputs: {} }, 'field-overlays': shown, analysis: await ownMarkers(said) }, {});
    assert.deepEqual(namesOf(made.changes.uns.rank_genes_groups), want, JSON.stringify(said));
    assert.deepEqual(setsNamed(made.changes.uns.enrichment), [want[0], [want[2][0], want[2][0]]], JSON.stringify(said));
  }

  // A save into the folder that relabels a column an earlier save wrote writes the record of it again, naming it so.
  const folder = fresh();
  folder.uns.set('dendrogram_leiden', treeOf('leiden', ['0', '1', '2']));
  folder.cellucid = { [COMPUTED_KEY]: JSON.stringify([
    { id: 'c'.repeat(64), code: resultCode('leiden'), method: 'leiden', recipe: { method: 'leiden' }, keys: ['obs/leiden'], tables: [], follows: [] },
    { id: TREE, code: resultCode('dendrogram'), method: 'dendrogram', recipe: { method: 'dendrogram' }, keys: ['uns/dendrogram_leiden'], tables: [], follows: [{ key: 'uns/dendrogram_leiden', groups: 'leiden', categories: ['0', '1', '2'] }] },
  ]) };
  earlierSave(folder, 'obs/leiden', 'c'.repeat(64));
  earlierSave(folder, 'uns/dendrogram_leiden', TREE);
  const inPlace = overlays => smallPlan(folder, { computed: { results: [resultOf('leiden', ['0', '1', '2'])], inputs: {} }, 'field-overlays': overlays, analysis: { windows: [], docked: null } }, { carried: result => result.code }, { inPlace: true });
  const relabeled = await inPlace(renaming('leiden', [['2', 'two']]));
  assert.deepEqual(relabeled.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]), [['uns/dendrogram_leiden', 'replace']]);
  assert.deepEqual(relabeled.changes.groupingCategories.written['uns/dendrogram_leiden'].leiden.after, ['0', '1', 'two']);
  assert.deepEqual((await inPlace(none)).plan.rows.filter(row => row.kind === 'computed').map(row => row.status), ['unchanged']);
});

test('a category given a name no file holds as a key says what scanpy\'s records call it, once, where the file has such a record', async () => {
  const rowsOf = async (uns, names) => {
    const state = smallTarget();
    for (const key of uns) state.uns.set(key, [1]);
    const overlays = { renamedFields: [], renamedCategories: names.map(([category, name]) => ({ source: 'obs', field: 'cell_type', category, name })), deletedFields: [], userFields: [] };
    const { plan } = await smallPlan(state, { 'field-overlays': overlays });
    return plan.rows.filter(row => row.domain === 'field-overlays').map(row => [row.name, row.status, row.note]);
  };
  const both = ['scrublet', 'rank_genes_groups_2'];
  const note = COPY_NOTES.unheldKey('NK/T', 'NK_T', both);
  assert.equal(note, 'No file holds "NK/T" as a key beside this column\'s other categories: doublet scores by this column name it "NK_T", '
    + 'and a Marker genes record of its groups with the shares of cells (pts) keeps the names it had.');
  assert.deepEqual(await rowsOf(both, [['NK', 'NK/T'], ['T', 'Tc']]), [['NK/T', 'write', note], ['Tc', 'write', null]]);
  assert.deepEqual(await rowsOf(['scrublet'], [['NK', 'b']]), [['b', 'write', COPY_NOTES.unheldKey('b', 'b_2', ['scrublet'])]]);
  assert.deepEqual(await rowsOf(['paga'], [['NK', 'NK/T']]), [['NK/T', 'write', null]]);
});

test('what a result was computed by is found by the session\'s name for it, whatever earlier applies called it: a computed column and what follows it renamed again, two columns that exchanged names, and a column the object holds of its own', async () => {
  const LEIDEN = 'c'.repeat(64);
  const PAGA = 'b'.repeat(64);
  const CATEGORIES = ['0', '1', '2'];
  const step = (columns, categories = []) => ({
    deletedFields: [], userFields: [], renamedFields: columns.map(([key, name]) => ({ source: 'obs', key, name })),
    renamedCategories: categories.map(([field, category, name]) => ({ source: 'obs', field, category, name })),
  });
  const labels = { kind: 'categorical', categories: CATEGORIES, codes: Int8Array.of(0, 1, 2, 0, 1, 2), ordered: false };
  const without = () => {
    const state = { ...smallTarget(), elements: new Set() };
    state.order = state.order.filter(name => name !== 'leiden');
    state.columns.delete('leiden');
    return state;
  };
  const both = [clustering(LEIDEN, 'leiden'), abstraction(PAGA, 'leiden', CATEGORIES)];
  const plan = (state, results, overlays, options = {}) => smallPlan(state, { computed: { results, inputs: {} }, 'field-overlays': overlays, analysis: { windows: [], docked: null } },
    { carried: result => result.code, computedColumn: async () => ({ ...labels }) }, options);
  const apply = async (state, results, overlays) => {
    const made = await plan(state, results, overlays);
    for (const { slot, key } of made.computed.written) {
      if (slot === 'obs') {
        state.order.push(key);
        state.columns.set(key, { ...labels });
      } else state.uns.set(key, key === 'paga' ? { groups: 'leiden', connectivities: [1, 0.5] } : [2, 2, 2]);
    }
    applyChanges(state, made.changes);
    return made.plan.rows.filter(row => row.kind !== 'presentation').map(({ name, from, status, note }) => [name, from[0] ?? null, status, note]);
  };
  const renamedNote = COPY_NOTES.renamedColumn;

  // A computed column the apply writes and renames, renamed again by the next: found where it is, with what follows it.
  const state = without();
  await apply(state, both, step([['leiden', 'clusters']], [['leiden', '0', 'T']]));
  assert.deepEqual(await apply(state, both, step([['leiden', 'states']], [['leiden', '0', 'T cells']])), [
    ['obs/leiden', null, 'unchanged', null], ['uns/paga', null, 'unchanged', null], ['uns/leiden_sizes', null, 'unchanged', null],
    ['states', 'clusters', 'write', renamedNote], ['T cells', 'T', 'write', null],
  ]);
  assert.deepEqual([state.order.slice(-1), state.columns.get('states').categories, state.uns.get('paga').groups, state.uns.has('states_sizes')], [['states'], ['T cells', '1', '2'], 'states', true]);
  // A step before the result says nothing of the column it made: its names stay.
  assert.deepEqual(await apply(state, [], step([])), []);
  assert.deepEqual(state.columns.get('states').categories, ['T cells', '1', '2']);

  // Two columns that exchanged names in an earlier apply: a result by one of them is by the session's, and is not
  // written under a name the other has now.
  const exchanged = { ...smallTarget(), elements: new Set() };
  exchanged.columns.set('cell_type', { ...exchanged.columns.get('cell_type'), categories: ['0', '1', '2'] });
  const swap = step([['leiden', 'cell_type'], ['cell_type', 'leiden']]);
  await apply(exchanged, [], swap);
  const later = await apply(exchanged, [abstraction(PAGA, 'leiden', CATEGORIES)], swap);
  const note = COPY_NOTES.groupingName({ slot: 'obs', key: 'cell_type' }, 'leiden');
  assert.deepEqual(later, [
    ['uns/paga', null, 'not-applied', note], ['uns/leiden_sizes', null, 'not-applied', note],
    ['cell_type', 'leiden', 'unchanged', null], ['leiden', 'cell_type', 'unchanged', null],
  ]);

  // A computed column that is not applied (the object holds another of its own under the key): what the session calls
  // it and its categories, and its colors, are not that other column's.
  const own = { ...smallTarget(), elements: new Set() };
  const colors = { views: [[datasetRecolor('leiden', ['T', '#123456'])]] };
  const kept = await smallPlan(own, { computed: { results: [both[0]], inputs: {} }, 'field-overlays': step([['leiden', 'clusters']], [['leiden', '0', 'T']]), colors, analysis: { windows: [], docked: null } }, { carried: result => result.code });
  const unapplied = COPY_NOTES.unappliedColumn('leiden');
  assert.deepEqual(kept.plan.rows.filter(row => ['column-renamed', 'categories-renamed', 'column-colors'].includes(row.kind)).map(row => [row.name, row.status, row.note]), [
    ['clusters', 'not-applied', unapplied], ['T', 'not-applied', unapplied], ['leiden', 'not-applied', unapplied],
  ]);
  assert.deepEqual([kept.changes.obs, kept.provenance], [[], null]);

  // The session opened on the copy, a name of it renamed there: the two renames are of one category, applied once or again.
  const opened = { ...smallTarget(), elements: new Set() };
  await apply(opened, [], step([], [['leiden', '0', 'T']]));
  const chained = step([], [['leiden', '0', 'T'], ['leiden', 'T', 'T cells']]);
  assert.deepEqual(await apply(opened, [], chained), [['T cells', 'T', 'write', null]]);
  assert.deepEqual((await apply(opened, [], chained)).map(row => row[2]), ['unchanged', 'unchanged']);
  // Its first rename taken back there, by the name the copy holds.
  assert.deepEqual(await apply(opened, [], step([], [['leiden', 'T', 'Lymphocytes']])), [['Lymphocytes', 'T cells', 'write', null]]);
  assert.deepEqual(opened.columns.get('leiden').categories, ['Lymphocytes', '1', '2']);

  // A save into the folder writes over what the save before it relabeled.
  const folder = without();
  await apply(folder, [both[0]], step([], [['leiden', '0', 'T']]));
  earlierSave(folder, 'obs/leiden', LEIDEN);
  const again = await plan(folder, [both[0]], step([], [['leiden', '0', 'T cells'], ['cell_type', 'T', 'Tc']]), { inPlace: true });
  assert.deepEqual(again.plan.rows.filter(row => row.domain === 'field-overlays').map(row => [row.name, row.from[0], row.status, row.note]), [
    ['T cells', 'T', 'write', null], ['Tc', 'T', 'not-applied', COPY_NOTES.inPlaceRelabel('cell_type')],
  ]);
});

test('a table names its labeling\'s categories as its column does once the apply is made: written from the names its result records, kept under those the object\'s column has, a field of the person\'s own by the field\'s, and a save into the folder writes over an earlier save\'s only', async () => {
  const TABLE = 'a'.repeat(64);
  const code = `liana:${'0'.repeat(16)}`;
  const about = { encoding: 'dataframe', shape: [4, 3], columns: ['source', 'target', 'rank'], dtypes: [null, null, '<f4'], labels: ['source', 'target'], groups: 'leiden', categories: ['0', '1', '2'] };
  const tableOf = (modality = null, more = {}) => ({
    id: TABLE, code, method: 'liana', asked: { type: 'compute.liana', v: 1, params: {} },
    recipe: { method: 'liana', scope: { cells: null, n: 6 }, inputs: [{ role: 'groups', slot: 'obs', key: 'leiden', modality, from: 'dataset', columns: null }] },
    elements: [{ slot: 'uns', key: 'liana_res', modality, role: 'final', structure: 'uns.table', digest: 'd', about: { ...about, ...more } }], summary: {},
  });
  /** The renames of categories, of `leiden` or by column. */
  const renames = names => {
    const byColumn = Object.values(names).every(name => typeof name === 'string') ? { leiden: names } : names;
    const renamedCategories = Object.entries(byColumn).flatMap(([field, to]) => Object.entries(to).map(([category, name]) => ({ source: 'obs', field, category, name })));
    return { renamedFields: [], renamedCategories, deletedFields: [], userFields: [] };
  };
  const fresh = () => ({ ...smallTarget(), elements: new Set() });
  const planOf = async (results, state, names = {}, options = {}) => {
    const made = await smallPlan(state, { computed: { results, inputs: {} }, 'field-overlays': renames(names) }, { carried: () => code }, options);
    return { made, rows: made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status, row.note]) };
  };
  const labels = ['source', 'target'];
  const follows = [{ key: 'uns/liana_res', groups: 'leiden', categories: ['0', '1', '2'], columns: labels }];

  const written = await planOf([tableOf()], fresh(), { 0: '1', 1: 'one' });
  assert.deepEqual(written.rows, [['uns/liana_res', 'write', null]]);
  assert.deepEqual(written.made.changes.tableNames, { 'uns/liana_res': { columns: labels, names: { 0: '1', 1: 'one' } } });
  assert.deepEqual(JSON.parse(written.made.changes.cellucid[COMPUTED_KEY])[0].follows, follows);
  // Nothing renamed: nothing to name anew. A modality's table is named by the modality's column.
  assert.equal((await planOf([tableOf()], fresh())).made.changes.tableNames, undefined);
  const modal = { ...fresh(), modalities: ['rna'] };
  modal.elements.add('rna:obs/leiden');
  modal.columns.set('rna:leiden', { ...modal.columns.get('leiden') });
  const ofModality = async names => {
    const { rows, made } = await planOf([tableOf('rna')], modal, names);
    return [rows, made.changes.tableNames];
  };
  assert.deepEqual(await ofModality({ leiden: { 0: 'zero' } }), [[['rna:uns/liana_res', 'write', null]], undefined]);
  assert.deepEqual(await ofModality({ 'rna:leiden': { 0: 'zero' } }), [[['rna:uns/liana_res', 'write', null]], { 'rna:uns/liana_res': { columns: labels, names: { 0: 'zero' } } }]);

  // Held, its column renamed by the apply that wrote it: named anew from the column's names, whether or not the step mounts it.
  const holding = () => {
    const state = fresh();
    state.columns.set('leiden', { ...state.columns.get('leiden'), categories: ['0', '1', 'two'] });
    state.uns.set('liana_res', [1]);
    state.cellucid = {
      [COMPUTED_KEY]: JSON.stringify([{ id: TABLE, code, method: 'liana', recipe: { method: 'liana' }, keys: ['uns/liana_res'], tables: ['uns/liana_res'], follows }]),
      [HISTORY_APPLIED_KEY]: JSON.stringify([{
        session_sha256: '0'.repeat(64), history: 't-1c8d7a1f-4d2b-4b63-8e2f-6a3c9d5b8f21', branch: 'b0', step: 's1', applied_at: '2026-11-05T10:00:00.000Z', cellucid_version: '0.9.7',
        package: 'python', columns: [], renamed: [{ kind: 'category', column: 'leiden', from: '2', to: 'two' }], skipped: [], expression: null, session: null,
      }]),
    };
    return state;
  };
  const held = await planOf([], holding(), { two: 'deux', 0: 'zero' });
  assert.deepEqual([held.rows, held.made.changes.tableNames], [[], { 'uns/liana_res': { columns: labels, names: { 0: 'zero', two: 'deux' } } }]);
  assert.equal((await planOf([], holding())).made.changes.tableNames, undefined);
  // The step's own result is what the copy reads: its text has the names it was computed by.
  assert.deepEqual((await planOf([tableOf()], holding())).made.changes.tableNames, { 'uns/liana_res': { columns: labels, names: { 2: 'two' } } });

  // Into the folder: an earlier save's column relabeled writes over an earlier save's table; the folder's own is left to a copy.
  const folder = ours => {
    const state = holding();
    earlierSave(state, 'obs/leiden', 'field:obs:f1');
    if (ours) earlierSave(state, 'uns/liana_res', TABLE);
    return state;
  };
  const over = await planOf([], folder(true), { 0: 'zero' }, { inPlace: true, mountedOnPath: new Set() });
  assert.deepEqual(over.made.save.replace.map(({ slot, key }) => `${slot}/${key}`).sort(), ['obs/leiden', 'uns/liana_res']);
  assert.deepEqual(over.made.changes.tableNames, { 'uns/liana_res': { columns: labels, names: { 0: 'zero' } } });
  // The step's own result, whose values are here, is written again and says so.
  const again = await planOf([tableOf()], folder(true), { 0: 'zero' }, { inPlace: true, mountedOnPath: new Set() });
  assert.deepEqual([again.rows.map(([name, status]) => [name, status]), again.made.changes.tableNames],
    [[['uns/liana_res', 'replace']], { 'uns/liana_res': { columns: labels, names: { 0: 'zero', 2: 'two' } } }]);
  const kept = await planOf([], folder(false), { 0: 'zero' }, { inPlace: true, mountedOnPath: new Set() });
  const note = COPY_NOTES.groupingRenamed({ slot: 'obs', key: 'leiden', modality: null });
  assert.deepEqual([kept.rows, kept.made.changes.tableNames], [[['uns/liana_res', 'not-applied', COPY_NOTES.folderOwnFollower({ slot: 'uns', key: 'liana_res' }, note)]], undefined]);

  // A table's columns are held to the names a store takes, as a frame's are.
  await assert.rejects(planOf([tableOf(null, { columns: ['source', 'target', '_index'] })], fresh()), { code: 'computed-frame-index-name' });
});

test('a program a person named is named so in the usages of the cells, the scores of the genes and an enrichment of the programs, through one apply after another', async () => {
  const shared = JSON.parse(readFileSync(COMPUTED_COLUMN_NAMES_PATH, 'utf8'));
  const result = {
    id: shared.result, code: '', method: 'gene-programs', asked: { type: 'compute.gene-programs', v: 1, params: {} },
    recipe: { method: 'gene-programs', params: {}, inputs: [], scope: { cells: null, n: shared.cells }, seed: 0, keys: {} },
    elements: shared.elements.map(({ slot, key, modality, role, structure, about }) => ({ slot, key, modality, role, structure, digest: 'd', about })), summary: {},
  };
  const { enrichment } = shared;
  // The step's analyses as the page holds them, its typed arrays as such.
  const arraysOf = { Float32Array, Float64Array, Int32Array, Uint8Array, Uint16Array, Uint32Array };
  const analysis = JSON.parse(JSON.stringify(shared.analysis), (_, value) => (value?.$typed === undefined ? value : arraysOf[value.$typed].from(value.values)));
  const names = shared.elements.map(({ slot, key }) => `${slot}/${key}`);
  const [run] = shared.elements.map(element => element.about.columns);
  const OTHER = 't-1c8d7a1f-4d2b-4b63-8e2f-6a3c9d5b8f21';
  const planOf = (state, { history = 'one', renamed }, options = {}) => smallPlan(state, {
    computed: { results: [result], inputs: {} }, analysis,
    'field-overlays': {
      renamedFields: Object.entries(renamed).map(([from, to]) => ({ source: 'obs', key: `X_cnmf[${from}]`, name: `X_cnmf[${to}]`, of: 'd' })), renamedCategories: [], deletedFields: [], userFields: [],
    },
  }, { carried: () => '' }, { history: history === 'one' ? null : OTHER, ...options });
  const fresh = () => ({ ...smallTarget(), elements: new Set(), tables: new Map() });

  let state = fresh();
  for (const apply of shared.applies) {
    if (apply.fresh) state = fresh();
    if (apply.held === null) {
      state = fresh();
      for (const name of names) {
        state.elements.add(name);
        state.tables.set(name, ['mine']);
      }
    } else if (apply.held !== undefined) for (const name of names) state.tables.set(name, apply.held);
    const made = await planOf(state, apply);
    assert.deepEqual(made.plan.rows.filter(row => row.kind === 'column-renamed').map(({ name, from: [from], status, note }) => ({ name, from, status, note })), apply.rows, apply.name);
    // What the copy writes of each table: the names the plan gives it, else those of the result it reads.
    for (const { slot, key } of made.computed.written) state.tables.set(`${slot}/${key}`, [...run]);
    assert.deepEqual(analysisRows(made).filter(row => row.kind === 'analysis-result').map(row => row.status), [apply.enriched.status], apply.name);
    applyChanges(state, made.changes, made.computed.written);
    for (const [name, columns] of Object.entries(made.changes.tableColumns ?? {})) state.tables.set(name, columns);
    const { params, table: { $frame: rows } } = state.uns.get(enrichment.key);
    assert.deepEqual(Object.fromEntries(Object.keys(enrichment.params).map(key => [key, params[key]])), enrichment.params);
    const cells = name => rows.columns.find(column => column.name === name).values;
    assert.deepEqual([cells('group'), [...new Set(cells('set'))].sort()], [apply.enriched.groups, [...enrichment.sets].sort()], apply.name);
    if (apply.columns !== null) for (const name of names) assert.deepEqual(state.tables.get(name), apply.columns, `${apply.name}: ${name}`);
    // A copy reads a table it holds from the result the page shows, by the run's names: told the names even where none changes.
    if (apply.columns !== null && apply.held === undefined && apply.columns.some((name, place) => name !== run[place])) {
      assert.deepEqual(made.changes.tableColumns, Object.fromEntries(names.map(name => [name, apply.columns])), apply.name);
    }
  }

  // Into the folder: an earlier save's tables are written over with the new name, one the folder holds unmarked keeps its own.
  for (const ours of [true, false]) {
    const folder = fresh();
    const first = await planOf(folder, { renamed: {} });
    applyChanges(folder, first.changes, first.computed.written);
    for (const name of names) {
      folder.tables.set(name, [...run]);
      if (ours) earlierSave(folder, name, result.id);
    }
    const save = await planOf(folder, { renamed: { 'Program 2': 'Interferon' } }, { inPlace: true, mountedOnPath: new Set() });
    const rows = save.plan.rows.filter(row => row.kind === 'column-renamed').map(row => [row.name, row.status, row.note]);
    const named = 'X_cnmf[Interferon]';
    if (ours) {
      assert.deepEqual(rows, [[named, 'write', COPY_NOTES.namedTableColumn(shared.elements, 'Interferon', 'Interferon')]]);
      assert.deepEqual(save.changes.tableColumns, Object.fromEntries(names.map(name => [name, ['Program 1', 'Interferon', 'Program 3']])));
      assert.deepEqual(save.save.replace.map(({ slot, key }) => `${slot}/${key}`).sort(), [...names].sort());
    } else {
      assert.deepEqual(rows, [[named, 'not-applied', COPY_NOTES.inPlaceRename('X_cnmf[Program 2]')]]);
      assert.equal(save.changes.tableColumns, undefined);
    }
  }

  // What the step needs of the dataset names no column a computation made.
  const { requires } = (await planOf(fresh(), shared.applies[0])).plan;
  assert.deepEqual(requires.obs.filter(key => key.startsWith('X_cnmf')), []);
});

test('a data frame a session file names is held to the frame rules before it is written: a column named as its index, or twice in letter case, is the session\'s defect', async () => {
  const frame = columns => ({
    id: 'd'.repeat(64), code: resultCode('palantir'), method: 'palantir', asked: { type: 'compute.palantir', v: 1, params: {} }, recipe: { method: 'palantir', scope: { cells: null, n: 6 }, inputs: [] },
    elements: [{ slot: 'obsm', key: 'palantir_fate_probabilities', modality: null, role: 'final', structure: 'obsm.table', digest: 'd', about: { encoding: 'dataframe', shape: [6, columns.length], columns } }],
    summary: {},
  });
  const plan = columns => smallPlan({ ...smallTarget(), elements: new Set() }, { computed: { results: [frame(columns)], inputs: {} } }, { carried: result => result.code });
  assert.deepEqual((await plan(['Alpha', 'Beta'])).plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]), [['obsm/palantir_fate_probabilities', 'write']]);
  await assert.rejects(plan(['_index', 'Beta']), { code: 'computed-frame-index-name' });
  await assert.rejects(plan(['Beta', 'beta']), { code: 'store-names-too-alike' });
  await assert.rejects(plan(['a/b']), { code: 'store-name-path' });
});

// ---------------------------------------------------------------------------
// Marker genes as scanpy keeps them

const GENES = expected.dataset.var_names.slice(0, 3);
const markersEnvelope = (options = {}) => markersOf(GENES, options);
/** What such a result was computed on: 350 cells, every cell open, X as stored. */
const AS_STORED = Object.freeze({ cells: 350, scope: null, gene_sample: false, matrix: 'X', modality: null, values: null, fold_change: { mode: 'log1p', base: null, by: 'record' } });

/** A plan of the golden's head with the step's `analysis` (and `mapping`) values replaced. */
async function planAnalysesValue(analysis, state, { mapping = null, idOf = name => name, ...options } = {}) {
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const target = { ...copyTarget(state), geneIdOf: () => idOf };
  return planAnnDataCopy({
    choice, valueOf: domain => (domain === 'analysis' ? analysis : domain === 'mapping' && mapping !== null ? mapping : valueOf(choice, domain)),
    target, sessionSha256: expected.sha256, version: '0.9.7', ...options,
  });
}

const analysisRows = made => made.plan.rows.filter(row => row.domain === 'analysis');

test('a Marker genes result is written as scanpy keeps it: each tested group\'s genes by score, its statistics, the shares of cells, scanpy\'s words', async () => {
  const state = goldenTarget();
  const made = await planAnalysesValue(analysesValue(markersEnvelope()), state);
  const [row, presentation] = analysisRows(made);
  assert.deepEqual(row, {
    kind: 'analysis-result', domain: 'analysis', name: 'uns/rank_genes_groups', column: null, from: [], cells: 350, status: 'write',
    note: COPY_NOTES.computedOn(350, 600, false),
  });
  assert.equal(presentation.note, ANALYSIS_NOTE);
  const [g0, g1, g2] = GENES;
  const records = fields => ({ $records: { rows: 3, fields } });
  assert.deepEqual(made.changes.uns.rank_genes_groups, {
    params: {
      groupby: 'cell_type', reference: 'rest', method: 'wilcoxon', use_raw: false, corr_method: 'benjamini-hochberg',
      tie_correct: true, cellucid_pvals: 'exact',
    },
    names: records([{ name: 'A', values: [g1, g0, g2] }, { name: 'B', values: [g2, g0, g1] }]),
    scores: records([{ name: 'A', values: f32([3, 1, Number.NaN]) }, { name: 'B', values: f32([5, 2, 2]) }]),
    logfoldchanges: records([{ name: 'A', values: f32([2, 0.5, Number.NaN]) }, { name: 'B', values: f32([4, 1, -1]) }]),
    pvals: records([{ name: 'A', values: f64([0.01, 0.1, Number.NaN]) }, { name: 'B', values: f64([0.001, 0.2, 0.3]) }]),
    pvals_adj: records([{ name: 'A', values: f64([0.03, 0.15, Number.NaN]) }, { name: 'B', values: f64([0.003, 0.3, 0.3]) }]),
    pts: { $frame: { index: [g0, g1, g2], columns: [{ name: 'A', values: f64([0.5, 0.25, 0]) }, { name: 'B', values: f64([0.1, 0.2, 0.3]) }] } },
    pts_rest: { $frame: { index: [g0, g1, g2], columns: [{ name: 'A', values: f64([0.05, 0.1, 0]) }, { name: 'B', values: f64([0.4, 0.5, 0.6]) }] } },
  });
  // What the copy writes is what `write/changes.js` takes.
  requireUnsValue(made.changes.uns.rank_genes_groups, "uns['rank_genes_groups']");
  assert.deepEqual(analysesApplied(made.changes.cellucid), [{ kind: 'markers', key: 'rank_genes_groups', code: goldenCodeOf('markers'), provenance: AS_STORED }]);
  assert.equal(made.provenance.skipped.some(entry => entry.kind === 'analysis-result'), false);

  // Against a reference group, on a layer: no rest to share; the gene names the var index's.
  const layered = await planAnalysesValue(analysesValue(markersEnvelope({ reference: 'B', metadata: { matrix: 'layer:counts', matrixRead: { matrix: 'layer:counts', modality: null }, method: 'ttest_overestim_var', correction: 'bonferroni' } })), goldenTarget(), {
    idOf: name => name,
  });
  const record = layered.changes.uns.rank_genes_groups;
  assert.deepEqual(record.params, { groupby: 'cell_type', reference: 'B', method: 't-test_overestim_var', use_raw: false, layer: 'counts', corr_method: 'bonferroni' });
  assert.deepEqual(record.names.$records.fields.map(field => field.name), ['A']);
  assert.deepEqual(record.pts.$frame.index, [...GENES]);
  assert.ok(!Object.hasOwn(record, 'pts_rest'));
  // The matrix is the one it read, not the one the step maps by then; its genes are named by the var index.
  const { session, valueOf } = await golden();
  const head = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const mapping = { ...valueOf(head, 'mapping'), expression: 'raw' };
  const idOf = name => `id_${name}`;
  const ofX = await planAnalysesValue(analysesValue(markersEnvelope()), goldenTarget(), { mapping, idOf });
  assert.equal(ofX.changes.uns.rank_genes_groups.params.use_raw, false);
  assert.deepEqual(ofX.changes.uns.rank_genes_groups.pts.$frame.index, GENES.map(idOf));
  assert.deepEqual(analysesApplied(ofX.changes.cellucid)[0].provenance, AS_STORED);
  const raw = await planAnalysesValue(analysesValue(markersEnvelope({ metadata: { matrixRead: { matrix: 'raw', modality: null } } })), goldenTarget());
  assert.equal(raw.changes.uns.rank_genes_groups.params.use_raw, true);
  // On a subsample, over the cells genes were read for: said, and the open cells named by their digest.
  const sampled = await planAnalysesValue(analysesValue(markersEnvelope({ cells: { digest: 'subsample', open: 400, of: 600 }, metadata: { geneSample: { cells: 400, of: 400, groups: [] } } })), goldenTarget());
  assert.equal(analysisRows(sampled)[0].note, COPY_NOTES.computedOn(350, 600, true));
  assert.deepEqual(analysesApplied(sampled.changes.cellucid)[0].provenance, { ...AS_STORED, scope: 'subsample', gene_sample: true });
});

test('a Marker genes result says the values it was tested on, where scanpy\'s params have no word for them: the total each cell was scaled to and where the cells\' own came from, log1p, and the matrix', async () => {
  const fixed = { rule: 'fixed', sum: 10_000, cells: null };
  const median = { rule: 'median', sum: 2471.5, cells: 600 };
  const summed = { totals: 'the sum of its 20 genes of X', field: null };
  const column = { totals: "obs['total_counts'] (over all genes)", field: 'total_counts' };
  for (const [values, said] of [
    [{ normalize: true, log1p: true, ...summed, target: fixed }, { normalize: true, log1p: true, target: fixed, totals: null }],
    [{ normalize: true, log1p: true, ...column, target: median }, { normalize: true, log1p: true, target: median, totals: 'total_counts' }],
    [{ normalize: true, log1p: false, ...summed, target: fixed }, { normalize: true, log1p: false, target: fixed, totals: null }],
    [{ normalize: false, log1p: true, totals: null, field: null, target: null }, { normalize: false, log1p: true, target: null, totals: null }],
  ]) {
    const matrixRead = { matrix: 'layer:counts', modality: 'rna' };
    const made = await planAnalysesValue(analysesValue(markersEnvelope({ metadata: { matrixRead, values } })), goldenTarget());
    const [applied] = analysesApplied(made.changes.cellucid);
    assert.deepEqual(applied.provenance, { ...AS_STORED, ...matrixRead, values: said });
    const note = analysisRows(made)[0].note;
    assert.equal(note, `${COPY_NOTES.computedOn(350, 600, false)} ${COPY_NOTES.testedOn(applied.provenance)}`);
    assert.ok(note.includes("mod['rna'].layers['counts']"), note);
    assert.equal(note.includes('log1p'), values.log1p, note);
    assert.equal(note.includes('2,471.5'), values.target?.rule === 'median', note);
    assert.equal(note.includes("obs['total_counts']"), values.field !== null, note);
    // scanpy's own params stay scanpy's.
    assert.deepEqual(Object.keys(made.changes.uns.rank_genes_groups.params).sort(), ['cellucid_pvals', 'corr_method', 'groupby', 'layer', 'method', 'reference', 'tie_correct', 'use_raw']);
  }
  // One that read the values as stored says no more than its cells.
  assert.equal(COPY_NOTES.testedOn(AS_STORED), null);
});

test('a Marker genes result says what its fold changes are made of where nothing else in the object does: a log1p undone that no record names, or none undone', async () => {
  for (const [foldChange, said] of [
    [{ mode: 'log1p', base: null, by: 'assumed' }, /undo log1p \(base e\), which the file does not record: the values are not counts and were taken for log1p ones, as scanpy takes them\.$/],
    [{ mode: 'stored', base: null, by: 'negative' }, /the log2 ratio of the means of the values as tested: no log1p was undone\.$/],
    [{ mode: 'stored', base: null, by: 'chosen' }, /no log1p was undone\.$/],
    // Somebody's word, either way.
    [{ mode: 'log1p', base: 2, by: 'set' }, /undo log1p \(base 2\), as set in Cellucid's Data mapping; the file does not say it\.$/],
    [{ mode: 'stored', base: null, by: 'set' }, /no log1p was undone, as set in Cellucid's Data mapping\.$/],
    // The file or the values say it: the base is in the record.
    [{ mode: 'log1p', base: 2, by: 'values' }, null],
    [{ mode: 'log1p', base: null, by: 'run' }, null],
  ]) {
    const made = await planAnalysesValue(analysesValue(markersEnvelope({ metadata: { foldChange } })), goldenTarget());
    const [applied] = analysesApplied(made.changes.cellucid);
    assert.deepEqual(applied.provenance, { ...AS_STORED, fold_change: foldChange });
    const [{ note }] = analysisRows(made);
    if (said === null) assert.equal(note, COPY_NOTES.computedOn(350, 600, false), JSON.stringify(foldChange));
    else assert.match(note, said);
  }
});

test('Marker genes results are numbered past keys the object holds, written once, replaced only with overwrite, and recorded', async () => {
  const state = goldenTarget();
  // A record of the object's own, in another letter case: kept, and the results take the next numbers.
  state.uns.set('Rank_Genes_Groups', { params: {} });
  const value = analysesValue(markersEnvelope(), markersEnvelope({ reference: 'B' }));
  const first = await planAnalysesValue(value, state);
  assert.deepEqual(analysisRows(first).map(row => [row.name, row.status]), [
    ['uns/rank_genes_groups_2', 'write'], ['uns/rank_genes_groups_3', 'write'], ['Analysis', 'not-applied'],
  ]);
  assert.ok(!Object.hasOwn(first.changes.uns, 'Rank_Genes_Groups'));
  applyChanges(state, first.changes);
  // The same state again: what the object holds of it is the same values, so nothing is written;
  // so too when its float32 statistics read back at double width, as an R object holds them.
  const again = await planAnalysesValue(value, state);
  assert.deepEqual(analysisRows(again).slice(0, 2).map(row => row.status), ['unchanged', 'unchanged']);
  const widened = item => (item instanceof Float32Array ? Float64Array.from(item) : ArrayBuffer.isView(item) || item === null || typeof item !== 'object' ? item
    : Array.isArray(item) ? item.map(widened) : Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, widened(entry)])));
  state.uns.set('rank_genes_groups_2', widened(state.uns.get('rank_genes_groups_2')));
  assert.deepEqual(analysisRows(await planAnalysesValue(value, state)).slice(0, 2).map(row => row.status), ['unchanged', 'unchanged']);
  assert.equal(again.changes.uns?.rank_genes_groups_2, undefined);
  assert.equal(again.changes.cellucid?.[ANALYSES_KEY], undefined);
  // A result run again with other values: kept without overwrite, replaced with it, its record updated.
  const rerun = analysesValue(markersEnvelope({ scores: [f32([9, 3, 0]), f32([2, 2, 5]), f32([0, 0, 0])] }), markersEnvelope({ reference: 'B' }));
  const kept = analysisRows(await planAnalysesValue(rerun, state));
  assert.deepEqual([kept[0].status, kept[0].note], ['not-applied', COPY_NOTES.ownedAnalysis('rank_genes_groups_2')]);
  assert.equal(kept[1].status, 'unchanged');
  const replaced = await planAnalysesValue(rerun, state, { overwrite: true });
  assert.deepEqual(analysisRows(replaced).slice(0, 2).map(row => [row.status, row.note]), [
    ['replace', COPY_NOTES.replacedAnalysis], ['unchanged', COPY_NOTES.computedOn(300, 600, false)],
  ]);
  assert.deepEqual(analysesApplied(replaced.changes.cellucid).map(entry => entry.key), ['rank_genes_groups_2', 'rank_genes_groups_3']);
  // A record that is not as an apply writes it is refused, never read loosely.
  state.cellucid = { ...state.cellucid, [ANALYSES_KEY]: '[{"kind": "markers"}]' };
  await assert.rejects(planAnalysesValue(value, state), { code: 'object-record' });
});

test('a Marker genes result left out of the session, of another layout, or with a group of no name is not written, and says why; one of a group no file has a column for is written without the shares; a gene the var names name twice is written as scanpy writes it', async () => {
  const envelope = markersEnvelope();
  const old = { kind: 'markers', version: 1, payload: { groupBy: 'cell_type' } };
  const made = await planAnalysesValue(analysesValue(leftOutResultOf(envelope), old, { kind: 'enrichment', leftOut: true, provenance: null }), goldenTarget());
  assert.deepEqual(analysisRows(made).map(row => [row.name, row.status, row.note]), [
    ['uns/rank_genes_groups', 'not-applied', COPY_NOTES.leftOutAnalysis('Marker genes')], ['uns/rank_genes_groups', 'not-applied', COPY_NOTES.unreadAnalysis('Marker genes')],
    ['uns/enrichment', 'not-applied', COPY_NOTES.leftOutAnalysis('Enrichment')], ['Analysis', 'not-applied', PRESENTATION_NOTE],
  ]);
  assert.ok(!Object.keys(made.changes.uns ?? {}).some(key => key.startsWith('rank_genes_groups')));
  assert.equal(made.changes.cellucid[ANALYSES_KEY], undefined);
  const nameless = await planAnalysesValue(analysesValue(markersEnvelope({ groups: ['', 'B', 'C'] })), goldenTarget());
  assert.deepEqual([analysisRows(nameless)[0].status, analysisRows(nameless)[0].note], ['not-applied', COPY_NOTES.namelessGroup('')]);
  // A group whose name is no file's column of `pts`: scanpy's record without `pts=True`, whose record arrays name it.
  for (const [groups, left] of [[['A/1', 'B', 'C'], 'A/1'], [['T', 't', 'C'], 't'], [['T', '_index', 'C'], '_index']]) {
    const state = goldenTarget();
    const value = analysesValue(markersEnvelope({ groups }));
    const { plan, changes } = await planAnalysesValue(value, state);
    const note = `${COPY_NOTES.computedOn(350, 600, false)} ${COPY_NOTES.sharesLeftOut(left)}`;
    assert.deepEqual([analysisRows({ plan })[0].status, analysisRows({ plan })[0].note], ['write', note]);
    const record = changes.uns.rank_genes_groups;
    assert.deepEqual(Object.keys(record), ['params', 'names', 'scores', 'logfoldchanges', 'pvals', 'pvals_adj']);
    assert.deepEqual(record.scores.$records.fields.map(field => field.name), groups.slice(0, record.scores.$records.fields.length));
    requireUnsValue(record, "uns['rank_genes_groups']");
    applyChanges(state, changes);
    assert.deepEqual(analysisRows(await planAnalysesValue(value, state)).map(row => [row.status, row.note])[0], ['unchanged', note]);
  }
  // Genes under one var name (10x symbols): the record names the var name each time, in `names` and `pts`' index, as
  // scanpy's does on those var names (a pandas index may repeat).
  const twice = await planAnalysesValue(analysesValue(markersEnvelope()), goldenTarget(), { idOf: () => 'same' });
  assert.equal(analysisRows(twice)[0].status, 'write');
  const together = twice.changes.uns.rank_genes_groups;
  assert.deepEqual(together.pts.$frame.index, ['same', 'same', 'same']);
  assert.deepEqual(together.names.$records.fields[0].values, ['same', 'same', 'same']);
  requireUnsValue(together, "uns['rank_genes_groups']");
  // An index that names a gene twice, shown made unique (RGS5-1): the record names var names, never a name the
  // copy's var names do not hold, as cellucid-python writes it (cellucid-r's data frame names a row once: it refuses).
  const shown = ['RGS5', 'RGS5-1', 'SOD2'];
  const { idOf } = geneIdentities({
    fields: shown.map((key, gene) => ({ key, path: `var/${gene}` })),
    geneNames: { source: null, filledFromIndex: 0, renamed: [['RGS5', 'RGS5-1']], ids: null },
  });
  const indexTwice = await planAnalysesValue(analysesValue(markersOf(shown)), goldenTarget(), { idOf });
  assert.equal(analysisRows(indexTwice)[0].status, 'write');
  assert.deepEqual(indexTwice.changes.uns.rank_genes_groups.pts.$frame.index, ['RGS5', 'RGS5', 'SOD2']);
});

test('a record array and a data frame in uns are checked whole before a copy begins', () => {
  const ok = { $records: { rows: 2, fields: [{ name: 'A', values: ['x', 'y'] }, { name: 'B', values: f32([1, 2]) }] } };
  requireUnsValue(ok, "uns['r']");
  assert.throws(() => requireUnsValue({ $records: { rows: 3, fields: ok.$records.fields } }, "uns['r']"), { code: 'copy-array-length' });
  assert.throws(() => requireUnsValue({ $records: { rows: 2, fields: [ok.$records.fields[0], ok.$records.fields[0]] } }, "uns['r']"), { code: 'copy-record-field-twice' });
  assert.throws(() => requireUnsValue({ $records: { rows: 2, fields: [] } }, "uns['r']"), { code: 'copy-record-array' });
  assert.throws(() => requireUnsValue({ $records: { rows: 1, fields: [{ name: 'A', values: [null] }] } }, "uns['r']"), { code: 'copy-array-type' });
  const frame = { $frame: { index: ['g1', 'g2'], columns: [{ name: 'A', values: f64([0.1, 0.2]) }] } };
  requireUnsValue(frame, "uns['f']");
  // An index may name a row twice, as a pandas index may.
  requireUnsValue({ $frame: { ...frame.$frame, index: ['g1', 'g1'] } }, "uns['f']");
  assert.throws(() => requireUnsValue({ $frame: { ...frame.$frame, columns: [{ name: 'A/B', values: f64([0, 0]) }] } }, "uns['f']"), { code: 'store-name-path' });
  requireUnsValue({ $frame: { ...frame.$frame, columns: [{ name: 'A', values: ['a', 'b'] }] } }, "uns['f']");
  assert.throws(() => requireUnsValue({ $frame: { ...frame.$frame, columns: [{ name: 'A', values: ['a', null] }] } }, "uns['f']"), { code: 'copy-array-type' });
});

// ---------------------------------------------------------------------------
// A save into the Zarr folder the dataset was opened from (the plan's in-place mode)

/** An element an earlier save into the folder wrote, as `copy-target.js` reads it: its record entry and its own mark. */
function earlierSave(state, name, id, { mark = id, held = true } = {}) {
  const [head, key] = [name.slice(0, name.indexOf('/')), name.slice(name.indexOf('/') + 1)];
  const element = held ? { slot: head, key, modality: null } : null;
  state.inPlace = [...(state.inPlace ?? []), { key: name, id, element, mark: held ? mark : null }];
  if (held && head === 'obs') {
    if (!state.order.includes(key)) state.order.push(key);
  } else if (held && head === 'uns') state.uns.set(key, ['#000000']);
  else if (held) state.elements.add(name);
}

/** What the folder's computed record says an earlier save wrote: `entries` as `[id, keys]`. */
function computedRecord(state, ...entries) {
  state.cellucid = { ...(state.cellucid ?? {}), [COMPUTED_KEY]: JSON.stringify(entries.map(([id, keys]) => ({ id, code: resultCode('pca'), method: 'pca', recipe: { method: 'pca' }, keys, tables: [], follows: [] }))) };
}

test('a save into the folder: what it lacks is written, an element an earlier save into it wrote is replaced, the folder\'s own never, and an element the state removed since is removed', async () => {
  const R = 'a'.repeat(64);
  const E = 'e'.repeat(64);
  const rowsOf = made => made.plan.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status, row.note]);
  // The computed results' elements (each marked by its result's id; the head's columns and records are its others).
  const ids = list => list.filter(({ id }) => /^[ae]{64}$/.test(id)).map(({ slot, key, id }) => `${slot}/${key}:${id.slice(0, 1)}`);
  // A folder that lacks every element: written, each marked with its result's id; no in_place among the changes.
  const fresh = await planComputedValue([decomposition(R)], goldenTarget(), { inPlace: true });
  assert.deepEqual(rowsOf(fresh).map(([name, status]) => [name, status]), [
    ['obsm/X_pca', 'write'], ['varm/PCs', 'write'], ['uns/pca', 'write'], ['var/highly_variable', 'write'],
  ]);
  assert.deepEqual(ids(fresh.save.write), ['obsm/X_pca:a', 'varm/PCs:a', 'uns/pca:a', 'var/highly_variable:a']);
  assert.deepEqual([fresh.save.replace, fresh.save.remove], [[], []]);
  assert.equal(fresh.save.changes, fresh.changes);
  assert.ok(!Object.hasOwn(fresh.changes.cellucid, 'in_place'));
  // An earlier save into the folder wrote X_pca from another result, both marks naming it: replaced without overwrite.
  const ours = goldenTarget();
  earlierSave(ours, 'obsm/X_pca', E);
  computedRecord(ours, [E, ['obsm/X_pca']]);
  const replaced = await planComputedValue([decomposition(R)], ours, { inPlace: true });
  assert.deepEqual(rowsOf(replaced)[0], ['obsm/X_pca', 'replace', REPLACED_IN_PLACE_NOTE]);
  assert.deepEqual(ids(replaced.save.replace), ['obsm/X_pca:e']);
  assert.ok(ids(replaced.save.write).includes('obsm/X_pca:a'));
  assert.deepEqual(JSON.parse(replaced.changes.cellucid[COMPUTED_KEY]).map(entry => [entry.id.slice(0, 1), entry.keys]), [
    ['a', ['obsm/X_pca', 'varm/PCs', 'uns/pca', 'var/highly_variable']],
  ], 'the earlier result holds nothing any more');
  // The same folder copied: an earlier apply's element, kept without overwrite.
  assert.equal(rowsOf(await planComputedValue([decomposition(R)], ours))[0][1], 'not-applied');
  // Another program rewrote it (its mark gone), or no save into the folder wrote it: the folder's own, overwrite or not.
  const rewritten = goldenTarget();
  earlierSave(rewritten, 'obsm/X_pca', E, { mark: null });
  computedRecord(rewritten, [E, ['obsm/X_pca']]);
  for (const target of [rewritten, (() => { const own = goldenTarget(); own.elements.add('obsm/X_pca'); return own; })()]) {
    const made = await planComputedValue([decomposition(R)], target, { inPlace: true, overwrite: true });
    assert.deepEqual(rowsOf(made)[0], ['obsm/X_pca', 'not-applied', COPY_NOTES.folderOwnElement({ slot: 'obsm', key: 'X_pca' })]);
    assert.ok(!ids(made.save.write).some(name => name.startsWith('obsm/X_pca')));
    assert.deepEqual(made.save.replace, []);
  }
  // An earlier save wrote X_old of a result the state mounted on its way here and no longer holds: removed, and its
  // record entry goes; a result no step on the way mounted (another visit's) is never removed.
  const removing = goldenTarget();
  earlierSave(removing, 'obsm/X_old', E);
  computedRecord(removing, [E, ['obsm/X_old']]);
  const removed = await planComputedValue([decomposition(R)], removing, { inPlace: true, mountedOnPath: new Set([E, R]) });
  assert.deepEqual(rowsOf(removed).at(-1), ['obsm/X_old', 'remove', REMOVED_IN_PLACE_NOTE]);
  assert.deepEqual(ids(removed.save.remove), ['obsm/X_old:e']);
  assert.deepEqual(JSON.parse(removed.changes.cellucid[COMPUTED_KEY]).map(entry => entry.id.slice(0, 1)), ['a']);
  const kept = await planComputedValue([decomposition(R)], removing, { inPlace: true, mountedOnPath: new Set([R]) });
  assert.ok(!rowsOf(kept).some(([, status]) => status === 'remove'));
  assert.deepEqual(kept.save.remove, []);
  assert.deepEqual(JSON.parse(kept.changes.cellucid[COMPUTED_KEY]).map(entry => entry.id.slice(0, 1)), ['e', 'a']);
  // A save that only removes still records itself.
  const only = await planComputedValue([], removing, { inPlace: true, mountedOnPath: new Set([E]) });
  assert.deepEqual(ids(only.save.remove), ['obsm/X_old:e']);
  assert.equal(only.changes.cellucid[COMPUTED_KEY], '[]');
  assert.ok(only.provenance !== null);
  // An element an earlier save wrote that the folder no longer holds (a replacing save stopped while it hid it)
  // leaves the record; its result's other elements stay.
  const stopped = goldenTarget();
  earlierSave(stopped, 'obsm/X_gone', E, { held: false });
  earlierSave(stopped, 'uns/kept', E);
  computedRecord(stopped, [E, ['obsm/X_gone', 'uns/kept']]);
  const tidied = await planComputedValue([decomposition(R)], stopped, { inPlace: true, mountedOnPath: new Set([R]) });
  assert.deepEqual(JSON.parse(tidied.changes.cellucid[COMPUTED_KEY])[0].keys, ['uns/kept']);
});

test('a save into the folder never renames, relabels or recolors the folder\'s own columns, says a copy does, and relabels one it wrote', async () => {
  const overlays = (renamedFields = [], renamedCategories = []) => ({ renamedFields, renamedCategories, deletedFields: [], userFields: [] });
  const relabel = (field, category, name) => ({ source: 'obs', field, category, name });
  const inPlace = { inPlace: true };
  // Renamed and relabeled own columns: not applied, nothing among the changes, each named as what a copy does.
  const own = await smallPlan(smallTarget(), {
    'field-overlays': overlays([{ source: 'obs', key: 'cell_type', name: 'celltype' }], [relabel('leiden', '1', 'one'), relabel('leiden', '2', 'one')]),
  }, {}, inPlace);
  const labelRows = own.plan.rows.filter(row => row.domain === 'field-overlays').map(row => [row.kind, row.status, row.note]);
  assert.deepEqual(labelRows, [
    ['column-renamed', 'not-applied', COPY_NOTES.inPlaceRename('cell_type')],
    ['categories-merged', 'not-applied', COPY_NOTES.inPlaceRelabel('leiden')],
    ['categories-merged', 'not-applied', COPY_NOTES.inPlaceRelabel('leiden')],
  ]);
  assert.deepEqual(own.changes.obs, []);
  assert.deepEqual(inPlaceSummary(own).copyOnly, ['renaming cell_type to celltype', 'merging 1 into one in leiden', 'merging 2 into one in leiden']);
  // A column an earlier save into the folder wrote is relabeled, replacing it under the id its marks name.
  const written = smallTarget();
  earlierSave(written, 'obs/leiden', 'field:obs:f1');
  const relabeled = await smallPlan(written, { 'field-overlays': overlays([], [relabel('leiden', '2', 'two')]) }, {}, inPlace);
  assert.equal(relabeled.plan.rows.find(row => row.kind === 'categories-renamed').status, 'write');
  assert.deepEqual(relabeled.changes.obs.map(change => [change.name, change.column.categories]), [['leiden', ['0', '1', 'two']]]);
  assert.deepEqual(relabeled.save.replace, [{ slot: 'obs', key: 'leiden', modality: null, id: 'field:obs:f1' }]);
  assert.deepEqual(relabeled.save.write.find(element => element.key === 'leiden'), { slot: 'obs', key: 'leiden', modality: null, id: 'field:obs:f1' });
  // A recolor of a column whose colors the folder holds of its own: not applied; one without colors adds them.
  const colors = { views: [[datasetRecolor('cell_type', ['T', '#123456'])]] };
  const held = smallTarget();
  held.uns.set('cell_type_colors', ['#111111', '#222222', '#333333']);
  const recolorRow = made => made.plan.rows.find(row => row.kind === 'column-colors');
  const kept = await smallPlan(held, { colors }, {}, inPlace);
  assert.deepEqual([recolorRow(kept).status, recolorRow(kept).note], ['not-applied', COPY_NOTES.folderOwnColors({ slot: 'uns', key: 'cell_type_colors', modality: null })]);
  assert.equal(kept.changes.uns?.cell_type_colors, undefined);
  assert.ok(!kept.save.write.some(element => element.key === 'cell_type_colors'));
  assert.deepEqual(inPlaceSummary(kept).copyOnly, ['recoloring cell_type']);
  const added = await smallPlan(smallTarget(), { colors }, {}, inPlace);
  assert.equal(recolorRow(added).status, 'write');
  assert.deepEqual(added.save.write.find(element => element.key === 'cell_type_colors'), { slot: 'uns', key: 'cell_type_colors', modality: null, id: 'uns:cell_type_colors' });
  assert.deepEqual(added.save.replace, []);
  // A field written beside colors the folder holds of its own under its name: the column is added, the colors
  // left to a copy (no row has them: they go with the column), said once.
  const { session, valueOf } = await golden();
  const choice = chooseStep(session.histories, { activeHistory: session.activeHistory });
  const n = expected.dataset.n_obs;
  const stray = goldenTarget();
  stray.uns.set('picked_colors', ['#000000']);
  const field = {
    id: 'f9', source: 'obs', kind: 'category', key: 'picked', deleted: false, purged: false, createdAt: 0, sourceField: null,
    operation: { type: 'annotation' }, categories: ['yes'], codes: { cells: null, values: Uint8Array.from({ length: n }, () => 0) },
    sourcePages: [], overlapStrategy: 'first', overlapLabel: null, intersectionLabels: null, uncoveredLabel: null, palette: ['#123456'],
  };
  const strayMade = await planAnnDataCopy({
    choice, sessionSha256: expected.sha256, version: '0.9.7', inPlace: true, target: copyTarget(stray),
    valueOf: domain => (domain === 'field-overlays' ? { ...overlays(), userFields: [field] } : valueOf(choice, domain)),
  });
  assert.ok(strayMade.save.write.some(element => element.key === 'picked'));
  assert.ok(!strayMade.save.write.some(element => element.key === 'picked_colors'));
  assert.equal(strayMade.changes.uns?.picked_colors, undefined);
  assert.deepEqual(strayMade.kept, [{ slot: 'uns', key: 'picked_colors', modality: null }]);
  assert.deepEqual(inPlaceSummary(strayMade).copyOnly, ["uns['picked_colors']"]);
  assert.ok(!inPlaceSummary(strayMade).leftOut.some(line => line.includes('picked_colors')));
  assert.ok(strayMade.leftOut.includes(COPY_NOTES.folderOwnColors({ slot: 'uns', key: 'picked_colors', modality: null })));
  // A copy of the same folder renames and recolors as ever, and never carries the folder's record of saves into it.
  const copied = smallTarget();
  copied.cellucid = { in_place: '[{"key":"obs/leiden","id":"field:obs:f1"}]' };
  const copy = await smallPlan(copied, { 'field-overlays': overlays([{ source: 'obs', key: 'cell_type', name: 'celltype' }]) });
  assert.equal(copy.plan.rows.find(row => row.kind === 'column-renamed').status, 'write');
  assert.equal(copy.changes.cellucid.in_place, null);
  assert.equal(copy.save, null);
});

test('saves into the folder at the golden\'s tips: the clusterings\' tip saved, then the quality checks\' tip: what it adds is written, leiden_R the first save wrote replaced by the cut\'s, its dendrogram removed, the rest of the same results unchanged, a result carried as its recipe left out', async () => {
  const { session, valueOf } = await golden();
  const state = goldenTarget();
  /** A save into the folder at a branch's tip, as the page makes one (what every step on its way mounted), its elements then marked in the folder. */
  const saveInPlace = async branch => {
    const choice = chooseStep(session.histories, { activeHistory: session.activeHistory, history: null, branch, step: null });
    const path = [...new Set(pathTo(choice.live, choice.step).map(step => step.after?.computed).filter(hash => typeof hash === 'string'))];
    const mountedOnPath = new Set(path.flatMap(hash => (session.values.get(hash)?.results ?? []).map(result => result.id)));
    const computed = valueOf(choice, 'computed');
    const made = await planAnnDataCopy({
      choice, valueOf: domain => valueOf(choice, domain), target: copyTarget(state, computed), sessionSha256: expected.sha256, version: '0.9.7', inPlace: true, mountedOnPath,
    });
    for (const element of made.save.write) if (computed.results.some(result => result.id === element.id)) earlierSave(state, `${element.slot}/${element.key}`, element.id);
    applyChanges(state, made.save.changes, [], computed);
    return made;
  };
  const first = await saveInPlace('Clustering');
  assert.deepEqual([first.save.replace, first.save.remove], [[], []], 'a folder no save wrote into: only written');
  const made = await saveInPlace('Quality');
  // The shared plan of the quality tip applied after the cut's; in place the cut was never saved, so the sub-clustering's
  // leiden_R the first save wrote is replaced under both marks, whatever overwrite says.
  const [[sub, replaced]] = Object.entries(expected.computed.replaced);
  const names = new Set(Object.keys(replaced));
  // The dendrogram the first save wrote is of the groups the cut refined: removed under its mark, with the shared
  // plan's why (the copy's sequence removed it at the cut's tip, and finds it absent here).
  const [[tree, removed]] = Object.entries(expected.computed.removed);
  const gone = new Set(Object.keys(removed));
  const shared = expected.apply.sequence.find(entry => entry.name === 'quality').rows.filter(row => row.kind === 'computed');
  const rows = plain(made.plan.rows).filter(row => row.kind === 'computed');
  assert.deepEqual(rows.map(row => [row.name, row.status, row.cells]),
    shared.map(row => [row.name, names.has(row.name) ? 'replace' : gone.has(row.name) ? 'remove' : row.status, row.cells]));
  for (const row of rows.filter(each => !names.has(each.name))) assert.equal(row.note, shared.find(each => each.name === row.name).note, row.name);
  assert.deepEqual(made.save.replace.map(element => [`${element.slot}/${element.key}`, element.id]), [...names].map(name => [name, sub]));
  assert.deepEqual(made.save.remove.map(element => [`${element.slot}/${element.key}`, element.id]), [...gone].map(name => [name, tree]));
  assert.deepEqual(inPlaceSummary(made).removes, [...gone]);
  // Every element of the quality checks the session carries is written, marked by the result that made it.
  const tip = valueOf(chooseStep(session.histories, { activeHistory: session.activeHistory, history: null, branch: 'Quality', step: null }), 'computed');
  // The branch's own results: those at its tip that the step it starts from does not hold.
  const { base } = session.histories.find(each => each.id === session.activeHistory).branches.find(each => each.name === 'Quality');
  const before = valueOf(chooseStep(session.histories, { activeHistory: session.activeHistory, step: base }), 'computed');
  const own = tip.results.filter(result => !before.results.some(each => each.id === result.id));
  assert.ok(own.length > 0, 'the Quality branch makes results of its own');
  for (const result of own) assert.ok(expected.computed.results.some(each => each.id === result.id), `the shared expected values hold ${result.method}'s result`);
  const quality = expected.computed.results.filter(result => result.carried && own.some(each => each.id === result.id));
  const written = new Set(made.save.write.map(element => `${element.slot}/${element.key}:${element.id}`));
  for (const result of quality) for (const name of result.keys) assert.ok(written.has(`${name}:${result.id}`), name);
});
