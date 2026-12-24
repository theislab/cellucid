/**
 * @fileoverview The Cellucid citation, read from the deployed CITATION.cff.
 *
 * `CITATION.cff` in this repository is the one place the citation is written
 * (between its `# BEGIN/END cellucid preferred-citation` markers). Every other
 * surface is generated from it: the README sections, the documentation's
 * "Citing Cellucid" page and the R package's citation by the maintainers'
 * sync script, and the in-app Cite dialog and methods text here, at runtime.
 * This module is that script's reader and formatters in JavaScript, so the
 * dialog says what the documentation says: `tests/citation-contract.test.mjs`
 * compares the two whenever the documentation is checked out.
 *
 * What is cited is the software, by the version the person used, or the
 * article about it, by its DOI (`type:` says which). The file names no
 * version: a page fills in its own.
 *
 * @module app/citation
 */

import { ContractError } from '../utils/errors.js';
import { pageVersion } from './utils/page-version.js';

const CITATION_PATH = 'CITATION.cff';
export const CITING_PAGE_URL = 'https://docs.cellucid.com/en/latest/citing.html';
const BIBTEX_KEY = 'cellucid';
const BEGIN_MARKER = '# BEGIN cellucid preferred-citation';
const END_MARKER = '# END cellucid preferred-citation';

const CITATION_KEYS = new Set(['type', 'status', 'title', 'authors', 'journal', 'doi', 'year', 'url']);
const AUTHOR_KEYS = new Set(['family-names', 'given-names', 'orcid', 'affiliation']);
const TOKEN_PATTERN = /^[a-z][a-z-]*$/;

/** The fields a citation of each type has, all of them, and those it may have. */
const CITATION_TYPES = Object.freeze({
  software: { required: ['title', 'url'], optional: [] },
  article: { required: ['title', 'journal', 'doi', 'year'], optional: ['status', 'url'] },
});

function scalar(raw, key) {
  const text = raw.trim();
  if (text.startsWith('"')) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new ContractError('citation-quoted-string', `Citation \`${key}\` is not a valid double-quoted string.`);
    }
    if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) {
      throw new ContractError('citation-text', `Citation \`${key}\` must be a non-empty string without outer spaces.`);
    }
    return value;
  }
  if (/^\d+$/.test(text)) return Number(text);
  if (TOKEN_PATTERN.test(text)) return text;
  throw new ContractError('citation-value', `Citation \`${key}\` has an unsupported value.`);
}

function authorField(author, text) {
  const separator = text.indexOf(':');
  const key = separator < 0 ? '' : text.slice(0, separator);
  if (!AUTHOR_KEYS.has(key)) throw new ContractError('citation-author-line', `Unsupported citation author line: ${text}`);
  if (Object.hasOwn(author, key)) throw new ContractError('citation-author-key-twice', `Citation author \`${key}\` appears twice.`);
  const value = text.slice(separator + 1);
  if (!value.trim().startsWith('"')) {
    throw new ContractError('citation-quoted-string', `Citation author \`${key}\` must be a double-quoted string.`);
  }
  author[key] = scalar(value, key);
}

/**
 * Read the preferred citation out of a CITATION.cff file.
 *
 * @param {string} cffText - The whole file.
 * @returns {{status: string|null, title: string, authors: Array<{family: string, given: string}>,
 *   journal: string, doi: string|null, year: number|null, url: string|null, placeholder: boolean}}
 */
export function parsePreferredCitation(cffText) {
  if (typeof cffText !== 'string') throw new ContractError('citation-file-text', 'CITATION.cff must be text.');
  const begin = cffText.indexOf(BEGIN_MARKER);
  const end = cffText.indexOf(END_MARKER);
  if (begin < 0 || end < begin) {
    throw new ContractError('citation-no-preferred', 'CITATION.cff has no preferred-citation block.');
  }
  const lines = cffText
    .slice(begin, end)
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .filter(line => line.trim() !== '' && !line.trimStart().startsWith('#'));
  if (lines[0] !== 'preferred-citation:') {
    throw new ContractError('citation-one-mapping', 'The citation block must hold one `preferred-citation:` mapping.');
  }
  const fields = {};
  const authors = [];
  let inAuthors = false;
  for (const line of lines.slice(1)) {
    if (line.startsWith('  ') && !line.startsWith('   ')) {
      const separator = line.indexOf(':');
      const key = separator < 0 ? '' : line.slice(2, separator);
      if (!CITATION_KEYS.has(key)) throw new ContractError('citation-line', `Unsupported citation line: ${line}`);
      if (Object.hasOwn(fields, key) || (key === 'authors' && authors.length > 0)) {
        throw new ContractError('citation-key-twice', `Citation \`${key}\` appears twice.`);
      }
      const value = line.slice(separator + 1);
      if (key === 'authors') {
        if (value.trim() !== '') throw new ContractError('citation-authors-list', '`authors:` must be followed by a list.');
        inAuthors = true;
        continue;
      }
      inAuthors = false;
      fields[key] = scalar(value, key);
    } else if (inAuthors && line.startsWith('    - ')) {
      authors.push({});
      authorField(authors.at(-1), line.slice(6));
    } else if (inAuthors && authors.length > 0 && /^ {6}\S/.test(line)) {
      authorField(authors.at(-1), line.slice(6));
    } else {
      throw new ContractError('citation-structure', `Unsupported citation structure: ${line}`);
    }
  }
  if (!Object.hasOwn(CITATION_TYPES, fields.type ?? '')) {
    throw new ContractError('citation-type', `The citation \`type\` must be one of ${Object.keys(CITATION_TYPES).join(', ')}.`);
  }
  const { required, optional } = CITATION_TYPES[fields.type];
  for (const key of required) {
    if (typeof fields[key] !== (key === 'year' ? 'number' : 'string')) {
      throw new ContractError('citation-field-missing', `A citation of type ${fields.type} needs a \`${key}\`.`);
    }
  }
  for (const key of Object.keys(fields)) {
    if (key !== 'type' && !required.includes(key) && !optional.includes(key)) {
      throw new ContractError('citation-field-not-its', `A citation of type ${fields.type} has no \`${key}\`.`);
    }
  }
  if (authors.length === 0) throw new ContractError('citation-no-authors', 'The citation must list at least one author.');
  return Object.freeze({
    type: fields.type,
    status: fields.status ?? null,
    title: fields.title,
    authors: Object.freeze(authors.map(author => {
      if (typeof author['family-names'] !== 'string' || typeof author['given-names'] !== 'string') {
        throw new ContractError('citation-author-names', 'Every citation author needs family-names and given-names.');
      }
      return Object.freeze({ family: author['family-names'], given: author['given-names'] });
    })),
    journal: fields.journal ?? null,
    doi: fields.doi ?? null,
    year: fields.year ?? null,
    url: fields.url ?? null,
  });
}

