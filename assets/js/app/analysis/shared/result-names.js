/**
 * @fileoverview The names a result says, followed when the person renames
 * what they name: the field it grouped by, the groups, the samples, the
 * fields it adjusted for, the pages it compared.
 *
 * A person names the clusters from the markers of the clusters, so what a
 * result found is read after its groups were named. The same groups are said
 * by the names they have now, wherever a result is seen (its table, its
 * plots, its files, what another analysis or an agent reads of it), and its
 * numbers and its cells stay what they are.
 *
 * `followedResult` puts the names of now into a result, in the step that
 * renames, as `options/followed-names.js` does into the settings it was made
 * with. What the run itself called them is kept beside it (`RunNames`, in
 * the result's provenance), for its (i) and for an agent that asks by a name
 * it read before.
 *
 * - The groups are the result's own. Clusters computed again under the same
 *   column are others: a name given to those is none of these, told by the
 *   digest of the column the result read.
 * - A result never says two groups by one name. Where a name of now is one
 *   the result has for another group (its column was made of other categories
 *   since), its groups of that field stay as they are called.
 * - Genes are named as the file has them, whatever the page calls them.
 *
 * Where each analysis keeps a name is `SAID`, one function an analysis; a
 * name a result keeps elsewhere is one more line there, and
 * `tests/analysis-result-names.test.mjs` finds one that has none. Compare
 * results has none: it keeps other analyses' results, each of which is said
 * by its own analysis's (`resultAsNow`).
 *
 * Words only: no number of a result is read or changed here, and what is not
 * a name is the same object after as before.
 *
 * @module shared/result-names
 */

import { isDirected } from '../stats/differential-parts.js';
import { responseGroup } from '../stats/differential-words.js';
import { markerGroupId } from '../genes-panel/marker-groups.js';
import { contrastWords, differentialNotes, markersNotes, partName, partWords, sidesOfGroup } from '../enrichment/source-words.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { followedProvenance } from '../options/followed-names.js';
import { saidOfCategories, saidOfPage } from './cells-taken.js';

/** @typedef {import('../options/followed-names.js').Renames} Renames */

/**
 * What the run called what a result says by another name now, by that name:
 * each field (`ran`, left out where only categories were renamed) with its
 * categories, and the pages.
 * @typedef {{fields?: Record<string, {ran?: string, categories?: Record<string, string>}>, pages?: Record<string, string>}} RunNames
 */

/**
 * How a name of a result is said: a field's; a group's, of the field it is a
 * category of; a page's; and a title that is a group's where it has a
 * group's name (`titled`: a gene set drawn beside the group it marks).
 * @typedef {{field: (name: string) => string, label: (field: string, label: string) => string, page: (name: string) => string,
 *   titled: (field: string, title: string) => string}} Say
 */

const orNull = (value, say) => (value === null || value === undefined ? value : say(value));

/** What says which of the groups, or of the samples, are one donor's (`stats/replicate-checks.js`). */
const donorsOf = (donors, say) => orNull(donors, of => ({ ...of, field: say.field(of.field) }));
const sharedDonorsOf = (shared, samples, say) => orNull(shared, of => ({
  ...of, field: say.field(of.field), example: { donor: say.label(of.field, of.example.donor), samples: of.example.samples.map(name => say.label(samples, name)) },
  ...(of.asSamples === undefined ? {} : {
    asSamples: { ...of.asSamples, without: of.asSamples.without.map(say.field), follows: orNull(of.asSamples.follows ?? null, say.field), blocked: orNull(of.asSamples.blocked, why => ('number' in why ? { ...why, number: say.field(why.number) } : why)) },
  }),
}));

/** Groups, each by the name it has now. */
const groupsNamed = (groups, nameOf) => groups.map(group => ({ ...group, name: nameOf(group.name) }));

/** The cells genes were read for, each group's share by its name (`shared/gene-sample-cells.js`). */
const geneSampleOf = (sample, nameOf) => orNull(sample, of => ({ ...of, groups: groupsNamed(of.groups, nameOf) }));

/**
 * The column a result's groups are of (`shared/dendrogram-order.js`
 * `Grouping`): the field as it is called; the column and its categories by
 * their names in the file, and a field of the person's own by its id.
 */
const groupingOf = (grouping, say) => orNull(grouping, of => ({
  ...of, field: say.field(of.field), columns: of.columns.map(column => (column.user === undefined ? column : { ...column, key: say.field(column.key) })),
}));

