/**
 * A folder that holds several samples (Cell Ranger's outputs side by side, a
 * GEO series' files): whether all of them open as one dataset
 * (`transcode/joined-samples.js`) or one of them alone is the person's to
 * say, with what differs between them said first (`transcode/samples-look.js`).
 * A dataset of one is called after it. A file beside them that opens on its
 * own (an `.h5ad`) is one more answer, never left unsaid.
 *
 * @module data/anndata/folder-samples
 */

import { formatCountOf, formatNamesTogether } from '../../utils/format-units.js';
import { titleOfName } from '../input-formats.js';
import { isCancellation } from '../../utils/abort.js';
import { byName } from '../../utils/name-order.js';

const SEPARATORS = '/_-.';

/** One name of what Space Ranger calls by two: a slide's matrix by its bins, and by the cells segmented on it. */
const asBins = path => path.replace(/feature_cell_matrix(?=\.[^/]*$)/, 'feature_bc_matrix');

/** The word in the middle of a file's name that says it is the matrix, and nothing of its sample (`GSM7_matrix_S4.mtx.gz`). */
const MATRIX_WORD = /[_.-](?:filtered[_.-])?(?:(?:feature|gene)[_.-])?(?:bc[_.-])?matrix(?=[_.-])/i;

/**
 * How the paths of a folder's samples are laid out: the folders all of them
 * lie in, what tells each from the others, and the end they all share from a
 * separator on (`study/`, `S1` and `/outs/filtered_feature_bc_matrix.h5`;
 * `GSM7_PBMC` and `-matrix.mtx.gz`), less the word for a matrix where all of
 * them have it inside. A path that is all shared end is its own name.
 *
 * @param {ReadonlyArray<string>} given - Two or more
 * @returns {{names: string[], nameOf: (path: string) => string|null}} `nameOf`: what tells another path of the same layout,
 *   null for one laid out otherwise
 */
export function sampleLayout(given) {
  const paths = given.map(asBins);
  const [first] = paths;
  let end = 0;
  while (end < first.length && paths.every(path => path.at(-1 - end) === first.at(-1 - end))) end++;
  while (end > 0 && !SEPARATORS.includes(first.at(-end))) end--;
  if (paths.some(path => path.length === end)) end = 0;
  let start = 0;
  while (start < first.length && paths.every(path => path[start] === first[start])) start++;
  start = Math.min(...paths.map(path => path.lastIndexOf('/', Math.min(start, path.length - end) - 1))) + 1;
  const partOf = path => (
    path.length > start + end && path.startsWith(first.slice(0, start)) && path.endsWith(first.slice(first.length - end))
      ? path.slice(start, path.length - end) : null
  );
  const inside = paths.every(path => MATRIX_WORD.test(partOf(path)));
  const nameOf = path => (inside ? partOf(asBins(path))?.replace(MATRIX_WORD, '') ?? null : partOf(asBins(path)));
  return { names: paths.map(path => /** @type {string} */ (nameOf(path))), nameOf };
}

/**
 * Whether a folder's files are of this computer: its samples can be read
 * together, and how many cells they have be said before one is opened.
 *
 * @param {Map<string, Object>} files
 */
export const areHere = files => typeof Blob !== 'undefined' && [...files.values()].every(file => file instanceof Blob);

