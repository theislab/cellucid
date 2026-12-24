/**
 * The method groups mixed onto a class's prototype (`utils/apply-mixin.js`),
 * declared on the class they are mixed onto, so the type check sees the
 * owner's members wherever they are used: one `interface Owner extends Group`
 * a group, in the owner module's declaration. Inside a group each member says
 * whose `this` it runs with, the first tag of its JSDoc (`@this`). A group
 * that is an object of methods (a bag) is named by its type. No page or
 * bundle loads this file.
 *
 * The compiler also gives a group every `this.<name>` its methods assign,
 * typed by what that group assigns, so two groups that write one member of
 * the owner would disagree about it. Such a member is declared on the owner
 * here, with its one type; a member the owner's constructor sets is the
 * owner's already.
 */

import type { DataStateViewMethods } from '../assets/js/app/state/managers/view-manager.js';
import type { DataStateMappingMethods } from '../assets/js/app/state/managers/mapping-manager.js';
import type { DataStateMappingGroupMethods } from '../assets/js/app/state/managers/mapping-groups.js';
import type { DataStateVarAxisMethods } from '../assets/js/app/state/managers/var-axis.js';
import type { DataStateLatentSpaceMethods } from '../assets/js/app/state/managers/latent-space.js';
import type { DataStateOutlierQuantileMethods } from '../assets/js/app/state/managers/outlier-quantiles.js';
import type { DataStateOpenCellsMethods } from '../assets/js/app/state/managers/open-cells.js';
import type { DataStateExpressionMethods } from '../assets/js/app/state/managers/expression-values.js';
import type { DataStateFieldMethods } from '../assets/js/app/state/managers/field-manager.js';
import type { DataStateColorMethods } from '../assets/js/app/state/managers/color-manager.js';
import type { DataStateFilterMethods } from '../assets/js/app/state/managers/filter-manager.js';
import type { highlightStateMethods } from '../assets/js/app/state/managers/highlight-manager.js';
import type { colorOutlierMethods } from '../assets/js/app/state/managers/color-outliers.js';
import type { viewContextCoreMethods } from '../assets/js/app/state/managers/view-context-core.js';
import type { viewContextViewerSyncMethods } from '../assets/js/app/state/managers/view-context-viewer-sync.js';
import type { FieldOverlayInternalMethods } from '../assets/js/app/state/managers/field/overlay-internals.js';
import type { FieldOverlayPublicMethods } from '../assets/js/app/state/managers/field/overlay-public.js';
import type { FieldCategoryOpsMethods } from '../assets/js/app/state/managers/field/category-ops.js';
import type { FieldLoadingMethods } from '../assets/js/app/state/managers/field/loading.js';
import type { FieldSummaryMethods } from '../assets/js/app/state/managers/field/summary.js';
import type { FieldGeneSampleMethods } from '../assets/js/app/state/managers/field/gene-sample.js';
import type { FieldDatasetListMethods } from '../assets/js/app/state/managers/field/dataset-fields.js';
import type { AnnDataReaderStoredOutlierMethods } from '../assets/js/data/anndata/reader/stored-outliers.js';
import type { AnnDataReaderNameMethods } from '../assets/js/data/anndata/reader/names.js';
import type { AnnDataReaderObsmMethods } from '../assets/js/data/anndata/reader/obsm.js';
import type { AnnDataReaderFieldMethods } from '../assets/js/data/anndata/reader/fields.js';
import type { AnnDataReaderGraphMethods } from '../assets/js/data/anndata/reader/graphs.js';
import type { AnnDataReaderMappingProbeMethods } from '../assets/js/data/anndata/reader/mapping-probe.js';
import type { AnnDataReaderMatrixRowMethods } from '../assets/js/data/anndata/reader/matrix-rows.js';
import type { AnnDataReaderGeneColumnMethods } from '../assets/js/data/anndata/reader/gene-columns.js';
import type { AnnDataReaderCellSubsetMethods } from '../assets/js/data/anndata/reader/cell-subset-reads.js';
import type { AnnDataReaderGeneSampleMethods } from '../assets/js/data/anndata/reader/gene-sample.js';
import type { AnnDataReaderKeptIndexMethods } from '../assets/js/data/anndata/reader/kept-indexes.js';
import type { AnnDataReaderRowPointerMethods } from '../assets/js/data/anndata/reader/row-pointers.js';
import type { AnnDataReaderMatrixMethods } from '../assets/js/data/anndata/reader/matrices.js';
import type { AnnDataReaderGeneSegmentMethods } from '../assets/js/data/anndata/reader/gene-segments.js';
import type { AnnDataReaderMountedMethods } from '../assets/js/data/anndata/reader/mounted.js';
import type { AnnDataReaderCorrectedMethods } from '../assets/js/data/anndata/reader/corrected.js';
import type { AnnDataReaderNormalizedMethods } from '../assets/js/data/anndata/reader/normalized.js';
import type { AnnDataReaderObsmFieldMethods } from '../assets/js/data/anndata/reader/obsm-fields.js';
import type { downloadTrackingMethods } from '../assets/js/app/notification-center/download-tracking.js';
import type { SpatialTreeBuildMethods } from '../assets/js/rendering/high-perf/spatial-tree-builds.js';
import type { AlphaTextureMethods } from '../assets/js/rendering/high-perf/alpha-textures.js';
import type { VelocityRenderTargetMethods } from '../assets/js/rendering/overlays/velocity/velocity-render-targets.js';
import type { VelocitySpawnTableMethods } from '../assets/js/rendering/overlays/velocity/velocity-spawn-table.js';

