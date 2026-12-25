/**
 * MatrixMarket datasets by their file names: which matrix goes with which
 * feature and barcode lists, in a folder on this computer or in a listing on
 * a host (a GEO series). Names only; nothing is read.
 *
 * A matrix `<prefix><word>.mtx[.gz]` takes the lists of its own prefix
 * (`GSM5008737_RNA_3P-matrix.mtx.gz` with
 * `GSM5008737_RNA_3P-features.tsv.gz`): the uploads of GEO, where every
 * sample's three files share one prefix. The word is what the producer
 * named the matrix (`matrix`, `count_matrix`, `DGE`, or any last word of
 * the name: GEO's `GSE158055_covid19_counts.mtx.gz`); kb-python's
 * `cells_x_genes.mtx` and alevin-fry's `quants_mat.mtx` name their lists
 * after themselves and are paired by the transcoder. A list may also
 * continue the matrix's whole name (`X.mtx_rows.gz` and `X.mtx_cols.gz`, the
 * Single Cell Expression Atlas's), or stand where a word of it does before a
 * shared ending (`GSM9860202_matrix_S4.mtx.gz` with
 * `GSM9860202_features_S4.tsv.gz`, `counts_day3.mtx` with `genes_day3.tsv`). When
 * its own prefix has no list of a kind, a shorter prefix ending at a
 * separator (`_`, `-`, `.`) is tried (`GSE1_RNA_matrix.mtx.gz` with
 * `GSE1_barcodes.tsv.gz`, a CITE-seq upload sharing its cells), but never
 * one that has a matrix of its own: those lists are that matrix's.
 *
 * The sci-RNA-seq3 uploads of the Cao and Shendure labs name theirs
 * otherwise (GEO GSE119945, GSE186069, GSE228590): a matrix
 * `<prefix>gene_count[.<part>].mtx.gz` -- GSE119945's is `.txt.gz`,
 * MatrixMarket by its content -- with `<prefix>cell_annotat(e|ion)[.<part>].csv.gz`,
 * a table of the cells (a header, then each cell's name and its columns),
 * and `<prefix>gene_annotat(e|ion)[.<part>].csv.gz` (`gene_id`,
 * `gene_type`, `gene_short_name`), the gene list shared by every part
 * when it names none (`CAO_MATRIX`).
 *
 * Matrices of one prefix (`x.matrix.mtx` and `x.raw.mtx`, spliced and
 * unspliced counts) are a set each, of the same lists: one dataset, which
 * opens on one of them and has the others as its layers (`datasetsOf`).
 *
 * The result names, for every matrix, its lists or what is wrong: a list
 * missing (with the names that would have been taken), or two lists where
 * one was expected (`features.tsv.gz` and `genes.tsv.gz` beside one
 * matrix; a matrix both compressed and not). A list may serve several
 * matrices (`shared`).
 *
 * @module data/matrix-market-files
 */

import { compareCodePoints, layerRank } from './data-mapping.js';

/** The compressions a list or matrix may carry, the one GEO uses first. */
const COMPRESSIONS = Object.freeze(['.gz', '', '.bz2', '.xz']);

/** Feature and barcode list names after the prefix, in order of preference. */
const FEATURE_LISTS = Object.freeze(['features.tsv', 'genes.tsv', 'features.txt', 'genes.txt', 'all_genes.csv', 'gene.tsv',
  'features.csv', 'genes.csv', ...namesOf('gene_names'), ...namesOf('var_names')]);
const CELL_LISTS = Object.freeze(['barcodes.tsv', 'barcodes.txt', 'cell_metadata.csv', 'cell.tsv',
  'barcodes.csv', ...namesOf('cells'), ...namesOf('cell_names'), ...namesOf('obs_names')]);
/** What a list adds to its matrix's own name (`X.mtx_rows.gz`): the matrix's rows are the features. */
const FEATURE_ENDINGS = Object.freeze(['_rows']);
const CELL_ENDINGS = Object.freeze(['_cols']);

/** A list's name as a text file. */
function namesOf(word) {
  return ['tsv', 'txt', 'csv'].map(ending => `${word}.${ending}`);
}

/**
 * A matrix's name: its prefix, then its word (the known words first, so
 * `…_count_matrix` keeps `count_matrix`; else its last word), then `.mtx`.
 */
