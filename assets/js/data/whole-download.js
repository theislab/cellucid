/**
 * A remote file whose host serves no parts of it (it ignores range
 * requests, or content-codes the file: `describeRemoteFile`'s
 * `transport: 'download'`), made ready for the reader, from a link or a
 * dataset catalog alike:
 *
 * 1. a store an earlier read of a format that is one stream kept
 *    (`transcode/space.js`) opens without downloading anything;
 * 2. else a download of it this browser kept opens from there;
 * 3. else it is downloaded whole, once, into this browser's storage as it
 *    arrives (`downloadRemoteFile`: asked again while its host is busy,
 *    watched for silence, and, when its body is cut short, going on from the
 *    byte it stopped at where its host serves ranges, else from its start), the opening saying so up front with how much and why
 *    (`whole-read-notice.js`), its bytes counted into the Transfers log as
 *    they arrive (under the key its reader counts under: the page's, or a
 *    reference's own), a failure asked again said there.
 *
 * The reader then reads the kept copy under the remote file's own identity
 * (`downloaded`, `anndata/open.js`), so the store transcoded from it is
 * found again by that identity; once such a store is kept for later visits,
 * the download is removed (`afterWholeFileOpened`), unless the store reads
 * its arrays from it (an uncompressed R file). A dataset catalog's listing
 * only reads what was kept (`keptCopyOf`): it never downloads a file whole.
 *
 * Before a download starts (nothing of it kept), with its size known, the
 * opening's own asker is asked (`opening.confirmWhole`: a reader that is not
 * the page's, a reference a computation reads, asks the person as its run
 * does), else the page's download gate (`setWholeDownloadGate`): the app
 * asks the person there when an agent opened the dataset
 * (`app/ui/modules/dataset-open-action.js`). A refusal ends the opening as
 * canceled, so what was open stays open. Both say it in one phrase
 * (`wholeDownloadWhat`).
 *
 * @module data/whole-download
 */

import { findKeptDownload, keptStoreManifest, keptWhere, releaseKeptDownload } from './anndata/transcode/space.js';
import { downloadRemoteFile } from './sources/remote-file.js';
import { getOpeningProgress } from './opening-progress.js';
import { getTransferLog } from './transfer-log.js';
import { inputFormat, isInputFormatId } from './input-formats.js';
import { compressedCopyNote, wholeDownloadNote } from './whole-read-notice.js';
import { formatBytes, formatCountOf } from '../utils/format-units.js';

/**
 * Who is asked before a whole download starts, or null: `gate({name, url,
 * bytes, why, signal})` resolves to let it start, and throws (a
 * cancellation) to stop the opening. Bytes are null when the host sends the
 * file content-coded (its size is not known before it arrives).
 *
 * @type {((download: {name: string, url: string, bytes: number|null, why: string, signal: AbortSignal|null}) => Promise<void>)|null}
 */
let downloadGate = null;

/**
 * Set who is asked before a whole download starts (one at a time); returns
 * the remover, which removes only this gate.
 *
 * @param {(download: {name: string, url: string, bytes: number|null, why: string, signal: AbortSignal|null}) => Promise<void>} gate
 * @returns {() => void}
 */
export function setWholeDownloadGate(gate) {
  if (typeof gate !== 'function') throw new TypeError('A whole download gate is a function.');
  if (downloadGate !== null) throw new Error('A whole download gate is set already.');
  downloadGate = gate;
  return () => {
    if (downloadGate === gate) downloadGate = null;
  };
}

/**
 * What a whole download does, as the person is asked about it: "downloads
 * the whole file <name> (<size>) into this browser: <why>" (all of it when
 * its size is not known before it arrives).
 *
 * @param {{name: string, bytes: number|null, why: string}} download
 * @returns {string}
 */
export function wholeDownloadWhat({ name, bytes, why }) {
  return `downloads the whole file ${name} (${bytes === null ? 'all of it' : formatBytes(bytes)}) into this browser: ${why}`;
}

/**
 * Why a remote file is downloaded whole (`transport: 'download'`), in a few
 * words. A file whose ranges cannot be read while the whole file can
 * (`contentCoded`) has one of two causes the page cannot tell apart, since
 * it cannot see the answer's `Content-Encoding`: both are said.
 */
export function downloadReason(resource, host = new URL(resource.url).host) {
  if (resource.compression !== undefined) return 'it is a gzip-compressed copy, which has no index a part could be found by';
  return resource.contentCoded === true
    ? `${host} compresses it for transfer (Content-Encoding) or sends all of it when a part is asked for, so no part of it can be read on its own`
    : `${host} does not serve parts of files`;
}

/** Whether a format is one stream, transcoded into a kept store of its own. */
function transcoded(format) {
  return isInputFormatId(format) && inputFormat(format).access === 'stream';
}

