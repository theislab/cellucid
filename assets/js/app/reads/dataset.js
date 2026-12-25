/**
 * @fileoverview The dataset reads (`app/actions/definitions/reads.js`): its
 * summary, its fields, a field's categories, gene search, values of named
 * cells, a field per category. A field a read needs is read first (as
 * coloring by it would); nothing a person sees changes.
 *
 * @module app/reads/dataset
 */

import { geneIdentities } from '../analysis/shared/gene-sets.js';
import { GROUP_STATISTICS } from '../actions/definitions/params.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { isModalityFeature } from '../utils/field-identity.js';
import { categoryOrderName, categoryOrderOf, categoryPlacesOf } from '../utils/category-order.js';
import { FieldKind, FieldSource, makeFieldId } from '../utils/field-constants.js';
import { getFieldRegistry } from '../utils/field-registry.js';
import { finiteOrNull } from '../utils/number-utils.js';
import { commonNamesForCaller, shownGenes } from '../actions/genes-named.js';
import { isListed, otherNamesOf, rankGenesNamed } from '../utils/gene-lookup.js';
import { missingCategoryCode } from '../../data/categorical-storage-contract.js';
import { defaultCategoryColor } from '../../data/palettes.js';
import { describeSubsampleMethod } from '../../data/subsample.js';
import { leftOutNotes, missingNotes } from '../../data/anndata-storage.js';
import { openingOf } from '../../data/opening-rest.js';
import { obsmColumnName } from '../../data/obsm-column-fields.js';
import { citationText } from '../../data/anndata-cellucid-metadata.js';
import { kindWord, openFeatureFields, resolveCategory, resolveField } from '../actions/targets/fields.js';
import { viewNameOf } from '../actions/targets/views.js';
import { categoryDisplayName, quoteName } from '../actions/targets/names.js';
import { isCancellation } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';
import { hexOfBytes, hexOfRgb01 } from '../../utils/hex-color.js';
import { describeValues, transformWords } from '../../data/expression-words.js';
import { NO_DATASET_OPEN } from '../../words/no-dataset.js';
import { mappingReport } from '../../data/data-mapping.js';

/** Whether a field is a column of an `obsm` element (`X_pca[3]`), listed by its element. */
const isObsmColumn = field => field.obsm !== null && field.obsm !== undefined;

/**
 * Whole numbers in ascending order as runs, `0-49` or `0-2, 5, 7-9`: the
 * columns of an array named in a few characters however many they are.
 *
 * @param {ReadonlyArray<number>} numbers
 * @returns {string}
 */
function runsText(numbers) {
  const runs = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    runs.push(i === j ? String(numbers[i]) : `${numbers[i]}-${numbers[j]}`);
    i = j;
  }
  return runs.join(', ');
}

/**
 * The obsm column fields among `fields`, each element (and kind) once:
 * how many of its columns are fields, and which, an array's as runs of
 * numbers (`X_pca[0]` … as `0-49`), a frame's by name. Fifty components or
 * two thousand are one entry an element, never a list of keys.
 *
 * @param {ReadonlyArray<{key: string, kind: string, obsm: {key: string, column: number|string}}>} fields
 * @returns {Array<{obsm: string, kind: string, count: number, columns: string|string[]}>}
 */
function obsmColumnGroups(fields) {
  const groups = new Map();
  for (const field of fields) {
    const kind = kindWord(field.kind);
    const id = `${field.obsm.key}\u0000${kind}`;
    let group = groups.get(id);
    if (group === undefined) groups.set(id, group = { obsm: field.obsm.key, kind, columns: [] });
    group.columns.push(obsmColumnName(field));
  }
  return [...groups.values()].map(({ obsm, kind, columns }) => ({
    obsm, kind, count: columns.length,
    columns: typeof columns[0] === 'number' ? runsText(/** @type {number[]} */ (columns)) : /** @type {string[]} */ (columns),
  }));
}

/** A category's color as `#rrggbb`, without making the field's color state. */
function categoryHex(field, index) {
  const colors = field._categoryColors;
  if (colors !== undefined) return hexOfBytes(colors[index * 3], colors[index * 3 + 1], colors[index * 3 + 2]);
  return hexOfRgb01(defaultCategoryColor(field, index));
}

