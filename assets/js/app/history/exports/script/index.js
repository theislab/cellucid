/**
 * @fileoverview A history as a script: the steps of a branch as Python a
 * person runs on their file with scanpy. Pure (importable in Node); this is
 * its only maker, so Python and R ask a viewer for it.
 *
 * - The steps are the ones the methods text tells, by the same numbers
 *   (`exports/methods.js` `stepsTold`), each under its sentence. A step that
 *   only set the options of an analysis has no block: the run holds them.
 * - What a step did is read from the state before and after it, not from its
 *   action: the results it computed (`script/computed.js`), the analyses it
 *   ran (`script/analyses.js`), the fields it changed (`script/fields.js`).
 *   So a step recorded with recording paused, or squashed, is in it too.
 * - One object is kept from step to step. `whole` holds every cell and
 *   `adata` the cells the steps read; when these change, what was computed
 *   is written back (`give_back`) and they are taken again, by the filters
 *   of the view as conditions on `obs` (`script/names.js`). Where every step
 *   reads every cell there is `adata` alone.
 * - A group is named by its text, as Cellucid shows it, and a file may hold it
 *   as a number or as yes and no: the columns whose groups the steps name are
 *   called so (`as_shown`) as the file is opened, and one a step wrote or the
 *   session holds before the first line that names them.
 * - The counts stay as they are: the values normalized from them are made
 *   once, in a layer.
 * - What the script cannot do is said by name, at its step and in the text
 *   that opens the script.
 *
 * @module app/history/exports/script
 */

import { EXPRESSION_TARGET_SUM, STORED_SETTING, effectiveTransform, keyParts } from '../../../../data/expression-transform.js';
import { fileFormatOfName, folderFormatOfName, titleOfName } from '../../../../data/input-formats.js';
import { countNoun, formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { ContractError } from '../../../../utils/errors.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { isObjectRecord } from '../../../../utils/exact-record.js';
import { AUTOMATIC_CELLS } from '../../../analysis/shared/cell-scope.js';
import { ANALYSIS_MODES } from '../../../analysis/options/analysis-modes.js';
import { INPUT_KINDS, inputOfRole, normalizeCode } from '../../../compute/methods/define-method.js';
import { methodOf } from '../../../compute/methods/index.js';
import { loggedValuesCode } from '../../../compute/methods/shared.js';
import { inputFormOf } from '../../../compute/recipe.js';
import { sameValue } from '../../../state/domains/same-value.js';
import { numberRanges, stepItem, stepsTold } from '../methods.js';
import { idNumber } from '../../model.js';
import { branchPath, citationOf } from '../step-text.js';
import { ANALYSES } from './analyses.js';
import { NUMBERS_ITS_GROUPS, resultLines } from './computed.js';
import { fieldEdits } from './fields.js';
import { asShownCode, cellsSaid, columnCode, elementName, fieldName, groupsNamed, pageCells, shownCells, tablesRead, totalsColumn } from './names.js';
import { HELPER_IMPORTS, PACKAGES, comment, commentLines, helpersCalled, python } from './python.js';

/** Where the library is when the page names no other. */
const LIBRARY = 'https://theislab.github.io/cellucid-library/library/';

/** How a file is opened, by its format (`data/input-formats.js`); `after`: what its object needs before the steps. */
const READERS = Object.freeze({
  h5ad: { read: file => `sc.read_h5ad(${file})` },
  zarr: { read: file => `ad.read_zarr(${file})` },
  h5mu: { read: file => `mudata.read_h5mu(${file})` },
  'mudata-zarr': { read: file => `mudata.read_zarr(${file})` },
  'tenx-h5': { read: file => `sc.read_10x_h5(${file})`, after: data => `${data}.var_names_make_unique()` },
  loom: { read: file => `sc.read_loom(${file})`, after: data => `${data}.var_names_make_unique()` },
});

/** The line of Python that opens a file of this name, or null: a compressed copy has none. */
function readerOf(name) {
  const told = folderFormatOfName(name) ?? fileFormatOfName(name);
  return told === null || Object.hasOwn(told, 'compression') || !Object.hasOwn(READERS, told.format) ? null : /** @type {Record<string, {read: (file: string) => string, after?: (data: string) => string}>} */ (READERS)[told.format];
}

/**
 * The name of the dataset's file, or what stands for it. A file no line of Python reads (an R object, a folder of a
 * matrix) is named as the .h5ad to make of it, and `from` says what it was opened from.
 */
function fileOf(source, dataset) {
  const named = source?.kind === 'file' ? source.name : source?.kind === 'link' ? source.locator.split(/[?#]/)[0].split('/').filter(part => part !== '').at(-1) ?? null : null;
  const known = [named, dataset?.name].find(name => name && readerOf(name) !== null);
  if (known) return { file: known, from: null };
  const stem = titleOfName(named ?? dataset?.name ?? 'data').replace(/[^A-Za-z0-9._-]+/g, '_');
  return { file: `${stem}.h5ad`, from: named };
}

/** Results a step made, each after the ones it read. */
function madeBy(before, after) {
  const known = new Set([...(before?.results ?? []).map(result => result.id)]);
  const made = (after?.results ?? []).filter(result => !known.has(result.id));
  const ids = new Map(made.map(result => [result.id, result]));
  const out = [];
  const take = result => {
    if (out.includes(result)) return;
    for (const input of result.recipe.inputs) if (ids.has(input.from.result) && input.from.result !== result.id) take(ids.get(input.from.result));
    out.push(result);
  };
  made.forEach(take);
  return out;
}

/** Whether a value of the state names categories of the obs column `key`: a rename, a filter, the cells of a run. */
function namesCategories(value, key, seen = new Set()) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value) || seen.has(value)) return false;
  seen.add(value);
  const field = value.field?.key ?? value.field ?? value.withinField ?? value.sourceField?.sourceKey;
  if (field === key && (value.category !== undefined || value.operation !== undefined
    || [value.categories, value.hidden, value.limits, value.withinCategories?.ids].some(list => list?.length > 0))) return true;
  return Object.values(value).some(each => namesCategories(each, key, seen));
}

