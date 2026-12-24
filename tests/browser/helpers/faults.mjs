/**
 * The doors of `tests/helpers/fault-doors.mjs` in a page and in every
 * worker it starts: the app as deployed behind a relay of the test server
 * (`startAppWithDoors`), which sends each worker's bundle with the doors
 * before its code. No request is intercepted in the browser: Chromium takes
 * a worker whose script was played for one of another network, and refuses
 * what it asks of this one.
 *
 * @module tests/browser/helpers/faults
 */
import http from 'node:http';

import { DEPLOYED_BROWSER_TEST_HOST } from '../../../scripts/browser-test-ports.mjs';
import { installFaultDoors } from '../../helpers/fault-doors.mjs';
import { APP_HOST, APP_PORT } from './origins.mjs';

const WORKER_BUNDLE = /^\/assets\/workers\/[^/?]+-worker\.[0-9a-f]+\.js(?:\?.*)?$/;

/**
 * The app as deployed, its workers with the doors. Stop it with `stop`.
 *
 * @param {{doors?: string[]|null}} [options] - only these (`installFaultDoors`)
 * @returns {Promise<{origin: string, putDoors: (context: import('@playwright/test').BrowserContext, fault?: object|null) => Promise<void>,
 *   stop: () => Promise<void>}>} `putDoors`: into every page of `context`, with `fault` armed as each document
 *   starts, for what fails while the page opens
 */
export async function startAppWithDoors({ doors = null } = {}) {
  const inWorker = Buffer.from(`(${installFaultDoors})(${JSON.stringify({ thread: 'worker', doors })});\n`);
  const server = http.createServer((request, response) => {
    const headers = { ...request.headers, host: `${DEPLOYED_BROWSER_TEST_HOST}:${APP_PORT}`, 'accept-encoding': 'identity' };
    const asked = http.request({ host: APP_HOST, port: APP_PORT, method: request.method, path: request.url, headers }, answer => {
      const prefix = WORKER_BUNDLE.test(request.url) && answer.statusCode === 200 ? inWorker : null;
      const sent = { ...answer.headers };
      if (prefix !== null && sent['content-length'] !== undefined) sent['content-length'] = String(Number(sent['content-length']) + prefix.length);
      response.writeHead(answer.statusCode, sent);
      if (prefix !== null && request.method !== 'HEAD') response.write(prefix);
      answer.pipe(response);
    });
    asked.on('error', () => response.destroy());
    request.pipe(asked);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, APP_HOST, resolve));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    origin: `http://${DEPLOYED_BROWSER_TEST_HOST}:${port}`,
    async putDoors(context, fault = null) {
      const inPage = `(${installFaultDoors})(${JSON.stringify({ doors })})`;
      await context.addInitScript({ content: fault === null ? `${inPage};` : `${inPage}.arm(${JSON.stringify(fault)});` });
    },
    async stop() {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

/** From now on the `n`-th passage of `door` in `thread` fails as `how` says. */
export const armFault = (page, fault) => page.evaluate(given => window.__faults.arm(given), fault);
export const disarmFaults = page => page.evaluate(() => window.__faults.disarm());
/** The passages of every thread (`<thread> <door>`), and what failed: `{counts, fired, workers}`. */
export const faultReport = page => page.evaluate(() => window.__faults.report());
