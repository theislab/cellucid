/**
 * @fileoverview "Samples": whether each value a plot draws and its tests
 * compare is a cell's, or the mean of one sample's cells; the one such option
 * of the analyses that plot a number (Detailed, Gene signature).
 *
 * Context: `categoricalFields` `[{key}]`. What is drawn for it is
 * `data/sample-pages.js`'s.
 *
 * @module analysis/options/samples-option
 */

/** What a form calls it: a sentence that sends a person to it says the same. */
export const SAMPLES_LABEL = 'Samples';

/**
 * @param {Object} form
 * @param {string} form.group
 * @param {(record: Object) => string[]} form.taken - The fields that group the cells: a sample would be a group's only one
 * @param {(record: Object, context: Object|null) => boolean} [form.when]
 */
export function samplesOption({ group, taken, when }) {
  return {
    key: 'samples', kind: 'select', names: 'obs', label: SAMPLES_LABEL, tip: 'value-a-sample', group,
    means: 'a categorical field that names each cell\'s sample (a donor): each value drawn and tested is then the mean of one sample\'s cells of a group; empty: every cell\'s own value',
    default: '',
    defaultText: 'None (every cell is a value)',
    choices: (context, record) => [
      { value: '', label: 'None' },
      ...(context?.categoricalFields ?? []).filter(({ key }) => !taken(record ?? {}).includes(key)).map(({ key }) => ({ value: key, label: key })),
    ],
    ...(when === undefined ? {} : { when }),
  };
}