/** What reads the open dataset's file (`data/anndata-file-source.js`), or null. */
function openFileOf(dataSourceManager) {
  const sourceType = dataSourceManager?.getCurrentSourceType?.() ?? null;
  if (sourceType === null) return null;
  return dataSourceManager.getSource?.(sourceType)?.getAnnDataSource?.(dataSourceManager.getCurrentDatasetId?.() ?? null) ?? null;
}

/** The open cells' subsample spec, when the source publishes one. */
function subsampleSpecOf(dataSourceManager) {
  return openFileOf(dataSourceManager)?.getCellSubset?.()?.spec ?? null;
}

/**
 * The open dataset as an analysis result's provenance names it
 * (`analysis/shared/result-provenance.js`): its id, and the subsample's
 * method and seed when the open cells are one.
 *
 * @param {object|null} dataSourceManager
 * @returns {{id: string|null, method: string|null, seed: number|null}}
 */
export function describeOpenDataset(dataSourceManager) {
  const spec = subsampleSpecOf(dataSourceManager);
  return {
    id: dataSourceManager?.getCurrentDatasetId?.() ?? null,
    method: typeof spec?.method === 'string' ? spec.method : null,
    seed: Number.isSafeInteger(spec?.seed) ? spec.seed : null,
  };
}

/**
 * Read a field's values for the open cells: an obs field's codes or values,
 * a gene's column (NaN where it was not read for a cell).
 */
async function loadedField(state, resolved, signal) {
  if (resolved.source === 'var') {
    return state.ensureVarFieldLoaded(resolved.index, { silent: true, signal });
  }
  return state.ensureFieldLoaded(resolved.index, { silent: true, signal });
}

/**
 * @param {{state: object, viewer: object, dataSourceManager: object|null, getHistory?: () => object|null}} owners - `getHistory`:
 *   the history of the dataset shown, whose steps say when a field was deleted
 */
