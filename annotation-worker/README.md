# `annotation-worker/`: the community annotation Worker

**Owns:** the Cloudflare Worker between the community annotation panel and GitHub
(`https://api.cellucid.com`): GitHub sign-in (OAuth with PKCE), a fixed set of repository
operations, two GraphQL reads it writes itself, and one lookup in the Cell Annotation
Platform. It keeps nothing: no accounts, no stored tokens, no dataset bytes.

**Entry point:** `worker.js` (its `fetch` handler). The page never imports it.

**Shared with the page**, each from its home under `assets/js/`: the version, the routes, the
headers and the callback fragment (`app/community-annotations/worker-contract.js`), the wire
format's sizes (`wire-contract.js`), GitHub names (`github-reference.js`), and helpers of
`utils/`. The page's side is `app/community-annotations/` (`worker-request.js`, `github-auth.js`,
`cap-api.js`).

**Deployed by the owner** from `wrangler.community-annotations.jsonc`, at the repository's root;
`npm run test:worker-bundle` builds it without deploying. How to run one's own:
`docs/github-oauth-cloudflare-setup.md`.

**Its tests:** `tests/community-annotation-worker*.test.mjs`,
`tests/community-annotation-cap-worker-contract.test.mjs`,
`tests/community-annotation-operation-header-contract.test.mjs`, and
`tests/browser/community-annotation-oauth-worker-lifecycle.spec.mjs`.
