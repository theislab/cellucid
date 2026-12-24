/**
 * Enrichment on the golden dataset: a file of the tests' library as a page
 * reads it, and an Enrichment result as the analysis exports it
 * (`enrichment-ui.js` `_exportResult`), made of a Marker genes result's
 * envelope by the run itself, its tasks here in place of the workers.
 */

import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

import { testedAgainst } from '../../assets/js/app/analysis/enrichment/enrichment-library.js';
import { enrichmentInputs, runEnrichment } from '../../assets/js/app/analysis/enrichment/enrichment-run.js';
import { enrichmentSourceOf } from '../../assets/js/app/analysis/enrichment/enrichment-source.js';
import { comparedBy } from '../../assets/js/app/analysis/enrichment/source-words.js';
import { executeOperation } from '../../assets/js/app/analysis/operations/operation-handlers.js';
import { ENRICHMENT_DISPLAY_KEYS, ENRICHMENT_OPTIONS } from '../../assets/js/app/analysis/options/enrichment-options.js';
import { createResultEnvelope, readResultEnvelope } from '../../assets/js/app/analysis/shared/analysis-result-session.js';
import { libraryVersionOf, readCatalogEntries } from '../../assets/js/data/library/catalog.js';
import { LIBRARY_KINDS } from '../../assets/js/data/library/kinds.js';
import { findLibraryGenes } from '../../assets/js/data/library/library-genes.js';
import { libraryEntryName } from '../../assets/js/data/library/library-words.js';
import { factsOf } from '../../assets/js/data/library/store.js';
import { goldenCodeOf } from './golden-code.mjs';

const LIBRARY = new URL('../fixtures/library/', import.meta.url);

/** The newest version of an entry of the tests' library, read as a page reads it (`store.js` `LibraryFile`). */
export async function libraryFixture(id, kind) {
  const entries = readCatalogEntries(JSON.parse(await readFile(new URL('library.json', LIBRARY), 'utf8')));
  const { entry, version } = libraryVersionOf({ address: '', entries, offline: false }, { id, kind });
  return {
    value: { entry: entry.id, version: version.version, sha256: version.sha256 }, kind, name: libraryEntryName(entry), facts: factsOf(entry, version),
    data: LIBRARY_KINDS[kind].parse(new Uint8Array(gunzipSync(await readFile(new URL(version.path, LIBRARY))))),
  };
}

/** Enrichment's options as its form holds them: the defaults with `given`. */
export const enrichmentOptionsOf = given => ENRICHMENT_OPTIONS.normalize({ ...ENRICHMENT_OPTIONS.defaults({}), ...given }, {});

/**
 * @param {{markers: Object, shown: Object, options: Object, file: Object}} run - `markers`: the envelope of the Marker
 *   genes result read, run on the mapped matrix; `shown`: the options it is shown with; `options`: Enrichment's,
 *   its library file named in full; `file`: that file (`libraryFixture`)
 * @returns {Promise<Object>} The result's envelope, computed on the cells and mapping the Marker genes result was
 */
export async function enrichmentEnvelopeOf({ markers, shown, options, file }) {
  const result = readResultEnvelope(markers, 'markers');
  const { genes } = result.stats;
  return envelopeOf({
    source: enrichmentSourceOf('markers', result, gene => genes.indexOf(gene)), compared: comparedBy('markers', result, markers.provenance.arrays),
    matrix: result.metadata.matrix, shown, options, file, provenance: markers.provenance,
  });
}

/**
 * An Enrichment result of gene programs, a result of Compute.
 *
 * @param {{programs: import('../../assets/js/app/compute/program-reads.js').ProgramScores, options: Object, file: Object, provenance: Object}} run -
 *   `options` and `file` as `enrichmentEnvelopeOf`'s; `provenance`: what the programs were computed on
 * @returns {Promise<Object>}
 */
export async function programsEnrichmentOf({ programs, options, file, provenance }) {
  return envelopeOf({ source: enrichmentSourceOf('programs', programs, gene => programs.genes.indexOf(gene)), compared: null, matrix: 'mapped', shown: null, options, file, provenance });
}

/** The envelope of a run on what one source says of its genes (`compared`: what that source compared, null for programs). */
async function envelopeOf({ source, compared, matrix, shown, options, file, provenance: of }) {
  const { columns, sets, enrichmentOf } = enrichmentInputs({
    source, within: null, scope: shown?.cells ?? null, matrix, shown, options, parameters: options, file,
    found: await findLibraryGenes(file, testedAgainst(options).genesOf(file.data), { names: source.genes }, { names: null }),
  });
  const tables = await runEnrichment({ columns, library: sets, options, compute: async (operation, payload) => executeOperation(operation, structuredClone(payload)), atOnce: 1 });
  const deciding = Object.fromEntries(Object.entries(structuredClone(options)).filter(([key]) => !ENRICHMENT_DISPLAY_KEYS.includes(key)));
  const provenance = { ...of, values: null, options: deciding, code: goldenCodeOf('enrichment', [of.code]) };
  const { source: said, ...numbers } = enrichmentOf(tables);
  return { ...createResultEnvelope('enrichment', { ...numbers, source: { ...said, compared } }), provenance };
}