const MATRIX_NAME = /^(.*?)(count_matrix|matrix|DGE|[^_.\-]+)\.mtx(\.gz|\.bz2|\.xz)?$/i;
/** The words of a matrix's name. */
const NAME_WORD = /count_matrix|[^_.\-]+/gi;
/** Matrices whose producer names their lists after them (`transcode/matrix-market.js` pairs them). */
const SELF_NAMED = /^(cells_x_genes|quants_mat)\.mtx(\.gz|\.bz2|\.xz)?$/i;
const SEPARATOR = /[_.-]/;
/** A sci-RNA-seq3 matrix: its prefix, its part (`.run_13`, or none), then `.mtx` or `.txt`. */
const CAO_MATRIX = /^(.*?)gene_count(\.[^.]+)?\.(mtx|txt)(\.gz|\.bz2|\.xz)?$/i;
/** A sci-RNA-seq3 table: its prefix, `cell` or `gene`, its part. */
const CAO_LIST = /^(.*?)(cell|gene)_annotat(?:e|ion)(\.[^.]+)?\.(csv|tsv)(\.gz|\.bz2|\.xz)?$/i;

/** The folder and file name of one path. */
function splitPath(path) {
  const text = String(path).replace(/\\/g, '/');
  const slash = text.lastIndexOf('/');
  return slash < 0 ? { folder: '', name: text } : { folder: text.slice(0, slash + 1), name: text.slice(slash + 1) };
}

/**
 * `prefix` and every shorter prefix of it that ends at a separator, longest
 * first, down to the empty prefix.
 */
export function prefixesOf(prefix) {
  const found = [prefix];
  for (let index = prefix.length - 2; index >= 0; index--) {
    if (SEPARATOR.test(prefix[index])) found.push(prefix.slice(0, index + 1));
  }
  if (prefix !== '') found.push('');
  return found;
}

/**
 * What stands before and after each word of a matrix's name but the last (`MATRIX_NAME` takes that), the last of
 * them first: `gsm1_matrix_s4.mtx` is `gsm1_` … `_s4`, then nothing … `_matrix_s4`.
 *
 * @param {string} bare - Without its compression
 * @returns {Array<{start: string, ending: string}>}
 */
function placesOfWords(bare) {
  const stem = bare.replace(/\.mtx$/i, '');
  return [...stem.matchAll(NAME_WORD)].slice(0, -1).reverse()
    .map(({ 0: word, index }) => ({ start: stem.slice(0, index), ending: stem.slice(index + word.length) }));
}

/**
 * The matrix sets of a list of paths.
 *
 * @param {Iterable<string>} paths - File paths (or bare names of one listing)
 * @returns {{sets: Array<{matrix: string, prefix: string, features: string, cells: string,
 *   shared: {features: string[], cells: string[]}}>,
 *   problems: Array<{matrix: string, prefix: string, reason: string, missing: string[], ambiguous: string[], message: string, beside?: string}>}}
 *   `sets`, complete; `problems`, a matrix that cannot be opened and why (`reason`: the word its refusal has,
 *   `refusals-in-brief.js`; `beside`: the matrix whose lists it may share, `datasetsOf`).
 *   Both in the order of the matrices' paths.
 */
