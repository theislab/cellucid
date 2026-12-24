/**
 * Ensembl gene accessions, as datasets, gene lists and the library's table
 * of gene names (`data/library/`) write them.
 */

/**
 * An Ensembl gene accession of any species, with or without a version
 * suffix, lower-cased: the stable id (`ensg00000141510`,
 * `ensmusg00000059552`) and the version.
 */
const ENSEMBL_GENE = /^(ens[a-z]*g\d{6,})(\.\d+)?$/;

/**
 * `name` read as an Ensembl gene accession of any species: its stable id,
 * lower-cased, and whether a version follows it (`ENSG00000141510.17`); null
 * for any other name.
 *
 * @param {string} name
 * @returns {{stable: string, versioned: boolean}|null}
 */
export function ensemblAccession(name) {
  if (typeof name !== 'string') throw new TypeError('A gene name must be a string.');
  const match = ENSEMBL_GENE.exec(name.trim().toLowerCase());
  return match === null ? null : { stable: match[1], versioned: match[2] !== undefined };
}

/**
 * The stable id of an Ensembl gene accession, lower-cased and without its
 * version (`ENSG00000141510.17` and `ensg00000141510` give
 * `ensg00000141510`), or null for any other name.
 *
 * @param {string} name
 * @returns {string|null}
 */
export function ensemblStableId(name) {
  return ensemblAccession(name)?.stable ?? null;
}