function initials(given) {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.split('-').filter(Boolean).map(piece => `${piece[0]}.`).join('-'))
    .join(' ');
}

function apaAuthors(authors) {
  const names = authors.map(author => `${author.family}, ${initials(author.given)}`);
  if (names.length === 1) return names[0];
  if (names.length > 20) return `${names.slice(0, 19).join(', ')}, . . . ${names.at(-1)}`;
  return `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}`;
}

function sentence(text) {
  return /[.?!]$/.test(text) ? text : `${text}.`;
}

/**
 * The APA-style reference as parts, so a caller can set the name of the
 * software or of the journal in italics without building HTML from text:
 * `before + emphasis + after`. `version` is the version used, for a citation
 * of the software; null leaves it out.
 */
export function apaParts(citation, { version = null } = {}) {
  const authors = sentence(apaAuthors(citation.authors));
  if (citation.type === 'software') {
    return { before: `${authors} `, emphasis: citation.title, after: `${version === null ? '' : `, version ${version}`}. ${citation.url}` };
  }
  return {
    before: `${authors} (${citation.year}). ${sentence(citation.title)} `,
    emphasis: citation.journal,
    after: `. https://doi.org/${citation.doi}`,
  };
}

/** The APA-style reference as plain text. */
export function apa(citation, options) {
  const { before, emphasis, after } = apaParts(citation, options);
  return `${before}${emphasis}${after}`;
}

function bibtexEscape(text) {
  let out = text.replaceAll('\\', '\\textbackslash{}');
  for (const character of '&%$#_') out = out.replaceAll(character, `\\${character}`);
  return out.replaceAll('{', '\\{').replaceAll('}', '\\}').replaceAll('~', '\\textasciitilde{}');
}

/** The BibTeX entry, ending in a newline; `version` as `apaParts` takes it. */
export function bibtex(citation, { version = null } = {}) {
  const authors = citation.authors
    .map(author => `${bibtexEscape(author.family)}, ${bibtexEscape(author.given)}`)
    .join(' and ');
  const title = `{${bibtexEscape(citation.title)}}`;
  // `misc` with a note: BibTeX's own styles know no `software` entry and print no `version`.
  const [entry, fields] = citation.type === 'software'
    ? ['misc', [
        ['author', authors],
        ['title', title],
        ...(version === null ? [] : [['note', `Version ${bibtexEscape(version)}`]]),
        ['url', citation.url],
      ]]
    : ['article', [
        ['author', authors],
        ['title', title],
        ['journal', bibtexEscape(citation.journal)],
        ['year', String(citation.year)],
        ['doi', citation.doi],
        ['url', citation.url ?? `https://doi.org/${citation.doi}`],
      ]];
  const width = Math.max(...fields.map(([name]) => name.length));
  const body = fields.map(([name, value]) => `  ${name.padEnd(width)} = {${value}},\n`).join('');
  return `@${entry}{${BIBTEX_KEY},\n${body}}\n`;
}

/**
 * The deployed `CITATION.cff` as text, revalidated: the one reader of it (the
 * Cite dialog, the methods paragraph). A file of this page's own server, so
 * a plain fetch, not the transport of data hosts.
 *
 * @returns {Promise<string>}
 */
export async function readCitationFile() {
  const response = await fetch(CITATION_PATH, { cache: 'no-cache' });
  if (!response.ok) throw Object.assign(new Error(`${CITATION_PATH} answered HTTP ${response.status}.`), { code: 'citation-http-error' });
  return response.text();
}

/**
 * How this version of Cellucid is cited (APA), read once from the deployed
 * `CITATION.cff`: what the methods paragraph names (`history.methods`). Answers null, and
 * says so once, when the file cannot be read.
 *
 * @param {() => Promise<string>} [fetchText]
 * @returns {() => Promise<string|null>}
 */
export function cellucidCitationReader(fetchText = readCitationFile) {
  let read = null;
  return () => {
    read ??= fetchText()
      .then(text => apa(parsePreferredCitation(text), { version: pageVersion() }))
      .catch(error => {
        console.warn('[citation] Cellucid\'s citation could not be read', error);
        return null;
      });
    return read;
  };
}
