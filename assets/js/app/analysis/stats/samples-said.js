/**
 * @fileoverview What a result of the Samples analysis (`samples-run.js`)
 * says: which map is shown first, its rows by how much they explain, what
 * separates the samples, in words, and its tables. The panel, its figure,
 * the CSV and an agent read it here, so they cannot disagree.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/samples-said
 */

import { toCSVCell } from '../operations/csv-export.js';
import { countNoun, formatCount, formatCountOf, formatNames, formatPercent } from '../../../utils/format-units.js';
import { firstSentence } from '../../../utils/sentences.js';
import { refusalSentence } from '../shared/run-refusals.js';
import { describeSamplesUnread, samplesCounted, samplesText } from '../shared/gene-sample-cells.js';
import { SHARES_SUM, priorCountWords, sharesSumWords } from './composition-words.js';
import { tooFewWords } from './sample-design-words.js';
import { LEAST_MOLECULES, MAP_COMPONENTS } from './sample-map.js';
import { toldByChance } from './share-explained.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { finiteOrNull } from '../../utils/number-utils.js';

/** @typedef {import('./samples-run.js').SamplesMap} SamplesMap */
/** @typedef {Exclude<Awaited<ReturnType<typeof import('./samples-run.js').mapSamples>>, null>} SamplesResult */

/** What the two rows are called that are no field of the cells. */
const MOLECULES = 'Molecules';
const CELLS = 'Cells';

/** A field explains a component when it tells more than half of it: past it, no other one does as much of the rest. */
const EXPLAINS = 0.5;
/**
 * And when a field that says nothing would tell as much of one of the first
 * components, of all the rows tried, in fewer studies than this: of a handful
 * of samples some field tells most of anything.
 */
const BY_CHANCE = 0.05;
/** Two fields of which one tells this much of the other can hardly be told apart in one model. */
const GO_TOGETHER = 0.9;

/**
 * A row of what may explain a map: a field of the samples, or how much of
 * them there is.
 *
 * @typedef {Object} Row
 * @property {string} name
 * @property {string} title - With the fields that say the same
 * @property {import('./samples-run.js').SamplesField|null} field - Null: the molecules, or the cells
 * @property {number} at - Its place in the map's tables
 * @property {number[]} told - By component (NaN: it can tell nothing)
 * @property {boolean[]} sure - By component: more than half, and more than chance would tell (`BY_CHANCE`)
 */

/** The maps drawn, and those that could not be. @param {SamplesResult} full */
export const mapsDrawn = full => full.maps.filter(({ refusal }) => refusal === null);

/**
 * The map shown: the one named, else the cell type of most cells, which says
 * most surely how the samples lie.
 *
 * @param {SamplesResult} full
 * @param {string|null} name
 * @returns {SamplesMap}
 */
export function mapShown(full, name) {
  const drawn = mapsDrawn(full);
  const cellsOf = ({ cells }) => cells.reduce((sum, count) => sum + count, 0);
  const ofExpression = drawn.filter(({ of }) => of === 'expression');
  return drawn.find(map => map.name === name)
    ?? (ofExpression.length === 0 ? drawn[0] : ofExpression.reduce((most, map) => (cellsOf(map) > cellsOf(most) ? map : most)));
}

/**
 * What may explain a map, the field that tells most of it first; the
 * molecules and the cells last, whatever they tell.
 *
 * @param {SamplesResult} full
 * @param {SamplesMap} map
 * @returns {Row[]}
 */
export function rowsOf(full, { told, count, molecules, share, samples }) {
  const depth = [...(molecules === null ? [] : [MOLECULES]), CELLS];
  const tried = (full.fields.length + depth.length) * Math.min(MAP_COMPONENTS, count);
  const row = (name, at, field) => {
    const tells = Array.from({ length: count }, (_, c) => told[at * count + c]);
    const held = field === null ? null : Array.from(samples, sample => valueOf(field, sample)).filter(value => value !== null);
    const parameters = held === null || field.categories === null ? 2 : new Set(held).size;
    return {
      name, title: field === null || field.same.length === 0 ? name : `${name} (the same: ${field.same.join(', ')})`, field, at, told: tells,
      sure: tells.map(share => share > EXPLAINS && toldByChance(share, held === null ? samples.length : held.length, parameters) * tried < BY_CHANCE),
    };
  };
  const inAll = ({ told: of }) => of.reduce((sum, value, c) => sum + (Number.isFinite(value) ? value * share[c] : 0), 0);
  const fields = full.fields.map((field, at) => row(field.name, at, field));
  return [...fields.sort((a, b) => inAll(b) - inAll(a) || a.at - b.at), ...depth.map((name, at) => row(name, full.fields.length + at, null))];
}