/** The cells a result is of: a field's categories, a page, or a word for others. */
const cellsOf = (cells, say) => (cells === null || typeof cells !== 'object' ? cells
  : 'categories' in cells ? { ...cells, field: say.field(cells.field), categories: cells.categories.map(name => say.label(cells.field, name)) }
    : 'page' in cells ? { ...cells, page: say.page(cells.page) } : cells);

/** How the cells of the result an enrichment read are said (`cells-taken.js` `cellsOfResult`): of a field's categories, or of a page. */
function cellsSaid(said, say) {
  if (said === null) return null;
  const { of } = said;
  if (of === undefined) return said;
  return 'page' in of ? saidOfPage({ ...of, page: say.page(of.page) })
    : saidOfCategories({ ...of, field: say.field(of.field), categories: orNull(of.categories, names => names.map(label => say.label(of.field, label))) });
}

/** Why a category of a comparison, or a map, has no answer (`shared/run-refusals.js`): its facts name what was asked. */
const refusalOf = (refusal, nameOf, say) => orNull(refusal, ({ facts, ...why }) => ({
  ...why,
  facts: {
    ...facts,
    ...(typeof facts.field === 'string' ? { field: say.field(facts.field) } : {}),
    ...(typeof facts.compared === 'string' ? { compared: say.field(facts.compared) } : {}),
    ...(Array.isArray(facts.fields) ? { fields: facts.fields.map(say.field) } : {}),
    ...(typeof facts.reference === 'string' ? { reference: nameOf(facts.reference) } : {}),
    ...(Array.isArray(facts.groups) ? { groups: groupsNamed(facts.groups, nameOf) } : {}),
    ...(facts.read ? { read: { ...facts.read, groups: groupsNamed(facts.read.groups, nameOf) } } : {}),
    ...(facts.without ? { without: { ...facts.without, fields: facts.without.fields.map(say.field) } } : {}),
    ...(facts.one ? { one: { group: nameOf(facts.one.group), field: say.field(facts.one.field), category: say.label(facts.one.field, facts.one.category) } } : {}),
  },
}));

/** The id a group of Gene signature has when it is a category: its name's, as its field's colors are looked up. */
export const categoryGroupId = name => `category:${name}`;

/** What a sample is called beside the others: with its condition where another unit is of the same sample. */
export const unitLabel = (sample, condition, split) => (sample === '' ? condition || 'All cells' : split ? `${sample} · ${condition}` : sample);

/**
 * The name of each group a contrast compares, by the name it had: a category
 * of the field compared or several joined (`sides`, those of each side; null
 * for the rest), or a page. Of two responses, a side in one of the two
 * categories.
 * @returns {(name: string) => string}
 */
function contrastGroups({ question, compared, sides, groups, groupAName, groupBName, responses }, say) {
  if (question === 'number') return name => name;
  const names = question === 'any' ? (groups ?? []).map(({ name }) => [name, say.label(compared, name)])
    : question === 'responses' ? responses.categories.flatMap(category => {
      const now = say.label(responses.field, category);
      return responses.between === null ? [[category, now]] : responses.between.map((name, side) => [responseGroup(name, category), responseGroup(sideNow(name, responses.sides[side], compared, say), now)]);
    }) : [groupAName, groupBName].map((name, side) => [name, sideNow(name, sides[side], compared, say)]);
  const now = new Map(names);
  return name => now.get(name) ?? name;
}

/** A side of two: a page, the rest, or the categories (`of`) its name is made of. */
const sideNow = (name, of, compared, say) => (compared === null ? say.page(name) : of === null ? name : of.map(label => say.label(compared, label)).join(' + '));

/** The two categories whose responses were compared, and the two groups in each (`stats/across-samples.js` `Responses`). */
function responsesOf({ responses, compared }, say) {
  const { field, categories, between, sides } = responses;
  return {
    field: say.field(field), categories: categories.map(name => say.label(field, name)),
    between: orNull(between, names => names.map((name, side) => sideNow(name, sides[side], compared, say))), sides: orNull(sides, two => two.map(side => orNull(side, labels => labels.map(label => say.label(compared, label))))),
  };
}

