/**
 * The port of a server that a test starts for a page to open or to read.
 *
 * A browser refuses some ports whoever listens there, 1723 and 6000 among them
 * (`scripts/browser-test-ports.mjs`): the page's request fails at once, and its
 * `goto` with it. Linux and macOS give a free port far above them. Windows
 * gives any from the first it is set to, 1025 on GitHub's machines.
 */
import { isBrowserBlockedPort } from '../../../scripts/browser-test-ports.mjs';

/**
 * Have `server` listen on a free port that browsers open.
 *
 * @param {import('node:net').Server} server
 * @param {string|null} [host] - The address it listens at; null, every one of this machine
 * @returns {Promise<number>} The port
 */
export async function listenForBrowsers(server, host = '127.0.0.1') {
  for (;;) {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ port: 0, ...(host === null ? {} : { host }) }, () => {
        server.off('error', reject);
        resolve(undefined);
      });
    });
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    if (!isBrowserBlockedPort(port)) return port;
    await new Promise(resolve => server.close(resolve));
  }
}
