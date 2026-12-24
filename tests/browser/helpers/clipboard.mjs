/**
 * A clipboard that keeps every text copied, in order (`window.__copied`), the
 * same in every engine: an init script (`page.addInitScript(installClipboard)`).
 */
export function installClipboard() {
  window.__copied = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { window.__copied.push(text); } },
  });
}
