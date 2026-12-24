/**
 * @fileoverview The fields that split the cells of a run exactly as the
 * batches a correction evens out do.
 *
 * Where each batch holds one condition and each condition is one batch, no
 * method can tell the two apart: whatever sets the conditions apart is evened
 * out with the batches. The run is a person's to make, so nothing is refused;
 * the form says it on its status line before Run (`ui/family-row.js`) and the
 * run among its notes (`resolve.js` `fieldsCaution`), in the one sentence made here, for every
 * method whose input names the batches (`define-method.js`, `batches: true`).
 *
 * Conditions that each hold several batches are the usual design and say
 * nothing: a correction for the batches then lowers what sets the conditions
 * apart by as much as the options say, which their help says.
 *
 * A field is compared where it can be alike: a categorical field no option
 * of the run names, whose name is not one of the sample itself (`donor_id`
 * beside `donor`) nor of a term's ids beside the field that names it, with as many categories as the cells have batches (at
 * least as many for a run on a part of the cells, where some may hold none
 * of them; a text or boolean column, whose categories are known once it is
 * read). Its codes are read as the page reads a field to color by, and the
 * first cell that sets it apart ends the comparison.
 *
 * One alike whose every category holds the name of its batch ("D12" and
 * "D12_lung_atlas") is the batches again under a longer name, whatever the
 * field is called, and says nothing. The other way round it is said:
 * batches named by their condition ("treated 1") are one with it.
 *
 * @module app/compute/batches-alike
 */

import { listNames, quoteName } from '../actions/targets/names.js';
import { namesTheSample } from '../../utils/field-names.js';
import { namesTermIds } from '../utils/field-roles.js';
import { isCancellation } from '../../utils/abort.js';
import { labelingCandidates } from './candidates.js';

/** The cells compared before the page draws. */
const STEP_CELLS = 1 << 18;

/** The kinds of option that name fields to group cells by. */
const NAMES_FIELDS = Object.freeze(['labeling', 'labelings']);

/** The words of a category's name, in lower case, a space before and after each. */
const wordsOf = name => ` ${(name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `;

/** Whether `words` name something by themselves: a number or a letter alone ("1", "A") is a place in a list, found in any name. */
const areAName = words => /\p{L}/u.test(words) && words.trim().length > 1;

/** Whether the category `other` holds the whole name of the batch `batch`. */
const holdsName = (other, batch) => {
  const words = wordsOf(batch);
  return areAName(words) && wordsOf(other).includes(words);
};

/**
 * The category of `other` each category of `batches` is where the two
 * labelings split the cells of `batches` alike: every category of one holds
 * the cells of one category of the other and no more. Null where they do
 * not. A cell of no batch is passed over; one of a batch and of no category
 * of the other sets them apart.
 *
 * @param {Int32Array} batches - A code a cell (below 0: none)
 * @param {Int32Array} other - The other labeling's, of the same cells
 * @param {number} batchLevels - The categories the codes are of
 * @param {number} otherLevels
 * @returns {Generator<undefined, Int32Array|null, void>} A category each (−1 for a batch of no cell), in steps the page draws between
 */
function* splitAlike(batches, other, batchLevels, otherLevels) {
  const partner = new Int32Array(batchLevels).fill(-1);
  const taken = new Uint8Array(otherLevels);
  for (let from = 0; from < batches.length; from += STEP_CELLS) {
    const to = Math.min(batches.length, from + STEP_CELLS);
    for (let cell = from; cell < to; cell++) {
      const batch = batches[cell];
      if (batch < 0) continue;
      const category = other[cell];
      if (category === partner[batch] && category >= 0) continue;
      if (category < 0 || partner[batch] >= 0 || taken[category] === 1) return null;
      partner[batch] = category;
      taken[category] = 1;
    }
    if (to < batches.length) yield;
  }
  return partner;
}

