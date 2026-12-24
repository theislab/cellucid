/**
 * @fileoverview Browser capabilities the community annotation UI depends on.
 *
 * External navigation is refused rather than degraded: a non-HTTPS or
 * non-canonical URL is not opened.
 *
 * @module ui/modules/community-annotation/browser-integration
 */

export function openExternal(url) {
  if (
    typeof url !== 'string' ||
    !url ||
    /^\s|\s$/.test(url)
  ) {
    return false;
  }
  if (typeof URL.canParse !== 'function') {
    throw Object.assign(new TypeError('External navigation requires URL.canParse()'), { code: 'url-can-parse-unavailable' });
  }
  if (!URL.canParse(url)) {
    return false;
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.toString() !== url) return false;
  if (typeof window.open !== 'function') {
    throw Object.assign(new TypeError('External navigation requires window.open()'), { code: 'window-open-unavailable' });
  }
  // `window.open` with the `noopener` feature returns null whether or not a
  // window opened (HTML: "the window open steps", noopener), so it cannot
  // tell a blocked popup from an opened one. Open a blank window instead: null
  // means the browser refused it; otherwise cut its opener (what `noopener`
  // gives) before it navigates to the external page, so that page can never
  // reach this one.
  const opened = window.open('about:blank', '_blank');
  if (opened === null || opened === undefined) return false;
  opened.opener = null;
  opened.location.replace(parsed.toString());
  return true;
}