/** What was compared, as its words are made of it: of a comparison's summary, or of what Enrichment keeps of one. */
export function contrastNow(contrast, say, nameOf = contrastGroups(contrast, say)) {
  const { question, compared, number, within, sides, groups, reference } = contrast;
  return {
    ...contrast,
    compared: orNull(compared, say.field), number: orNull(number, say.field), within: orNull(within, cells => cellsOf(cells, say)),
    ...(reference === undefined ? {} : { reference: orNull(reference, name => say.label(compared, name)) }),
    ...(sides === undefined ? {} : { sides: sides.map(side => orNull(side, labels => labels.map(label => say.label(compared, label)))) }),
    ...(question === 'groups' ? { groupAName: nameOf(contrast.groupAName), groupBName: nameOf(contrast.groupBName) }
      : groups !== undefined && groups !== null ? { groups: groupsNamed(groups, nameOf) } : {}),
    ...(question === 'responses' ? { responses: responsesOf(contrast, say) } : {}),
  };
}

/** A comparison's summary (`stats/across-samples.js`, `stats/multi-variable-analysis.js`). */
function comparisonOf(summary, nameOf, say) {
  const { replicates } = summary;
  return {
    ...contrastNow(summary, say, nameOf), lowN: summary.lowN.map(nameOf), geneSample: geneSampleOf(summary.geneSample, nameOf),
    ...(summary.donors === undefined ? {} : { donors: donorsOf(summary.donors, say) }),
    replicates: orNull(replicates, of => ({
      ...of, field: say.field(of.field), sharedDonors: sharedDonorsOf(of.sharedDonors, of.field, say),
      ...Object.fromEntries(['asked', 'adjusted', 'saysNothing'].filter(key => of[key] !== undefined).map(key => [key, of[key].map(say.field)])),
      ...(of.beside === undefined ? {} : { beside: of.beside.map(name => say.label(summary.compared, name)) }),
      ...(of.samplesUnread === undefined ? {} : { samplesUnread: of.samplesUnread.map(names => names.map(name => say.label(of.field, name))) }),
      ...(of.model === undefined ? {} : { model: { ...of.model, libraryField: orNull(of.model.libraryField, say.field) } }),
      ...(of.donors === undefined ? {} : { donors: orNull(of.donors, donors => ({ ...donors, leftOut: donors.leftOut.map(name => say.label(of.field, name)) })) }),
    })),
  };
}

/** A group of the result an enrichment read, or one of its comparisons, by the names it has now (`enrichment-source.js` `part`). */
const partOfSource = ({ field, compared }, say) => ({ category, group }) => ({
  category: orNull(category, name => say.label(field, name)), group: orNull(group, name => say.label(compared.compared, name)),
});

/**
 * The columns of an enrichment: a group of marker genes each, by its name;
 * of a contrast one, or one a comparison of several (`part`), and of a gene
 * list one a side, which its words name.
 */
function enrichmentColumns({ method, columns, source }, compared, say) {
  const partSaid = partOfSource(source, say);
  if (source.analysis === 'markers') {
    return columns.map(column => {
      const [ran, name] = [sidesOfGroup(column.name), say.label(source.field, column.name)];
      const side = words => (words === ran.up ? sidesOfGroup(name).up : words === ran.down ? sidesOfGroup(name).down : words);
      return { ...column, id: name, name, up: side(column.up), down: side(column.down) };
    });
  }
  const [ran, now] = [contrastWords(source.compared, null), contrastWords(compared, null)];
  const bySide = method === 'ora' && isDirected({ summary: compared, reference: compared.reference ?? undefined });
  return columns.map(column => {
    const side = !bySide ? '' : column.id.endsWith('/up') ? '/up' : '/down';
    const part = orNull(column.part, partSaid);
    const [was, is] = part === null ? [ran, now] : [partWords(column.part, ran), partWords(part, now)];
    /** The words of a side. */
    const words = said => {
      const at = ['up', 'down'].find(way => said === was[way]);
      return at === undefined ? said : is[at];
    };
    return { ...column, id: `${is.name}${side}`, part, name: bySide ? words(column.name) : is.name, up: words(column.up), down: words(column.down) };
  });
}

/**
 * What an enrichment read and its columns, in the words that name them: what
 * was compared, what of, and each column.
 * @param {{method: string, source: any, columns: any[]}} enrichment
 * @param {Say} say
 */
export function enrichmentNow({ method, source, columns }, say) {
  const { analysis, compared, field } = source;
  const markers = analysis === 'markers';
  const against = markers ? { ...compared, reference: orNull(compared.reference, name => say.label(field, name)) } : contrastNow(compared, say);
  const each = orNull(field, say.field);
  return { source: { ...source, field: each, compared: against, of: markers ? each : contrastWords(against, each).name }, columns: enrichmentColumns({ method, columns, source }, against, say) };
}

/**
 * Where each analysis keeps a name in its result: the result with every name
 * said by `say`, what is no name the same object. The result is what the
 * analysis draws from and saves (`shared/analysis-result-checks.js` holds
 * its shape).
 * @type {Readonly<Record<string, (result: any, say: Say) => any>>}
 */
