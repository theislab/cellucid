// A service worker of other code than the site's own, registered for the
// whole application (`code-cache.spec.mjs`): it takes over at once and
// answers every worker's script as a host that declares no embedder policy
// would, which is what a code cache written before the host sent one does
// with the copies it kept. A page under the policy starts no worker from
// such an answer in Chromium and Firefox.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !/\/assets\/workers\/[^/]+\.js$/.test(new URL(request.url).pathname)) return;
  event.respondWith((async () => {
    const answered = await fetch(request);
    const headers = new Headers(answered.headers);
    headers.delete('Cross-Origin-Embedder-Policy');
    return new Response(answered.body, { status: answered.status, statusText: answered.statusText, headers });
  })());
});
