/**
 * @fileoverview Exact gene-expression (var field) selector UI contract.
 *
 * In a dataset of several modalities the search finds the features of every
 * one (`DataState.otherFeatures`): the mapped modality's genes and, by the
 * same ranking, the others' (`CD3` of `prot`), each hit with its modality
 * beside it. Choosing one of another modality colors by it under its full
 * name (`prot:CD3`), which nothing here renames or deletes.
 *
 * @module ui/modules/field-selector-gene-expression
 */

import { isModalityFeature } from '../../utils/field-identity.js';
import { createIntentPrefetcher } from '../../utils/intent-prefetch.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { writeText } from '../../utils/dom-utils.js';
import { notices } from '../../../utils/notices.js';
import { isCancellation, cancelled, cancellationKind } from '../../../utils/abort.js';
import {
  explainContinuousPayloadFailure,
} from '../../../data/continuous-payload-diagnosis.js';
import { FieldSource } from '../../utils/field-constants.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { createWindowedListbox } from '../components/windowed-listbox.js';
import { READING_NAMES_LINE, UNREAD_NAMES_LINE, createCommonNamesLookup } from '../components/common-names-lookup.js';
import { NO_GENES } from '../find/find-ranking.js';
import { createGeneNamesLookup, geneNamesPlace } from '../components/gene-names-offer.js';
import { handFocus, isFocusGiven } from '../core/kept-focus.js';
import { openNewFieldMenu } from './new-field-menu.js';
import { createControlMark } from '../components/control-mark.js';
import { renamedMark } from './field-marks.js';
import { countedSharedNames, sharedNameText } from '../../../data/gene-names.js';
import { commonNameNote, commonNameTitle } from '../../../data/library/common-names.js';
import {
  GeneUnavailableError,
  describeUnavailableGene,
  describeCommonName,
  isListed,
  otherNamesOf,
  rankGenesNamed,
  resolveExactGene,
  resolveTypedGene,
} from '../../utils/gene-lookup.js';
import { requireExactKeys, requireMethod } from '../../../utils/exact-record.js';
import { ContractError, isReported } from '../../../utils/errors.js';
import { useOpenCells } from '../../../data/open-cells-work.js';
import { inView } from '../../state/domains/view-list.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { describeUnshownField, unshownChoiceReason } from './field-interaction-owner.js';
import { geneIdentities } from '../../analysis/shared/gene-sets.js';
import { namesakesOfGene } from '../../actions/targets/fields.js';
import { readOnlyFieldRefusal } from '../../actions/definitions/fields.js';
import { quoteName } from '../../actions/targets/names.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { dispatchFromControl, isQuietFailure, viewOfChoice } from '../../actions/control-dispatch.js';

const INIT_KEYS = new Set([
  'state',
  'interactionOwner',
  'dom',
  'callbacks',
  'obsDom',
  'noneFieldValue'
]);
const DOM_TYPES = new Map([
  ['geneContainer', 'HTMLElement'],
  ['geneSearch', 'HTMLInputElement'],
  ['geneMark', 'HTMLElement'],
  ['geneDropdown', 'HTMLElement'],
  ['geneNewBtn', 'HTMLButtonElement'],
  ['geneRenameBtn', 'HTMLButtonElement'],
  ['geneDeleteBtn', 'HTMLButtonElement'],
  ['geneClearBtn', 'HTMLButtonElement']
]);
const OBS_DOM_TYPES = new Map([
  ['categoricalSelect', 'HTMLSelectElement'],
  ['continuousSelect', 'HTMLSelectElement']
]);
const CALLBACK_KEYS = new Set([
  'onActiveFieldChanged',
  'onCutField',
  'onStartFieldRename',
  'onStartFieldDelete',
  'onBusyChanged',
  'onActivateField',
  'onAdoptDatasetGeneration',
  'onChooseGeneNames',
  'onDuplicateField',
  'onClearColoring'
]);
const RETURN_KEYS = new Set([
  'clearGeneSelection',
  'colorByGene',
  'clearLocalSelectionUI',
  'destroy',
  'featuresFound',
  'forgetEntered',
  'initGeneExpressionDropdown',
  'isChoosing',
  'selectGene',
  'syncFromState',
  'updateGeneActionButtons'
]);

/* ---------------------------------------------------------------------------
   Empty-state copy for gene search.

   A dataset's gene panel is decided by whoever wrote its file. Nothing in the
   file records what was left out: there is no original gene count, no
   dropped-gene list, and no symbol table. The only gene fact the viewer holds
   is the panel it was handed — `state.varData`, whose entries are equal in
   number to the dataset identity's `stats.n_genes`.

   So this copy states that count, says the panel is fixed upstream, and stops
   there. It must never assert that a searched gene was removed, nor guess how
   many genes are absent: the app cannot know either one. The one thing more it
   says is read from the file: that another name source of its genes holds the
   name (`gene-names-offer.js`), with the button that names them by it.
   --------------------------------------------------------------------------- */
const GENE_PANEL_HELP_URL = 'https://docs.cellucid.com/en/latest/'
  + 'user_guide/web_app/d_fields_coloring_legends/'
  + '05_troubleshooting_fields_legends.html'
  + '#symptom-gene-search-returns-nothing-enter-selects-the-wrong-gene';
const GENE_PANEL_HELP_LABEL = 'Why a gene may be missing';

function requireError(error, label) {
  if (!(error instanceof Error)) {
    throw new ContractError('gene-selector-failure', `${label} must reject with an Error`);
  }
  if (typeof error.message !== 'string' || error.message.length === 0) {
    throw new ContractError('gene-selector-failure', `${label} Error must have a non-empty message`);
  }
  return error;
}

function requireBoolean(value, label) {
  if (typeof value !== 'boolean') {
    throw new ContractError('gene-selector-flag', `${label} must be exactly boolean`);
  }
  return value;
}

function requireIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractError('gene-selector-index', `${label} must be a non-negative safe integer`);
  }
  return value;
}

function requireActiveIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < -1) {
    throw new ContractError('gene-selector-active-index', `${label} must be -1 or a non-negative safe integer`);
  }
  return value;
}

/**
 * Genes the dataset itself published, excluding every field created inside
 * Cellucid. Duplicates add entries to the inventory and deletions never remove
 * them, so this count stays equal to the file's gene axis for the whole
 * session.
 *
 * @param {ReadonlyArray<object>} inventory
 * @returns {number}
 */
function countPublishedGenes(inventory) {
  let published = 0;
  for (const field of inventory) {
    if (field._isUserDefined !== true) published += 1;
  }
  return published;
}

/**
 * What a gene search that finds nothing says: which list it searched (the
 * gene names of the file's var index, as many as the file holds, or the
 * column Data mapping names them by), and where another names column is
 * chosen. Nothing is guessed: no column is named but the one in use.
 *
 * @param {number} publishedGeneCount
 * @param {string|null} namesColumn - The var column naming the genes, null for the var index
 * @param {ReadonlyArray<{modality: string}>} others - The features of other modalities searched too
 * @returns {string}
 */
function formatGenePanelNote(publishedGeneCount, namesColumn, others) {
  const source = namesColumn === null ? 'its var index' : `var['${namesColumn}']`;
  const counts = new Map();
  for (const { modality } of others) counts.set(modality, (counts.get(modality) ?? 0) + 1);
  const beside = [...counts].map(([modality, count]) => ` and the ${formatCountOf(count, 'feature')} of ${modality}`).join('');
  return `Searched the ${formatCountOf(publishedGeneCount, 'gene')} of this dataset, named by ${source}${beside}; `
    + 'another var column of the file (symbols) can name them instead.';
}

