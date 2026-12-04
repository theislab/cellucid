/**
 * @fileoverview Overlay fidelity gates and disclosures for figure export.
 *
 * The viewer draws three kinds of thing on top of the point layer:
 *
 * 1. **Data overlays** — connectivity edges, the velocity vector field and
 *    the PAGA graph. These carry measurements. Figure export cannot draw the
 *    edges, so exporting while they are on would publish a figure that omits
 *    data the user was looking at: a blocker. The vector field is drawn as a
 *    still picture of its flow, arrows on a grid
 *    (`app/ui/modules/figure-export/components/vector-field-figure.js`), and
 *    the PAGA graph as the screen draws it, as vector shapes
 *    (`app/ui/modules/figure-export/components/paga-figure.js`); for each,
 *    only a switch that cannot be read blocks.
 * 2. **Interaction chrome** — the orbit compass, lasso and selection
 *    indicators, the projectile sandbox, the multiview title chips, the
 *    marker of a cell being chosen (a root's). These are navigation aids,
 *    not measurements, and no figure should carry them.
 *    Blocking on those would make ordinary exports impossible; instead they are
 *    disclosed in the dialog so nothing is discovered only after the fact.
 * 3. **Viewer background layers** — the reference grid, which figure export
 *    now reproduces (`app/ui/modules/figure-export/components/reference-grid.js`).
 *
 * @module app/exports/figure/overlay-fidelity
 */

import { formatCountOf, formatSignificant } from '../../../utils/format-units.js';

/** Element id of the control that owns the velocity overlay. */
const VELOCITY_OVERLAY_CONTROL_ID = 'velocity-overlay-enabled';
/** Element id of the control that shows the connectivity edges. */
const CONNECTIVITY_CONTROL_ID = 'toggle-connectivity';

/**
 * Read the velocity overlay's switch, `Show overlay`: the setting, which
 * `ui/modules/velocity-overlay-controls.js` publishes and never changes by
 * itself. On, it draws the chosen field in a view of an embedding the field
 * is bound to; a view of another embedding, or a draw that failed, draws
 * nothing and leaves the switch on.
 *
 * @param {{ getElementById: (id: string) => any }|null} documentRef
 * @returns {boolean|null} Null when the control cannot be read.
 */
export function readVelocityOverlayEnabled(documentRef) {
  if (
    documentRef === null ||
    typeof documentRef !== 'object' ||
    typeof documentRef.getElementById !== 'function'
  ) {
    return null;
  }
  const control = documentRef.getElementById(VELOCITY_OVERLAY_CONTROL_ID);
  if (
    control === null ||
    typeof control !== 'object' ||
    typeof control.checked !== 'boolean'
  ) {
    return null;
  }
  return control.checked;
}

/** What one and several edges of each kind of a PAGA graph are called in a figure's key, notes and provenance. */
const PAGA_EDGE_WORDS = Object.freeze({
  connectivities: Object.freeze(['edge', 'edges']),
  tree: Object.freeze(['tree edge', 'tree edges']),
  transitions: Object.freeze(['transition', 'transitions']),
});

/**
 * The edges a figure's PAGA graph draws, in words: "edges ≥ 0.01", or with
 * their count "14 transitions ≥ 0.5".
 *
 * @param {{edges: string, threshold: number}} drawn - the kind and threshold (a plan's style, a provenance record)
 * @param {number|null} [count=null] - how many are drawn
 * @returns {string}
 */
export function pagaEdgesText({ edges, threshold }, count = null) {
  const words = PAGA_EDGE_WORDS[edges];
  if (words === undefined) throw new RangeError(`A PAGA graph draws edges of a kind it knows; received ${String(edges)}.`);
  return `${count === null ? words[1] : formatCountOf(count, words[0], words[1])} ≥ ${formatSignificant(threshold)}`;
}

/**
 * What a figure says it draws of a panel's PAGA graph (its provenance
 * record, `components/paga-figure.js` `pagaProvenance`): "The PAGA graph paga
 * of clusters is drawn as on screen: 12 groups, 14 edges ≥ 0.01."
 *
 * @param {{name: string, groups: string, edges: string, threshold: number, nodes: number, drawnEdges: number}} record
 * @returns {string}
 */
export function pagaDrawnText(record) {
  return `The PAGA graph ${record.name} of ${record.groups} is drawn as on screen: ${formatCountOf(record.nodes, 'group')}, ${pagaEdgesText(record, record.drawnEdges)}.`;
}

/** Element id of the switch that shows the PAGA graph. */
const PAGA_OVERLAY_CONTROL_ID = 'paga-overlay-enabled';

