import { ContractError, InternalError } from './errors.js';
import { webStorage } from './web-storage.js';

/**
 * ThemeManager
 *
 * - Only supports `light` and `dark`
 * - Persists to `localStorage` under `cellucid_theme` where the browser keeps it
 * - Applies theme via `document.documentElement.dataset.theme`
 * - Emits `cellucid:theme-change` with `{ detail: { theme } }`
 *
 * @typedef {import('../../../types/design-tokens').ThemeName} ThemeName
 */

const STORAGE_KEY = 'cellucid_theme';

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
 * @returns {HTMLElement}
 */
function requireDocumentRoot() {
  if (typeof document === 'undefined' || !(document.documentElement instanceof Object)) {
    throw new InternalError('theme-document', 'ThemeManager requires the current document element.');
  }
  return document.documentElement;
}

/**
 * @param {HTMLElement} root
 * @param {ThemeName} theme
 */
function applyTheme(root, theme) {
  root.dataset.theme = theme;
}

/**
 * @param {ThemeName} theme
 */
function emitThemeChange(theme) {
  window.dispatchEvent(new CustomEvent('cellucid:theme-change', {
    detail: { theme }
  }));
}

/** @type {ThemeName | null} */
let currentTheme = null;

export const ThemeManager = {
  /**
   * Adopt the exact theme already selected by the early document bootstrap.
   * Safe to call multiple times.
   */
  init() {
    if (Object.hasOwn(globalThis, '__cellucidThemeBootstrapFailure')) {
      throw Reflect.get(globalThis, '__cellucidThemeBootstrapFailure');
    }
    const root = requireDocumentRoot();
    currentTheme = requireTheme(root.dataset.theme);
  },

  /**
   * @returns {ThemeName}
   */
  getTheme() {
    if (currentTheme === null) {
      throw new InternalError('theme-uninitialized', 'ThemeManager is not initialized.');
    }
    return currentTheme;
  },

  /**
   * Show `theme` and keep it for the next visit. Every color changes at once:
   * a transition of every element restyles the whole page again in each of its
   * frames, which holds the page several times as long as the change itself.
   *
   * @param {ThemeName} theme
   */
  setTheme(theme) {
    const nextTheme = requireTheme(theme);
    const root = requireDocumentRoot();
    const prevTheme = this.getTheme();
    const appliedTheme = requireTheme(root.dataset.theme);

    if (prevTheme !== nextTheme && (
      typeof window === 'undefined'
      || typeof window.dispatchEvent !== 'function'
      || typeof CustomEvent !== 'function'
    )) {
      throw Object.assign(new Error('Theme changes require the current browser event owner.'), { code: 'theme-events-missing' });
    }

    // Kept for the next visit where this browser keeps anything for the
    // site; elsewhere the theme holds for this page (`utils/web-storage.js`).
    try {
      webStorage('localStorage')?.setItem(STORAGE_KEY, nextTheme);
    } catch {
      // A full or refusing store: this page keeps the theme.
    }

    currentTheme = nextTheme;
    if (appliedTheme !== nextTheme) applyTheme(root, nextTheme);
    if (prevTheme !== nextTheme) emitThemeChange(nextTheme);
  },

  /**
   * Convenience toggle between light/dark.
   * @returns {ThemeName}
   */
  toggle() {
    const next = this.getTheme() === 'dark' ? 'light' : 'dark';
    this.setTheme(next);
    return next;
  }
};