export function matrixMarketFileSets(paths) {
  const byFolder = new Map();
  for (const path of paths) {
    const { folder, name } = splitPath(path);
    if (!byFolder.has(folder)) byFolder.set(folder, new Map());
    byFolder.get(folder).set(name.toLowerCase(), name);
  }
  const sets = [];
  const problems = [];
  for (const [folder, names] of byFolder) {
    // The sci-RNA-seq3 matrices with both their tables beside them, and a
    // `.txt` one without them (which no other rule takes) refused by name.
    const cao = caoSets(folder, names);
    sets.push(...cao.sets);
    problems.push(...cao.problems);
    const taken = new Set([...cao.sets, ...cao.problems].map(set => set.matrix.slice(folder.length)));
    // Every matrix of this folder, by its prefix (lower case).
    const matrices = new Map();
    for (const name of names.values()) {
      const match = MATRIX_NAME.exec(name);
      if (match === null || SELF_NAMED.test(name) || taken.has(name)) continue;
      const key = match[1].toLowerCase();
      if (!matrices.has(key)) matrices.set(key, []);
      matrices.get(key).push(name);
    }
    const listed = wanted => wanted.flatMap(want => {
      const compression = COMPRESSIONS.find(ending => names.has(`${want}${ending}`));
      return compression === undefined ? [] : [names.get(`${want}${compression}`)];
    });
    // One matrix kept both compressed and not is one twice; matrices of other words are sets of their own.
    const each = [...matrices].sort(([a], [b]) => a.localeCompare(b, 'en')).flatMap(([key, own]) => {
      const byName = new Map();
      for (const name of own) {
        const bare = name.toLowerCase().replace(/\.(gz|bz2|xz)$/, '');
        byName.set(bare, [...(byName.get(bare) ?? []), name]);
      }
      return [...byName].map(([bare, copies]) => ({ key, bare, own: copies }));
    });
    for (const { key, bare, own } of each) {
      let prefix = MATRIX_NAME.exec(own[0])[1];
      const matrixPath = `${folder}${own[0]}`;
      if (own.length > 1) {
        problems.push(problem(matrixPath, prefix, 'several-matrices', [], own.map(name => `${folder}${name}`),
          `${own.join(' and ')} are two matrices of one sample. Open the folder that holds only the one you mean, with its feature and barcode files.`));
        continue;
      }
      const places = placesOfWords(bare);
      const resolve = (kinds, endings) => {
        const continued = listed(endings.map(word => `${bare}${word}`));
        if (continued.length > 0) return { found: continued, at: '' };
        for (const candidate of prefixesOf(key)) {
          // A shorter prefix with a matrix of its own keeps its lists.
          if (candidate !== key && matrices.has(candidate)) return { found: [], at: candidate };
          const found = listed(kinds.map(kind => `${candidate}${kind}`));
          if (found.length > 0) return { found, at: candidate };
          // Before a shorter prefix: the names that end as this matrix's does.
          for (const { start, ending } of candidate === key ? places : []) {
            const alike = listed(kinds.map(kind => `${start}${kind.replace(/(?=\.[a-z]+$)/, () => ending)}`));
            if (alike.length > 0) return { found: alike, at: start, start };
          }
        }
        return { found: [], at: key };
      };
      const features = resolve(FEATURE_LISTS, FEATURE_ENDINGS);
      const cells = resolve(CELL_LISTS, CELL_ENDINGS);
      const missing = [];
      if (features.found.length === 0) missing.push(`${prefix}features.tsv.gz (or ${prefix}genes.tsv.gz)`);
      if (cells.found.length === 0) missing.push(`${prefix}barcodes.tsv.gz`);
      if (missing.length > 0) {
        // Both its lists are those of a matrix of a shorter prefix, if it has any.
        const owner = missing.length === 2 && features.at === cells.at && features.at !== key ? matrices.get(features.at)?.[0] ?? null : null;
        problems.push({
          ...problem(matrixPath, prefix, lacking(features.found.length > 0, cells.found.length > 0), missing, [],
            `${own[0]} has no ${missing.join(' and no ')} beside it, so its ${missing.length === 2 ? 'rows and columns are' : features.found.length === 0 ? 'features are' : 'cells are'} not named. ` +
            `${missing.length === 2 ? 'If they are here under other names, rename them to these; else download them' : 'If it is here under another name, rename it to this; else download it'} ` +
            `from where the matrix came from, beside the matrix. Then open the folder with Open… › Folder….`),
          ...(owner === null ? {} : { beside: `${folder}${owner}` }),
        });
        continue;
      }
      // Two feature lists of different kinds (features and genes) at one
      // prefix: which names the rows cannot be told from the names.
      const featureKinds = features.found.filter(name => /^(features|genes)\.(tsv|txt)/i.test(name.slice(features.at.length)));
      if (featureKinds.length > 1) {
        problems.push(problem(matrixPath, prefix, 'several-lists', [], featureKinds.map(name => `${folder}${name}`),
          `${own[0]} has both ${featureKinds.join(' and ')} beside it, and either could name its rows. ` +
          'Download the matrix, its barcodes and the one feature list you mean into a folder of their own, and open it with Open… › Folder….'));
        continue;
      }
      // Of a word inside the name, what stands before it is the sample's (`GSM9860202_`).
      if (features.start) prefix = prefix.slice(0, features.start.length);
      sets.push({
        matrix: matrixPath,
        prefix,
        features: `${folder}${features.found[0]}`,
        cells: `${folder}${cells.found[0]}`,
        shared: { features: [], cells: [] },
      });
    }
  }
  // A list taken by several matrices is shared; each set says with which.
  for (const kind of ['features', 'cells']) {
    const users = new Map();
    for (const set of sets) {
      if (!users.has(set[kind])) users.set(set[kind], []);
      users.get(set[kind]).push(set.matrix);
    }
    for (const set of sets) set.shared[kind] = users.get(set[kind]).filter(matrix => matrix !== set.matrix);
  }
  const order = (a, b) => a.matrix.localeCompare(b.matrix, 'en');
  return { sets: sets.sort(order), problems: problems.sort(order) };
}

