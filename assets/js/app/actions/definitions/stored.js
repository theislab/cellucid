/**
 * @fileoverview What this browser keeps for later visits, as the Stored
 * dialog (Session › Stored › Manage…) lists and removes it:
 * `stored.list` (a read) and `stored.remove` (effect `outside`, asked of an
 * agent as `deletes-saved`: nothing the history holds changes, and nothing
 * brings it back).
 *
 * Kept per dataset: converted copies, whole downloads, downloaded parts and
 * gene indexes (`data/anndata/transcode/space.js`), and beside them the files
 * of the library (gene sets, networks: `data/library/`), each by its id, an item
 * an open tab uses staying until that tab closes and going then; then the saved states of
 * histories, My datasets, the connection speeds remembered per host and the
 * decoder choices, each one row, and the request spacing kept for a host, a
 * row a host (forgotten host by host, as the row's Forget does). One saved state is deleted by
 * `history.saved.delete`, one dataset of My datasets is forgotten by
 * `my-datasets.forget`.
 *
 * The implementation is the dialog's own (`ui/modules/kept-stores-dialog.js`:
 * the one listing and the one removal its buttons use).
 *
 * @module app/actions/definitions/stored
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { PLACES } from '../../../words/place-names.js';
import { defineAction } from '../catalog.js';
import { PLAIN_QUOTE } from '../targets/names.js';

const GROUP = 'Stored';
const COUNT = Object.freeze({ type: 'integer', minimum: 0 });
const NULLABLE_COUNT = Object.freeze({ type: ['integer', 'null'], minimum: 0 });

/** Whether an open tab uses a kept item (then one removed stays until that tab closes). */
const STORED_HELD = Object.freeze(['none', 'this-tab', 'other-tab']);

const ITEM = Object.freeze({
  type: 'object', additionalProperties: false, required: ['id', 'kind', 'what', 'bytes', 'last_used', 'in_use', 'saves', 'listed'],
  properties: {
    id: { type: 'string', description: 'Its id (stored_remove takes it).' },
    kind: { type: 'string', description: 'converted (a converted copy), download (a whole download), parts (downloaded parts), gene-index, library (gene sets, a network or gene names a method read), or another kind.' },
    what: { type: 'string', description: 'What it is, as the dialog says it.' },
    bytes: COUNT,
    last_used: { type: ['string', 'null'], description: 'When it was last used (ISO 8601), or null.' },
    in_use: { enum: [...STORED_HELD], description: 'Whether an open tab uses it: removed then, it stays until that tab closes.' },
    saves: { ...NULLABLE_COUNT, description: 'Bytes it spares the next opening, when known.' },
    listed: { type: 'boolean', description: 'Whether it was only read to list its dataset, which was never opened.' },
  },
});

/** What `stored.remove` takes, part by part: the person asked about it reads all of it. */
function removedParts(params, quote) {
  if (params.everything === true) return ['everything this browser keeps'];
  return [
    ...(params.dataset === undefined ? [] : [`what is kept of ${quote(params.dataset)}${params.host === undefined ? '' : ` from ${quote.bare(params.host)}`}`]),
    ...(params.items === undefined ? [] : [formatCountOf(params.items.length, 'kept item')]),
    ...(params.saved_states === true ? ['every saved state'] : []),
    ...(params.my_datasets === true ? [PLACES.myDatasets.name] : []),
    ...(params.connection_speeds === true ? ['the connection speeds'] : []),
    ...(params.request_spacing === undefined ? [] : [`the request spacing of ${params.request_spacing.map(quote.bare).join(', ')}`]),
    ...(params.decoder_choices === true ? ['the decoder choices'] : []),
  ];
}

