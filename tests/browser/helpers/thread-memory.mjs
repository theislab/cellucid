/**
 * What each thread of a page holds in array buffers, as its engine counts
 * them: the page and every worker the page started (the analysis pool's,
 * the reader's), each by the file it runs. Only Chromium says this of every
 * thread (its DevTools protocol, `Runtime.getHeapUsage`); elsewhere
 * `watchThreads` answers null. A worker a worker started (a decode worker)
 * is not among them.
 *
 * A worker's count is the bytes of the array buffers its engine holds for
 * it, a shared one included: on shared memory every worker that holds the
 * one arena counts all of it.
 */

/**
 * Watch the threads of `page`: `sample()` answers each thread's kind (the
 * name of the file it runs: `page`, `pool-worker`, `anndata-reader-worker`,
 * …) and the bytes of its array buffers; `close()` stops watching.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} browserName
 * @returns {Promise<{sample: () => Promise<Array<{kind: string, bytes: number}>>, close: () => Promise<void>}|null>}
 */
export async function watchThreads(page, browserName) {
  if (browserName !== 'chromium') return null;
  const cdp = await page.context().newCDPSession(page);
  /** By session: the kind of worker it reaches. @type {Map<string, string>} */
  const workers = new Map();
  /** By call: its session and what it answers to. A worker that ends answers its calls with null. @type {Map<number, {sessionId: string, resolve: (result: any) => void}>} */
  const pending = new Map();
  let nextId = 0;
  const settle = (id, result) => {
    const call = pending.get(id);
    if (call === undefined) return;
    pending.delete(id);
    call.resolve(result);
  };
  const call = (sessionId, method) => new Promise(resolve => {
    const id = ++nextId;
    pending.set(id, { sessionId, resolve });
    cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params: {} }) }).catch(() => settle(id, null));
  });
  cdp.on('Target.attachedToTarget', event => {
    if (event.targetInfo.type === 'worker') workers.set(event.sessionId, event.targetInfo.url.split('/').pop().split(/[.?]/)[0]);
  });
  cdp.on('Target.detachedFromTarget', event => {
    workers.delete(event.sessionId);
    for (const [id, { sessionId }] of [...pending]) if (sessionId === event.sessionId) settle(id, null);
  });
  cdp.on('Target.receivedMessageFromTarget', event => {
    const message = JSON.parse(event.message);
    settle(message.id, message.result ?? null);
  });
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  return {
    async sample() {
      const rows = [];
      const own = await cdp.send('Runtime.getHeapUsage').catch(() => null);
      if (own !== null) rows.push({ kind: 'page', bytes: own.backingStorageSize ?? 0 });
      const answers = await Promise.all([...workers].map(async ([sessionId, kind]) => ({ kind, usage: await call(sessionId, 'Runtime.getHeapUsage') })));
      for (const { kind, usage } of answers) if (usage !== null) rows.push({ kind, bytes: usage.backingStorageSize ?? 0 });
      return rows;
    },
    close: () => cdp.detach().catch(() => {}),
  };
}

/** The bytes the threads of `kind` hold together in `rows` (`watchThreads`' `sample`). */
export const bytesOfKind = (rows, kind) => rows.reduce((sum, row) => sum + (row.kind === kind ? row.bytes : 0), 0);
