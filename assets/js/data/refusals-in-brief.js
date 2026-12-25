/**
 * Why data did not open, in a few words: what the one line of a job's card
 * has room for (`app/jobs/job-card.js`), where the reason's own sentence
 * (which names the file, the host and what to do) is behind the (i).
 *
 * Every code of a data source failure has its words here
 * (`DATA_SOURCE_ERROR_CODES`), or the family its code begins with has: the
 * rules of one record, which only its writer can break, are one matter to
 * the person. The codes with no kind of their own (`opening-failed`) stand
 * for what caused them. A refusal whose code covers several matters says which: a
 * file's layout by its `reason` (`layout-reasons.js`), a host's answer by
 * whose problem it is (`HOST_FAULTS`), or the thrower by the failure's
 * `details.brief`.
 *
 * @module data/refusals-in-brief
 */

import { describeHostFault } from './data-source.js';
import { LAYOUT_REASONS } from './layout-reasons.js';
import { NO_ANSWER } from '../utils/storage-wait.js';

/** By code. */
const BY_CODE = Object.freeze({
  'catalog-no-such-dataset': 'Not in the dataset list',
  'cellxgene-not-in-census': 'Not in the CELLxGENE Census',
  'fetch-no-such-resource': 'Nothing is at the address',
  'fetch-web-page': 'The address is a web page',
  'figshare-no-such-doi': 'The DOI does not exist',
  'figshare-no-such-file': 'The item has no such file',
  'figshare-no-such-item': 'The item is not public',
  'geo-no-files': 'The accession has no files',
  'geo-no-such-file': 'The accession has no such file',
  'github-no-such-item': 'Not found on GitHub',
  'host-no-such-file': 'Not found at the address',
  'huggingface-no-such-dataset': 'The dataset is not public',
  'huggingface-no-such-file': 'The dataset has no such file',
  'link-folder-no-such-file': 'The folder has no such file',
  'link-dataset-not-open': 'No dataset is open',
  'link-no-such-dataset': 'Not in the dataset list',
  'link-not-a-catalog': 'No dataset list at the link',
  'link-not-a-session': 'Not a session file',
  'local-no-file': 'No file is open',
  'local-no-such-dataset': 'No dataset is open',
  'no-dataset-open': 'No dataset is open',
  'sample-dataset-not-open': 'No dataset is open',
  'sample-no-such-dataset': 'Not in the dataset list',
  'server-dataset-changed': 'The dataset changed',
  'server-not-cellucid': 'Not a Cellucid server',
  'zenodo-no-such-record': 'The record is not public',

  'folder-entry-gone': 'The file is gone',
  'handle-gone': 'The file is gone',

  'dropbox-link-form': 'Not a Dropbox file link',
  'cellxgene-link-form': 'Not a CELLxGENE link',
  'cellxgene-no-release': 'The Census has no release',
  'figshare-link-form': 'Not a Figshare link',
  'gdrive-link-form': 'Not a Google Drive file link',
  'geo-link-form': 'Not a GEO accession',
  'github-path-form': 'Not a GitHub path',
  'http-catalog-query': 'The link has a query string',
  'http-link-form': 'Not a web address',
  'huggingface-link-form': 'Not a Hugging Face dataset',
  'huggingface-no-commit': 'The dataset names no version',
  'link-empty': 'No link was given',
  'link-not-web-address': 'Not a web address',
  'link-provider-reference-form': 'Not a link of this kind',
  'link-session-unread': 'The session could not be read',
  'link-unrecognized': 'Not a link Cellucid knows',
  'local-file-not-openable': 'Not a file Cellucid opens',
  'local-folder-not-openable': 'No dataset in the folder',
  'onedrive-link-form': 'Not a OneDrive file link',
  'onedrive-page': 'The link is a page, not a file',
  'response-no-body': 'The host sent nothing',
  'zenodo-link-form': 'Not a Zenodo link',
  'zenodo-no-file-listing': 'The record lists no files',

  'figshare-private-link': 'The Figshare link is private',
  'folder-entry-refused': 'The browser may not read it',
  'gdrive-download-off': 'Its owner turned downloads off',
  'gdrive-flagged': 'Google flagged the file',
  'gdrive-not-shared': 'Not shared with your account',
  'gdrive-private': 'Private on Google Drive',
  'handle-refused': 'The browser may not read it',
  'handle-unread': 'The file could not be read',
  'handle-unreadable': 'The file could not be read',
  'host-file-no-cors': 'The host blocks websites',
  'host-no-cors': 'The host blocks websites',
  'host-refused': 'The link is not public',
  'onedrive-not-shared': 'Not shared with your account',

  'api-http-error': 'The host did not answer',
  'cellxgene-releases-unreadable': 'CELLxGENE did not answer',
  'fetch-failed': 'The host did not answer',
  'fetch-http-error': 'The host answered an error',
  'figshare-bot-check': 'Figshare asked for a bot check',
  'figshare-host-unreachable': 'Figshare did not answer',
  'figshare-http-error': 'Figshare answered an error',
  'figshare-unreachable': 'Figshare did not answer',
  'gdrive-download-limited': 'Google limits its downloads now',
  'gdrive-held-back': 'Google holds the file back now',
  'gdrive-http-error': 'Google Drive answered an error',
  'gdrive-quota-spent': "Google's daily limit is spent",
  'geo-unreachable': 'GEO did not answer',
  'github-read-failed': 'GitHub did not answer',
  'github-size-unknown': 'GitHub does not say its size',
  'github-unreachable': 'GitHub did not answer',
  'host-connection': 'No answer from any host',
  'host-failing': 'The host is failing',
  'host-http-error': 'The host answered an error',
  'host-limiting': 'The host limits requests now',
  'host-no-answer': 'The host stopped answering',
  'host-offline': 'This computer is offline',
  'host-refusing': 'The host refuses requests now',
  'host-silent': 'The host stopped answering',
  'host-unreachable': 'The host was not reached',
  'host-unreachable-or-no-cors': 'The host was not reached',
  'huggingface-unreachable': 'Hugging Face did not answer',
  'link-copy-changed': 'The file changed at its host',
  'link-copy-none': 'No copy of it is kept here',
  'link-copy-part': 'Only a part of it is kept here',
  'link-copy-unread': NO_ANSWER,
  'link-download-failed': 'The download failed',
  'link-download-http-error': 'The host answered an error',
  'link-download-short': 'The download stopped early',
  'link-host-silent': 'The host does not answer',
  'link-none-open': 'No dataset is open',
  'link-unanswered': 'The host does not answer',
  'onedrive-http-error': 'OneDrive answered an error',
  'onedrive-item-incomplete': 'OneDrive left out the address',
  'server-connecting': 'Still connecting to the server',
  'server-http-error': 'The server answered an error',
  'server-not-connected': 'Not connected to the server',
  'server-request-failed': 'The server did not answer',
  'viewer-channel-lost': 'Python or R stopped answering',
  'viewer-file-changed': 'The file changed',
  'viewer-file-unreadable': 'The file could not be read',
  'viewer-stopped': 'The viewer was stopped',
  'viewer-store-closed': 'The viewer was stopped',
  'zenodo-unreachable': 'Zenodo did not answer',

  'allocation-refused': 'Not enough memory',
  'graph-build-too-large': 'The graph is too large',
  'graph-check-too-large': 'The graph is too large',
  'payload-too-large': 'Too large for this browser',

  'anndata-no-cells': 'The file holds no cells',
  'link-is-a-session': 'The link is a session',
  'gdrive-other-file-picked': 'Another file was chosen',
  'geo-files-incomplete': 'The matrix has no lists',
  'geo-several-datasets': 'Several datasets: open one',
  'field-name-undisplayable': 'A field has no usable name',
  'handle-changed': 'The file changed',
  'link-folder-several-openable': 'Several datasets: open one',
  'served-dataset-mismatch': 'Another dataset is served now',

  'cellxgene-collection': 'The link is a collection',
  'cellxgene-version-link': 'The link is an older version',
  'dropbox-folder': 'The link is a folder',
  'figshare-doi-elsewhere': 'The DOI is not of Figshare',
  'figshare-download-link': 'The link names no item',
  'file-archive-of-other-data': 'No dataset in the archive',
  'file-breaks-format': 'The file breaks its format',
  'file-container-no-format': 'Not a dataset Cellucid knows',
  'file-empty': 'The file is empty',
  'file-feature-unreadable': 'A part no browser reads',
  'file-hdf5-damaged': 'The file is damaged',
  'file-incomplete': 'The file is incomplete',
  'file-layout-refused': 'Not laid out as Cellucid reads',
  'file-lfs-pointer': 'A Git LFS pointer, not the file',
  'file-name-bytes-disagree': 'Not a file Cellucid opens',
  'file-not-hdf5': 'Not an HDF5 file',
  'file-parquet-damaged': 'A table in it is damaged',
  'file-rds-damaged': 'The file is damaged',
  'file-store-damaged': 'The store is damaged',
  'file-store-incomplete': 'The store is incomplete',
  'file-stream-format-unnamed': 'Its name does not say its kind',
  'file-web-page': 'The file is a web page',
  'folder-format-needs-folder': 'It opens as a folder',
  'folder-no-count-matrix': 'No count matrix in the folder',
  'folder-of-stores': 'Open the .zarr folder in it',
  'gdrive-document': 'A Google document, not a file',
  'gdrive-folder': 'The link is a folder',
  'gdrive-key-refused': 'Google refused this site',
  'gdrive-not-configured': 'No Google Drive on this site',
  'geo-dataset-incomplete': 'The matrix has no lists',
  'geo-file-not-a-dataset': 'Not a file Cellucid opens',
  'geo-file-unread': 'Not a file Cellucid opens',
  'geo-nothing-openable': 'No file Cellucid opens there',
  'host-other-release': 'Python or R is another version',
  'link-file-not-openable': 'Not a file Cellucid opens',
  'link-folder-nothing-openable': 'No file Cellucid opens there',
  'link-format-refused': 'Not a format Cellucid reads',
  'link-web-page': 'The link is a web page',
  'onedrive-folder': 'The link is a folder',
  'onedrive-needs-sign-in': 'OneDrive needs a sign-in',
  'onedrive-not-a-file': 'Not a file on OneDrive',
  'storage-full': 'No room in browser storage',
  'zarr-array-not-store': 'One array, not a store',
  'zarr-metadata-hidden': 'The store hides its metadata',
  'zarr-not-served': 'No Zarr store at the address',
});