const SAID = Object.freeze({
  markers: ({ stats, metadata }, say) => {
    const { groupBy, groupCategories } = metadata;
    const pooled = new Set(stats.groups.filter((_, at) => groupCategories[at] === -1).map(({ groupName }) => groupName));
    const nameOf = name => (pooled.has(name) ? name : say.label(groupBy, String(name)));
    // A group is known by its category's name, a pooled one by none.
    const called = group => {
      const groupName = nameOf(group.groupName);
      return groupName === String(group.groupName) ? group : { ...group, groupName, groupId: markerGroupId(groupName) };
    };
    return {
      stats: { ...stats, groups: stats.groups.map(called) },
      metadata: {
        ...metadata, groupBy: say.field(groupBy), grouping: groupingOf(metadata.grouping, say), donors: donorsOf(metadata.donors, say), geneSample: geneSampleOf(metadata.geneSample, nameOf),
        skippedGroups: groupsNamed(metadata.skippedGroups, nameOf), lowNGroups: groupsNamed(metadata.lowNGroups, nameOf), unreadGroups: groupsNamed(metadata.unreadGroups, nameOf),
        // Small groups tested together, each by its own name.
        pooledGroups: metadata.pooledGroups.map(group => ({ ...group, name: say.label(groupBy, group.name) })),
      },
    };
  },

  differential: (full, say) => {
    const nameOf = contrastGroups(full.summary, say);
    const { byCategory, reference } = full;
    /** The comparisons with the reference, of a run or of one of its categories. */
    const againstOf = ({ against }) => (against === undefined ? {} : {
      against: against.map(part => {
        const namesOf = contrastGroups(part.summary, say);
        return { ...part, name: nameOf(part.name), refusal: refusalOf(part.refusal, namesOf, say), summary: comparisonOf(part.summary, namesOf, say) };
      }),
    });
    return {
      ...full, summary: comparisonOf(full.summary, nameOf, say), ...(reference === undefined ? {} : { reference: nameOf(reference) }), ...againstOf(full),
      metadata: { ...full.metadata, ...Object.fromEntries(['pageAName', 'pageBName'].filter(key => key in full.metadata).map(key => [key, nameOf(full.metadata[key])])) },
      ...(byCategory === undefined ? {} : {
        byCategory: { ...byCategory, field: say.field(byCategory.field) },
        categories: full.categories.map(category => ({
          ...category, name: say.label(byCategory.field, category.name), refusal: refusalOf(category.refusal, nameOf, say), summary: comparisonOf(category.summary, nameOf, say), ...againstOf(category),
        })),
      }),
    };
  },

  enrichment: (raw, say) => {
    const { source, parameters } = raw;
    const { analysis, compared, field, grouping } = source;
    // Gene programs are called as their result calls them now, which is asked as they are drawn (`EnrichmentUI`).
    if (analysis === 'programs') return { ...raw, source: { ...source, within: cellsSaid(source.within, say) } };
    const markers = analysis === 'markers';
    const said = enrichmentNow(raw, say);
    const now = {
      ...said.source.compared, of: Object.fromEntries(Object.entries(compared.of).map(([name, digest]) => [say.field(name), digest])),
      ...(markers ? { unread: compared.unread.map(name => say.label(field, name)) } : {
        replicates: orNull(compared.replicates, of => ({ ...of, field: say.field(of.field), asked: of.asked.map(say.field) })),
        unread: orNull(compared.unread, without => (!('samples' in without) ? without : {
          groups: without.groups.map(contrastGroups({ ...compared, groups: without.groups.map(name => ({ name })) }, say)), samples: without.samples.map(held => ({ ...held, unread: held.unread.map(name => say.label(compared.replicates.field, name)) })),
        })),
      }),
    };
    return {
      ...raw,
      parameters: markers && parameters.groups?.mode === 'subset' ? { ...parameters, groups: { ...parameters.groups, ids: parameters.groups.ids.map(name => say.label(field, name)) } } : parameters,
      source: {
        ...said.source, within: cellsSaid(source.within, say), grouping: groupingOf(grouping, say), compared: now,
        notTested: source.notTested.map(partOfSource(source, say)),
        notes: markers ? markersNotes(now) : differentialNotes(now),
      },
      columns: said.columns,
    };
  },

  dotplot: (result, say) => {
    const { summary } = result;
    const { groupBy } = summary;
    // A set of genes and proteins stands in both blocks under its one name.
    const titled = new Map(summary.geneSets.map(({ name }) => [name, say.titled(groupBy, name)]));
    return {
      ...result,
      summary: {
        ...summary, groupBy: say.field(groupBy), grouping: groupingOf(summary.grouping, say), groups: summary.groups.map(name => say.label(groupBy, name)), geneSample: geneSampleOf(summary.geneSample, name => say.label(groupBy, name)),
        unreadGroups: summary.unreadGroups.map(name => say.label(groupBy, name)), fields: summary.fields.map(say.field), cells: cellsOf(summary.cells, say),
        split: orNull(summary.split, of => ({ ...of, field: say.field(of.field), categories: of.categories.map(name => say.label(of.field, name)), unread: of.unread.map(({ group, category }) => ({ group: say.label(groupBy, group), category: say.label(of.field, category) })) })),
        geneSets: new Set(titled.values()).size === titled.size ? summary.geneSets.map(set => ({ ...set, name: titled.get(set.name) })) : summary.geneSets,
      },
    };
  },

  signature: (raw, say) => {
    const { groupBy } = raw;
    const named = group => {
      if (groupBy === null) return { ...group, pageName: say.page(group.pageName) };
      const name = say.label(groupBy, group.pageName);
      return { ...group, pageName: name, pageId: categoryGroupId(name) };
    };
    const groups = raw.groups.map(named);
    return {
      ...raw, groupBy: orNull(groupBy, say.field), groups, reference: orNull(raw.reference, id => groups[raw.groups.findIndex(({ pageId }) => pageId === id)].pageId), donors: donorsOf(raw.donors, say),
      samples: orNull(raw.samples, ({ field, sharedDonors }) => ({ field: say.field(field), sharedDonors: sharedDonorsOf(sharedDonors, field, say) })),
      // Kept to be shown later, a set has no pages yet, and of samples their means (`GeneSignatureUI.importResult`).
      sets: raw.sets.map(({ pages, means, ...set }) => ({
        ...set,
        ...(means === undefined ? {} : { means: means.map(of => ({ ...of, names: of.names.map(name => say.label(raw.samples.field, name)) })) }),
        ...(pages === undefined ? {} : { pages: pages.map(page => ({
          ...named(page), ...(page.samples === undefined ? {} : { samples: { ...page.samples, field: say.field(page.samples.field), names: page.samples.names.map(name => say.label(page.samples.field, name)) } }),
        })) }),
      })),
    };
  },

  composition: (result, say) => {
    const { composition } = result;
    const { fields, test } = composition;
    const [sampleOf, conditionOf] = [fields.samples, fields.condition].map(field => name => (name === '' ? name : say.label(field, name)));
    // What a unit is of along a number is its value, no category's name.
    const placeOf = unit => (composition.number === null ? conditionOf(unit.condition) : unit.condition);
    return {
      ...result,
      composition: {
        ...composition,
        fields: Object.fromEntries(Object.entries(fields).map(([role, field]) => [role, field === '' ? field : say.field(field)])),
        asked: composition.asked.map(say.field), cells: cellsOf(composition.cells, say),
        ...Object.fromEntries(['types', 'without'].map(key => [key, composition[key].map(name => say.label(fields.cellTypes, name))])), samples: orNull(composition.samples, names => names.map(sampleOf)),
        conditions: composition.conditions.map(conditionOf), reference: orNull(composition.reference, conditionOf),
        number: orNull(composition.number, number => ({ ...number, name: say.field(number.name) })), splitSamples: composition.splitSamples.map(sampleOf),
        units: composition.units.map(unit => {
          const [sample, condition] = [sampleOf(unit.sample), placeOf(unit)];
          // A sample of several units is named with what sets each apart, by its run as now.
          return { ...unit, sample, condition, label: unitLabel(sample, condition, unit.label !== unit.sample) };
        }),
        sharedDonors: sharedDonorsOf(composition.sharedDonors, fields.samples, say),
        test: orNull(test, of => ({ ...of, model: orNull(of.model, model => ({ ...model, adjusted: model.adjusted.map(say.field), saysNothing: model.saysNothing.map(say.field) })) })),
      },
    };
  },

  clones: (result, say) => {
    const { full } = result;
    const { fields } = full;
    const [groupOf, sampleOf, conditionOf] = [fields.groups, fields.samples, fields.condition].map(field => name => (field === '' ? name : say.label(field, name)));
    return {
      ...result,
      full: {
        ...full, fields: Object.fromEntries(Object.entries(fields).map(([role, field]) => [role, field === '' ? field : say.field(field)])),
        asked: full.asked.map(say.field), cells: cellsOf(full.cells, say),
        groups: full.groups.map(groupOf), samples: orNull(full.samples, names => names.map(sampleOf)), conditions: full.conditions.map(conditionOf), reference: orNull(full.reference, conditionOf),
        designs: full.designs.map(design => orNull(design, of => ({ ...of, adjusted: of.adjusted.map(say.field), saysNothing: of.saysNothing.map(say.field) }))),
        refusals: full.refusals.map(why => refusalOf(why, conditionOf, say)),
        largest: { ...full.largest, names: full.largest.names.map(name => say.label(fields.clones, name)) },
        sharedDonors: sharedDonorsOf(full.sharedDonors, fields.samples, say),
      },
    };
  },

  samples: (full, say) => {
    const { samples, summary } = full;
    const typeOf = name => (summary.types === null ? name : say.label(summary.types, name));
    return {
      ...full,
      samples: { ...samples, field: say.field(samples.field), names: samples.names.map(name => say.label(samples.field, name)) },
      fields: full.fields.map(field => ({
        ...field, name: say.field(field.name), same: field.same.map(say.field), categories: orNull(field.categories, names => names.map(name => say.label(field.name, name))),
      })),
      leftOut: full.leftOut.map(field => ({ ...field, name: say.field(field.name) })),
      types: full.types.map(typeOf),
      maps: full.maps.map(map => ({ ...map, name: map.of === 'shares' ? map.name : typeOf(map.name), unread: map.unread.map(name => say.label(samples.field, name)), refusal: refusalOf(map.refusal, name => name, say) })),
      summary: {
        ...summary, types: orNull(summary.types, say.field),
        expression: orNull(summary.expression, of => ({ ...of, libraryField: orNull(of.libraryField, say.field) })),
      },
    };
  },

  correlation: (result, say) => {
    const { metadata } = result;
    const ofCells = variable => (variable.type === 'continuous_obs' ? { ...variable, key: say.field(variable.key) } : variable);
    const [variableX, variableY] = [metadata.variableX, metadata.variableY].map(ofCells);
    /** A page's words of its two variables: a gene's stay as they are. */
    const variables = page => Object.fromEntries([['x', variableX], ['y', variableY]].filter(([, { type }]) => type === 'continuous_obs')
      .flatMap(([axis, { key }]) => [`${axis}Label`, `${axis}Variable`].filter(word => page[word] !== undefined).map(word => [word, key])));
    /** The colors of a page's cells, each cell's category by its name. */
    const colors = ({ colorVariable, colorValues, categoryKey }) => {
      const named = new Map(categoryKey.map(({ value }) => [value, say.label(colorVariable, value)]));
      return {
        colorVariable: say.field(colorVariable), categoryKey: categoryKey.map(entry => ({ ...entry, value: named.get(entry.value), name: say.label(colorVariable, entry.name) })),
        colorValues: [...named].every(([was, now]) => was === now) ? colorValues : colorValues.map(value => named.get(value) ?? value),
      };
    };
    return {
      ...result,
      pages: result.pages.map(page => ({ ...page, pageName: say.page(page.pageName), ...variables(page), ...(page.colorVariable === undefined ? {} : colors(page)) })),
      metadata: { ...metadata, variableX, variableY, colorBy: orNull(metadata.colorBy, say.field) },
    };
  },
});

