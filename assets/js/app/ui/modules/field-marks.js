/**
 * @fileoverview What the field lists say of a field beside its name: that a
 * person renamed it, that community voting is open on it or closed. The
 * words are marks (`ui/components/control-mark.js`): on the label's line for
 * the field a list shows, the heading over such fields in the open list, and
 * never a part of the name.
 *
 * @module ui/modules/field-marks
 */

import { upperFirst } from '../../../utils/text-case.js';
import { validateFieldKey } from '../../../data/field-key.js';

/** The mark of a field open to community voting, or whose author closed it; null for any other. */
export function votingMark({ annotated, closed }) {
  return annotated ? { text: closed ? 'voting closed' : 'voting' } : null;
}

/** The mark of a field a person renamed, with the name it had; null for any other. */
export function renamedMark(field) {
  if (!Object.hasOwn(field, '_originalKey')) return null;
  validateFieldKey(field._originalKey);
  return { text: 'renamed', why: `Its original name: ${field._originalKey}` };
}

/** Several marks of one field as the one its list shows; null for none. */
export function joinMarks(marks) {
  const said = marks.filter(mark => mark !== null);
  if (said.length === 0) return null;
  const why = said.map(mark => mark.why).filter(Boolean).join('. ');
  return { text: said.map(mark => mark.text).join(' · '), ...(why === '' ? {} : { why }) };
}

/** The heading of the options under a mark, made at its first: `groups` holds those made, in order. */
export function headingOf(mark, groups, doc) {
  const label = upperFirst(mark.text);
  let group = groups.get(label);
  if (group === undefined) {
    group = doc.createElement('optgroup');
    group.label = label;
    groups.set(label, group);
  }
  return group;
}