/** Every analysis a state holds a result of, by the place it is shown in. */
function analysesOf(value) {
  const held = new Map();
  for (const mode of ANALYSIS_MODES) {
    const result = value?.docked?.modes[mode.id]?.result ?? null;
    if (result !== null) held.set(mode.id, { mode, result, settings: value.docked.modes[mode.id].settings });
  }
  for (const [index, { modeId, result, settings }] of (value?.windows ?? []).entries()) {
    const mode = ANALYSIS_MODES.find(each => each.id === modeId);
    if (mode !== undefined && result) held.set(`window ${index}`, { mode, result, settings });
  }
  return held;
}

/**
 * The script of a branch.
 *
 * @param {object} options
 * @param {object} options.history - A `History` record, its steps with their parameters
 * @param {string|null} [options.branch] - The branch (id or name), to its tip; what the history shows when null (`branchPath`)
 * @param {string|null} [options.to] - The last step covered, on the branch's path
 * @param {(stepId: string, domainId: string) => any} options.stateAt - A part of the state after a step (its shape
 *   suffices: `history.shapeAt`), null for one the history does not hold
 * @param {{has: (type: string) => boolean, get: (type: string) => {effect: string}}} options.catalog
 * @param {{name?: string|null, cells?: number|null, genes?: number|null}} [options.dataset]
 * @param {any} [options.source] - Where the dataset was opened from (`session/dataset-source-record.js`)
 * @param {string|null} [options.library] - Where the library is
 * @param {string|null} [options.version] - The Cellucid version
 * @param {string|null} [options.inFile] - The history's id, where it is not the one a session file saved now opens on
 * @param {boolean} [options.withheld] - For an agent while the dataset is set to names and summaries only (the steps
 *   given as `historyAsSent` says them): no number that may be one cell's own value
 * @returns {{text: string, left: Array<{step: number, what: string}>, packages: string[]}} `left`: what the script does not do
 */
export function historyScript({
  history, branch = null, to = null, stateAt, catalog, dataset = {}, source = null, library = null, version = null, withheld = false, inFile = null,
}) {
  if (history === null || typeof history !== 'object') throw new ContractError('export-history', 'A script needs the history');
  const { path, told, presentation } = stepsTold({ history, branch, to, catalog });
  const asked = { history, stateAt, dataset, source, library: library ?? LIBRARY, path, told, withheld };
  // Whether some cells are ever taken apart is known once the steps are written.
  let body = writeSteps(asked, 'whole');
  if (!body.parts) body = writeSteps(asked, 'adata');
  return wholeScript(body, { ...asked, branch: branchPath(history, { branch, to }).branch, presentation, version, inFile });
}

/** Whether a value of the state names the element `key` of the cells, or a column of it. */
function namesElement(value, key) {
  if (typeof value === 'string') return value === key || value.startsWith(`${key}[`);
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return false;
  return Object.values(value).some(each => namesElement(each, key));
}