/** By what a code begins with. */
const BY_FAMILY = Object.freeze([
  ['anndata-defaults-', "Its stored view isn't readable"],
  ['catalog-', 'The dataset list has a fault'],
  ['file-source-', 'A fault of Cellucid itself'],
  ['identity-', 'The dataset record has a fault'],
  ['launch-link-', 'The page address has a fault'],
  ['sample-catalog-', 'The samples could not be listed'],
  ['server-', "The server's answer has a fault"],
  ['source-', 'A fault of Cellucid itself'],
  ['subsample-', 'Those cells cannot be chosen'],
  ['uns-cellucid-', 'Its Cellucid record has a fault'],
  ['viewer-host-', 'Python or R did not answer'],
]);

/**
 * A host's answer, by whose problem it is (`formats/io/byte-source.js` `HOST_FAULTS`). A Cellucid server's own refusal
 * (`own`) names its rule, which says more where `BY_CODE` has it.
 */
const BY_HOST_FAULT = Object.freeze({
  connection: 'No answer from any host',
  failing: 'The host is failing',
  limiting: 'The host limits requests now',
  missing: 'Not found at the address',
  offline: 'This computer is offline',
  own: 'Python or R refused it',
  refused: 'The link is not public',
  refusing: 'The host refuses requests now',
  silent: 'The host stopped answering',
});

