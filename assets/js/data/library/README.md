# `data/library/`: gene sets, networks, pairs, cell type models, raw droplets, gene names and positions

The reference data a method reads beside a dataset: gene-set collections,
pathway and transcription-factor networks, pairs of a ligand and a receptor,
cell type models, tables of gene names, of the common names people use for genes
and of where each gene lies, and what the raw droplets of a run say of its soup,
which only a person has. They are files of one public site, the repository
`cellucid-library`, whose README gives their format, or a person's own. The page
reads the list of them when a method that needs one is first opened, a file when
it is first run, and keeps what it read (`../kept/library-files.js`), so the next
time needs no connection.

| Module | Owns |
| --- | --- |
| `library-address.js` | The site's folder, from the page's `cellucid-library` meta element: the one value a test's or a developer's own server replaces. |
| `catalog.js` | The list, `library.json`: read once a page, checked whole, its last copy kept for a page with no connection (`readLibraryCatalog`); an entry by id and version (`libraryVersionOf`). |
| `kinds.js` | A line a kind of file (`LIBRARY_KINDS`): the parser of the library's own form, how much a file holds in words, and what a person's own file may be. |
| `gene-sets.js`, `network.js`, `ligand-receptor.js`, `gene-names.js`, `gene-aliases.js`, `gene-positions.js`, `celltypist-model.js` | A parser each, of the library's own form alone: null for what is not of that form. `celltypist-model.js` also gives a model on the genes a dataset has (`modelOnGenes`), as `numerics/programs/linear-model.js` reads it; `gene-positions.js` its genes as the data's are looked up among them (`genesOfPositions`). `table-text.js`: their text and tables. |
| `droplets.js`, `own-droplets.js` | What is kept of a run's raw droplets, one capture or several: the sums of the droplets with no cell (`EMPTY_MOST`) by gene, the barcodes of the others, and what the surface proteins read where they were counted (`writeDroplets`: a line of JSON, then its arrays as bytes); and a person's raw files and folders read into it, each capture by a reader of its own (`../anndata/droplets.js`; which files are one capture: `../raw-droplets-files.js`). |
| `own-gene-sets.js`, `own-network.js`, `own-ligand-receptor.js`, `own-gene-positions.js`, `own-celltypist-model.js` | A person's own file, or what a caller gives, written into that form; what it cannot be read as, and what is left out, in words. `own-text.js`: its text, in whatever encoding, and what its name says it is. |
| `pickle.js` | A Python pickle read as data: a name in it is only a name and a call only a record of one, and a name its caller does not expect is refused (`readPickle`). |
| `library-value.js` | How a file is named in an option, a step, a recipe and a session: `{entry, version, sha256}`, or `{file, sha256}` for a person's own; the own files a value names (`ownFilesNamedIn`). |
| `store.js` | The files: what one is and what its download takes, with nothing fetched (`describeLibraryFile`); its content, from this browser or downloaded, checked against its SHA-256 and kept (`getLibraryFile`); a person's own, opened (`openOwnLibraryFile`; several as one, `openOwnLibraryFiles`), carried by a session (`ownLibraryFileContent`) and taken from one (`takeLibraryFile`); the full name of what a caller wrote (`completeLibraryValue`), and of the entry a digest a recipe names is (`libraryValueOf`). |
| `gene-match.js` | The one rule by which a file's genes are found among a dataset's: a pure function (`matchGenes`; `matchSteps`, the same in steps of a few milliseconds, for the page's thread), a name the dataset gives to several genes finding none of them, and their places in a list of those (`placesOf`). |
| `same-gene.js` | Which of two names of a file counts where they are one gene of the data (`countsInstead`): the one rule of a network's weights and a cell type model's. |
| `network-genes.js` | A network's pairs over a dataset's genes (`networkOnGenes`), what Enrichment and Compute's activity score by. |
| `gene-tables.js` | Which of the library's own tables that rule reads, and which gene a gene of the other organism's leads to: the organism of the data's genes (`organismOfGenes`), its orthologs (`onlyOrthologs`), its table of gene names (`namesTableOf`), and the genes of a file found through both (`matchOfFile`); of a file that tells of every gene, what the data's are looked up by in it (`wordsOfGenes`) and which of its genes each is (`matchOfWords`). Pure. |
| `library-genes.js` | Those rules for the dataset open: the tables downloaded when genes are left over, and what a result says of it (`findLibraryGenes`; for a price, with nothing fetched: what is found without the table, and the table it `needs`; for a result made again, by the table it recorded and not today's), and how many of the file's genes the data hold as a form says it before a run (`libraryOverlap`, in the words of `../gene-overlap.js`). The same of a file in which the data's genes are looked up, as a table of positions is read (`findGenesListed`, `listedOverlap`): it counts the data's genes, and refuses a file of another organism. |
| `common-names.js` | The gene a common name is of (`PD-1`, `CD20`), for a name a person or an agent writes that no gene of the data has: the names in an index, made in turns (`indexCommonNames`), and what a name is of among a dataset's genes, one or several and never a guess, or begins (`commonNamesIn`). Pure. |
| `dataset-common-names.js` | Those names for the dataset open: the table of the organism its genes look to be of, read when one is first asked for and once a page (`readCommonNames`), and that download in words. |
| `library-words.js` | What a person reads of a file: its name (`libraryEntryName`), its download (`downloadingText`), and its version, licence and citation beside a result (`libraryCredit`). |
| `library-refused.js` | Why a file cannot be used: a sentence that says what to do and a code (`LibraryRefused`, `LIBRARY_REFUSALS`), which an action is refused by too. |

## Rules

- **Nothing is fetched before a method asks, and its size is said first.** A
  request names the library's file and nothing of the data open, sends no
  cookie and does not say which page asks.
- **A file is its content's SHA-256**, whichever door it came in by. The
  library never changes a published version, so a step that names one makes the
  same result for ever; a file that does not have the digest it is listed under
  is refused and not kept.
- **A person's own file is read tolerantly and never guessed**: a column is
  known by its name, what cannot be told is refused with what to do, and what
  is left out is counted and said.
- **What decides a number is apart from what is said.** The parsers a method reads by, `gene-match.js`
  and `gene-tables.js` are part of the code fingerprint of every method and analysis that
  reads a file of theirs (`scripts/kept-code-fingerprints.mjs` `libraryParser`,
  `LIBRARY_GENES`): changed, what they gave a result is another version's and is said to be
  (`data/kept/result-code.js`). So they hold no sentence said to a person and download
  nothing. A person's own file is the digest of what it was written as, so how it was read
  is in no fingerprint. Nor is a common name: it is put as the data's own gene name where
  it is typed or an action is asked for, so a step, a result and a script name the gene, and
  a later table changes none of them.
- **Nothing a file holds is run.** A model CellTypist wrote is a pickle, which
  Python runs as it opens it: here it is read for its numbers and names alone,
  and one that asks for anything a model does not hold is refused by that name.
- **An entry's licence and citation go where it goes**: `LibraryFacts` is what a
  list, a result and an export show of it.

## Add a kind

A line of `LIBRARY_KINDS` and its parser, in this folder. `parse` reads the
library's own form and answers `counts` with what else it holds; `own.read`
reads a person's file into that form (`own-<kind>.js`), or `own.several` several files
as one; `ownOnly` where the library lists none. The option, the list a person chooses
from, what is kept, sessions and `library.list` follow from the line.

## Layer

L2, as `data/`: imports `utils/`, `formats/`, `data/`, never the interface.

Tests: `tests/library-contract.test.mjs`, over the small library of
`tests/fixtures/library/` (`scripts/generate-library-fixture.mjs`) and, where its
checkout is there, the library itself; in a browser,
`tests/browser/library.spec.mjs`.
