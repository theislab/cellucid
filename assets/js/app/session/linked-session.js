/**
 * @fileoverview A session behind a link (`?session=<address>`): its start is
 * read first, so what it is of (its dataset, its cells) is said before its
 * data or the rest of it are asked for.
 *
 * It is somebody else's file. It takes the path a session file chosen by
 * hand takes, with the same checks (`history-file.js`, the history model),
 * and does less unasked: nothing long is computed for it, no server on this
 * computer or its network is read for it, and it is not kept in this browser
 * until the person adds to it (`ui/modules/session-controls.js`
 * `openLinkedSession`).
 *
 * @module session/linked-session
 */

import { explainedFailure } from '../../data/data-source.js';
import { sessionFileOfLink } from '../../data/link-source.js';
import { isCancellation } from '../../utils/abort.js';
import { formatBytes, formatCountOf } from '../../utils/format-units.js';
import { isLocalNetworkHost } from '../../utils/loopback.js';
import { readHistoryFileManifest } from './history-file.js';
import { describeLoadFailure, describeSessionDataset } from './session-serializer.js';

/** The origin of a web address; null for anything else (a provider's own short form). */
const originOf = address => (/^https?:/i.test(address) && URL.canParse(address) ? new URL(address).origin : null);

/** The ending of a session file, which its name is said without. */
const ENDING = /\.cellucid-session$/i;

/**
 * @typedef {Object} LinkedSession
 * @property {string} locator - The link with any access key it carries: for the page's address alone
 * @property {string} publicLocator - The link as it is shown and shared
 * @property {string} name - Its file's name, without the ending
 * @property {string} from - Where it is from and its size, as one line says them
 * @property {string} savedOn - The dataset it was saved on, as one line says it
 * @property {import('../../data/linked-file.js').StreamedFile} source
 * @property {ReturnType<typeof describeSessionDataset>} described
 * @property {boolean} stepsOnly - It holds steps to run, and nothing to show before they are
 * @property {() => void} close
 */

/** "Pancreas (12,345 cells)", the dataset a session was saved on; its file's name where it has none of its own. */
export function savedOn({ name, source, header }) {
  const called = name ?? (source?.kind === 'file' ? source.name : null) ?? 'a dataset';
  return `${called} (${formatCountOf(header.datasetFingerprint.cellCount, 'cell')})`;
}

/**
 * What an opening of a linked session is titled: the session, the dataset it
 * was saved on, and where that is read from when it is another place than
 * the session's, said before anything there is asked for.
 *
 * @param {LinkedSession} session
 */
export function openingTitleOf({ name, locator, described }) {
  const { source } = described;
  const address = source?.kind === 'remote' ? source.url : source?.kind === 'link' ? source.locator : null;
  const place = address === null ? null : originOf(address) === null ? address : new URL(address).host;
  const elsewhere = place !== null && (originOf(address) === null || originOf(address) !== originOf(locator));
  return `the session "${name}", saved on ${savedOn(described)}${elsewhere ? ` at ${place}` : ''}`;
}

/**
 * @param {string} input - A link, as `?data=` takes one
 * @param {{signal?: AbortSignal|null, progress?: {step: (text: string) => void}, onBytes?: (arrived: number, total: number|null) => void,
 *   registry?: import('../../data/sources/registry.js').ProviderRegistry}} [options]
 * @returns {Promise<LinkedSession>} Rejects with a sentence for the person
 */
export async function readLinkedSession(input, options = {}) {
  const { locator, publicLocator, host, file } = await sessionFileOfLink(input, options);
  try {
    const manifest = await readHistoryFileManifest(file.source);
    const described = describeSessionDataset(manifest);
    return Object.freeze({
      locator,
      publicLocator,
      name: file.source.name.replace(ENDING, ''),
      from: `From ${host} · ${formatBytes(file.source.size)}`,
      savedOn: `Saved on ${savedOn(described)}`,
      source: file.source,
      described,
      stepsOnly: manifest.scope.content === 'steps',
      close: file.close,
    });
  } catch (error) {
    file.close();
    if (isCancellation(error)) throw error;
    throw Object.assign(
      explainedFailure(`The session "${file.source.name}" at ${host}: ${describeLoadFailure(error).message}`, 'link-session-unread', 'link'),
      { cause: error },
    );
  }
}

/**
 * Where a session's data lie when that is this computer or its network, and
 * neither the page nor the session itself is from there: the host, else
 * null. A page asks before it reads such a place because a file named it.
 *
 * @param {object|null} source - `session/dataset-source-record.js`
 * @param {string} locator - Where the session is from
 * @param {string} [page] - The page's own origin
 * @returns {string|null}
 */
export function localHostOf(source, locator, page = globalThis.location?.origin ?? '') {
  const address = source?.kind === 'remote' ? source.url : source?.kind === 'link' ? source.locator : null;
  if (address === null || !URL.canParse(address)) return null;
  const { protocol, hostname, host, origin } = new URL(address);
  if ((protocol !== 'http:' && protocol !== 'https:') || origin === page || origin === originOf(locator)) return null;
  return isLocalNetworkHost(hostname) ? host : null;
}