// The state's var inventory is checked field by field when it is published
// and as it grows (state/managers/field/field-checks.js `requireFields`),
// so the gene list reads it as it is: every gene list refresh walks the genes
// once, without checking each one again.
function requireVarInventory(value) {
  if (!Array.isArray(value)) {
    throw new ContractError('gene-selector-genes-list', 'Var field inventory must be an array');
  }
  return value;
}

/**
 * Each gene's lower-cased name, kept while its name stays the same: a gene
 * list refresh after one rename lower-cases that one gene.
 * @type {WeakMap<object, {key: string, lower: string}>}
 */
const searchKeys = new WeakMap();

function searchKeyOf(field) {
  const known = searchKeys.get(field);
  if (known !== undefined && known.key === field.key) return known.lower;
  const lower = field.key.toLowerCase();
  searchKeys.set(field, { key: field.key, lower });
  return lower;
}

function requireVisibleVarEntries(value, inventory) {
  if (!Array.isArray(value)) {
    throw new ContractError('gene-selector-visible-list', 'Visible var fields must be an array');
  }
  const entries = new Array(value.length);
  for (let entryIndex = 0; entryIndex < value.length; entryIndex++) {
    const entry = value[entryIndex];
    const index = entry?.index;
    // The entry is the inventory's own field at its own slot, so it is a
    // checked field.
    if (
      !Number.isSafeInteger(index)
      || index < 0
      || index >= inventory.length
      || inventory[index] !== entry.field
    ) {
      throw Object.assign(new Error(
        `Visible var fields[${entryIndex}] must reference its exact inventory slot`
      ), { code: 'gene-selector-visible-gene' });
    }
    if (entry.field._isDeleted === true) {
      throw Object.assign(new Error('Visible var fields cannot contain a deleted field'), { code: 'gene-selector-visible-deleted' });
    }
    entries[entryIndex] = { field: entry.field, originalIdx: index };
  }
  return entries;
}

function requireFieldInfo(value, field) {
  requireExactKeys(
    value,
    new Set(['field', 'pointCount', 'centroidInfo']),
    'Activate var field result'
  );
  if (value.field !== field) {
    throw Object.assign(new Error(
      'Activate var field result.field must equal the selected gene'
    ), { code: 'gene-selector-result-gene' });
  }
  if (!Number.isSafeInteger(value.pointCount) || value.pointCount < 0) {
    throw new ContractError('gene-selector-result-count',
      'Activate var field result.pointCount must be a non-negative safe integer'
    );
  }
  if (value.centroidInfo !== '') {
    throw new ContractError('gene-selector-result-centroids',
      'Activate var field result.centroidInfo must be the empty string'
    );
  }
  return value;
}