/** A read of a file's bytes, by its code (`BYTE_SOURCE_FAILURES`), where no host's answer says more. */
const BY_READ = Object.freeze({
  'changed': 'The file changed',
  'damaged': 'The copy kept here is damaged',
  'http': 'The host answered an error',
  'network': 'The host was not reached',
  'range-ignored': 'The host sends no parts of files',
  'rate-limited': 'The host limits requests now',
  'short-read': 'The host sent too little',
  'size-unknown': 'The host does not say its size',
  'stalled': 'The host stopped answering',
  'unavailable': 'The host is failing',
  'unreadable': 'The file could not be read',
});

/** The words of one failure itself, not of what caused it. */
function ownWords(error) {
  const { code, details } = /** @type {{code?: unknown, details?: {brief?: unknown, reason?: unknown, hostFault?: {code?: string}}}} */ (error);
  if (typeof details?.brief === 'string') return details.brief;
  if (typeof details?.reason === 'string' && Object.hasOwn(LAYOUT_REASONS, details.reason)) return LAYOUT_REASONS[details.reason];
  const fault = describeHostFault(error);
  if (fault !== null) {
    const rule = fault.kind === 'own' ? details?.hostFault?.code : undefined;
    return rule !== undefined && Object.hasOwn(BY_CODE, rule) ? BY_CODE[rule] : BY_HOST_FAULT[fault.kind];
  }
  if (typeof code !== 'string') return null;
  if (Object.hasOwn(BY_CODE, code)) return BY_CODE[code];
  if (Object.hasOwn(BY_READ, code)) return BY_READ[code];
  return BY_FAMILY.find(([start]) => code.startsWith(start))?.[1] ?? null;
}

/**
 * Why data did not open, in a few words, or null when only the failure's own
 * sentence says it: the words of the failure, else of what caused it.
 *
 * @param {unknown} error
 * @returns {string|null}
 */
export function refusalInBrief(error) {
  let at = error instanceof AggregateError && error.errors.length > 0 ? error.errors[0] : error;
  for (let depth = 0; at !== null && typeof at === 'object' && depth < 8; depth++) {
    const words = ownWords(at);
    if (words !== null) return words;
    const { cause, details } = /** @type {{cause?: unknown, details?: {cause?: unknown}}} */ (at);
    at = cause ?? details?.cause ?? null;
  }
  return null;
}
