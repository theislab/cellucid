/**
 * The rules a field's name holds: one for the name a file brings, which every
 * reader of a field inventory applies (`validateFieldKey`), and one for a name
 * given now, which is the writers' rule for every written field identity
 * (`validateNewFieldKey`). Their glyphless characters are those a label someone
 * gives is held to as well (`app/utils/state-validator.js`).
 *
 * @module data/field-key
 */

/**
 * Characters that occupy no glyph, so a key carrying one is stored as
 * something other than the key the reader sees.
 *
 * These two classes are the writers' rule, character for character:
 * cellucid-python's _CONTROL_CHARACTER_PATTERN / _INVISIBLE_CHARACTER_PATTERN
 * and cellucid-r's .control_character_pattern / .invisible_character_pattern.
 * U+200C and U+200D are deliberately absent from the second class: they join
 * Indic, Persian, and emoji sequences, so banning them would reject real text.
 */
export const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;
export const INVISIBLE_CHARACTER = /[\u200b\u2060\ufeff]/;

/** A character's code point as it is named in a refusal (`U+200B`). */
export function describeCodePoint(character) {
  return `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * The name of a field as its file has it: a non-empty string with no
 * character that has no glyph. A field key is an identity, not a path and not
 * a rendered token.
 *
 * White space at an end is part of the name: a table typed by hand has
 * columns such as `Cell type `, and the name is kept, shown, saved in
 * sessions and applied to the person's object exactly so, never trimmed, or
 * the packages would not find the column. Every path that takes a field's key
 * applies this one rule: a narrower one anywhere lets the field load and then
 * throws when the reader touches it.
 *
 * No narrower rule is applied, for that reason. ':' is
 * an ordinary drawable character that ATAC feature names use throughout
 * ('chr1:100-200'); nothing derived from a field key parses on it, because
 * the one ':'-delimited derived string -- DataLayer's cache key
 * `type:variableKey:pageIds[:v=...]` -- reads its page IDs from the tail. A
 * length cap likewise would reject a name the writers publish and the app must
 * render regardless; over-long names are a layout question, not a validity
 * one.
 */
export function validateFieldKey(key) {
  if (!key || typeof key !== 'string') {
    throw Object.assign(new Error('Field name must be a non-empty string'), { code: 'field-name-empty' });
  }
  const control = CONTROL_CHARACTER.exec(key);
  if (control !== null) {
    throw Object.assign(new Error(
      `Field name cannot contain the control character ${describeCodePoint(control[0])}`
    ), { code: 'field-name-control-character' });
  }
  const invisible = INVISIBLE_CHARACTER.exec(key);
  if (invisible !== null) {
    throw Object.assign(new Error(
      `Field name cannot contain the zero-width character ${describeCodePoint(invisible[0])}`
    ), { code: 'field-name-zero-width-character' });
  }
  return true;
}

/**
 * A name given to a field now: typed, asked for by an action, made by an edit.
 *
 * This is exactly the rule both writers apply to the name of every column
 * they write (cellucid-python's require_column_name(), cellucid-r's
 * .validate_column_name()): the file's rule, and no white space at either
 * end, which nobody sees and nobody types back.
 */
export function validateNewFieldKey(key) {
  validateFieldKey(key);
  if (key.trim() !== key) {
    throw Object.assign(new Error('Field name cannot have leading/trailing whitespace'), { code: 'field-name-space' });
  }
  return true;
}

/**
 * Why `key` cannot be a field's (`validateFieldKey`'s refusal), or null when
 * it can: a file's column is then left out with this reason, never the
 * dataset refused for it.
 *
 * @param {string} key
 * @returns {string|null}
 */
export function fieldKeyDefect(key) {
  try {
    validateFieldKey(key);
    return null;
  } catch (error) {
    return String(error.message).replace(/^Field name/, 'a field\'s name');
  }
}
