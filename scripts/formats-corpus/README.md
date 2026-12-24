# Layout-view corpus: Loom, 10x Cell Ranger HDF5, MuData, SpatialData, Parquet

Small files of the formats the browser reads through layout views
(`assets/js/data/anndata/views/`), written by the real writers, and what each
format's own library reads back from them. `tests/formats-corpus-conformance.test.mjs`
opens every file through `openDatasetStore` and the AnnData reader and checks
it value for value against those values;
`tests/data-mapping-modality-contract.test.mjs` uses the multimodal ones, and
`tests/formats-parquet.test.mjs` reads the Parquet tables.

## What is where

```
tests/fixtures/loom/     loompy-3.0.8.zip, loompy-2.0.17.zip, index.json
tests/fixtures/tenx/     tenx.zip, index.json
tests/fixtures/mudata/   mudata-0.4.1.zip, mudata-0.3.2.zip, mudata-0.2.4.zip, index.json
tests/fixtures/spatialdata/  spatialdata-0.9.1.zip, index.json
tests/fixtures/parquet/  pyarrow-27.0.0.zip, fastparquet-2026.11.0.zip, index.json
  <writer>.zip           one deflated archive per writer, holding:
    <fixture>                       a file, or a folder (a Cell Ranger outs/ folder)
    <fixture>.zarr.zip              a MuData or SpatialData Zarr store, packed (stored, the store at the top level)
    <fixture>.expected.json         what the library read back (see write_fixtures.py)
    _writer.json                    the writer's package versions
  index.json             every fixture: path, expected values, layout, format, refusal
```

| Writer | Python | Fixtures | Read back with |
|---|---|---|---|
| loompy 3.0.8 | 3.12 | Loom 3.0.0: attributes and a layer, velocyto layers with `_X`/`_Y`, a neighbor graph and `_tSNE1`/`_tSNE2`, SCope compound embeddings (written with h5py as pySCENIC does), SCENIC's file with its embeddings' names, its regulons' activity and columns stored as column vectors, loomR's cells × genes orientation (h5py), no embedding (opens with an empty `obsm`) | loompy (text with h5py: loompy 3.0.8 drops the non-ASCII characters of the UTF-8 text it reads) |
| loompy 2.0.17 | 3.11 | Loom 2.0.1: fixed-length ASCII text with character references, root attributes | loompy |
| tenx (scanpy 1.12.4) | 3.12 | Cell Ranger 3+ written with h5py as `CountMatrix.save_h5_file` writes it: gene expression alone (no embedding: opens with an empty `obsm`), CITE-seq (Gene Expression + Antibody Capture) in an `outs/` folder with UMAP, t-SNE, PCA and a clustering (rows shuffled, one barcode missing, one extra), the same `.h5` alone (its modalities, no embedding), a Space Ranger `outs/` folder (spots off the tissue, two pictures of the slide written by Pillow, their scales), a `molecule_info.h5` (refused), two resolutions of 10x Genomics' tiny Visium HD slide (a cut of its 8 µm bins and one of its segmented cells, over 40 genes, with a corner of its picture), three Xenium folders (a cut of 41 cells of 10x Genomics' mouse brain region; one as later releases write it: text names, a column of labels, one cell not in the table, an unpacked UMAP, the photograph's name; the same with its table as Parquet alone); Cell Ranger 1.2 files from scanpy's test data (BSD-3-Clause), one genome and two, each in an `outs/` folder with a t-SNE | `scanpy.read_10x_h5(gex_only=False)`, one genome at a time; `scanpy.read_visium`; `pandas` for the tables of bins and cells; `shapely` for the middle of an outline |
| mudata 0.4.1, 0.3.2, 0.2.4 | 3.12, 3.12, 3.11 | CITE-seq (RNA sparse with a layer, obs columns and a UMAP; proteins dense; a joint WNN UMAP), with every cell measured and with the proteins on fewer cells; RNA and ATAC where one modality has no matrix (`atac-without-matrix`, `rna-without-matrix`: mudata 0.4.1 writes its X as anndata's null element, the others write none); each as `.h5mu` and MuData Zarr (v3 from 0.4.1, v2 from the others) | `mudata.read_h5mu` / `mudata.read_zarr` |
| spatialdata 0.9.1 | 3.12 | two slides of Visium with their pictures in two sizes, in both container versions (Zarr v3 and v2); cells of a microscope as circles, on an image that begins beside them and whose pixels are not square, with a coarser and a turned image beside it (WKB, and GeoArrow without them); nuclei as polygons called by text on a stain of four channels in 16 bits and three sizes (WKB, and GeoArrow, whose outlines are not read); bins of Visium HD at two resolutions, a table each; fields of labels whose table holds the places, one image with an opacity; a store without a table (refused) | `spatialdata.read_zarr`, its transformations, shapely |
| pyarrow 27.0.0 | 3.12 | one table of numbers, text, booleans and bytes, some missing, by each codec, by both versions of a page, by each encoding, with checksums; a structure and a column of lists; a table of no rows | `pyarrow.parquet.read_table` |
| fastparquet 2026.11.0 | 3.12 | a table with a categorical column, by three codecs, in two groups of rows (what the first Xenium releases wrote their tables with) | `fastparquet.ParquetFile` |

## Regenerating

```
python scripts/formats-corpus/generate.py --setup
python scripts/formats-corpus/generate.py --scanpy-data <scanpy>/tests/_data/10x_data --samples <samples>
python scripts/formats-corpus/generate.py --writer mudata-0.4.1
```

`<samples>` holds what the 10x writer cuts, as downloaded, a folder a sample:

| Folder | Files | From |
|---|---|---|
| `xenium/` | `cell_feature_matrix.h5`, `cells.csv.gz`, `experiment.xenium` | `https://cf.10xgenomics.com/samples/xenium/1.0.2/Xenium_V1_FF_Mouse_Brain_Coronal_Subset_CTX_HP/Xenium_V1_FF_Mouse_Brain_Coronal_Subset_CTX_HP_<file>` (10x Genomics, CC BY 4.0) |
| `visium_hd/outs/` | the archive unpacked: `binned_outputs/square_008um/`, `segmented_outputs/` | `https://cf.10xgenomics.com/samples/spatial-exp/4.0.1/Visium_HD_Tiny_3prime_Dataset/Visium_HD_Tiny_3prime_Dataset_outs.zip` (10x Genomics, CC BY 4.0) |

Made from nothing on Linux, every archive is the tracked one byte for byte
(`git status` is clean after it): a writer's Python is pinned to the patch, and
loompy, which stamps the time of writing, is given a fixed clock.

Venvs go to `$FORMATS_CORPUS_VENVS` (default `../.formats-corpus-venvs`
beside the repository); each writer's Python and pins are in `generate.py`,
releases that were current together. The `python3.X` on `PATH` is taken when it
is the pinned patch; else it is made once with `micromamba` from conda-forge, as
`python-3.X.Y` beside the venvs
(`FORMATS_CORPUS_PYTHON_3_11=/path/to/python` chooses one).
`write_fixtures.py` runs inside each venv: it writes the fixtures, reads them
back with the format's library and stores the values; `generate.py` packs
each writer's folder and writes the indexes.
