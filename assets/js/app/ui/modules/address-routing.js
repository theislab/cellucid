/**
 * @fileoverview What the Session panel's address bar opens: a Cellucid
 * server (`cellucid serve`), linked data (a file, a Zarr store, a dataset
 * catalog, or a repository record a provider knows) or a session file
 * (`session/linked-session.js`).
 *
 * The decision is made from the text alone wherever the text settles it, in
 * this order:
 *
 * 1. A port number (`8765`) is a server on this computer:
 *    `http://localhost:8765`.
 * 2. An address without a scheme whose host is this computer (`localhost`,
 *    `127.0.0.1`, `[::1]`: `utils/loopback.js`) or that ends in a port (`lab-server:8765`) is a
 *    server reached over `http://`, unless its path names a file, store or
 *    catalog (rule 4: `127.0.0.1:8000/atlas.h5ad` is that file, read over
 *    `http://`).
 * 3. A provider's own form (`hf:user/repo`, `GSE123456`, a DOI, a CELLxGENE,
 *    Zenodo, Figshare, Google Drive, OneDrive, Dropbox, Hugging Face or
 *    GitHub address, `owner/repo/path`) is
 *    linked data.
 *    Any of these that names a session file (`.cellucid-session`) is that
 *    session.
 * 4. A web address that names a file or store (a name `data/input-formats.js`
 *    knows: `.h5ad`, `.zip`, `.zarr`; or `datasets.json`), carries a query
 *    string or a fragment is linked data.
 * 5. A web address of this computer with no path is a server.
 * 6. Any other web address is asked: a Cellucid server answers its health
 *    endpoint, and anything else (a folder of datasets on a web host, a file
 *    behind a download link) is linked data.
 *
 * So the same text always goes to the same place, and the one case the text
 * cannot settle is settled by what the address answers. The link of a
 * Cellucid page (`?data=…`) is itself no data: it is answered with the
 * address it opens (`pageLinkAnswer`), so that what is requested is always an
 * address the person, or an agent, has named and seen.
 *
 * @module ui/modules/address-routing
 */

import { getProviderRegistry } from '../../../data/sources/registry.js';
import { cellucidFileOfName, fileFormatOfName, folderFormatOfName } from '../../../data/input-formats.js';
import { isLoopbackHostname } from '../../../utils/loopback.js';
import { publicLink } from '../../../formats/io/link-credentials.js';
import { linkLeavesOutParts } from '../../../formats/io/link-text.js';

/** A port number, as `cellucid serve --port` takes it. */
function asPort(text) {
  if (!/^\d{1,5}$/.test(text)) return null;
  const port = Number(text);
  return port >= 1 && port <= 65535 ? port : null;
}