/**
 * What explains the first two components: of the rows that surely tell more
 * than half of one, the one that tells most.
 *
 * @param {Row[]} rows
 * @returns {Array<{row: Row, component: number, told: number}>} Each row once, at the component it tells most of
 */
export function explainers(rows) {
  const found = [];
  for (let c = 0; c < Math.min(MAP_COMPONENTS, rows[0]?.told.length ?? 0); c++) {
    // A field before the depth that says as much: it is what can be adjusted for.
    const best = rows.reduce((most, row) => (row.sure[c] && (most === null || row.told[c] > most.told[c]) ? row : most), /** @type {Row|null} */ (null));
    if (best !== null && !found.some(({ row }) => row === best)) found.push({ row: best, component: c, told: best.told[c] });
  }
  return found;
}

/** The row that would explain most of one of the first components, were there samples enough to say so; null: none would. */
function wouldExplain(rows) {
  const most = Array.from({ length: Math.min(MAP_COMPONENTS, rows[0]?.told.length ?? 0) }, (_, component) => rows.map(row => ({ row, component, told: row.told[component] }))).flat()
    .filter(({ told }) => told > EXPLAINS).sort((a, b) => b.told - a.told || a.component - b.component);
  return most[0] ?? null;
}

/** The pairs of which one says nearly all of the other, a field in each: the molecules and the cells go together in any study. */
export function goTogether(rows, { alike }) {
  const size = Math.round(Math.sqrt(alike.length));
  return rows.flatMap((one, at) => rows.slice(at + 1).flatMap(other => {
    const share = alike[one.at * size + other.at];
    return share >= GO_TOGETHER && (one.field !== null || other.field !== null) ? [{ one, other, share }] : [];
  }));
}

/** A map's samples, of those with enough open cells (`shared/gene-sample-cells.js` `SamplesRead`). @param {SamplesMap} map */
const samplesOfMap = ({ samples, unread }) => ({ used: samples.length, of: samples.length + unread.length, unread, at: null });

/** The samples a map is without because genes were read for too few of their cells, a sentence; null where it has every one. */
const unreadOfMap = (full, map, listed) => (map.unread.length === 0 ? null : describeSamplesUnread([samplesOfMap(map)], {
  groups: full.summary.types === null ? [] : [map.name], field: full.samples.field, least: full.summary.minCellsPerSample, sample: full.summary.expression.geneSample, listed,
}));

const nameOf = (full, map, place) => full.samples.names[map.samples[place]];
/** The samples far from the rest, by name. */
export const farSamples = (full, map) => Array.from(map.far, place => nameOf(full, map, place));

/** The samples far from the rest on maps other than `map`, each with those maps' names. */
function farElsewhere(full, map) {
  const on = new Map();
  for (const other of mapsDrawn(full)) {
    if (other.name === map.name) continue;
    for (const sample of farSamples(full, other)) on.set(sample, [...(on.get(sample) ?? []), other.name]);
  }
  return on;
}

/**
 * The first components of the map of the shares that are one cell type's:
 * where that type alone changes, its log-ratio moves by one part and every
 * other's by as much between them the other way. A component is that type's
 * when more than half of it points there, and more than chance would (of a
 * few types, some one is near any direction).
 */
function componentsOfOneType(full, map) {
  if (map.of !== 'shares') return [];
  const [types, components] = [map.rows.length, Math.min(MAP_COMPONENTS, map.count)];
  return Array.from({ length: components }, (_, component) => {
    const weights = Array.from(map.rows, (type, at) => ({ name: full.types[type], weight: map.weights[at * map.count + component] ** 2 }));
    const most = weights.reduce((a, b) => (b.weight > a.weight ? b : a));
    const alone = Math.min(1, (most.weight / weights.reduce((sum, { weight }) => sum + weight, 0)) * (types / (types - 1)));
    return { component, name: most.name, sure: alone > EXPLAINS && toldByChance(alone, types, 2) * types * components < BY_CHANCE };
  }).filter(({ sure }) => sure);
}

/**
 * What the result line says, in words of a known length: how many samples,
 * and whether something explains them. Of a map without some of its samples
 * only how many: what explains it is of fewer than were asked for.
 */
