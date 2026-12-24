/**
 * @fileoverview The records of every state domain's value, declared once:
 * each record's required,
 * optional and added keys (`record-keys.js`). The state domains read
 * every value they restore or describe through these (`index.js`
 * `installStateDomains`), so a value written before a key was added still
 * reads, and only a truly wrong record is refused, naming where it is wrong.
 *
 * Adding a key to a domain's record: add it here as `added` with the value
 * its absence means (its writer leaves it out at that value, so the records
 * of before hash as they did). `tests/state-record-added-keys.test.mjs` reads
 * every published starting view and a saved state through every shape here.
 *
 * A record whose keys another module owns and reads exactly is that
 * module's (its shape stops at it): a view's `embedding` (the data
 * mapping's representation reader), a camera state's parts beyond its three
 * keys (`rendering/camera-state-contract.js`), the analyses' windows and
 * modes (the analysis tools), a user field (`field-overlays.js`, whose items
 * name their kind's keys), the data mapping (`data/data-mapping.js`, a
 * contract with Python and R), the settings (read one control at a time)
 * and the Camera Path's own state (`cinematic-camera`).
 *
 * @module app/state/domains/records
 */

import { DEFAULT_TISSUE_SETTINGS } from '../../../data/tissue.js';
import { listOf, nullable, record } from './record-keys.js';
import { STORED_SETTING } from '../../../data/expression-transform.js';

/** A field by name: a dataset field `{source, key}` or a user field `{source, user}` (`fields.js` `fieldRef`). */
const FIELD_REF = record({ required: ['source'], optional: ['key', 'user'] });

/** A field whose categories are named, `of` its numbered groups (`fields.js` `groupsRef`). */
const GROUPS_REF = record({ required: ['source'], optional: ['key', 'user', 'of'] });

/** A range of values. */
const RANGE = record({ required: ['min', 'max'] });

/** A box on the page, in pixels. */
const RECT = record({ required: ['left', 'top', 'width', 'height'] });

/** A subsample's specification (`cells.js` `SPEC_KEYS`): each part written only when it has one. */
const OPEN_CELLS = record({
  optional: ['method', 'k', 'seed', 'blockSize', 'field', 'allocation', 'minPerCategory', 'embedding', 'columns', 'gridSize'],
});

/** A view's camera (`rendering/camera-state-contract.js`, which reads its parts exactly). */
const CAMERA_STATE = record({ required: ['navigationMode', 'orbit', 'freefly'] });

/** One field's filter of one view (`filters.js` `captureFieldFilter`). */
const FILTER = record({
  required: ['field'],
  optional: ['off', 'hidden', 'limits', 'missingHidden', 'outlier', 'outlierOff', 'range'],
  fields: {
    field: GROUPS_REF,
    limits: listOf(record({ required: ['category', 'count', 'seed'] })),
    range: RANGE,
  },
});

/** One field's colors of one view (`colors.js` `captureFieldColors`). */
const COLORS = record({
  required: ['field'],
  optional: ['colors', 'colormap', 'range', 'log', 'rescale', 'zeroGray', 'smallOnTop'],
  fields: {
    field: GROUPS_REF,
    colors: listOf(record({ required: ['category', 'color'] })),
    range: RANGE,
  },
});

/** One highlight group (`highlights.js` `captureGroup`): a category's names its field and category, a range's its field and range, and one that follows a gene how many cells it was known for. */
const HIGHLIGHT_GROUP = record({
  required: ['id', 'type', 'label', 'enabled', 'cells'],
  optional: ['field', 'category', 'range', 'known'],
  fields: { field: record({ required: ['source', 'key'], optional: ['of'] }), range: RANGE },
});

/**
 * Each domain's value, by domain id; a domain not named here (`mapping`,
 * `settings`, `camera-path`) is read whole by the module that owns its
 * record (module overview).
 */
export const RECORDS = Object.freeze({
  cells: record({ required: ['open', 'genes'], fields: { open: nullable(OPEN_CELLS) } }),
  computed: record({
    required: ['results', 'inputs'],
    fields: {
      // A recipe, an action's params and an element's `about` are the method's: each is read by what made it.
      results: listOf(record({
        required: ['id', 'code', 'method', 'asked', 'recipe', 'elements', 'summary'],
        optional: ['own', 'clusters', 'cellsBy', 'cellsShown', 'inputsApart', 'neededBy'],
        fields: {
          asked: record({ required: ['type', 'v', 'params'] }),
          cellsShown: record({ required: ['cells', 'n'] }),
          inputsApart: listOf(record({ required: ['role', 'made'] })),
          elements: listOf(record({ required: ['slot', 'key', 'modality', 'role', 'structure', 'digest', 'about'] })),
        },
      })),
    },
  }),
  expression: record({ required: ['normalize', 'log1p', 'target'], added: { proteins: STORED_SETTING.proteins }, fields: { target: record({ required: ['rule', 'sum', 'cells'] }) } }),
  'field-overlays': record({
    required: ['renamedFields', 'renamedCategories', 'deletedFields', 'userFields'],
    optional: ['categoryOrders'],
    fields: {
      renamedFields: listOf(record({ required: ['source', 'key', 'name'], optional: ['of'] })),
      renamedCategories: listOf(record({ required: ['source', 'field', 'category', 'name'], optional: ['of'] })),
      categoryOrders: listOf(record({ required: ['source', 'field', 'categories'], optional: ['of'] })),
      deletedFields: listOf(record({ required: ['source', 'key', 'purged'] })),
    },
  }),
  'gene-sets': record({ required: ['sets'], fields: { sets: listOf(record({ required: ['name', 'description', 'genes'] })) } }),
  views: record({
    required: ['layout', 'focus', 'liveHidden', 'camerasLinked', 'views'],
    added: { tissue: DEFAULT_TISSUE_SETTINGS },
    fields: {
      tissue: record({ required: ['arrays', 'scaleBar', 'image'], fields: { arrays: listOf(record({ required: ['key', 'tissue', 'y', 'micrometers'] })) } }),
      views: listOf(record({
        required: ['embedding', 'followsDefault', 'centroids'],
        optional: ['name'],
        fields: { centroids: record({ required: ['points', 'labels'] }) },
      })),
    },
  }),
  'active-field': record({ required: ['views'], fields: { views: listOf(nullable(FIELD_REF)) } }),
  filters: record({ required: ['views'], fields: { views: listOf(listOf(FILTER)) } }),
  colors: record({ required: ['views'], fields: { views: listOf(listOf(COLORS)) } }),
  visibility: record({ required: ['views'] }),
  highlights: record({
    required: ['active', 'pages'],
    fields: { pages: listOf(record({ required: ['id', 'name', 'color', 'groups'], fields: { groups: listOf(HIGHLIGHT_GROUP) } })) },
  }),
  camera: record({ required: ['views'], fields: { views: listOf(CAMERA_STATE) } }),
  analysis: record({
    required: ['windows', 'docked'],
    fields: { docked: nullable(record({ required: ['modes'] })) },
  }),
  layout: record({
    required: ['theme', 'sections', 'panels', 'analysis', 'sidebar'],
    fields: {
      panels: listOf(record({ required: ['id', 'rect'], fields: { rect: RECT } })),
      analysis: record({
        required: ['row', 'windows', 'sizes'],
        added: { folds: {} },
        fields: { windows: listOf(record({ required: ['rect', 'open'], added: { folds: null }, fields: { rect: RECT } })) },
      }),
      sidebar: record({ required: ['open', 'width'] }),
    },
  }),
});
