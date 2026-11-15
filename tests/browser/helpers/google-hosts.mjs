// What a spec that plays one of Google's script hosts answers with.
//
// Three scripts of Google's are loaded as a page loads any script of another
// site, without CORS: the analytics tag (www.googletagmanager.com), which the
// app's page loads, and the sign-in client (accounts.google.com/gsi/client)
// and the API loader (apis.google.com/js/api.js), which the sign-in window
// loads (`assets/auth/google.html`, a page served outside the isolation
// headers). A page served under an embedder policy
// (`Cross-Origin-Embedder-Policy: require-corp`) may have such an answer only
// when its host marks it for other sites, and Google's hosts do
// (`Cross-Origin-Resource-Policy: cross-origin`, read from the real hosts:
// the developer docs, record 39). A fixture that forgot the header is refused
// by a page under the policy in Firefox, which applies the policy to an
// answer a spec fulfils; Chromium and WebKit do not, so only Firefox would
// show it, and no engine would show a real host that stopped sending it.

/** The headers Google's script hosts send with a script, beside its type. */
export const GOOGLE_SCRIPT_HEADERS = Object.freeze({ 'Cross-Origin-Resource-Policy': 'cross-origin' });