type HighlightStateMethods = typeof highlightStateMethods;
type ColorOutlierMethods = typeof colorOutlierMethods;
type ViewContextCoreMethods = typeof viewContextCoreMethods;
type ViewContextViewerSyncMethods = typeof viewContextViewerSyncMethods;
type DownloadTrackingMethods = typeof downloadTrackingMethods;

// `data-state.js`: its groups, and the highlight bag.
declare module '../assets/js/app/state/core/data-state.js' {
  interface DataState extends DataStateViewMethods, DataStateMappingMethods, DataStateMappingGroupMethods,
    DataStateVarAxisMethods, DataStateLatentSpaceMethods, DataStateOutlierQuantileMethods, DataStateOpenCellsMethods,
    DataStateExpressionMethods, DataStateFieldMethods, DataStateColorMethods, DataStateFilterMethods,
    HighlightStateMethods {
    /**
     * What the live filter pass last counted, and from what (`filter-manager.js`): a view kept from the focused one
     * takes `shown` from here while its transparency and epoch are still those (`view-context-core.js`). Null once
     * the cells or the filters it counted are replaced.
     */
    _filteredCountMemo: { transparency: Uint8Array; epoch: number; shown: number } | null;
  }
}

// `field-manager.js`: the field groups of `field/`.
declare module '../assets/js/app/state/managers/field-manager.js' {
  interface DataStateFieldMethods extends FieldOverlayInternalMethods, FieldOverlayPublicMethods, FieldCategoryOpsMethods,
    FieldLoadingMethods, FieldSummaryMethods, FieldGeneSampleMethods, FieldDatasetListMethods {
    /** The index in `obsData.fields` of the observation field shown, -1 when none is. */
    activeFieldIndex: number;
    /** The index in `varData.fields` of the gene shown, -1 when none is. */
    activeVarFieldIndex: number;
    /** The inventory of the field shown, null when none is. */
    activeFieldSource: 'obs' | 'var' | null;
  }
}

// `view-manager.js` and `color-manager.js`: the bags assigned onto their groups.
declare module '../assets/js/app/state/managers/view-manager.js' {
  interface DataStateViewMethods extends ViewContextCoreMethods, ViewContextViewerSyncMethods {}
}
declare module '../assets/js/app/state/managers/color-manager.js' {
  interface DataStateColorMethods extends ColorOutlierMethods {}
}

// `reader.js`: the reader's method groups (`data/anndata/reader/`).
declare module '../assets/js/data/anndata/reader.js' {
  interface AnnDataReader extends AnnDataReaderStoredOutlierMethods, AnnDataReaderNameMethods,
    AnnDataReaderObsmMethods, AnnDataReaderFieldMethods, AnnDataReaderGraphMethods, AnnDataReaderMappingProbeMethods,
    AnnDataReaderMatrixRowMethods, AnnDataReaderGeneColumnMethods, AnnDataReaderCellSubsetMethods,
    AnnDataReaderGeneSampleMethods, AnnDataReaderKeptIndexMethods, AnnDataReaderRowPointerMethods,
    AnnDataReaderMatrixMethods, AnnDataReaderGeneSegmentMethods, AnnDataReaderMountedMethods, AnnDataReaderCorrectedMethods, AnnDataReaderNormalizedMethods,
    AnnDataReaderObsmFieldMethods {}
}

// `notification-center.js`: the download cards' bag.
declare module '../assets/js/app/notification-center.js' {
  interface NotificationCenter extends DownloadTrackingMethods {}
}

// `high-perf-renderer.js`: the renderer's tree builds and alpha textures.
declare module '../assets/js/rendering/high-perf-renderer.js' {
  interface HighPerfRenderer extends SpatialTreeBuildMethods, AlphaTextureMethods {}
}

// `velocity-overlay.js`: the overlay's render targets and spawn tables.
declare module '../assets/js/rendering/overlays/velocity/velocity-overlay.js' {
  interface VelocityOverlay extends VelocityRenderTargetMethods, VelocitySpawnTableMethods {}
}
