/**
 * A datasets host a browser spec starts (`browser/helpers/datasets-host.mjs`)
 * stops at once whatever its connections are doing (`stopServing`).
 * `server.close()` alone waits until every request and answer on its
 * connections has ended, and Node times out no request once a server is
 * closing: a spec that stops its host while its page still holds a request
 * would wait for it for good, since the page is retired only after the
 * test's body, and past the bound of the CI step that runs it.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';

import { serveDatasets, stopServing } from './browser/helpers/datasets-host.mjs';
import { until } from './helpers/until.mjs';

test('a datasets host stops with a request under way: the connection is cut, the stop is not held by it', async () => {
  const server = await serveDatasets();
  const accepted = [];
  server.on('connection', socket => accepted.push(socket));
  const client = net.connect(server.address().port, '127.0.0.1');
  client.on('error', () => {});
  const cut = new Promise(resolve => client.once('close', resolve));
  await new Promise(resolve => client.once('connect', resolve));
  // A request whose headers have not ended: the host has begun it and waits for the rest.
  client.write('GET /datasets.json HTTP/1.1\r\nHost: 127.0.0.1\r\n');
  await until(() => accepted.length === 1 && accepted[0].bytesRead > 0, 'the request begun on the host');
  await stopServing(server);
  await cut;
  assert.equal(server.listening, false, 'the host takes no new connection');
});