export function lineOf(full, map, rows) {
  const [first] = explainers(rows);
  const samples = samplesText([samplesOfMap(map)]);
  if (map.unread.length > 0) return samples;
  if (first === undefined) return `${samples} · ${wouldExplain(rows) === null ? 'unexplained' : 'too few to say why'}`;
  return `${samples} · ${first.row.field === null ? 'depth' : 'a field'} explains ${formatPercent(first.told * 100, 0)}`;
}

const NOT_THEIRS = Object.freeze({ differs: ['differs within a sample', 'differ within a sample'], same: ['is the same in all of them', 'are the same in all of them'], many: ['has too many categories', 'have too many categories'] });

/** Why a map could not be drawn, in a few words. @param {SamplesMap} map */
export const whyNone = ({ refusal }) => firstSentence(refusalSentence(refusal.code, refusal.facts)).replace(/\.$/, '');

/** The cell types without a map, by why: `Too few samples: DC1; Too few counts for a map: ILCP and pDC`. */
function withoutMap(full) {
  const byWhy = new Map();
  for (const map of full.maps) if (map.refusal !== null) byWhy.set(whyNone(map), [...(byWhy.get(whyNone(map)) ?? []), map.name]);
  return [...byWhy].map(([why, names]) => `${why}: ${formatNames(names)}`).join('. ');
}

/**
 * What the result says beside its line, each a label and a sentence, with a
 * tone where it is a caution.
 *
 * @param {SamplesResult} full
 * @param {SamplesMap} map
 * @param {Row[]} rows
 * @param {(names: string[]) => string} [listed] - How the samples not read are named: the first few, or every one
 * @returns {Array<{label: string, value: string, tone: 'warning'|null}>}
 */
export function factsOf(full, map, rows, listed = undefined) {
  const facts = [];
  const say = (label, value, tone = null) => facts.push({ label, value, tone });
  const { summary, samples } = full;
  const unread = unreadOfMap(full, map, listed);
  if (unread !== null) say('Not read', `${unread} The map is without them.`, 'warning');
  const found = explainers(rows);
  for (const { row, component, told } of found) {
    const much = `Explains ${formatPercent(told * 100, 0)} of component ${component + 1}, which is ${formatPercent(map.share[component] * 100, 0)} of how the samples differ`;
    if (row.field !== null) say(row.name, `${much}.`);
    else say(row.name, `${much}: what separates the samples is in part how many ${row.name === MOLECULES ? 'molecules' : 'cells'} were measured of each, not what they are.`, 'warning');
  }
  if (found.some(({ row }) => row.field !== null)) say('What to do', 'If it is not what you compare, take it out: Adjust for it, in Differential expression.');
  const would = found.length === 0 ? wouldExplain(rows) : null;
  if (would !== null) {
    say('Too few to say', `${would.row.name} tells ${formatPercent(would.told * 100, 0)} of component ${would.component + 1}, but of ${formatCountOf(map.samples.length, 'sample')} and ${formatCountOf(rows.length, 'row')} tried, one tells as much by chance in more than 1 study of 20.`);
  } else if (found.length === 0) say('No explanation', 'No field of the samples tells more than half of either of the first two components: what separates them is not in these fields, or is each sample\'s own.');
  for (const { component, name } of componentsOfOneType(full, map)) {
    say(SHARES_SUM, `Component ${component + 1} is mostly ${name}. ${sharesSumWords([{ name, rises: true }])}`);
  }
  const far = farSamples(full, map);
  if (far.length > 0) say('Far from the rest', `${formatNames(far)}: more than 5 standard deviations (by the median distance) from the middle of the samples on one of the first two components. Look at ${far.length === 1 ? 'it' : 'them'} before a comparison; nothing is left out.`, 'warning');
  const elsewhere = [...farElsewhere(full, map)];
  if (elsewhere.length > 0) say('Far on other maps', `${elsewhere.map(([sample, maps]) => `${sample} (${formatNames(maps)})`).join(', ')}. Choose the map to look at it there.`);
  const pairs = goTogether(rows, map);
  if (pairs.length > 0) {
    say('Go together', `${pairs.map(({ one, other, share }) => `${one.name} and ${other.name} (${formatPercent(share * 100, 0)})`).join(', ')}: a model cannot tell what the one does from what the other does.`);
  }
  const same = rows.filter(({ field }) => field !== null && field.same.length > 0);
  if (same.length > 0) say('The same', `${same.map(({ name, field }) => `${name} is also ${field?.same.join(', ')}`).join('; ')}: they part the samples alike, so each is one row.`);
  if (map.smallSamples > 0) {
    const least = `${formatCountOf(summary.minCellsPerSample, 'cell')}${map.of === 'expression' && summary.expression?.counts ? ` or ${formatCountOf(LEAST_MOLECULES, 'molecule')}` : ''}`;
    say('Left out', `${tooFewWords(`${formatCountOf(map.smallSamples, 'sample')} of ${samples.field}`, `${least}${map.of === 'shares' ? '' : ` of ${map.name}`}`)}.`);
  }
  const none = withoutMap(full);
  if (none !== '') say('Without a map', `${none}.`);
  if (summary.cellsWithoutSample > 0) say('Without a sample', `${formatCountOf(summary.cellsWithoutSample, 'cell')} of no category of ${samples.field}, left out.`);
  if (full.leftOut.length > 0) {
    const byWhy = Object.entries(NOT_THEIRS).flatMap(([why, words]) => {
      const names = full.leftOut.filter(field => field.why === why).map(({ name }) => name);
      return names.length === 0 ? [] : [`${formatCount(names.length)} ${countNoun(names.length, ...words)} (${formatNames(names)})`];
    });
    say('Fields not of samples', `${byWhy.join('; ')}.`);
  }
  return facts;
}

