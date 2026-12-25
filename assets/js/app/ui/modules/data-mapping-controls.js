/**
 * @fileoverview The "Data mapping" group at the bottom of the Session panel.
 *
 * Its "Embeddings" checklist lists every representation the open dataset can
 * be shown with -- any `obsm` array of an `.h5ad` or Zarr file read in the
 * browser (an array of two or more columns at any selection of 1 to 3 of
 * them, chosen in its row's editor; one wider than three columns in as many
 * selections as wanted) -- and the user turns any number on, of any mix of 1D, 2D and 3D, and makes one per
 * dimension the default. Views then show any representation that is on (see
 * the line **Map**). Choices are staged until Apply, so editing
 * columns does not load an array once per axis; turning a representation on
 * loads nothing until a view shows it. Apply dispatches the action
 * `mapping.set` naming the groups it changes (`DataState.applyDataMapping`,
 * one transaction, an undoable step); Revert drops the staged choices. The other groups the
 * dataset can change -- genes, neighbor graph, latent space, vector fields
 * -- follow as their own disclosures (`data-mapping/groups.js`), staged with
 * the embeddings and applied in the same transaction.
 *
 * When a file opens on a best guess (it has no default UMAP), this module
 * tells the user what was shown in a notification whose Show opens the
 * checklist. Nothing opens on its own: every new dataset starts with the
 * group collapsed.
 *
 * @module ui/modules/data-mapping-controls
 */

import { notices } from '../../../utils/notices.js';
import {
  DIMENSIONAL_UMAP_KEYS,
  DIMENSION_SLOTS,
  UMAP_KEYS,
  compareEmbeddingRefs,
  dimensionSlot,
  slotDimension,
  sortVectorBindings,
  uniqueNamesNote,
  validateEmbeddingColumns,
} from '../../../data/data-mapping.js';
import { EmbeddingLoadError, MappingLoadError, obsmWidth } from '../../../data/data-mapping-candidates.js';
import { describeLikeCounts, describeLog1pAssumed, describeLog1pRefuted, describeLog1pShown, log1pChoiceOf, log1pWordOf } from '../../../data/dataset-mapping.js';
import { formatBytes, formatCountOf, formatRemaining } from '../../../utils/format-units.js';
import { revealInSidebar } from './sidebar-controls.js';
import { expandSessionSection } from './session-sections.js';
import {
  buildDataMappingPanel,
  createRepresentationRow,
  syncChildren,
} from './data-mapping/dom.js';
import {
  GROUP_SECTIONS,
  SECTION_GROUPS,
  bindingKey,
  buildGroupSection,
  buildVectorSection,
  decodeChoice,
  encodeChoice,
  renderGroupSection,
  renderVectorSection,
  VECTOR_SECTION,
} from './data-mapping/groups.js';
import { buildExpressionValuesSection } from './data-mapping/expression-values.js';
import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { PROTEIN_VALUES } from '../../../data/expression-transform.js';
import { PROTEIN_WORDS, refusedTotalsWords, transformShortWords, transformWords } from '../../../data/expression-words.js';
import { countsAntibodies } from '../../../data/modality-roles.js';
import { sameJson } from '../../utils/same-json.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { getActions } from '../../actions/index.js';
import { mappingParamsOf } from '../../actions/definitions/mapping.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { writeText } from '../../utils/dom-utils.js';

/** Why genes are read from `raw` (`defaultExpression`'s reason), as the genes line says it. */
const RAW_REASON_TEXT = Object.freeze({
  'raw-more-genes': 'Expression: raw.X, as Scanpy reads genes: it holds more genes than X.',
  'x-scaled': 'Expression: raw.X, as Scanpy reads genes: X holds scaled values.',
});

const REQUIRED_STATE_METHODS = Object.freeze([
  'cellTotalsPlan',
  'expressionTransformCost',
  'proteinValuesOffer',
  'expressionTransformOffer',
  'mappingTotalsCost',
  'getExpressionTransform',
  'getShownExpressionTransform',
  'canChangeMappingGroup',
  'canMapAnyEmbedding',
  'describeDataMappingRefusal',
  'followMappingChanges',
  'representationNameOf',
  'getDataMapping',
  'getDataMappingOrigin',
  'getDimensionManager',
  'getGeneNameChoices',
  'getHighlyVariableChoices',
  'getExpressionReason',
  'getGuessedMappingGroups',
  'getLog1pChoices',
  'getLog1pOfValues',
  'getLog1pSaid',
  'getMappingCandidates',
  'getMappingGroupChoices',
  'getRepresentationChoices',
  'getVectorBindingChoices',
  'log1pReadings',
  'log1pSaidWith',
  'previewRepresentationMoves',
  'shownTransformFor',
  'withLog1pSaid',
  'on',
]);


/** What the genes line says of a log1p the file does not record as read, where there is none. */
const NO_LOG1P_HINTS = Object.freeze({ refuted: { text: '', detail: '' }, guessed: { text: '', detail: '' }, likeCounts: { text: '', detail: '' } });

function cloneRef(ref) {
  return { key: ref.key, columns: ref.columns === null ? null : [...ref.columns] };
}

function sameRef(left, right) {
  return left !== null && right !== null && compareEmbeddingRefs(left, right) === 0;
}

/**
 * Every `obsm` key the default embedding rule accepts, as the best-guess
 * notification names them: "X_umap_1d, X_umap_2d, X_umap_3d, X_umap, X_UMAP,
 * X_wnn.umap or X_ref.umap". Built
 * from the rule's own constants, so the message cannot drift from the rule.
 */
const RULE_KEYS = [...DIMENSIONAL_UMAP_KEYS, ...UMAP_KEYS];
export const DEFAULT_UMAP_KEYS_TEXT = `${RULE_KEYS.slice(0, -1).join(', ')} or ${RULE_KEYS.at(-1)}`;

/**
 * The notification of a best guess: which arrays are shown, and where to
 * change them.
 *
 * @param {Object} mapping
 * @param {ReadonlyArray<string>} guessed - e.g. `['embeddings.2d']`
 * @param {(key: string) => number|null} widthOf - The column count of an
 *   `obsm` key.
 * @returns {string}
 */
export function describeBestGuess(mapping, guessed, widthOf) {
  const shown = guessed
    .map(group => group.replace(/^embeddings\./, ''))
    .filter(slot => DIMENSION_SLOTS.includes(slot))
    .sort((left, right) => slotDimension(right) - slotDimension(left))
    .map(slot => {
      const ref = mapping.embeddings.defaults[slot];
      const what = widthOf(ref.key) === ref.columns.length
        ? `'${ref.key}'`
        : `columns ${ref.columns.join(' and ')} of '${ref.key}'`;
      return `${what} as ${slot.toUpperCase()}`;
    });
  const list = shown.length <= 1
    ? shown.join('')
    : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
  return (
    `This file has no default UMAP (${DEFAULT_UMAP_KEYS_TEXT}). `
    + `Showing ${list}. `
    + `Change it under ${placePath(PLACES.session, PLACES.dataMapping)}.`
  );
}