/** What a result says, as it says it: by field the groups named, and the titles that may be a group's; and the pages. */
function saidBy(named, result) {
  const said = { fields: new Map(), pages: new Set() };
  const of = field => said.fields.get(field) ?? said.fields.set(field, { groups: new Set(), titles: new Set() }).get(field);
  named(result, {
    field: name => { of(name); return name; },
    label: (field, label) => { of(field).groups.add(label); return label; },
    titled: (field, title) => { of(field).titles.add(title); return title; },
    page: name => { said.pages.add(name); return name; },
  });
  return said;
}

/**
 * The names a field's groups have in a result, by the names they had there:
 * those called otherwise since. None where two groups would be called alike.
 */
function groupsRenamed(field, { groups, titles }, renamed, of) {
  const now = new Map(renamed.relabeled(renamed.lastingField(field), of(field)).map(name => [categoryDisplayName(name.was), categoryDisplayName(name.now)]));
  const nameOf = label => now.get(categoryDisplayName(label)) ?? label;
  if (new Set([...groups].map(nameOf)).size < groups.size) return new Map();
  return new Map([...groups, ...titles].filter(label => nameOf(label) !== label).map(label => [label, nameOf(label)]));
}

/** What the run called what is called `now`, once `was` is: null where that is its own name again. */
const ranAs = (known, was, now) => {
  const ran = known ?? was;
  return ran === now ? null : ran;
};