/** The varm key of each gene's scores in the gene programs a run read by the name of their usages (`obsm/X_cnmf`); null where no result has them. */
function scoresOf(results, usages) {
  const made = [...results].find(({ elements }) => elements.some(element => `${element.slot}/${elementName(element)}` === usages));
  const scores = made?.elements.find(({ slot }) => slot === 'varm');
  return scores === undefined ? null : elementName(scores);
}

/** The steps as lines, `whole` the name of the object of every cell. */
function writeSteps({ stateAt, library, path, told, withheld }, whole) {
  /** @type {Array<{step: number, what: string}>} */
  const left = [];
  /** @type {string[]} */
  const lines = [];
  /** The layers of values the methods read, by what they are made of. @type {Map<string, string>} */
  const layers = new Map();
  /** Every name such a layer has had: a new one takes none of them. */
  const layerNames = new Set();
  /** The lines that make them of what the file holds, before any step. */
  const first = [];
  /** The layers the script's own steps write. */
  const madeLayers = new Set();
  /** What was read from the session file, by element: the state's value it was made of then. */
  const known = new Map();
  /** The analyses whose tables the script has made: an enrichment reads one. */
  const tables = new Set();
  /** What was said of a method whose numbers differ: once is enough. */
  const noted = new Set();
  /** The references cells are mapped onto, each a file of its own. */
  const references = new Set();
  /** Columns the script writes whose name no .h5ad can hold. */
  let slashed = false;
  /** Whether a step has no lines under its heading. */
  let bare = false;
  const quiet = [];
  let parts = false;
  // What `adata` holds: the conditions its cells were taken by (null: nothing yet), and whether its results are in `whole`.
  let held = { key: null, saved: true, stale: false };
  /** The conditions `shown` holds still: of columns nothing wrote to since. */
  let shown = null;
  /** The file's columns whose groups the steps name or are made by, called as Cellucid shows them where the file is opened. */
  const grouping = new Set();
  /** The columns that are not the file's: made by a step, by the person or read from the session. */
  const ours = new Set();
  /** Those of them that hold yes and no, or numbers as groups, and are not called as Cellucid shows them yet. */
  const unnamed = new Set();

  /** The obs columns the results of the script's own steps wrote. */
  const made = new Set();
  /** The layer some values of a matrix are kept in, made once: at the top of the script, or, of a layer a step writes, before the first step that reads them. */
  const layerOf = ({ matrix, sum, normalize, log1p, totals: column = null, clr = false }) => {
    // A column the script itself makes (QC metrics) sums the genes of the file, as scanpy does.
    const totals = column === null || made.has(column) ? null : column;
    const key = clr ? `${matrix}|clr` : `${matrix}|${normalize ? `${sum} ${totals}` : ''}|${log1p}`;
    if (!layers.has(key)) {
      const base = clr ? 'clr' : normalize ? log1p ? 'log1p_norm' : 'normalized' : 'log1p';
      let name = base;
      for (let number = 2; layerNames.has(name); number++) name = `${base}_${number}`;
      layerNames.add(name);
      const own = matrix.startsWith('layer:') ? matrix.slice('layer:'.length) : null;
      const from = own === null ? `${whole}.X` : `${whole}.layers[${python(own)}]`;
      const layer = [`layer=${python(name)}`];
      const values = { ...(sum === null ? {} : { target_sum: sum }), totals: totals === null ? { source: 'summed' } : { source: 'stored', key: totals } };
      const code = [
        `${whole}.layers[${python(name)}] = ${from}.copy()`,
        ...(clr ? loggedValuesCode({ totals: { source: 'clr' } }, whole, layer) : [
          ...(normalize ? normalizeCode(whole, values, layer).filter(line => !line.startsWith('import ')) : []),
          ...(log1p ? [`sc.pp.log1p(${whole}, ${layer[0]})`] : []),
        ]),
      ];
      layers.set(key, name);
      if (own !== null && madeLayers.has(own)) {
        giveBack();
        lines.push(comment(`The values read of ${own}, made once, beside it`), ...code);
        held = { ...held, stale: held.key !== null && held.key !== '' };
      } else first.push(...code);
    }
    return layers.get(key);
  };
  /** The layer argument of some values of a matrix (`X` or a layer) as a call takes it. */
  const layerArgument = (matrix, { normalize, log1p, sum, totals = null, clr = false }) => {
    if (normalize || log1p) return [`layer=${python(layerOf({ matrix, normalize, log1p, sum, totals, clr }))}`];
    return matrix.startsWith('layer:') ? [`layer=${python(matrix.slice('layer:'.length))}`] : [];
  };

  const giveBack = () => {
    if (!held.saved) lines.push(`give_back(adata, ${whole})`);
    held = { ...held, saved: true };
  };
  /** Read elements from the session file, as a step's state holds them; `made`: what they are of, by which one read before is known again. */
  const read = (step, elements, made) => {
    const news = elements.filter(({ slot, key }) => !known.has(`${slot}/${key}`) || !sameValue(known.get(`${slot}/${key}`), made));
    if (news.length === 0) return;
    giveBack();
    lines.push(`known = of_session(${python(step)})`, ...news.map(({ slot, key }) => `${whole}.${slot}[${python(key)}] = known.${slot}[${python(key)}]`));
    for (const { slot, key } of news) known.set(`${slot}/${key}`, made);
    held = { ...held, stale: held.key !== null && held.key !== '' };
  };
  const columns = names => names.map(key => ({ slot: 'obs', key }));
  /** The lines from here on name groups of these columns, each by the key the state has for it; `overlays`: what they are called then. */
  const nameGroups = (keys, overlays) => {
    const now = [];
    for (const key of keys) {
      if (unnamed.delete(key)) now.push(fieldName(overlays, { source: 'obs', key }));
      else if (!ours.has(key)) grouping.add(key);
    }
    if (now.length === 0) return;
    giveBack();
    lines.push(...asShownCode(whole, now));
    held = { ...held, stale: held.key !== null && held.key !== '' };
    if (shown !== null && now.some(name => shown.includes(python(name)))) shown = null;
  };
  /** The columns a result wrote: only its flags, yes and no, are no text. */
  const wroteBy = result => {
    for (const element of result.elements) {
      if (element.slot !== 'obs') continue;
      ours.add(elementName(element));
      if (element.structure === 'obs.flags') unnamed.add(elementName(element));
      else unnamed.delete(elementName(element));
    }
  };
  /** The key of the dataset's column called `name`. */
  const keyOf = (name, overlays) => overlays?.renamedFields.find(entry => entry.source === 'obs' && entry.name === name)?.key ?? name;
  /** Take the cells a step reads into `adata`; `rewrites`: its lines write over the matrix, so they need a copy. */
  const take = (conditions, { rewrites = false, count = null } = {}) => {
    const key = conditions.join(' & ');
    if (held.key === key && !held.stale && !(key === '' && rewrites)) return;
    if (key === '' && !rewrites) {
      giveBack();
      if (whole !== 'adata') lines.push(`adata = ${whole}`);
      held = { key, saved: true, stale: false };
      return;
    }
    parts = true;
    giveBack();
    if (key === '') lines.push(`adata = ${whole}.copy()`);
    else if (conditions.length === 1) lines.push(`adata = ${whole}[${conditions[0]}].copy()${cellsSaid(count)}`);
    else {
      if (shown !== key) lines.push('shown = (', ...conditions.map((condition, index) => `    ${index === 0 ? '' : '& '}${condition.includes(' | ') ? `(${condition})` : condition}`), ')');
      lines.push(`adata = ${whole}[shown].copy()${cellsSaid(count)}`);
      shown = key;
    }
    held = { key, saved: true, stale: false };
  };
  const computedOn = rewrites => {
    held = { ...held, saved: held.key === '' && !rewrites, stale: rewrites };
    shown = null;
  };

  /** The modality a state's genes are of, where the script holds another; the layer their values are shown from. */
  const elsewhere = state => {
    const modality = state('mapping')?.modality ?? null;
    return modality === main ? null : modality;
  };
  const genesShown = state => () => {
    const { modality = null, expression = 'X' } = state('mapping') ?? {};
    const { normalize, log1p, target } = effectiveTransform(state('expression') ?? STORED_SETTING, { holdsCounts: true, modality });
    return layerArgument(expression, { normalize, log1p, sum: withheld && target.rule === 'median' ? null : target.sum, totals: totalsShown, clr: target.rule === 'clr' });
  };
  /** The conditions of the cells a state shows, and what no condition can say of them. */
  const cellsShown = state => {
    const [filters, overlays] = [state('filters'), state('field-overlays')];
    nameGroups(groupsNamed({ filters, overlays }), overlays);
    const { conditions, left: notes } = shownCells({
      filters, visibility: state('visibility'), overlays, view: state('views')?.focus ?? 0, elsewhere: elsewhere(state), withheld,
    }, whole, genesShown(state));
    return { conditions, notes };
  };

  // The modality of a MuData the genes are read from: the one the script holds.
  const main = path.map(step => stateAt(step.id, 'mapping')?.modality ?? null).find(modality => modality !== null) ?? null;
  // The column the page takes each cell's total from: one rule for all it shows and computes.
  const totalsShown = path.flatMap(step => [
    ...(stateAt(step.id, 'computed')?.results ?? []).map(({ recipe }) => (recipe.params?.totals?.source === 'stored' ? recipe.params.totals.key : null)),
    ...[...analysesOf(stateAt(step.id, 'analysis')).values()].map(({ result }) => totalsColumn(result)),
  ]).find(column => column !== null) ?? null;

  const onPath = new Set(path.map(step => step.id));

  /** Whether a step after `step` reads an element of the cells: its cells, its fields, a run or an analysis. */
  const readLater = (step, { slot, key }) => path.slice(path.indexOf(step) + 1).some(later => ['field-overlays', 'filters', 'analysis'].some(domain => namesElement(stateAt(later.id, domain), key))
    || (stateAt(later.id, 'computed')?.results ?? []).some(({ recipe, asked }) => namesElement(asked?.params?.cells, key) || recipe.inputs.some(input => input.slot === slot && elementName(input) === key)));

  /** Whether a step after `step` names some of the categories a run of it gave. */
  const namedLater = (step, key) => {
    const seen = new Set();
    return path.slice(path.indexOf(step) + 1).some(later => ['field-overlays', 'filters', 'computed', 'analysis'].some(domain => namesCategories(stateAt(later.id, domain), key, seen)));
  };

  for (const { step, number } of told) {
    // What the step changed is told from the step recorded before it, whatever order the path is told in.
    const recorded = step.parent !== null && onPath.has(step.parent) ? step.parent : null;
    const was = domain => (recorded === null ? null : stateAt(recorded, domain));
    const now = domain => stateAt(step.id, domain);
    // A computation reads the state its cells and values were taken from; what changed while it ran is told after it.
    const taken = step.readAt !== null && onPath.has(step.readAt) ? step.readAt : null;
    const then = taken === null ? was : domain => stateAt(taken, domain);
    const heading = commentLines(`${number}. ${upperFirst(stepItem(step, { cited: false }))}.`);
    const say = what => {
      left.push({ step: number, what });
      return `#    Not here: ${what}.`;
    };
    /** @type {string[]} */
    const block = [];
    const start = lines.length;
    const overlays = was('field-overlays');
    /** The conditions of a choice of cells, as a step's state held it. */
    const cellsOf = (cells, state) => {
      if (isObjectRecord(cells)) {
        nameGroups([keyOf(cells.field, state('field-overlays'))], state('field-overlays'));
        return { conditions: [`${columnCode(whole, cells.field)}.isin(${python(cells.categories)})`], notes: [] };
      }
      if (typeof cells === 'string' && cells.startsWith('page:')) {
        const page = pageCells(state('highlights'), cells.slice('page:'.length), whole);
        if (page === null) return { conditions: [], notes: ['the cells of a highlight page that is gone'] };
        read(taken ?? recorded ?? step.id, columns(page.columns), state('highlights'));
        return { conditions: [page.condition], notes: [] };
      }
      if (cells !== 'visible') return { conditions: [], notes: [] };
      return cellsShown(state);
    };

    const fields = now('field-overlays');
    if (fields !== null && !sameValue(overlays, fields)) {
      for (const { key } of fields.userFields) ours.add(key);
      nameGroups(groupsNamed({ filters: null, overlays: fields }), overlays);
      const edits = fieldEdits({ before: overlays, after: fields, params: step.params, data: whole, layer: genesShown(was), elsewhere: elsewhere(was), withheld });
      block.push(...edits.left.map(say));
      if (edits.asked.length > 0) {
        read(step.id, columns(edits.asked), fields.userFields);
        const numbered = fields.userFields.filter(({ key, categories }) => edits.asked.includes(key) && categories?.some(name => typeof name !== 'string'));
        lines.push(...asShownCode(whole, numbered.map(({ key }) => key)));
      }
      if (edits.lines.length > 0) {
        giveBack();
        lines.push(...edits.lines);
        held = { ...held, stale: held.key !== null && held.key !== '' };
        if (shown !== null && edits.columns.some(name => shown.includes(python(name)))) shown = null;
      }
      slashed ||= edits.columns.some(name => name?.includes('/'));
      block.push(...lines.splice(start));
    }

    const computed = now('computed');
    const byId = new Map((computed?.results ?? []).map(result => [result.id, result]));
    for (const result of madeBy(was('computed'), computed)) {
      const written = resultLines({ result, resultOf: id => byId.get(id), overlays, layerOf, library: path => `${library}${path}`, main, withheld });
      // Another run numbers its groups otherwise, so a name given to one of them later would go to other cells.
      const numbered = NUMBERS_ITS_GROUPS.has(result.method) ? result.elements.find(({ slot, key }) => slot === 'obs' && namedLater(step, key)) : undefined;
      if (numbered !== undefined) {
        block.push(
          say(`${methodOf(result.method).title}: later steps name some groups of ${numbered.key} by their numbers, which another run gives to other cells, so Cellucid's are read from the session file`),
          ...written.lines.map(line => (line.startsWith('#') ? line : `# ${line}`)),
        );
        read(step.id, result.elements.filter(({ slot }) => slot === 'obs' || slot === 'obsm'), result.id);
        wroteBy(result);
        block.push(...lines.splice(start));
        continue;
      }
      const runs = written.lines.some(line => !line.startsWith('#'));
      if (written.reference) references.add(written.reference);
      for (const element of result.elements) if (element.slot === 'obs') made.add(elementName(element));
      if (runs) {
        const by = result.recipe.inputs.filter(input => input.slot === 'obs' && inputFormOf(input.from) !== 'own' && INPUT_KINDS[inputOfRole(methodOf(result.method), input.role)?.kind]?.groups === true);
        nameGroups(by.filter(({ key }) => typeof key === 'string').map(elementName), overlays);
      }
      const { conditions, notes } = runs
        ? cellsOf(result.asked?.params?.cells === AUTOMATIC_CELLS ? 'visible' : result.asked?.params?.cells, then) : { conditions: [], notes: [] };
      if (runs) take(conditions, { rewrites: written.rewrites, count: result.recipe.scope?.n ?? null });
      if (written.held.length > 0) read(step.id, written.held, result.id);
      block.push(...lines.splice(start), ...notes.map(say), ...written.notes.filter(note => !noted.has(note)).map(note => comment(`Not the same numbers: ${note}`)));
      written.notes.forEach(note => noted.add(note));
      block.push(...written.lines, ...written.left.map(say));
      if (runs) computedOn(written.rewrites);
      wroteBy(result);
      // A layer written anew: what was made of the one before it is not of this one.
      for (const { slot, key } of result.elements) {
        if (slot !== 'layers') continue;
        madeLayers.add(key);
        for (const from of [...layers.keys()]) if (from.startsWith(`layer:${key}|`)) layers.delete(from);
      }
      const later = (written.without ?? []).filter(element => readLater(step, element));
      if (later.length > 0) {
        read(step.id, later, result.id);
        block.push(comment('What a later step reads and no line here makes'), ...lines.splice(start));
      }
    }

    const ran = analysesOf(now('analysis'));
    const had = analysesOf(was('analysis'));
    const order = Object.keys(ANALYSES);
    const news = [...ran].filter(([place, { result }]) => !sameValue(had.get(place)?.result.provenance ?? null, result.provenance ?? null))
      .map(([, each]) => each).sort((a, b) => order.indexOf(a.mode.name) - order.indexOf(b.mode.name));
    for (const { mode, result, settings } of news) {
      const write = ANALYSES[mode.name];
      const options = { ...(settings?.options ?? {}), ...(result.provenance?.options ?? {}) };
      if (write === undefined) {
        block.push(say(`${mode.title}, which has no lines in this script`));
        continue;
      }
      const programs = options.source === 'programs' ? scoresOf(byId.values(), options.programs) : null;
      if (mode.name === 'enrichment' && (options.source === 'programs' ? programs === null : !tables.has(options.source))) {
        block.push(say(`${mode.title}, since the result it reads has no lines here`));
        continue;
      }
      const mapping = taken === null ? now : then;
      const foreign = elsewhere(mapping);
      if (foreign !== null && mode.name !== 'composition') {
        block.push(say(`${mode.title} of the modality ${foreign}: the script holds ${main}`));
        continue;
      }
      const scope = options.cells ?? (options.within === 'each' ? 'all' : options.within);
      const cells = scope === 'category' ? { field: options.withinField, categories: options.withinCategories?.ids ?? [] } : scope === AUTOMATIC_CELLS ? 'visible' : scope;
      const by = mode.options.entries.filter(({ key, names }) => names === 'obs' && mode.options.isVisible(key, options)).map(({ key }) => options[key]);
      nameGroups(by.filter(name => typeof name === 'string' && name !== '').map(name => keyOf(name, then('field-overlays'))), then('field-overlays'));
      const { conditions, notes } = cellsOf(cells, then);
      const totals = totalsColumn(result);
      const matrix = options.matrix === undefined || options.matrix === 'mapped' || options.matrix === 'auto' ? mapping('mapping')?.expression ?? 'X' : options.matrix;
      const values = keyParts(result.provenance?.values ?? 'raw') ?? { normalize: false, log1p: false, median: null };
      const written = write({
        options, values: result.provenance?.values ?? null, data: 'adata',
        layer: layerArgument(matrix, { ...values, sum: withheld && values.median !== null ? null : values.median ?? EXPRESSION_TARGET_SUM, totals }), totals: totals === null || made.has(totals) ? null : totals, file: `step_${number}`,
        filters: ran.get(options.source === 'markers' ? 'genesPanel' : 'differential')?.settings?.options ?? null,
        page: id => {
          const page = pageCells(then('highlights'), id, 'adata');
          if (page !== null) read(taken ?? recorded ?? step.id, columns(page.columns), then('highlights'));
          return page?.condition ?? null;
        },
        library: path => `${library}${path}`, tables: tablesRead(result), programs,
      });
      const cut = written.lines.some(line => /^adata = /.test(line));
      if (written.lines.length > 0) take(conditions, { rewrites: cut, count: result.provenance?.visible?.cells ?? null });
      block.push(...lines.splice(start), ...notes.map(say), ...written.lines, ...(written.left ?? []).map(what => say(`${mode.title}: ${what}`)));
      if (written.lines.length > 0) tables.add(mode.name);
      if (written.lines.length > 0) held = { ...held, saved: held.key === '' && !cut, stale: cut };
    }

    // The options of an analysis alone: its run holds them.
    if (block.length === 0 && (step.touches ?? []).every(domain => domain === 'analysis' || domain === 'layout')) {
      quiet.push(number);
      continue;
    }
    if (block.length === 0 && now('cells')?.open !== null && !sameValue(was('cells'), now('cells'))) block.push(say('the cells Cellucid opened of the file: the script reads every cell'));
    lines.push('', ...heading, ...block);
    bare ||= block.length === 0;
  }
  // The cells shown at the end, which no computation may have read.
  if (!held.saved) lines.push('');
  giveBack();
  const last = path.reduce((latest, step) => (latest === undefined || idNumber(step.id) > idNumber(latest.id) ? step : latest), undefined);
  const end = lines.length;
  const { conditions, notes } = last === undefined ? { conditions: [], notes: [] } : cellsShown(domain => stateAt(last.id, domain));
  if (conditions.length > 0) take(conditions);
  const closing = lines.splice(end);
  if (closing.length > 0) {
    const missed = notes.map(what => {
      left.push({ step: told.at(-1)?.number ?? 0, what });
      return `#    Not here: ${what}.`;
    });
    lines.push('', '# The cells shown at the end', ...closing, ...missed);
  }
  return { lines, first, grouping: [...grouping], left, quiet, parts, whole, main, slashed, bare, references: [...references] };
}

