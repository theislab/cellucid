/**
 * @fileoverview Exact field-selection and field-operation UI contract.
 *
 * Owns the categorical/continuous observation selectors and coordinates the
 * gene-expression selector, deleted-fields panel, and category builder.
 *
 * Each selector lists the columns of `obs` and the person's own fields, then
 * the columns of each `obsm` element offered as fields (`X_pca[3]`), one
 * group an element, so a latent space of fifty columns is one heading. A
 * column of `obsm` is never deleted, nor renamed but for a numbered one of a
 * table computed here (`readOnlyFieldRefusal`): its Rename and Delete stay off,
 * and Duplicate makes a field of one's own. The box a numbered one is
 * renamed in holds the column's own name.
 * A column not offered (an obs column or another element's column has its
 * name) and an element that offers none are named with why in the Color
 * by (i) (`unlistedColumnsLine`), from the reader's listing.
 *
 * @module ui/modules/field-selector
 */

import { notices } from '../../../utils/notices.js';
import { cancelled, isCancellation, throwIfAborted } from '../../../utils/abort.js';
import { InlineEditor } from '../components/inline-editor.js';
import { handFocus } from '../core/kept-focus.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { canTakeFocus } from '../components/app-dialog.js';
import { showConfirmDialog } from '../components/confirm-dialog.js';
import { CategoryBuilder } from '../category-builder.js';
import { FieldKind, FieldSource, NONE_TO_CHOOSE } from '../../utils/field-constants.js';
import { StateValidator } from '../../utils/state-validator.js';
import { validateFieldKey, validateNewFieldKey } from '../../../data/field-key.js';
import { countedSharedNames, sharedNameText } from '../../../data/gene-names.js';
import { initDeletedFieldsPanel } from './field-selector-deleted-fields.js';
import { initGeneExpressionSelector } from './field-selector-gene-expression.js';
import { openNewFieldMenu } from './new-field-menu.js';
import { getCommunityAnnotationSession } from '../../community-annotations/session.js';
import { getCommunityAnnotationAccessStore } from '../../community-annotations/access-store.js';
import { isAnnotationOpen } from '../../community-annotations/runtime-context.js';
import { annotationFieldKey, unvotableNameReason } from '../../community-annotations/field-names.js';
import { createControlMark } from '../components/control-mark.js';
import { headingOf, joinMarks, renamedMark, votingMark } from './field-marks.js';
import { plainSentence, quoteName } from '../../actions/targets/names.js';
import { openViewIds, resolveViewName, viewLabelOf, viewNameOf, withViewLabel } from '../../actions/targets/views.js';
import { colorFocusedView } from '../../state/domains/active-field.js';
import { fieldRef } from '../../state/domains/fields.js';
import { focusedViewId, inView } from '../../state/domains/view-list.js';
import { ANNOTATION_CONNECTION_CHANGED_EVENT } from '../../community-annotations/connection-events.js';
import {
  createFieldInteractionOwner,
  describeUnshownField,
  unshownChoiceReason,
} from './field-interaction-owner.js';
import { useOpenCells } from '../../../data/open-cells-work.js';
import { requireExactKeys, requireMethod } from '../../../utils/exact-record.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { markReported, throwCombined } from '../../../utils/errors.js';
import { loadField, namesakesOfGene, openFeatureFields, requireFieldNamed, requireNewName, resolveField } from '../../actions/targets/fields.js';
import { isNumberedColumn, readOnlyFieldRefusal } from '../../actions/definitions/fields.js';
import { obsmColumnName, obsmColumnRenamed } from '../../../data/obsm-column-fields.js';
import { dispatchFromControl, isQuietFailure, reportActionFailure, viewOfChoice } from '../../actions/control-dispatch.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';

const NONE_FIELD_VALUE = '-1';
const INIT_KEYS = new Set(['state', 'viewer', 'dom', 'dataSourceManager', 'callbacks']);
const CALLBACK_KEYS = new Set(['onActiveFieldChanged', 'onOtherViewColored', 'onChooseGeneNames', 'onGroupCategories', 'onCombineFields', 'onAddFromTable', 'onCutField']);
const DOM_TYPES = new Map([
  ['categoricalSelect', 'HTMLSelectElement'],
  ['categoricalMark', 'HTMLElement'],
  ['categoricalNewBtn', 'HTMLButtonElement'],
  ['categoricalRenameBtn', 'HTMLButtonElement'],
  ['categoricalDeleteBtn', 'HTMLButtonElement'],
  ['categoricalClearBtn', 'HTMLButtonElement'],
  ['continuousSelect', 'HTMLSelectElement'],
  ['continuousMark', 'HTMLElement'],
  ['continuousNewBtn', 'HTMLButtonElement'],
  ['continuousRenameBtn', 'HTMLButtonElement'],
  ['continuousDeleteBtn', 'HTMLButtonElement'],
  ['continuousClearBtn', 'HTMLButtonElement'],
  ['geneContainer', 'HTMLElement'],
  ['geneSearch', 'HTMLInputElement'],
  ['geneMark', 'HTMLElement'],
  ['geneDropdown', 'HTMLElement'],
  ['geneNewBtn', 'HTMLButtonElement'],
  ['geneRenameBtn', 'HTMLButtonElement'],
  ['geneDeleteBtn', 'HTMLButtonElement'],
  ['geneClearBtn', 'HTMLButtonElement'],
  ['categoryBuilderContainer', 'HTMLElement'],
  ['deletedFieldsSection', 'HTMLElement'],
  ['unlistedColumnsNote', 'HTMLElement']
]);

/**
 * The words that name the columns of obsm the field list does not offer,
 * and the elements that offer none, each with why (the adapter's
 * `unlistedObsmColumns`); null when it offers every one.
 *
 * @param {ReadonlyArray<{why: string}>} unlisted
 * @returns {string|null}
 */
function unlistedColumnsLine(unlisted) {
  return unlisted.length === 0 ? null : unlisted.map(item => item.why).join(' ');
}

const REQUIRED_STATE_METHODS = [
  'clearActiveField',
  'duplicateField',
  'ensureFieldLoaded',
  'getActiveViewId',
  'getDatasetGeneration',
  'getFields',
  'getVarFields',
  'getVisibleFields',
  'setActiveField'
];

function requireError(error, label) {
  if (!(error instanceof Error)) {
    throw new TypeError(`${label} must reject with an Error`);
  }
  if (typeof error.message !== 'string' || error.message.length === 0) {
    throw new TypeError(`${label} Error must have a non-empty message`);
  }
  return error;
}

function requireBoolean(value, label) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${label} must be exactly boolean`);
  }
  return value;
}

function requireNonNegativeIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative safe integer`);
  }
  return value;
}

function requireSelectableIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < -1) {
    throw new TypeError(`${label} must be -1 or a non-negative safe integer`);
  }
  return value;
}

function parseSelectorIndex(value, label) {
  if (value === NONE_FIELD_VALUE) return -1;
  if (
    typeof value !== 'string'
    || !/^(0|[1-9][0-9]*)$/.test(value)
  ) {
    throw new TypeError(
      `${label} must be -1 or a canonical non-negative integer`
    );
  }
  return requireNonNegativeIndex(Number(value), label);
}

function requireField(field, label) {
  if (
    field === null
    || typeof field !== 'object'
    || Array.isArray(field)
  ) {
    throw new TypeError(`${label} must be one field metadata object`);
  }
  validateFieldKey(field.key);
  return field;
}

function requireVisibleEntries(value, source, inventory, label) {
  if (!Array.isArray(value)) {
    throw new TypeError(`${label} must be an array`);
  }
  return value.map((entry, entryIndex) => {
    requireExactKeys(
      entry,
      new Set(['field', 'index']),
      `${label}[${entryIndex}]`
    );
    const index = requireNonNegativeIndex(
      entry.index,
      `${label}[${entryIndex}].index`
    );
    if (index >= inventory.length || inventory[index] !== entry.field) {
      throw new Error(
        `${label}[${entryIndex}] must reference its exact ${source} inventory slot`
      );
    }
    const field = requireField(
      entry.field,
      `${label}[${entryIndex}].field`
    );
    if (field._isDeleted === true) {
      throw new Error(`${label}[${entryIndex}] cannot contain a deleted field`);
    }
    if (
      field.kind !== FieldKind.CATEGORY
      && field.kind !== FieldKind.CONTINUOUS
    ) {
      throw new TypeError(
        `${label}[${entryIndex}].field has an unsupported kind`
      );
    }
    return { field, index };
  });
}