/** How a map was made, in one sentence. */
export function methodOf(full, map) {
  const { summary: { expression, minCellsPerSample } } = full;
  if (map.of === 'shares') {
    return `Principal components of the samples' centered log-ratios of ${formatCountOf(map.rows.length, 'cell type')} (${priorCountWords()}), of samples with ${formatCountOf(minCellsPerSample, 'cell')} or more.`;
  }
  const values = expression?.counts
    ? `the raw counts of ${expression.matrixLabel} summed per sample, TMM factors (library sizes: ${expression.libraries === 'stored totals' ? `stored totals, ${expression.libraryField}` : 'the summed counts'}), log-CPM with a prior count of 2`
    : `each sample's mean of ${expression?.matrixLabel}`;
  const genes = map.rows.length === map.rowsKept ? `the ${formatCountOf(map.rowsKept, 'gene')} expressed enough` : `the ${formatCount(map.rows.length)} most variable of ${formatCountOf(map.rowsKept, 'gene')} expressed enough`;
  return `Principal components of the samples over ${genes}: ${values}.`;
}

/** What a sample says of a field: its category, its number, or null. */
export function valueOf({ categories, ofSamples }, sample) {
  const value = ofSamples[sample];
  if (categories === null) return finiteOrNull(value);
  return value < 0 ? null : categories[value];
}

/** What colors the dots: a row by its name, else the field that tells most of the first component, else none. */
export function colorShown(rows, name) {
  const named = rows.find(row => row.name === name);
  if (named !== undefined) return named;
  return rows.filter(({ field }) => field !== null)
    .reduce((most, row) => ((row.told[0] || 0) > (most?.told[0] || -1) ? row : most), /** @type {Row|null} */ (null));
}

/**
 * What the figure draws (`plots/types/samples-map.js`).
 *
 * @param {SamplesResult} full
 * @param {SamplesMap} map
 * @param {{rows: Row[], color: Row|null, listed: (categories: string[]) => ReadonlyArray<number>,
 *   colored: (categories: string[], colors: string[]) => string[]}} shown - `listed`: the places of the color's
 *   categories in the order the legend lists them; `colored`: their colors in it, `colors` where it is gone
 */
export function samplesFigure(full, map, { rows, color, listed, colored }) {
  const { count, scores, samples, cells, molecules, alike } = map;
  const far = new Set(map.far);
  const size = Math.round(Math.sqrt(alike.length));
  const places = Array.from(samples, (_, place) => place);
  /** The number a sample has of a row that is no field: how many, as it is. */
  const depthOf = row => (row.name === MOLECULES ? molecules : cells);
  const hoverOf = place => [
    `<b>${escapeHtml(nameOf(full, map, place))}</b>`,
    ...rows.filter(({ field }) => field !== null).slice(0, 12).map(({ name, field }) => `${escapeHtml(name)}: ${escapeHtml(String(valueOf(/** @type {import('./samples-run.js').SamplesField} */ (field), samples[place]) ?? 'no value'))}`),
    `${formatCountOf(cells[place], 'cell')}${molecules === null ? '' : `, ${formatCountOf(Math.round(molecules[place]), 'molecule')}`}`,
  ].join('<br>');
  const ofColor = color === null ? null : color.field;
  const order = (ofColor?.categories ?? null) === null ? [] : listed(ofColor.categories);
  return {
    name: map.of === 'shares' ? map.name : `${map.name}: expression`,
    points: {
      names: places.map(place => nameOf(full, map, place)), x: places.map(place => scores[place * count]), y: places.map(place => (count > 1 ? scores[place * count + 1] : 0)),
      far: places.map(place => far.has(place)), hover: places.map(hoverOf),
    },
    components: [...map.share],
    color: color === null ? null
      : ofColor === null || ofColor.categories === null
        ? { field: color.name, values: places.map(place => (ofColor === null ? depthOf(color)?.[place] ?? NaN : ofColor.ofSamples[samples[place]])), categories: [], colors: [], ofPoints: [] }
        : { field: color.name, values: null, categories: order.map(at => ofColor.categories[at]), colors: colored(order.map(at => ofColor.categories[at]), order.map(at => ofColor.colors[at])), ofPoints: places.map(place => order.indexOf(ofColor.ofSamples[samples[place]])) },
    rows: rows.map(({ name, title, told }) => ({ name, title, told })),
    alike: rows.flatMap(row => rows.map(other => alike[row.at * size + other.at])),
  };
}