/** How many categories hold a cell. */
function heldOf(codes, levels) {
  const held = new Uint8Array(levels);
  for (const code of codes) if (code >= 0) held[code] = 1;
  return held.reduce((sum, one) => sum + one, 0);
}

/** What the form's status line says where another field splits the cells as the batches do. */
export const BATCHES_ALIKE_LINE = 'Batches match another field';

/**
 * The sentence for the fields that split the cells as the batches do, or
 * null where none does.
 *
 * @param {ReadonlyArray<{batch: string, fields: ReadonlyArray<string>}>} alike - A batch field, and the fields alike
 * @returns {string|null}
 */
export function alikeSentence(alike) {
  const said = alike.filter(({ fields }) => fields.length > 0).map(({ batch, fields }) => {
    const one = fields.length === 1;
    return `${listNames(fields)} ${one ? 'splits' : 'split'} these cells exactly as ${quoteName(batch)} does: what differs between ${one ? 'its categories' : 'their categories'} is evened out with the batches, and no method can tell the two apart.`;
  });
  return said.length === 0 ? null : said.join(' ');
}

/**
 * The fields that split a run's cells as its batches do.
 *
 * @param {Object} read
 * @param {any} read.state - The page's state (`obsData`)
 * @param {{options: {entries: ReadonlyArray<{key: string, kind: string}>}}} read.method
 * @param {Record<string, any>} read.params - Every option, as asked
 * @param {ReadonlyArray<{batch: string, codes: Int32Array, names: ReadonlyArray<string>}>} read.batches - Each batch field as
 *   the page calls it, with its codes at the run's cells and its categories
 * @param {boolean} read.whole - Whether the run is on every cell of the dataset
 * @param {(field: any) => Promise<{values: Int32Array, names: string[]}|null>} read.codesOf - The codes of a field of
 *   the page at the run's cells, in the order the batches' are in, with its categories; null for one not to be read
 * @param {<T>(steps: Generator<undefined, T, void>) => Promise<T>} read.inSteps - Runs steps, the page drawing between
 * @returns {Promise<Array<{batch: string, fields: string[]}>>} Each field as the page calls it
 */
export async function batchesAlike({ state, method, params, batches, whole, codesOf, inSteps }) {
  const named = new Set(method.options.entries.filter(entry => NAMES_FIELDS.includes(entry.kind)).flatMap(entry => params[entry.key] ?? []));
  const candidates = labelingCandidates(state).filter(({ key }) => !named.has(key) && !namesTheSample(key) && !namesTermIds(key));
  /** Each candidate read once, whichever batch field it is compared with. @type {Map<string, Promise<{values: Int32Array, names: string[]}|null>>} */
  const read = new Map();
  const codes = ({ key, field }) => {
    // One that cannot be read is compared with nothing: the run does not read it.
    if (!read.has(key)) read.set(key, codesOf(field).catch(error => { if (isCancellation(error)) throw error; return null; }));
    return /** @type {Promise<{values: Int32Array, names: string[]}|null>} */ (read.get(key));
  };
  const alike = [];
  /** The fields that are one of the batch fields again: of none of them is it said. @type {Set<string>} */
  const again = new Set();
  for (const { batch, codes: of, names } of batches) {
    const held = heldOf(of, names.length);
    const likely = held < 2 ? [] : candidates.filter(({ categories }) => categories === null || (whole ? categories === held : categories >= held));
    const others = await Promise.all(likely.map(codes));
    const fields = [];
    for (const [at, other] of others.entries()) {
      const partner = other === null ? null : await inSteps(splitAlike(of, other.values, names.length, other.names.length));
      if (partner === null) continue;
      fields.push(likely[at].shown);
      if (names.every((name, code) => partner[code] < 0 || holdsName(other.names[partner[code]], name))) again.add(likely[at].shown);
    }
    alike.push({ batch, fields });
  }
  return alike.map(({ batch, fields }) => ({ batch, fields: fields.filter(field => !again.has(field)) }));
}