/**
 * The remote file as the reader opens it from what this browser kept of it,
 * without downloading anything: unchanged when a kept store of it opens
 * without it (a format that is one stream), with its kept download
 * (`downloaded`, with its page checksums `downloadedChecks`, which every
 * read of it is checked against) otherwise; null when nothing is kept, and
 * undefined where the storage did not say so in time.
 *
 * @param {{url: string, name: string, size: number, identity?: Object}} resource
 * @param {{format?: string|null}} [options]
 * @returns {Promise<Object|null|undefined>}
 */
export async function keptCopyOf(resource, { format = null } = {}) {
  const identity = resource.identity ?? null;
  const manifest = transcoded(format) ? await keptStoreManifest(identity) : null;
  if (manifest && manifest.whole !== false) return resource;
  const kept = await findKeptDownload(identity, resource.name);
  if (kept) return Object.freeze({ ...resource, size: kept.file.size, downloaded: kept.file, downloadedChecks: kept.checks });
  return manifest === undefined ? undefined : kept;
}

/**
 * The remote file as the reader opens it: what this browser kept of it
 * (`keptCopyOf`), else its download, made now.
 *
 * @param {{url: string, name: string, size: number, identity?: Object, contentCoded?: boolean}} resource
 * @param {{format?: string|null, title?: string|null, signal?: AbortSignal|null,
 *   opening?: {step?: (text: string) => void, notice?: (text: string|null) => void,
 *     confirmWhole?: ((download: {name: string, url: string, bytes: number|null, why: string, signal: AbortSignal|null}) => Promise<void>)|null}|null,
 *   transferKey?: string}} [options]
 *   `format`: the input format id it is opened as; `title`: the name it is
 *   opened under, which a kept download is listed by; `opening`: the opening
 *   that shows it (the opening under way by default), with who is asked
 *   before a download starts (`confirmWhole`, a reader's own; the page's
 *   gate when it names none); `transferKey`: the
 *   key its bytes are counted under in Transfers (`transfer-log.js`): its
 *   URL by default, the page's entry of it; a reader with an entry of its
 *   own names that entry's (a reference's, `referenceTransferKey`), so the
 *   page's entry of the same file never counts them
 * @returns {Promise<Object>}
 */
export async function wholeFileOf(resource, { format = null, title = null, signal = null, opening = null, transferKey = resource.url } = {}) {
  const kept = await keptCopyOf(resource, { format });
  if (kept) return kept;
  const identity = resource.identity ?? null;
  const notice = text => (opening?.notice ?? (value => getOpeningProgress().notice(value)))(text);
  const step = text => (opening?.step ?? (value => getOpeningProgress().step(value)))(text);
  const host = new URL(resource.url).host;
  const size = resource.contentCoded === true ? null : resource.size;
  const gate = opening?.confirmWhole ?? downloadGate;
  if (gate !== null) await gate({ name: resource.name, url: resource.url, bytes: size, why: downloadReason(resource, host), signal });
  step(`Downloading the whole file${size === null ? '' : ` (${formatBytes(size)})`}: ${downloadReason(resource)}`);
  const where = await keptWhere(identity);
  notice(resource.compression !== undefined
    ? compressedCopyNote({ name: resource.name, bytes: size, ...where })
    : wholeDownloadNote({ host, why: downloadReason(resource, 'its host'), bytes: size, ...where }));
  let here = 0;
  const { file, checks } = await downloadRemoteFile(resource, {
    title,
    signal,
    onBytes: received => {
      if (received < here) getTransferLog().startOver(transferKey, here);
      else getTransferLog().record(transferKey, { bytes: received - here, requests: here === 0 ? 1 : 0 });
      here = received;
    },
    // A failure asked again (a busy host, a stall, a body cut short): said, not hidden.
    onRetry: (error, attempts) => getTransferLog().retrying(transferKey, `${error.message} Asked ${formatCountOf(attempts, 'time')} so far.`),
  });
  return Object.freeze({ ...resource, size: file.size, downloaded: file, downloadedChecks: checks });
}

/**
 * Once files read through `wholeFileOf` opened: their downloads are removed
 * when the dataset's store is kept for later visits and read nothing from
 * them (`conversion`: a format that is one stream, read whole; an
 * uncompressed R file's store reads its arrays from its download, which then
 * stays). Never throws.
 *
 * @param {Iterable<Object>} resources - What `wholeFileOf` returned (the files of a set)
 * @param {import('./anndata/transcode/session.js').Conversion|null} conversion - The opened dataset's
 */
export async function afterWholeFileOpened(resources, conversion) {
  if (conversion?.kept !== 'opfs' || conversion.persistent !== true || conversion.whole === false) return;
  for (const resource of resources) {
    if (resource?.downloaded === undefined) continue;
    await releaseKeptDownload(resource.identity ?? null).catch(() => {});
  }
}
