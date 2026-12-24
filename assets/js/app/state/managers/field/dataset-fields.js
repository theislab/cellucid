/**
 * @fileoverview The dataset's obs fields while it is shown: fields that join
 * and leave after the scene started (a computed column mounted beside the
 * file's, mounted no more, or replaced under its key).
 *
 * Every view holds its own copy of the field list (`view-context-core.js`),
 * all in one order: the dataset's fields, then the user-defined ones. A
 * field that stays keeps its record in every view, with everything the view
 * holds of it (what it is colored with, its filter, its loaded values). A
 * field that joins follows the dataset's fields already listed, so no field
 * of the file ever moves and a load of one under way ends as it started. A
 * field that leaves takes with it what the views held of it: a view colored
 * by it is colored by nothing, its filter filters no more, and a highlight
 * group made from one of its categories or ranges keeps its cells and its
 * name and no longer names the field. A field replaced under its key is
 * one that left and one that joined: another column is under the key.
 *
 * Mixed into DataState via `state/managers/field-manager.js`.
 *
 * @module state/managers/field/dataset-fields
 */

import { ChangeType, FieldSource } from '../../../utils/field-constants.js';
import { datasetKeyOf, isDatasetField } from '../../../utils/field-identity.js';
import { getFieldRegistry } from '../../../utils/field-registry.js';
import { adoptScientificFieldDescriptors, runtimeObsField } from './descriptor-ownership.js';
import { forgetOverlayRevisions } from './overlay-internals.js';

/** What a highlight group holds of the field it was made from. */
const GROUP_FIELD_KEYS = Object.freeze(['fieldKey', 'fieldIndex', 'fieldSource', 'categoryIndex', 'categoryName', 'rangeMin', 'rangeMax', 'known']);

/**
 * What a model's labels are shown with: its name and version (null: a file
 * of the person's), what weakens them in a few words (null: nothing known),
 * and the keys of the fields that hold each cell's own label, the
 * confidence (0 to 1) with the label it is of (the voted one, where it was
 * asked of that), and the label that came next with its confidence.
 *
 * @typedef {Object} Prediction
 * @property {string} by
 * @property {string|null} version
 * @property {string} own
 * @property {string|null} limit
 * @property {string} label
 * @property {string} confidence
 * @property {string} second
 * @property {string} secondConfidence
 */

export class FieldDatasetListMethods {
  /**
   * The labelings of the dataset that a model gave, by key, told after
   * every mount (`app/compute/computed-data.js` `predictionsOf`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {ReadonlyMap<string, Prediction>} predictions
   */
  adoptPredictions(predictions) {
    this._predictions = predictions;
  }

  /**
   * What is said beside the labels of `field` as a model's; null for a
   * field no model gave, and for one the person took over: it, or a
   * category of it, has a name of theirs, so its labels are theirs now.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {any} field
   * @returns {Prediction|null}
   */
  predictionOf(field) {
    const prediction = isDatasetField(field) && field.key === datasetKeyOf(field) ? this._predictions?.get(field.key) ?? null : null;
    const own = field?._originalCategories;
    return prediction !== null && own?.some((name, at) => name !== field.categories[at]) ? null : prediction;
  }

  /**
   * The keys of the obs fields the person made or named on the page: each
   * field of their own shown (not deleted), and each field of the dataset
   * shown under a name they gave it. The reader is told them
   * (`AnnDataReader.setOwnFieldKeys`): a column of `obsm` whose name one of
   * them holds is that field, and is not listed beside it.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {string[]} In the order the fields are listed
   */
  ownFieldKeys() {
    const keys = [];
    for (const field of this.obsData?.fields ?? []) {
      if (field === null || field._isDeleted === true) continue;
      if (!isDatasetField(field) || Object.hasOwn(field, '_originalKey')) keys.push(field.key);
    }
    return keys;
  }

