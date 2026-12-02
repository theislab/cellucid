/**
 * What the trajectory walk on Pancreas
 * (`tests/browser/compute-workflow-trajectory.spec.mjs`) and its tutorial
 * (`17_tutorial_trajectory_pancreas.md`, held by
 * `tests/compute-tutorial-contract.test.mjs`) share: the lines scanpy runs
 * on the AnnData the walk saved, which the tutorial shows as they run.
 */

/**
 * scanpy on the saved copy, as `adata`: the PAGA drawn at the places
 * written (`uns['paga']['pos']`; without them scanpy lays the groups out
 * again, with igraph), the graph's record that `tl.dpt` asks for
 * and the sample stores none of, and DPT from the written `uns['iroot']` and
 * `obsm['X_diffmap']`.
 */
export const SCANPY_READS_THE_COPY = Object.freeze([
  'sc.pl.paga(adata, pos=adata.uns["paga"]["pos"], threshold=0.1, show=False)',
  'adata.uns.setdefault("neighbors", {"connectivities_key": "connectivities", "distances_key": "distances", "params": {"method": "umap", "n_neighbors": int(adata.obsp["connectivities"].nnz / adata.n_obs)}})',
  'sc.tl.dpt(adata, n_dcs=10)',
]);
