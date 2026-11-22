/**
 * The rule a field's key holds, in every reader of a field inventory and
 * every place a person names a field: the writers' rule for every written
 * field identity, and its glyphless characters, which a label someone gives
 * is held to as well (`app/utils/state-validator.js`).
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
 * A field key is an identity, not a path and not a rendered token.
 *
 * This is exactly the rule both writers apply to every written field
 * identity (cellucid-python's _require_field_identities(), cellucid-r's
 * .require_field_identities()): a non-empty string with no leading or
 * trailing whitespace and no character that has no glyph. Anything narrower
 * rejects a key a producer may legitimately publish, and the field list check
 * accepts it long before the overlay and rename paths reach this check, so
 * the field loads and then throws when the reader touches it.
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
    throw new Error('Field name must be a non-empty string');
  }
  if (key.trim() !== key) {
    throw new Error('Field name cannot have leading/trailing whitespace');
  }
  const control = CONTROL_CHARACTER.exec(key);
  if (control !== null) {
    throw new Error(
      `Field name cannot contain the control character ${describeCodePoint(control[0])}`
    );
  }
  const invisible = INVISIBLE_CHARACTER.exec(key);
  if (invisible !== null) {
    throw new Error(
      `Field name cannot contain the zero-width character ${describeCodePoint(invisible[0])}`
    );
  }
  return true;
}
