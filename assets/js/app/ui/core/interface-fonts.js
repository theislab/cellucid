/**
 * @fileoverview The interface font's faces, loaded as the app starts.
 *
 * Inter comes as two faces (`assets/css/base/_fonts.css`): Latin, and the
 * characters beyond it the interface writes, the second declared with its
 * `unicode-range`. The engine loads a face only once text needs it, and lays
 * that first text out meanwhile with the next family of `--font-sans`,
 * searching the system's fonts for any character that family lacks: the work
 * the face exists to spare (`scripts/interface-text.mjs`). Both are preloaded
 * by the page; asking for them here has each loaded before the interface
 * writes its first symbol.
 *
 * @module ui/core/interface-fonts
 */

/** The family every interface text is set in (`--font-sans`). */
const INTERFACE_FAMILY = 'Inter';

/**
 * Load every face of the interface family the page declares. A face that
 * cannot load leaves its text to the next family, as the stylesheet does
 * without this call; nothing else waits on it.
 *
 * @param {Document} [doc]
 */
export function loadInterfaceFonts(doc = document) {
  for (const face of doc.fonts ?? []) {
    if (face.family.replace(/^["']|["']$/g, '') !== INTERFACE_FAMILY || face.status !== 'unloaded') continue;
    face.load().catch(() => {});
  }
}