function problem(matrix, prefix, reason, missing, ambiguous, message) {
  return { matrix, prefix, reason, missing, ambiguous, message };
}

/** The reason of a matrix without one of its lists, or both. */
const lacking = (features, cells) => (!features && !cells ? 'no-lists' : features ? 'no-cell-list' : 'no-gene-list');

/**
 * The sci-RNA-seq3 sets of one folder (`CAO_MATRIX`): each matrix with
 * the cells' table of its part and the genes' table of its part, else the
 * one without a part. A `.mtx` matrix lacking either is left to the
 * general rule; a `.txt` one, which only this rule makes a matrix, is a
 * problem naming the tables it lacks.
 *
 * @param {string} folder
 * @param {Map<string, string>} names - Lower-case name to name
 * @returns {{sets: Array<Object>, problems: Array<Object>}}
 */
function caoSets(folder, names) {
  const found = [];
  const problems = [];
  const lists = [];
  for (const name of names.values()) {
    const match = CAO_LIST.exec(name);
    if (match !== null) {
      lists.push({ name, prefix: match[1].toLowerCase(), kind: match[2].toLowerCase(), part: (match[3] ?? '').toLowerCase() });
    }
  }
  for (const name of names.values()) {
    const match = CAO_MATRIX.exec(name);
    if (match === null) continue;
    const prefix = match[1];
    const part = (match[2] ?? '').toLowerCase();
    const listOf = kind => {
      const own = lists.filter(list => list.kind === kind && list.prefix === prefix.toLowerCase());
      return (own.find(list => list.part === part) ?? (part === '' ? null : own.find(list => list.part === ''))) ?? null;
    };
    const cells = listOf('cell');
    const features = listOf('gene');
    if (cells === null || features === null) {
      if (match[3].toLowerCase() !== 'txt') continue;
      const missing = [
        ...(features === null ? [`${prefix}gene_annotate${match[2] ?? ''}.csv.gz`] : []),
        ...(cells === null ? [`${prefix}cell_annotate${match[2] ?? ''}.csv.gz`] : []),
      ];
      problems.push(problem(`${folder}${name}`, prefix, lacking(features !== null, cells !== null), missing, [],
        `${name} has no ${missing.join(' and no ')} beside it, so its ${missing.length === 2 ? 'rows and columns are' : features === null ? 'features are' : 'cells are'} not named. ` +
        `Download the missing file${missing.length === 2 ? 's' : ''} from where the matrix came from, put ${missing.length === 2 ? 'them' : 'it'} beside the matrix, and open the folder with Open… › Folder….`));
      continue;
    }
    found.push({
      matrix: `${folder}${name}`,
      prefix: `${prefix}${match[2] === undefined ? '' : `${match[2].slice(1)}_`}`,
      features: `${folder}${features.name}`,
      cells: `${folder}${cells.name}`,
      shared: { features: [], cells: [] },
    });
  }
  return { sets: found, problems };
}

/** A matrix its producer calls one: what a folder's other matrices are beside. */
const NAMED_MATRIX = /(^|[._-])(matrix|cells_x_genes|quants_mat|count_matrix|DGE|gene_count)\.(mtx|txt)(\.gz|\.bz2|\.xz)?$/i;