const lines = rows => rows.map(row => row.map(toCSVCell).join(',')).join('\n');
const number = value => (Number.isFinite(value) ? value : '');

/** Every map's samples: where each lies, its cells and molecules, and its fields; those genes were read for too few cells of last, with a place nowhere. */
export function samplesCSV(full) {
  const drawn = mapsDrawn(full);
  const most = Math.max(...drawn.map(({ count }) => count));
  const placeOf = new Map(full.samples.names.map((name, place) => [name, place]));
  const nowhere = Array.from({ length: most }, () => '');
  return lines([
    ['map', 'sample', 'cells', 'molecules', ...full.fields.map(({ name }) => name), ...Array.from({ length: most }, (_, c) => `component_${c + 1}`)],
    ...drawn.flatMap(map => [
      ...Array.from(map.samples, (sample, place) => [
        map.name, full.samples.names[sample], map.cells[place], map.molecules === null ? '' : map.molecules[place], ...full.fields.map(field => valueOf(field, sample) ?? ''),
        ...Array.from({ length: most }, (_, c) => (c < map.count ? map.scores[place * map.count + c] : '')),
      ]),
      ...map.unread.map(name => [map.name, name, '', '', ...full.fields.map(field => valueOf(field, placeOf.get(name)) ?? ''), ...nowhere]),
    ]),
  ]);
}

/** Every map's rows: how much of each component a field tells. */
export function explainedCSV(full) {
  return lines([
    ['map', 'component', 'variance_share', 'field', 'explained'],
    ...mapsDrawn(full).flatMap(map => rowsOf(full, map).flatMap(({ name, told }) => told.map((share, c) => [map.name, c + 1, map.share[c], name, number(share)]))),
  ]);
}

/** Every map's weights: how much of each component a gene, or a cell type, is. */
export function weightsCSV(full) {
  const drawn = mapsDrawn(full);
  const most = Math.max(...drawn.map(({ count }) => count));
  return lines([
    ['map', 'gene_or_type', ...Array.from({ length: most }, (_, c) => `component_${c + 1}`)],
    ...drawn.flatMap(map => Array.from(map.rows, (row, at) => [
      map.name, (map.of === 'shares' ? full.types : full.genes)[row], ...Array.from({ length: most }, (_, c) => (c < map.count ? map.weights[at * map.count + c] : '')),
    ])),
  ]);
}

/** One map in a few words, for a list of them: its samples, the first component's share and what explains it. */
export function mapSaid(full, map) {
  const rows = rowsOf(full, map);
  const first = explainers(rows).find(({ component }) => component === 0);
  return { name: map.name, samples: map.samples.length, samplesSaid: samplesCounted([samplesOfMap(map)]), share: map.share[0], explainedBy: first?.row.name ?? null, told: first?.told ?? NaN, far: farSamples(full, map) };
}

/** How many maps are without some samples because genes were read for too few of their cells, a clause; '' for none. */
export function mapsUnreadWords({ maps }) {
  const lacking = maps.filter(({ unread }) => unread.length > 0).length;
  return lacking === 0 ? '' : `${maps.length === 1 ? 'the map' : `${formatCount(lacking)} of ${formatCountOf(maps.length, 'map')}`} without some samples, genes read for too few of their cells`;
}

/** `D1 and D7` of the cells of a run: its samples by how they are named. */
export const samplesWords = full => `${formatCountOf(full.samples.names.length, 'sample')} of ${full.samples.field}, ${formatCount(full.fields.length)} ${countNoun(full.fields.length, 'field')} of theirs`;
