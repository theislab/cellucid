/**
 * The pointer as Safari on macOS has it, in every engine: a press gives a
 * button, a link, a checkbox or a slider no focus. What had the focus loses it,
 * and what the control stands in takes it if it can (a dialog), else the page.
 * Playwright's WebKit on Linux focuses what is pressed, as Chromium and Firefox
 * do, so a walk that must hold in Safari says so with this.
 *
 * The press's own default is stopped, which is what gives the focus; whether
 * the app stopped it is still read off the event. A slider moves by that
 * default, so it is let through and the focus taken after it.
 *
 * @module tests/browser/helpers/press-without-focus
 */

/**
 * From here on, in the page as it is open now.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function pressWithoutFocus(page) {
  await page.evaluate(() => {
    const WORKED = 'button, summary, a[href], input:is([type="checkbox"], [type="radio"], [type="range"])';
    let settle = () => {};
    addEventListener('mousedown', event => {
      const control = event.target.closest(WORKED);
      if (control === null) return;
      if (control.type !== 'range') {
        let stoppedByTheApp = false;
        event.preventDefault();
        Object.defineProperties(event, {
          defaultPrevented: { get: () => stoppedByTheApp },
          preventDefault: { value: () => { stoppedByTheApp = true; } },
        });
      }
      settle = () => {
        settle = () => {};
        if (event.defaultPrevented) return;
        document.activeElement?.blur();
        control.parentElement.closest('dialog, [tabindex]')?.focus({ preventScroll: true });
      };
      // After the listeners of the press, and in any case before those of its release.
      setTimeout(() => settle(), 0);
    }, true);
    addEventListener('mouseup', () => settle(), true);
  });
}