/** The names of a run after the renames, a group's `was` for the one it has now; a record with nothing to say is left out. */
function runNamesAfter(known, changes) {
  const kept = Object.entries(known).filter(([now]) => !changes.has(now));
  const named = [...changes].map(([was, now]) => [now, ranAs(Object.hasOwn(known, was) ? known[was] : null, was, now)]).filter(([, ran]) => ran !== null);
  return Object.fromEntries([...kept, ...named]);
}

const unlessEmpty = (key, record) => (Object.keys(record).length === 0 ? {} : { [key]: record });

/**
 * A result under the names of now, with what its run called them.
 *
 * @template R
 * @param {string} analysis - The analysis, as the actions name it (`analysis-modes.js`)
 * @param {R} result - What it draws from and saves
 * @param {RunNames} names - What its run called what was renamed before
 * @param {Renames} renamed
 * @param {(field: string) => string|undefined} of - The digest of the numbered groups the result is of, by the name it has
 *   for their field; undefined for a field of groups with names of their own
 * @returns {{result: R, names: RunNames}|null} Null where nothing it says was renamed
 */
export function followedResult(analysis, result, names, renamed, of) {
  // Communication draws computed results, which name their groups as their field does each time they are read (`compute/`).
  return SAID[analysis] === undefined ? null : followedBy(SAID[analysis], result, names, renamed, of);
}

