/**
 * StateValidator - validation helpers for user-initiated mutations.
 *
 * This module is used by DataState methods for:
 * - Rename validation
 * - Delete / restore guardrails
 * - User-defined categorical creation validation
 */

import { FieldKind, OverlapStrategy } from './field-constants.js';
import { parseIntersectionKey } from './page-membership.js';
import {
  requireCategoricalCategoryCount
} from '../../data/categorical-storage-contract.js';
import { CONTROL_CHARACTER, INVISIBLE_CHARACTER, describeCodePoint, validateNewFieldKey } from '../../data/field-key.js';
import { ContractError } from '../../utils/errors.js';

export class StateValidator {
  /**
   * A category label someone gives now (a rename, a merge, a group, a page's
   * label in Create categorical): the field-name rule for text, so a label
   * made here is one line, with no space at its ends and no character that
   * has no glyph (a label with a line break would be drawn on two lines by
   * the legend, and the community annotation cannot key it). A
   * label a dataset brings is read as it is (`validateCategoryLabel`).
   */
  static validateNewCategoryLabel(label) {
    if (typeof label !== 'string' || label.length === 0) {
      throw Object.assign(new Error('a label is a non-empty text'), { code: 'label-empty' });
    }
    if (label.trim() !== label) {
      throw Object.assign(new Error('it starts or ends with a space; give it without'), { code: 'label-space' });
    }
    const control = CONTROL_CHARACTER.exec(label);
    if (control !== null) {
      throw Object.assign(new Error(`it holds the control character ${describeCodePoint(control[0])} (a line break or tab, for example); a label is one line`), { code: 'label-control-character' });
    }
    const invisible = INVISIBLE_CHARACTER.exec(label);
    if (invisible !== null) {
      throw Object.assign(new Error(`it holds the zero-width character ${describeCodePoint(invisible[0])}`), { code: 'label-zero-width-character' });
    }
    return true;
  }

  static validateCategoryLabel(label) {
    const type = typeof label;
    if (type !== 'string' && type !== 'number' && type !== 'boolean') {
      throw new ContractError('category-label-type', 'Category label must be a string, finite number, or boolean');
    }
    if (type === 'number' && !Number.isFinite(label)) {
      throw new ContractError('category-label-number', 'Numeric category labels must be finite');
    }
    return true;
  }

  static validateFieldIndex(index, fields) {
    if (!Number.isInteger(index) || index < 0) {
      throw Object.assign(new Error('Field index must be a non-negative integer'), { code: 'field-index' });
    }
    if (!fields || index >= fields.length) {
      throw Object.assign(new Error(`Field index ${index} out of bounds`), { code: 'field-index-outside' });
    }
    return true;
  }

  static validateCategoryIndex(index, field) {
    if (!Number.isInteger(index) || index < 0) {
      throw Object.assign(new Error('Category index must be a non-negative integer'), { code: 'category-index' });
    }
    if (field?.kind !== FieldKind.CATEGORY) {
      throw Object.assign(new Error('Field is not categorical'), { code: 'field-not-categorical' });
    }
    if (!field.categories || index >= field.categories.length) {
      throw Object.assign(new Error(`Category index ${index} out of bounds`), { code: 'category-index-outside' });
    }
    return true;
  }

  static isDuplicateKey(key, fields, excludeIndex = -1) {
    return (fields || []).some((f, i) => (
      i !== excludeIndex && f && f.key === key && f._isDeleted !== true
    ));
  }