/**
 * How likely a set is the one meant, least first: named as a matrix, its
 * lists beside it, filtered to cells, STARsolo's `Gene` counts, not raw.
 * kb-python's `counts_unfiltered` is its raw matrix.
 *
 * @param {{matrix: string, features: string|null, cells: string|null}} set
 * @returns {number}
 */
export function standingOf(set) {
  let value = 0;
  if (NAMED_MATRIX.test(splitPath(set.matrix).name)) value -= 8;
  if (set.features !== null && set.cells !== null) value -= 16;
  if (/(?<!un)filtered/i.test(set.matrix)) value -= 4;
  if (/\/Gene\//.test(`/${set.matrix}`)) value -= 2;
  if (/raw|unfiltered/i.test(set.matrix)) value += 1;
  return value;
}

/**
 * What tells each of several files of one folder from the others: its name
 * without its ending, and without the words all of them begin or end with
 * (`raw` of `x.raw.mtx` beside `x.matrix.mtx`). A name that is all shared
 * beginning (`cells_x_genes.mtx` beside `cells_x_genes.mature.mtx`) is kept
 * whole.
 *
 * @param {ReadonlyArray<string>} paths - Two or more, of different names
 * @returns {string[]}
 */
function wordsApart(paths) {
  const stems = paths.map(path => splitPath(path).name.replace(/\.(mtx|txt)(\.gz|\.bz2|\.xz)?$/i, ''));
  const words = stems.map(stem => [...stem.matchAll(/[^_.\-]+/g)].map(({ 0: word, index }) => ({ word, start: index, end: index + word.length })));
  const fewest = Math.min(...words.map(list => list.length));
  const alike = at => words.every(list => list.at(at)?.word.toLowerCase() === words[0].at(at)?.word.toLowerCase());
  let before = 0;
  while (before < fewest && alike(before)) before++;
  let after = 0;
  while (before + after + 1 < fewest && alike(-1 - after)) after++;
  return stems.map((stem, i) => {
    const own = words[i].slice(before, words[i].length - after);
    return own.length === 0 ? stem : stem.slice(own[0].start, own[own.length - 1].end);
  });
}

/**
 * The datasets of a list of sets: the matrices that take the same two lists
 * hold the same cells and genes (raw and normalized values, spliced and
 * unspliced counts), so they are one dataset. A matrix with no list of its
 * own beside one that has them (`beside`: STARsolo's
 * `UniqueAndMult-EM.mtx` beside its `matrix.mtx`, `x_norm_counts.mtx`
 * beside `x_counts.mtx`) may be of the same cells and genes too: its size
 * tells, which whoever reads it asks (`transcode/matrix-market.js`).
 *
 * `matrices` are the dataset's, the one it opens on first: by its name
 * (`layerRank`), then the one its folder means (`standingOf`). Each is
 * named by what tells its file's name apart, which is what its layer is
 * called.
 *
 * @template {{matrix: string, features: string|null, cells: string|null}} T
 * @param {ReadonlyArray<T>} sets - With both their lists
 * @param {ReadonlyArray<{matrix: string, beside?: string}>} [others] - Matrices without
 * @returns {Array<T & {matrices: Array<{name: string, matrix: string}>}>} Each the set of its first matrix with lists,
 *   in the order of `sets`
 */
export function datasetsOf(sets, others = []) {
  const byLists = new Map();
  for (const set of sets) {
    const key = JSON.stringify([set.features, set.cells]);
    if (!byLists.has(key)) byLists.set(key, []);
    byLists.get(key).push(set);
  }
  return [...byLists.values()].map(alike => {
    const paths = new Set(alike.map(set => set.matrix));
    const all = [...alike, ...others.filter(({ beside }) => beside !== undefined && paths.has(beside))];
    const names = all.length === 1 ? [''] : wordsApart(all.map(set => set.matrix));
    const inOrder = all
      .map((set, i) => ({ set, name: names[i], rank: layerRank(names[i]), standing: standingOf({ features: null, cells: null, matrix: set.matrix }) }))
      .sort((a, b) => a.rank - b.rank || a.standing - b.standing || compareCodePoints(a.name, b.name));
    const first = inOrder.find(({ set }) => paths.has(set.matrix)).set;
    return { ...first, matrices: inOrder.map(({ set, name }) => ({ name, matrix: set.matrix })) };
  });
}

/** Whether a name is a MatrixMarket matrix this module groups. */
export function isMatrixMarketMatrix(name) {
  const leaf = splitPath(name).name;
  return (MATRIX_NAME.test(leaf) && !SELF_NAMED.test(leaf)) || CAO_MATRIX.test(leaf);
}

/** A table that may be one of the cells, and the ending it is told by. */
const TABLE_ENDING = /\.(csv|tsv)(\.gz|\.bz2|\.xz)?$/i;
/** A list by its bare name or after a sample's: no table of the cells, whether a matrix takes it or not. */
const PLAIN_LIST = /(^|[_.-])(features|genes|barcodes)\.tsv/i;
/** A word that says what a file holds, and names no sample (`cell_metadata.csv` beside `cell_line_A_matrix.mtx`). */
const KIND_WORD = /^(cells?|barcodes?|obs|meta|metadata|annotations?|matrix|counts?)$/;

/** What a matrix's file name ends with. */
const MATRIX_ENDING = /\.(mtx|txt)(\.gz|\.bz2|\.xz)?$/i;

/** The words of a name or a path, in lower case. */
const wordsOf = text => text.toLowerCase().split(/[\s/_.-]+/).filter(word => word !== '');

/** The folders a file in `folder` is in, its own first, the listing's own (`''`) last. */
function foldersOf(folder) {
  const parts = folder.split('/').slice(0, -1);
  return Array.from({ length: parts.length + 1 }, (_, up) => parts.slice(0, parts.length - up).map(part => `${part}/`).join(''));
}

/** The runs of words that begin `words` (`atEnd`: that end it), the longest first, but those that name nothing (`KIND_WORD`). */
function runsOf(words, atEnd = false) {
  const runs = [];
  for (let length = words.length; length > 0; length--) {
    const run = atEnd ? words.slice(-length) : words.slice(0, length);
    if (run.some(word => !KIND_WORD.test(word))) runs.push({ length, key: run.join(' ') });
  }
  return runs;
}

/**
 * The cell tables each MatrixMarket matrix of a listing is joined with: the
 * one rule for a folder on this computer and for a listing on a host. A
 * table is of the matrices nearest to it, by its place and then by its name:
 *
 * - by its place, those in or below the deepest folder that holds the table
 *   and any matrix: of two Cell Ranger runs side by side, `S1/outs/analysis/`
 *   is of `S1/outs/`;
 * - of those, by its name, those it shares the most first words with, from
 *   that folder on: `GSE9_stim_metadata.csv` is of `GSE9_stim_matrix.mtx`
 *   and not of `GSE9_ctrl_matrix.mtx`, `S1_metadata.csv` of
 *   `S1/matrix.mtx`; then those it shares the most last words with, as a
 *   list may stand before a shared ending (`metadata_day3.csv` with
 *   `counts_day3.mtx`).
 *
 * A table that names none of them is of them all (one `metadata.csv` above
 * several samples), as one that names what they share is
 * (`GSE9_metadata.csv`): its rows find their cells by name.
 *
 * One pass over the paths; each folder's matrices are indexed by their words
 * when a first table asks.
 *
 * @param {Iterable<string>} paths
 * @param {ReadonlySet<string>} lists - The files that are some matrix's lists
 * @returns {Map<string, string[]>} By each matrix, in the paths' order
 */
export function cellTablesByMatrix(paths, lists) {
  const found = new Map();
  /** @type {Map<string, Array<{path: string, folder: string, words: string[]}>>} */
  const below = new Map();
  const tables = [];
  for (const path of paths) {
    const { folder, name } = splitPath(path);
    if (isMatrixMarketMatrix(name) || SELF_NAMED.test(name)) {
      found.set(path, []);
      const matrix = { path, folder, words: wordsOf(name.replace(MATRIX_ENDING, '')) };
      for (const above of foldersOf(folder)) {
        if (!below.has(above)) below.set(above, []);
        below.get(above).push(matrix);
      }
    } else if (TABLE_ENDING.test(name) && !PLAIN_LIST.test(name) && !lists.has(path)) {
      tables.push({ path, folder, name: name.replace(TABLE_ENDING, '') });
    }
  }
  // The matrices of a group by each run of words, kept while the tables are gone through.
  const indexes = { first: new Map(), last: new Map() };
  const nearest = (group, side, asked, runsOfMatrix) => {
    if (group.length < 2) return group;
    let index = indexes[side].get(group);
    if (index === undefined) {
      index = new Map();
      for (const matrix of group) {
        for (const key of new Set(runsOfMatrix(matrix).map(run => run.key))) {
          if (!index.has(key)) index.set(key, []);
          index.get(key).push(matrix);
        }
      }
      indexes[side].set(group, index);
    }
    const shared = asked.filter(run => index.has(run.key)).sort((a, b) => b.length - a.length)[0];
    return shared === undefined ? group : index.get(shared.key);
  };
  for (const table of tables) {
    const place = foldersOf(table.folder).find(folder => below.has(folder));
    if (place === undefined) continue;
    const named = wordsOf(table.name);
    // A table's first words: from the shared folder on, or its own name's.
    const first = [...runsOf([...wordsOf(table.folder.slice(place.length)), ...named]), ...runsOf(named)];
    const byFirst = nearest(below.get(place), 'first', first, matrix => {
      // A matrix's: from each of the folders it stands in below the shared one, and its own name's.
      const folders = matrix.folder.slice(place.length).split('/').filter(part => part !== '');
      return Array.from({ length: folders.length + 1 }, (_, from) => (
        runsOf([...folders.slice(from).flatMap(wordsOf), ...matrix.words])
      )).flat();
    });
    for (const matrix of nearest(byFirst, 'last', runsOf(named, true), ({ words }) => runsOf(words, true))) {
      found.get(matrix.path).push(table.path);
    }
  }
  return found;
}

/**
 * Which of several matrices a text names, by the words of their paths: the
 * matrix that has the text's words in a row (`S1` names `S1/matrix.mtx` and
 * not `S10/matrix.mtx`; `ctrl_2`, `GSM2_ctrl_2_matrix.mtx`), and of several,
 * the one a whole folder or file name of which they are (`ctrl` beside
 * `ctrl_2`). A text that names two of them names none, and neither does a
 * number, which may be a cluster's or an age, but of what is a sample by its
 * own name (`numbers`), and then only a number that is the whole name of a
 * folder or a file (`1`, of `1/` or `01/`).
 *
 * @param {ReadonlyArray<string>} matrices - Their paths, of one listing
 * @returns {{named: (text: string, options?: {numbers?: boolean}) => {at: number, words: number}|null, namedWithin: (text: string) => number|null}}
 *   `named`: the matrix, by its place among them, that the whole of a text names, and by how many words;
 *   `namedWithin`: the one a word of the text names
 */
export function matrixNaming(matrices) {
  const [whole, within, numbered] = [new Map(), new Map(), new Map()];
  const isNumber = word => /^\d+$/.test(word);
  const numberOf = words => words.map(Number).join(' ');
  const put = (index, key, at) => {
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(at);
  };
  const add = (index, words, at) => {
    if (!words.every(word => KIND_WORD.test(word) || isNumber(word))) put(index, words.join(' '), at);
    else if (index === whole && words.length > 0 && words.every(isNumber)) put(numbered, numberOf(words), at);
  };
  matrices.forEach((path, at) => {
    const { folder, name } = splitPath(path);
    const parts = [...folder.split('/'), name.replace(MATRIX_ENDING, '')].map(wordsOf);
    for (const words of parts) add(whole, words.slice(0, words.findLastIndex(word => !KIND_WORD.test(word)) + 1), at);
    const words = parts.flat();
    for (let start = 0; start < words.length; start++) {
      for (let end = start + 1; end <= words.length; end++) add(within, words.slice(start, end), at);
    }
  });
  const named = (text, { numbers = false } = {}) => {
    const words = wordsOf(text);
    const key = words.join(' ');
    const found = whole.get(key) ?? within.get(key) ?? (numbers ? numbered.get(numberOf(words)) : undefined);
    return found?.size === 1 ? { at: [...found][0], words: words.length } : null;
  };
  return {
    named,
    namedWithin: text => wordsOf(text).map(word => named(word)).find(found => found !== null)?.at ?? null,
  };
}
