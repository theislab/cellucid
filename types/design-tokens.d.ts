/**
 * Cellucid design token type definitions.
 *
 * This file is editor-facing only (no runtime impact). It provides autocomplete
 * and typo-prevention when referencing CSS custom properties in JS/TS.
 */

export type PrimitiveColorToken =
  | 'gray-50' | 'gray-100' | 'gray-200' | 'gray-300' | 'gray-400' | 'gray-450'
  | 'gray-500' | 'gray-550' | 'gray-600' | 'gray-700' | 'gray-800' | 'gray-900' | 'gray-950'
  | 'cyan-50' | 'cyan-200' | 'cyan-300' | 'cyan-400'
  | 'cyan-500' | 'cyan-700' | 'cyan-800' | 'cyan-900'
  | 'red-50' | 'red-300' | 'red-400'
  | 'red-500' | 'red-600' | 'red-700'
  | 'green-50' | 'green-200' | 'green-300' | 'green-400'
  | 'green-600' | 'green-700' | 'green-900'
  | 'blue-50' | 'blue-200' | 'blue-300' | 'blue-400'
  | 'blue-500' | 'blue-600' | 'blue-700' | 'blue-800'
  | 'yellow-50' | 'yellow-300' | 'yellow-400'
  | 'yellow-500' | 'yellow-700' | 'yellow-800'
  | 'white' | 'black'
  | 'viewer-bg-grid' | 'viewer-bg-grid-dark'
  | 'viewer-bg-studio' | 'viewer-bg-studio-dark'
  | 'viewer-bg-atelier' | 'viewer-bg-abyss' | 'viewer-bg-aurora'
  | 'viewer-bg-nebula' | 'viewer-bg-abyss-dark' | 'viewer-bg-aurora-dark';

export type SemanticColorToken =
  | 'color-surface-primary' | 'color-surface-secondary' | 'color-surface-tertiary'
  | 'color-surface-elevated' | 'color-surface-sunken' | 'color-surface-overlay' | 'color-surface-inverse'
  | 'color-text-primary' | 'color-text-secondary' | 'color-text-tertiary'
  | 'color-text-inverse' | 'color-text-link' | 'color-text-link-hover'
  | 'color-border-strong' | 'color-border-default' | 'color-border-light'
  | 'color-border-focus' | 'color-border-error'
  | 'color-border-subtle' | 'color-border-faint' | 'color-border-control'
  | 'color-interactive-primary' | 'color-interactive-primary-hover' | 'color-interactive-primary-active'
  | 'color-interactive-secondary-hover' | 'color-interactive-secondary-active'
  | 'color-accent' | 'color-accent-strong' | 'color-accent-soft' | 'color-accent-text'
  | 'color-success' | 'color-success-soft' | 'color-success-text'
  | 'color-warning' | 'color-warning-soft' | 'color-warning-text'
  | 'color-danger' | 'color-danger-soft' | 'color-danger-text'
  | 'color-info' | 'color-info-soft' | 'color-info-text'
  | 'color-side-up' | 'color-side-down';

export type SpacingToken =
  | 'space-0' | 'space-px' | 'space-0-5' | 'space-1' | 'space-1-5'
  | 'space-2' | 'space-2-5' | 'space-3' | 'space-3-5' | 'space-4'
  | 'space-5' | 'space-6' | 'space-7' | 'space-8' | 'space-9'
  | 'space-10' | 'space-11' | 'space-12' | 'space-14' | 'space-16'
  | 'space-20' | 'space-24'
  | 'sidebar-width'
  | 'sidebar-toggle-width' | 'sidebar-toggle-height'
  | 'accordion-default-width';

export type TypographyToken =
  | 'font-sans' | 'font-mono'
  | 'font-weight-regular' | 'font-weight-medium' | 'font-weight-semibold'
  | 'text-xs' | 'text-sm' | 'text-md' | 'text-lg' | 'text-xl' | 'text-2xl'
  | 'type-title' | 'type-heading' | 'type-body'
  | 'type-label' | 'type-control'
  | 'type-button' | 'type-hint' | 'type-readout' | 'type-compact'
  | 'tracking-tight' | 'tracking-normal'
  | 'leading-none' | 'leading-tight' | 'leading-normal' | 'leading-relaxed';

export type BorderToken =
  | 'border-width-1' | 'border-width-2'
  | 'border-strong' | 'border-default' | 'border-light' | 'border-control'
  | 'radius-none' | 'radius-sm' | 'radius-full';

export type ShadowToken =
  | 'shadow-rgb'
  | 'shadow-xs' | 'shadow-sm' | 'shadow-md' | 'shadow-lg' | 'shadow-xl'
  | 'shadow-floating';

export type TransitionToken =
  | 'duration-fast' | 'duration-normal' | 'duration-slow' | 'duration-spin'
  | 'easing-standard' | 'easing-smooth' | 'easing-out'
  | 'transition-colors';

export type ZIndexToken =
  | 'z-base' | 'z-raised'
  | 'z-dropdown' | 'z-overlay' | 'z-sidebar'
  | 'z-plot' | 'z-floating' | 'z-modal' | 'z-popover' | 'z-tooltip' | 'z-notification'
  | 'z-max';

export type OpacityToken =
  | 'opacity-5' | 'opacity-8' | 'opacity-10'
  | 'opacity-15'
  | 'opacity-30' | 'opacity-35' | 'opacity-40' | 'opacity-45' | 'opacity-50'
  | 'opacity-55' | 'opacity-60' | 'opacity-65' | 'opacity-70' | 'opacity-75'
  | 'opacity-80' | 'opacity-85' | 'opacity-90' | 'opacity-95';

export type ControlToken =
  | 'control-panel-gap' | 'control-group-gap' | 'control-block-gap' | 'control-row-gap'
  | 'control-box-padding-y' | 'control-box-padding-x'
  | 'control-padding-y' | 'control-padding-x'
  | 'control-height' | 'control-compact-height'
  | 'control-button-padding-y' | 'control-button-padding-x'
  | 'control-button-compact-padding-y' | 'control-button-compact-padding-x'
  | 'control-chip-padding-y' | 'control-chip-padding-x'
  | 'control-icon-button-size' | 'control-icon-size' | 'control-check-size'
  | 'control-icon-gap' | 'control-icon-hit' | 'control-compact-hit' | 'control-scrollbar-strip'
  | 'control-glyph-sm' | 'control-glyph-md' | 'control-glyph-lg'
  | 'control-dialog-header-padding-y' | 'control-dialog-header-padding-x'
  | 'control-dialog-padding'
  | 'control-switch-track-width' | 'control-switch-track-height'
  | 'control-switch-knob-size' | 'control-switch-inset'
  | 'control-slider-track-height' | 'control-slider-thumb-size' | 'control-slider-hit-height'
  | 'control-target-min' | 'control-row-min' | 'control-hit-extend'
  | 'control-list-row-height'
  | 'control-panel-summary-padding-y' | 'control-panel-summary-padding-x'
  | 'control-disabled-opacity';

/** The theme in force: the page's `data-theme`. */
export type ThemeName = 'light' | 'dark';
/** What a person chooses: a theme, or `system`, the one the computer is set to. */
export type ThemeChoice = ThemeName | 'system';

export type DesignTokenName =
  | PrimitiveColorToken
  | SemanticColorToken
  | SpacingToken
  | TypographyToken
  | BorderToken
  | ShadowToken
  | TransitionToken
  | ZIndexToken
  | OpacityToken
  | ControlToken;

export type DesignToken = `--${DesignTokenName}`;