/**
 * The same of anything made of a result's names: `named` says it by a `Say`.
 *
 * @template R, V
 * @param {(result: R, say: Say) => V} named
 * @param {R} result
 * @param {RunNames} names
 * @param {Renames} renamed
 * @param {(field: string) => string|undefined} of
 * @returns {{result: V, names: RunNames}|null}
 */
export function followedBy(named, result, names, renamed, of) {
  const said = saidBy(named, result);
  const fields = new Map([...said.fields.keys()].map(field => [field, renamed.field('obs', field)]));
  const groups = new Map([...said.fields].map(([field, has]) => [field, groupsRenamed(field, has, renamed, of)]));
  const pages = new Map([...said.pages].map(name => [name, renamed.page(name)]).filter(([was, now]) => was !== now));
  if (pages.size === 0 && [...fields].every(([was, now]) => was === now && groups.get(was).size === 0)) return null;
  const say = {
    field: name => fields.get(name) ?? name,
    label: (field, label) => groups.get(field)?.get(label) ?? label,
    titled: (field, title) => groups.get(field)?.get(title) ?? title,
    page: name => pages.get(name) ?? name,
  };
  const known = names.fields ?? {};
  const after = Object.fromEntries([...fields].flatMap(([was, now]) => {
    const { ran = null, categories = {} } = Object.hasOwn(known, was) ? known[was] : {};
    const field = ranAs(ran, was, now);
    const record = { ...(field === null ? {} : { ran: field }), ...unlessEmpty('categories', runNamesAfter(categories, groups.get(was))) };
    return Object.keys(record).length === 0 ? [] : [[now, record]];
  }));
  return { result: named(result, say), names: { ...unlessEmpty('fields', after), ...unlessEmpty('pages', runNamesAfter(names.pages ?? {}, pages)) } };
}

/**
 * The digest of the numbered groups a result kept elsewhere is of, by the
 * name it has for their field (`followedResult` `of`): of an enrichment,
 * those of the result it read.
 */
export const digestsOf = (analysis, { result, provenance: { arrays } }) => (analysis === 'enrichment' ? field => result.source.compared.of[field]
  : field => arrays.find(({ key }) => key === `obs/${field}`)?.digest ?? undefined);

/**
 * A result kept elsewhere than in its analysis, with what it was computed
 * on, under the names of now, as a form's own is
 * (`ui/analysis-types/base/form-based-analysis.js` `_followInResult`).
 *
 * @template {{analysis: string, result: any, provenance: any}} K
 * @param {{entries: ReadonlyArray<any>}} schema - The options of its analysis
 * @param {K} kept
 * @param {Renames} renamed
 * @returns {K}
 */