/**
 * Read the PAGA graph's switch: the setting, which
 * `ui/modules/paga-overlay-controls.js` publishes and never changes by
 * itself. A read or a draw that failed leaves it on and draws nothing; what
 * each view draws is the plan the controls handed the viewer for it.
 *
 * @param {{ getElementById: (id: string) => any }|null} documentRef
 * @returns {boolean|null} Null when the control cannot be read.
 */
export function readPagaOverlayEnabled(documentRef) {
  if (documentRef === null || typeof documentRef !== 'object' || typeof documentRef.getElementById !== 'function') return null;
  const control = documentRef.getElementById(PAGA_OVERLAY_CONTROL_ID);
  if (control === null || typeof control !== 'object' || typeof control.checked !== 'boolean') return null;
  return control.checked;
}

/** Element id of the select that names the vector field chosen. */
const VELOCITY_FIELD_CONTROL_ID = 'velocity-field';
/** Element id of the overlay's color scheme. */
const VELOCITY_COLORMAP_CONTROL_ID = 'velocity-colormap';

/**
 * What a figure draws of the vector field: the field the overlay is set to
 * draw and its color scheme, or null when none is (the switch off, or no
 * field chosen). The figure draws it, as arrows on a grid, only in a view of
 * an embedding it is bound to
 * (`app/ui/modules/figure-export/components/vector-field-figure.js`).
 *
 * @param {{ getElementById: (id: string) => any }|null} documentRef
 * @returns {{fieldId: string, colormapId: string}|null}
 */
export function readShownVectorFieldOverlay(documentRef) {
  const fieldId = readShownVectorFieldId(documentRef);
  if (fieldId === null) return null;
  const colormap = documentRef.getElementById(VELOCITY_COLORMAP_CONTROL_ID);
  if (colormap === null || typeof colormap !== 'object' || typeof colormap.value !== 'string' || colormap.value.length === 0) {
    throw new TypeError('The vector field\'s color scheme control cannot be read.');
  }
  return { fieldId, colormapId: colormap.value };
}

/**
 * The vector field the overlay is set to draw (the id `Vector field` names
 * while `Show overlay` is on), or null when none is or the controls cannot be
 * read. What `vector-field.summary` reads when it is not told a field: the
 * one the person chose to look at.
 *
 * @param {{ getElementById: (id: string) => any }|null} documentRef
 * @returns {string|null}
 */
export function readShownVectorFieldId(documentRef) {
  if (readVelocityOverlayEnabled(documentRef) !== true) return null;
  const select = documentRef.getElementById(VELOCITY_FIELD_CONTROL_ID);
  if (select === null || typeof select !== 'object' || typeof select.value !== 'string') return null;
  return select.value.length > 0 ? select.value : null;
}

/**
 * Build the fidelity blockers raised by data overlays the export cannot draw.
 *
 * @param {object} options
 * @param {{ getElementById: (id: string) => any }|null} options.documentRef
 * @param {boolean} options.connectivityVisible - viewer is drawing edges
 * @returns {{ title: string; detail: string }[]}
 */
export function buildOverlayFidelityWarnings({
  documentRef,
  connectivityVisible,
}) {
  if (typeof connectivityVisible !== 'boolean') {
    throw new TypeError(
      'Figure export overlay fidelity requires an exact connectivity visibility boolean.'
    );
  }
  const warnings = [];

  if (connectivityVisible) {
    warnings.push({
      title: 'Connectivity overlay not exported',
      detail:
        'Connectivity edges are enabled in the viewer, but figure export '
        + 'renders the point layer only, so the exported figure would omit the '
        + 'edges the active view shows. Turn "Show connectivity edges" off '
        + 'before exporting.',
      // One step: the dialog turns it off and exports (`confirmExportFidelityWarnings`).
      fix: { label: 'edges', controlId: CONNECTIVITY_CONTROL_ID },
    });
  }

  const velocityEnabled = readVelocityOverlayEnabled(documentRef);
  if (velocityEnabled === null) {
    warnings.push({
      title: 'Velocity overlay state unavailable',
      detail:
        'Figure export draws the point layer only, and the velocity-overlay '
        + 'control could not be read, so whether the viewer is drawing a vector '
        + 'field cannot be confirmed. Reload the page and export again.',
    });
  }

  // The PAGA graph is drawn as the screen draws it; only an unreadable switch blocks.
  if (readPagaOverlayEnabled(documentRef) === null) {
    warnings.push({
      title: 'PAGA overlay state unavailable',
      detail:
        'The PAGA graph\'s control could not be read, so whether the viewer '
        + 'is drawing the graph, which the figure draws as the screen does, '
        + 'cannot be confirmed. Reload the page and export again.',
    });
  }

  return warnings;
}
