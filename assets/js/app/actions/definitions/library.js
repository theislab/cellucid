/**
 * @fileoverview The library of reference data: gene sets, networks, ligand
 * and receptor pairs, cell type models and gene names
 * (`data/library/`) as an agent, Python or R reads it: what there is, by the
 * ids an option of a method takes, with the licence and citation of each and
 * whether it is in this browser. Only its list is read, never a file.
 *
 * @module app/actions/definitions/library
 */

import { LIBRARY_KINDS, LIBRARY_ORGANISMS } from '../../../data/library/kinds.js';
import { defineAction } from '../catalog.js';

const TEXT = Object.freeze({ type: 'string' });
const COUNT = Object.freeze({ type: 'integer', minimum: 0 });
const SHA256 = Object.freeze({ type: 'string', description: 'The SHA-256 of its content.' });

export const libraryActions = Object.freeze([
  defineAction({
    type: 'library.list',
    title: 'List the library',
    summary: 'The gene-set collections, networks, ligand-receptor pairs, cell type models and gene tables a method can read, by the id its option takes, with what the newest version holds and its size, and the person\'s own files opened here; narrow it by kind and organism. License, citation, source and every version of an entry: name it in `ids`. Downloads none of them: a method reads one when it runs.',
    group: 'Library',
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: Object.keys(LIBRARY_KINDS), description: 'Only this kind; left out, every kind.' },
        organism: { type: 'string', enum: [...LIBRARY_ORGANISMS], description: 'Only what is of this organism; left out, every organism.' },
        ids: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, uniqueItems: true, description: 'Only these entries, with their terms, what to cite and every version.' },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['entries', 'own_files', 'offline'],
      properties: {
        entries: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['id', 'kind', 'title', 'organism', 'version', 'holds', 'bytes', 'kept'],
            properties: {
              id: { type: 'string', description: 'What an option takes.' },
              kind: TEXT,
              title: TEXT,
              organism: { type: 'string', enum: [...LIBRARY_ORGANISMS] },
              version: { type: 'string', description: 'The newest: the one an id alone means.' },
              holds: { type: 'string', description: 'How much is in it, as "50 sets".' },
              bytes: { ...COUNT, description: 'Its download.' },
              kept: { type: 'boolean', description: 'Whether it is here already: using it downloads nothing.' },
              license: { type: 'string', description: 'This and what follows: only of entries named in `ids`.' },
              license_url: TEXT,
              license_holder: { type: 'string', description: 'Whom its terms say to attribute it to.' },
              citation: { type: 'string', description: 'What to cite with a result made with it.' },
              citation_url: TEXT,
              source: { type: 'string', description: 'What it was made from.' },
              about: { type: 'string', description: 'What a model was trained on.' },
              versions: {
                type: 'array', description: 'Newest first.',
                items: {
                  type: 'object', additionalProperties: false, required: ['version', 'holds', 'bytes', 'kept', 'sha256'],
                  properties: {
                    version: TEXT,
                    holds: TEXT,
                    bytes: COUNT,
                    kept: { type: 'boolean' },
                    sha256: SHA256,
                  },
                },
              },
            },
          },
        },
        own_files: {
          type: 'array', description: 'The person\'s own files opened in this browser; an option takes one as {file, sha256}.',
          items: {
            type: 'object', additionalProperties: false, required: ['file', 'kind', 'sha256'],
            properties: { file: TEXT, kind: TEXT, holds: { type: 'string', description: 'How much is in it, as "50 sets".' }, sha256: SHA256 },
          },
        },
        own_files_unread: { type: 'string', description: 'Only while this browser\'s storage gives no answer: why own_files may lack some, and kept may be false of an entry that is kept.' },
        offline: { type: 'boolean', description: 'Whether the library could not be reached: this is its list as last read, and only what is kept can be used.' },
      },
    },
    describe: () => 'Listed the library',
    code: params => `library_list(${['kind', 'organism', 'ids'].filter(key => params[key] !== undefined).map(key => `${key}=${JSON.stringify(params[key])}`).join(', ')})`,
  }),
]);