export function createDatasetReads({ state, viewer, dataSourceManager, getHistory = () => null }) {
  function requireCells() {
    const identity = state.cellIdentity ?? null;
    if (identity === null || !(state.pointCount > 0)) {
      throw new ActionRefused(NO_DATASET_OPEN, { code: 'no-dataset-open' });
    }
    return identity;
  }

  /**
   * The expression transform (Data mapping › Expression values): what is
   * asked, what the mapped matrix shows, why it is not offered, and where
   * the cells' totals come from (stored or summed over the genes; null
   * where the file could not be asked, `totalsAsked`).
   */
  function expressionValues() {
    if ((state.getVarAxisGeneCount?.() ?? 0) === 0 || typeof state.getExpressionTransform !== 'function') return null;
    const asked = state.getExpressionTransform();
    const offer = state.expressionTransformOffer();
    const plan = state.cellTotalsPlan();
    return {
      normalize: asked.normalize,
      log1p: asked.log1p,
      target: { rule: asked.target.rule, sum: asked.target.sum, cells: asked.target.cells },
      proteins: state.proteinValuesOffer().modality === null ? null : asked.proteins,
      shown: transformWords(state.getShownExpressionTransform()),
      offered: offer.offered,
      reason: offer.reason,
      totals: plan.unasked !== null ? null : plan.field === null
        ? { stored: false, field: null, over: null, genes_summed: plan.genes }
        : { stored: true, field: plan.field, over: plan.over, genes_summed: 0 },
    };
  }

  /**
   * The values of the genes among `resolved` fields in words, as a read names
   * them (null without one): one sentence where they are in the same values,
   * else each gene named with its own (a feature of another modality is shown
   * in its modality's). `withheld`: for an agent while the dataset is set to
   * names and summaries only, a median target without its sum
   * (`describeValues`).
   */
  function geneValuesWords(resolved, { withheld = false } = {}) {
    const said = new Map();
    for (const { field, source } of resolved) {
      if (source !== 'var') continue;
      const words = describeValues(state.shownValuesRecord?.(field) ?? null, {
        counts: state.expressionTransformOffer?.(state.mappingOfGeneField?.(field)).offered === true, withheld,
      });
      said.set(words, [...(said.get(words) ?? []), field.key]);
    }
    if (said.size <= 1) return [...said.keys()][0] ?? null;
    return [...said].map(([words, genes]) => `${genes.join(', ')}: ${words}`).join('; ');
  }

  /** The modality shown and every modality, for a dataset of several; nulls with one. */
  function modalitiesOf() {
    const choices = state.getMappingGroupChoices?.('modality') ?? null;
    if (choices === null || choices.length < 2) return { modality: null, modalities: null };
    return {
      modality: state.getDataMapping?.()?.modality ?? null,
      modalities: choices.map(choice => ({ name: choice.value, about: choice.label, usable: choice.usable, reason: choice.reason ?? null })),
    };
  }

  /**
   * The matrix the genes are read from, and every matrix of the file (of the
   * modality shown) as Data mapping › Expression lists them, by the names an
   * analysis or a computation takes: without them an agent never learns that
   * a file holds spliced and unspliced layers, or its counts in one.
   */
  function matricesOf() {
    const choices = state.getMappingGroupChoices?.('expression') ?? [];
    return {
      matrix: state.getDataMapping?.()?.expression ?? null,
      matrices: choices.filter(choice => choice.value !== null)
        .map(({ value, counts, usable, reason }) => ({ name: value, counts: counts ?? null, ...(usable ? {} : { reason }) })),
    };
  }

  /**
   * What the genes are named by: the index of the genes (`index`) or a
   * column of theirs (`column:<name>`, as `mapping.set` takes it), the first
   * names as an example, and the columns that could name them instead. A
   * CELLxGENE file is indexed by Ensembl ids and holds the symbols in a
   * column: without this an agent takes a symbol for a gene the file lacks.
   */
  function geneNaming() {
    const by = state.getDataMapping?.()?.geneNames ?? 'index';
    const shown = (state.varData?.fields ?? []).filter(field => field && field._isDeleted !== true);
    return {
      by,
      example: shown.slice(0, 3).map(field => field.key),
      columns: (state.getMappingGroupChoices?.('geneNames') ?? [])
        .filter(choice => choice.usable && choice.value !== 'index' && choice.value !== by).map(choice => choice.label),
    };
  }

  /**
   * Once the file was asked whether an obs column only named like the cells'
   * totals is one, where the mapped matrix is normalized by them. A read that
   * failed fails no summary: it says the totals' source is not known.
   */
  async function totalsAsked() {
    if (state.expressionTransformOffer?.().offered !== true) return;
    await state.settledTotalsPlan().catch(error => {
      if (isCancellation(error)) throw error;
    });
  }

  async function summary() {
    requireCells();
    await totalsAsked();
    const identity = requireCells();
    const storage = openFileOf(dataSourceManager)?.describeStorage?.() ?? null;
    const meta = dataSourceManager?.getCurrentMetadata?.() ?? null;
    const spec = identity.isSubset ? subsampleSpecOf(dataSourceManager) : null;
    const obs = (state.obsData?.fields ?? []).filter(field => field && field._isDeleted !== true);
    const sample = state.getGeneSample?.() ?? null;
    // Every embedding the data mapping offers, on or off, by the obsm key and columns that
    // mapping_set and view_embedding_set take: an agent given the labels only would guess keys.
    const embeddings = (state.getRepresentationChoices?.() ?? []).map(choice => ({
      name: choice.name,
      dimension: choice.dimension ?? null,
      key: choice.ref.key,
      columns: choice.ref.columns === null ? null : [...choice.ref.columns],
      width: choice.width ?? null,
      enabled: choice.enabled === true,
      usable: choice.usable !== false,
      reason: choice.reason ?? null,
    }));
    const sourceType = dataSourceManager?.getCurrentSourceType?.() ?? null;
    return {
      name: meta?.name ?? null,
      id: dataSourceManager?.getCurrentDatasetId?.() ?? null,
      // A viewer a package serves is named by what serves it (a notebook,
      // Python, R, cellucid serve, cellucid mcp: VIEWER_HOST_RUNTIMES), not by
      // the one source type all of them share.
      source: (sourceType === null ? null : dataSourceManager.getSource?.(sourceType)?.getHostRuntime?.()) ?? sourceType,
      // What the dataset says of itself (the card's paragraph): the tissue, the
      // organism, the protocol a researcher reads first.
      description: typeof meta?.description === 'string' && meta.description.trim() !== '' ? meta.description : null,
      citation: citationText(meta?.citation),
      cells: {
        total: identity.nOriginal,
        open: identity.n,
        opening: openingOf(openFileOf(dataSourceManager)?.getCellSubset?.() ?? null),
        share: identity.nOriginal === 0 ? 0 : identity.n / identity.nOriginal,
        subsample: identity.isSubset ? (spec === null ? 'a subsample' : describeSubsampleMethod(spec)) : null,
        digest: identity.digest,
      },
      genes: {
        count: state.getVarAxisGeneCount?.() ?? 0,
        // The modalities of a MuData, as Data mapping › Modality lists them: an
        // agent that could not see them said "I have no tool that lists the
        // modalities" of a CITE-seq file.
        ...modalitiesOf(),
        ...matricesOf(),
        named: geneNaming(),
        read_for: sample === null ? null : { cells: sample.cells, of: sample.of },
        values: expressionValues(),
      },
      embeddings,
      // What an agent is told of the mapping: no embedding on means no view
      // draws the cells until one is computed (`app/compute/no-embedding.js`).
      mapping_notes: state.getDataMapping?.() == null ? [] : mappingReport(state.getDataMapping()),
      // Per-cell vectors the vector field overlay draws (RNA velocity, drift): an agent
      // told of no such field would say a scVelo sample has no velocity.
      vector_fields: (state.getAvailableVectorFields?.() ?? []).map(field => field.label),
      fields: {
        categorical: obs.filter(field => field.kind === FieldKind.CATEGORY && !isObsmColumn(field)).length,
        continuous: obs.filter(field => field.kind === FieldKind.CONTINUOUS && !isObsmColumn(field)).length,
        user_defined: obs.filter(field => field._isUserDefined === true).length,
        obsm_columns: obs.filter(isObsmColumn).length,
      },
      // As the Dataset box says it: why a column of the file is no field.
      not_read: [...missingNotes(storage), ...leftOutNotes(storage)],
      // What the file says it opens with that no longer fits it.
      defaults_not_used: [...(storage?.unmetDefaults ?? [])],
    };
  }

  /** When each field was last deleted (`makeFieldId`), by the steps on the way to the one shown: a field itself keeps no time. */
  function deletionTimes() {
    const times = new Map();
    const history = getHistory()?.active ?? null;
    for (let step = history?.steps.get(history.headId); step !== undefined; step = history.steps.get(step.parent)) {
      if (step.type !== 'field.delete') continue;
      const id = makeFieldId(step.params.field.source, step.params.field.key);
      if (!times.has(id)) times.set(id, step.at);
    }
    return times;
  }

  /**
   * The fields Deleted fields lists, as `field.restore` takes them, the
   * last deleted first. Of several with one name each has its place among
   * them (`which`) and no time, since the steps name both alike.
   */
  function deletedFields(listed) {
    const times = deletionTimes();
    return [FieldSource.OBS, FieldSource.VAR].flatMap(source => {
      const deleted = getFieldRegistry().getDeletedFields(source).map(({ field }) => field);
      return deleted.filter(listed).map(field => {
        const named = deleted.filter(other => other.key === field.key);
        const entry = { key: field.key, source, kind: kindWord(field.kind) };
        return named.length === 1 ? { ...entry, at: times.get(makeFieldId(source, field.key)) ?? null }
          : { ...entry, at: null, which: named.indexOf(field) + 1 };
      });
    }).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }

  function listFields({ kind, query }) {
    requireCells();
    const wanted = query?.toLowerCase() ?? null;
    const asked = field => (kind === undefined || kindWord(field.kind) === kind) && (wanted === null || field.key.toLowerCase().includes(wanted));
    const fields = [];
    const obsmColumns = [];
    for (const field of state.obsData?.fields ?? []) {
      if (!field || field._isDeleted === true || !asked(field)) continue;
      const fieldKind = kindWord(field.kind);
      if (isObsmColumn(field)) {
        obsmColumns.push(field);
        continue;
      }
      const entry = { key: field.key, kind: fieldKind, user_defined: field._isUserDefined === true };
      // How many categories: counted once the field is read, and before that the number its source says it has.
      if (fieldKind === 'categorical') {
        const count = Array.isArray(field.categories) ? field.categories.length : field.categoryCount;
        if (Number.isSafeInteger(count)) entry.categories = count;
      }
      fields.push(entry);
    }
    return { fields, obsm_columns: obsmColumnGroups(obsmColumns), deleted: deletedFields(asked) };
  }

  async function categories({ field: ref }, { signal }) {
    requireCells();
    if (ref.source !== 'obs') {
      throw new ActionRefused(`${ref.key} is a gene; categories belong to a categorical obs field.`, { code: 'categories-of-gene' });
    }
    const resolved = resolveField(state, ref, { kind: FieldKind.CATEGORY });
    const field = await loadedField(state, resolved, signal);
    const counts = state.computeCategoryCountsForField(field);
    const visible = field._categoryVisible;
    const viewId = state.getActiveViewId();
    // What a cleaning took from each category: said here, so that nobody works a column of shares out by head.
    const hidesAny = counts.visible.some((shown, index) => shown !== counts.total[index]);
    const hiddenPercent = index => (counts.total[index] === 0 ? 0 : Math.round(1000 * (1 - counts.visible[index] / counts.total[index])) / 10);
    return {
      field: field.key,
      view: viewNameOf(viewer, viewId),
      // How they are listed here, in the legend and in every plot (`category.order`).
      order: categoryOrderName(field, counts.total),
      categories: categoryOrderOf(field).map(index => ({
        label: categoryDisplayName(field.categories[index]),
        cells: counts.total[index],
        visible: counts.visible[index],
        ...(hidesAny ? { hidden_percent: hiddenPercent(index) } : {}),
        color: categoryHex(field, index),
        // An unticked category is hidden only while the field's filter is on.
        shown: visible === undefined || field._categoryFilterEnabled === false || visible[index] === 1,
      })),
      missing: counts.missing.total,
    };
  }

  /**
   * Genes matching `query`, ranked as the search box ranks them; or, for
   * `names`, which of them are genes (exact, any case, or what else a gene
   * is known by: its identifier, the name it had), in the order asked:
   * an agent checking a marker panel against a dataset of a few thousand
   * genes asks once with `names`, not once per gene. The features of the
   * modalities the data mapping does not map are found too, each by the name
   * an action takes it by (`prot:CD3`). What nothing here is named is looked
   * up among the common names of genes (`called`; `note` where they cannot be
   * read), and in the file's other gene names (`named_in`), as the search box
   * looks it up.
   */
  async function searchGenes(asked, { signal }) {
    requireCells();
    if ((asked.query === undefined) === (asked.names === undefined)) {
      throw new ActionRefused('Give either a query to search for, or names to look up.', { code: 'search-query-or-names' });
    }
    const features = await state.otherFeatures?.() ?? [];
    const byName = genesFound(asked, features, null);
    const { names: commonNames, unread } = byName.unknown.length === 0 ? { names: null, unread: null } : await commonNamesForCaller(shownGenes(state), { signal });
    const { answer } = commonNames === null ? byName : genesFound(asked, features, commonNames);
    // Each name of the genes answered that the file gives to several genes, once.
    const { givenOf, shared } = geneIdentities(state.varData);
    const sameName = [...new Set(answer.genes.map(givenOf))].filter(name => shared.has(name)).map(name => ({ name, genes: [...shared.get(name)] }));
    const unnamed = answer.lacks ?? (answer.matches === 0 ? [asked.query.trim()] : []);
    const elsewhere = unnamed.length === 0 ? null : await state.findGeneNamesChoice(unnamed, { signal });
    return {
      ...answer,
      ...(sameName.length === 0 ? {} : { same_name: sameName }),
      ...(elsewhere === null ? {} : { named_in: { gene_names: elsewhere.value, names: elsewhere.names } }),
      ...(unread === null ? {} : { note: unread }),
    };
  }

  /**
   * The genes asked for, by the names of the data and by the common names
   * read (null: not read), and what no name of the data answers (`unknown`).
   */
  function genesFound({ query, names, limit }, features, commonNames) {
    const fields = (state.varData?.fields ?? []).filter(field => field && field._isDeleted !== true && !isModalityFeature(field));
    const keys = fields.map(field => field.key);
    const others = otherNamesOf(keys, geneIdentities(state.varData));
    const called = [];
    if (names !== undefined) {
      const byLowered = new Map();
      for (const field of fields) {
        const lowered = field.key.toLowerCase();
        // An exact name first; another case only when no gene is named exactly so.
        if (!byLowered.has(lowered)) byLowered.set(lowered, []);
        byLowered.get(lowered).push(field.key);
      }
      // A feature of another modality by the name it is opened under, or by its own when no gene has it.
      const featuresOf = name => {
        const lowered = name.toLowerCase();
        const found = features.filter(feature => feature.name === name || feature.name.toLowerCase() === lowered || feature.feature.toLowerCase() === lowered);
        return (found.find(feature => feature.name === name) ?? found.find(feature => feature.feature === name) ?? found[0])?.name;
      };
      const genes = [];
      const lacks = [];
      const otherName = [];
      for (const name of names) {
        const candidates = byLowered.get(name.toLowerCase()) ?? [];
        const knownAt = candidates.length > 0 ? -1 : others.named(name);
        const gene = knownAt >= 0 ? fields[knownAt].key : candidates.includes(name) ? name : candidates[0] ?? featuresOf(name);
        if (knownAt >= 0 && !otherName.some(each => each.name === name)) otherName.push({ name, gene });
        // A name given twice (an agent's panel of two lists) is answered once.
        if (gene !== undefined) {
          if (!genes.includes(gene)) genes.push(gene);
          continue;
        }
        if (lacks.includes(name) || called.some(each => each.name === name)) continue;
        const meant = commonNames?.called(name) ?? [];
        if (meant.length > 0) called.push(calledBy(name, meant));
        // The name of one gene that is here is that gene; any other finds none.
        if (meant.length !== 1 || meant[0].gene === null) lacks.push(name);
        else if (!genes.includes(meant[0].gene)) genes.push(meant[0].gene);
      }
      return {
        answer: {
          genes, matches: genes.length, total: fields.length, lacks,
          ...(otherName.length === 0 ? {} : { other_name: otherName }), ...(called.length === 0 ? {} : { called }),
        },
        unknown: lacks,
      };
    }
    const list = { keys, loweredKeys: keys.map(key => key.toLowerCase()), features, others };
    const { matches } = rankGenesNamed({ ...list, commonNames }, query);
    const nameAt = position => (position < keys.length ? keys[position] : features[position - keys.length].name);
    const listed = matches.slice(0, limit);
    // Of the genes listed, the ones another name of theirs found; and what the query itself is a name of.
    const meant = commonNames?.called(query) ?? [];
    if (meant.length > 0 && !(meant.length === 1 && meant[0].said === meant[0].gene)) called.push(calledBy(query.trim(), meant));
    for (const { position, called: by } of listed) {
      if (by !== null && !meant.some(({ gene }) => gene === keys[position])) called.push({ name: by.said, genes: [keys[position]] });
    }
    return {
      answer: { genes: listed.map(({ position }) => nameAt(position)), matches: matches.length, total: fields.length, ...(called.length === 0 ? {} : { called }) },
      unknown: isListed(list, query) ? [] : [query],
    };
  }

  /** A common name as an answer says it: the genes here it is of, and the symbols of those it is of and these data lack. */
  function calledBy(name, meant) {
    const lacking = meant.filter(({ gene }) => gene === null).map(({ symbol }) => symbol);
    return { name, genes: meant.flatMap(({ gene }) => gene ?? []), ...(lacking.length === 0 ? {} : { not_here: lacking }) };
  }

  async function cellValues({ cells, fields: refs }, { signal }) {
    const identity = requireCells();
    const originals = Array.from(cells);
    const outside = originals.find(position => position >= identity.nOriginal);
    if (outside !== undefined) {
      throw new ActionRefused(`Cell ${outside} is not a cell of this dataset: it has ${formatCountOf(identity.nOriginal, 'cell')}, numbered from 0.`, {
        code: 'cells-not-in-dataset',
      });
    }
    const positions = identity.openPositionsOf(Uint32Array.from(originals));
    const open = [];
    const openAt = [];
    const notOpen = [];
    for (let i = 0; i < originals.length; i++) {
      if (positions[i] < 0) notOpen.push(originals[i]);
      else { open.push(originals[i]); openAt.push(positions[i]); }
    }
    const columns = [];
    const read = [];
    await openFeatureFields(state, refs, signal);
    for (const ref of refs) {
      const resolved = resolveField(state, ref);
      read.push(resolved);
      const field = await loadedField(state, resolved, signal);
      let values;
      if (field.kind === FieldKind.CATEGORY) {
        const missing = missingCategoryCode(field.codes);
        values = openAt.map(i => (field.codes[i] === missing ? null : categoryDisplayName(field.categories[field.codes[i]])));
      } else {
        values = openAt.map(i => finiteOrNull(field.values[i]));
      }
      columns.push({ field: { source: resolved.source, key: field.key, kind: kindWord(field.kind) }, values });
    }
    // The genes' values as shown (Data mapping › Expression values).
    return { cells: open, columns, not_open: notOpen, gene_values: geneValuesWords(read) };
  }

  /**
   * Fields and genes per category of `by`, several in one call (a panel of
   * scores or activities by cell type): only the categories named (`categories`),
   * else every category with cells. A category with none (no open cell, or
   * none the view shows) is left out unless named, and counted (`empty`): a
   * view filtered to one lineage of a hundred-type field gave a hundred empty
   * groups, the bulk of the answer, on every later call of the turn.
   */
  async function fieldSummary({ fields: refs, by, top, visible_only: visibleOnly, categories: named, statistics = GROUP_STATISTICS, within }, { signal, meta }) {
    requireCells();
    if (by.source !== 'obs') throw new ActionRefused('Cells are grouped by a categorical obs field.', { code: 'field-not-categorical' });
    const kept = within === undefined ? null : await withinCells(within, signal);
    const groupsResolved = resolveField(state, by, { kind: FieldKind.CATEGORY });
    const groupsField = await loadedField(state, groupsResolved, signal);
    // Every name before any is read: one misspelt is refused at once.
    await openFeatureFields(state, refs, signal);
    const asked = refs.map(ref => resolveField(state, ref));
    const n = state.pointCount;
    const alpha = visibleOnly ? state.categoryTransparency : null;
    const groupCodes = groupsField.codes;
    const groupMissing = missingCategoryCode(groupCodes);
    const groupCount = groupsField.categories.length;
    const chosen = named === undefined ? null : new Set(named.map(label => resolveCategory(groupsField, label)));
    const members = Array.from({ length: groupCount }, () => []);
    let cellsKept = 0;
    let hidden = 0;
    for (let i = 0; i < n; i++) {
      if (kept !== null && kept.mask[i] === 0) continue;
      if (alpha !== null && alpha[i] === 0) { hidden++; continue; }
      cellsKept++;
      const code = groupCodes[i];
      if (code !== groupMissing && code < groupCount) members[code].push(i);
    }
    // The groups summarized, as the field's legend lists them: those named, else those with cells.
    const listed = [];
    let empty = 0;
    for (const g of categoryOrderOf(groupsField)) {
      if (chosen !== null) {
        if (chosen.has(g)) listed.push(g);
      } else if (members[g].length > 0) listed.push(g);
      else empty++;
    }
    const summaries = [];
    for (const resolved of asked) {
      const field = await loadedField(state, resolved, signal);
      const sample = resolved.source === 'var' ? state.geneSampleOfField(field) : null;
      summaries.push({
        field: { source: resolved.source, key: field.key, kind: kindWord(field.kind) },
        read_for: sample === null ? null : { cells: sample.cells, of: sample.of },
        ...groupsSummarized(field, { labels: groupsField.categories, listed, members, top, statistics }),
      });
    }
    return {
      by: groupsField.key,
      within: kept === null ? null : { field: kept.field, cells: cellsKept },
      hidden,
      // The genes' values as shown (Data mapping › Expression values): those
      // their fields hold, the coloring's and the analyses'.
      gene_values: geneValuesWords(asked, { withheld: meta?.summariesOnly === true }),
      summaries,
      empty,
    };
  }

  /**
   * One field over the groups `listed` of a categorical field (`labels`),
   * `members` the cells of each: a categorical field's `top` categories, a
   * continuous field's or a gene's `statistics`, and the group whose mean is
   * highest, which a reader of a long table picks out wrongly by eye.
   */
  function groupsSummarized(field, { labels, listed, members, top, statistics }) {
    const groups = [];
    let highest = null;
    if (field.kind === FieldKind.CATEGORY) {
      const missing = missingCategoryCode(field.codes);
      const places = categoryPlacesOf(field);
      for (const g of listed) {
        const tally = new Map();
        for (const i of members[g]) {
          const code = field.codes[i];
          if (code === missing) continue;
          tally.set(code, (tally.get(code) ?? 0) + 1);
        }
        const topCategories = [...tally].sort((a, b) => b[1] - a[1] || places[a[0]] - places[b[0]]).slice(0, top)
          .map(([code, cells]) => ({ label: categoryDisplayName(field.categories[code]), cells }));
        groups.push({ label: categoryDisplayName(labels[g]), cells: members[g].length, top: topCategories });
      }
    } else {
      for (const g of listed) {
        const values = [];
        for (const i of members[g]) {
          const value = field.values[i];
          if (Number.isFinite(value)) values.push(value);
        }
        values.sort((a, b) => a - b);
        let sum = 0;
        let above = 0;
        for (const value of values) { sum += value; if (value > 0) above++; }
        const m = values.length;
        const label = categoryDisplayName(labels[g]);
        const all = m === 0 ? {} : {
          mean: sum / m,
          median: m % 2 === 1 ? values[(m - 1) / 2] : (values[m / 2 - 1] + values[m / 2]) / 2,
          min: values[0],
          max: values[m - 1],
          above_zero: above / m,
        };
        if (m > 0 && (highest === null || all.mean > highest.mean)) highest = { label, mean: all.mean };
        groups.push({ label, cells: members[g].length, ...Object.fromEntries(GROUP_STATISTICS.filter(name => statistics.includes(name)).map(name => [name, all[name] ?? null])) });
      }
    }
    return { highest_mean: highest === null ? null : highest.label, groups };
  }

  /**
   * The open cells `within` keeps (`field.summary`): those of some categories
   * of a categorical field, or with a value of a continuous field or gene in
   * [min, max]; the view is left as it is.
   */
  async function withinCells({ field: ref, categories: named, min, max }, signal) {
    await openFeatureFields(state, [ref], signal);
    const resolved = resolveField(state, ref);
    const field = await loadedField(state, resolved, signal);
    const n = state.pointCount;
    const mask = new Uint8Array(n);
    if (field.kind === FieldKind.CATEGORY) {
      if (named === undefined || min !== undefined || max !== undefined) {
        throw new ActionRefused(`${quoteName(field.key)} is categorical: name its categories in within.categories (no min or max).`, { code: 'within-categorical-bounds' });
      }
      const chosen = new Set(named.map(label => resolveCategory(field, label)));
      for (let i = 0; i < n; i++) if (chosen.has(field.codes[i])) mask[i] = 1;
    } else {
      if (named !== undefined || (min === undefined && max === undefined)) {
        throw new ActionRefused(`${quoteName(field.key)} holds numbers: give within.min, within.max or both (no categories).`, { code: 'within-numeric-categories' });
      }
      if (min !== undefined && max !== undefined && min > max) {
        throw new ActionRefused(`within.min (${min}) is above within.max (${max}).`, { code: 'range-min-above-max' });
      }
      for (let i = 0; i < n; i++) {
        const value = field.values[i];
        if (Number.isFinite(value) && (min === undefined || value >= min) && (max === undefined || value <= max)) mask[i] = 1;
      }
    }
    return { mask, field: field.key };
  }

  return { summary, listFields, categories, searchGenes, cellValues, fieldSummary };
}
