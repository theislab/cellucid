/**
 * What is said of a library file wherever it goes: its name in a list, a
 * status and a result, and its version, licence and citation, which travel
 * with everything made with it (an export's header, a methods text, a list of
 * citations, the record of a result in an AnnData).
 */

import { formatBytes } from '../../utils/format-units.js';
import { citationText } from '../anndata-cellucid-metadata.js';

/** @typedef {import('./store.js').LibraryFacts} LibraryFacts */

/** An entry as a person reads its name: "Reactome, human". */
export function libraryEntryName({ title, organism }) {
  return organism === 'human-mouse' ? title : `${title}, ${organism}`;
}

/** Whether a licence, by its short name, allows no commercial use ("CC-BY-NC-ND-4.0"): a person is told so before they run anything. */
export function isNonCommercial(license) {
  return /-NC\b/.test(license.name);
}

/** What is being downloaded, as a status line says it: "Downloading Reactome, human (216 KB)". */
export function downloadingText({ name, bytes }) {
  return `Downloading ${name} (${formatBytes(bytes)})`;
}

/**
 * What a result made with a library file says of it, a line each: the entry
 * and its version with where it is from, its licence, what it is made of
 * where the parts have licences of their own, and what to cite; for a
 * person's own file its name and digest, for nothing else is known of it.
 *
 * @param {{value: import('./library-value.js').LibraryValue, name: string, facts: LibraryFacts|null}} file - As `store.js` answers it
 * @returns {string[]}
 */
export function libraryCredit({ value, name, facts }) {
  if (facts === undefined) return [`${name} (SHA-256 ${value.sha256})`];
  if (facts === null) return [`${name}, your own file (SHA-256 ${value.sha256})`];
  const parts = facts.license.parts ?? [];
  return [
    `${name}, version ${facts.version} (${facts.source})`,
    `License: ${facts.license.name} (${facts.license.url})${isNonCommercial(facts.license) ? ', not for commercial use' : ''}`,
    ...(facts.license.holder === undefined ? [] : [`Attributed to: ${facts.license.holder}`]),
    ...(parts.length === 0 ? [] : [`Made of: ${parts.map(part => `${part.name} (${part.license})`).join('; ')}`]),
    ...(facts.madeFrom === null ? [] : [`Made from: ${facts.madeFrom.dataset} (${facts.madeFrom.license})`]),
    `Cite: ${citationText(facts.citation)}`,
  ];
}

/**
 * @typedef {Object} LibraryFileRecord - What a result says of a library file it was made with, as an AnnData keeps it: its
 *   name, and all but the genes for an entry of the library alone
 * @property {string} name
 * @property {string} sha256
 * @property {string} [entry] @property {string} [version] @property {string} [license] @property {string} [license_url]
 * @property {string} [source] @property {string} [citation]
 * @property {number} genes - Those it names; of a file in which the data's genes are looked up (`library-genes.js` `findGenesListed`), the data's
 * @property {number} genes_found - Those of them the data has, or the file lists, by any way
 * @property {number} genes_found_by_ensembl_id @property {number} genes_found_by_another_name @property {number} genes_found_ignoring_case
 * @property {string} [gene_names] - The table of gene names they were found with
 * @property {number} [genes_with_one_ortholog] - Those with one ortholog in the data's organism, where they were found by it
 * @property {string} [orthologs] - The table of orthologs they were found by
 * @property {string[]} missing_genes
 * @property {string[]} [shared_names] - Those of the missing left out because the data, or the file, give their name to several genes, where there are any
 */

/**
 * What a result's record says of a library file it was made with: what it
 * is, where it is from and its terms, and which of its genes the data has.
 *
 * @param {{value: import('./library-value.js').LibraryValue, name: string, facts: LibraryFacts|null}} file - As `store.js` answers it
 * @param {Pick<import('./library-genes.js').LibraryGenesFound, 'match'|'names'|'orthologs'>} found
 * @returns {LibraryFileRecord}
 */
export function fileRecord({ value, name, facts }, { match, names, orthologs }) {
  const { counts, missing, shared } = match;
  return {
    name, sha256: value.sha256,
    ...(facts === null ? {} : {
      entry: facts.id, version: facts.version, license: facts.license.name, license_url: facts.license.url, source: facts.source,
      citation: citationText(facts.citation) ?? '',
    }),
    genes: counts.genes, genes_found: counts.found, genes_found_by_ensembl_id: counts.byId, genes_found_by_another_name: counts.byOtherName,
    genes_found_ignoring_case: counts.byCase, ...(names === null ? {} : { gene_names: `${names.entry} ${names.version}` }),
    ...(orthologs === null ? {} : { genes_with_one_ortholog: orthologs.genes, orthologs: `${orthologs.table.entry} ${orthologs.table.version}` }),
    missing_genes: [...missing], ...(shared.length === 0 ? {} : { shared_names: [...shared] }),
  };
}

/**
 * What a record says to cite, as its words and the address they lead to: each
 * work stands with its own address, so one work's alone is left out of its words.
 * @param {LibraryFileRecord} record - Of an entry of the library
 * @returns {[string, string]}
 */
function citationParts({ citation = '' }) {
  const [first = '', ...others] = citation.match(/https?:\/\/\S+?(?=;?(?:\s|$))/g) ?? [];
  return [others.length === 0 ? citation.replace(first, '').trim() : citation, first];
}

/** The library file of a record as a result names it: with its version, or as a person's own. @param {Pick<LibraryFileRecord, 'name'|'version'>} record */
export const fileTitle = ({ name, version }) => (version === undefined ? `${name}, your own file` : `${name}, version ${version}`);

/**
 * The terms of a record's library file as facts (`ui/components/controls.js`
 * `renderFactList`), each with its address. None for a person's own file, of
 * which nothing is known.
 *
 * @param {LibraryFileRecord} record
 * @returns {Array<{label: string, value: string, href: string}>}
 */
export function fileTerms(record) {
  if (record.version === undefined) return [];
  const [value, href] = citationParts(record);
  return [{ label: 'License', value: record.license, href: record.license_url }, { label: 'Cite', value, href }];
}

/** Those terms as the lines of a table's file: a citation that holds its link says it once. @param {LibraryFileRecord} record @returns {string[]} */
export const termLines = record => fileTerms(record).map(({ label, value, href }) => `${label}: ${href === undefined || value.includes(href) ? value : `${value} ${href}`}`);

/** A record's library file with its terms, in one line. @param {LibraryFileRecord} record */
export const fileWords = record => `${fileTitle(record)}${record.version === undefined ? '.' : `, ${record.license}. Cite: ${citationParts(record)[0]}`}`;