/**
 * @param {{state: Object, root: HTMLElement, onSummary?: (text: string) => void}} options -
 *   `onSummary`: what the mapping is, in one line, for the collapsed Data
 *   mapping section's header (`session-sections.js`)
 * @returns {{datasetPublished: () => void, render: () => void, reveal: (options?: {openSidebar?: boolean}) => void, destroy: () => void}}
 */
export function initDataMappingControls({ state, root, onSummary = () => {} }) {
  for (const method of REQUIRED_STATE_METHODS) {
    if (typeof state?.[method] !== 'function') {
      throw new TypeError(`Data mapping controls require state.${method}().`);
    }
  }
  if (!(root instanceof HTMLElement)) {
    throw new TypeError('Data mapping controls require their root element.');
  }
  const ownerDocument = root.ownerDocument;
  const lifecycle = new AbortController();
  let destroyed = false;
  let expanded = false;
  let busy = false;
  let notifiedMapping = null;
  let guessNotificationId = null;
  let loadError = null;
  // The other groups' staged values, by group name (data-mapping/groups.js), of `log1p` what is to be said of the
  // matrices' values (`DataState.log1pSaidWith`); and the load-time refusal each one last met.
  const stagedGroups = new Map();
  const groupErrors = new Map();
  // How many datasets were published here (`datasetPublished`).
  let publications = 0;

  /**
   * The staged checklist: one row per representation the panel lists, and
   * the default of each dimension. Null until a mapping is shown; rebuilt
   * from the mapping whenever nothing is staged.
   *
   * @type {null|{
   *   rows: Array<{uid: number, ref: {key: string, columns: number[]|null},
   *     enabled: boolean, usable: boolean, reason: string|null,
   *     width: number|null, name: string, added: boolean, open: boolean}>,
   *   defaults: Record<'1d'|'2d'|'3d', {key: string, columns: number[]|null}|null>
   * }}
   */
  let staged = null;
  // The mapping the checklist and the groups' choices were staged from: a
  // render that meets another (the next dataset's, read before it is
  // published here) stages from it, never previews the last one's choices
  // over it.
  let stagedFor = null;
  // The rows staged last, kept while the checklist is restaged from a new
  // mapping (after Apply or Revert), so a representation that is listed
  // again keeps its row -- its DOM node and whether its editor is open.
  let previousRows = [];
  let nextRowUid = 0;
  // One checklist row node per staged row, by the row's uid: rows are built
  // once and updated in place, never rebuilt by a render.
  const rowNodes = new Map();

  // One disclosure per further group, built once, listed between Embeddings
  // and "Read from file".
  const groupNodes = new Map(GROUP_SECTIONS.map(section => [
    section.id,
    buildGroupSection(ownerDocument, section),
  ]));
  const vectorNode = buildVectorSection(ownerDocument);
  // Expression values: a change made at once, right after Genes (the values
  // its matrix is shown in), never staged with Apply.
  const expressionNode = buildExpressionValuesSection({ onChange: change => void onExpressionChange(change), onOpen: () => renderExpression() });
  let expressionBusy = false;
  let expressionStatus = null;
  // What summing every gene would read, priced for one loader at a time.
  let expressionCost = { loader: undefined, text: '', detail: '' };
  // What Apply would sum for the cells' totals of normalized values (the
  // staged mapping onto another counts matrix), priced once per staged
  // mapping and setting: the person's price before they act, as an agent's
  // `mapping.set` is asked with it (`mappingTotalsCost`).
  /** @type {{key: string|null, text: [string, string]|null}} */
  let mappingCost = { key: null, text: null };
  const groupRoots = [...groupNodes.values(), vectorNode].map(node => node.root);
  groupRoots.splice(GROUP_SECTIONS.findIndex(section => section.id === 'genes') + 1, 0, expressionNode.root);
  const panel = buildDataMappingPanel(ownerDocument, {
    expanded,
    onToggle: next => {
      expanded = next;
    },
    groupSections: groupRoots,
  });
  root.replaceChildren(panel.root);

  function setExpanded(next) {
    expanded = next;
    panel.disclosure.setExpanded(next);
  }

  function stageFromMapping(mapping) {
    const defaults = {};
    for (const slot of DIMENSION_SLOTS) {
      const ref = mapping.embeddings.defaults[slot];
      defaults[slot] = ref === null ? null : cloneRef(ref);
    }
    // Embeddings (1 to 3 columns) first, then wider arrays (components and
    // latent spaces), then the arrays that cannot be drawn; within each, like
    // the picker: by dimension, highest first; each dimension's default
    // first; then by name.
    const group = choice => (!choice.usable ? 2 : (choice.width ?? 0) > 3 ? 1 : 0);
    const choices = [...state.getRepresentationChoices()].sort((left, right) => (
      group(left) - group(right) ||
      (right.dimension ?? 0) - (left.dimension ?? 0) ||
      Number(right.isDefault) - Number(left.isDefault) ||
      left.name.localeCompare(right.name, 'en')
    ));
    const unclaimed = [...previousRows];
    return {
      rows: choices.map(choice => {
        const at = unclaimed.findIndex(row => sameRef(row.ref, choice.ref));
        const previous = at < 0 ? null : unclaimed.splice(at, 1)[0];
        return {
          uid: previous?.uid ?? nextRowUid++,
          ref: cloneRef(choice.ref),
          enabled: choice.enabled,
          usable: choice.usable,
          reason: choice.reason,
          width: choice.width,
          name: choice.name,
          added: false,
          open: previous?.open ?? false,
          // Listed under "Other arrays": wider than a 3D layout (or not an
          // array that can be drawn) and off when the list was staged. It
          // stays there while the list is edited.
          wide: !choice.enabled && (choice.width === null || choice.width > 3),
        };
      }),
      defaults,
    };
  }

  function stagedRows(mapping) {
    if (staged === null) staged = stageFromMapping(mapping);
    return staged;
  }

  /** Drop the staged checklist; the next render restages it from the mapping. */
  function unstage() {
    if (staged !== null) previousRows = staged.rows;
    staged = null;
  }

  /**
   * The arrays the dataset offers changed (a computed one joined, left, or
   * was replaced under its key; one was found unusable): the checklist
   * lists what is offered now. A row that is still offered keeps what was
   * staged on it (on or off, its place among the other arrays, its open
   * editor), a row added by hand stays while its array is offered, and a
   * staged default whose row is gone is the mapping's again.
   */
  function restageChoices(mapping) {
    if (staged === null || stagedFor !== mapping) return;
    const edited = staged;
    previousRows = edited.rows;
    const fresh = stageFromMapping(mapping);
    const offered = new Set((state.getMappingCandidates()?.obsm ?? []).map(item => item.key));
    const rows = fresh.rows.map(row => {
      const was = edited.rows.find(other => other.uid === row.uid);
      return was === undefined ? row : { ...row, enabled: row.usable ? was.enabled : row.enabled, wide: was.wide };
    });
    for (const row of edited.rows) {
      if (row.added && offered.has(row.ref.key) && !rows.some(other => other.uid === row.uid || sameRef(other.ref, row.ref))) rows.push(row);
    }
    const defaults = {};
    for (const slot of DIMENSION_SLOTS) {
      const ref = edited.defaults[slot];
      defaults[slot] = ref === null || rows.some(row => row.enabled && sameRef(row.ref, ref)) ? ref : fresh.defaults[slot];
    }
    staged = { rows, defaults };
  }

  function dimensionOf(row) {
    if (!row.usable) return null;
    if (row.ref.columns !== null) return row.ref.columns.length;
    return state.getDimensionManager().getLayout(row.ref.key).dimension;
  }

  function nameOf(row) {
    if (row.ref.columns === null || row.width === null) return row.name;
    return state.representationNameOf({
      layoutKey: row.ref.key,
      label: row.ref.key,
      provenance: { key: row.ref.key, columns: row.ref.columns },
      width: row.width,
    });
  }

  function enabledRefs() {
    return staged.rows
      .filter(row => row.usable && row.enabled)
      .map(row => cloneRef(row.ref))
      .sort(compareEmbeddingRefs);
  }

  function nextMapping(mapping) {
    const groups = Object.fromEntries([...stagedGroups].filter(([group]) => group !== 'log1p'));
    return state.withLog1pSaid({ ...mapping, embeddings: { enabled: enabledRefs(), defaults: staged.defaults }, ...groups }, stagedWords()).mapping;
  }

  /** What is staged to be said of the matrices' values, by matrix. */
  function stagedWords() {
    return stagedGroups.get('log1p') ?? {};
  }

  /** Whether what is staged reads a matrix's values otherwise than now, not only says of them how they are read already. */
  function readsValuesOtherwise(mapping) {
    const modality = shownGroupValue(mapping, 'modality') ?? null;
    return !sameJson(state.log1pReadings(shownWords(mapping), modality), state.log1pReadings(state.getLog1pSaid(), modality));
  }

  /** What is said of the matrices of the modality shown, with what is staged. */
  function shownWords(mapping) {
    return state.log1pSaidWith(stagedWords(), shownGroupValue(mapping, 'modality') ?? null);
  }

  /** The value one group shows: its staged choice, else the mapping's. */
  function shownGroupValue(mapping, group) {
    return stagedGroups.has(group) ? stagedGroups.get(group) : mapping[group];
  }

  /** The label one choice of one group is listed with, or its value. */
  function choiceLabel(choices, value) {
    return choices.find(choice => choice.value === value)?.label ?? String(value);
  }

  /** Fill the disclosure of every group this dataset can change. */
  function renderGroupSections(mapping) {
    // Every expression choice is the modality shown's (a dataset of several).
    state.withMappingModality(shownGroupValue(mapping, 'modality') ?? null, () => renderSections(mapping));
  }

  function renderSections(mapping) {
    for (const section of GROUP_SECTIONS) {
      const fields = new Map();
      const summary = [];
      for (const { group } of section.fields) {
        let choices = state.getMappingGroupChoices(group);
        if (choices === null) continue;
        // One modality is nothing to choose.
        if (group === 'modality' && choices.length < 2) continue;
        const expression = shownGroupValue(mapping, 'expression');
        // Gene names and the highly variable column are columns of the axis
        // of the expression shown.
        if (group === 'geneNames') {
          choices = state.getGeneNameChoices(expression);
        }
        if (group === 'highlyVariable') {
          choices = state.getHighlyVariableChoices(expression);
        }
        // The values shown are the ones of the expression matrix shown;
        // without a matrix there are none to speak of.
        if (group === 'log1p' && expression === null) continue;
        if (group === 'log1p') choices = state.getLog1pChoices(expression);
        const value = group === 'log1p' ? log1pChoiceOf(shownWords(mapping)[expression]) : shownGroupValue(mapping, group);
        // The header names what differs from a plain file: a log1p, whoever
        // says it, a highly variable column only when there is one, the gene
        // names when they are a column's.
        const read = group === 'log1p' ? nextMapping(mapping).log1p[expression] ?? null : value;
        const quiet = ((group === 'highlyVariable' || group === 'log1p') && read === null) || (group === 'geneNames' && value === 'index');
        if (!quiet) summary.push(choiceLabel(choices, group === 'log1p' ? log1pChoiceOf(read) : value));
        fields.set(group, {
          options: choices.map(choice => ({
            value: encodeChoice(choice.value),
            label: choice.usable ? choice.label : `${choice.label} · ${choice.reason}`,
            disabled: !choice.usable && choice.value !== value,
            ...(choice.usable ? {} : { title: choice.reason }),
          })),
          value: encodeChoice(value),
          disabled: busy,
          disabledReason: 'Applying the data mapping…',
          error: groupErrors.get(group) ?? '',
        });
      }
      const genes = fields.size > 0 && section.id === 'genes';
      const values = genes ? log1pHints(mapping) : NO_LOG1P_HINTS;
      const hint = genes ? [values.refuted.text, values.likeCounts.text, genesHint(mapping, values.guessed.text)].filter(Boolean).join(' ') : '';
      renderGroupSection(groupNodes.get(section.id), { summary: summary.join(' · '), fields, hint, hintDetail: [values.refuted.detail, values.likeCounts.detail, values.guessed.detail].filter(Boolean).join(' ') });
    }
    // The vector fields of every embedding the panel shows, staged or not.
    const groups = state.getVectorBindingChoices(nextMapping(mapping));
    const bindings = shownGroupValue(mapping, VECTOR_SECTION.group);
    renderVectorSection(vectorNode, {
      summary: bindings.length === 0 ? 'None' : `${bindings.length} bound`,
      groups,
      selected: new Set(bindings.map(bindingKey)),
      disabled: busy,
      error: groupErrors.get(VECTOR_SECTION.group) ?? '',
      hint: groups !== null && groups.every(entry => entry.options.length === 0)
        ? 'No obsm array can be drawn on these embeddings.'
        : '',
    });
  }

  /**
   * What was decided of the matrices' log1p otherwise than the file records
   * (`getLog1pOfValues`): those read as stored although it records one
   * (`refuted`), and the matrix in use, the one Values speaks of, read as
   * log1p although it records none (`guessed`: its values show it, or
   * nothing says otherwise) or taken for counts by values a log1p could have
   * too (`likeCounts`); for each a few words for the genes line and why,
   * behind it. Nothing while Values is being changed.
   */
  function log1pHints(mapping) {
    if (changedGroups(mapping).length > 0) return NO_LOG1P_HINTS;
    const { refuted, shown, assumed, likeCounts } = state.getLog1pOfValues();
    const guessed = assumed.includes(mapping.expression)
      ? describeLog1pAssumed([mapping.expression])
      : describeLog1pShown(shown.filter(({ matrix }) => matrix === mapping.expression));
    return { refuted: describeLog1pRefuted(refuted), guessed, likeCounts: describeLikeCounts(likeCounts.includes(mapping.expression), mapping.expression) };
  }

  /**
   * The one line under the genes: why the expression matrix is raw (when
   * the default chose it over X), what was guessed, and what making the
   * names in use unique changed. `log1pGuessed`: how the log1p was guessed,
   * where the file does not record it.
   */
  function genesHint(mapping, log1pGuessed) {
    const pending = changedGroups(mapping).some(group => group === 'geneNames' || group === 'expression' || group === 'modality');
    const set = pending ? null : namesInUse();
    const note = set === null
      ? null
      : uniqueNamesNote({
          filledFromIndex: set.filledFromIndex,
          renamed: set.renamed,
          source: set.source,
        });
    const guessedGroups = pending ? [] : state.getGuessedMappingGroups();
    // One short line: what was guessed (expression without an X; Scanpy's
    // records, uns['log1p'] and var['highly_variable']), then the names note.
    const guessed = [
      guessedGroups.includes('expression') ? 'expression (no X)' : null,
      guessedGroups.includes('log1p') && Object.hasOwn(mapping.log1p, mapping.expression ?? '') ? `log1p ${log1pGuessed === '' ? 'values' : `(${log1pGuessed})`}` : null,
      guessedGroups.includes('highlyVariable') ? 'highly variable genes' : null,
    ].filter(Boolean);
    const guess = guessed.length === 0 ? '' : `Guessed: ${guessed.join(', ')}.`;
    const reason = pending ? null : RAW_REASON_TEXT[state.getExpressionReason()] ?? null;
    return [reason, guess, note].filter(Boolean).join(' ');
  }

  /** The gene-name set the gene list in use was made from. */
  function namesInUse() {
    return state.varData?.geneNames ?? null;
  }

  /** The groups whose staged value differs from the mapping's. */
  function changedGroups(mapping) {
    return SECTION_GROUPS.filter(group => stagedGroups.has(group) && (group === 'log1p'
      ? !sameJson(shownWords(mapping), state.getLog1pSaid())
      : !sameJson(stagedGroups.get(group), mapping[group])));
  }

  /**
   * The status line: its words, and beside them the key of each thing it
   * says (`data-reason`, space-separated in the order said), by which a
   * reader tells its states apart.
   *
   * @param {ReadonlyArray<readonly [string, string]>} said - `[reason, words]` pairs
   * @param {'muted'|'success'|'danger'} [tone]
   */
  function setStatus(said, tone = 'muted') {
    panel.status.set(said.map(([, words]) => words).join(' '), tone);
    panel.status.root.dataset.reason = said.map(([reason]) => reason).join(' ');
  }

  /**
   * What Apply reads for the cells' totals of normalized values, one
   * sentence ("Apply sums all 20,000 genes of layers['counts'] once for each
   * cell's total (normalized values): ~74 MB, ~12 s.") under the reason
   * `cost` (`setStatus`), or null: none, or not priced yet (the panel is
   * drawn again once it is).
   * @returns {[string, string]|null}
   */
  function describeMappingCost(next) {
    const key = JSON.stringify([next, state.getExpressionTransform()]);
    if (mappingCost.key !== key) {
      mappingCost = { key, text: null };
      void Promise.resolve(state.mappingTotalsCost(next)).then(cost => {
        if (destroyed || mappingCost.key !== key || cost === null) return;
        const reads = [
          cost.bytes === null ? null : `~${formatBytes(cost.bytes)}`,
          cost.ms === null ? null : formatRemaining(cost.ms),
        ].filter(Boolean).join(', ');
        mappingCost = { key, text: ['cost', `Apply ${lowerFirst(cost.what)}${reads === '' ? '' : `: ${reads}`}.`] };
        render();
      }, () => {});
    }
    return mappingCost.text;
  }

  /** What Apply changes in the other groups, in short sentences: `[reason, words]` pairs (`setStatus`). */
  function describeGroupConsequences(next, groupsChanged) {
    const parts = [];
    if (groupsChanged.includes('expression') || groupsChanged.includes('geneNames') || groupsChanged.includes('modality')) {
      parts.push(['genes-kept', 'Apply keeps each colored gene it finds and clears the analyses\' results.']);
    } else if (!sameJson(state.shownTransformFor(next), state.shownTransformFor(state.getDataMapping()))) {
      parts.push(['values-change', 'Apply shows the genes in other values and clears the analyses\' results.']);
    } else if (groupsChanged.includes('highlyVariable') || (groupsChanged.includes('log1p') && readsValuesOtherwise(state.getDataMapping()))) {
      parts.push(['results-out-of-date', 'Apply puts results that read these out of date.']);
    } else if (groupsChanged.includes('log1p')) {
      parts.push(['values-said', 'Apply says how the values are read already: no result changes.']);
    }
    if (groupsChanged.includes('knn')) {
      parts.push(next.knn === null
        ? ['graph-removed', 'Apply removes the neighbor graph.']
        : ['graph-replaced', 'Apply replaces the neighbor graph.']);
    }
    if (groupsChanged.includes('latent')) {
      parts.push(next.latent === null
        ? ['outliers-removed', 'Apply removes outlier filters.']
        : ['outliers-measured', 'Apply measures outliers in the new space.']);
    }
    if (groupsChanged.includes('vectorFields')) {
      // The overlay keeps its settings while a field is left, and draws one only in a view of an embedding it is
      // bound to; with none left it is off (`velocity-overlay-controls.js` `listFields`).
      parts.push(next.vectorFields.length === 0
        ? ['vector-fields-removed', 'Apply removes the vector fields; the overlay turns off.']
        : ['vector-fields-rebound', 'Apply rebinds vector fields; the overlay draws one only where its embedding is shown.']);
    }
    return parts;
  }

  /**
   * Keep each named default on an enabled row of its dimension: one turned
   * off passes to the first other row of that dimension that is on, as
   * listed, and the first embedding turned on in a dimension the mapping
   * shows none of becomes its default. A dimension the mapping already
   * shows with none named stays so: its first enabled embedding in the
   * mapping's order is shown first (`shownDefault`), and an edit of another
   * row never writes a default nobody chose.
   */
  function settleDefaults() {
    const applied = state.getDataMapping()?.embeddings.enabled ?? [];
    for (const slot of DIMENSION_SLOTS) {
      const dimension = slotDimension(slot);
      const current = staged.defaults[slot];
      if (current === null && applied.some(ref => ref.columns?.length === dimension)) continue;
      const rowsOfDimension = staged.rows.filter(
        row => row.usable && row.enabled && dimensionOf(row) === dimension
      );
      if (current !== null && rowsOfDimension.some(row => sameRef(row.ref, current))) continue;
      staged.defaults[slot] = rowsOfDimension.length === 0 ? null : cloneRef(rowsOfDimension[0].ref);
    }
  }

  /**
   * The embedding a view switched to one dimension shows first, as staged:
   * its named default, else its first enabled embedding in the mapping's
   * (canonical) order, as keys 1, 2 and 3 and a view moved off a removed
   * embedding take it (`DimensionManager.getOpeningLayout`).
   */
  function shownDefault(slot) {
    if (staged.defaults[slot] !== null) return staged.defaults[slot];
    const dimension = slotDimension(slot);
    return staged.rows
      .filter(row => row.usable && row.enabled && dimensionOf(row) === dimension)
      .map(row => row.ref)
      .sort(compareEmbeddingRefs)[0] ?? null;
  }

  /**
   * Rows whose embedding draws a vector field -- as the Vector fields
   * disclosure stages it -- cannot be turned off until it is unbound.
   */
  function boundRefs(mapping) {
    return shownGroupValue(mapping, 'vectorFields').map(binding => binding.embedding);
  }

  function rowProblem(row) {
    if (!row.usable || row.ref.columns === null || row.width === null) return null;
    try {
      validateEmbeddingColumns(row.ref.columns, {
        dimension: row.ref.columns.length,
        width: row.width,
      });
      return null;
    } catch (error) {
      return `${nameOf(row)}: ${error.message}`;
    }
  }

  function checklistProblem() {
    for (const row of staged.rows) {
      const problem = rowProblem(row);
      if (problem !== null) return problem;
    }
    // None on is a mapping too: the view is empty until one is computed or turned on.
    const enabled = staged.rows.filter(row => row.usable && row.enabled);
    for (let index = 1; index < enabled.length; index++) {
      for (let other = 0; other < index; other++) {
        if (sameRef(enabled[index].ref, enabled[other].ref)) {
          return `${nameOf(enabled[index])} is listed twice. Remove one of them.`;
        }
      }
    }
    if (enabled.length > 0 && DIMENSION_SLOTS.every(slot => staged.defaults[slot] === null)) {
      return 'Make one embedding a default.';
    }
    return null;
  }

  /**
   * The Embeddings line, one line at the sidebar's narrowest: how many are
   * on and which dimensions have a default ("5 on · defaults 3D, 2D, 1D");
   * which embedding is each default is its row's Default mark in the
   * checklist below, where every name already stands.
   */
  function describeCurrent(mapping) {
    const count = mapping.embeddings.enabled.length;
    const slots = [...DIMENSION_SLOTS].reverse()
      .filter(slot => mapping.embeddings.defaults[slot] !== null)
      .map(slot => slot.toUpperCase());
    const parts = [`${count} on`, ...(slots.length === 0 ? [] : [`defaults ${slots.join(', ')}`])];
    // The embeddings' own guesses; the other groups say theirs in their sections.
    if (state.getGuessedMappingGroups().some(group => group.startsWith('embeddings.'))) parts.push('guessed');
    return parts.join(' · ');
  }

  /**
   * The mapping in one line, for the collapsed section's header: how many
   * embeddings are on and the default of each dimension, an embedding named
   * once with its dimensions ("4 embeddings · UMAP 3D/2D/1D"), and whether
   * it was guessed.
   */
  function describeSection(mapping) {
    const dimensionManager = state.getDimensionManager();
    const byName = new Map();
    for (const slot of [...DIMENSION_SLOTS].reverse()) {
      const ref = mapping.embeddings.defaults[slot];
      if (ref === null) continue;
      const name = state.representationNameOf(dimensionManager.getLayout(dimensionManager.resolveRepresentation(ref)));
      byName.set(name, [...(byName.get(name) ?? []), slot.toUpperCase()]);
    }
    const parts = [formatCountOf(mapping.embeddings.enabled.length, 'embedding'), ...[...byName].map(([name, slots]) => `${name} ${slots.join('/')}`)];
    if (state.getGuessedMappingGroups().some(group => group.startsWith('embeddings.'))) parts.push('guessed');
    return parts.join(' · ');
  }

  /** The columns named like the cells' totals that are not them, as a sentence after the source's; empty for none. */
  const notTotals = ({ refused }) => (refused.length === 0 ? '' : ` ${refusedTotalsWords(refused)}.`);

  /**
   * Where each cell's total comes from, as the section's line says it in
   * one line (the sidebar's narrowest width): an obs column, or every gene
   * summed (what that reads, priced at the link once per loader,
   * `expressionTransformCost`, which first asks the file whether a column
   * only named like a total is one: some megabytes read, so not before the
   * section is open); what the totals cover, and which column so named is
   * not them, is its detail.
   */
  function expressionSource() {
    const plan = state.cellTotalsPlan();
    if (countsAntibodies(state.getDataMapping()?.modality ?? null)) return { text: '', detail: '' };
    if (plan.field !== null) {
      return {
        text: `Totals: obs['${plan.field}']`,
        detail: plan.over === 'stored genes'
          ? 'The file sums the genes it stores: a gene panel\'s totals, not the whole transcriptome.'
          : plan.over === 'all genes' ? 'The file records each cell\'s total over every gene, before any was left out.'
            : plan.over === 'source panel' ? 'The file records each cell\'s total over its source\'s gene panel: more genes than it stores, not the whole transcriptome.'
              : ['A column named like a cell\'s total count, and no less than the genes of any cell looked at.', notTotals(plan)].join(''),
      };
    }
    if (plan.unasked !== null && !expressionNode.isOpen()) return { text: 'Totals: …', detail: '' };
    const loader = state.varFieldLoader ?? null;
    if (expressionCost.loader !== loader) {
      expressionCost = { loader, text: plan.unasked === null ? `Totals: summed (${formatCountOf(plan.genes, 'gene')})` : 'Totals: …', detail: '' };
      void state.expressionTransformCost({ normalize: true, log1p: false }).then(cost => {
        if (destroyed || expressionCost.loader !== loader) return;
        const reads = cost === null ? 'read already' : [
          cost.bytes === null ? null : `reads ~${formatBytes(cost.bytes)}`,
          // `formatRemaining` says "~" itself.
          cost.ms === null ? null : formatRemaining(cost.ms),
        ].filter(Boolean).join(', ');
        expressionCost = {
          loader,
          text: `Totals: summed${reads === '' ? '' : ` (${reads})`}`,
          detail: `No obs column holds each cell's total count: switching normalization on reads every gene once and sums it per cell. prepare() writes obs['total_counts'] so this is free.${notTotals(state.cellTotalsPlan())}`,
        };
        renderExpression();
      }, error => {
        if (destroyed || expressionCost.loader !== loader || state.cellTotalsPlan().unasked === null) return;
        expressionCost = { loader, text: 'Totals: not known', detail: `Whether an obs column holds each cell's total count could not be read: ${error?.message ?? String(error)}` };
        renderExpression();
      });
    }
    return { text: expressionCost.text, detail: expressionCost.detail };
  }

  /** The section's header: the values of what is mapped, and those of the proteins beside it once they are not their counts. */
  function expressionSummary(mapping, proteins) {
    const shown = state.getShownExpressionTransform();
    const value = proteins.now;
    if (proteins.modality === null || value === PROTEIN_VALUES[0] || countsAntibodies(mapping.modality ?? null)) return transformWords(shown);
    return `${transformShortWords(shown)} · proteins ${PROTEIN_WORDS[value]}`;
  }

  /** The Expression values section, from the state. */
  function renderExpression() {
    const mapping = state.getDataMapping();
    const shown = mapping !== null && mapping.expression !== null && (state.getVarAxisGeneCount?.() ?? 0) > 0;
    if (!shown) {
      expressionNode.render({ shown: false });
      return;
    }
    const offer = state.expressionTransformOffer();
    const source = offer.offered ? expressionSource() : { text: '', detail: '' };
    const proteins = state.proteinValuesOffer();
    expressionNode.render({
      shown: true,
      genes: !countsAntibodies(mapping.modality ?? null),
      proteins: proteins.modality === null ? null : proteins,
      summary: expressionSummary(mapping, proteins),
      asked: state.getExpressionTransform(),
      medianCells: state.medianCellsNow(),
      offered: offer.offered,
      reason: offer.reason,
      source: source.text,
      sourceDetail: source.detail,
      busy: expressionBusy,
      status: expressionStatus,
    });
  }

  /** A switch turned: the change, made at once (`expression.transform.set`). */
  async function onExpressionChange(change) {
    if (expressionBusy) return;
    expressionBusy = true;
    expressionStatus = {
      text: change.target === 'median' ? 'Taking the median of the cells\' totals…' : change.normalize === true ? 'Reading each cell\'s total…' : change.proteins === 'clr' ? 'Reading every protein…' : change.proteins !== undefined ? 'Showing the proteins again…' : 'Showing the genes again…',
      tone: 'muted',
    };
    renderExpression();
    try {
      await dispatchFromControl('expression.transform.set', change, { failure: 'Could not change the expression values', category: 'data' });
    } finally {
      expressionStatus = null;
      expressionBusy = false;
      renderExpression();
    }
  }

  function render() {
    if (destroyed) return;
    renderExpression();
    const focused = ownerDocument.activeElement;
    const focusedId = focused?.id ?? '';
    const mapping = state.getDataMapping();
    panel.emptyState.hidden = mapping !== null;
    panel.body.hidden = mapping === null;
    if (mapping === null) {
      staged = null;
      previousRows = [];
      rowNodes.clear();
      writeText(panel.description, '—');
      onSummary('');
      panel.rows.replaceChildren();
      panel.more.content.replaceChildren();
      for (const node of [...groupNodes.values(), vectorNode]) node.root.hidden = true;
      return;
    }
    if (stagedFor !== mapping && !busy) {
      unstage();
      stagedGroups.clear();
    }
    stagedFor = mapping;
    stagedRows(mapping);
    writeText(panel.description, describeCurrent(mapping));
    onSummary(describeSection(mapping));
    const guessed = new Set(state.getGuessedMappingGroups());
    const bound = boundRefs(mapping);
    const enabledCount = staged.rows.filter(row => row.usable && row.enabled).length;
    const canAddColumns = state.canMapAnyEmbedding();

    const nodes = staged.rows.map((row, index) => {
      const dimension = dimensionOf(row);
      const slot = dimension === null ? null : dimensionSlot(dimension);
      const isDefault = slot !== null && row.enabled && sameRef(shownDefault(slot), row.ref);
      let lockedReason = null;
      if (row.enabled && bound.some(ref => sameRef(ref, row.ref))) {
        lockedReason = 'A vector field is drawn on this embedding, so it stays on.';
      } else if (row.enabled && enabledCount === 1) {
        lockedReason = 'At least one embedding stays on.';
      }
      const siblings = staged.rows.filter(other => other.ref.key === row.ref.key);
      // Every array of two or more columns can be shown at any 1 to 3 of
      // them, so its dimension and columns can always be changed.
      const configurable = row.usable && row.width !== null && row.width > 1 && row.ref.columns !== null;
      const model = {
        index,
        name: nameOf(row),
        title: row.ref.columns === null
          ? row.ref.key
          : `obsm['${row.ref.key}'], columns ${row.ref.columns.join(', ')} (0-based)`,
        dimension,
        enabled: row.enabled,
        isDefault,
        usable: row.usable,
        reason: row.reason,
        busy,
        lockedReason,
        columns: configurable ? { width: row.width, selected: row.ref.columns } : null,
        removable: row.added || (siblings.length > 1 && !row.enabled),
        guessed: isDefault && slot !== null && guessed.has(`embeddings.${slot}`)
          && sameRef(mapping.embeddings.defaults[slot], row.ref),
        open: configurable && row.open,
        tissue: configurable && state.getTissueArray(row.ref.key)?.tissue === true,
        widthNote: row.wide && row.width !== null && !row.enabled
          ? `${formatCountOf(row.width, 'column')}`
          : null,
        add: configurable && canAddColumns && row.width > 3
          ? {
              key: row.ref.key,
              name: state.representationNameOf({ layoutKey: row.ref.key, label: row.ref.key, provenance: null }),
            }
          : null,
      };
      const shape = `${row.usable}:${configurable}`;
      let entry = rowNodes.get(row.uid);
      if (entry === undefined || entry.shape !== shape) {
        entry = { shape, ...createRepresentationRow(ownerDocument, { usable: row.usable, configurable }) };
        rowNodes.set(row.uid, entry);
      }
      entry.update(model);
      return entry.root;
    });
    const listed = new Set(staged.rows.map(row => row.uid));
    for (const uid of rowNodes.keys()) if (!listed.has(uid)) rowNodes.delete(uid);
    const wide = staged.rows.map(row => row.wide === true);
    const moreNodes = nodes.filter((_, index) => wide[index]);
    const mainNodes = nodes.filter((_, index) => !wide[index]);
    syncChildren(panel.more.content, moreNodes);
    panel.more.root.hidden = moreNodes.length === 0;
    writeText(panel.more.title, `Other arrays (${moreNodes.length})`);
    syncChildren(panel.rows, moreNodes.length === 0 ? mainNodes : [...mainNodes, panel.more.root]);
    renderGroupSections(mapping);

    const next = nextMapping(mapping);
    const embeddingsChanged = !sameJson(next.embeddings, mapping.embeddings);
    const groupsChanged = changedGroups(mapping);
    const changed = embeddingsChanged || groupsChanged.length > 0;
    panel.revert.disabled = busy || !changed;
    const problem = embeddingsChanged ? checklistProblem() : null;
    let canApply = changed && problem === null && !busy;
    if (!busy) {
      if (!changed) {
        setStatus(loadError === null ? [] : [['failed', loadError]], loadError === null ? 'muted' : 'danger');
      } else if (problem !== null) {
        setStatus([['embeddings-unusable', problem]], 'danger');
      } else {
        const refusal = state.describeDataMappingRefusal(next);
        if (refusal !== null) {
          canApply = false;
          setStatus([['refused', refusal]], 'danger');
        } else {
          const parts = [];
          if (embeddingsChanged) {
            const moves = state.previewRepresentationMoves(next);
            parts.push(moves === 0
              ? ['embeddings-offered', 'Apply offers these embeddings to every view.']
              : ['views-switched', `Apply also switches ${moves === 1 ? '1 view' : `${formatCountOf(moves, 'view')}`} to the new default.`]);
          }
          parts.push(...describeGroupConsequences(next, groupsChanged));
          const cost = groupsChanged.length > 0 ? describeMappingCost(next) : null;
          if (cost !== null) parts.push(cost);
          setStatus(parts, 'muted');
        }
      }
    }
    panel.apply.disabled = !canApply;
    // A disabled button says why, as every disabled control does.
    const idleReason = busy ? 'Applying the data mapping…' : 'Change something above first.';
    panel.revert.title = panel.revert.disabled ? idleReason : 'Drop the changes above.';
    panel.apply.title = panel.apply.disabled
      ? (changed ? 'Fix the problem shown above first.' : idleReason)
      : 'Load what changed and show it.';
    // Rows are updated in place, so the focused control is normally still
    // there; one that a render did replace (a row rebuilt) is found by id.
    if (focused !== null && focused !== undefined && !focused.isConnected && focusedId !== '') {
      ownerDocument.getElementById(focusedId)?.focus({ preventScroll: true });
    }
  }

  function rowAt(target) {
    const node = target.closest('.data-mapping-row');
    if (node === null) return null;
    return staged.rows[Number(node.dataset.row)] ?? null;
  }

  function nextUnusedColumns(key, count, width) {
    const used = new Set(
      staged.rows.filter(row => row.ref.key === key && row.ref.columns !== null)
        .flatMap(row => row.ref.columns)
    );
    const free = [];
    for (let column = 0; column < width && free.length < count; column++) {
      if (!used.has(column)) free.push(column);
    }
    for (let column = 0; column < width && free.length < count; column++) {
      if (!free.includes(column)) free.push(column);
    }
    return free;
  }

  function changeRef(row, columns) {
    const oldSlot = dimensionSlot(row.ref.columns.length);
    const wasDefault = sameRef(staged.defaults[oldSlot], row.ref);
    row.ref = { key: row.ref.key, columns };
    if (wasDefault && columns.length === Number(oldSlot[0])) {
      staged.defaults[oldSlot] = cloneRef(row.ref);
    }
    settleDefaults();
  }

  function onRowsChange(event) {
    const target = event.target;
    if (busy || staged === null) return;
    const row = rowAt(target);
    if (row === null) return;
    if (target instanceof HTMLInputElement && target.classList.contains('data-mapping-tissue')) {
      void dispatchFromControl('view.tissue.set', { key: row.ref.key, tissue: target.checked }, { failure: 'Could not change how the array is shown', category: 'data' }).then(render);
      return;
    }
    loadError = null;
    if (target instanceof HTMLInputElement && target.classList.contains('data-mapping-enable')) {
      row.enabled = target.checked;
      settleDefaults();
    } else if (target instanceof HTMLSelectElement && target.classList.contains('data-mapping-axes')) {
      const count = Number(target.value);
      const columns = row.ref.columns.slice(0, count);
      for (const column of nextUnusedColumns(row.ref.key, row.width, row.width)) {
        if (columns.length >= count) break;
        if (!columns.includes(column)) columns.push(column);
      }
      changeRef(row, columns);
    } else if (target instanceof HTMLSelectElement && target.dataset.axis !== undefined) {
      const columns = [...row.ref.columns];
      columns[Number(target.dataset.axis)] = Number(target.value);
      changeRef(row, columns);
    } else {
      return;
    }
    render();
  }

  function onRowsClick(event) {
    if (busy || staged === null) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return;
    const add = target.closest('.data-mapping-add');
    if (add !== null) {
      const key = add.dataset.key;
      const source = staged.rows.find(row => row.ref.key === key);
      const columns = nextUnusedColumns(key, 2, source.width);
      const index = staged.rows.findLastIndex(row => row.ref.key === key) + 1;
      // The new selection opens its editor: its columns are what it is for.
      staged.rows.splice(index, 0, {
        ...source,
        uid: nextRowUid++,
        ref: { key, columns },
        enabled: true,
        added: true,
        open: true,
        wide: false,
      });
      settleDefaults();
      render();
      ownerDocument.getElementById(`data-mapping-row-${index}`)?.focus({ preventScroll: true });
      return;
    }
    const row = rowAt(target);
    if (row === null) return;
    if (target.closest('.data-mapping-edit') !== null) {
      row.open = !row.open;
      render();
    } else if (target.closest('.data-mapping-default') !== null) {
      staged.defaults[dimensionSlot(dimensionOf(row))] = cloneRef(row.ref);
      render();
    } else if (target.closest('.data-mapping-remove') !== null) {
      staged.rows.splice(staged.rows.indexOf(row), 1);
      settleDefaults();
      render();
    }
  }

  function onGroupsChange(event) {
    const target = event.target;
    if (busy) return;
    const mapping = state.getDataMapping();
    if (mapping === null) return;
    loadError = null;
    if (target instanceof HTMLInputElement && target.dataset.mappingGroup === VECTOR_SECTION.group) {
      groupErrors.delete(VECTOR_SECTION.group);
      const bindings = shownGroupValue(mapping, VECTOR_SECTION.group)
        .filter(binding => bindingKey(binding) !== target.value);
      if (target.checked) bindings.push(JSON.parse(target.value));
      stagedGroups.set(VECTOR_SECTION.group, sortVectorBindings(bindings));
      render();
      return;
    }
    if (!(target instanceof HTMLSelectElement)) return;
    const group = target.dataset.mappingGroup;
    if (!SECTION_GROUPS.includes(group)) return;
    groupErrors.delete(group);
    if (group === 'log1p') {
      // The menu speaks of the expression matrix shown only.
      stagedGroups.set('log1p', { ...stagedWords(), [shownGroupValue(mapping, 'expression')]: log1pWordOf(target.value) });
      render();
      return;
    }
    const value = decodeChoice(target.value);
    if (group === 'modality' && value === mapping.modality) {
      // Back to the mapping's modality: back to its own matrix and columns.
      for (const key of ['modality', 'expression', 'geneNames', 'highlyVariable']) stagedGroups.set(key, mapping[key]);
      stagedGroups.delete('log1p');
      render();
      return;
    }
    if (group === 'modality' || group === 'expression') {
      // The groups that follow another modality or matrix move with it, by
      // the rule `mapping.set` applies too (`followMappingChanges`).
      const shown = nextMapping(mapping);
      const followed = state.followMappingChanges(shown, { [group]: value });
      for (const key of [group, 'expression', 'geneNames', 'highlyVariable']) {
        if (key === group || !sameJson(followed[key], shown[key])) stagedGroups.set(key, followed[key]);
      }
      // What was to be said was of the other modality's matrices.
      if (group === 'modality') stagedGroups.delete('log1p');
      render();
      return;
    }
    stagedGroups.set(group, value);
    render();
  }

  async function onApply() {
    const mapping = state.getDataMapping();
    if (busy || mapping === null || staged === null) return;
    const next = nextMapping(mapping);
    // The apply belongs to the dataset shown now. Once another one is
    // published (`datasetPublished` has reset the panel for it), the outcome
    // -- the transaction refuses to finish -- writes nothing into its panel.
    // The open cells grown or cut in place are the same dataset.
    const publication = publications;
    const superseded = () => destroyed || publications !== publication;
    busy = true;
    setStatus([['loading', 'Loading…']], 'muted');
    render();
    try {
      await getActions().dispatch('mapping.set', mappingParamsOf(mapping, next, changedGroups(mapping).includes('log1p') ? stagedWords() : {}));
      if (superseded()) return;
      unstage();
      stagedGroups.clear();
      groupErrors.clear();
      loadError = null;
      // What the change removed (a filter in other units, a coloring by a gene that is gone) is said by the state, whoever asked.
      setStatus([['applied', 'Applied.']], 'success');
    } catch (error) {
      if (superseded()) return;
      loadError = error instanceof Error ? error.message : String(error);
      if (error instanceof EmbeddingLoadError) {
        // An embedding failed its load-time check: it stays off, with its
        // reason. The type, not the
        // key, says so: one obsm key can also be a latent space or a vector
        // field, whose refusal belongs to that group.
        unstage();
      } else if (error instanceof MappingLoadError) {
        // A group's choice failed its check: that group shows the reason, in
        // its open disclosure, and goes back to what is applied.
        for (const group of changedGroups(mapping)) {
          const value = stagedGroups.get(group);
          const names = group === VECTOR_SECTION.group
            ? value.some(binding => binding.key === error.key)
            : [error.key, `column:${error.key}`, `layer:${error.key}`].includes(value);
          if (!names) continue;
          groupErrors.set(group, `${error.key}: ${error.reason}.`);
          stagedGroups.delete(group);
          const section = group === VECTOR_SECTION.group
            ? vectorNode
            : groupNodes.get(GROUP_SECTIONS.find(entry => entry.fields.some(field => field.group === group)).id);
          section.disclosure.setExpanded(true);
        }
      }
      setStatus([['failed', loadError]], 'danger');
    } finally {
      busy = false;
      if (superseded()) {
        if (!destroyed) render();
      } else {
        const message = panel.status.root.textContent;
        const { tone, reason } = panel.status.root.dataset;
        render();
        panel.status.set(message, tone);
        panel.status.root.dataset.reason = reason;
      }
    }
  }

  function onRevert() {
    if (busy) return;
    unstage();
    stagedGroups.clear();
    groupErrors.clear();
    loadError = null;
    render();
  }

  /**
   * Show the checklist: open the Session panel, its Data mapping section and
   * the Embeddings disclosure, and on request the sidebar (the phone sheet),
   * then bring it into view. `focusGroup` (a group such as `latent`) brings that group's
   * choice into view and focuses it instead.
   */
  function reveal({ openSidebar = false, focusGroup = null } = {}) {
    if (destroyed) return;
    // The group's choice, by the id its field is drawn with (`data-mapping-gene-names` for `geneNames`).
    const groupSection = focusGroup === null ? undefined : GROUP_SECTIONS.find(entry => entry.fields.some(field => field.group === focusGroup));
    const fieldId = groupSection?.fields.find(field => field.group === focusGroup).id ?? null;
    const target = fieldId === null ? null : ownerDocument.getElementById(fieldId);
    const bringIntoView = () => {
      if (destroyed) return;
      expandSessionSection(ownerDocument, 'dataMapping');
      setExpanded(true);
      // The group's own disclosure opens too.
      if (target !== null) groupNodes.get(groupSection.id)?.disclosure.setExpanded(true);
      if (target !== null) {
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
        return;
      }
      panel.disclosure.root.scrollIntoView({ block: 'nearest' });
      if (openSidebar) panel.disclosure.header.focus({ preventScroll: true });
    };
    // The sidebar first, then the sections and the focus (while hidden it is
    // inert): the one order of `revealInSidebar`.
    if (openSidebar) void revealInSidebar(ownerDocument, bringIntoView);
    else bringIntoView();
  }

  function announceBestGuess(mapping) {
    if (state.getDataMappingOrigin() !== 'best_guess' || notifiedMapping === mapping) return;
    notifiedMapping = mapping;
    // The notification is about what is drawn: the guessed embeddings.
    const guessed = state.getGuessedMappingGroups().filter(group => group.startsWith('embeddings.'));
    if (guessed.length === 0) return;
    // Only an AnnData source is guessed, and every AnnData source can plot
    // any obsm array, so the panel can always change what the guess showed.
    const notifications = notices;
    if (guessNotificationId !== null && notifications.hasNotification(guessNotificationId)) {
      notifications.dismiss(guessNotificationId);
    }
    const candidates = state.getMappingCandidates();
    const widthOf = key => {
      const item = candidates?.obsm.find(entry => entry.key === key);
      return item === undefined ? null : obsmWidth(item);
    };
    guessNotificationId = notifications.info(describeBestGuess(mapping, guessed, widthOf), {
      category: 'data',
      duration: 0,
      action: { label: 'Show', run: () => reveal({ openSidebar: true }) },
    });
  }

  /** An applied mapping: drop staged choices that are now current. */
  function onMappingChanged() {
    if (destroyed) return;
    if (!busy) {
      unstage();
      stagedGroups.clear();
    }
    render();
  }

  /**
   * A dataset (or none) was published: start from its mapping, and say so when
   * it was guessed.
   */
  function datasetPublished() {
    if (destroyed) return;
    publications += 1;
    // Every dataset starts collapsed: the notification's Show opens it.
    setExpanded(false);
    panel.more.setExpanded(false);
    for (const node of [...groupNodes.values(), vectorNode, expressionNode]) node.disclosure.setExpanded(false);
    expressionStatus = null;
    staged = null;
    previousRows = [];
    stagedGroups.clear();
    groupErrors.clear();
    loadError = null;
    setStatus([]);
    render();
    const mapping = state.getDataMapping();
    if (mapping !== null) announceBestGuess(mapping);
  }

  panel.rows.addEventListener('change', onRowsChange, { signal: lifecycle.signal });
  panel.rows.addEventListener('click', onRowsClick, { signal: lifecycle.signal });
  panel.apply.addEventListener('click', () => {
    void onApply();
  }, { signal: lifecycle.signal });
  panel.revert.addEventListener('click', onRevert, { signal: lifecycle.signal });
  for (const node of [...groupNodes.values(), vectorNode]) {
    node.root.addEventListener('change', onGroupsChange, { signal: lifecycle.signal });
  }
  const unsubscribeMapping = state.on('mapping:changed', onMappingChanged);
  // The arrays offered changed: a computed one joined or left, or a choice
  // found unusable when it was read (a latent space with a NaN) is offered
  // no more.
  const unsubscribeChoices = state.on('mapping:choices-changed', () => {
    if (destroyed) return;
    const mapping = state.getDataMapping();
    if (mapping !== null && !busy) restageChoices(mapping);
    render();
  });
  // The gene list of a dataset just shown, read after its first view: the
  // gene-name hint reads it.
  const unsubscribeGenesListed = state.on('genes:listed', () => render());
  // The expression values changed (here, by an agent, a session or a step).
  const unsubscribeExpression = state.on('expression:changed', () => renderExpression());
  // An array was marked as a tissue, or no longer.
  const unsubscribeTissue = state.on('tissue:changed', () => render());

  datasetPublished();

  return {
    datasetPublished,
    render,
    reveal,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lifecycle.abort();
      unsubscribeMapping();
      unsubscribeGenesListed();
      unsubscribeExpression();
      unsubscribeTissue();
      unsubscribeChoices();
      root.replaceChildren();
    },
  };
}
