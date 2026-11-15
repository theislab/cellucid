/**
 * @fileoverview The embedder policy this page (or worker) was answered with.
 *
 * A host may serve Cellucid under `Cross-Origin-Embedder-Policy`, to make
 * its tabs cross-origin isolated. The policy binds every page it is sent
 * to, isolated or not, and `crossOriginIsolated` does not say it:
 *
 * - a framed page (a notebook widget, a viewer pane, an embed) is not
 *   isolated when the page around it is not, and is bound by the policy all
 *   the same;
 * - a page isolated under `credentialless` is isolated and may take what
 *   `require-corp` refuses.
 *
 * No interface tells a context the headers it was created from, so the
 * policy is read where it is written: in the headers the host answers this
 * context's own address with, asked for once and only by whoever needs it
 * (a failure path today: `data/sources/remote-file.js`). The developer docs'
 * record 39 has the measurements.
 *
 * @module utils/embedder-policy
 */

import { awaitWithSignal, isCancellation } from './abort.js';

/** The policy each address was answered with (`embedderPolicy`), by address. @type {Map<string, Promise<string|null>>} */
const answered = new Map();

/**
 * The policy a host's answer declares: the header's token (`require-corp`,
 * `credentialless`, `unsafe-none`), without its parameters; null when the
 * answer has no such header.
 *
 * @param {Headers} headers
 * @returns {string|null}
 */
export function embedderPolicyOf(headers) {
  const token = headers.get('Cross-Origin-Embedder-Policy')?.split(';')[0].trim() ?? '';
  return token === '' ? null : token;
}

/**
 * The embedder policy of this page or worker: what its host answers its own
 * address with now, which is what it was created under unless the host's
 * configuration changed since. Null where the host sends none, where there
 * is no address (outside a browser), where the context is not a secure one
 * (a browser applies no embedder policy to a page of plain `http` at a name
 * other than this machine's, whatever its host sends), and while the host
 * cannot be asked; an answer is kept for the life of the context, a failure
 * to ask is not.
 *
 * @param {{ fetchImpl?: typeof fetch, locationRef?: {origin: string, pathname: string}|undefined, secureContext?: boolean|undefined, signal?: AbortSignal|null }} [options]
 * @returns {Promise<string|null>}
 */
export async function embedderPolicy({
  fetchImpl = globalThis.fetch,
  locationRef = globalThis.location,
  secureContext = globalThis.isSecureContext,
  signal = null,
} = {}) {
  if (typeof locationRef?.pathname !== 'string' || typeof fetchImpl !== 'function') return null;
  if (secureContext === false) return null;
  // The address without its query and fragment: the app rewrites both, and
  // the host's headers do not follow them.
  const address = `${locationRef.origin}${locationRef.pathname}`;
  let asking = answered.get(address);
  if (asking === undefined) {
    const asked = (async () => {
      const response = await fetchImpl(address, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return embedderPolicyOf(response.headers);
    })();
    answered.set(address, asked);
    // A failure to ask is no answer: whoever needs it next asks again.
    asked.catch(() => {
      if (answered.get(address) === asked) answered.delete(address);
    });
    asking = asked;
  }
  try {
    // The request is every asker's: an asker's signal ends its own wait only.
    return await awaitWithSignal(asking, signal);
  } catch (error) {
    if (isCancellation(error)) throw error;
    return null;
  }
}
