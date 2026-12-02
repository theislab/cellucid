/**
 * A person's copies of computed numbers in the golden history
 * (`scripts/generate-history-golden.mjs` `trajectoryCopies`), as the viewer
 * holds each on every cell: the field it copies, a computed obs column or a
 * column of a computed obsm element (`X_diffmap[1]`, by the obsm column
 * name rule), read from the shared expected values (`computed.elements`),
 * float32 as the viewer holds a computed number (`data/continuous-values.js`),
 * NaN for no value.
 */
import { parseObsmColumnKey } from '../../assets/js/data/obsm-column-fields.js';

/**
 * @param {{computed: {elements: Object<string, Object>}}} expected - `history-golden.expected.json`
 * @param {{sourceField: {sourceKey: string}}} field - A copy of the golden's field overlays
 * @returns {{cells: null, values: Float32Array}}
 */
export function goldenCopyValues(expected, field) {
  const key = field.sourceField.sourceKey;
  const column = expected.computed.elements[`obs/${key}`];
  if (column !== undefined) return { cells: null, values: Float32Array.from(column.values, value => value ?? Number.NaN) };
  const entries = Object.entries(expected.computed.elements).filter(([name]) => name.startsWith('obsm/'))
    .map(([name, element]) => ({ key: name.slice('obsm/'.length), kind: 'array', width: element.shape[1] }));
  const named = parseObsmColumnKey(key, entries);
  if (named === null) throw new Error(`The golden computes no field ${key}.`);
  const { rows } = expected.computed.elements[`obsm/${named.key}`];
  return { cells: null, values: Float32Array.from(rows, row => row?.[named.column] ?? Number.NaN) };
}

/** The golden's copies at a step's field overlays: each continuous field copied from another. */
export const goldenCopiesOf = overlays => overlays.userFields.filter(field => field.kind === 'continuous' && field.sourceField !== null);