  static validateUserDefinedOptions(options) {
    const optionKeys = [
      'intersectionLabels',
      'key',
      'overlapLabel',
      'overlapStrategy',
      'pages',
      'uncoveredLabel'
    ];
    // `rest` (the field whose category the cells on no page keep) is given only when one is.
    const given = options !== null && typeof options === 'object' && Object.hasOwn(options, 'rest')
      ? [...optionKeys, 'rest'].sort() : optionKeys;
    if (
      options === null
      || typeof options !== 'object'
      || Array.isArray(options)
      || Object.getPrototypeOf(options) !== Object.prototype
      || Object.keys(options).sort().some(
        (optionKey, index) => optionKey !== given[index]
      )
      || Object.keys(options).length !== given.length
    ) {
      throw new ContractError('page-field-options',
        `User-defined field options must contain exactly: ${optionKeys.join(', ')} (and rest, when the cells on no page keep a field's categories)`
      );
    }
    const {
      key,
      pages,
      uncoveredLabel,
      overlapStrategy,
      overlapLabel,
      intersectionLabels,
      rest = null
    } = options;

    validateNewFieldKey(key);
    // The field whose category the cells on no page keep: its labels, each open cell's code, its missing code.
    if (rest !== null && (
      rest === undefined || typeof rest !== 'object' || Array.isArray(rest)
      || !Array.isArray(rest.categories) || rest.categories.some(label => typeof label !== 'string')
      || !ArrayBuffer.isView(rest.codes) || !Number.isSafeInteger(rest.missing)
    )) {
      throw new ContractError('page-field-rest', 'rest must be null or the kept field\'s categories (labels), codes and missing code');
    }

    if (!Array.isArray(pages) || pages.length === 0) {
      throw Object.assign(new Error('At least one page is required'), { code: 'page-field-no-page' });
    }

    const pageIds = new Set();
    const categoryLabels = new Set();
    pages.forEach((p, i) => {
      if (
        p === null
        || typeof p !== 'object'
        || Array.isArray(p)
        || Object.getPrototypeOf(p) !== Object.prototype
        || Object.keys(p).sort().join(',') !== 'label,pageId'
      ) {
        throw new ContractError('page-field-page',
          `Page ${i} must contain exactly pageId and label`
        );
      }
      if (
        typeof p.pageId !== 'string'
        || p.pageId.length === 0
        || p.pageId !== p.pageId.trim()
      ) {
        throw Object.assign(new Error(`Page ${i} requires a non-empty trimmed pageId`), { code: 'page-field-page-id' });
      }
      if (
        typeof p.label !== 'string'
        || p.label.length === 0
        || p.label !== p.label.trim()
      ) {
        throw Object.assign(new Error(`Page ${i} requires a non-empty trimmed label`), { code: 'page-field-page-label' });
      }
      this.validateCategoryLabel(p.label);
      if (pageIds.has(p.pageId)) {
        throw Object.assign(new Error(`Page ${i} duplicates pageId "${p.pageId}"`), { code: 'page-field-page-id-twice' });
      }
      if (categoryLabels.has(p.label)) {
        throw Object.assign(new Error(`Page ${i} duplicates label "${p.label}"`), { code: 'page-field-page-label-twice' });
      }
      pageIds.add(p.pageId);
      categoryLabels.add(p.label);
    });

    if (typeof uncoveredLabel !== 'string' || uncoveredLabel !== uncoveredLabel.trim()) {
      throw Object.assign(new Error('Uncovered label must be a trimmed string'), { code: 'page-field-uncovered-label' });
    }
    if (uncoveredLabel !== '') {
      this.validateCategoryLabel(uncoveredLabel);
      if (categoryLabels.has(uncoveredLabel)) {
        throw Object.assign(new Error(`Uncovered label "${uncoveredLabel}" duplicates a category label`), { code: 'page-field-uncovered-label-twice' });
      }
      categoryLabels.add(uncoveredLabel);
    }

    if (
      overlapStrategy !== OverlapStrategy.FIRST
      && overlapStrategy !== OverlapStrategy.LAST
      && overlapStrategy !== OverlapStrategy.OVERLAP_LABEL
      && overlapStrategy !== OverlapStrategy.INTERSECTIONS
    ) {
      throw Object.assign(new Error(`Invalid overlap strategy: ${overlapStrategy}`), { code: 'page-field-overlap-strategy' });
    }

    if (typeof overlapLabel !== 'string' || overlapLabel !== overlapLabel.trim()) {
      throw Object.assign(new Error('Overlap label must be a trimmed string'), { code: 'page-field-overlap-label' });
    }
    if (overlapStrategy === OverlapStrategy.OVERLAP_LABEL) {
      if (!overlapLabel) throw Object.assign(new Error('Overlap label is required'), { code: 'page-field-overlap-label-missing' });
      this.validateCategoryLabel(overlapLabel);
      if (categoryLabels.has(overlapLabel)) {
        throw Object.assign(new Error(`Overlap label "${overlapLabel}" duplicates a category label`), { code: 'page-field-overlap-label-twice' });
      }
      categoryLabels.add(overlapLabel);
    }

    if (
      intersectionLabels === null
      || typeof intersectionLabels !== 'object'
      || Array.isArray(intersectionLabels)
      || Object.getPrototypeOf(intersectionLabels) !== Object.prototype
    ) {
      throw new ContractError('page-field-intersection-labels', 'intersectionLabels must be a plain object');
    }

    if (overlapStrategy === OverlapStrategy.INTERSECTIONS) {
      for (const [key, label] of Object.entries(intersectionLabels)) {
        parseIntersectionKey(key, pages.length);
        if (
          typeof label !== 'string'
          || label.length === 0
          || label !== label.trim()
        ) {
          throw new ContractError('page-field-intersection-label',
            `Intersection label "${key}" must be a non-empty trimmed string`
          );
        }
        this.validateCategoryLabel(label);
        if (categoryLabels.has(label)) {
          throw Object.assign(new Error(`Intersection label "${label}" duplicates a category label`), { code: 'page-field-intersection-label-twice' });
        }
        categoryLabels.add(label);
      }
    } else if (Object.keys(intersectionLabels).length !== 0) {
      throw Object.assign(new Error(
        'intersectionLabels must be empty unless the intersections strategy is selected'
      ), { code: 'page-field-intersection-labels-unused' });
    }

    requireCategoricalCategoryCount(
      categoryLabels.size,
      'A user-defined categorical'
    );

    return true;
  }
}
