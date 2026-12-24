/**
 * A page whose thread is held, as a worker of WebKit meets it, on a virtual
 * clock (`virtual-time.mjs`): the page's thread hands over the worker's
 * requests, their answers and its messages to another worker, so while the
 * page is held none of them moves, though the worker's own timers run on.
 * What waited goes on once the page is free, in the order it came.
 *
 * `holds`: when the page is held, `[from, to]` in milliseconds from now.
 *
 * - `passes()`: resolves once what is handed to the page's thread now has
 *   passed it (at once while it is free).
 * - `echo(callback)`: a request of the worker's own that asks no host
 *   (`ResponseClock`'s `echo`): it passes the page's thread going and coming.
 * - `host(answerMs)`: a web host behind that page, `{fetch, asked, answered}`:
 *   `fetch` answers one byte `answerMs` after the request reached the host
 *   (null: never); `asked`, when each request reached it, one given up while
 *   the page held it too (the page sends what it was handed).
 *
 * @module tests/helpers/held-page
 */

export function heldPage(time, holds = []) {
  const from = time.now();
  const passes = async () => {
    const at = time.now() - from;
    const hold = holds.find(([start, end]) => at >= start && at < end);
    if (hold !== undefined) await time.sleep(from + hold[1] - time.now());
  };
  const page = {
    passes,
    echoes: 0,
    async echo(callback) {
      page.echoes++;
      await passes();
      await time.sleep(1);
      await passes();
      callback();
    },
    host(answerMs) {
      const asked = [];
      return {
        asked,
        async fetch(_url, { signal } = {}) {
          const given = new Promise((_, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          });
          const answered = (async () => {
            await passes();
            asked.push(time.now() - from);
            if (answerMs === null) await new Promise(() => {});
            await time.sleep(answerMs);
            await passes();
            return new Response(Uint8Array.of(7), { status: 200 });
          })();
          return Promise.race([given, answered]);
        },
      };
    },
  };
  return page;
}
