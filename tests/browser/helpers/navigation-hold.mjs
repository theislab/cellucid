/**
 * In WebKit, a navigation that can cross from a document that is not
 * cross-origin isolated to one that is, or back, is held at its document
 * request until this process has seen it: a page's navigation from
 * `about:blank` (its first, or the first after `setContent`), and an open
 * page's next one after the run's isolation cookie changed (`serveIsolated`,
 * `isolation.mjs`). Only the navigations this process asks for are held
 * (`goto`, `reload`, `goBack`, `goForward`); one a page starts itself, and a
 * window a page opens, are not.
 *
 * Playwright's WebKit (Playwright 1.65, WebKit r2388) can cancel such a
 * navigation by itself. When the document's answer carries
 * `Cross-Origin-Opener-Policy`, the network process moves the load to a new
 * web process (a browsing context group switch), while the page's old web
 * process reports that it started the same load. The two reports come from
 * two processes; when the old process's arrives second, the UI process takes
 * it for a new navigation and cancels the one in the new process
 * (`WebPageProxy::didStartProvisionalLoadForFrameShared`: "If the page starts
 * a new main frame provisional load, then cancel any pending one in a
 * provisional process"), and the page stays where it was with nothing
 * pending. Playwright reads that cancel before it knows the navigation's
 * document and drops it (`WKPage.handleProvisionalLoadFailed`), so the
 * navigation never ends.
 *
 * A held request orders the two. The old web process sends its report before
 * it asks for the document (`FrameLoader::prepareForLoadStart`, then
 * `startLoadingMainResource`), on the connection to the UI process that also
 * carries the request this process is shown, and the network process gets the
 * request only after this process lets it go.
 *
 * The hold is a route of the context, there from just before such a
 * navigation is asked for until its document request has passed (or the
 * navigation has ended, for one that asks for nothing, as a restore from the
 * page cache): while it is there every request of the context passes through
 * this process and WebKit's HTTP cache is off, so it is there for nothing
 * else. The navigation is asked for once Playwright has answered the route,
 * which it does when the browser intercepts for every page of the context.
 * Adding or taking away the route and making a page take turns: a page made
 * while the browser hears of the route can be missed both by the route and
 * by the page's own start. It is the context's because a context route is the
 * last one a request meets, so taking it away while a request is in flight
 * lets that request go on once, where taking a page's last route away hands
 * it on to the context's routes a second time (Playwright 1.65). Developer
 * doc 38 has the mechanism, how it was found, and the runs.
 */

/** The navigations a test asks of a page. */
const NAVIGATIONS = ['goto', 'reload', 'goBack', 'goForward'];

/** The hold of each context, in WebKit. */
const holds = new WeakMap();

const anyAddress = () => true;

/** The page a request is of, or null: a worker's, or a window's first, which comes before Playwright knows its frame (`frame()` throws then). */
function pageOf(request) {
  if (request.serviceWorker()) return null;
  try {
    return request.frame().page();
  } catch {
    return null;
  }
}

function hold(context) {
  /** The pages whose held navigation's document request has not passed. */
  const waiting = new Set();
  /** The pages whose next navigation is held wherever they are (`serveIsolated`). */
  const crossing = new WeakSet();
  const prepared = new WeakSet();
  let route = null;
  let armed = Promise.resolve();
  let turn = Promise.resolve();
  const inTurn = work => {
    const done = turn.then(work);
    turn = done.catch(() => {});
    return done;
  };
  const ensure = () => {
    if (route === null) {
      const handler = held => handle(held);
      route = handler;
      armed = inTurn(() => context.route(anyAddress, handler));
    }
    return armed;
  };
  const release = page => {
    waiting.delete(page);
    if (waiting.size > 0 || route === null) return;
    const handler = route;
    route = null;
    inTurn(() => context.unroute(anyAddress, handler)).catch(() => {});
  };
  const handle = held => {
    const request = held.request();
    const page = pageOf(request);
    if (page !== null && waiting.has(page) && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      release(page);
    }
    return held.fallback();
  };
  const prepare = page => {
    if (prepared.has(page)) return;
    prepared.add(page);
    for (const name of NAVIGATIONS) {
      const navigate = page[name];
      page[name] = async function heldNavigation(...args) {
        if (page.url() !== 'about:blank' && !crossing.has(page)) return navigate.apply(this, args);
        crossing.delete(page);
        waiting.add(page);
        try {
          await ensure();
          return await navigate.apply(this, args);
        } finally {
          release(page);
        }
      };
    }
  };
  const newPage = context.newPage;
  context.newPage = function newPageInTurn(...options) {
    return inTurn(() => newPage.apply(this, options));
  };
  for (const page of context.pages()) prepare(page);
  context.on('page', prepare);
  return page => {
    crossing.add(page);
  };
}

/** Hold, from now on, each navigation from `about:blank` that a page of `context` is asked for, in WebKit. */
export function holdFirstNavigations(context, browserName) {
  if (browserName !== 'webkit' || holds.has(context)) return;
  holds.set(context, hold(context));
}

/** Hold the next navigation each open page of `context` is asked for (in WebKit), wherever the page is. */
export function holdNextNavigations(context) {
  const cross = holds.get(context);
  if (cross === undefined) return;
  for (const page of context.pages()) cross(page);
}