  /**
   * List the dataset's obs fields as its reader presents them now.
   *
   * `list` is the reader's field list (`data-loaders.js` `checkObsFields`);
   * `replaced` the keys another column is under since the list shown;
   * `outlierPathFor` the outlier route of a categorical field in the latent
   * space the data mapping names now (null for none), by the index the
   * reader lists the field at, as a new latent space is given
   * (`stageLatentReplacement`); `computed` the keys of the computed fields
   * among them, in the order their results were mounted. The file's fields
   * are listed first, in the order they stand; the computed ones follow, in
   * that order: one order whether a result just landed or the dataset was
   * read again with its results mounted (the reader lists by kind), so a
   * file's field never moves for a computed one. Every view's list is
   * brought in line at once, nothing is read, and `field:changed` is sent
   * when a field joined, left or moved.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{fields: object[]}} list
   * @param {{replaced?: Iterable<string>, computed?: Iterable<string>, outlierPathFor: (fieldIndex: number) => string|null}} options
   * @returns {{added: string[], removed: string[], replaced: string[],
   *   uncolored: Array<{viewId: string, key: string}>}} The keys that joined, left and were replaced, and each view
   *   that was colored by a field that left or was replaced
   */
  adoptObsFields(list, { replaced = [], computed = [], outlierPathFor }) {
    const own = this.obsData?.fields;
    if (!Array.isArray(own) || !Array.isArray(list?.fields)) {
      throw new TypeError('The dataset\'s obs fields are listed again once a dataset is shown, from its field list.');
    }
    if (typeof outlierPathFor !== 'function') {
      throw new TypeError('The dataset\'s obs fields are listed with the outlier route of each categorical field.');
    }
    // Each field as the reader lists it, its outlier route the one of the latent space mapped now.
    const routed = list.fields.map(descriptor => (
      descriptor.kind === 'category' ? { ...descriptor, outlierQuantilesPath: outlierPathFor(descriptor.fieldIndex) } : descriptor
    ));
    const next = new Map(routed.map(descriptor => [descriptor.key, descriptor]));
    const swapped = new Set(replaced);
    const datasetCount = own.findIndex(field => !isDatasetField(field));
    const dataset = datasetCount < 0 ? own : own.slice(0, datasetCount);
    if (own.slice(dataset.length).some(isDatasetField)) {
      throw new Error('The obs field list holds a dataset field after a user-defined field.');
    }
    const descriptors = this._obsFieldDescriptors ?? [];

    // The fields that stay and the ones that join; the file's first, in the order they are listed (one that
    // joins in the reader's), then the computed ones in the order their results were mounted.
    const stays = [];
    const gone = [];
    dataset.forEach((field, position) => {
      const key = datasetKeyOf(field);
      if (next.has(key) && !swapped.has(key)) stays.push({ key, position });
      else gone.push({ key, position, field });
    });
    const staying = new Set(stays.map(({ key }) => key));
    const joins = routed.filter(descriptor => !staying.has(descriptor.key));
    const mountedAt = new Map([...computed].map((key, at) => [key, at]));
    /** @type {Array<{key: string, position: number, joins: object|null}>} */
    const listedNow = [...stays.map(stay => ({ ...stay, joins: null })), ...joins.map(descriptor => ({ key: descriptor.key, position: -1, joins: descriptor }))];
    const sequence = [
      ...listedNow.filter(entry => !mountedAt.has(entry.key)),
      ...listedNow.filter(entry => mountedAt.has(entry.key)).sort((a, b) => mountedAt.get(a.key) - mountedAt.get(b.key)),
    ];
    const nextDescriptors = sequence.map(entry => {
      if (entry.joins !== null) return adoptScientificFieldDescriptors([entry.joins])[0];
      const shown = descriptors[entry.position] ?? null;
      const listed = next.get(entry.key);
      if (shown === null) return adoptScientificFieldDescriptors([listed])[0];
      // A field that stays is described as it was (what its first load found of it included); only where the
      // reader finds it may have moved. A descriptor that says the same stays the object it is: a load or an
      // outlier job under way names it.
      const route = shown.kind === 'category' ? listed.outlierQuantilesPath ?? null : shown.outlierQuantilesPath;
      return shown.fieldIndex === listed.fieldIndex && shown.outlierQuantilesPath === route
        ? shown
        : Object.freeze({ ...shown, fieldIndex: listed.fieldIndex, outlierQuantilesPath: route });
    });
    const moved = sequence.some((entry, index) => entry.joins === null && entry.position !== index);
    const described = sequence.some((entry, index) => entry.joins === null && descriptors[entry.position] !== nextDescriptors[index]);
    if (gone.length === 0 && joins.length === 0 && !moved) {
      // The same fields in the same places: only where the reader finds one may differ (its index, its outlier route).
      if (described) this._obsFieldDescriptors = Object.freeze(nextDescriptors);
      return { added: [], removed: [], replaced: [], uncolored: [] };
    }

    // Outlier jobs name a field by its place and descriptor: those of a field that leaves or moves end here.
    const placeOf = new Map(sequence.flatMap((entry, index) => (entry.joins === null ? [[entry.position, index]] : [])));
    dataset.forEach((_, position) => {
      const at = placeOf.get(position);
      if (at !== position || descriptors[position] !== nextDescriptors[at]) this.cancelOutlierQuantiles(position);
    });

    const focused = this.activeViewId;
    const owners = [[focused, this], ...[...this.viewContexts].filter(([viewId]) => viewId !== focused)];
    const before = { obs: [...own], var: [...(this.varData?.fields ?? [])] };
    const templates = new Map(joins.map(descriptor => [descriptor.key, runtimeObsField(descriptor)]));
    const uncolored = [];
    const redraw = [];
    for (const [viewId, owner] of owners) {
      const fields = owner.obsData?.fields;
      if (!Array.isArray(fields)) continue;
      const active = owner.activeFieldSource === FieldSource.OBS ? fields[owner.activeFieldIndex] ?? null : null;
      const byKey = new Map();
      const users = [];
      for (const field of fields) {
        if (isDatasetField(field)) byKey.set(datasetKeyOf(field), field);
        else users.push(field);
      }
      const left = gone.map(({ key }) => byKey.get(key)).filter(field => field !== undefined);
      const listed = sequence.map(({ key, joins: joining }) => {
        // The focused view holds the record of a field that joins itself, every other view a copy that shares
        // what a field keeps for its life.
        if (joining !== null) return owner === this ? templates.get(key) : this._cloneFieldState(templates.get(key));
        const field = byKey.get(key);
        if (field === undefined) throw new Error(`View "${viewId}" does not list the obs field "${key}".`);
        return field;
      });
      fields.splice(0, fields.length, ...listed, ...users);
      forgetOverlayRevisions(fields);
      if (active !== null) {
        const at = fields.indexOf(active);
        if (at >= 0) {
          owner.activeFieldIndex = at;
        } else {
          owner.activeFieldIndex = -1;
          owner.activeVarFieldIndex = -1;
          owner.activeFieldSource = null;
          uncolored.push({ viewId, key: datasetKeyOf(active) });
        }
      }
      // A field that was read may have filtered the view's cells.
      if (left.some(field => field === active || field.loaded === true)) redraw.push(viewId);
    }

    this._obsFieldDescriptors = Object.freeze(nextDescriptors);
    for (const { key } of gone) {
      this._fieldDataCache.delete(key);
      this._fieldUseOrder.delete(`${FieldSource.OBS}\u0000${key}`);
    }
    // Highlight groups name a field by its place: a field that moved moves them, one that left is named no more.
    const left = new Set(gone.map(({ field }) => field));
    let unbound = false;
    for (const page of this.highlightPages ?? []) {
      for (const group of page.highlightedGroups ?? []) {
        if (group.fieldSource !== FieldSource.OBS) continue;
        const field = before.obs[group.fieldIndex];
        if (field === undefined) continue;
        if (left.has(field)) {
          for (const key of GROUP_FIELD_KEYS) delete group[key];
          group.type = 'combined';
          unbound = true;
        } else {
          group.fieldIndex = own.indexOf(field);
        }
      }
    }

    // Each view that showed a field that left is drawn without it, the focused one last.
    const gray = new Set(uncolored.map(({ viewId }) => viewId));
    for (const viewId of redraw.filter(id => id !== focused)) {
      this.setActiveView(viewId);
      if (gray.has(viewId)) this.clearActiveField();
      else this.computeGlobalVisibility();
    }
    if (this.activeViewId !== focused) this.setActiveView(focused);
    if (redraw.includes(focused)) {
      if (gray.has(focused)) this.clearActiveField();
      else this.computeGlobalVisibility();
    }
    this.applyFieldOverlays();
    getFieldRegistry().invalidate();
    this._syncActiveContext();
    if (moved || gone.length > 0) this.resumeOutlierFilters();
    if (unbound) this._notifyHighlightChange();
    const leftKeys = new Set(gone.map(({ key }) => key));
    const outcome = {
      added: joins.map(({ key }) => key).filter(key => !leftKeys.has(key)),
      removed: gone.map(({ key }) => key).filter(key => !next.has(key)),
      replaced: joins.map(({ key }) => key).filter(key => leftKeys.has(key)),
      uncolored,
    };
    this._notifyFieldChange(FieldSource.OBS, -1, ChangeType.UPDATE, { operation: 'dataset-fields', added: outcome.added, removed: outcome.removed, replaced: outcome.replaced });
    return outcome;
  }
}
