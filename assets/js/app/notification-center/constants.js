/**
 * @fileoverview NotificationCenter constants.
 *
 * Kept in a dedicated module so NotificationCenter can stay small and focused.
 *
 * @module notification-center/constants
 */

export const NotificationType = {
  INFO: 'info',
  SUCCESS: 'success',
  ERROR: 'error',
  WARNING: 'warning',
  LOADING: 'loading',
  PROGRESS: 'progress'
};

/**
 * Each category's icon: a shape (`ui/components/shape.js`, drawn in the
 * card's colour), never a character the page's font may lack.
 */
export const CategoryIcons = Object.freeze({
  analysis: 'sigma',
  annotation: 'pencil',
  cinematic: 'play',
  download: 'arrow-down',
  upload: 'arrow-up',
  calculation: 'half-circle',
  spatial: 'grid',
  render: 'ring-dot',
  session: 'gear',
  data: 'diamond-dot',
  connectivity: 'swap',
  filter: 'funnel',
  highlight: 'star',
  selection: 'diamond-outline',
  lasso: 'arc',
  benchmark: 'stopwatch',
  knn: 'bowtie',
  plot: 'bars',
  rendering: 'ring-dot',
  view: 'panes',
  dimension: 'square-dot',
  default: 'dot'
});