export function initGeneExpressionSelector(options) {
  requireExactKeys(options, INIT_KEYS, 'Gene expression selector options');
  const {
    state,
    interactionOwner,
    dom,
    callbacks,
    obsDom,
    noneFieldValue
  } = options;
  for (const methodName of [
    'ensureVarFieldLoaded',
    'featureModalities',
    'measuresProteins',
    'getActiveViewId',
    'getDatasetGeneration',
    'getVarAxisGeneration',
    'getVarFields',
    'getVisibleFields',
    'locateVarField',
    'otherFeatures',
    'otherFeaturesRead',
    'setActiveVarField'
  ]) {
    requireMethod(state, methodName, 'Gene expression selector state');
  }
  for (const methodName of [
    'assertCurrent',
    'isCurrent',
    'isSuspended',
    'retirementOf',
    'run',
    'suspensionReason',
    'track'
  ]) {
    requireMethod(
      interactionOwner,
      methodName,
      'Gene selector interaction owner'
    );
  }
  requireExactKeys(callbacks, CALLBACK_KEYS, 'Gene selector callbacks');
  for (const callbackName of CALLBACK_KEYS) {
    if (typeof callbacks[callbackName] !== 'function') {
      throw new ContractError('gene-selector-callback',
        `Gene selector callbacks.${callbackName} must be a function`
      );
    }
  }
  if (noneFieldValue !== '-1') {
    throw new ContractError('gene-selector-none-value',
      'Gene selector noneFieldValue must be exactly "-1"'
    );
  }
  requireExactKeys(dom, new Set(DOM_TYPES.keys()), 'Gene selector DOM');
  requireExactKeys(
    obsDom,
    new Set(OBS_DOM_TYPES.keys()),
    'Gene selector obs DOM'
  );

  const ownerDocument = dom.geneSearch?.ownerDocument;
  const view = ownerDocument?.defaultView;
  if (view === null || view === undefined) {
    throw new ContractError('gene-selector-document',
      'Gene selector DOM must belong to a document with a window'
    );
  }
  for (const [name, constructorName] of [...DOM_TYPES, ...OBS_DOM_TYPES]) {
    const value = DOM_TYPES.has(name) ? dom[name] : obsDom[name];
    const Constructor = view[constructorName];
    if (
      typeof Constructor !== 'function'
      || !(value instanceof Constructor)
      || value.ownerDocument !== ownerDocument
    ) {
      throw new ContractError('gene-selector-element',
        `Gene selector ${name} must be one ${constructorName} from the shared document`
      );
    }
  }

  const {
    geneContainer,
    geneSearch,
    geneMark,
    geneDropdown,
    geneNewBtn,
    geneRenameBtn,
    geneDeleteBtn,
    geneClearBtn
  } = dom;
  const { categoricalSelect, continuousSelect } = obsDom;
  const mark = createControlMark(geneSearch, geneMark);
  const lifecycle = new view.AbortController();
  let destroyed = false;
  let hasGeneExpressionFields = false;
  let geneFieldList = [];
  // The genes of the mapped modality among them, as the search lists them
  // (a feature of another modality is found with its modality's), and their
  // lower-cased keys, built once per inventory, so a keystroke filters a
  // 30,000-gene panel without allocating 30,000 strings.
  let searchedGenes = [];
  let geneSearchKeys = [];
  /** Their names as shown, in the same places. @type {string[]} */
  let geneKeys = [];
  /** By a list of them, what else the genes are known by (`knownOtherwise`). @type {WeakMap<object, import('../../utils/gene-lookup.js').OtherNames>} */
  const otherNames = new WeakMap();
  let publishedGeneCount = 0;
  let selectedGeneOriginalIdx = -1;
  // The gene being chosen (`selectGene`), with its choice's token and the view
  // it is for (`viewId`): while it is the latest choice, a refresh of the
  // selector (the gene list republished, another field's change) names it,
  // not what is shown; with another view in focus, what that one shows.
  let choosing = null;
  // Gene choices dispatched and not ended (`chooseGene`): the field menus
  // stay held while any is, and a refresh names the latest one's gene
  // (`queuedKey`) while its action waits its turn, in the view it is for
  // (`queuedView`; null: `viewOfChoice`).
  let queuedChoices = 0;
  let queuedKey = null;
  let queuedView = null;
  // The box holds what the person types from their first keystroke until
  // they choose (Enter, the list), give up (Escape) or leave it: a refresh
  // meanwhile (a choice landing, an agent's, the gene list republished)
  // names what is shown in it only then (`nameInBox`), and takes none of
  // their words away.
  let typing = false;
  /**
   * The name Enter was pressed on, from then until a gene is chosen, another
   * name is typed or it is given up (Escape): what is said of the search
   * answers it, made from what is known as it is said, so no list drawn again
   * for the same name says less. While names it could be are still read it
   * `waits` for them, in the box or after it is left, for the view it was
   * pressed in; the answer is then a choice or why there is none.
   * @type {{typed: string, viewId: string, waits: boolean}|null}
   */
  let entered = null;
  let forceDisabled = false;

  /** Name `text` in the box, unless the person is typing in it. */
  function nameInBox(text) {
    if (!typing) geneSearch.value = text;
  }

  /* The dropdown is rebuilt on every keystroke, so it cannot host the live
     region itself: a region that arrives with its own text is not reliably
     announced. This one is mounted once, beside the search box, and only its
     text changes. */
  const geneSearchStatus = ownerDocument.createElement('div');
  geneSearchStatus.className = 'sr-only';
  geneSearchStatus.setAttribute('role', 'status');
  geneSearchStatus.setAttribute('aria-live', 'polite');
  geneContainer.appendChild(geneSearchStatus);

  /** Say `text` of the search; the same again is not announced again. */
  const saySearch = text => writeText(geneSearchStatus, text);

  /* Which of the genes the file gives one name is chosen, under the box; its
     title says how the others are shown and where the values are. The status
     beside the box announces it. */
  const namesakeLine = ownerDocument.createElement('div');
  namesakeLine.className = 'gene-namesakes text-secondary';
  namesakeLine.hidden = true;
  geneContainer.appendChild(namesakeLine);
  /** @type {import('../../../data/gene-names.js').SharedName|null} */
  let namesakesSaid = null;

  /* The search box and its results are one windowed combobox list
     (components/windowed-listbox.js): every match is listed, only the options
     near what is shown are built, and focus stays in the box while the arrow
     keys move the active option. */
  /** @type {Array<{ field: any, originalIdx: number, called?: import('../../../data/library/common-names.js').CommonName|null }|{ feature: { name: string, feature: string, modality: string } }>} */
  let geneResults = [];

  geneSearch.setAttribute('aria-expanded', 'false');
  if (geneDropdown.getAttribute('id') !== null) {
    geneSearch.setAttribute('aria-controls', geneDropdown.getAttribute('id'));
  }
  geneDropdown.hidden = true;
  geneDropdown.setAttribute('aria-label', 'Matching genes');

  // Where a name that finds no gene is, once the file has said it: the
  // empty state is drawn again with it.
  let naming = false;
  const geneNamesLookup = createGeneNamesLookup({
    find: (names, options) => state.findGeneNamesChoice(names, options),
    onFound: () => listAgain(),
    signal: lifecycle.signal,
  });
  // The names people use for a gene (`PD-1`), read once one is typed.
  const commonNames = createCommonNamesLookup({
    genes: () => ({ names: geneKeys, identities: geneIdentities(state.varData) }),
    onRead: () => listAgain(),
    signal: lifecycle.signal,
  });

  // Prefetch on intent (utils/intent-prefetch.js): the gene kept active or
  // under the pointer is loaded before it is chosen.
  const genePrefetch = createIntentPrefetcher((originalIdx, signal) => (
    interactionOwner.isSuspended()
      ? undefined
      : state.ensureVarFieldLoaded(originalIdx, { signal, priority: 'low' })
  ));
  const scheduleGenePrefetch = originalIdx => {
    if (!destroyed) genePrefetch.intend(originalIdx);
  };
  const cancelGenePrefetch = () => genePrefetch.cancel();

  const geneList = createWindowedListbox({
    input: geneSearch,
    listbox: geneDropdown,
    idPrefix: `${geneDropdown.getAttribute('id') ?? 'gene-expression-dropdown'}-option`,
    buildOption: index => buildGeneOption(geneResults[index]),
    // Left (a press elsewhere, Tab), the box names what is shown -- the gene,
    // the choice under way, or nothing -- never text that chose no gene; a
    // choice is made only by Enter or a click in the list, and one that waits
    // for names still read is made all the same.
    onLeave: () => {
      if (entered?.waits === false) entered = null;
      typing = false;
      hideGeneDropdown();
      syncFromState();
    },
    onActive: index => {
      // A feature of another modality is no field until it is chosen.
      if (geneResults[index].feature === undefined) scheduleGenePrefetch(geneResults[index].originalIdx);
    },
    signal: lifecycle.signal,
  });

  function assertAlive() {
    if (destroyed) {
      throw Object.assign(new Error('Gene expression selector has been destroyed'), { code: 'gene-selector-destroyed' });
    }
  }

  /**
   * Report a gene that could not be shown, with the reason it could not be.
   *
   * This failure has a diagnosis worth writing out. `Failed to load gene: X` names the symptom and nothing
   * else — not whether the payload never arrived or arrived unusable, not what
   * was wrong with it, and not what to do. `explainContinuousPayloadFailure`
   * knows all three, and the notification center renders the newlines it uses.
   *
   * A refusal (the action's own sentence: a gene no longer on the list)
   * is said as information. The task is the dispatch (`chooseGene`): the
   * choice itself is owned by `interactionOwner` inside the action.
   *
   * @param {Promise<unknown>} task
   * @param {string} geneKey
   */
  function reportGeneSelectionFailure(task, geneKey) {
    if (
      task === null
      || typeof task !== 'object'
      || typeof task.then !== 'function'
      || typeof task.catch !== 'function'
    ) {
      throw new ContractError('gene-selector-task', 'Gene selector UI task must be a Promise');
    }
    if (typeof geneKey !== 'string' || geneKey.length === 0) {
      throw new ContractError('gene-selector-failure-gene', 'Gene selection failure requires the gene key.');
    }
    task.catch((error) => {
      // A cancellation or a newer choice is no failure; a failure the gene's
      // own loading card already said (`announceLoadFailure`) is not said twice.
      if (isQuietFailure(error) || isReported(error)) {
        return;
      }
      if (error instanceof ActionRefused) {
        sayUnshown(error.message);
        return;
      }
      const exactError = requireError(error, 'Gene selector UI task');
      console.error(exactError);
      notices.error(
        explainContinuousPayloadFailure({
          subject: { kind: 'gene', name: geneKey },
          error: exactError,
        }),
        { category: 'data', title: 'Gene cannot be shown' }
      );
    });
  }

  function readDatasetGeneration() {
    const generation = state.getDatasetGeneration();
    if (!Number.isSafeInteger(generation) || generation < 0) {
      throw new ContractError('dataset-generation',
        'Gene selector dataset generation must be a non-negative safe integer'
      );
    }
    return generation;
  }

  function readVarInventory() {
    return requireVarInventory(state.getVarFields());
  }

  function updateGeneActionButtons(nextForceDisabled = forceDisabled) {
    assertAlive();
    forceDisabled = requireBoolean(
      nextForceDisabled,
      'Gene selector forced-disabled state'
    );
    const hasSelection = selectedGeneOriginalIdx >= 0;
    const disableAll = forceDisabled || !hasGeneExpressionFields;
    const readOnly = hasSelection && readOnlyFieldRefusal(readVarInventory()[selectedGeneOriginalIdx]) !== null;
    geneNewBtn.disabled = disableAll || !hasSelection;
    geneRenameBtn.disabled = disableAll || !hasSelection || readOnly;
    geneDeleteBtn.disabled = disableAll || !hasSelection || readOnly;
    geneClearBtn.disabled = forceDisabled || !hasSelection;
    sayAboutName();
    handFocus([geneDeleteBtn, geneClearBtn], geneSearch);
  }

  /** Say what the name in the box leaves open: that a person gave it, which of several genes of it is chosen (`namesakeLine`). */
  function sayAboutName() {
    const field = selectedGeneOriginalIdx < 0 ? null : readVarInventory()[selectedGeneOriginalIdx];
    mark.set(field === null ? null : renamedMark(field));
    const shared = field === null ? null : namesakesOfGene(state, field);
    const line = shared === null ? '' : `${placeAmong(shared, field)} genes named ${shared.requested}`;
    if (line !== '' && line !== namesakeLine.textContent) saySearch(line);
    namesakesSaid = shared;
    namesakeLine.hidden = shared === null;
    namesakeLine.textContent = line;
    namesakeLine.title = shared === null ? '' : sharedNameText(shared);
    if (shared === null) return;
    // The values each holds are known once a gene of the matrix was read.
    countedSharedNames([shared], { fields: state.varData.fields, loader: state.varFieldLoader }).then(([counted]) => {
      if (!destroyed && namesakesSaid === shared) namesakeLine.title = sharedNameText(counted);
    }, error => {
      if (!destroyed && !isCancellation(error)) console.warn(`The values of the genes named ${shared.requested} are not known:`, error);
    });
  }

  /** Where a gene is among those of its name, in the file's order: "1 of 2". */
  function placeAmong(shared, field) {
    return `${shared.genes.indexOf(field.key) + 1} of ${shared.genes.length}`;
  }

  function initGeneExpressionDropdown() {
    assertAlive();
    // Listed again: where a name was found was said of the names listed before.
    geneNamesLookup.forget();
    const inventory = readVarInventory();
    geneFieldList = requireVisibleVarEntries(
      state.getVisibleFields(FieldSource.VAR),
      inventory
    );
    publishedGeneCount = countPublishedGenes(inventory);
    searchedGenes = geneFieldList.filter(({ field }) => !isModalityFeature(field));
    geneSearchKeys = searchedGenes.map(({ field }) => searchKeyOf(field));
    const listedBefore = geneKeys;
    geneKeys = searchedGenes.map(({ field }) => field.key);
    commonNames.forget();
    hasGeneExpressionFields = geneFieldList.length > 0;
    // A dataset just shown lists its genes after its first view: the search
    // says they are loading (or why they could not be read) until then.
    const pending = state.areGenesPending();
    const failure = hasGeneExpressionFields ? null : state.getGeneListFailure();
    geneContainer.hidden = !hasGeneExpressionFields && !pending && failure === null;
    geneContainer.setAttribute('aria-busy', String(pending));
    setControlAvailability(geneSearch, pending
      ? 'the gene names are being read; search once they are'
      : failure !== null ? 'the gene names could not be read; open the dataset again to retry' : null);
    geneSearch.placeholder = pending
      ? 'Reading gene names…'
      : failure !== null ? 'Gene names could not be read' : searchWords();
    geneSearch.title = failure === null ? '' : failure.message;
    if (
      selectedGeneOriginalIdx >= 0
      && !geneFieldList.some(
        ({ originalIdx }) => originalIdx === selectedGeneOriginalIdx
      )
    ) {
      selectedGeneOriginalIdx = -1;
    }
    updateGeneActionButtons();
    // Another dataset: a name entered was looked for among the genes of the one before.
    if (pending) entered = null;
    else if (entered?.waits === true) void answerEnter(entered.typed, entered.viewId);
    else if (!geneDropdown.hidden && (geneKeys.length !== listedBefore.length || geneKeys.some((key, at) => key !== listedBefore[at]))) {
      renderGeneDropdownResults(geneSearch.value);
    }
  }

  /** What the box offers to search: the genes, and the proteins of a dataset that measured them too. */
  function searchWords() {
    return state.measuresProteins() ? 'Genes or proteins…' : 'Search genes…';
  }

  /** The modality a hit is of, beside its name, in a dataset of several. */
  function modalityNote(modality) {
    const note = ownerDocument.createElement('span');
    note.className = 'dropdown-item-note';
    note.textContent = modality;
    return note;
  }

  function buildGeneOption(result) {
    const item = ownerDocument.createElement('div');
    item.className = 'dropdown-item';
    if (result.feature !== undefined) {
      const { name, feature, modality } = result.feature;
      if (selectedGeneOriginalIdx >= 0 && readVarInventory()[selectedGeneOriginalIdx]?.key === name) item.classList.add('selected');
      item.append(feature, ' ', modalityNote(modality));
      item.title = name;
      item.dataset.feature = name;
      return item;
    }
    const { field, originalIdx, called = null } = result;
    if (originalIdx === selectedGeneOriginalIdx) {
      item.classList.add('selected');
    }
    item.textContent = field.key;
    const note = (words, why) => {
      const element = ownerDocument.createElement('span');
      element.className = 'dropdown-item-note';
      element.textContent = words;
      item.append(' ', element);
      item.title = [item.title, why].filter(Boolean).join('\n');
    };
    if (called !== null) note(commonNameNote(called), commonNameTitle(called));
    const renamed = renamedMark(field);
    if (renamed !== null) note(renamed.text, renamed.why);
    const shared = namesakesOfGene(state, field);
    if (shared !== null) note(placeAmong(shared, field), sharedNameText(shared));
    if (state.featureModalities().length > 0) item.append(' ', modalityNote(state.getDataMapping().modality));
    item.dataset.originalIdx = String(originalIdx);
    return item;
  }

  /** The features of the other modalities, by what is read of them. */
  function otherFeatures() {
    return state.otherFeaturesRead() ?? [];
  }

  /** What a search looks through: the mapped genes, then the other modalities' features (`utils/gene-lookup.js`). */
  function searchList() {
    return { keys: geneKeys, loweredKeys: geneSearchKeys, features: otherFeatures(), others: knownOtherwise(searchedGenes) };
  }

  /** A place among the mapped genes, then the other modalities' features. */
  function resultAt(index, others) {
    return index < searchedGenes.length ? searchedGenes[index] : { feature: others[index - searchedGenes.length] };
  }

  /** The name a hit is colored by: a gene's own, a feature's with its modality. */
  function nameOfResult(result) {
    return result.feature === undefined ? readVarInventory()[result.originalIdx].key : result.feature.name;
  }

  /** Why the other modalities' names could not be read, or null. @type {Error|null} */
  let othersUnread = null;

  /** The find field's: told when more names are read than its list looked through. @type {(() => void)|null} */
  let onMoreElsewhere = null;

  /**
   * Read the names of the other modalities' features, which a search looks
   * through too, once: from the first look at the list. The list shown is
   * made again when they are read.
   *
   * @returns {Promise<void>}
   */
  async function readOtherFeatures() {
    if (state.otherFeaturesRead() !== null) return;
    othersUnread = null;
    try {
      await state.otherFeatures();
    } catch (error) {
      if (destroyed || isCancellation(error)) return;
      othersUnread = requireError(error, 'Other modalities\' names');
    }
    if (!destroyed) listAgain();
  }

  /** Whether the other modalities' names are being read. */
  function othersAwaited() {
    return state.otherFeaturesRead() === null && othersUnread === null;
  }

  /**
   * Every name read that could be the one typed, where one is still being
   * read: the features of the other modalities, then the common names of
   * genes. Null where Enter waits for nothing: a gene is listed by it, or all
   * are read.
   *
   * @param {string} typed - Not blank
   * @returns {Promise<void>|null}
   */
  function namesRead(typed) {
    const unlisted = () => !isListed(searchList(), typed);
    const common = () => unlisted() && commonNames.ask().awaited;
    if (!(unlisted() && othersAwaited()) && !common()) return null;
    return (async () => {
      if (othersAwaited()) await readOtherFeatures();
      if (!destroyed && common()) await commonNames.whenRead();
    })();
  }

  /** What `typed` finds in `list` (`rankGenesNamed`), and what is known of the common names it was looked for among. */
  function genesNamed(list, typed) {
    const known = commonNamesFor(list, typed);
    return { known, ...rankGenesNamed({ ...list, commonNames: known.names }, typed) };
  }

  /** What is known of the common names for `typed`: a gene or a protein named so needs no other name looked up. */
  function commonNamesFor(list, typed) {
    if (typed !== '' && !isListed(list, typed)) return commonNames.ask();
    commonNames.leave();
    return { names: null, said: null, awaited: false, unread: false };
  }

  /** What Enter finds for `typed` among what is read by now, and what is known of the common names it was looked for among. */
  function typedOutcome(typed) {
    const list = { ...searchList(), ...geneListForLookup() };
    const known = commonNamesFor(list, typed);
    return { list, known, outcome: resolveTypedGene(typed, { ...list, commonNames: known.names }) };
  }

  /**
   * The open list, here or in the find field, again with what was read since:
   * once no press in it is under way, and with what the person has moved to
   * still the active one, wherever it is listed now.
   */
  function listAgain() {
    if (geneDropdown.hidden) {
      onMoreElsewhere?.();
      return;
    }
    geneList.whenNotPressed(() => {
      if (geneDropdown.hidden) return;
      const active = geneResults[geneList.getActiveIndex()];
      const moved = active === undefined ? null : nameOfResult(active);
      renderGeneDropdownResults(geneSearch.value);
      if (moved !== null) geneList.setActive(geneResults.findIndex(result => nameOfResult(result) === moved));
    });
  }

  function renderGeneDropdownResults(query) {
    assertAlive();
    if (typeof query !== 'string') {
      throw new ContractError('gene-search-query', 'Gene search query must be a string');
    }
    const normalizedQuery = query.toLowerCase().trim();
    // Best match first: Enter with no option active takes the first one.
    const typed = query.trim();
    const list = searchList();
    const others = list.features;
    const { known, matches, meant } = genesNamed(list, typed);
    const filtered = normalizedQuery.length === 0
      ? [...searchedGenes, ...others.map(feature => ({ feature }))]
      : matches.map(({ position, called }) => ({ ...resultAt(position, others), called }));
    geneResults = filtered;
    const enter = entered?.typed === query ? entered : null;
    const line = known.said ?? (enter?.waits ? READING_NAMES_LINE : describeCommonName(`“${typed}”`, meant));
    /** What is said of the name Enter was pressed on, with what else is known of it; `found`: what is said of the search where that chose a gene, or none was pressed. */
    const answer = (found, ...more) => {
      if (enter === null) return found;
      if (enter.waits) return /** @type {string} */ (line);
      const { list: { failure }, outcome } = typedOutcome(typed);
      return outcome.kind === 'match' ? found : [describeUnavailableGene(typed, outcome, failure), known.said, ...more].filter(Boolean).join(' ');
    };

    if (filtered.length === 0) {
      const noResults = ownerDocument.createElement('div');
      if (normalizedQuery.length === 0) {
        noResults.className = 'dropdown-no-results';
        noResults.textContent = 'Type to search genes…';
        saySearch('');
      } else {
        noResults.className = 'dropdown-no-results text-left';
        const headline = ownerDocument.createElement('div');
        headline.className = 'text-secondary font-semibold';
        headline.textContent = 'No gene matches';
        /* The query is the reader's own text and can be arbitrarily long, so it
           gets its own line and the shared truncation primitive rather than
           being allowed to push the sidebar sideways. */
        const echo = ownerDocument.createElement('div');
        echo.className = 'truncate';
        echo.textContent = `“${typed}”.`;
        headline.appendChild(echo);
        const named = geneNamesLookup.ask([typed]);
        const note = ownerDocument.createElement('div');
        note.className = 'mt-1';
        const unread = othersUnread === null ? null : `The names of the other modalities could not be read: ${othersUnread.message}`;
        const place = named === null ? unread : `Found in ${geneNamesPlace(named)}.`;
        note.textContent = [
          named === null ? formatGenePanelNote(publishedGeneCount, state.varData?.geneNames?.source ?? null, others) : null,
          place,
        ].filter(Boolean).join(' ');
        if (line !== null) note.textContent = `${line} ${note.textContent}`;
        const choose = ownerDocument.createElement('button');
        choose.type = 'button';
        choose.className = 'btn btn-compact';
        choose.textContent = named === null ? 'Choose gene names…' : 'Name genes by it';
        if (named !== null) choose.title = `Name genes by ${geneNamesPlace(named)}`;
        choose.addEventListener('click', () => {
          if (named === null) callbacks.onChooseGeneNames();
          else void nameGenesBy(named);
        });
        // The action and the explanation share one line, wrapping only
        // where the sidebar is too narrow for both.
        const actions = ownerDocument.createElement('div');
        actions.className = 'd-flex flex-wrap items-center gap-2 mt-1';
        actions.append(choose);
        if (named === null) {
          const help = ownerDocument.createElement('a');
          help.className = 'text-link';
          help.href = GENE_PANEL_HELP_URL;
          help.target = '_blank';
          help.rel = 'noopener noreferrer';
          help.textContent = GENE_PANEL_HELP_LABEL;
          actions.append(help);
        }
        noResults.append(headline, note, actions);
        /* Announced without the query, so extending a query that still finds
           nothing does not repeat the whole explanation on every keystroke. */
        saySearch(answer(`No gene matches your search. ${note.textContent}`, place));
      }
      geneList.showMessage(noResults);
    } else {
      saySearch(answer(line ?? ''));
      geneList.reset(filtered.length, { note: line });
    }
  }

  /**
   * Name the genes by the source that holds the name typed, as Data mapping
   * does, and list what it finds there: the search is still the person's.
   */
  async function nameGenesBy(named) {
    if (naming) return;
    const query = geneSearch.value;
    // Pressed on the answer to a name entered: what it finds then is theirs to choose from.
    entered = null;
    naming = true;
    const done = await dispatchFromControl('mapping.set', { gene_names: named.value }, {
      failure: `The genes could not be named by ${geneNamesPlace(named)}`,
      category: 'data',
    });
    naming = false;
    if (destroyed || done === null) return;
    if (!geneDropdown.hidden && geneSearch.value === query) showGeneDropdown();
  }

  function showGeneDropdown() {
    // Shown first, so the first page is laid out (and its row height
    // measured) as it is built.
    geneDropdown.hidden = false;
    geneSearch.setAttribute('aria-expanded', 'true');
    renderGeneDropdownResults(geneSearch.value);
    void readOtherFeatures();
  }

  function hideGeneDropdown() {
    geneNamesLookup.forget();
    commonNames.closed();
    geneDropdown.hidden = true;
    geneSearch.setAttribute('aria-expanded', 'false');
    geneList.setActive(-1);
  }

  /**
   * The gene at `originalIdx` of the gene list in use, as the field object of
   * the view in focus.
   *
   * Every view holds its own copies of the field objects (`_cloneVarData`;
   * `setActiveView` swaps them in), so the entries listed for the search name
   * a gene by position and key, never as the field to read: the field is
   * taken from the inventory in use when the gene is chosen: a field of the
   * view the list was built in would, after `view.keep`, be read for that view
   * and leave the kept one, where the gene was chosen, with a gene not read.
   *
   * @param {number} originalIdx
   * @returns {{field: object, originalIdx: number}}
   */
  function findGeneEntry(originalIdx) {
    const index = requireIndex(originalIdx, 'Gene field index');
    const field = readVarInventory()[index];
    if (field === undefined || field._isDeleted === true) {
      throw Object.assign(new RangeError(
        'Gene field index is absent from the gene list in use'
      ), { code: 'gene-not-visible' });
    }
    return { field, originalIdx: index };
  }

  function syncFromState() {
    assertAlive();
    const source = state.activeFieldSource;
    if (
      source !== null
      && source !== FieldSource.OBS
      && source !== FieldSource.VAR
    ) {
      throw new ContractError('active-field-source', 'Active field source must be exactly obs, var, or null');
    }
    const varIdx = requireActiveIndex(
      state.activeVarFieldIndex,
      'Active var field index'
    );
    const chosenAt = choiceUnderWay();
    if (source === FieldSource.VAR && varIdx < 0) {
      throw Object.assign(new Error('Active var source requires one active var index'), { code: 'active-field-index' });
    }
    if (source !== FieldSource.VAR && varIdx !== -1) {
      throw Object.assign(new Error(
        'Inactive var source requires active var field index -1'
      ), { code: 'active-field-inactive-index' });
    }
    if (chosenAt >= 0) {
      selectedGeneOriginalIdx = chosenAt;
      nameInBox(readVarInventory()[chosenAt].key);
    } else if (queuedKey !== null && isQueuedFor(state.getActiveViewId())) {
      selectedGeneOriginalIdx = -1;
      nameInBox(queuedKey);
    } else if (!typing && entered?.waits === true && entered.viewId === state.getActiveViewId()) {
      selectedGeneOriginalIdx = -1;
      nameInBox(entered.typed);
    } else if (source === FieldSource.VAR) {
      const inventory = readVarInventory();
      if (varIdx >= inventory.length) {
        throw Object.assign(new RangeError(
          'Active var field index is outside its exact inventory'
        ), { code: 'gene-selector-active-outside' });
      }
      selectedGeneOriginalIdx = varIdx;
      nameInBox(inventory[varIdx].key);
    } else {
      selectedGeneOriginalIdx = -1;
      nameInBox('');
    }
    updateGeneActionButtons();
  }

  /**
   * Where the gene being chosen is on the gene list in use, while its choice
   * is the latest and its view is in focus; -1 otherwise.
   * @returns {number}
   */
  function choiceUnderWay() {
    if (choosing === null || choosing.viewId !== state.getActiveViewId() || !interactionOwner.isCurrent(choosing.token)) return -1;
    return state.locateVarField(choosing.field);
  }

  /** Whether the latest gene choice waiting its turn is for `viewId`. */
  function isQueuedFor(viewId) {
    return queuedView === null || queuedView === viewId;
  }

  /**
   * Whether a gene choice is under way for the view in focus: dispatched and
   * waiting its turn (`chooseGene`), or the latest choice and being read (`selectGene`). The
   * field selector holds its menus and shows no obs field while it is.
   * @returns {boolean}
   */
  function isChoosing() {
    const viewId = state.getActiveViewId();
    return (queuedChoices > 0 && isQueuedFor(viewId))
      || (choosing !== null && choosing.viewId === viewId && interactionOwner.isCurrent(choosing.token));
  }

  /**
   * Notify that a gene chosen is not shown, and why.
   * @param {string} message
   */
  function sayUnshown(message) {
    saySearch(message);
    notices.info(message, { category: 'data' });
  }

  /**
   * Color the cells by the gene at `originalIdx` of the gene list.
   *
   * The choice is work on the open cells (`data/open-cells-work.js`): one
   * made while a progressive opening's step or Apply changes them starts on
   * the cells after it, and no change commits under it. (Taking the dataset
   * generation when it is made, then waiting for the step under way, would find
   * the generation the step advanced: the gene would be read and never shown,
   * with nothing said.) Whatever keeps it from being shown is said,
   * except a newer choice, Cancel or another dataset.
   *
   * It is the implementation of the action `color.by` for a gene (the
   * field selector provides it): the controls dispatch the action. Its load
   * reads the gene as the choice under way, drawing it on the cells read so
   * far while a subsample's gene index is built, and stops before showing
   * it (`loadEnd`); its landing shows it. The search names the gene and the
   * menus are held until its action has ended.
   *
   * A load goes on when the person selects another view, whose menus and
   * colors it leaves alone; the view it is for has the partial colors.
   *
   * @param {number} originalIdx
   * @param {{viewId?: string, signal?: AbortSignal|null, onUnshown?: ((message: string) => void)|null, loadEnd?: ((end: () => void) => void)|null}} [options] -
   *   The view it is for, the one in focus by default; the action's signal; `onUnshown` hears the sentence said when the gene
   *   is not shown, its name marked as data (`quoteName`), so the action can
   *   refuse with it; `loadEnd`, for the action's load alone: takes what to
   *   do once the action has ended (the load's `ctx.onEnd`)
   * @returns {Promise<Object|null>} The activation (the choice's token for a
   *   load), or null when not shown
   */
  function selectGene(originalIdx, { viewId = state.getActiveViewId(), signal = null, onUnshown = null, loadEnd = null } = {}) {
    assertAlive();
    const chosen = findGeneEntry(originalIdx);
    const inFocus = () => state.getActiveViewId() === viewId;
    // `sentence(name)`: told the person with the gene's name, handed to the
    // action with it marked as data.
    const unshown = (key, sentence) => {
      sayUnshown(sentence(key));
      onUnshown?.(sentence(quoteName(key)));
    };
    if (interactionOwner.isSuspended()) {
      const reason = interactionOwner.suspensionReason();
      unshown(chosen.field.key, name => describeUnshownField(name, reason));
      return Promise.resolve(null);
    }
    return interactionOwner.run(async token => {
      let { field, originalIdx: index } = chosen;
      // A prefetch of this gene is shared by the load below; one of another
      // gene is no longer wanted.
      if (genePrefetch.current() !== index) cancelGenePrefetch();
      // The choice shows at once, while the cells it is read on settle.
      if (inFocus()) {
        // The next name being typed keeps its list and what is said of it.
        if (!typing) {
          hideGeneDropdown();
          saySearch('');
        }
        selectedGeneOriginalIdx = index;
        categoricalSelect.value = noneFieldValue;
        continuousSelect.value = noneFieldValue;
        nameInBox(field.key);
        updateGeneActionButtons();
      }
      // Named before the field selector is told, so the menus it renders
      // from the choices under way see this one.
      choosing = { token, field, viewId };
      if (queuedKey === field.key) queuedView ??= viewId;
      callbacks.onBusyChanged(true);
      let datasetGeneration = null;
      // The gene list in use came to have no such gene.
      let gone = false;
      const chosenKey = field.key;
      // A gene of a subsample's cell-major matrix shows on more cells as
      // they are read (`showPartialVarField`); the colors of the field
      // shown come back if it is not shown in the end, however it ended.
      let partial = false;
      // Ended, however (shown, failed, a newer choice, Stop, a session
      // restore): the field selector names and holds its menus from the
      // choices under way now.
      const end = () => {
        if (choosing?.token === token) choosing = null;
        if (destroyed) return;
        if (interactionOwner.isCurrent(token)) updateGeneActionButtons(false);
        callbacks.onBusyChanged(false);
      };
      loadEnd?.(end);
      try {
        return await useOpenCells(async () => {
          datasetGeneration = callbacks.onAdoptDatasetGeneration();
          // The gene list may be replaced before or while the gene is read
          // (Data mapping, applied by a person or because the values refuted
          // a default): the choice follows its gene to the list in use
          // (`DataState.locateVarField`) and reads it there.
          for (;;) {
            const list = state.getVarAxisGeneration();
            const at = state.locateVarField(field);
            if (at < 0) {
              gone = true;
              throw cancelled('superseded', 'The gene list in use has no such gene.');
            }
            if (at !== index || readVarInventory()[at] !== field) {
              index = at;
              field = readVarInventory()[at];
              choosing = { token, field, viewId };
              if (inFocus()) {
                selectedGeneOriginalIdx = index;
                nameInBox(field.key);
              }
            }
            try {
              await state.ensureVarFieldLoaded(index, {
                signal: token.signal,
                priority: 'high',
                onPartial: column => {
                  if (inFocus() && interactionOwner.isCurrent(token) && readDatasetGeneration() === datasetGeneration) {
                    partial = state.showPartialVarField(index, column) || partial;
                  }
                }
              });
            } catch (error) {
              // A load the list's replacement superseded: read the gene again
              // on the list in use. Anything else ends the choice.
              if (
                !isCancellation(error)
                || cancellationKind(error) === 'user'
                || !interactionOwner.isCurrent(token)
                || readDatasetGeneration() !== datasetGeneration
                || state.getVarAxisGeneration() === list
              ) {
                throw error;
              }
              continue;
            }
            interactionOwner.assertCurrent(token);
            if (readDatasetGeneration() !== datasetGeneration) {
              throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
            }
            if (state.getVarAxisGeneration() === list) break;
          }
          // Read: the action's landing shows it (the cells read so far stay drawn until then).
          if (loadEnd !== null) return token;
          const info = requireFieldInfo(
            state.setActiveVarField(index),
            field
          );
          callbacks.onActiveFieldChanged(info);
          return info;
        }, token.signal);
      } catch (error) {
        // Ended: a refresh names what is shown again.
        if (choosing?.token === token) choosing = null;
        const sameDataset = datasetGeneration === null || readDatasetGeneration() === datasetGeneration;
        if (partial && sameDataset && state.viewContexts.has(viewId)) {
          await inView(state, viewId, () => state.restoreActiveFieldColors());
        }
        if (isCancellation(error)) {
          const reason = unshownChoiceReason(
            interactionOwner,
            token,
            error,
            sameDataset ? 'the gene list changed while it was read' : null
          );
          // Still the latest choice: the search names what is shown again.
          if (interactionOwner.isCurrent(token)) {
            selectedGeneOriginalIdx = -1;
            syncFromState();
          }
          // Its view closed: its action says so.
          if (!state.viewContexts.has(viewId)) return null;
          if (gone && interactionOwner.isCurrent(token)) {
            unshown(chosenKey, name => `${name} is not shown: the gene list changed while it was read (${placePath(PLACES.session, PLACES.dataMapping)}) and no longer has it.`);
          } else if (reason !== null) {
            unshown(chosenKey, name => describeUnshownField(name, reason));
          }
          return null;
        }
        if (!interactionOwner.isCurrent(token)) return null;
        const selectionError = requireError(error, 'Gene selection');
        try {
          syncFromState();
        } catch (rollbackError) {
          throw new AggregateError(
            [
              selectionError,
              requireError(rollbackError, 'Gene selection rollback')
            ],
            'Gene selection and UI rollback failed'
          );
        }
        throw selectionError;
      } finally {
        if (loadEnd === null) end();
      }
    }, { signal });
  }

  /**
   * Color by the gene named `geneKey`, as a step (the action `color.by`):
   * resolves with what was shown, or null when another choice replaced it.
   *
   * @param {string} geneKey
   * @returns {Promise<Object|null>}
   */
  function chooseGene(geneKey) {
    // The choice shows at once, as it is made, while the action waits its
    // turn (a change of the open cells under way first: `cells.open`); the
    // field menus are held until it ends, as while its gene is read.
    hideGeneDropdown();
    saySearch('');
    typing = false;
    entered = null;
    geneSearch.value = geneKey;
    queuedChoices++;
    queuedKey = geneKey;
    queuedView = viewOfChoice(state);
    callbacks.onBusyChanged(true);
    return getActions().dispatch('color.by', { field: { source: FieldSource.VAR, key: geneKey } }).then(
      ({ outcome }) => outcome,
      error => {
        if (isQuietFailure(error)) return null;
        throw error;
      }
    ).finally(() => {
      queuedChoices--;
      if (queuedChoices === 0) queuedKey = null;
      if (destroyed || queuedChoices > 0 || choiceUnderWay() >= 0) return;
      syncFromState();
      callbacks.onBusyChanged(false);
    });
  }

  /** What the genes of `list` are known by beside their names, made when a name is first looked for in it. */
  function knownOtherwise(list) {
    if (!otherNames.has(list)) otherNames.set(list, otherNamesOf(list.map(({ field }) => field.key), geneIdentities(state.varData)));
    return otherNames.get(list);
  }

  /** The gene list as the lookup reads it (`utils/gene-lookup.js`). */
  function geneListForLookup() {
    return {
      pending: state.areGenesPending(),
      failure: state.getGeneListFailure(),
    };
  }

  /**
   * Color the cells by the gene named `geneKey`, exactly as choosing it in
   * this list does: how a gene picked elsewhere (an analysis result) is
   * shown, so the search box always names the gene the cells show. A name
   * the list cannot choose (still being read, or not a gene of it) rejects
   * with a `GeneUnavailableError` that says why.
   *
   * @param {string} geneKey
   * @returns {Promise<Object|null>} As `chooseGene`
   */
  function colorByGene(geneKey) {
    assertAlive();
    if (typeof geneKey !== 'string' || geneKey.length === 0) {
      throw new ContractError('gene-key', 'Gene to color by must be its exact key');
    }
    const list = geneListForLookup();
    const outcome = resolveExactGene(geneKey, {
      keys: geneFieldList.map(entry => entry.field.key),
      others: knownOtherwise(geneFieldList),
      ...list,
    });
    if (outcome.kind !== 'match') {
      return Promise.reject(new GeneUnavailableError(geneKey, outcome, list.failure));
    }
    return chooseGene(geneFieldList[outcome.position].field.key);
  }

  /**
   * What a query typed in another box finds here (the find field), as this
   * list finds it, best first. `name`: lower-cased; `called`: the common name
   * it was found by, or null; `option`: the row this list draws; `choose`:
   * color by it, as a press of that row does; `sure`: whether Enter takes the
   * first; `said`: this list's line about the names; `leave`: what is typed
   * needs no gene's common name; `closed`: the list that shows them closed;
   * `awaited`: names it could be are still read, which Enter waits for;
   * `namesRead`: once they are; `enter`: Enter on it, as pressed here.
   *
   * @param {string} query - Not blank
   * @param {() => void} onMore - Told when more names are read than this answer looked through
   * @returns {import('../find/find-ranking.js').GenesFound}
   */
  function featuresFound(query, onMore) {
    assertAlive();
    if (state.areGenesPending() || geneFieldList.length === 0) return NO_GENES;
    onMoreElsewhere = onMore;
    // Read once, and not again for each letter where they cannot be.
    if (othersUnread === null) void readOtherFeatures();
    const list = searchList();
    const others = list.features;
    const { known, matches, chosen, meant } = genesNamed(list, query.trim());
    const resultOf = at => ({ ...resultAt(matches[at].position, others), called: matches[at].called });
    return {
      count: matches.length,
      name: at => {
        const { position } = matches[at];
        return position < geneSearchKeys.length ? geneSearchKeys[position] : others[position - geneSearchKeys.length].feature.toLowerCase();
      },
      called: at => matches[at].called,
      option: at => buildGeneOption(resultOf(at)),
      choose: at => {
        const name = nameOfResult(resultOf(at));
        reportGeneSelectionFailure(chooseGene(name), name);
      },
      sure: chosen !== null,
      said: known.said ?? describeCommonName(`“${query.trim()}”`, meant),
      leave: commonNames.leave,
      closed: commonNames.closed,
      awaited: known.awaited || (othersAwaited() && !isListed(list, query)),
      namesRead: () => namesRead(query.trim()) ?? Promise.resolve(),
      enter: () => {
        typing = false;
        void answerEnter(query);
      },
    };
  }

  /** Give up a name entered that waits for names still read: the person chose something else. */
  function forgetEntered() {
    entered = null;
  }

  async function clearGeneSelection() {
    assertAlive();
    entered = null;
    selectedGeneOriginalIdx = -1;
    typing = false;
    geneSearch.value = '';
    updateGeneActionButtons();
    try {
      return await callbacks.onActivateField(-1);
    } catch (error) {
      const clearError = requireError(error, 'Gene selection clear');
      try {
        syncFromState();
      } catch (rollbackError) {
        throw new AggregateError(
          [
            clearError,
            requireError(rollbackError, 'Gene selection clear rollback')
          ],
          'Gene selection clear and UI rollback failed'
        );
      }
      throw clearError;
    }
  }

  function clearLocalSelectionUI() {
    assertAlive();
    // A gene being chosen stays named until its choice ends.
    if (choiceUnderWay() >= 0) return;
    selectedGeneOriginalIdx = -1;
    nameInBox('');
    updateGeneActionButtons();
  }

  geneNewBtn.addEventListener('click', () => {
    const index = selectedGeneOriginalIdx;
    if (index < 0) return;
    openNewFieldMenu(geneNewBtn, {
      duplicate: { run: () => callbacks.onDuplicateField(FieldSource.VAR, index) },
      cut: { run: () => callbacks.onCutField(FieldSource.VAR, index, geneNewBtn) },
    });
  }, { signal: lifecycle.signal });
  geneRenameBtn.addEventListener('click', () => {
    if (selectedGeneOriginalIdx >= 0) {
      callbacks.onStartFieldRename(
        FieldSource.VAR,
        selectedGeneOriginalIdx,
        geneSearch
      );
    }
  }, { signal: lifecycle.signal });
  geneDeleteBtn.addEventListener('click', () => {
    if (selectedGeneOriginalIdx >= 0) {
      callbacks.onStartFieldDelete(
        FieldSource.VAR,
        selectedGeneOriginalIdx
      );
    }
  }, { signal: lifecycle.signal });
  geneClearBtn.addEventListener('click', () => {
    callbacks.onClearColoring();
  }, { signal: lifecycle.signal });

  geneDropdown.addEventListener('pointerover', (event) => {
    const item = event.target instanceof view.Element
      ? event.target.closest('.dropdown-item[data-original-idx]')
      : null;
    if (item === null || !geneDropdown.contains(item)) return;
    scheduleGenePrefetch(Number(item.dataset.originalIdx));
  }, { signal: lifecycle.signal });

  // Options carry no listeners: the list handles the click.
  geneDropdown.addEventListener('click', (event) => {
    const item = event.target instanceof view.Element
      ? event.target.closest('.dropdown-item[data-original-idx], .dropdown-item[data-feature]')
      : null;
    if (item === null || !geneDropdown.contains(item)) return;
    const name = item.dataset.feature ?? findGeneEntry(Number(item.dataset.originalIdx)).field.key;
    reportGeneSelectionFailure(chooseGene(name), name);
  }, { signal: lifecycle.signal });

  geneSearch.addEventListener('focus', () => {
    geneSearch.select();
    // Back in the box, a name entered that still waits is answered there.
    if (entered !== null) typing = true;
    // Given by the page (the × or the trash pressed has nothing left to act on), the focus asks for no gene.
    if (!isFocusGiven(geneSearch)) showGeneDropdown();
  }, { signal: lifecycle.signal });
  // The box may hold the focus with its list shut: a click on it opens the list.
  geneSearch.addEventListener('click', () => {
    if (geneDropdown.hidden) showGeneDropdown();
  }, { signal: lifecycle.signal });
  geneSearch.addEventListener('input', () => {
    typing = true;
    entered = null;
    showGeneDropdown();
  }, { signal: lifecycle.signal });
  geneSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // Given up: the box names the gene shown again (or the choice under
      // way), and what was said of the name typed goes with it.
      entered = null;
      saySearch('');
      geneSearch.blur();
      return;
    }
    if (geneList.handleKeydown(event, {
      isOpen: () => !geneDropdown.hidden,
      open: showGeneDropdown,
    })) {
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault?.();
    // Enter chooses the active option; with none active, the best match for
    // what is typed (`rankGenesNamed`: the gene itself, then the gene it is a
    // common name of, then names starting with it), read from the box itself,
    // so a paste or a value set without a keystroke chooses what it says.
    const active = geneList.getActiveIndex();
    if (active >= 0 && geneResults[active] !== undefined) {
      const name = nameOfResult(geneResults[active]);
      reportGeneSelectionFailure(chooseGene(name), name);
      return;
    }
    typing = true;
    void answerEnter(geneSearch.value);
  }, { signal: lifecycle.signal });

  /**
   * Answer Enter on `typed`: choose its best match, or say why it chooses
   * none. One pressed before every name it could be is read waits for them
   * and says so: until then `CD20` would be CD207, whose name starts so, and
   * `PD-1` no gene. A press is answered by what the name is, not by how soon
   * it came. Where the common names cannot be read, a gene chosen by another
   * name than its own is said to be.
   *
   * @param {string} typed
   * @param {string} [viewId] - The view it was pressed in
   */
  async function answerEnter(typed, viewId = state.getActiveViewId()) {
    const name = typed.trim();
    if (name === '') return;
    const enter = { typed, viewId, waits: false };
    entered = enter;
    // Each press is answered aloud, with the same words too.
    saySearch('');
    const read = namesRead(name);
    if (read !== null) {
      enter.waits = true;
      showAnswer();
      await read;
      if (destroyed || entered !== enter) return;
      enter.waits = false;
    }
    const { list, known, outcome } = typedOutcome(name);
    const moved = !geneDropdown.hidden && geneList.getActiveIndex() >= 0;
    const elsewhere = state.getActiveViewId() !== viewId;
    if (outcome.kind === 'match' && !moved && !elsewhere) {
      const chosen = nameOfResult(resultAt(outcome.position, list.features));
      reportGeneSelectionFailure(chooseGene(chosen), chosen);
      if (known.unread) notices.info(`${name} was taken as ${chosen}. ${UNREAD_NAMES_LINE}`, { category: 'data' });
      return;
    }
    // In the box, the answer stands beside the list. The person who moved to an option chooses there.
    if (typing && !elsewhere) {
      if (moved) entered = null;
      syncFromState();
      showAnswer();
      return;
    }
    entered = null;
    syncFromState();
    sayUnshown(elsewhere ? `${name} is not shown: another view was selected before the gene names were read.`
      : [describeUnavailableGene(name, outcome, list.failure), known.unread ? UNREAD_NAMES_LINE : null].filter(Boolean).join(' '));
  }

  /** Show what is known of the name entered: beside its list while the person is in the box, else by the name alone. */
  function showAnswer() {
    if (!typing) syncFromState();
    else if (geneDropdown.hidden) showGeneDropdown();
    else listAgain();
  }

  function destroy() {
    if (destroyed) return;
    cancelGenePrefetch();
    destroyed = true;
    lifecycle.abort();
    geneDropdown.replaceChildren();
    geneSearchStatus.remove();
    namesakeLine.remove();
  }

  const api = {
    initGeneExpressionDropdown,
    selectGene,
    colorByGene,
    featuresFound,
    forgetEntered,
    clearGeneSelection,
    clearLocalSelectionUI,
    isChoosing,
    syncFromState,
    updateGeneActionButtons,
    destroy
  };
  requireExactKeys(api, RETURN_KEYS, 'Gene selector API');
  return api;
}