function requireFieldInfo(value, expectedField, label) {
  requireExactKeys(
    value,
    new Set(['field', 'pointCount', 'centroidInfo']),
    label
  );
  if (value.field !== expectedField) {
    throw new Error(`${label}.field must equal the activated field`);
  }
  if (!Number.isSafeInteger(value.pointCount) || value.pointCount < 0) {
    throw new TypeError(
      `${label}.pointCount must be a non-negative safe integer`
    );
  }
  if (typeof value.centroidInfo !== 'string') {
    throw new TypeError(`${label}.centroidInfo must be a string`);
  }
  return value;
}

function requireDuplicateResult(value, source, state) {
  requireExactKeys(
    value,
    new Set(['newFieldIndex', 'newKey']),
    'Field duplicate result'
  );
  const index = requireNonNegativeIndex(
    value.newFieldIndex,
    'Field duplicate result.newFieldIndex'
  );
  validateNewFieldKey(value.newKey);
  const fields = source === FieldSource.VAR
    ? state.getVarFields()
    : state.getFields();
  if (
    index >= fields.length
    || fields[index].key !== value.newKey
  ) {
    throw new Error(
      'Field duplicate result must identify the exact created field'
    );
  }
  return value;
}

function aggregateCleanup(cleanups, label) {
  const errors = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(requireError(error, label));
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `${label} failed`);
  }
}

/** What is said when `name` was chosen to color by, or the coloring to be cleared (null), and it did not come about. */
function describeUnshownColoring(name, reason) {
  return name === null
    ? `The coloring is not cleared: ${reason}. Clear it again when that has ended.`
    : describeUnshownField(name, reason);
}

/**
 * @param {object} options
 * @param {import('../../state/core/data-state.js').DataState} options.state
 * @param {object} options.dom
 * @param {import('../../../data/data-source-manager.js').DataSourceManager} options.dataSourceManager
 * @param {{onActiveFieldChanged: (fieldInfo: object) => void}} options.callbacks
 */
