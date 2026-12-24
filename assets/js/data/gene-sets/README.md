# `data/gene-sets/`: gene lists Cellucid ships, and gene lists as text

Lists of genes from the literature, as data: what a method scores by default
and what the gene-set editor offers as built-in sets; and the reading of a
gene list as people write one. A list is in the
symbols its source gives; a dataset's genes are matched to it by the one name
rule (`app/analysis/shared/gene-sets.js` `resolveGenes`: exact, then by case,
then a symbol renamed since under its current name).

| Module | Holds |
| --- | --- |
| `cell-cycle.js` | Tirosh et al. 2016's genes of S phase (43) and G2/M phase (54), as scvelo ships them (BSD-3-Clause), as gene sets (`S_PHASE_SET`, `G2M_PHASE_SET`); the three of their symbols HGNC renamed since (`RENAMED_SYMBOLS`); the paper (`TIROSH_2016_CITE`). |
| `gmt.js` | A GMT file, read and written (`parseGmt`, `formatGmt`), and the name a set goes by beside others (`uniqueGeneSetName`): the form the library's collections have. |
| `gene-set-files.js` | Gene lists as people give them: typed or pasted (`parseGeneText`), tables of sets (`parseGeneTable`), and a file by its name (`parseGeneFile`). |
| `ensembl-id.js` | An Ensembl gene accession, and its stable id without the version. |

The method that scores by the cell cycle's lists holds it to scanpy's phases:
`tests/compute-validation-score-genes-cell-cycle.test.mjs`.

## Layer

L2, as `data/`: imports nothing.
