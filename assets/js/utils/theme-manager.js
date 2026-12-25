import { ContractError, InternalError } from './errors.js';
import { mediaMatches, onMediaChange } from './media-query.js';
import { webStorage } from './web-storage.js';

/**
 * ThemeManager: the theme's one owner in the app. Two things are kept apart:
 *
 * - the choice, `light`, `dark` or `system` (as the computer is set): what
 *   the Theme menu shows and what a session and the history hold
 *   (`getChoice`);
 * - the theme in force, `light` or `dark`: what the page shows (`getTheme`,
 *   `document.documentElement.dataset.theme`) and what
 *   `cellucid:theme-change` carries (`{ detail: { theme } }`), so whoever
 *   draws in the theme knows nothing of the choice.
 *
 * While the choice is `system`, the theme in force changes with the
 * computer's as long as the page is open. The person's own choice is kept in
 * `localStorage` under `cellucid_theme`, where the browser keeps anything,
 * and read before the first paint (`app/ui/core/theme-init.js`).
 *
 * @typedef {import('../../../types/design-tokens').ThemeName} ThemeName
 * @typedef {import('../../../types/design-tokens').ThemeChoice} ThemeChoice
 */

const STORAGE_KEY = 'cellucid_theme';
const SYSTEM = 'system';
const COMPUTER_IS_DARK = '(prefers-color-scheme: dark)';

/** @type {ReadonlySet<string>} */
const VALID_THEMES = new Set(['light', 'dark']);

/**
 * @param {unknown} value
 * @returns {ThemeName}
 */
function requireTheme(value) {
  if (typeof value === 'string' && VALID_THEMES.has(value)) {
    return /** @type {ThemeName} */ (value);
  }
  throw new ContractError('theme-unknown', 'Theme must be exactly "light" or "dark".');
}

/**
 * @param {unknown} value
 * @returns {ThemeChoice}
 */
function requireChoice(value) {
  if (value === SYSTEM || (typeof value === 'string' && VALID_THEMES.has(value))) {
    return /** @type {ThemeChoice} */ (value);
  }
  throw new ContractError('theme-choice-unknown', 'The theme chosen must be exactly "light", "dark" or "system".');
}

/**
 * @returns {HTMLElement}
 */
function requireDocumentRoot() {
  if (typeof document === 'undefined' || !(document.documentElement instanceof Object)) {
    throw new InternalError('theme-document', 'ThemeManager requires the current document element.');
  }
  return document.documentElement;
}

/**
 * The theme a choice means now.
 * @param {ThemeChoice} choice
 * @returns {ThemeName}
 */
function themeOf(choice) {
  if (choice !== SYSTEM) return choice;
  return mediaMatches(window, COMPUTER_IS_DARK) ? 'dark' : 'light';
}

/** @type {ThemeChoice | null} */
let currentChoice = null;

/** @type {ThemeName | null} */
let currentTheme = null;

/**
 * Take `choice` and show the theme it means. Every color changes at once:
 * a transition of every element restyles the whole page again in each of its
 * frames, which holds the page several times as long as the change itself.
 *
 * @param {ThemeChoice} choice
 * @param {{ kept: boolean }} options `kept`: keep it for the next visit
 */
function take(choice, { kept }) {
  const root = requireDocumentRoot();
  const prevTheme = ThemeManager.getTheme();
  const appliedTheme = requireTheme(root.dataset.theme);
  const nextTheme = themeOf(choice);

  if (prevTheme !== nextTheme && (
    typeof window === 'undefined'
    || typeof window.dispatchEvent !== 'function'
    || typeof CustomEvent !== 'function'
  )) {
    throw Object.assign(new Error('Theme changes require the current browser event owner.'), { code: 'theme-events-missing' });
  }

  if (kept) {
    // Where this browser keeps nothing for the site, the choice holds for
    // this page (`utils/web-storage.js`).
    try {
      webStorage('localStorage')?.setItem(STORAGE_KEY, choice);
    } catch {
      // A full or refusing store: this page keeps the choice.
    }
  }

  currentChoice = choice;
  currentTheme = nextTheme;
  if (appliedTheme !== nextTheme) root.dataset.theme = nextTheme;
  if (prevTheme !== nextTheme) {
    window.dispatchEvent(new CustomEvent('cellucid:theme-change', {
      detail: { theme: nextTheme }
    }));
  }
}

export const ThemeManager = {
  /**
   * Adopt the choice and the theme the early document bootstrap started the
   * page on, and follow the computer from here on while the choice is
   * `system`. The bootstrap leaves the choice in `data-theme-choice` and
   * follows the computer itself while it stands there (a page without the
   * app); taking it off makes this the page's one owner.
   * Safe to call multiple times.
   */
  init() {
    if (Object.hasOwn(globalThis, '__cellucidThemeBootstrapFailure')) {
      throw Reflect.get(globalThis, '__cellucidThemeBootstrapFailure');
    }
    const root = requireDocumentRoot();
    const theme = requireTheme(root.dataset.theme);
    if (currentChoice === null) {
      currentChoice = requireChoice(root.dataset.themeChoice);
      delete root.dataset.themeChoice;
      onMediaChange(window, COMPUTER_IS_DARK, () => {
        if (currentChoice === SYSTEM) take(SYSTEM, { kept: false });
      });
    }
    currentTheme = theme;
  },

  /**
   * The theme in force.
   * @returns {ThemeName}
   */
  getTheme() {
    if (currentTheme === null) {
      throw new InternalError('theme-uninitialized', 'ThemeManager is not initialized.');
    }
    return currentTheme;
  },

  /**
   * The choice in force on this page.
   * @returns {ThemeChoice}
   */
  getChoice() {
    if (currentChoice === null) {
      throw new InternalError('theme-uninitialized', 'ThemeManager is not initialized.');
    }
    return currentChoice;
  },

  /**
   * The person's pick: show it, and keep it for the next visit.
   *
   * @param {ThemeChoice} choice
   */
  setTheme(choice) {
    take(requireChoice(choice), { kept: true });
  },

  /**
   * The choice of a session, a history step or an action: show it on this
   * page. The person did not pick it, so the choice this browser keeps for
   * the next visit stays theirs.
   *
   * @param {ThemeChoice} choice
   */
  showTheme(choice) {
    take(requireChoice(choice), { kept: false });
  }
};