export function initFieldSelector(options) {
  requireExactKeys(options, INIT_KEYS, 'Field selector options');
  const { state, viewer, dom, dataSourceManager, callbacks } = options;

  for (const methodName of REQUIRED_STATE_METHODS) {
    requireMethod(state, methodName, 'Field selector state');
  }
  requireExactKeys(callbacks, CALLBACK_KEYS, 'Field selector callbacks');
  for (const name of ['onActiveFieldChanged', 'onOtherViewColored']) {
    if (typeof callbacks[name] !== 'function') {
      throw new TypeError(`Field selector callbacks.${name} must be a function`);
    }
  }
  requireExactKeys(dom, new Set(DOM_TYPES.keys()), 'Field selector DOM');

  const firstElement = dom.categoricalSelect;
  const ownerDocument = firstElement?.ownerDocument;
  const view = ownerDocument?.defaultView;
  if (view === null || view === undefined) {
    throw new TypeError(
      'Field selector DOM must belong to a document with a window'
    );
  }
  for (const [name, constructorName] of DOM_TYPES) {
    const Constructor = view[constructorName];
    if (
      typeof Constructor !== 'function'
      || !(dom[name] instanceof Constructor)
      || dom[name].ownerDocument !== ownerDocument
    ) {
      throw new TypeError(
        `Field selector DOM.${name} must be one ${constructorName} from the shared document`
      );
    }
  }
  for (const methodName of [
    'getCurrentAdapter',
    'getCurrentIdentityId',
    'offDatasetChange',
    'onDatasetChange'
  ]) {
    requireMethod(
      dataSourceManager,
      methodName,
      'Field selector dataSourceManager'
    );
  }

  const {
    categoricalSelect,
    categoricalNewBtn,
    categoricalRenameBtn,
    categoricalDeleteBtn,
    categoricalClearBtn,
    continuousSelect,
    continuousNewBtn,
    continuousRenameBtn,
    continuousDeleteBtn,
    continuousClearBtn,
    geneContainer,
    geneSearch,
    geneDropdown,
    geneNewBtn,
    geneRenameBtn,
    geneDeleteBtn,
    geneClearBtn,
    categoryBuilderContainer,
    deletedFieldsSection,
    unlistedColumnsNote
  } = dom;

  const categoricalFieldMark = createControlMark(categoricalSelect, dom.categoricalMark);
  const continuousFieldMark = createControlMark(continuousSelect, dom.continuousMark);
  const annotationSession = getCommunityAnnotationSession();
  const access = getCommunityAnnotationAccessStore();
  for (const methodName of [
    'isFieldAnnotated',
    'isFieldClosed',
    'on',
    'setFieldAnnotated'
  ]) {
    requireMethod(
      annotationSession,
      methodName,
      'Community annotation session'
    );
  }
  for (const methodName of ['isAuthor', 'on']) {
    requireMethod(
      access,
      methodName,
      'Community annotation access store'
    );
  }

  const lifecycle = new view.AbortController();
  const interactionOwner = createFieldInteractionOwner();
  let destroyed = false;
  let destroyPromise = null;
  // The obs choice under way -- `field` null for no coloring -- from the
  // person's pick in a menu (`token` null while its action waits its turn:
  // `pickObsField`) or an action's start (`activateField`, with its choice's
  // token) until it ends. While it is the latest choice the menus name it and
  // are held: they render from it, not from what is shown, so a refresh under
  // way (the gene list read after the first view, an annotation change, a
  // field event) never puts back what the person just replaced. A gene
  // choice under way (`geneSelector.isChoosing`) shows no obs field. It is the
  // choice of one view (`viewId`; null: `viewOfChoice`): while another is in
  // focus the menus are that one's, and free.
  let obsChoice = null;
  // Session restores holding the menus (`acquireSessionRestoreOperation`).
  let sessionHolds = 0;
  let hasCategoricalFields = false;
  let hasContinuousFields = false;
  let geneSelector;
  let categoryBuilder;
  const transientClosers = new Set();
  let adoptedDatasetGeneration = state.getDatasetGeneration();
  if (
    !Number.isSafeInteger(adoptedDatasetGeneration)
    || adoptedDatasetGeneration < 0
  ) {
    throw new TypeError(
      'Field selector dataset generation must be a non-negative safe integer'
    );
  }

  function resetFieldSelect(select, label) {
    if (typeof label !== 'string' || label.length === 0) {
      throw new TypeError('Empty field-selector label must be a non-empty string');
    }
    const noneOption = ownerDocument.createElement('option');
    noneOption.value = NONE_FIELD_VALUE;
    noneOption.textContent = label;
    select.replaceChildren(noneOption);
    if (select.value !== NONE_FIELD_VALUE) {
      throw new Error('Field selector failed to adopt its canonical empty value');
    }
  }

  resetFieldSelect(
    categoricalSelect,
    NONE_TO_CHOOSE
  );
  resetFieldSelect(
    continuousSelect,
    NONE_TO_CHOOSE
  );

  function assertAlive() {
    if (destroyed) {
      throw new Error('Field selector has been destroyed');
    }
  }

  function ownTransient(close) {
    if (typeof close !== 'function') {
      throw new TypeError('Field transient closer must be a function');
    }
    transientClosers.add(close);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      transientClosers.delete(close);
    };
  }

  function closeTransientInteractions() {
    const closers = [...transientClosers];
    transientClosers.clear();
    const errors = [];
    for (const close of closers) {
      try {
        close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        'Field transient interaction cleanup failed'
      );
    }
  }

  function readDatasetGeneration() {
    const generation = state.getDatasetGeneration();
    if (!Number.isSafeInteger(generation) || generation < 0) {
      throw new TypeError(
        'Field selector dataset generation must be a non-negative safe integer'
      );
    }
    return generation;
  }

  /**
   * Take the generation of the cells open now as the one shown, without
   * retiring the choice under way. A choice calls it once it holds the open
   * cells (`useOpenCells`): the cells a progressive opening's step or Apply
   * grew or cut before it are the ones it is shown on, not a reason to drop
   * it (`synchronizeDatasetGeneration` would, at the next refresh).
   *
   * @returns {number}
   */
  function adoptDatasetGeneration() {
    const generation = readDatasetGeneration();
    if (generation !== adoptedDatasetGeneration) {
      closeTransientInteractions();
      adoptedDatasetGeneration = generation;
    }
    return generation;
  }

  function synchronizeDatasetGeneration() {
    const generation = readDatasetGeneration();
    if (generation !== adoptedDatasetGeneration) {
      closeTransientInteractions();
      interactionOwner.invalidate();
      adoptedDatasetGeneration = generation;
      obsChoice = null;
    }
    return generation;
  }

  function isCapturedFieldCurrent(
    datasetGeneration,
    source,
    index,
    field
  ) {
    if (
      destroyed
      || readDatasetGeneration() !== datasetGeneration
    ) {
      return false;
    }
    const fields = source === FieldSource.OBS
      ? state.getFields()
      : state.getVarFields();
    return Array.isArray(fields) && fields[index] === field;
  }

  const isCommunityAnnotationUiEnabled = () => isAnnotationOpen({ dataSourceManager });

  const deletedFieldsPanel = initDeletedFieldsPanel({
    state,
    deletedFieldsSection
  });
  requireExactKeys(
    deletedFieldsPanel,
    new Set(['destroy', 'renderDeletedFieldsSection']),
    'Deleted fields panel'
  );
  for (const methodName of ['destroy', 'renderDeletedFieldsSection']) {
    if (typeof deletedFieldsPanel[methodName] !== 'function') {
      throw new TypeError(
        `Deleted fields panel.${methodName} must be a function`
      );
    }
  }

  function getFieldForSource(source, fieldIndex) {
    if (source !== FieldSource.OBS && source !== FieldSource.VAR) {
      throw new TypeError('Field source must be exactly obs or var');
    }
    const fields = source === FieldSource.VAR
      ? state.getVarFields()
      : state.getFields();
    const index = requireNonNegativeIndex(fieldIndex, 'Field index');
    if (index >= fields.length) {
      throw new RangeError('Field index is outside its exact inventory');
    }
    return { fields, field: fields[index], index };
  }

  function getFieldsByKind(kind) {
    if (kind !== FieldKind.CATEGORY && kind !== FieldKind.CONTINUOUS) {
      throw new TypeError('Field kind must be exactly category or continuous');
    }
    const inventory = state.getFields();
    const entries = requireVisibleEntries(
      state.getVisibleFields(FieldSource.OBS),
      FieldSource.OBS,
      inventory,
      'Visible obs fields'
    );
    return entries
      .filter(({ field }) => field.kind === kind)
      .map(({ field, index }) => ({ field, idx: index }));
  }

  function readAnnotationFlag(methodName, fieldKey) {
    const value = annotationSession[methodName](fieldKey);
    return requireBoolean(
      value,
      `Community annotation session.${methodName}()`
    );
  }

  function updateFieldActionButtons() {
    assertAlive();
    const catIdx = parseSelectorIndex(
      categoricalSelect.value,
      'Categorical field selection'
    );
    const contIdx = parseSelectorIndex(
      continuousSelect.value,
      'Continuous field selection'
    );
    const catSelected = catIdx >= 0;
    const contSelected = contIdx >= 0;
    const catDisabled = categoricalSelect.disabled || !catSelected;
    const contDisabled = continuousSelect.disabled || !contSelected;

    let catVotingLocked = false;
    let catReadOnly = false;
    if (catSelected) {
      const { field } = getFieldForSource(FieldSource.OBS, catIdx);
      if (field.kind !== FieldKind.CATEGORY) {
        throw new Error(
          'Categorical selector must reference one categorical field'
        );
      }
      catReadOnly = readOnlyFieldRefusal(field) !== null;
      if (isCommunityAnnotationUiEnabled()) {
        catVotingLocked = readAnnotationFlag(
          'isFieldAnnotated',
          annotationFieldKey(field)
        );
      }
    }
    const contField = contSelected ? getFieldForSource(FieldSource.OBS, contIdx).field : null;

    categoricalNewBtn.disabled = catDisabled;
    categoricalRenameBtn.disabled = catDisabled || catVotingLocked || catReadOnly;
    categoricalDeleteBtn.disabled = catDisabled || catVotingLocked || catReadOnly;
    categoricalClearBtn.disabled = catDisabled;
    continuousNewBtn.disabled = contDisabled;
    continuousRenameBtn.disabled = contDisabled || readOnlyFieldRefusal(contField, { rename: true }) !== null;
    continuousDeleteBtn.disabled = contDisabled || readOnlyFieldRefusal(contField) !== null;
    continuousClearBtn.disabled = contDisabled;
    handFocus([categoricalDeleteBtn, categoricalClearBtn], categoricalSelect);
    handFocus([continuousDeleteBtn, continuousClearBtn], continuousSelect);
  }

  /**
   * The obs choice under way while it is the latest (`obsChoice`), or null.
   * A pick waiting its turn is not shown while choices are refused (a
   * session being restored refuses it when its turn comes), and a choice
   * whose field the menus no longer list is not shown.
   * @returns {{field: object|null, token: object|null}|null}
   */
  function obsChoiceUnderWay() {
    if (obsChoice === null || (obsChoice.viewId !== null && obsChoice.viewId !== state.getActiveViewId())) return null;
    const live = obsChoice.token === null
      ? !interactionOwner.isSuspended()
      : interactionOwner.isCurrent(obsChoice.token);
    if (!live) return null;
    if (obsChoice.field === null) return obsChoice;
    // Each view has field objects of its own: one chosen for the view about to be in focus is that view's of its name.
    const { field: chosen, viewId } = obsChoice;
    const listed = state.getVisibleFields(FieldSource.OBS)
      .find(({ field }) => field === chosen || (viewId === null && field.key === chosen.key));
    return listed === undefined ? null : { ...obsChoice, field: listed.field };
  }

  function endObsChoice(token) {
    if (obsChoice !== null && obsChoice.token === token) obsChoice = null;
  }

  /** Whether a coloring was chosen, a field or a gene, that is not shown yet. */
  function choosingColor() {
    return obsChoiceUnderWay() !== null || geneSelector.isChoosing();
  }

  /** The menus are held while a session restore or any choice is under way. */
  function menusHeld() {
    return sessionHolds > 0 || choosingColor();
  }

  function updateFieldSelectDisabledStates() {
    assertAlive();
    const held = menusHeld();
    const heldReason = 'a field, a gene or a session is being opened; try again once it has';
    setControlAvailability(categoricalSelect, held ? heldReason
      : !hasCategoricalFields ? 'this dataset has no categorical field' : null);
    setControlAvailability(continuousSelect, held ? heldReason
      : !hasContinuousFields ? 'this dataset has no numeric field' : null);
    updateFieldActionButtons();
    geneSelector.updateGeneActionButtons(held);
  }

  function validateUniqueFieldName(nextValue, fields, fieldIndex) {
    if (typeof nextValue !== 'string') {
      return 'Field name must be a string';
    }
    try {
      validateNewFieldKey(nextValue);
    } catch (error) {
      return requireError(error, 'Field-name validation').message;
    }
    if (StateValidator.isDuplicateKey(nextValue, fields, fieldIndex)) {
      return 'A field with this name already exists';
    }
    return true;
  }

  function startFieldRename(source, fieldIndex, targetEl) {
    assertAlive();
    if (!(targetEl instanceof view.HTMLElement)) {
      throw new TypeError('Field rename target must be an HTMLElement');
    }
    const { field, index } = getFieldForSource(source, fieldIndex);
    const datasetGeneration = readDatasetGeneration();
    if (
      isCommunityAnnotationUiEnabled()
      && source === FieldSource.OBS
      && field.kind === FieldKind.CATEGORY
      && readAnnotationFlag('isFieldAnnotated', annotationFieldKey(field))
    ) {
      notices.error(
        'Rename is disabled while voting is enabled for this field',
        { category: 'annotation' }
      );
      return;
    }

    const numbered = isNumberedColumn(field);
    let releaseTransient = () => {};
    const editor = InlineEditor.create(targetEl, numbered ? obsmColumnName(field) : field.key, {
      onSave: (newName) => {
        releaseTransient();
        if (
          !isCapturedFieldCurrent(
            datasetGeneration,
            source,
            index,
            field
          )
        ) {
          return;
        }
        void dispatchFromControl(
          'field.rename',
          { field: { source, key: field.key }, name: newName },
          { failure: 'Could not rename the field', category: 'filter' }
        ).then(done => {
          if (done?.outcome == null) return;
          notices.success(
            `Renamed to "${newName}"`,
            { category: 'filter', duration: 2000 }
          );
        });
      },
      onCancel: () => {
        releaseTransient();
      },
      validate: name => (
        isCapturedFieldCurrent(
          datasetGeneration,
          source,
          index,
          field
        )
          ? validateUniqueFieldName(
              numbered ? obsmColumnRenamed(field, name) : name,
              source === FieldSource.OBS
                ? state.getFields()
                : state.getVarFields(),
              index
            )
          : 'The dataset changed; rename was canceled'
      )
    });
    if (!(editor instanceof view.HTMLInputElement)) {
      throw new Error('Field rename editor failed to initialize');
    }
    releaseTransient = ownTransient(
      () => InlineEditor.cancel(editor)
    );
  }

  function startFieldDelete(source, fieldIndex) {
    assertAlive();
    const { field, index } = getFieldForSource(source, fieldIndex);
    const datasetGeneration = readDatasetGeneration();
    if (
      isCommunityAnnotationUiEnabled()
      && source === FieldSource.OBS
      && field.kind === FieldKind.CATEGORY
      && readAnnotationFlag('isFieldAnnotated', annotationFieldKey(field))
    ) {
      notices.error(
        'Delete is disabled while voting is enabled for this field',
        { category: 'annotation' }
      );
      return;
    }

    let releaseTransient = () => {};
    const closeDialog = showConfirmDialog({
      title: 'Delete field',
      message: `Delete "${field.key}"? You can restore it from Deleted fields.`,
      confirmText: 'Delete',
      onConfirm: () => {
        releaseTransient();
        if (
          !isCapturedFieldCurrent(
            datasetGeneration,
            source,
            index,
            field
          )
        ) {
          return;
        }
        void dispatchFromControl(
          'field.delete',
          { field: { source, key: field.key } },
          { failure: 'Could not delete the field', category: 'filter' }
        ).then(done => {
          if (done === null) return;
          notices.success(
            `Deleted "${field.key}"`,
            { category: 'filter', duration: 2500 }
          );
        });
      },
      onCancel: () => {
        releaseTransient();
      }
    });
    releaseTransient = ownTransient(closeDialog);
  }

  /**
   * What takes the focus when a window opened from a row's New field menu closes. The field it made colors the view,
   * so the row's button is off where that field is of another row: the focus goes on to the field made.
   */
  const focusAfter = button => () => {
    if (canTakeFocus(button)) return button;
    return categoricalSelect.value === NONE_FIELD_VALUE ? continuousSelect : categoricalSelect;
  };

  function clearFieldSelections() {
    categoricalSelect.value = NONE_FIELD_VALUE;
    continuousSelect.value = NONE_FIELD_VALUE;
  }

  function syncSelectsForField(idx) {
    const index = requireNonNegativeIndex(idx, 'Active obs field index');
    const { field } = getFieldForSource(FieldSource.OBS, index);
    const value = String(index);
    if (field.kind === FieldKind.CATEGORY) {
      if (categoricalSelect.querySelector(`option[value="${value}"]`) === null) {
        throw new Error(
          'Active categorical field is absent from its rendered selector'
        );
      }
      categoricalSelect.value = value;
      continuousSelect.value = NONE_FIELD_VALUE;
      return;
    }
    if (field.kind === FieldKind.CONTINUOUS) {
      if (continuousSelect.querySelector(`option[value="${value}"]`) === null) {
        throw new Error(
          'Active continuous field is absent from its rendered selector'
        );
      }
      continuousSelect.value = value;
      categoricalSelect.value = NONE_FIELD_VALUE;
      return;
    }
    throw new TypeError('Active obs field has an unsupported kind');
  }

  function requireActiveState() {
    const source = state.activeFieldSource;
    if (
      source !== null
      && source !== FieldSource.OBS
      && source !== FieldSource.VAR
    ) {
      throw new TypeError('Active field source must be exactly obs, var, or null');
    }
    const obsIdx = requireSelectableIndex(
      state.activeFieldIndex,
      'Active obs field index'
    );
    const varIdx = requireSelectableIndex(
      state.activeVarFieldIndex,
      'Active var field index'
    );
    if (source === null && (obsIdx !== -1 || varIdx !== -1)) {
      throw new Error('No active field requires both active indices to be -1');
    }
    if (source === FieldSource.OBS && (obsIdx < 0 || varIdx !== -1)) {
      throw new Error(
        'Active obs selection requires one obs index and var index -1'
      );
    }
    if (source === FieldSource.VAR && (varIdx < 0 || obsIdx !== -1)) {
      throw new Error(
        'Active var selection requires one var index and obs index -1'
      );
    }
    return { source, obsIdx, varIdx };
  }

  function syncFromState() {
    assertAlive();
    synchronizeDatasetGeneration();
    renderChoices();
  }

  /**
   * Name, in the menus and the gene search, the latest choice under way, or
   * else what is shown; hold them while a choice or a session operation is
   * under way. Every refresh of the menus ends here.
   */
  function renderChoices() {
    assertAlive();
    const { source, obsIdx } = requireActiveState();
    const choice = obsChoiceUnderWay();
    if (choice !== null) {
      geneSelector.clearLocalSelectionUI();
      if (choice.field === null) clearFieldSelections();
      else syncSelectsForField(state.getFields().indexOf(choice.field));
    } else if (geneSelector.isChoosing()) {
      clearFieldSelections();
      geneSelector.syncFromState();
    } else if (source === FieldSource.OBS) {
      geneSelector.clearLocalSelectionUI();
      syncSelectsForField(obsIdx);
      geneSelector.syncFromState();
    } else {
      clearFieldSelections();
      if (source === null) {
        geneSelector.clearLocalSelectionUI();
      }
      geneSelector.syncFromState();
    }
    showMarks();
    updateFieldSelectDisabledStates();
  }

  /** The mark of a field open to voting, where the annotation's part of the page is on. */
  function votingMarkOf(field) {
    if (!isCommunityAnnotationUiEnabled()) return null;
    const key = annotationFieldKey(field);
    const annotated = readAnnotationFlag('isFieldAnnotated', key);
    return votingMark({ annotated, closed: annotated && readAnnotationFlag('isFieldClosed', key) });
  }

  /** What is said beside each menu of the field it names. */
  function showMarks() {
    const named = select => {
      const index = parseSelectorIndex(select.value, 'Field menu selection');
      return index === -1 ? null : getFieldForSource(FieldSource.OBS, index).field;
    };
    const category = named(categoricalSelect);
    const numeric = named(continuousSelect);
    categoricalFieldMark.set(category === null ? null : joinMarks([votingMarkOf(category), renamedMark(category)]));
    continuousFieldMark.set(numeric === null ? null : renamedMark(numeric));
  }

  function renderFieldSelects() {
    assertAlive();
    synchronizeDatasetGeneration();
    const fields = state.getFields();
    const categoricalFields = getFieldsByKind(FieldKind.CATEGORY);
    const continuousFields = getFieldsByKind(FieldKind.CONTINUOUS);
    hasCategoricalFields = categoricalFields.length > 0;
    hasContinuousFields = continuousFields.length > 0;

    function populateSelect(select, entries, emptyLabel) {
      resetFieldSelect(
        select,
        entries.length > 0 ? 'None' : emptyLabel
      );
      const fragment = ownerDocument.createDocumentFragment();
      // The fields open to voting first, under the heading that says so (the
      // menu's own text is the name alone); then the columns of obs and the
      // person's own fields, those whose name starts with "_" after them
      // (what a tool keeps for itself, such as scvi-tools' `_scvi_batch`),
      // then one group an obsm element, each in the order listed.
      const voting = new Map();
      const toolColumns = ownerDocument.createDocumentFragment();
      const groups = new Map();
      for (const { field, idx } of entries) {
        const element = field.obsm?.key ?? null;
        let into = field.key.startsWith('_') ? toolColumns : fragment;
        if (element !== null) {
          into = groups.get(element);
          if (into === undefined) {
            into = ownerDocument.createElement('optgroup');
            into.label = `obsm['${element}']`;
            groups.set(element, into);
          }
        }
        const mark = select === categoricalSelect ? votingMarkOf(field) : null;
        if (mark !== null) into = headingOf(mark, voting, ownerDocument);
        const option = ownerDocument.createElement('option');
        option.value = String(idx);
        option.textContent = field.key;
        into.appendChild(option);
      }
      fragment.appendChild(toolColumns);
      for (const group of groups.values()) fragment.appendChild(group);
      select.append(...voting.values(), fragment);
    }

    populateSelect(
      categoricalSelect,
      categoricalFields,
      NONE_TO_CHOOSE
    );
    populateSelect(
      continuousSelect,
      continuousFields,
      NONE_TO_CHOOSE
    );
    // The columns of obsm not offered, with why: the Color by (i)'s first line, which takes no room while empty.
    unlistedColumnsNote.textContent = unlistedColumnsLine(dataSourceManager.getCurrentAdapter()?.unlistedObsmColumns() ?? []) ?? '';
    syncFromState();

    if (fields.length === 0) {
      callbacks.onActiveFieldChanged({
        field: null,
        pointCount: 0,
        centroidInfo: ''
      });
    }
  }

  /**
   * Show obs field `idx` (-1 clears the coloring). A choice is work on the
   * open cells (`data/open-cells-work.js`): one made while a progressive
   * opening's step or Apply changes them starts on the cells after it, and
   * no change commits under it. Whatever keeps it from being shown is said
   * (`describeUnshownField`), except a newer choice, Cancel, or another
   * dataset.
   *
   * It is the implementation of the action `color.by` (`colorBy`): the
   * controls dispatch the action, and `signal` is the action's. Its load
   * reads the field as the choice under way and stops before showing it
   * (`loadEnd`): it answers the choice's token, its landing shows it. The
   * menus name the choice and are held until its action has ended, so while
   * it waits for its landing too, in the view it is for alone: a load goes on
   * when the person selects another.
   *
   * @param {number} idx
   * @param {{viewId?: string, signal?: AbortSignal|null, onUnshown?: ((message: string) => void)|null, loadEnd?: ((end: () => void) => void)|null}} [options] -
   *   `viewId`: the view it is for, the one in focus by default;
   *   `onUnshown` hears the sentence said when the field is not shown, its
   *   name marked as data (`quoteName`), so the action can refuse with it;
   *   `loadEnd`, for the action's load alone: takes what to do once the
   *   action has ended (the load's `ctx.onEnd`)
   */
  function activateField(idx, { viewId = state.getActiveViewId(), signal = null, onUnshown = null, loadEnd = null } = {}) {
    assertAlive();
    const index = requireSelectableIndex(idx, 'Field activation index');
    if (interactionOwner.isSuspended()) {
      // The selects are put back to what is shown when the suspension ends
      // (`acquireSessionRestoreOperation`'s release).
      const key = index === -1 ? null : getFieldForSource(FieldSource.OBS, index).field.key;
      const said = sayEndedChoice(interactionOwner.suspensionReason(), key, describeUnshownColoring);
      onUnshown?.(said);
      return Promise.resolve(null);
    }
    synchronizeDatasetGeneration();
    return interactionOwner.run(async token => {
      // The choice is named and the menus held at once, while the cells it
      // is read on settle and while it is read.
      obsChoice = {
        field: index === -1 ? null : getFieldForSource(FieldSource.OBS, index).field,
        token,
        viewId
      };
      renderChoices();
      // Ended, however (shown, failed, a newer choice, Stop, a session
      // restore): the menus name the choices under way now, or what is shown.
      const end = () => {
        endObsChoice(token);
        if (!destroyed) renderChoices();
      };
      loadEnd?.(end);
      try {
        return await useOpenCells(
          () => activateFieldOnOpenCells(index, token, viewId, onUnshown, loadEnd !== null),
          token.signal
        );
      } finally {
        if (loadEnd === null) end();
      }
    }, { signal });
  }

  async function activateFieldOnOpenCells(index, token, viewId, onUnshown, loadOnly) {
    const datasetGeneration = adoptDatasetGeneration();

    if (index === -1) {
      interactionOwner.assertCurrent(token);
      // Nothing to read: clearing is chosen.
      if (loadOnly) return token;
      // With no field shown there is nothing to clear: the cells keep the
      // colors they have, and synthetic cells bring their own.
      const cleared = state.activeFieldSource === null
        ? { field: null, pointCount: state.pointCount, centroidInfo: '' }
        : requireFieldInfo(
            state.clearActiveField(),
            null,
            'Clear active field result'
          );
      endObsChoice(token);
      renderChoices();
      callbacks.onActiveFieldChanged(cleared);
      return cleared;
    }

    const { field } = getFieldForSource(FieldSource.OBS, index);
    try {
      await state.ensureFieldLoaded(index, {
        signal: token.signal
      });
      interactionOwner.assertCurrent(token);
      const inFocus = () => state.getFields()?.[index] === field;
      // The load's field may be another view's by now (the person selected
      // one): it is read all the same, and the landing finds it by its name.
      const requireStillListed = () => {
        if (readDatasetGeneration() !== datasetGeneration || (!loadOnly && !inFocus())) {
          throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
        }
      };
      requireStillListed();
      if (field.kind === 'category' && inFocus()) {
        // The dataset-length part of the activation, in slices.
        await state.prepareCategoryFieldActivation(field, {
          signal: token.signal
        });
        interactionOwner.assertCurrent(token);
        requireStillListed();
      }
      // Read and prepared: the action's landing shows it.
      if (loadOnly) return token;
      const info = requireFieldInfo(
        state.setActiveField(index),
        field,
        'Activate obs field result'
      );
      endObsChoice(token);
      renderChoices();
      callbacks.onActiveFieldChanged(info);
      return info;
    } catch (error) {
      // Ended unshown: the menus name what is shown again.
      endObsChoice(token);
      if (isCancellation(error)) {
        const reason = unshownChoiceReason(
          interactionOwner,
          token,
          error,
          readDatasetGeneration() === datasetGeneration
            ? 'the dataset\'s fields changed while it was read'
            : null
        );
        // Still the latest choice: the selects show what is shown again.
        if (interactionOwner.isCurrent(token)) syncFromState();
        // Its view closed: its action says so.
        if (reason !== null && state.viewContexts.has(viewId)) {
          notices.info(describeUnshownField(field.key, reason), { category: 'data' });
          onUnshown?.(describeUnshownField(quoteName(field.key), reason));
        }
        return null;
      }
      if (!interactionOwner.isCurrent(token)) return null;
      const activationError = requireError(error, 'Obs field activation');
      try {
        syncFromState();
      } catch (rollbackError) {
        throw new AggregateError(
          [
            activationError,
            requireError(rollbackError, 'Obs field activation rollback')
          ],
          'Obs field activation and UI rollback failed'
        );
      }
      throw activationError;
    }
  }

  /**
   * Duplicate a field and color by the copy (Duplicate, in the rows' New field from this one),
   * as a step: the action `field.duplicate`, said while it runs.
   *
   * @param {'obs'|'var'} source
   * @param {number} index
   */
  function duplicateFieldAt(source, index) {
    assertAlive();
    const { field } = getFieldForSource(source, index);
    const notifications = notices;
    const notificationId = notifications.loading(
      `Duplicate "${field.key}"`,
      { shortTitle: 'Duplicate a field', category: 'filter' }
    );
    void getActions().dispatch('field.duplicate', { field: { source, key: field.key } }).then(
      ({ outcome }) => {
        notifications.complete(notificationId, `Created "${outcome.name}"`, { announce: true });
      },
      error => {
        if (isQuietFailure(error)) {
          notifications.dismiss(notificationId);
          return;
        }
        notifications.dismiss(notificationId);
        reportActionFailure(error, { failure: 'Could not duplicate the field', category: 'filter' });
      }
    );
  }

  /**
   * Color the view in focus by the obs field `field` (null: by nothing) as the person picked
   * it in a menu or cleared it: the pick is the choice under way the menus
   * name and hold from now on, while its action waits its turn (a change of
   * the open cells under way first: `cells.open`) and runs.
   *
   * @param {object|null} field
   */
  function pickObsField(field) {
    const pick = { field, token: null, viewId: viewOfChoice(state) };
    obsChoice = pick;
    geneSelector.forgetEntered();
    renderChoices();
    void dispatchFromControl(
      'color.by',
      { field: field === null ? null : { source: FieldSource.OBS, key: field.key } },
      field === null
        ? { failure: 'Could not clear the field', category: 'filter' }
        : { failure: 'Could not load the field', category: 'data' }
    ).finally(() => {
      if (obsChoice === pick) obsChoice = null;
      if (!destroyed) renderChoices();
    });
  }

  /**
   * What a coloring, or a copy a view is colored by, is asked for
   * (`dispatcher.js`, `aim`): the view it names, else the one in focus as it
   * is asked for, which it stays the coloring of when the person selects
   * another before its values are read.
   */
  function viewAskedFor({ view: named }) {
    const id = named === undefined ? focusedViewId(state) : resolveViewName(viewer, named);
    const label = viewLabelOf(viewer, id);
    return { id, name: `${viewNameOf(viewer, id)}${label === null ? '' : ` ${quoteName(label)}`}` };
  }

  /** What `color.by` is asked for: a view, and a field that is there. A name that is not is refused here, before the choice ends the one before it. */
  function coloringAskedFor(params) {
    if (params.field !== null) requireFieldNamed(state, params.field);
    return viewAskedFor(params);
  }

  /** Refuse a coloring (`what` is not done, a clause) whose view was closed before it landed, saying so here. */
  function requireViewOpen(aim, what, type) {
    if (openViewIds(viewer).includes(aim.id)) return;
    const message = `${what}: ${aim.name}, which it was chosen for, was closed first.`;
    notices.info(plainSentence(message), { category: 'data' });
    throw markReported(new ActionRefused(message, { code: 'coloring-view-closed', type }));
  }

  /** The parameters of a coloring's step: its view named only when it is not the one in focus as it lands. */
  function withViewShown({ view: _asked, ...params }, aim) {
    return aim.id === state.getActiveViewId() ? params : { ...params, view: viewNameOf(viewer, aim.id) };
  }

  /**
   * The action `color.by`: color by a field of the cells or a gene (named),
   * or by nothing (null), through this selector's own choice, so the selects
   * and the gene search name what is shown whoever chose it. One choice from
   * its load to its landing (`dispatcher.js`, `load`): the load reads the
   * field before the action's turn, holding no domain, and answers the
   * choice's token; the landing shows the field only while no
   * other choice began since (another coloring, a copy shown, a session
   * restored), so an older choice never lands over a newer one. The cells it
   * is read on stay the open ones until it lands: what changes them waits for
   * it, and a move of the history that does has the load run again. It colors
   * the view it was asked for (`aim`): one not in focus as it lands is visited
   * (`inView`), and one closed by then refuses it.
   *
   * @param {boolean} loadOnly - The load (true) or the landing (false)
   */
  function colorBy(loadOnly) {
    return async (params, { signal, aim, loaded = null, onEnd = null, stepWith = null }) => {
      assertAlive();
      const { field } = params;
      // A choice that ends unshown is refused with the sentence the person is
      // told, never answered with a bare null an agent takes for done.
      // The person has heard all they need (that sentence, or nothing after
      // their own newer choice or Cancel), so the refusal is marked reported
      // and no control says it again.
      let unshown = null;
      const onUnshown = message => { unshown = message; };
      const refuseUnshown = name => {
        throwIfAborted(signal);
        throw markReported(new ActionRefused(
          unshown ?? (name === null
            ? 'The coloring is not cleared: another choice or Cancel ended it first.'
            : `${name} is not shown: another choice or Cancel ended it before it was shown.`),
          { code: 'coloring-not-shown', type: 'color.by' }
        ));
      };
      await openFeatureFields(state, [field], signal);
      const target = field === null ? null : resolveField(state, field);
      const notDone = target === null ? 'The coloring is not cleared' : `${quoteName(target.field.key)} is not shown`;
      if (!loadOnly && !interactionOwner.isCurrent(loaded)) {
        // Ended since its load: said only when retired (a session restored), as its load would have said it.
        const reason = interactionOwner.retirementOf(loaded);
        if (reason !== null) unshown = sayEndedChoice(reason, target === null ? null : target.field.key, describeUnshownColoring);
        refuseUnshown(target === null ? null : quoteName(target.field.key));
      }
      requireViewOpen(aim, notDone, 'color.by');
      const outcome = target === null ? { field: null } : { field: target.field.key, source: target.source, kind: target.field.kind };
      if (!loadOnly) {
        const step = withViewShown(params, aim);
        stepWith(step);
        if (step.view !== undefined) {
          await inView(state, aim.id, () => colorFocusedView(state, target === null ? null : fieldRef(target.field, target.source), signal));
          callbacks.onOtherViewColored();
          return withViewLabel(viewLabelOf(viewer, aim.id), { ...outcome, ...await namesakeNote(target) });
        }
      }
      const how = { viewId: aim.id, signal, onUnshown, loadEnd: loadOnly ? onEnd : null };
      const chosen = target === null
        ? await activateField(-1, how)
        : target.source === FieldSource.OBS
          ? await activateField(target.index, how)
          : await geneSelector.selectGene(target.index, how);
      if (chosen === null) {
        requireViewOpen(aim, notDone, 'color.by');
        refuseUnshown(target === null ? null : quoteName(target.field.key));
      }
      return loadOnly ? chosen : { ...outcome, ...await namesakeNote(target) };
    };
  }

  /**
   * What the answer of a coloring adds for a gene whose name several genes of the file have (null: a clearing).
   *
   * @param {{field: object, source: string}|null} target
   * @returns {Promise<{notes?: string[]}>}
   */
  async function namesakeNote(target) {
    const shared = target?.source === FieldSource.VAR ? namesakesOfGene(state, target.field) : null;
    if (shared === null) return {};
    const [counted] = await countedSharedNames([shared], { fields: state.varData.fields, loader: state.varFieldLoader });
    return { notes: [sharedNameText(counted)] };
  }

  /**
   * Say what became of a choice something other than a newer choice ended or
   * refused (a session being restored), and return the same sentence with
   * the field's name marked as data (`quoteName`), for the action's refusal.
   *
   * @param {string} reason - Why, as a clause
   * @param {string|null} key - The field chosen, null for clearing
   * @param {(name: string|null, reason: string) => string} describe
   * @returns {string}
   */
  function sayEndedChoice(reason, key, describe) {
    notices.info(describe(key, reason), { category: 'data' });
    return describe(key === null ? null : quoteName(key), reason);
  }

  /**
   * The action `field.duplicate`'s load (`dispatcher.js`, `load`): the field
   * copied, read for the open cells before the action's turn as the choice
   * under way, since the copy is shown (a newer choice ends it, and it ends
   * one under way). Answers the choice's token, which the landing continues.
   */
  async function loadDuplicated({ field: ref, name }, { signal }) {
    assertAlive();
    await openFeatureFields(state, [ref], signal);
    const target = resolveField(state, ref);
    if (name !== undefined) requireNewName(state, target.source, name);
    if (interactionOwner.isSuspended()) throw copyNotMade(target.field.key, interactionOwner.suspensionReason());
    let choice = null;
    try {
      return await interactionOwner.run(token => {
        choice = token;
        return useOpenCells(async () => {
          await loadField(state, ref, { signal: token.signal });
          return token;
        }, token.signal);
      }, { signal });
    } catch (error) {
      throwIfAborted(signal);
      if (!isCancellation(error) || choice === null || interactionOwner.isCurrent(choice)) throw error;
      throw copyNotMade(target.field.key, interactionOwner.retirementOf(choice));
    }
  }

  /**
   * The refusal of a copy whose choice ended before it was made, said here
   * when something other than a newer choice ended it (`reason`, a clause).
   */
  function copyNotMade(key, reason) {
    const message = reason === null
      ? `${quoteName(key)} is not duplicated: another choice or Cancel ended it before it was.`
      : sayEndedChoice(reason, key, (named, why) => `${named} is not duplicated: ${why}. Duplicate it again when that has ended.`);
    return markReported(new ActionRefused(message, { code: 'coloring-not-shown', type: 'field.duplicate' }));
  }

  /**
   * The action `field.duplicate`: copy a field (named), as the view it was
   * asked for shows it, and color that view by the copy; a categorical copy
   * starts without community annotation voting.
   */
  async function duplicateAction(params, { signal, aim, loaded = null, stepWith }) {
    assertAlive();
    const { field: ref, name } = params;
    const target = resolveField(state, ref);
    if (name !== undefined) requireNewName(state, target.source, name);
    // The copy is the latest choice from its load: one begun since ended it,
    // as it ends one under way now, and so did a session restored since.
    if (!interactionOwner.isCurrent(loaded)) throw copyNotMade(target.field.key, interactionOwner.retirementOf(loaded));
    requireViewOpen(aim, `${quoteName(target.field.key)} is not duplicated`, 'field.duplicate');
    const step = withViewShown(params, aim);
    stepWith(step);
    const elsewhere = step.view !== undefined;
    const intent = interactionOwner.beginIntent();
    // Its place in the lists of the view in focus: a copy may stand elsewhere in another view's.
    const copy = async ({ source, index }) => requireDuplicateResult(
      // Stopped while the field is read, nothing is made.
      await state.duplicateField(source, index, name === undefined ? { signal } : { newKey: name, signal }),
      source,
      state
    );
    const result = !elsewhere ? await copy(target) : await inView(state, aim.id, async () => {
      const made = await copy(resolveField(state, ref));
      const fields = target.source === FieldSource.VAR ? state.getVarFields() : state.getFields();
      await colorFocusedView(state, fieldRef(fields[made.newFieldIndex], target.source), signal);
      return made;
    });
    const outcome = elsewhere ? withViewLabel(viewLabelOf(viewer, aim.id), { name: result.newKey }) : { name: result.newKey };
    interactionOwner.assertIntentCurrent(intent);
    if (elsewhere) {
      callbacks.onOtherViewColored();
    } else if (target.source === FieldSource.VAR) {
      geneSelector.initGeneExpressionDropdown();
      await geneSelector.selectGene(result.newFieldIndex, { signal });
    } else {
      renderFieldSelects();
      await activateField(result.newFieldIndex, { signal });
    }
    if (target.source === FieldSource.OBS && target.field.kind === FieldKind.CATEGORY) {
      const updated = requireBoolean(
        annotationSession.setFieldAnnotated(result.newKey, false),
        'Duplicated field annotation reset'
      );
      if (!updated) {
        throw new Error(
          'Duplicated field annotation reset did not complete'
        );
      }
    }
    return outcome;
  }

  /**
   * Why a field's name and categories cannot be edited now (community
   * annotation voting on it), or null: the field and category actions refuse
   * then, as the toolbar and the legend do.
   *
   * @param {'obs'|'var'} source
   * @param {object} field
   * @returns {string|null}
   */
  function fieldLock(source, field) {
    if (destroyed) return null;
    if (
      source === FieldSource.OBS
      && field.kind === FieldKind.CATEGORY
      && isCommunityAnnotationUiEnabled()
      && readAnnotationFlag('isFieldAnnotated', annotationFieldKey(field))
    ) {
      return `${quoteName(field.key)} cannot be edited while community annotation voting is enabled for it.`;
    }
    return null;
  }

  geneSelector = initGeneExpressionSelector({
    state,
    interactionOwner,
    dom: {
      geneContainer,
      geneSearch,
      geneMark: dom.geneMark,
      geneDropdown,
      geneNewBtn,
      geneRenameBtn,
      geneDeleteBtn,
      geneClearBtn
    },
    obsDom: {
      categoricalSelect,
      continuousSelect
    },
    noneFieldValue: NONE_FIELD_VALUE,
    callbacks: {
      onActiveFieldChanged: callbacks.onActiveFieldChanged,
      onCutField: (source, index, button) => callbacks.onCutField(source, index, focusAfter(button)),
      onStartFieldRename: startFieldRename,
      onStartFieldDelete: startFieldDelete,
      onBusyChanged: (busy) => {
        // A gene choice started is the latest: an obs pick still waiting its
        // turn is replaced by it (its action is superseded).
        if (destroyed) return;
        if (requireBoolean(busy, 'Gene selector busy state')) obsChoice = null;
        renderChoices();
      },
      onActivateField: idx => activateField(idx),
      onAdoptDatasetGeneration: adoptDatasetGeneration,
      onChooseGeneNames: callbacks.onChooseGeneNames,
      onDuplicateField: duplicateFieldAt,
      onClearColoring: () => pickObsField(null)
    }
  });
  requireExactKeys(
    geneSelector,
    new Set([
      'clearGeneSelection',
      'clearLocalSelectionUI',
      'colorByGene',
      'destroy',
      'featuresFound',
      'forgetEntered',
      'initGeneExpressionDropdown',
      'isChoosing',
      'selectGene',
      'syncFromState',
      'updateGeneActionButtons'
    ]),
    'Gene expression selector'
  );
  for (const methodName of Object.keys(geneSelector)) {
    if (typeof geneSelector[methodName] !== 'function') {
      throw new TypeError(
        `Gene expression selector.${methodName} must be a function`
      );
    }
  }

  categoricalSelect.addEventListener('contextmenu', (event) => {
    assertAlive();
    event.preventDefault();
    if (!isCommunityAnnotationUiEnabled()) return;
    const author = requireBoolean(
      access.isAuthor(),
      'Community annotation author state'
    );
    if (!author) {
      notices.error(
        'Only repo authors can change which columns are annotatable',
        { category: 'annotation' }
      );
      return;
    }
    const index = parseSelectorIndex(
      categoricalSelect.value,
      'Categorical annotation selection'
    );
    if (index === -1) return;
    const { field } = getFieldForSource(FieldSource.OBS, index);
    if (field.kind !== FieldKind.CATEGORY) {
      throw new Error(
        'Categorical annotation action references a non-categorical field'
      );
    }
    const unvotable = unvotableNameReason(annotationFieldKey(field));
    if (unvotable !== null) {
      notices.error(unvotable, { category: 'annotation' });
      return;
    }
    const datasetGeneration = readDatasetGeneration();
    const enabled = readAnnotationFlag('isFieldAnnotated', annotationFieldKey(field));
    let releaseTransient = () => {};
    const closeDialog = showConfirmDialog({
      title: enabled
        ? 'Disable community annotation'
        : 'Enable community annotation',
      message: enabled
        ? `Disable annotation voting for "${field.key}"? (Votes remain in local storage.)`
        : `Enable annotation voting for "${field.key}"? The field is then marked “voting”, and a category label opens its votes in a popup.`,
      confirmText: enabled ? 'Disable' : 'Enable',
      tone: 'primary',
      onConfirm: () => {
        releaseTransient();
        if (
          !isCapturedFieldCurrent(
            datasetGeneration,
            FieldSource.OBS,
            index,
            field
          )
        ) {
          return;
        }
        const updated = requireBoolean(
          annotationSession.setFieldAnnotated(annotationFieldKey(field), !enabled),
          'Community annotation field update'
        );
        if (!updated) {
          throw new Error(
            'Community annotation field update did not complete'
          );
        }
        notices.success(
          `${enabled ? 'Disabled' : 'Enabled'} community annotation for "${field.key}"`,
          { category: 'annotation', duration: 2400 }
        );
        renderFieldSelects();
      },
      onCancel: () => {
        releaseTransient();
      }
    });
    releaseTransient = ownTransient(closeDialog);
  }, { signal: lifecycle.signal });

  categoricalSelect.addEventListener('change', () => {
    const index = parseSelectorIndex(
      categoricalSelect.value,
      'Categorical field selection'
    );
    if (index >= 0) {
      pickObsField(getFieldForSource(FieldSource.OBS, index).field);
    } else if (continuousSelect.value === NONE_FIELD_VALUE) {
      pickObsField(null);
    }
  }, { signal: lifecycle.signal });

  continuousSelect.addEventListener('change', () => {
    const index = parseSelectorIndex(
      continuousSelect.value,
      'Continuous field selection'
    );
    if (index >= 0) {
      pickObsField(getFieldForSource(FieldSource.OBS, index).field);
    } else if (categoricalSelect.value === NONE_FIELD_VALUE) {
      pickObsField(null);
    }
  }, { signal: lifecycle.signal });

  categoricalNewBtn.addEventListener('click', () => {
    const index = parseSelectorIndex(categoricalSelect.value, 'Categorical new field selection');
    if (index < 0) return;
    const { key } = state.getFields()[index];
    openNewFieldMenu(categoricalNewBtn, {
      duplicate: { run: () => duplicateFieldAt(FieldSource.OBS, index) },
      group: { run: () => callbacks.onGroupCategories(index, focusAfter(categoricalNewBtn)) },
      combine: {
        run: () => callbacks.onCombineFields(key, focusAfter(categoricalNewBtn)),
        refusal: state.getFields().some(field => field && field._isDeleted !== true && field.kind === FieldKind.CATEGORY && field.key !== key)
          ? null : 'There is no other categorical field',
      },
      table: { run: () => callbacks.onAddFromTable(key, focusAfter(categoricalNewBtn)) },
    });
  }, { signal: lifecycle.signal });
  categoricalRenameBtn.addEventListener('click', () => {
    const index = parseSelectorIndex(
      categoricalSelect.value,
      'Categorical rename selection'
    );
    if (index >= 0) {
      startFieldRename(FieldSource.OBS, index, categoricalSelect);
    }
  }, { signal: lifecycle.signal });
  categoricalDeleteBtn.addEventListener('click', () => {
    const index = parseSelectorIndex(
      categoricalSelect.value,
      'Categorical delete selection'
    );
    if (index >= 0) startFieldDelete(FieldSource.OBS, index);
  }, { signal: lifecycle.signal });
  categoricalClearBtn.addEventListener('click', () => {
    pickObsField(null);
  }, { signal: lifecycle.signal });

  continuousNewBtn.addEventListener('click', () => {
    const index = parseSelectorIndex(continuousSelect.value, 'Continuous new field selection');
    if (index < 0) return;
    openNewFieldMenu(continuousNewBtn, {
      duplicate: { run: () => duplicateFieldAt(FieldSource.OBS, index) },
      cut: { run: () => callbacks.onCutField(FieldSource.OBS, index, focusAfter(continuousNewBtn)) },
    });
  }, { signal: lifecycle.signal });
  continuousRenameBtn.addEventListener('click', () => {
    const index = parseSelectorIndex(
      continuousSelect.value,
      'Continuous rename selection'
    );
    if (index >= 0) {
      startFieldRename(FieldSource.OBS, index, continuousSelect);
    }
  }, { signal: lifecycle.signal });
  continuousDeleteBtn.addEventListener('click', () => {
    const index = parseSelectorIndex(
      continuousSelect.value,
      'Continuous delete selection'
    );
    if (index >= 0) startFieldDelete(FieldSource.OBS, index);
  }, { signal: lifecycle.signal });
  continuousClearBtn.addEventListener('click', () => {
    pickObsField(null);
  }, { signal: lifecycle.signal });

  const rerenderForExternalState = () => renderFieldSelects();
  const unsubscribeAnnotation = annotationSession.on(
    'changed',
    rerenderForExternalState
  );
  if (typeof unsubscribeAnnotation !== 'function') {
    throw new TypeError(
      'Annotation subscription must return an unsubscribe function'
    );
  }
  const unsubscribeAccess = access.on(
    'changed',
    rerenderForExternalState
  );
  if (typeof unsubscribeAccess !== 'function') {
    unsubscribeAnnotation();
    throw new TypeError(
      'Annotation access subscription must return an unsubscribe function'
    );
  }
  view.addEventListener(
    ANNOTATION_CONNECTION_CHANGED_EVENT,
    rerenderForExternalState,
    { signal: lifecycle.signal }
  );
  dataSourceManager.onDatasetChange(rerenderForExternalState);

  if (Object.hasOwn(categoryBuilderContainer.dataset, 'catBuilderInitialized')) {
    throw new Error('Category builder container is already initialized');
  }
  categoryBuilder = new CategoryBuilder(state, categoryBuilderContainer);
  categoryBuilder.init();
  if (typeof categoryBuilder.destroy !== 'function') {
    dataSourceManager.offDatasetChange(rerenderForExternalState);
    unsubscribeAccess();
    unsubscribeAnnotation();
    lifecycle.abort();
    geneSelector.destroy();
    deletedFieldsPanel.destroy();
    throw new TypeError('Category builder must implement destroy()');
  }
  categoryBuilderContainer.dataset.catBuilderInitialized = 'true';

  // The orchestration above is the implementation of coloring and
  // duplicating, whoever asks: a control here, an agent, a notebook, a replay.
  const unprovideActions = [
    getActions().provide('color.by', colorBy(false), { load: colorBy(true), aim: coloringAskedFor }),
    getActions().provide('field.duplicate', duplicateAction, { load: loadDuplicated, aim: viewAskedFor }),
  ];

  function destroy() {
    if (destroyPromise !== null) return destroyPromise;
    destroyed = true;
    const { promise, resolve: resolveDestruction, reject: rejectDestruction } = promiseWithResolvers();
    destroyPromise = promise;
    const interactionDestruction = interactionOwner.destroy();
    const errors = [];
    const cleanups = [
      ...unprovideActions,
      () => closeTransientInteractions(),
      () => lifecycle.abort(),
      () => dataSourceManager.offDatasetChange(rerenderForExternalState),
      () => unsubscribeAccess(),
      () => unsubscribeAnnotation(),
      () => categoryBuilder.destroy(),
      () => {
        delete categoryBuilderContainer.dataset.catBuilderInitialized;
      },
      () => geneSelector.destroy(),
      () => deletedFieldsPanel.destroy()
    ];
    try {
      aggregateCleanup(cleanups, 'Field selector cleanup');
    } catch (error) {
      errors.push(error);
    }
    void Promise.allSettled([interactionDestruction]).then(outcomes => {
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          errors.push(outcome.reason);
        }
      }
      throwCombined(errors, 'Field selector destruction failed');
    }).then(resolveDestruction, rejectDestruction);
    void destroyPromise.catch(() => {});
    return destroyPromise;
  }

  function prepareDatasetReplacement() {
    assertAlive();
    closeTransientInteractions();
    interactionOwner.invalidate();
    obsChoice = null;
  }

  function settleAllInteractions() {
    assertAlive();
    return interactionOwner.settleAll();
  }

  /**
   * Hold the field choices while a session or a sample's saved view is
   * restored: the choice under way is retired, a pick waiting its turn too,
   * and one made meanwhile is refused, each saying why. Resolves the release
   * once nothing of them is under way.
   *
   * @returns {Promise<() => void>}
   */
  async function acquireSessionRestoreOperation() {
    assertAlive();
    const releaseOwner = interactionOwner.acquireSuspension('a saved view is being restored');
    obsChoice = null;
    sessionHolds++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      releaseOwner();
      sessionHolds--;
      if (destroyed) return;
      // A restore replaces the field inventory without a field event (a
      // user-defined field it brings back is new to the page), so the
      // selectors are rebuilt from the restored inventory before the active
      // field is synced into them.
      renderFieldSelects();
    };
    try {
      closeTransientInteractions();
      updateFieldSelectDisabledStates();
      await interactionOwner.settleAll();
      return release;
    } catch (error) {
      try {
        release();
      } catch (releaseError) {
        throw new AggregateError(
          [error, releaseError],
          'Field interaction suspension failed'
        );
      }
      throw error;
    }
  }

  function initGeneExpressionDropdown() {
    assertAlive();
    geneSelector.initGeneExpressionDropdown();
    geneSelector.updateGeneActionButtons(menusHeld());
  }

  async function colorByGene(geneKey) {
    assertAlive();
    return geneSelector.colorByGene(geneKey);
  }

  /**
   * What the find field (`ui/find/find-field.js`) offers of the dataset: the
   * genes a query finds, as the gene search ranks and draws them, and every
   * field of the two menus. Each is chosen as it is where it stands.
   */
  const toFind = Object.freeze({
    genes: (query, onMore) => {
      assertAlive();
      return geneSelector.featuresFound(query, onMore);
    },
    /** @returns {Array<{name: string, choose: () => void}>} */
    fields: () => {
      assertAlive();
      if (state.pointCount === 0) return [];
      return [FieldKind.CATEGORY, FieldKind.CONTINUOUS].flatMap(kind => getFieldsByKind(kind)
        .map(({ field }) => ({ name: field.key, choose: () => pickObsField(field) })));
    },
  });

  function clearGeneSelection() {
    assertAlive();
    return geneSelector.clearGeneSelection();
  }

  return {
    acquireSessionRestoreOperation,
    destroy,
    activateField,
    choosingColor,
    prepareDatasetReplacement,
    colorByGene,
    settleAllInteractions,
    syncFromState,
    renderFieldSelects,
    initGeneExpressionDropdown,
    renderDeletedFieldsSection: () => {
      assertAlive();
      return deletedFieldsPanel.renderDeletedFieldsSection();
    },
    clearGeneSelection,
    toFind,
    fieldLock
  };
}