export const storedActions = Object.freeze([
  defineAction({
    type: 'stored.list',
    title: 'List what this browser keeps',
    summary: 'Everything kept in this browser for later visits, as the Stored dialog lists it: per dataset (its file\'s name and host) the converted copies, downloads, downloaded parts and gene indexes with their sizes; then the saved states, My datasets, the connection speeds, the request spacing kept for a host and the decoder choices; and how much room the browser gives the site.',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false,
      required: ['datasets', 'saved_states', 'my_datasets', 'connection_speeds', 'request_spacing', 'decoder_choices', 'bytes', 'room'],
      properties: {
        datasets: {
          type: 'array', description: 'Most recently used first.',
          items: {
            type: 'object', additionalProperties: false, required: ['name', 'title', 'host', 'bytes', 'items'],
            properties: {
              name: { type: 'string', description: 'Its file\'s name.' },
              title: { type: ['string', 'null'], description: 'The name it was opened or listed under (a catalog\'s name for it), as the dialog shows it, or null.' },
              host: { type: 'string', description: 'Where it is read from, or "this computer".' },
              bytes: COUNT,
              items: { type: 'array', items: ITEM },
            },
          },
        },
        saved_states: {
          type: 'object', additionalProperties: false, required: ['count', 'bytes'],
          description: 'The histories kept in this browser (history_saved_list lists each).',
          properties: { count: COUNT, bytes: COUNT },
        },
        my_datasets: {
          type: 'object', additionalProperties: false, required: ['count', 'files'],
          description: 'The datasets opened in this browser (datasets_list lists each) and the files of this computer among them it can reopen.',
          properties: { count: COUNT, files: COUNT },
        },
        connection_speeds: { ...COUNT, description: 'Hosts whose connection speed is remembered.' },
        request_spacing: {
          type: 'array', description: 'The hosts whose requests a visit starts spaced apart (a host that stopped answering more than once, or states a limit), most recently kept first.',
          items: {
            type: 'object', additionalProperties: false, required: ['host', 'apart_ms', 'kept'],
            properties: {
              host: { type: 'string', description: 'The host (stored_remove takes it).' },
              apart_ms: { type: 'number', exclusiveMinimum: 0, description: 'Milliseconds between two requests to it.' },
              kept: { type: ['string', 'null'], description: 'When it was kept (ISO 8601), or null.' },
            },
          },
        },
        decoder_choices: { ...COUNT, description: 'Decoder choices measured in this browser.' },
        bytes: { ...COUNT, description: 'What the kept items and saved states take.' },
        room: {
          type: 'object', additionalProperties: false, required: ['usage', 'quota', 'kept_when_space_is_low'],
          description: 'What the browser says of the site\'s storage.',
          properties: {
            usage: { ...NULLABLE_COUNT, description: 'Bytes the site uses, when the browser says.' },
            quota: { ...NULLABLE_COUNT, description: 'Bytes the browser lets the site use, when it says.' },
            kept_when_space_is_low: { type: ['boolean', 'null'], description: 'Whether the browser keeps it when the disk runs low, when it says.' },
          },
        },
      },
    },
    describe: () => 'Listed what this browser keeps',
    code: () => 'stored_list()',
  }),
  defineAction({
    type: 'stored.remove',
    title: 'Remove what this browser keeps',
    summary: 'Remove what the Stored dialog removes: kept items by id, all a dataset\'s kept items, every saved state, My datasets (the list and the files\' handles), the connection speeds, the request spacing of a host, the decoder choices, or everything (Remove all). What an open tab uses stays until that tab closes, and goes then. Nothing brings it back; the dataset opens again more slowly the first time.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        items: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, uniqueItems: true, examples: [['parts:3f2a…']], description: 'Kept items by id (stored_list).' },
        dataset: { type: 'string', minLength: 1, examples: ['pancreas.h5ad'], description: 'Every kept item of the dataset with this title or file name (stored_list).' },
        host: { type: 'string', minLength: 1, examples: ['zenodo.org'], description: 'With dataset: where it is read from (stored_list), when several of that name are kept.' },
        saved_states: { type: 'boolean', default: false, description: 'Every saved state of this browser (history_saved_delete deletes one).' },
        my_datasets: { type: 'boolean', default: false, description: 'My datasets: the list and the handles of its files (my_datasets_forget forgets one).' },
        connection_speeds: { type: 'boolean', default: false, description: 'The connection speeds remembered per host.' },
        request_spacing: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, uniqueItems: true, examples: [['zenodo.org']], description: 'The request spacing kept for these hosts (stored_list): requests to each go unspaced again, now and on later visits.' },
        decoder_choices: { type: 'boolean', default: false, description: 'The decoder choices measured in this browser.' },
        everything: { type: 'boolean', default: false, description: 'Everything, as Remove all.' },
      },
    },
    reads: [],
    effect: 'outside',
    confirm: 'deletes-saved',
    acts: { one: 'removal of stored data', other: 'removals of stored data' },
    result: {
      type: 'object', additionalProperties: false,
      required: ['removed', 'held', 'saved_states', 'my_datasets', 'connection_speeds', 'request_spacing', 'decoder_choices', 'said'],
      properties: {
        removed: { ...COUNT, description: 'Kept items removed.' },
        held: { ...COUNT, description: 'Kept items and saved states in use by an open tab, which stay until that tab closes.' },
        saved_states: { ...COUNT, description: 'Saved states deleted.' },
        my_datasets: { ...COUNT, description: 'Datasets forgotten from My datasets.' },
        connection_speeds: { ...COUNT, description: 'Hosts whose connection speed was forgotten.' },
        request_spacing: { ...COUNT, description: 'Hosts whose request spacing was forgotten.' },
        decoder_choices: { ...COUNT, description: 'Decoder choices forgotten.' },
        said: { type: 'string', description: 'What the dialog says of it.' },
      },
    },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Removed ${removedParts(params, quote).join(', ') || 'nothing'}`,
    code: params => `stored_remove(${Object.entries(params).filter(([, value]) => value !== undefined && value !== false)
      .map(([key, value]) => `${key}=${value === true ? 'True' : JSON.stringify(value)}`).join(', ')})`,
  }),
]);