/** The script around its steps: what it is, what to install, its helpers, the file and the result. */
function wholeScript({ lines, first, grouping, left, quiet, whole, main, slashed, bare, references }, { history, branch, dataset, source, path, told, presentation, version, inFile }) {
  const { file, from } = fileOf(source, dataset);
  const named = readerOf(file) ?? READERS.h5ad;
  // A Zarr folder does not say in its name that it holds several modalities.
  const reader = main !== null && named === READERS.zarr ? READERS['mudata-zarr'] : named;
  const steps = lines.join('\n');
  const multimodal = reader === READERS.h5mu || main !== null;
  const modality = main === null ? 'next(iter(mdata.mod))' : python(main);
  const applied = /\bof_session\(/.test(steps);
  const session = applied || /\bown_file\(/.test(steps);
  // A file Cellucid wrote may hold its cells in an order of its own; a session names them in the order they were given.
  const opened = applied ? `cellucid.restore_original_order(${reader.read('FILE')})` : reader.read('FILE');
  const read = [
    ...(multimodal ? [`mdata = ${opened}`, `${whole} = cells_of(mdata, ${modality})  # the modality whose genes the steps read, on the cells it measured`] : [`${whole} = ${opened}`]),
    ...(reader.after === undefined ? [] : [reader.after(whole)]),
    // A MuData's cells have names of their own already.
    ...(!multimodal && /\b(?:give_back|of_session)\(/.test(steps) ? [`${whole}.obs_names_make_unique()  # the cells are found again by their names`] : []),
    ...(grouping.length > 0 ? ['', ...commentLines('The groups the steps name, called as Cellucid shows them'), ...asShownCode(whole, grouping)] : []),
    ...(first.length > 0 ? ['', ...commentLines('The values the methods read, made once of the counts, which stay as they are'), ...first] : []),
  ];
  const cites = [...new Set(told.flatMap(({ step }) => citationOf(step)?.split(/;\s+/) ?? []))];
  const end = [
    '', '# The object with every result',
    ...(slashed ? [`${whole}.obs = ${whole}.obs.rename(columns=lambda name: name.replace("/", "|"))  # an .h5ad holds no name with a "/"`] : []),
    `${whole}.write_h5ad("with_results.h5ad")`,
    ...(cites.length === 0 ? [] : ['', '# What the methods are cited by:', ...cites.flatMap(cite => commentLines(`- ${cite}`))]),
  ];
  const called = helpersCalled([...read, steps].join('\n')).map(helper => helper.replace('read_dataset(FILE)', () => opened).replace('history=HISTORY, ', () => (inFile === null ? '' : `history=${python(inFile)}, `)).replace('known.obs_names_make_unique()\n    return known', text => (multimodal ? `return cells_of(known, ${modality})` : text)));
  const code = [...read, steps, ...called].join('\n').replace(/^\s*#.*$/gm, '');
  const used = [...PACKAGES, ...HELPER_IMPORTS].filter(({ calls }) => calls.test(code));
  const packages = [...new Set(['scanpy', ...used.map(({ pip }) => pip).filter(pip => pip !== null)])];
  const imports = [...new Set(used.map(each => each.import).filter(line => line !== null))];
  const standard = imports.filter(line => /^import (gzip|io|urllib)/.test(line));
  const facts = [
    ...(Number.isSafeInteger(dataset?.cells) ? [formatCountOf(dataset.cells, 'cell')] : []), ...(Number.isSafeInteger(dataset?.genes) ? [formatCountOf(dataset.genes, 'gene')] : []),
  ].join(', ');
  /** @type {Map<string, Set<number>>} */
  const nots = new Map();
  for (const { step, what } of left) nots.set(what, (nots.get(what) ?? new Set()).add(step));
  const wrap = text => commentLines(text, 98).map(line => line.slice(2));
  const about = [
    'A history of Cellucid as a script for scanpy.',
    '',
    ...wrap(`History "${history.name}", branch "${branch.name}"${dataset?.name ? `, of ${dataset.name}` : ''}${facts === '' ? '' : ` (${facts})`}${version === null ? '' : `, taken in Cellucid ${version}`}. Each block is a step, by its number in the history's methods text.${bare ? ' One with no lines under it chose which cells are shown or marked, which the lines that read them say.' : ''}`),
    '',
    'Install what it calls:',
    `    python -m pip install ${packages.map(name => (name.includes('<') ? `"${name}"` : name)).join(' ')}`,
    '',
    ...wrap('The tables it makes are written beside it as step_<number>_<name>.csv, and the object with every result as with_results.h5ad.'),
    ...(nots.size === 0 ? [] : ['', 'Not in this script:', ...[...nots].flatMap(([what, numbers]) => wrap(`- ${countNoun(numbers.size, 'step')} ${numberRanges([...numbers])}: ${what}.`))]),
    ...(presentation + quiet.length === 0 ? [] : ['', ...wrap(`${formatCount(presentation + quiet.length)} more ${countNoun(presentation + quiet.length, 'step')} only changed what is shown or the options of an analysis, which its run holds.`)]),
  ];
  const text = [
    '"""' + about[0], ...about.slice(1).map(line => line.replace(/\\/g, '\\\\').replace(/"""/g, '\'\'\'')), '"""', '',
    ...standard, ...(standard.length > 0 ? [''] : []),
    ...(/\bad\.\w/.test(code) ? ['import anndata as ad'] : []), 'import numpy as np', 'import pandas as pd', 'import scanpy as sc',
    ...imports.filter(line => !standard.includes(line)),
    '', `FILE = ${python(file)}  # your file${from === null ? '' : `, as an .h5ad made of ${from}`}`, ...(session ? ['SESSION = "history.cellucid-session"  # the session file of this history (State > Session > Save…, Keep: History)'] : []),
    ...(references.length > 0 ? [`REFERENCES = {${references.map(name => `${python(name)}: ${python(readerOf(name) === null ? `${name}.h5ad` : name)}`).join(', ')}}  # the file of each reference cells are mapped onto`] : []), '',
    ...called.flatMap(helper => ['', helper, '']),
    '', ...read, ...lines, ...end,
  ].join('\n').replace(/\n{4,}/g, '\n\n\n');
  return { text: `${text}\n`, left, packages };
}