/**
 * What a folder of samples opens: the samples chosen, what tells each, and
 * what the dataset is called: the folder's name, with the sample's where one
 * of several was picked (without the ending of a store or a ZIP). The first
 * when nobody can be asked.
 *
 * All of them as one dataset stands first and is preferred, unless their
 * values are not of one kind: it stands last then, and is nobody's default.
 * Samples that can be no dataset together are not offered as one, and why is
 * said beside the question.
 *
 * @typedef {{question: string, options: string[], preferred?: number|null, facts?: import('./transcode/samples-values.js').Said[]}} SampleChoice
 * @typedef {import('./transcode/matrix-market.js').SampleSource} SampleSource
 *
 * @param {ReadonlyArray<string>} paths - The matrix of each sample as likely as the first
 * @param {{folderName: string, what: string, labels?: ReadonlyArray<string>|null, choose?: ((choice: SampleChoice) => Promise<number>)|null, others?: ReadonlyArray<string>,
 *   join?: {look: (samples: Array<{index: number, name: string}>) => Promise<import('./transcode/samples-look.js').SamplesLook>, rawOnly?: ReadonlyArray<string>}|null}} options -
 *   `what`: what one is, for the question ("Xenium region"); `labels`: what each is called, where its path does not say it best; `others`: the paths of the folder's files that open on their own;
 *   `join`: they can be one dataset: `look`: what the samples given, in the order the dataset has them, are together;
 *   `rawOnly`: the matrices of samples that have only every droplet's, not the called cells'
 * @returns {Promise<{chosen: number[], names: string[], name: string, read: SampleSource[]|null, other: string|null}>} `chosen`: positions in `paths`, all of them for one dataset,
 *   in the order the question lists them; `read`: each one chosen, with what was read of it for the question, null for nothing; `other`: the file of `others` picked instead
 */
export async function chooseSample(paths, { folderName, what, labels = null, choose = null, others = [], join = null }) {
  const alone = paths.length < 2;
  const layout = alone ? { names: [''], nameOf: () => null } : sampleLayout(paths);
  const names = labels === null ? layout.names : [...labels];
  const nameWith = index => (alone ? folderName : `${titleOfName(folderName)} ${names[index]}`);
  if (typeof choose !== 'function' || (alone && others.length === 0)) return { chosen: [0], names, name: nameWith(0), read: null, other: null };
  // What the caller names stands in its order.
  const order = names.map((_, i) => i);
  if (labels === null) order.sort((a, b) => byName.compare(names[a], names[b]));
  // Not readable now: the samples open or say why once they are chosen.
  const look = join === null || alone ? null : await join.look(order.map(index => ({ index, name: names[index] }))).catch(error => {
    if (isCancellation(error)) throw error;
    return null;
  });
  const joins = join !== null && !alone && look?.refused !== true;
  /** @type {Array<{label: string, answer: {all?: boolean, at?: number, other?: string}}>} */
  const answers = [
    ...order.map((index, at) => ({ label: alone ? paths[0] : names[index], answer: { at } })),
    ...others.map(other => ({ label: other, answer: { other } })),
  ];
  const all = { label: `${paths.length === 2 ? 'Both' : `All ${paths.length}`} as one dataset${look === null ? '' : ` · ${formatCountOf(look.cells, 'cell')}`}`, answer: { all: true } };
  const comparable = look?.comparable !== false;
  if (joins && comparable) answers.unshift(all);
  else if (joins) answers.push(all);
  const raw = (join?.rawOnly ?? []).map(layout.nameOf).filter(name => name !== null);
  const holds = `${folderName} holds ${formatNamesTogether([alone ? paths[0] : formatCountOf(paths.length, what), ...others])}.`;
  const question = `${holds} ${joins && others.length === 0 ? 'Open all of them, or one?' : 'Which one should open?'}${
    raw.length === 0 ? '' : ` ${formatNamesTogether(raw)} ${raw.length === 1 ? 'has' : 'have'} only raw droplets and ${raw.length === 1 ? 'is' : 'are'} not among them.`}`;
  const picked = await choose({ question, options: answers.map(({ label }) => label), preferred: joins && comparable ? 0 : null, facts: look?.differ ?? [] });
  const { answer } = answers[picked] ?? { answer: { at: 0 } };
  if (answer.other !== undefined) return { chosen: [], names, name: folderName, read: null, other: answer.other };
  if (answer.all === true) return { chosen: order, names, name: folderName, read: look?.samples ?? null, other: null };
  const at = /** @type {number} */ (answer.at);
  return { chosen: [order[at]], names, name: nameWith(order[at]), read: look === null ? null : [look.samples[at]], other: null };
}