const SCHEMELESS_SERVER = /^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(\/[^?#]*)?$/i;
/** Whether a path names a dataset file, a store folder or a catalog. */
function namesData(pathname) {
  return fileFormatOfName(pathname) !== null || folderFormatOfName(pathname) !== null ||
    /\/datasets\.json$/i.test(pathname);
}

/** The one canonical spelling a server address is connected by. */
function serverBase(url) {
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

/**
 * A server address as a link's `remote` gives it (`http://localhost:8765/`,
 * `HTTP://Host:8765`), in the one canonical spelling the address bar
 * connects by (a trailing slash would refuse the link); text that is no
 * web address is returned as it is, for the server's validation to refuse.
 *
 * @param {string} text
 * @returns {string}
 */
export function canonicalServerAddress(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return text;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.search !== '' || url.hash !== '') return text;
  return serverBase(url);
}

function invalid(message) {
  return Object.freeze({ kind: 'invalid', message });
}

function server(url) {
  return Object.freeze({ kind: 'server', url });
}

/** What an opening of a dataset by its address says of a session file's: the action that opens it. */
export const SESSION_ADDRESS = 'This is the address of a session file, not of a dataset: session_open opens it, its dataset with it.';

/** Linked data, or a session file, by the name its address ends in. */
function link(value) {
  const session = cellucidFileOfName(value.replace(/[?#].*$/s, ''))?.id === 'session';
  return Object.freeze({ kind: session ? 'session' : 'link', value });
}

/**
 * What to open in place of the link of a Cellucid page (`url-state.js`),
 * which any host may serve: known by its path (a folder's or its
 * `index.html`, which are no data when they carry a query) and its
 * parameters. Null for any other address.
 *
 * @param {URL} url
 * @returns {string|null}
 */
function pageLinkAnswer(url) {
  const params = url.searchParams;
  if (!/\/(?:index\.html)?$/i.test(url.pathname)) return null;
  const answer = opens => `This is the link of a Cellucid page. It opens ${opens}`;
  const dataset = params.get('dataset');
  const session = params.get('session');
  if (session !== null && session !== '') return answer(`the session ${publicLink(session)}: open that address.`);
  const place = params.get('data') ?? params.get('remote') ??
    (params.get('source') === 'remote' || params.get('anndata') === 'true' ? serverBase(new URL('.', url)) : null);
  if (place !== null && place !== '') {
    const parts = [
      ...(dataset === null ? [] : [`its dataset "${dataset}"`]),
      ...(params.has('cells') ? [`cells ${params.get('cells')}`] : []),
    ];
    const open = linkLeavesOutParts(place) ? 'open the address after "data=" in it, which has more than is shown here' : 'open that address';
    return answer(`${publicLink(place)}${parts.length === 0 ? '' : ` (${parts.join(', ')})`}: ${open}.`);
  }
  if (params.get('source') === 'local-demo' && dataset !== null) return answer(`the sample dataset "${dataset}": open it by that name.`);
  return null;
}

/**
 * Decide what one typed address opens.
 *
 * @param {string} text
 * @param {{registry?: import('../../../data/sources/registry.js').ProviderRegistry}} [options]
 * @returns {Readonly<
 *   {kind: 'server', url: string} |
 *   {kind: 'link', value: string} |
 *   {kind: 'session', value: string} |
 *   {kind: 'ask', url: string, value: string} |
 *   {kind: 'invalid', message: string}
 * >} `ask`: a server when `url` answers as one, else the link `value`.
 */
export function routeAddress(text, { registry = getProviderRegistry() } = {}) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return invalid(
      'Type an address first: a link or id (a CELLxGENE link, GSE123456, a DOI, '
      + 'hf:user/repo, a file address) or a server (localhost:8765).'
    );
  }
  const value = text.trim();

  const port = asPort(value);
  if (port !== null) return server(`http://localhost:${port}`);

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const match = SCHEMELESS_SERVER.exec(value);
    if (match !== null) {
      const host = match[1].toLowerCase();
      if (match[2] !== undefined && asPort(match[2]) === null && registry.get(host) === null) {
        return invalid(`${match[2]} is not a port: a port is a number from 1 to 65535, as in localhost:8765.`);
      }
      const hasPort = match[2] !== undefined;
      // A path naming data is that data at the address, not a server.
      const pathNamesData = match[3] !== undefined && (namesData(match[3]) || link(match[3]).kind === 'session');
      // `zenodo:123` is a provider's short form, not a host and port.
      if ((isLoopbackHostname(host) || hasPort) && registry.get(host) === null && !pathNamesData) {
        return server(serverBase(new URL(`http://${value}`)));
      }
    }
    return link(value);
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    return link(value);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return link(value);
  const pageLink = pageLinkAnswer(url);
  if (pageLink !== null) return invalid(pageLink);
  let provider = null;
  try {
    provider = registry.resolve(value).provider;
  } catch {
    provider = null;
  }
  if (provider !== null && provider.id !== 'url') return link(value);
  if (
    link(url.pathname).kind === 'session' ||
    namesData(url.pathname) ||
    url.search !== '' ||
    url.hash !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    return link(value);
  }
  if (isLoopbackHostname(url.hostname)) {
    if (url.pathname === '/') return server(serverBase(url));
  }
  return Object.freeze({ kind: 'ask', url: serverBase(url), value });
}