export function resultAsNow(schema, kept, renamed) {
  const { analysis, result } = kept;
  const { names, ...ran } = kept.provenance;
  const digestOf = digestsOf(analysis, kept);
  const after = followedResult(analysis, result, names ?? {}, renamed, digestOf);
  // The groups an enrichment was asked for are those of the result it read.
  const groupsField = analysis === 'enrichment' && result.source.analysis === 'markers' ? result.source.field : null;
  const provenance = followedProvenance(schema, ran, renamed, ({ key }) => (key === 'groups' && groupsField !== null ? renamed.lastingField(groupsField) : null), (_entry, field) => digestOf(field ?? groupsField));
  return { ...kept, result: after?.result ?? result, provenance: { ...provenance, ...namesKept(after === null ? names : after.names) } };
}

/** What runs called what is renamed since, as a provenance holds it: nothing where nothing is. */
const namesKept = names => (names === undefined || Object.keys(names).length === 0 ? {} : { names });

/**
 * What several runs called what is renamed since, together: of two that
 * called it two names, the first's.
 *
 * @param {ReadonlyArray<RunNames|undefined>} runs
 * @returns {{names?: RunNames}}
 */
export function namesTogether(runs) {
  const together = key => runs.flatMap(names => Object.entries(names?.[key] ?? {})).reverse();
  const fields = {};
  for (const [field, { ran, categories = {} }] of together('fields')) {
    const held = fields[field] ?? {};
    fields[field] = { ...held, ...(ran === undefined ? {} : { ran }), ...unlessEmpty('categories', { ...held.categories, ...categories }) };
  }
  return namesKept({ ...unlessEmpty('fields', fields), ...unlessEmpty('pages', Object.fromEntries(together('pages'))) });
}

/**
 * A group as a result names it now, asked for by that name or, where the
 * result has none of it, by the one its run gave it.
 *
 * @param {RunNames|undefined} names
 * @param {string|null} field - The field the group is a category of, as the result calls it; null: a page
 * @param {ReadonlyArray<string>} there - The groups the result has
 * @param {string} asked
 * @returns {string}
 */
export function nameInResult(names, field, there, asked) {
  if (there.includes(asked)) return asked;
  const ran = (field === null ? names?.pages : names?.fields?.[field]?.categories) ?? {};
  return there.find(name => Object.hasOwn(ran, name) && ran[name] === asked) ?? asked;
}

/**
 * A column of an enrichment as it is named now, asked for by that name or,
 * where no column has it, by the one its run gave it: a group's; or a
 * comparison's, made of the names of its category and of its group.
 *
 * @param {RunNames|undefined} names
 * @param {{source: {field: string|null, compared: {compared: string|null}|null}, columns: ReadonlyArray<{name: string, part: {category: string|null, group: string|null}|null}>}} enrichment
 * @param {string} asked
 * @returns {string}
 */
export function columnInResult(names, { source, columns }, asked) {
  const there = columns.map(({ name }) => name);
  if (there.includes(asked) || columns.every(({ part }) => part === null)) return nameInResult(names, source.field, there, asked);
  const ranIn = (field, name) => {
    const ran = names?.fields?.[field]?.categories ?? {};
    return name !== null && Object.hasOwn(ran, name) ? ran[name] : name;
  };
  const ranAs = ({ category, group }) => partName({ category: ranIn(source.field, category), group: ranIn(source.compared.compared, group) });
  return columns.find(({ part }) => part !== null && ranAs(part) === asked)?.name ?? asked;
}

/**
 * A field as a result names it now, asked for by that name or, where the
 * result has none of it, by the one its run read it under.
 *
 * @param {RunNames|undefined} names
 * @param {ReadonlyArray<string>} there - The fields the result has
 * @param {string} asked
 * @returns {string}
 */
export function fieldInResult(names, there, asked) {
  if (there.includes(asked)) return asked;
  return there.find(name => names?.fields?.[name]?.ran === asked) ?? asked;
}

/**
 * What was renamed since a run, each as it is called now with the run's own
 * name: what the result's (i) and an agent's `about` say; none: nothing was.
 *
 * @param {RunNames|undefined} names
 * @param {(name: string) => string} [quote]
 * @returns {string[]}
 */
export function renamedWords(names, quote = name => name) {
  const pair = ([now, ran]) => `${quote(now)} was ${quote(ran)}`;
  return [
    ...Object.entries(names?.fields ?? {}).flatMap(([field, { ran, categories = {} }]) => [
      ...(ran === undefined ? [] : [pair([field, ran])]),
      ...(Object.keys(categories).length === 0 ? [] : [`of ${quote(field)}, ${Object.entries(categories).map(pair).join(', ')}`]),
    ]),
    ...(names?.pages === undefined ? [] : [Object.entries(names.pages).map(pair).join(', ')]),
  ];
}
