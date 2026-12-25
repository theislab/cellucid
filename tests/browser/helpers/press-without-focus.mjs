/**
 * The pointer as Safari on macOS has it, in every engine: a press gives a
 * button, a link, a checkbox or a slider no focus, unless it names a
 * `tabindex` itself. What had the focus loses it, and what the control stands
 * in takes it if it can (a dialog, a `summary`), else the page. Playwright's
 * WebKit on Linux focuses what is pressed, as Chromium and Firefox do; every
 * page of it runs with this (`focus-as-on-a-mac.mjs`), and a walk that must
 * hold in Safari says so with `pressWithoutFocus`, which has it in the other
 * two too.
 *
 * The press's own default is stopped, which is what gives the focus; whether
 * the app stopped it is still read off the event. A slider moves by that
 * default, so it is let through and the focus taken after it.
 *
 * A control pressed by its label keeps the engine's own rule.
 *
 * @module tests/browser/helpers/press-without-focus
 */

/** The mark of a window that has it (`init-scripts.mjs`): a second listener would undo the first. */
export const PRESSES_GIVE_NO_FOCUS = '__cellucidPressesGiveNoFocus';

/** The page's part: sent by its text, so it uses nothing from outside. */
export function pressesGiveNoFocus() {
  const WORKED = ':is(button, a[href], input:is([type="checkbox"], [type="radio"], [type="range"])):not([tabindex])';
  let settle = () => {};
  let pressedLast = false;
  addEventListener('mousedown', event => {
    const control = event.target instanceof Element ? event.target.closest(WORKED) : null;
    if (control === null) return;
    if (!control.matches('a')) pressedLast = true;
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
      control.parentElement.closest('dialog, summary, [tabindex]')?.focus({ preventScroll: true });
    };
    // After the listeners of the press, and in any case before those of its release.
    setTimeout(() => settle(), 0);
  }, true);
  addEventListener('mouseup', () => settle(), true);

  // Though it gave no focus, the press of a form's control counts as what moved it last (`setLatestFocusTrigger`): what
  // a script focuses next shows no ring, until a key is pressed. A field that is typed in always shows its own.
  const TYPED_IN = 'textarea, select, [contenteditable], input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="reset"], [type="image"], [type="file"], [type="color"])';
  addEventListener('keydown', event => {
    if (event.key === 'Tab' || !(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) pressedLast = false;
  }, true);
  const { focus } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (options) {
    const ringless = pressedLast && options?.focusVisible === undefined && !this.matches(TYPED_IN);
    focus.call(this, ringless ? { ...options, focusVisible: false } : options);
  };
}

/**
 * From here on, in the page as it is open now.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function pressWithoutFocus(page) {
  await page.evaluate(`(() => {
    if (Object.hasOwn(window, '${PRESSES_GIVE_NO_FOCUS}')) return;
    Object.defineProperty(window, '${PRESSES_GIVE_NO_FOCUS}', { value: true });
    (${pressesGiveNoFocus})();
  })()`);
}
