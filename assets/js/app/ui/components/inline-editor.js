/**
 * InlineEditor - reusable click-to-edit helper.
 *
 * Usage:
 *   InlineEditor.create(targetEl, currentValue, { onSave, validate, label })
 *
 * Notes:
 * - Works with typical text elements and also with `<select>` (we hide it temporarily).
 * - Enter or leaving the box saves; Escape cancels. After either key the
 *   control the box was opened from has the focus again. A value `validate` refuses
 *   is said on the box, which stays open and keeps nobody in it (`refuseEntry`).
 * - A screen reader hears what the box is for: `Rename` and the name in it, or the
 *   `label` of a box that takes something else.
 * - Styling is handled by CSS (`.inline-rename-input`).
 */

import { focusField, refuseEntry } from '../core/focus-field.js';
import { returnFocus } from '../core/kept-focus.js';

const activeEditorCancelers = new WeakMap();
const activeTargetCancelers = new WeakMap();

export class InlineEditor {
  /**
   * Cancel one exact active editor without invoking its save callback.
   *
   * @param {HTMLInputElement} input
   * @returns {boolean} Whether the input still owned an active editor
   */
  static cancel(input) {
    const cancel = activeEditorCancelers.get(input);
    if (cancel === undefined) return false;
    cancel();
    return true;
  }

  /**
   * @param {HTMLElement} targetEl
   * @param {string} currentValue
   * @param {object} options
   * @param {(newValue: string) => void} options.onSave
   * @param {() => void} [options.onCancel]
   * @param {(value: string) => true|string} [options.validate]
   * @param {string} [options.label] - What the box takes, where that is not a new name of `currentValue`
   * @param {number} [options.minWidth=120]
   * @returns {HTMLInputElement|null}
   */
  static create(targetEl, currentValue, options) {
    if (!targetEl) return null;
    const { onSave, onCancel, validate, label = `Rename ${currentValue}`, minWidth = 120 } = options || {};
    if (typeof onSave !== 'function') return null;

    const previousCancel = activeTargetCancelers.get(targetEl);
    if (previousCancel !== undefined) {
      previousCancel();
    }

    const rect = targetEl.getBoundingClientRect?.() || { width: minWidth };
    const input = document.createElement('input');
    input.type = 'text';
    input.value = String(currentValue ?? '');
    input.className = 'obs-select inline-rename-input';
    input.setAttribute('aria-label', label);
    input.style.width = `${Math.max((rect.width || 0) + 20, minWidth)}px`;

    const opener = document.activeElement;
    const wasHidden = targetEl.hidden;
    targetEl.parentNode?.insertBefore(input, targetEl.nextSibling);

    let finished = false;
    let cancelEditor = null;

    const cleanup = () => {
      activeEditorCancelers.delete(input);
      if (activeTargetCancelers.get(targetEl) === cancelEditor) {
        activeTargetCancelers.delete(targetEl);
      }
      let failure = null;
      const held = document.activeElement === input;
      try {
        input.remove();
      } catch (error) {
        failure = error;
      }
      try {
        targetEl.hidden = wasHidden;
      } catch (error) {
        failure = failure === null
          ? error
          : new AggregateError(
              [failure, error],
              'Inline editor DOM cleanup failed.'
            );
      }
      if (failure !== null) throw failure;
      // Enter and Escape leave the keyboard where the editor was opened.
      if (held) returnFocus(opener);
    };

    const finish = (shouldSave) => {
      if (finished) return;
      finished = true;

      const nextValue = input.value.trim();
      let callbackFailure = null;
      try {
        if (shouldSave && nextValue && nextValue !== String(currentValue ?? '').trim()) {
          if (validate) {
            const result = validate(nextValue);
            if (result !== true) {
              refuseEntry(input, typeof result === 'string' ? result : 'Invalid value');
              finished = false;
              return;
            }
          }
          onSave(nextValue);
        } else {
          onCancel?.();
        }
      } catch (error) {
        callbackFailure = error;
      }

      let cleanupFailure = null;
      try {
        cleanup();
      } catch (error) {
        cleanupFailure = error;
      }
      if (callbackFailure !== null && cleanupFailure !== null) {
        throw new AggregateError(
          [callbackFailure, cleanupFailure],
          'Inline editor callback and cleanup both failed.'
        );
      }
      if (callbackFailure !== null) throw callbackFailure;
      if (cleanupFailure !== null) throw cleanupFailure;
    };
    cancelEditor = () => finish(false);
    activeEditorCancelers.set(input, cancelEditor);
    activeTargetCancelers.set(targetEl, cancelEditor);

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });

    // Leaving the box names it, as Enter does (a view's and a highlight
    // page's names work so too); Escape leaves it as it was. Click handlers
    // (a dialog's buttons) run first.
    input.addEventListener('blur', () => {
      setTimeout(() => finish(true), 0);
    });

    // Focused before its opener goes, and within the press. A row's tools show only while the row has the focus or the
    // pointer, and what is not shown takes no focus: with the opener hidden first, the box would open unseen. A phone
    // brings its keyboard up for a focus given within the tap only.
    focusField(input, { select: true });
    targetEl.hidden = true;

    return input;
  }
}
