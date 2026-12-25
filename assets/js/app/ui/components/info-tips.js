/**
 * @fileoverview The text of every (i) tip in the interface, and the one
 * renderer that draws it.
 *
 * A tip answers three questions about the heading or control it sits beside:
 * what it does, when to reach for it (and what it costs), and how it
 * interacts with the settings around it. It ends with one or more links to
 * the documentation page that explains it fully. Facts here are read from the
 * code that implements them, not from older copy; when behavior changes, the
 * tip changes with it.
 *
 * Markup in static HTML names its tip with `data-info-tip="<key>"` on the
 * `.info-tooltip` element; components built in JavaScript pass the key to
 * {@link renderInfoTip}. An element inside the tooltip marked
 * `data-info-tip-live` is a line its component keeps current (how a setting
 * was chosen, what a tool needs first): it is kept, first under the title. `tests/info-tips-contract.test.mjs` holds every key
 * used to an entry here, every entry to a docs link, and every link to a page
 * and heading anchor that exists in the documentation.
 *
 * @module ui/components/info-tips
 */

import { PLACES, placePath } from '../../../words/place-names.js';
import { SELECTION_TOOLS } from '../../../words/selection-tool-names.js';
import { shortcutGroup, shortcutKeysText } from '../onboarding/shortcut-table.js';
import { methodTips } from '../../compute/methods/index.js';
import { pricesDay } from '../../agent/providers/prices.js';
import { EMBEDDING_PLACE, NO_EMBEDDING_TIP, NO_EMBEDDING_YET } from '../../compute/no-embedding.js';

export const DOCS_BASE_URL = 'https://docs.cellucid.com/en/latest/user_guide/web_app/';

/**
 * One documentation link: a short text naming the target, and the page and
 * heading anchor under {@link DOCS_BASE_URL}.
 *
 * @param {string} label
 * @param {string} page - path below `user_guide/web_app/`, without `.html`
 * @param {string} [anchor] - the heading's anchor id on that page
 */
function doc(label, page, anchor) {
  return Object.freeze({ label, page, anchor: anchor ?? null });
}

/**
 * A tip body is a list of blocks: a string is a paragraph, `{ list: [...] }`
 * a bulleted list. Text between backticks is set as code.
 */
const TIPS = {
  // ------------------------------------------------------------ Every panel
  'job': {
    title: 'This job',
    body: [
      'While the job runs, the line under the bar says how far it has come, how fast it reads and how long it has left, as far as each is known; until the share is known the bar only moves. Once it ends, the bar goes and the line says how it ended.',
      'Cancel stops the job; what it had not finished is not kept. Several jobs can run at once, each on a card of its own.',
    ],
    links: [doc('Job cards', 'a_orientation/04_ui_glossary_terminology', 'job-cards')],
  },
  // ---------------------------------------------------------------- Session
  'dataset': {
    title: 'Dataset',
    body: [
      'The dataset that is open: its name, cells and genes, where it is read from and its description. Details lists the rest, from its source and citation to its fields and arrays.',
      `What this browser keeps of it for the next visit is under ${PLACES.stored.name}. Sessions and community annotations restore only onto this same dataset.`,
    ],
    links: [
      doc('The Dataset box', 'b_data_loading/01_loading_options_overview', 'the-dataset-box'),
      doc('Dataset identity', 'b_data_loading/06_dataset_identity_why_it_matters', 'the-one-sentence-definition'),
    ],
  },
  'dataset-left-out': {
    title: 'Not read, not used',
    body: [
      'What the file holds and Cellucid leaves out, each with its reason. The rest of the dataset is as the file has it, and the file is not changed.',
      'A column is left out for a name no field can have (a tab in it) or values of a type no field holds. Rename or convert it in the file and open it again to see it here.',
      'A default is what the file says it opens with: an embedding, the columns listed. One that names something since renamed or removed is not used, and Cellucid chooses as for any file (every column is listed).',
    ],
    links: [
      doc('A column the browser cannot read', 'b_data_loading/07_file_format_expectations', 'a-column-the-browser-cannot-read'),
      doc('What is read of an R object', 'b_data_loading/17_open_r_objects', 'what-is-read'),
    ],
  },
  'data-mapping': {
    title: 'Data mapping',
    body: [
      'Which stored arrays this dataset is drawn from: the embeddings views can show — any number, of any mix of 1D, 2D and 3D — the neighbor graph, the gene names and expression matrix, the latent space of outlier filters and the vector fields.',
      'A dataset (an `.h5ad` or Zarr store opened in the browser, from a link or the samples, served by `cellucid serve`, or shown from a notebook) can use any of its `obsm` arrays (at any 1 to 3 of their columns), `obsp` graphs and expression matrices.',
      'A file without a UMAP opens on a best guess, marked guessed. Sessions record the mapping and restore it.',
      'Collapsed, its header says what is mapped in one line (the embeddings on and each dimension\'s default); click it to change the mapping. Whether it is open is remembered in this browser.',
    ],
    links: [
      doc('Data mapping', 'b_data_loading/13_data_mapping', 'at-a-glance'),
      doc('Best guess', 'b_data_loading/13_data_mapping', 'the-default-of-each-dimension-and-the-best-guess'),
    ],
  },

  'data-mapping-embeddings': {
    title: 'Embeddings',
    body: [
      'Turn on every embedding a view may show — several of one dimension too, such as UMAP, t-SNE and PCA in 2D. Turning one on loads nothing until a view shows it.',
      'Default marks the one embedding per dimension that new views of that dimension, and the keys 1, 2 and 3, show first. A view you turned to an embedding keeps it when the default changes.',
      'An embedding’s dimension (`2D`) opens its editor: show it in any dimension its columns allow — a 3-column array in 1D, 2D or 3D, a 2-column one in 1D or 2D — and pick the column each axis reads. For an array wider than three columns, such as `X_pca`, Add columns adds another selection (for example components 3 and 4).',
      'Apply loads and checks every embedding a view must switch to. A value that cannot be drawn (NaN or infinity) is refused, naming its cell. A view showing an embedding you turn off switches to its dimension’s default.',
    ],
    links: [
      doc('Choose the embeddings', 'b_data_loading/13_data_mapping', 'choose-the-embeddings-views-can-show'),
      doc('Dimension and columns', 'b_data_loading/13_data_mapping', 'dimension-and-columns-of-an-array'),
    ],
  },

  'data-mapping-genes': {
    title: 'Genes',
    body: [
      'Expression: the matrix gene values are read from, `X`, a layer such as `counts`, or `raw.X` (which has its own, often longer, gene list). Gene names: the var index or any var column of text, categories or integers, such as `gene_symbols` beside an Ensembl index.',
      `A matrix of counts is marked “counts”; “corrected” marks counts without their ambient RNA, made by Ambient RNA in ${PLACES.compute.name} or stored by decontX, SoupX or CellBender. Cellucid never chooses a corrected matrix by itself. Look at a marker in both before you rely on it: low expression that is real can go with the soup.`,
      'A missing name takes the gene’s var-index name, and repeated names are made unique (`MATR3`, `MATR3-1`), as in AnnData. A view keeps the genes it is colored or filtered by, with what you set for them: other names for the same matrix keep the column, and `raw.X` finds a gene by name. A gene missing from the new list, and a filter or color range between counts and log values, are removed, and a notice says which. Analyses keep their settings and lose their results.',
    ],
    links: [
      doc('Genes', 'b_data_loading/13_data_mapping', 'genes-and-expression'),
    ],
  },
  'data-mapping-expression-values': {
    title: 'Expression values',
    body: [
      'Normalize to library size: each cell’s values scaled to a target total, x · target / the cell’s total. The target is 10,000 counts, or the median of the cells’ totals (Single-cell Best Practices’ choice), taken once when chosen and kept as that number; Retake takes it again over more cells. Log transform: ln(1 + x), after the normalization when both are on. Together they are scanpy’s normalize_total then log1p, and Seurat’s LogNormalize. Without them, a mean of raw counts mostly measures each cell’s sequencing depth.',
      'What the genes are shown in, everywhere: colors, the legend (its units), filters, highlights by value, the cell card, an agent’s reads, and the Detailed and Correlation analyses. Obs fields never change. Marker genes, Differential expression, Dot plot and Gene signature take a matrix of counts normalized and log1p whatever is shown here, to the target chosen here; Differential expression with Replicates sums each sample’s raw counts and normalizes the samples itself (TMM, log-CPM).',
      'A cell’s total is the obs column the file names (prepare() writes total_counts), else a column named like one (n_counts, nCount_RNA), else the sum of every gene, read once and kept: the line under the switch says which, and what that reads. Offered for a matrix of counts only; off by default, so a first look reads nothing more. A view colored by a gene keeps it; the color ranges and filters of genes are removed, being in the old units, and a notice says which.',
    ],
    links: [
      doc('Expression values', 'b_data_loading/13_data_mapping', 'expression-values'),
    ],
  },
  'data-mapping-protein-values': {
    title: 'Values of proteins',
    body: [
      `Raw counts: the antibody counts as the file stores them. CLR: the centered log ratio within each cell, ln(1 + x / g), where ln g is the mean of ln(1 + x) over the cell’s proteins, so each protein is read against the others of its own cell. It is Seurat’s NormalizeData(normalization.method = "CLR", margin = 2) and muon’s prot.pp.clr(axis=1), and it reads every protein once. DSB: how many standard deviations a protein lies above what its antibody reads in droplets with no cell, less the cell’s own noise, so 0 is background; it is there once DSB under ${PLACES.compute.name} › Prepare has run, or where the file has a layer named dsb.`,
      'Proteins and hashtags are never scaled to a library size: a panel holds the few proteins somebody chose, so a cell’s total of them says which it has, not how deep it was read. Computations and tests on proteins read their counts as CLR whatever is shown here; to take another matrix, such as dsb, choose it under Matrix there.',
    ],
    links: [
      doc('Values of proteins', 'b_data_loading/13_data_mapping', 'values-of-proteins'),
    ],
  },
  'data-mapping-latent': {
    title: 'Latent space',
    body: [
      'The `obsm` space (scVI, PCA) where a categorical field’s outlier filter measures each cell’s distance to its category’s center; the filter hides the farthest share of each category.',
      'Apply reads nothing: an outlier filter in use is measured again in the new space, with progress and Cancel, and keeps its threshold. A space with a missing value is refused when it is first read. The space a file stores outlier distances for is marked “outliers stored” and filters at once. None turns outlier filters off.',
    ],
    links: [
      doc('Latent space', 'b_data_loading/13_data_mapping', 'latent-space'),
      doc('Outlier filtering', 'e_filtering/02_outlier_filtering_per_active_field', 'stored-or-computed'),
    ],
  },
  'data-mapping-vectors': {
    title: 'Vector fields',
    body: [
      'Which `obsm` arrays are drawn as vectors (velocity, drift) on which embedding. An array fits an embedding as wide as its dimension, or as wide as the embedding’s array, read at the same columns. An array named for an embedding the way scVelo names it (`velocity_umap` for `X_umap`, `velocity_branches` for `X_branches`) is marked suggested and is bound when the file opens.',
      'A view draws a vector field only while it shows an embedding the field is bound to. Values are read when the overlay first shows them.',
    ],
    links: [
      doc('Vector fields', 'b_data_loading/13_data_mapping', 'vector-fields'),
      doc('Enable the overlay', 'i_vector_field_velocity/02_enabling_overlay_and_selecting_field', 'availability-states'),
    ],
  },
  'data-mapping-knn': {
    title: 'Neighbor graph',
    body: [
      `The graph that KNN edges and the ${SELECTION_TOOLS.knn.name} selection tool use: any square \`obsp\` matrix with one row per cell, such as \`connectivities\` from \`sc.pp.neighbors()\` or \`<key>_connectivities\` from \`neighbors(key_added=…)\`.`,
      'Apply reads and checks the graph first. It must be symmetric, with a zero diagonal and no negative or missing weight; a graph that is not, such as `distances`, is refused and stays unavailable. Shown edges are redrawn from the new graph. None turns them off.',
    ],
    links: [
      doc('Neighbor graph', 'b_data_loading/13_data_mapping', 'neighbor-graph'),
      doc(SELECTION_TOOLS.knn.name, 'f_highlighting_selection/02_selection_tools_document_each_tool', 'neighbors'),
    ],
  },
  subsampling: {
    title: 'Subsampling',
    body: [
      'How much of the dataset is read, in two steps:',
      {
        list: [
          'Cells to open: which of the dataset\'s cells are on the map (every one, or a subsample).',
          'Genes read for: of the cells open, how many each gene is read for. It shows only for a file stored cell by cell, where a gene is first read for a sample of the open cells.',
        ],
      },
      'Collapsed, its header says both in one line ("100% cells · genes read for 6%"; while a large dataset is still growing to its cells, "100% cells · reading 197K"); click it to change them. Whether it is open is remembered in this browser, never in a session or the address. The legend of a gene and an analysis\'s gene sample line open it at Genes read for.',
    ],
    links: [
      doc('Subsampled loading', 'b_data_loading/21_subsampled_loading', 'cells-to-open'),
      doc('Genes read for', 'b_data_loading/21_subsampled_loading', 'genes-read-for'),
    ],
  },
  'open-data': {
    title: 'Open data',
    body: [
      'Four ways to open a dataset. Opening one replaces the dataset that is open now.',
      {
        list: [
          'Sample dataset: a public dataset, read in place as each view needs it. While a catalog of several datasets is connected, this list shows its datasets instead.',
          'My datasets: the datasets you opened in this browser, each opened again with one click.',
          'File or folder from this computer: AnnData (`.h5ad`, `.zarr.zip`, a `.zarr` folder), a Seurat or SingleCellExperiment object (`.rds`, `.rda`/`.RData`), MuData (`.h5mu`, MuData Zarr), Loom (`.loom`), a 10x Cell Ranger `.h5`, a Cell Ranger or Space Ranger outs/ folder, a Xenium output folder, a SpatialData store, or a MatrixMarket folder. Nothing is uploaded.',
          'Link or server: a link or an id of published data, or the address of a `cellucid serve` server.',
        ],
      },
      'Every format is read as AnnData. For large datasets, an AnnData file written by `cellucid.prepare()` (Python) or `cellucid_prepare()` (R) reads fastest.',
    ],
    links: [
      doc('Loading options', 'b_data_loading/01_loading_options_overview', 'at-a-glance'),
      doc('Choose a workflow', 'b_data_loading/01_loading_options_overview', 'fast-path-choose-a-workflow-decision-tree'),
    ],
  },
  // ----------------------------------------------------------------- Agents
  'agent-connect': {
    title: 'Your AI app',
    body: [
      'Work in Cellucid from the AI app you have, with no API key: choose it, press its button once, and ask it what stands below. Each step it takes is kept in the history, labeled as its own, and one click undoes its whole turn.',
      { list: [
        'Works in this tab: Claude or ChatGPT, on the web or a phone, reads and changes what you see here. Once added, it opens a page with a code; Open Cellucid to approve there brings you here to Allow or Deny, or you type the code under Connect code. Only the browser that shows that page can approve: a code or link from someone else connects nothing.',
        'Works on your files: an app on this computer opens the file you name and needs no tab. Claude takes an extension; every other app is sent a request, sets Cellucid up itself and asks you before each installation.',
        'Manage… lists the agents connected to this browser: Remove ends one; Forget this browser ends them all.',
      ] },
      'The Cellucid relay passes the requests of Claude and ChatGPT to this tab and the answers back. It keeps no account and no chat, and no dataset bytes pass through it. Requests go to the Cellucid tab of this browser used last.',
    ],
    links: [
      doc('Use Cellucid in your AI app', 'g_agents/02_use_cellucid_in_your_ai_app', 'your-app'),
      doc('What the relay keeps', 'g_agents/02_use_cellucid_in_your_ai_app', 'what-the-relay-carries-and-keeps'),
      doc('What goes over the network', 'o_accessibility_privacy_security/02_privacy_model', 'what-goes-over-the-network-and-why'),
    ],
  },
  'agent-approval': {
    title: 'Approving a connection',
    body: [
      'An app asks to work in Cellucid in this browser. Allow it only if you started connecting from that app yourself, just now, and the code matches the one on the page that asked. Claude and ChatGPT are named by the site that vouches for them (claude.ai, chatgpt.com); another app carries a warning.',
      `Allowing lets it read the open dataset and act in it; every step it takes is kept in the history and can be undone. Deny, or closing this, sends it away. ${placePath(PLACES.agents, PLACES.agentConnect)} › Manage… removes a connection later.`,
    ],
    links: [
      doc('Approve it once', 'g_agents/02_use_cellucid_in_your_ai_app', 'approve-it-once'),
      doc('What goes over the network', 'o_accessibility_privacy_security/02_privacy_model', 'what-goes-over-the-network-and-why'),
    ],
  },
  'my-datasets': {
    title: 'My datasets',
    body: [
      'The datasets you opened in this browser, most recent first: links and repository datasets, Cellucid servers, and files and folders of this computer. Samples are under Sample dataset. The menu offers the five most recent; All… lists every one with its details and saved states.',
      'A choice opens it again with one click, with the cells you chose for it. Continue opens it with its latest saved state. A file or folder opens again where the browser keeps its handle (Chrome, Edge; it may ask first); elsewhere you choose it again.',
      'Kept in this browser only, never uploaded: no server, no account. What a link carried to grant access (a key, a token) is never kept. Forget takes a dataset off the list; its saved states stay unless you tick them. A private window keeps the list until it closes.',
      'To take them to another browser, All… › Export… writes the datasets and saved states you tick to a .cellucid-library file (saved states whole, conversations with agents included); Import… there adds them beside what it keeps, replacing nothing.',
    ],
    links: [
      doc('My datasets', 'b_data_loading/01_loading_options_overview', 'my-datasets'),
      doc('Privacy', 'o_accessibility_privacy_security/02_privacy_model', 'indexeddb-larger-local-cache-persists-until-cleared'),
    ],
  },
  subsample: {
    title: 'Cells to open',
    body: [
      'How much of a dataset is read. At 100% every cell is; below it, a share of the cells, chosen by a seed, and everything (the view, filters, analyses, genes, exports) works on those cells alone. Over a network, less is downloaded: only the parts of the file that hold the chosen cells.',
      {
        list: [
          'File default: on a file Cellucid wrote, Uniform with the file\'s own seed; on any other file, Blocks. Either way only about the chosen share of the file is read.',
          'Blocks: whole runs of neighboring cells, aligned to how the file stores them, so parts holding only left-out cells are never read. Cells stored next to each other (often of one sample) come together; Details says how far its categories are from every cell\'s. How long the runs are follows how fast the file is read, so the same share and seed can open other cells in another browser; a session and a copied link open the same.',
          'Uniform: every cell equally likely. Except on a file Cellucid wrote, with its own seed, it reads more of the file, and Details says how much. A smaller share keeps a subset of the cells a larger one keeps, with the same seed (as Blocks does).',
          'Stratified: every category of a column of the file in proportion, or the same count of each (Same count per category).',
          'Spatial: on a grid over an embedding of the file, dense regions are thinned and sparse ones kept.',
        ],
      },
      'Apply of a larger or smaller share with the same method and seed changes the open cells in place: raising reads only the added cells, lowering reads nothing, and the camera, fields, filters, highlights and labels stay (analysis results are marked Stale). Another method or seed reads the dataset again. Datasets opened next in this tab take the same share. A session saved now opens these same cells. At least 2 cells open: one has no coordinate variation to draw.',
      'A dataset too large for this device opens with as many cells as fit (with the file\'s default), and says so; Open all cells reads every cell anyway. A link can name a subsample (cells=10%&sample=blocks&seed=0); Copy link copies one that opens exactly these cells.',
      'A file stored cell by cell (sparse CSR, or dense in blocks of whole cells) opens every cell the device holds on the map, and a gene is read for a sample of them, as many as one gene reads in about 20 seconds on this connection (or as its gene index fits memory). Genes read for, below, says how many and reads genes for more of them.',
      'One line under the settings says how the open cells were chosen; Details lists the facts behind it: the cells open, method and seed, why this many (the memory needed and what the device has), the cells genes are read for and why, what a gene costs on how the file is stored, the cell set\'s digest and how well a field\'s categories are kept.',
    ],
    links: [
      doc('Subsampled loading', 'b_data_loading/21_subsampled_loading', 'cells-to-open'),
      doc('How the cells are chosen', 'b_data_loading/21_subsampled_loading', 'how-the-cells-are-chosen'),
    ],
  },
  'kept-stores': {
    title: 'Stored',
    body: [
      'What this browser keeps so datasets open again faster (converted files, downloads, downloaded parts, gene indexes, computed results, library files, the histories it kept and host speeds), in this site\'s private storage in your browser profile and never uploaded; Manage… shows where and how much, and removes what you choose, the list of My datasets included.',
    ],
    links: [
      doc('Stored in this browser', 'b_data_loading/01_loading_options_overview', 'stored-in-this-browser'),
      doc('Privacy', 'o_accessibility_privacy_security/02_privacy_model', 'origin-private-file-system-dataset-derived-kept-across-visits'),
    ],
  },
  'local-files': {
    title: 'File or folder',
    body: [
      'Open… offers two choices, because a browser dialog picks files or one folder, never both:',
      {
        list: [
          'File…: an `.h5ad`, `.rds`, `.rda`/`.RData`, `.h5mu`, `.loom` or 10x Cell Ranger `.h5` file, or a `.zarr.zip` archive holding one AnnData, MuData or SpatialData Zarr store. An `.h5seurat` file is recognized and refused, with the line that converts it.',
          'Folder…: a `.zarr` store folder (AnnData, as `cellucid.prepare()` and `cellucid_prepare()` write it, MuData Zarr, or SpatialData Zarr, which asks which of its tables opens and puts the cells on the image of their tissue), a Cell Ranger outs/ folder, whose UMAP and t-SNE are read with its matrix, a Space Ranger one, whose spots stand on the picture of the slide (a Visium HD one asks which: its bins of one size, or its segmented cells), a Xenium output folder, whose cells stand where they are in the tissue, or a MatrixMarket folder (a `matrix.mtx` with its features and barcodes). Choose the folder itself.',
        ],
      },
      'You can also drop a file or a folder anywhere on the page. Files stay on this computer: the browser reads them and nothing is uploaded.',
      `What you open is listed under ${PLACES.myDatasets.name}, to open again with one click where the browser keeps its handle (Chrome, Edge); elsewhere you choose it again.`,
      'Safari’s folder dialog leaves out hidden files (names starting with “.”), where a Zarr v2 store keeps its metadata: in Safari, drag the folder onto the page or open its `.zarr.zip`. A Zarr v3 store opens either way.',
    ],
    links: [
      doc('Browser file picker', 'b_data_loading/03_browser_file_picker_tutorial', 'fast-path-wet-lab-friendly'),
      doc('Hidden metadata files', 'b_data_loading/03_browser_file_picker_tutorial', 'hidden-metadata-files'),
      doc('What Cellucid reads', 'b_data_loading/07_file_format_expectations', 'what-cellucid-reads'),
    ],
  },
  'data-address': {
    title: 'Link or server',
    body: [
      'One address bar for published data and for a Cellucid server. What you type decides which:',
      {
        list: [
          'A port (`8765`), `localhost:8765` or `host:port`: the `cellucid serve` server there.',
          'A link or an id: a CELLxGENE link or id, an NCBI GEO accession (`GSE123456`), a Zenodo or Figshare record or DOI, a Hugging Face dataset (`hf:user/repo`), a Dropbox, Google Drive or OneDrive file link (OneDrive, and Drive files that are not public, after a sign-in), or a GitHub link or `owner/repo/path`.',
          'A web address ending in `.h5ad`, `.h5mu`, `.loom`, `.h5`, `.rds`, `.rda`, `.zip`, `.zarr` or `datasets.json`: that file, store or catalog.',
          'Any other web address: a server when one answers there, otherwise a folder of datasets.',
        ],
      },
      `What is connected is shown under the bar, with Disconnect. Linked data is read in place, only what each view needs; its host must allow other sites to read it (CORS). What this browser keeps of it for the next visit is under ${PLACES.stored.name}.`,
    ],
    links: [
      doc('The address bar', 'b_data_loading/14_open_from_link', 'the-address-bar'),
      doc('What you can paste', 'b_data_loading/14_open_from_link', 'what-you-can-paste'),
      doc('Server mode', 'b_data_loading/04_server_tutorial', 'fast-path-cli'),
      doc('SSH tunnel', 'b_data_loading/04_server_tutorial', 'remote-server-access-ssh-tunnel-workflow'),
      doc('Why a link is refused', 'b_data_loading/14_open_from_link', 'why-a-link-can-be-refused'),
    ],
  },
  'session-file': {
    title: 'Save and Open',
    body: [
      'Save… writes a `.cellucid-session` file or keeps the history in this browser under a name: the history (in a file, the branches you tick, main and the one shown by default), the current state only (one step, without how you got there), or the steps only (a replay plan for any dataset). For a file you choose whether notes, conversations, Recently deleted, analysis results, times and where the dataset opens from go with it; What’s inside lists everything the file holds.',
      'Open… opens a saved state of this browser or a session file. A file’s histories are added beside yours, never in place of them; a file of another dataset is offered as a replay of its steps on this one.',
    ],
    links: [
      doc('What is saved', 'l_sessions_sharing/02_what_gets_saved_and_restored', 'quick-summary-read-this-if-you-only-have-60-seconds'),
      doc('Which save do I need?', 'l_sessions_sharing/03_save_restore_ux', 'which-save-do-i-need'),
    ],
  },

  // ------------------------------------------------------------------ State
  'history': {
    title: 'History',
    body: [
      'Every change to the dataset shown is a step: coloring, filters, labels, highlights, views, analyses, the camera and the layout. Steps of an agent (Claude, ChatGPT) or a notebook (Python, R) carry its name; an agent’s turn is one row you can undo at once.',
      'Click a row to select it, double-click to show that step, and › to open its details (who, when, the code, what changed, notes, and its actions). Acting after going back starts a branch: the steps you left stay, as a branch’s row where they part. Camera moves, colors and layout changes in a row fold into one row (Moved the camera ×6, or 3 display steps); undo still goes step by step.',
      'Shift+click selects several steps of one line: Group names them as one node and keeps every step; Merge into one step replaces them with their net change. Recording can be paused from the status line: changes still apply, and resuming keeps them as one step.',
      'Keys in the history:',
      // From the one shortcut table (`ui/onboarding/shortcut-table.js`), with undo and redo.
      { list: [...shortcutGroup('history').rows, ...shortcutGroup('general').rows.filter(row => /^(Undo|Redo)/.test(row.label))]
        .map(row => `${shortcutKeysText(row)}: ${row.label}`) },
    ],
    links: [
      doc('The history', 'm_state_history/01_the_history', 'the-history-graph'),
      doc('Undo and redo', 'm_state_history/01_the_history', 'undo-and-redo'),
      doc('Branches', 'm_state_history/02_branches_histories_and_comparing', 'branches'),
      doc('Tour and exports', 'm_state_history/04_tour_methods_and_report', 'play-as-a-tour'),
    ],
  },
  'history-record-camera': {
    title: 'Camera moves',
    body: [
      'On (the default), every camera move and change of navigation is a step. Off, camera moves make no step, and undo, redo and jumps leave the camera where it is; the steps still keep each view, so a tour, Compare and a shared file show it.',
      'It never touches the analysis: colors, filters, labels and results are always recorded. It is a setting of this browser, for every dataset; turned on again, the next move is recorded.',
    ],
    links: [
      doc('History settings', 'm_state_history/05_recording_groups_notes_and_cleanup', 'history-settings'),
    ],
  },
  'history-record-layout': {
    title: 'Panels and theme',
    body: [
      'Off (the default), docking, moving and resizing panels and analysis windows, opening sections, rows of Analysis and their options, hiding the sidebar and the theme make no step, so undo goes straight to the last change of the analysis, and going back leaves them as they are. On, each is a step.',
      'It never touches the analysis. It is a setting of this browser, for every dataset.',
    ],
    links: [
      doc('History settings', 'm_state_history/05_recording_groups_notes_and_cleanup', 'history-settings'),
    ],
  },
  'history-record-new-datasets': {
    title: 'New datasets',
    body: [
      'On (the default), the history of a dataset you open starts recording. Off, it starts paused: nothing you do is a step until you resume recording (the Paused switch at the start of the History status line).',
      'It is a setting of this browser, for every dataset; a history that is recording already goes on.',
    ],
    links: [
      doc('History settings', 'm_state_history/05_recording_groups_notes_and_cleanup', 'history-settings'),
    ],
  },
  'history-ask-while-paused': {
    title: 'Ask before going back',
    body: [
      'When recording is paused and you go back to an earlier step: on (the default), you are first asked whether to keep what you changed meanwhile as one step (Keep and go) or drop it (Discard and go); off, it is kept as one step without asking.',
      'It is a setting of this browser, for every dataset.',
    ],
    links: [
      doc('History settings', 'm_state_history/05_recording_groups_notes_and_cleanup', 'history-settings'),
    ],
  },
  'history-autosave': {
    title: 'Autosave in this browser',
    body: [
      'On by default: every step is written to this browser a moment after it is made, so a closed tab or a crash loses at most the change of its last moment, and opening the dataset again offers to continue. Off, nothing is written (Save… › This browser still keeps a state under a name); turned on again, the whole history is written.',
      'A browser can remove what it keeps: Safari does once you have used it on seven days without a click here. Save what matters to a file with Save….',
    ],
    links: [
      doc('Every step is kept', 'm_state_history/03_saved_states_and_autosave', 'continue-where-you-left-off'),
      doc('What a browser removes by itself', 'b_data_loading/01_loading_options_overview', 'what-a-browser-removes-by-itself'),
      doc('History settings', 'm_state_history/05_recording_groups_notes_and_cleanup', 'history-settings'),
    ],
  },
  'history-diff': {
    title: 'Compare two steps',
    body: [
      'Choose any two steps of this history, on one branch or on two (each step is listed once, under its branch), to see what differs between the state after one and after the other, part by part: fields and labels, filters, colors, highlights, views, camera, settings and layout.',
      'Nothing is changed or shown: the comparison reads the steps as they were kept.',
    ],
    links: [
      doc('Compare two steps', 'm_state_history/02_branches_histories_and_comparing', 'compare-two-steps'),
    ],
  },
  'saved-states': {
    title: 'Open',
    body: [
      'Every history this browser keeps, for every dataset: the autosave of each dataset and the ones you saved under a name (Save… › This browser). Open one to continue where it left off (its dataset is opened first), rename it, delete it, or replay its steps on the dataset shown, in a new history. Never uploaded.',
      'One marked Only in this browser is in no file, and any browser can remove what a site keeps: Safari once you have used it on seven days without a click in Cellucid, Firefox in strict mode after 45 days, every browser when the disk runs low. Save to a file, beside the words, downloads it.',
      'Open a session file… loads one beside your histories. Replay a session file here… applies its steps by name on the dataset shown; what does not match is reported.',
    ],
    links: [
      doc('The Open dialog', 'm_state_history/03_saved_states_and_autosave', 'the-open-dialog'),
      doc('What a browser removes by itself', 'b_data_loading/01_loading_options_overview', 'what-a-browser-removes-by-itself'),
      doc('Continue where you left off', 'm_state_history/03_saved_states_and_autosave', 'continue-where-you-left-off'),
      doc('Privacy', 'o_accessibility_privacy_security/02_privacy_model', 'indexeddb-larger-local-cache-persists-until-cleared'),
    ],
  },
  'history-anndata-save': {
    title: 'Save AnnData with this state',
    body: [
      'Into the folder adds what this state made to the Zarr folder the dataset was opened from: computed results, fields, highlight groups and gene sets as new elements, with a record in uns[\'cellucid\']. Nothing the folder holds of its own is rewritten: renaming, relabeling or recoloring its own columns is left to a copy, and only what an earlier save into the folder wrote is replaced or removed. You see the list before anything is written.',
      `Only Chrome and Edge can write into a folder on this computer; elsewhere, and for a file, a link or a folder not opened with ${PLACES.openData.name} › Open…, save a copy.`,
      'As a new file writes a Cellucid-ready AnnData (.zarr.zip) of the whole dataset with this state applied, as Python and R apply a session.',
    ],
    links: [
      doc('Save AnnData with this state', 'm_state_history/06_sharing_and_replay', 'save-anndata-with-this-state'),
    ],
  },
  'history-share': {
    title: 'Save',
    body: [
      'Save to: a session file, to keep or to send, or this browser, under a name Open… lists (never uploaded); the rest of the dialog is the file’s.',
      'History: the branches you tick (in this browser, every one), with every value, opening as it is on this dataset. Current state: what is shown now as one step, without notes, conversations, agents or times. Steps only: no cells and no values, a plan that replays on any dataset.',
      'Starting view: for a dataset you publish in a catalog of your own (a folder with a datasets.json). What is shown now becomes what the dataset opens on there: colors, filters, camera, views and settings; no steps, panels or theme, and nothing you made (highlights, gene sets, renamed labels). It is saved as a file, with the entry to paste into datasets.json.',
      'Results: analysis results and what Compute made (clusters, embeddings, QC numbers, a gene selection) in the file with their values, or computed again when it is opened (smaller). Intermediates: what was computed on the way to a result (neighbor graphs, PCA): computed again when first needed (PCA reads the expression matrix again, and is priced and asked first), or included (larger). An embedding or a graph a notebook pushed is always in the file with its values. Your files: your own files its steps read (gene sets, networks, interactions, cell type models), so a result can be made again, or left out (their names stay). Times: exact, the dates only, or none. Dataset: its name, its citation and where it opens (file name, link or server), or its name only.',
      'The line above Save file counts what the file holds; What’s inside lists every kind of content it carries, the privacy of the file in one table.',
      `As a link: put the file where others can read it (a GitHub repository, Zenodo, your web space). Its address, in ${placePath(PLACES.session, PLACES.dataset)} › Share… › With a session or after app.cellucid.com/?session=, makes a link that opens it on its dataset. Saved with the dataset’s name only, or on a file of your computer, whoever opens the link is asked for the data.`,
    ],
    links: [
      doc('A link that opens a session', 'l_sessions_sharing/13_share_links_badges_and_embeds', 'a-link-that-opens-a-session'),
      doc('What is saved', 'l_sessions_sharing/02_what_gets_saved_and_restored', 'quick-summary-read-this-if-you-only-have-60-seconds'),
      doc('Save a history', 'm_state_history/06_sharing_and_replay', 'save-a-history'),
      doc('A starting view for your catalog', 'l_sessions_sharing/04_official_sample_states', 'for-your-own-catalog'),
    ],
  },
  'history-deleted': {
    title: 'Recently deleted',
    body: [
      'Every edit of the history can be undone here: deleted steps and branches, merges, groups, renames, notes and bookmarks, removed histories. Restore puts it back exactly, or as new (“X (restored)”) when what it changed was changed again.',
      'Nothing expires. Empty frees the memory an entry holds; it can no longer be restored. Ctrl+Z stays for the state.',
    ],
    links: [
      doc('Recently deleted', 'm_state_history/05_recording_groups_notes_and_cleanup', 'recently-deleted'),
      doc('Delete one step', 'm_state_history/01_the_history', 'delete-one-step'),
    ],
  },
  'history-map': {
    title: 'Branch map',
    body: [
      'Every branch at once: the graph with each branch on its own lane, and the table of branches with where each starts, its steps and its last change. Click a branch in the table to find it in the graph; double-click to show it.',
      'Tick branches to archive or delete several. Main and locked branches are not deleted; archived ones are hidden from the sidebar and kept.',
    ],
    links: [
      doc('The branch map', 'm_state_history/02_branches_histories_and_comparing', 'the-branch-map'),
    ],
  },
  'history-replay': {
    title: 'Replay report',
    body: [
      'Each step of the replayed history and what became of it here, marked before it: applied (a check), changing nothing here (=), not applied with why (a cross), skipped (a dash: a change made outside the steps) or stopped (a square). A step not applied is kept, flagged; its button shows it in the graph.',
      'A step that names a field, a category or a gene this dataset lacks offers Use instead: choose the name it has here, then Replay again with these names replays the same steps in a new history, which keeps the names chosen. Keep as is closes the report.',
    ],
    links: [
      doc('Replay on another dataset', 'm_state_history/06_sharing_and_replay', 'replay-a-history-on-another-dataset'),
    ],
  },
  'history-memory': {
    title: 'History memory',
    body: [
      'The history keeps every value of every step in memory, and what Recently deleted holds, so any step comes back exactly; nothing is dropped to make room. Values are kept once, however many steps share them, so most steps cost nothing; large cell sets (a selection of many cells, hidden cells) and analysis results cost the most.',
      'When the history passes what this device has room for, the status line says so and names the largest parts. Each step’s part has Show; Recently deleted… empties what it keeps; merging steps into one keeps only their net change.',
    ],
    links: [
      doc('Recently deleted', 'm_state_history/05_recording_groups_notes_and_cleanup', 'recently-deleted'),
    ],
  },
  'history-report': {
    title: 'Report',
    body: [
      'The report lists the dataset and the software, a methods paragraph and every step shown with who took it, when, its parameters and what it changed, then the pseudocode. It opens in a window of its own, to read, print or save as PDF.',
      'A picture of the selected view, drawn as the figure export draws it, can follow each step you choose (the bookmarks and the last step of each group by default): each is shown in turn and drawn, then the history returns to the step it showed. No picture is ever stored in the history. Pictures take a moment per step; turn them off for a report of the steps alone (this browser remembers it).',
    ],
    links: [
      doc('Print report', 'm_state_history/04_tour_methods_and_report', 'print-report'),
      doc('Methods paragraph', 'm_state_history/04_tour_methods_and_report', 'copy-methods-paragraph'),
    ],
  },

  // ----------------------------------------------------------------- Agents
  'agent-chat': {
    title: 'Chat',
    body: [
      'Ask an agent (Claude, or OpenAI’s models behind ChatGPT) about the dataset shown, or have it work in it: color by a field, filter, compare groups, run an analysis, annotate clusters. It reads the dataset through the same tools as Claude and ChatGPT connected to Cellucid.',
      'Every change it makes is a step of the history, marked with its name. Each message you send is one turn: Undo turn under it takes the turn back (when you or another agent acted meanwhile, it asks whether to take out only the turn’s own steps or everything since it began). Stop ends the turn; a step it was taking is rolled back. A message sent while it works is read as soon as the step it is on ends.',
      'What it may do without asking is yours to set (Permissions, in the settings): by default it asks you here before heavy work, before pausing the history, and before what the history cannot take back (writing a file, deleting what was saved, a large download, publishing).',
      'The conversation is kept with the history of this dataset, so it comes back with Continue and a saved state; another dataset shows its own. After New chat, the ones before are under Earlier chats. A turn still running when you open another dataset stops; one whose agent opened it goes on there. Save… leaves the conversations out unless you tick Conversations in its dialog.',
      'Requests go from this tab straight to the provider you chose, with your API key; it is billed to your account. Cellucid has no server in between. Sent, under each turn, says what left this browser: your message and the tool results. The dataset\'s files stay here, but a result can carry part of the data (the values of cells, a picture of the plot).',
      '`/` opens the chat from anywhere on the page. Export saves the chat as Markdown.',
    ],
    links: [
      doc('Steps of agents', 'm_state_history/01_the_history', 'steps-of-agents-and-notebooks'),
      doc('The chat bar', 'g_agents/01_chat_bar', 'turns'),
      doc('What is sent', 'g_agents/01_chat_bar', 'what-is-sent-sent'),
    ],
  },
  'agent-chat-key': {
    title: 'API key',
    body: [
      'Your own key from the provider (Anthropic for Claude, OpenAI for its models); Get a key opens the page where you make one. Its use is billed to that account.',
      'By default it is kept for this tab only: a reload keeps it, closing the tab forgets it. Remember on this browser keeps it until you press Forget, for every tab of this browser profile. Either way it stays in this browser, is sent only to its provider, and is never written to a session file or the history.',
      'A key the provider refuses is said here; the models listed are the ones this key may use.',
    ],
    links: [
      doc('sessionStorage', 'o_accessibility_privacy_security/02_privacy_model', 'sessionstorage-per-tab-clears-when-the-tab-closes'),
      doc('localStorage', 'o_accessibility_privacy_security/02_privacy_model', 'localstorage-persists-until-cleared'),
      doc('Chat settings', 'g_agents/01_chat_bar', 'settings'),
    ],
  },

  'agent-permissions': {
    title: 'Agent permissions',
    body: [
      'What agents may do in this tab without asking you: the chat bar\'s, and Claude or ChatGPT connected to Cellucid (their tool list says it too). Reading the dataset is always allowed.',
      {
        list: [
          'Changes in this tab: color, filter, highlight, views, new fields, analyses (each a step the history can undo), and opening another dataset (its history stays kept).',
          'Heavy work: what this device and connection, as measured, would take longer than about 10 s to do (a long analysis, reading genes for many cells, opening many cells).',
          'Pausing the history: changes still apply, recorded later as one step.',
          'What cannot be undone: writing a file, deleting what was saved, a large download, publishing.',
        ],
      },
      'Each kind is Ask, Allow or Deny. Ask shows a card with the estimate; the agent waits. Allow Once, in This chat (or connection, until the page closes), or Always (sets the kind to Allow). Deny tells the agent in one sentence.',
      'Modes set every kind at once: Ask before heavy or irreversible (the default), Allow everything undoable without asking, or Read only. Kept in this browser.',
    ],
    links: [
      doc('Permissions', 'g_agents/03_permissions_and_what_agents_see', 'permissions'),
      doc('What agents are sent', 'g_agents/03_permissions_and_what_agents_see', 'what-agents-are-sent'),
      doc('Steps of agents', 'm_state_history/01_the_history', 'steps-of-agents-and-notebooks'),
      doc('Kept in this browser', 'o_accessibility_privacy_security/02_privacy_model', 'localstorage-persists-until-cleared'),
    ],
  },
  'agent-chat-effort': {
    title: 'Effort',
    body: [
      'How much the model thinks before it answers or acts, as its provider offers it for this model: higher is slower and uses more tokens, lower is quicker and cheaper. Model\'s default leaves it to the model.',
      'Claude\'s models list the levels they take; OpenAI does not list them, so a level a model does not take is refused in one sentence, and you choose another.',
    ],
    links: [
      doc('Chat settings', 'g_agents/01_chat_bar', 'settings'),
      doc('Steps of agents', 'm_state_history/01_the_history', 'steps-of-agents-and-notebooks'),
    ],
  },

  'agent-chat-cache': {
    title: 'Keep the chat cached for',
    body: [
      'Every call to Claude sends its instructions, the tools and the conversation so far. Claude keeps a copy of them between calls (its prompt cache), so each call costs a small part of a fresh one. This is about the cost only: the chat you see stays either way.',
      '5 minutes (the default) is cheapest while you keep chatting. 1 hour costs more when a chat starts (about 1.6 times the 5-minute write) and spares the full price again after a pause of more than 5 minutes: choose it when you think between messages.',
      'Claude reuses a copy it already holds: chosen within 5 minutes of a chat cached for 5 minutes, the hour starts only after that copy lapses, so the first long pause still pays the full price once. Choose it before you start.',
    ],
    links: [
      doc('Chat settings', 'g_agents/01_chat_bar', 'settings'),
    ],
  },

  'agent-chat-usage': {
    title: 'Tokens and their cost',
    body: [
      'The tokens are the provider’s own count of every call this chat made. Each call reads the whole conversation again, most of it from the provider’s cache, at a small part of the full price.',
      `The dollars are an estimate: these tokens at the list prices of Anthropic and OpenAI on ${pricesDay()}. What you are billed can differ (a price changed since, a discount, tax); your account at the provider says it. A chat with a model whose price Cellucid does not know shows none.`,
    ],
    links: [
      doc('What a chat costs', 'g_agents/01_chat_bar', 'what-a-chat-costs'),
      doc('Chat settings', 'g_agents/01_chat_bar', 'settings'),
    ],
  },

  // ---------------------------------------------------------- Visualization
  'display': {
    title: 'Display',
    body: [
      'Theme sets the colors of the interface: light, dark, or System, which is as your computer is set and changes with it. Background sets what is drawn behind the cells: a grid box, a studio floor that becomes dotted paper in 2D and in level views, or plain white or black.',
      'Until you pick a background it is Automatic, the word the history uses: it follows the theme.',
      'Both apply at once and are saved in sessions. A session you open shows its own; what you picked here comes back on your next visit.',
    ],
    links: [
      doc('Quick tour', 'a_orientation/03_quick_tour_60_seconds', 'fast-path-click-by-click'),
    ],
  },
  'cells': {
    title: 'Cells',
    body: [
      'Render mode chooses how cells are drawn. Points draws every visible cell as a dot. Volumetric smoke draws their density as a lit cloud (beta: slower, and a figure draws it as PNG or Hybrid only).',
      'Point size is logarithmic. It is the strongest speed lever on large datasets: smaller points cover fewer pixels.',
      'The settings below this one belong to the selected render mode.',
    ],
    links: [
      doc('Render modes', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'choose-the-representation-before-tuning-it'),
      doc('Points mode', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'points-mode'),
    ],
  },
  'shader-quality': {
    title: 'Shader quality',
    body: [
      'Changes what a point looks like. Full adds lighting and fog. Sculpted shades every point as a soft-lit, glossy ball with smooth edges and its legend color at the center, keeps fog, and holds highlighted cells still instead of pulsing them. Light drops lighting and fog, Ultra-light draws squares instead of round dots.',
      'Density ink draws no cell over another: overlapping cells add up, so crowded places are darker and their colors mix. Its strength, and for a numeric field its mix, are set below it.',
      'The first four barely change speed. In 3D views depth testing discards most hidden points before shading. 2D views are drawn without depth and every quality draws them without a discard, so on a dense million-cell 2D embedding with antialiasing on they measured within a few percent of one another (one Apple M1 Pro). Density ink costs more: it adds up every point into a float image the size of the screen and resolves it in two more passes.',
      `For speed in 3D, reach for point size, filtering or ${PLACES.performance.name} below instead.`,
    ],
    links: [
      doc('Shader quality', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'points-mode'),
      doc('Rendering points, measured', 'n_benchmarking_performance/02_performance_considerations_what_gets_slow_and_why', 'rendering-points-measured'),
    ],
  },
  'density-ink': {
    title: 'Density ink',
    body: [
      'Each cell adds ink where it is drawn, and overlapping cells add up instead of hiding one another, so the picture shows where the cells are many. The typical cell is inked alike at any zoom, point size or number of cells: zoom in and the ink follows.',
      'Ink strength scales that, from 0.25× (pale: only the most crowded places dark) to 4× (every cell dark, the crowds saturated); 1× is the default.',
      'Mix, for a gene or another numeric field: Values colors a place by its cells\' mean value on the color map, a color the legend has; Colors mixes the cells\' own colors, which can fall off the map. A categorical field always mixes its colors. Cells with no value and cells not read yet are inked beneath the colored ones, in the colors the other looks give them; filtered cells add nothing.',
      'While it is on it holds 24 bytes of GPU memory per screen pixel, freed when another look is chosen. A figure draws it as PNG or Hybrid; the vector strategies cannot.',
    ],
    links: [
      doc('Density ink', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'density-ink'),
    ],
  },
  'antialiasing': {
    title: 'Antialiasing',
    body: [
      'Smooths the edge of every point. Small dots are almost all edge, so this changes how a dense cloud looks more than any other setting.',
      'It costs most in 2D, where every overlapping point is shaded. On one Apple M1 Pro a dense million-cell 2D view drew about 2.2 times faster without it (11.6 ms against 25.5 ms of GPU time a frame), while 18% of pixels change at point size 0.75.',
      'Until you set it yourself it is chosen automatically: on below 5,000,000 cells in a 3D view and below 200,000 in a 1D or 2D view. It is decided again when a dataset opens or the view changes dimension. Setting it here keeps your choice.',
    ],
    links: [
      doc('What gets slow', 'n_benchmarking_performance/02_performance_considerations_what_gets_slow_and_why', 'rendering-points-measured'),
      doc('Settings that change themselves', 'n_benchmarking_performance/06_edge_cases_performance', 'edge-case-two-settings-changed-themselves-when-you-opened-another-dataset'),
    ],
  },
  'depth-cues': {
    title: 'Depth cues',
    body: [
      'Lighting shades each point like a small sphere, fog fades distant points, and perspective scaling draws far points smaller. Together they make 3D structure readable.',
      'They matter in 3D views; a flat embedding has no depth to show, so until you move the 3D lighting slider each view has lighting off in 1D and 2D and on in 3D. Light and Ultra-light shader quality turn lighting and fog off; Full and Sculpted keep both; Density ink has no lighting, and fog thins the ink of distant cells.',
    ],
    links: [
      doc('Points mode', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'points-mode'),
    ],
  },
  'render-performance': {
    title: 'Performance',
    body: [
      'Level of detail draws a reduced set of points on screen when the camera is far away and the full set as you zoom in; a figure draws every cell. Force LOD level pins one level, to check what a level looks like.',
      'Frustum culling skips points outside the view, which helps when you are zoomed in on part of a large dataset.',
      'Both turn on by themselves when a frame of every cell is measured slower than 33 ms on this device (30 frames a second, what keeps moving the view smooth), and stay on only if frames are then within 33 ms, or at least twice as fast; otherwise every cell is drawn again. They stay off when every cell is fast enough, as it is for small datasets. Each dataset is measured when it opens, and once for each dimension of its embeddings; turning either off yourself is a choice that stands.',
      'They build a spatial index in the background, which takes a moment on large data. They help most with millions of cells and with several views open.',
    ],
    links: [
      doc('Large datasets', 'n_benchmarking_performance/03_large_dataset_best_practices', 'fast-path-large-dataset-survival-checklist-copy-paste-mental-defaults'),
      doc('Multiview on large data', 'n_benchmarking_performance/06_edge_cases_performance', 'edge-case-multiview-on-a-large-dataset'),
    ],
  },
  'smoke-quality': {
    title: 'Smoke quality',
    body: [
      'Grid density sets how finely the cloud samples cell density; it is the only smoke setting that rebuilds the cloud. Every other smoke setting applies on the next frame.',
      'Ray quality and render resolution trade sharpness for speed: lower them first when smoke is slow. Noise detail sets the resolution of the texture that breaks up the cloud.',
    ],
    links: [
      doc('Smoke controls', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'smoke-controls-exact-current-inventory'),
      doc('What is rebuilt', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'what-is-rebuilt-and-when'),
    ],
  },
  'smoke-shape': {
    title: 'Smoke shape',
    body: [
      'Cloud density scales how opaque the cloud is. Fine detail and turbulence add texture; edge softness fades the cloud’s boundary.',
      'Animation speed moves the texture. At 0 the cloud is still and nothing is redrawn while the view is still.',
    ],
    links: [
      doc('Smoke controls', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'smoke-controls-exact-current-inventory'),
    ],
  },
  'smoke-lighting': {
    title: 'Smoke lighting',
    body: [
      'Absorption sets how quickly light dims inside the cloud, scattering how much it glows, and direct lighting how strongly the light source shades it.',
      'Raise absorption to reveal dense cores; lower it to see through the cloud.',
    ],
    links: [
      doc('What the smoke shows', 'c_core_interactions/03_render_modes_points_vs_volumetric_smoke', 'what-the-smoke-cloud-shows'),
    ],
  },
  'connectivity': {
    title: 'Connectivity',
    body: [
      `Draws the dataset’s neighbor graph as lines between cells. It is available when the dataset has one; for an AnnData file, choose the graph under ${placePath(PLACES.session, PLACES.dataMapping)}.`,
      'Only edges between visible cells are drawn, so filters thin the graph too. Max edges caps how many are drawn; on large datasets keep it low to stay fast.',
    ],
    links: [
      doc('Connectivity edges', 'c_core_interactions/07_screenshots', 'connectivity-edges'),
      doc('Name a graph when serving', 'b_data_loading/04_server_tutorial', 'launch-choices-what-the-viewer-opens-on'),
      doc('Choose a graph', 'b_data_loading/13_data_mapping', 'neighbor-graph'),
    ],
  },
  'vector-field': {
    title: 'Vector field',
    body: [
      'Animates particles along per-cell vectors, such as RNA velocity or drift, each bound to one embedding.',
      'It appears when the view shows an embedding the dataset has a vector field for. Particle density and trail length cost the most. With Sync with LOD on, a reduced level of detail also draws fewer particles, spawned only from the cells that level shows.',
    ],
    links: [
      doc('Enable the overlay', 'i_vector_field_velocity/02_enabling_overlay_and_selecting_field', 'availability-states'),
      doc('Overlay settings', 'i_vector_field_velocity/03_core_parameters_document_exact_ui_labels', 'exact-labels-ranges-and-initial-values'),
    ],
  },

  'paga-overlay': {
    title: 'PAGA graph',
    body: [
      'Draws a PAGA result over the cells: a node a group, at the group\'s centroid in the embedding each view shows, its area by the group\'s cells and its color the group\'s in the legend; an edge where two groups are joined more strongly than chance would join their cells, wider and darker the stronger.',
      'It appears when the dataset has a PAGA result, computed in Trajectory or stored in the file (`uns[\'paga\']`). Edges: Above threshold draws every connectivity at least the threshold (0.01, as scanpy\'s `pl.paga`); Tree, the strongest spanning tree; Transitions, a stored velocity PAGA\'s arrows from group to group.',
      'A group a view hides every cell of (by a filter or the legend) is drawn hollow, its edges fainter: the graph stays whole. A PAGA is drawn only while its groups are still the categories it was computed on; otherwise it says why. To name the nodes, turn on centroid labels of its groups field. The settings hold for every view, and a figure draws the same graph.',
    ],
    links: [
      doc('The PAGA graph over the cells', 'c_core_interactions/09_paga_graph_overlay', 'the-controls'),
      doc('PAGA', 'h_analysis/14_compute_methods', 'paga'),
    ],
  },

  // ------------------------------------------------------------- Navigation
  'navigation-mode': {
    title: 'Navigation mode',
    body: [
      {
        list: [
          'Orbit: rotate around an anchor. Best for 3D.',
          'Planar: pan and zoom a flat map. Best for 1D and 2D.',
          'Free-fly: a first-person camera, moved with W A S D.',
        ],
      },
      'Every view navigates on its own: a view showing a 3D embedding orbits and a 1D or 2D one pans, unless you choose another mode for it, which it keeps for that dimension. This setting edits the focused view — and the views linked to its camera, which show the same embedding; Applies to names them. Shortcuts: O, P and G. Camera path keyframes record the mode they were saved in.',
    ],
    links: [
      doc('Navigation modes', 'c_core_interactions/01_navigation_modes_orbit_planar_free_fly', 'pick-the-right-mode-fast-guidance'),
      doc('Each view navigates on its own', 'c_core_interactions/01_navigation_modes_orbit_planar_free_fly', 'each-view-navigates-on-its-own'),
    ],
  },

  'pointer-lock': {
    title: 'Capture pointer',
    body: [
      'Hides the cursor so moving the mouse turns the camera without dragging. Press Esc to release it.',
      'Some embedded pages, such as notebooks, do not allow pointer capture.',
    ],
    links: [
      doc('Free-fly controls', 'c_core_interactions/02_camera_controls_advanced', 'free-fly-controls'),
    ],
  },

  // ---------------------------------------------------------- Compare views

  [NO_EMBEDDING_TIP]: {
    title: NO_EMBEDDING_YET,
    body: [
      'Its cells, fields and genes are all here: color, filter, highlight and analyze them as usual.',
      `Show, when it is offered, draws coordinates the file stores and nothing turns on by itself (a table of x and y); ${placePath(PLACES.session, PLACES.dataMapping)} › Embeddings lists every array that can be drawn, a PCA too (its first two components).`,
      `To draw the cells, compute an embedding: UMAP in ${EMBEDDING_PLACE} computes gene selection, PCA and neighbors first when the file has no latent space; Prepare lets you set each step (QC, gene selection, PCA). The first embedding computed is shown here.`,
    ],
    links: [
      doc('UMAP', 'h_analysis/14_compute_methods', 'umap'),
      doc('Choose the embeddings', 'b_data_loading/13_data_mapping', 'choose-the-embeddings-views-can-show'),
    ],
  },

  'view-representation': {
    title: 'The map a view shows',
    body: [
      `The embedding the selected view shows: any one turned on under ${placePath(PLACES.session, PLACES.dataMapping)}, of any dimension. Another view, kept in ${placePath(PLACES.compareViews)}, can show another.`,
      '2D and 3D show the same map in the other dimension; its positions are read when it is first shown. Keys 1, 2 and 3 show that dimension’s default, and pressed again, they step through its other embeddings.',
      'Every view shows the same cells, so a highlight or selection in one appears in all. Coloring, filters, camera, navigation mode, centroid labels and vector fields stay with each view. Sessions keep each view’s embedding.',
    ],
    links: [
      doc('Several embeddings at once', 'b_data_loading/13_data_mapping', 'several-embeddings-at-once'),
      doc('Keys 1, 2 and 3', 'c_core_interactions/05_dimension_switching_1d_2d_3d', 'keys-1-2-and-3'),
    ],
  },

  'tissue': {
    title: 'How a tissue is shown',
    body: [
      'This embedding holds where each cell lies in a section of tissue, so it is drawn as its image is: a row further down the image is lower on the screen. If yours comes out upside down, its second coordinate grows upwards: say so here.',
      'The unit is a pixel of the full image for Visium, and mostly a micrometer elsewhere. An empty box takes what the file says (gray); where it says nothing, write the length of one unit, and the views and their figures carry a scale bar. The bar shows while the view is seen flat.',
      'Image is how strong the picture of the section, where the file keeps one, is drawn under the cells; at 0% it is not drawn. Zooming in reads the finer picture the file holds. Pictures of several sections show once their sections are side by side.',
      'Sections in a grid… opens the form that lays the sections of a file, which often lie on top of each other, beside one another in an embedding of their own.',
      `Which embeddings are a tissue is told by their name (spatial, X_spatial, spatial_…) or by you, in the array’s row under ${placePath(PLACES.session, PLACES.dataMapping)}. Sessions keep all of it.`,
    ],
    links: [
      doc('Tissue sections', 'c_core_interactions/10_tissue_sections', 'the-tissue-block'),
    ],
  },

  'multiview': {
    title: 'Views',
    body: [
      'Keep view adds a view: a copy of the selected one, as many as you like. Each row says what its view shows and the field it is colored by; select a row, then change what it shows, its coloring or its filters — they stay with that view only.',
      'Split by keeps one view for each category of a field (a condition, a donor) at once: its cells alone, named by it, in the selected view\'s colors. Color the view first.',
      'Grid compare shows all views side by side; Edit selected view shows the selected one large.',
      `Every view is drawn each frame, so many views of a large dataset can be slow: Level of detail, under ${PLACES.visualization.name}, turns itself on where this device needs it. Views of one embedding share its GPU buffers.`,
    ],
    links: [
      doc('Multiview', 'c_core_interactions/04_view_layout_live_snapshots_small_multiples', 'exact-controls'),
      doc('One view for each condition', 'c_core_interactions/04_view_layout_live_snapshots_small_multiples', 'one-view-for-each-condition'),
      doc('Select a view to edit', 'c_core_interactions/04_view_layout_live_snapshots_small_multiples', 'select-and-edit-the-intended-panel'),
    ],
  },
  'camera-link': {
    title: 'Link cameras',
    body: [
      'Views that show the same embedding share one camera and navigation mode: turn one and they all turn. Rows marked linked show which.',
      'Views of different embeddings always keep their own cameras — one camera cannot frame a 3D and a 2D layout, or two embeddings with different shapes — so the button is available only when two open views show the same embedding.',
    ],
    links: [
      doc('Linked cameras', 'c_core_interactions/04_view_layout_live_snapshots_small_multiples', 'linked-cameras'),
    ],
  },


  // ---------------------------------------------------- Coloring & filtering
  'color-by': {
    title: 'Color by',
    body: [
      'One field colors the selected view at a time. Categorical fields are labels such as cell types; numeric fields are numbers such as scores; both are columns of obs. Gene expression reads one gene from the expression matrix.',
      'After the columns of obs come the columns of each obsm element, one group an element (`X_pca[3]`, `palantir_fate_probabilities[Beta]`), by their names where the file holds them. A column whose name a column of obs or of another element has is not listed; each such column is named first here, with why.',
      'Choosing a field in one list clears the others. The buttons beside each list make a new field from this one (the plus), and rename, delete or clear it; deleted fields can be restored below.',
    ],
    links: [
      doc('Field selector', 'd_fields_coloring_legends/02_field_selector_ux', 'the-one-active-field-rule-obs-vs-gene-expression'),
      doc('New field from this one', 'd_fields_coloring_legends/02_field_selector_ux', 'new-field-from-this-one'),
      doc('Field types', 'd_fields_coloring_legends/01_field_types_and_sources', 'categorical-vs-continuous-what-changes-in-the-app'),
    ],
  },
  'legend': {
    title: 'Legend',
    body: [
      'For a categorical field: tick a category to show or hide its cells, click a swatch to change its color or choose a Palette for all of them, and rename, merge or delete categories. Centroids mark the center of each category on the plot, labels name it: one that would lie on another moves aside, with a line to its cells, and one with no room waits until you zoom in.',
      'For a numeric field: pick a color map and drag the range to rescale colors or filter cells.',
      'Hiding a category or narrowing a range is a filter on the selected view. Click a category\'s count to keep only that many of its cells, a random sample with a fixed seed; type all to show every cell again.',
    ],
    links: [
      doc('Legend', 'd_fields_coloring_legends/04_legend_behavior', 'categorical-legend-checkboxes-swatches-category-tools'),
      doc('Keep some cells', 'd_fields_coloring_legends/04_legend_behavior', 'keep-only-some-cells-of-a-category-the-count'),
      doc('Palettes', 'd_fields_coloring_legends/04_legend_behavior', 'choose-a-palette'),
      doc('Color-by behavior', 'd_fields_coloring_legends/03_color_by_behavior', 'categorical-color-by-discrete-labels'),
    ],
  },
  'deleted-fields': {
    title: 'Deleted fields',
    body: [
      'A deleted field, or the column a rename, merge or category deletion replaced, waits here until you decide. Restore brings it back exactly as it was.',
      'Delete for good… removes it and frees its memory; it cannot be restored afterwards. Fields waiting here are saved with the session.',
    ],
    links: [
      doc('Deleted fields', 'd_fields_coloring_legends/02_field_selector_ux', 'deleted-fields-panel-restore-vs-delete-for-good'),
    ],
  },
  'create-categorical': {
    title: 'Create categorical',
    body: [
      'Turns highlight pages into a new categorical field: drag pages into the drop zone, or pick one under Add page, and each page becomes one category label.',
      'If pages overlap, choose which label the shared cells get: the first page, the last page, one label for every overlap, or one label for each intersection. Cells in no page get the uncovered label. Name the column and press Create; it is colored, filtered and saved with the session like any other field.',
    ],
    links: [
      doc('Create categorical', 'f_highlighting_selection/03_highlight_ui', 'create-categorical-turn-pages-into-a-real-obs-column'),
    ],
  },
  'compare-pages': {
    title: 'Choosing pages',
    body: [
      'Click a page to include or exclude it; the analysis compares the pages you select. Click a page’s color square to recolor the page.',
      '“Rest of” a page means every cell not in it. In Quick mode, Dynamic follows whichever highlight page is active instead of a fixed choice.',
    ],
    links: [
      doc('Pages', 'h_analysis/02_analysis_ui_overview', 'page-selection-ui-pages'),
    ],
  },
  'analysis-before-run': {
    title: 'This run',
    body: [
      'Run waits until its options have what they need. The line above it says in a few words what is missing, or that a run would take a lot; the rest is said here.',
      'While it runs, the line says what it does and how far it is; what it covers, what is done and the time left are said here. Cancel keeps nothing of it.',
      'While the view hides cells, or a run takes only some, a line of its own says how many of the open cells the run takes.',
    ],
    links: [
      doc('Running, canceling and running again', 'h_analysis/02_analysis_ui_overview', 'running-canceling-and-running-again'),
    ],
  },
  'plot-names': {
    title: 'Title and axes',
    body: [
      'What you write stands on the plot in place of its own words, here, in its files and on a figure page. An empty box leaves it to the plot.',
      'From and To end an axis where you say: what lies outside is not drawn, and every number is computed from all of it. The larger number first turns the axis round. A log axis has no zero: an end of 0 or less is left to the plot.',
      'They belong to what the plot shows: when it shows something else, another gene or another comparison, it has its own again.',
    ],
    links: [doc('Title and axes of a plot', 'h_analysis/02_analysis_ui_overview', 'title-and-axes-of-a-plot')],
  },
  'plot-brackets': {
    title: 'Brackets',
    body: [
      'A bracket stands over two groups that are compared, with its stars (* for p ≤ 0.05, ** for 0.01, *** for 0.001) or its p-value. The line over the plot names the test, what one value is, and the correction.',
      'They compare samples, so they need a field under Samples: a donor’s cells are not so many donors, and of thousands of single cells nearly every pair differs.',
      'Pairs that differ tests every pair and draws those that pass. Chosen pairs tests only yours, and corrects for no others. With a split, the pairs are its parts inside each group.',
      'Ranks is the Mann-Whitney U test, or Wilcoxon’s signed ranks where samples are in both groups; with very few samples it cannot pass. The t-test is Welch’s, or a paired one.',
    ],
    links: [doc('Brackets between groups', 'h_analysis/04_analysis_mode_detailed_analysis', 'brackets-between-groups')],
  },
  'analysis-result': {
    title: 'The result shown',
    body: [
      'The line under Run says the result in a few words, in amber when something needs a look; the table above says the rest: what the run decided (a group left out and why, groups pooled or tested with few cells), whether it is out of date, the cells it used and how the open cells were chosen.',
      'A run expected to take long answers first on a uniform random sample of the open cells (each group’s cells among them), then runs again on every cell and replaces the first answer in place. The final result is exactly what one run on every cell gives, bit for bit; it is the one saved and exported.',
      'A first pass is taken only when earlier runs of the same analysis on this device say it answers at least twice as soon. Stopped before every cell, the first answer stays shown and says so: run again for all of them.',
      'Out of date means that what it was made of is another now: its cells, the groups or values it read, its settings. Undo, or a new run, makes it up to date. A new name, order or color of a group is taken over at once.',
    ],
    links: [
      doc('Running, canceling and running again', 'h_analysis/02_analysis_ui_overview', 'running-canceling-and-running-again'),
      doc('What puts a result out of date', 'h_analysis/01_analysis_mental_model', 'what-puts-a-result-out-of-date'),
    ],
  },
  'analysis-drawn': {
    title: 'What is drawn',
    body: [
      'It is drawn at once as you open or set it, of the visible cells while the view hides any, and stays as drawn when you hide or show cells. The table above says which cells it is of.',
      'Draw again takes the cells shown now. So does another page, field, gene or group chosen here; another plot type or plot option draws the same cells.',
      'A drawing expected to take long comes first from a uniform random sample of the open cells, then from every cell in its place.',
    ],
    links: [
      doc('A result keeps the cells it ran on', 'h_analysis/01_analysis_mental_model', 'a-result-keeps-the-cells-it-ran-on'),
    ],
  },
  'analysis-quick': {
    title: 'Quick',
    body: [
      'Automatic insights for the selected pages, with no settings to choose: the composition of every categorical field and summary statistics of every numeric one.',
      'By default it follows the active highlight page; pick pages to combine several. Results update as the pages change.',
      'While the view hides cells, it is of the visible cells of the pages. When you hide or show others it stays as it is and says so, with Draw again.',
    ],
    links: [
      doc('Quick mode', 'h_analysis/03_analysis_mode_quick_insights', 'what-quick-mode-is-for-and-what-it-is-not'),
    ],
  },
  'analysis-detailed': {
    title: 'Detailed',
    body: [
      'One variable (an obs field, a gene or a protein) compared across the pages you choose or the categories of a field (Group by), with the plot type of your choice, a summary table and statistical tests.',
      'While the view hides cells, it is of the visible ones. When you hide or show others it stays as it is and says so, with Draw again.',
      'Use the expand button for a larger view with plot options and CSV/figure export.',
    ],
    links: [
      doc('Detailed mode', 'h_analysis/04_analysis_mode_detailed_analysis', 'what-detailed-mode-is-for'),
      doc('Choosing a plot type', 'h_analysis/04_analysis_mode_detailed_analysis', 'choosing-the-right-plot-type'),
    ],
  },
  'detailed-groups': {
    title: 'Groups',
    body: [
      'What the plot compares: the highlight pages chosen, or, with a field in Group by, each of its categories, such as a gene in every cell type. No highlight page is needed then.',
      'Split by draws each group once for each category of a second field, such as disease against control: two as the halves of one violin, or as boxes side by side. The tests then compare inside each group.',
      'Groups to show leaves groups out of the plot, its table and its tests. Cells says which cells they are of: on Automatic the visible ones while the view hides any, else all; or every cell, or those of one highlight page.',
    ],
    links: [
      doc('What is compared', 'h_analysis/04_analysis_mode_detailed_analysis', 'what-is-compared'),
    ],
  },
  'analysis-correlation': {
    title: 'Correlation',
    body: [
      'How two variables move together within each selected page: a scatter plot of X against Y, and the correlation r with its p-value per page. Choose X and Y (an obs field, a gene or a protein) and the pages, then press Run.',
      'Only cells with a value for both count. Color by a categorical field (More options) to look for groups that drive the relationship.',
    ],
    links: [
      doc('Correlation mode', 'h_analysis/05_analysis_mode_correlation_analysis', 'what-correlation-mode-is-for'),
    ],
  },
  'correlation-cells': {
    title: 'Cells',
    body: ['Every cell of the pages, or only those the view shows. Automatic takes the visible ones while the view hides any, else every one; the line above Run says how many. A page with no visible cell is left out.'],
    links: [doc('Cells', 'h_analysis/05_analysis_mode_correlation_analysis', 'cells')],
  },
  'correlation-method': {
    title: 'Correlation method',
    body: [
      'Pearson measures a straight-line relationship on the values themselves. Spearman ranks the values first, so it captures any steadily rising or falling relationship and resists outliers.',
      'As a rough guide to the strength of r: 0.8 or more is very strong, 0.6 strong, 0.4 moderate and 0.2 weak.',
    ],
    links: [
      doc('Pearson vs Spearman', 'h_analysis/05_analysis_mode_correlation_analysis', 'pearson-vs-spearman'),
    ],
  },
  'analysis-differential': {
    title: 'Differential expression',
    body: [
      'Tests every gene between two groups of cells: two pages (a page and its rest too), or categories of a field, such as disease against healthy. Compare also takes several groups at once, or a number such as age. Within (More options) keeps the comparison inside some cells, or runs it in every cell type.',
      'Group B is the reference: a score or a log2 fold change above 0 is more in Group A. Of two pages, the first is Group B until you choose.',
      'Each gene gets a score, a log2 fold change and an adjusted p-value; the volcano marks those passing Max adjusted p and Min |log2FC| (1 by default). A group under Min cells per group is still tested and flagged low n.',
    ],
    links: [
      doc('Differential expression', 'h_analysis/06_analysis_mode_differential_expression_de', 'what-de-is-for-in-cellucid'),
      doc('Groups', 'h_analysis/06_analysis_mode_differential_expression_de', 'groups-pages-or-categories'),
    ],
  },
  'analysis-test-options': {
    title: 'Test',
    body: [
      {
        list: [
          'Wilcoxon rank-sum: compares ranks, assumes no distribution shape, robust to outliers; the usual choice. Its score is the rank-sum z.',
          't-test (Welch): compares means; its score is t.',
          't-test, overestimated variance: scanpy’s conservative variant, the reference’s variance divided by the group’s size.',
        ],
      },
      `Fold change from: Automatic undoes log1p, as scanpy’s logfoldchanges does: of counts, which are tested normalized and log1p, and of a matrix the data mapping reads as log1p (by its values or uns['log1p']; where neither says, values that are not counts are taken for it). Of values that are not logged, or below 0 with nothing recorded, the change is the log2 ratio of the means as stored, and is called so. ${PLACES.dataMapping.name} › Values says otherwise.`,
    ],
    links: [
      doc('Statistics', 'h_analysis/06_analysis_mode_differential_expression_de', 'statistics-exact-implementation'),
      doc('Marker test', 'h_analysis/08_analysis_mode_genes_panel', 'test'),
    ],
  },
  'analysis-wilcoxon-p': {
    title: 'Wilcoxon p-values',
    body: [
      'Normal (scanpy), the default, is the normal approximation as scanpy’s rank_genes_groups makes it by default: no tie correction, no continuity correction, so scores, p-values and ranking are scanpy’s.',
      'Normal, tie-corrected is scanpy with tie_correct=True, in the score and so in the ranking too.',
      'Exact counts how likely it is that this many of the group’s cells express the gene. Use it for small groups and rare genes, where the normal approximations fail. The ranks among the expressing cells are exact where fewer than 99 cells express it, and approximate beyond. The score is the z of this p-value, so both rank genes the same way. As R 4.6’s wilcox.test with exact = TRUE, with ties.',
    ],
    links: [
      doc('Statistics', 'h_analysis/06_analysis_mode_differential_expression_de', 'statistics-exact-implementation'),
    ],
  },
  'analysis-multiple-testing': {
    title: 'Multiple testing',
    body: [
      'Benjamini-Hochberg controls the false discovery rate; Bonferroni multiplies each p-value by the number of tests and controls the chance of any false positive.',
      'Only genes actually tested count: a gene too few cells measured, or one left out by the gene filters, is not in the family.',
    ],
    links: [
      doc('Statistics', 'h_analysis/06_analysis_mode_differential_expression_de', 'statistics-exact-implementation'),
    ],
  },
  'analysis-fold-change': {
    title: 'Fold change',
    body: [
      'Automatic: the means are taken back from log1p, log2((expm1(a) + 1e-9) / (expm1(b) + 1e-9)), as scanpy computes logfoldchanges. So it does for counts, which the analysis normalizes and logs itself, and for a matrix the data mapping reads as log1p (Values): by the values themselves, or uns[\'log1p\'].',
      'Where neither says, values that are not counts are taken for log1p in base e, as scanpy takes them, and the form and the result say so.',
      `Of values that are not logged, or some below 0 with nothing recorded, it is the log2 ratio of the means as stored, with a small pseudocount and a shift for negative values, and is called so. If you know better, set Values in ${placePath(PLACES.session, PLACES.dataMapping)} and run again.`,
      'Pseudobulk on counts: the coefficient of the samples’ log2-CPM in the model of Test (paired: within donors), with the fields adjusted for taken out.',
    ],
    links: [
      doc('Statistics', 'h_analysis/06_analysis_mode_differential_expression_de', 'statistics-exact-implementation'),
    ],
  },
  'analysis-paired': {
    title: 'Pair samples',
    body: [
      'When the same donors gave cells to both groups (two organs of one fetus), the donor is a blocking factor of the model (~ donor + group): each donor’s own level is taken out before the groups are compared. Donors in one group only are left out. Of several groups, a donor in at least two of them is kept.',
      'Keep unpaired samples: every sample counts, and those of a donor share one correlation over all genes (limma’s duplicateCorrelation) in place of a level of its own. It finds more where pairs are few beside the donors in one group, and less where most donors are in both.',
      'Of a number that changes within each donor (days after a vaccination), a donor’s cells at each value are one sample of the test, and the change within the donors is followed (~ donor + days). It is taken alike in all of them: where donors change at different rates, p is too small. A donor with one value is left out.',
      'Replicates must name the donor (or the sample shared by the groups). The result says how many are paired, or could be.',
    ],
    links: [
      doc('Paired samples', 'h_analysis/06_analysis_mode_differential_expression_de', 'paired-samples'),
    ],
  },
  'analysis-expression-matrix': {
    title: 'Expression matrix',
    body: [
      'The matrix the genes are read from, for this analysis alone: Mapped is the one the Data mapping shows; X, each layer or raw can be chosen without changing what is shown.',
      'Automatic, where each sample is an observation (Differential expression with Replicates, Samples), reads the file’s counts (a layer named counts, else raw, else X), since only counts can be summed over a sample’s cells; without any, and for cells, the mapped matrix. It names the one it reads.',
      'Each matrix names its genes on its own axis: X and the layers share var, raw has raw.var (raw often holds genes X lacks). A gene a matrix lacks is named as not found.',
      '“corrected” marks counts without their ambient RNA: choose them to see a marker, or a comparison, without the soup. None of them is 0, so the share of cells expressing a gene stays as it was: compare the means.',
      'Only Mapped is listed when the file has no other usable matrix, or the dataset cannot change its expression matrix.',
    ],
    links: [
      doc('Expression matrix', 'h_analysis/08_analysis_mode_genes_panel', 'expression-matrix'),
    ],
  },
  'analysis-compare': {
    title: 'Compare',
    body: [
      { list: [
        'Pages: two pages, or a page and its rest.',
        'Categories: categories of a field against others, such as disease against healthy.',
        'Several groups: stages, treatments, infections. With a Reference, how each other group differs from that one. Without, which genes are not alike in all of them (an F test); the change shown is that from the lowest group to the highest.',
        'A number: a number of the samples, such as age, dose or days since. Which genes rise or fall with it, in a straight line; the change shown is that for one more of the number. One that changes within each donor is followed there with Pair samples.',
      ] },
      'Several groups and A number are tested across samples: choose Replicates.',
    ],
    links: [
      doc('Several groups', 'h_analysis/06_analysis_mode_differential_expression_de', 'several-groups'),
      doc('A number', 'h_analysis/06_analysis_mode_differential_expression_de', 'a-number-as-the-condition'),
    ],
  },
  'analysis-reference': {
    title: 'Reference',
    body: [
      'The group the others are compared with, such as healthy or untreated: above 0 is more in the other one. Each has its own change and p-value for every gene, from one linear model of all the samples.',
      'Automatic: of two groups, the one whose name says so (control, untreated, healthy, before), else the one listed first; in an order you made by hand in the field’s legend, always the first. Of more there is none until you choose, and one test asks only whether any of them differs.',
      'The p-values are corrected within each comparison, as limma, edgeR and DESeq2 give them, so what one group shows does not change when another is added. The more comparisons, the more often one of them shows a change that is only chance: about 1 result in 10 with 2, 1 in 7 with 3. Hold a finding to “p, any” beside them, one test of all the groups at once.',
    ],
    links: [
      doc('Several groups', 'h_analysis/06_analysis_mode_differential_expression_de', 'several-groups'),
    ],
  },
  'analysis-adjust-for': {
    title: 'Adjust for',
    body: [
      'Fields of the samples that change expression beside what you compare: sex, batch, site, age. Each becomes a term of the linear model, a category or a number, so the comparison is made between samples alike in them.',
      'A field must hold one value in all of a sample’s cells. Each costs samples: Run says when too few are left, or when a field goes with the groups so closely that nothing can tell them apart. Adjust for what you know matters, not for everything.',
    ],
    links: [
      doc('Adjust for other fields', 'h_analysis/06_analysis_mode_differential_expression_de', 'adjust-for-other-fields'),
    ],
  },
  'analysis-smallest-change': {
    title: 'Smallest change tested',
    body: [
      '0: is there any change? With many samples, changes too small to matter are found too.',
      'Above 0: is the change larger than this log2 fold change (limma’s treat)? 0.26 is 1.2-fold, 0.58 is 1.5-fold. The p-values then speak of changes that size, which a cut on the fold change afterwards does not give.',
    ],
    links: [
      doc('Smallest change tested', 'h_analysis/06_analysis_mode_differential_expression_de', 'smallest-change-tested'),
    ],
  },
  'analysis-enough-donors': {
    title: 'Enough donors?',
    body: [
      'How many of the genes tested would show a change of this size (2: twice or half), at a p-value below this one, by the number of samples a group. The comparison measured how much samples like yours differ in each gene, and the curve says what other numbers of them would find.',
      'It is about your next study. For the genes of this one it says nothing new: a gene that was not found may still differ.',
      'For two groups of samples (Replicates), raw counts and limma-trend, without a smallest change. The p-value is the one before multiple testing.',
    ],
    links: [
      doc('Enough donors?', 'h_analysis/06_analysis_mode_differential_expression_de', 'enough-donors'),
    ],
  },
  'value-a-sample': {
    title: 'Samples',
    body: [
      'None: every cell is a value, and the tests take each one for a replicate. Cells of one donor are alike, so their p-values are too small for a claim about donors.',
      'A field that names the donors or samples: each value is the mean of one sample’s cells of a group. A box or a violin shows every sample as a point, which says its name and its cells when it is pointed at, the tests count samples, and the CSV has a row for each.',
      'Where samples are in several of the groups, each is compared with itself: a paired t-test and Wilcoxon’s signed ranks for two groups, Friedman’s test for more, over the samples that are in every one. The means are of the values as they are plotted. For a test of many genes, run Differential expression with Replicates.',
    ],
    links: [
      doc('One value a sample', 'h_analysis/04_analysis_mode_detailed_analysis', 'one-value-a-sample'),
    ],
  },
  'analysis-replicates': {
    title: 'Replicates',
    body: [
      'None (cells): every cell is an observation, as scanpy’s rank_genes_groups tests.',
      'A sample field (pseudobulk): each sample’s cells of a group are one observation. The file’s raw counts are summed per sample, also where another matrix is mapped (Expression matrix), normalized with edgeR’s TMM and fit as Test says; a file without counts gives each sample’s mean, fit by limma. Each gene has a linear model (~ group, with the fields of Adjust for), its variance moderated by empirical Bayes over every gene. Cells of one sample are not independent, so this is the test to trust when the groups come from different donors or conditions. Each group needs cells in at least 2 samples.',
    ],
    links: [
      doc('Replicates', 'h_analysis/06_analysis_mode_differential_expression_de', 'replicates-pseudobulk'),
    ],
  },
  'analysis-sample-test': {
    title: 'Test',
    body: [
      { list: [
        'limma-trend: a linear model of each sample’s log-CPM, its variance moderated along the trend with the mean (eBayes, trend = TRUE). It takes seconds, and is as good as any test when the samples are about as deep.',
        'edgeR quasi-likelihood: a negative-binomial model of the counts themselves (estimateDisp, glmQLFit, glmQLFTest). A sample with few counts weighs little, so it holds when the samples of one group are several times deeper than another’s. It takes many times longer.',
      ] },
      'The result says when the groups’ samples differ in depth enough for the choice to matter.',
    ],
    links: [
      doc('Which test', 'h_analysis/06_analysis_mode_differential_expression_de', 'which-test-of-the-samples'),
    ],
  },
  'analysis-filter-by-expression': {
    title: 'Filter by expression',
    body: [
      'On a matrix of counts, only the genes with enough counts to test are fit, as edgeR’s filterByExpr keeps them before the fit in the edgeR and limma guides: a CPM of at least 10 over the median library size (in millions) in at least the smallest group’s number of samples, and 15 counts in all. The others are untested, and the result says how many genes were kept.',
      'Off, every gene with a count is fit. A matrix that does not hold counts is not filtered.',
    ],
    links: [
      doc('Replicates', 'h_analysis/06_analysis_mode_differential_expression_de', 'replicates-pseudobulk'),
    ],
  },
  'analysis-groups-and-cells': {
    title: 'Groups and cells',
    body: [
      'Groups to test: every category, or the ones you pick. Untested groups stay in the rest unless Rest includes is Selected groups only.',
      'Cells: every cell, the visible ones (the active view’s filters), or one page’s. Automatic takes the visible ones while the view hides any, else every cell; a page is then its visible cells too. Cells outside are left out of every group.',
      'Differential expression also keeps to categories of a field (their visible cells), tests in each of them by itself (Each category of a field: every cell type in one run, with Replicates), or tests what differs between two of them (One category against another).',
    ],
    links: [
      doc('Groups and cells', 'h_analysis/08_analysis_mode_genes_panel', 'groups-and-cells'),
      doc('Within', 'h_analysis/06_analysis_mode_differential_expression_de', 'within-compare-inside-some-cells'),
    ],
  },
  'analysis-responses': {
    title: 'One category against another',
    body: [
      'Which genes change more, less or the other way in one category than in another: disease against healthy in monocytes, less the same in T cells. That a gene is in one list and not in the other does not say it: it may have been missed there. The change shown is the first less the second, beside both.',
      'A donor with cells of both groups in both categories is compared with itself. Another with several samples has its own level, and one with a single sample is left out, by name. Where too few are left, each sample stands by itself.',
      'It needs raw counts, and edgeR’s quasi-likelihood tests it. The faster limma-trend is of log-CPM, where the same change is a smaller one in a gene that is low: between two kinds of cells it finds differences where there are none.',
      'More genes may differ than it finds: the difference of two changes carries the error of both. With few donors more of those it finds are wrong than an adjusted p says; the line above Run says how many.',
    ],
    links: [
      doc('One category against another', 'h_analysis/06_analysis_mode_differential_expression_de', 'one-category-against-another'),
    ],
  },
  'analysis-small-groups': {
    title: 'Small groups',
    body: [
      'A group with fewer cells than Min cells per group is never an error. Skip and list leaves it untested (its cells stay in the rest) and names it in the result; Pool tests the small groups together as one; Test anyway tests every group of two or more cells and marks the small ones low n.',
    ],
    links: [
      doc('Small groups', 'h_analysis/08_analysis_mode_genes_panel', 'small-groups'),
    ],
  },
  'analysis-filters': {
    title: 'Filters',
    body: [
      'Which tested genes are shown: up or down in the group, adjusted p at most Max adjusted p, |log2FC| at least the minimum, expressed in enough of the group’s cells and few enough of the reference’s.',
      'Filters change what is shown, never what is tested: they apply at once, without running again. Marker genes ranks rather than filters, so its fold-change minimum is 0; differential expression keeps the volcano’s convention of 1.',
    ],
    links: [
      doc('Filters', 'h_analysis/08_analysis_mode_genes_panel', 'filters'),
      doc('DE filters', 'h_analysis/06_analysis_mode_differential_expression_de', 'filters-and-labels'),
    ],
  },
  'analysis-volcano-plot': {
    title: 'Volcano plot',
    body: [
      'Names stand beside their genes, the ones under Always name first, then the strongest past the filters. One that would cover another is left out and counted over the plot; a larger window or file has room for more.',
      'The x axis ends past the genes that pass the filters. Genes past it, most often hardly detected in one group, stand at its ends and are counted under it; hover one for its own fold change. Set the axis to give several plots the same one.',
    ],
    links: [doc('The volcano plot', 'h_analysis/06_analysis_mode_differential_expression_de', 'filters-and-labels')],
  },
  'analysis-gene-filters': {
    title: 'Genes tested',
    body: [
      'Exclude mitochondrial, ribosomal or hemoglobin genes, or any name matching a pattern; or test only highly variable genes or a list. Excluded genes are not tested at all (scanpy’s mask_var), so they do not count in multiple testing.',
    ],
    links: [
      doc('Excluded and selected genes', 'h_analysis/08_analysis_mode_genes_panel', 'excluded-and-selected-genes'),
    ],
  },
  'analysis-ranking': {
    title: 'Ranking',
    body: [
      'The order of each group’s markers: by score (scanpy’s order), adjusted p, log2 fold change, AUROC or the difference in expressing fractions; ties keep the dataset’s gene order. Top genes per group is how many each group shows.',
    ],
    links: [
      doc('Ranking', 'h_analysis/08_analysis_mode_genes_panel', 'ranking'),
    ],
  },
  'analysis-signature': {
    title: 'Gene signature',
    body: [
      'Scores every cell by one or more gene sets, such as a pathway or a cell-type marker list, and compares the scores across the pages you choose. Press Run; editing the sets afterwards marks the result stale.',
      `Each set’s score is a field named after the set, listed in ${PLACES.computed.name}, to color and filter by; scoring the set again with other options replaces it, and Undo brings it back.`,
      'Genes the dataset does not have are left out of the score and named in the result.',
    ],
    links: [
      doc('Gene signature', 'h_analysis/07_analysis_mode_gene_signature', 'what-a-gene-signature-is-user-facing'),
      doc('Scores are fields', 'h_analysis/07_analysis_mode_gene_signature', 'scores-are-fields'),
    ],
  },
  'analysis-gene-sets': {
    title: 'Gene sets',
    body: [
      'Type a gene (the dataset’s names are suggested) or paste a list separated by commas, semicolons, spaces or new lines. Import reads a gene list, a CSV or TSV table, or a GMT file; From markers makes one set per group of the last marker result.',
      'From the library takes a published set (a pathway, a process) by its name, with the genes its source gives it.',
      'Names match exactly, else ignoring case when only one gene matches; a gene you renamed is found by its earlier name too. A name with no match is kept in the set, marked not found, and left out of the score.',
      `A set is of one modality: to score proteins, map theirs in ${PLACES.dataMapping.name}.`,
    ],
    links: [
      doc('Gene sets', 'h_analysis/07_analysis_mode_gene_signature', 'gene-sets'),
      doc('Genes not in the dataset', 'h_analysis/07_analysis_mode_gene_signature', 'genes-not-in-the-dataset'),
    ],
  },
  'press-answer': {
    title: 'Files and figure',
    body: [
      'A file goes where your browser keeps its downloads, named after the analysis and what it compares. It is of the result shown: one that is out of date is not saved until it is run again.',
      'Add to figure puts the plot on the figure page, beside your views and other plots.',
    ],
    links: [
      doc('Exporting results', 'h_analysis/09_exporting_analysis_results', 'what-a-press-says'),
      doc('The figure page', 'k_figure_export/10_figure_page', 'a-panel-keeps-its-picture'),
    ],
  },
  'library-file': {
    title: 'Library files',
    body: [
      'The library holds published gene sets, regulon networks, ligand and receptor pairs and cell type models, with the version, license and paper of each. One is downloaded the first time an analysis uses it, checked and stored in this browser; from then on it needs no connection. The request names the entry, never your data.',
      `Your own file works the same way: it is read here, never uploaded, and goes with a session file you save unless you leave it out there. ${placePath(PLACES.session, PLACES.stored)} › Manage… lists each with its size, and removes it.`,
    ],
    links: [
      doc('The library', 'h_analysis/20_gene_set_library', 'what-the-library-is'),
      doc('Your own file', 'h_analysis/20_gene_set_library', 'your-own-file'),
    ],
  },
  'signature-cells': {
    title: 'Cells',
    body: ['Compare every cell of the pages or groups, or only those the view shows; of groups, one highlight page’s too. Automatic takes the visible ones while the view hides any, else every one; the line above Run says how many. A page or group with no visible cell is left out.'],
    links: [doc('Cells', 'h_analysis/07_analysis_mode_gene_signature', 'cells')],
  },
  'signature-group-by': {
    title: 'Group by',
    body: [
      'Pages: the highlight pages chosen above are scored and compared. A field: each of its categories in the chosen cells is scored and compared in one run (a program per cell type or stage), with no highlight page made; Groups to score keeps some of them.',
    ],
    links: [
      doc('Group by', 'h_analysis/07_analysis_mode_gene_signature', 'group-by-a-field'),
    ],
  },
  'signature-methods': {
    title: 'Scoring method',
    body: [
      {
        list: [
          'Mean or median of the set’s values in the cell.',
          'Mean z-score: each gene standardized over all cells first, so every gene weighs the same.',
          'Module score: scanpy’s score_genes, the set’s mean less that of control genes drawn from the same expression bins.',
          'Rank-based (UCell): from each gene’s rank within the cell, so it does not depend on normalization; reads every gene once.',
        ],
      },
    ],
    links: [
      doc('Methods', 'h_analysis/07_analysis_mode_gene_signature', 'methods'),
    ],
  },
  'analysis-marker-genes': {
    title: 'Marker genes',
    body: [
      'Finds the genes that mark each category of a field, testing each group against the rest of the cells or against one reference group, and shows them as a ranked list or a heatmap.',
      'Small groups are skipped, pooled or flagged, never an error. A run is kept in memory, so running the same settings again is instant.',
    ],
    links: [
      doc('Marker genes', 'h_analysis/08_analysis_mode_genes_panel', 'what-marker-genes-is-for'),
    ],
  },
  'marker-genes-group-by': {
    title: 'Group by',
    body: [
      'The categorical field whose categories are compared, such as cell type or cluster. Each category is one group.',
    ],
    links: [
      doc('Group by', 'h_analysis/08_analysis_mode_genes_panel', 'group-by-and-compare-against'),
    ],
  },
  'marker-genes-reference': {
    title: 'Compare against',
    body: [
      'Rest compares each group with the cells of every other category (scanpy’s reference=\'rest\'); a cell without a category is in no group and not in the rest. Group compares each group with one reference group you choose, such as a control.',
    ],
    links: [
      doc('Compare against', 'h_analysis/08_analysis_mode_genes_panel', 'group-by-and-compare-against'),
    ],
  },
  'export-framing': {
    title: 'Framing',
    body: [
      'Figure size is the printed size, in millimetres: a journal’s column or your own width (W), and a height (H) for a row of panels of one height. Empty, the height is the one the plots make. A plot keeps the view’s shape and is as large as fits; frame it to change the shape. Show preview draws the figure as it will be exported, which framing needs.',
      'Frame export crops the figure: drag the frame in the preview, or use the buttons to fit it. Lock keeps its aspect ratio. The line under the buttons gives the plot and frame sizes.',
    ],
    links: [
      doc('Preview vs export', 'k_figure_export/02_export_ui_walkthrough', 'preview-vs-export'),
      doc('Frame export', 'k_figure_export/02_export_ui_walkthrough', 'framing-overlay-crop-mental-model'),
    ],
  },
  'export-labels': {
    title: 'Labels and annotations',
    body: [
      'Title, axes, legend, reference grid, 3D orientation and depth sort are drawn into the figure when ticked. An empty X or Y label takes the embedding’s name: untick Axes to draw none. The legend can sit right or below.',
      'Never exported: the orbit compass, lasso and selection radius indicators, multiview panel title chips, the marker of a cell being picked and the projectile sandbox. They help you work, but are not part of the data. The vector field is drawn as arrows and the PAGA graph as on screen.',
    ],
    links: [
      doc('Titles, legends, axes', 'k_figure_export/02_export_ui_walkthrough', 'titles-captions-legends-axes'),
    ],
  },
  'export-style': {
    title: 'Style',
    body: [
      'Background: white until you choose transparent, a color of your own or Match viewer, which takes what is behind the cells on screen and ticks Reference grid for its grid or floor. Font and text sizes apply to every label; Auto text gives them the sizes journals print, or set each size yourself.',
    ],
    links: [
      doc('Style controls', 'k_figure_export/02_export_ui_walkthrough', 'style-controls-that-affect-export-readability'),
    ],
  },
  'export-download': {
    title: 'Download',
    body: [
      'PNG is a high-DPI image; SVG and PDF keep text and shapes editable, and a PDF holds its fonts, so it looks the same everywhere. In both, Full vector writes every point, Optimized vector the exact number you keep, and Hybrid embeds the shader-rendered points as an image.',
      'Vector points carry the viewer’s fog but are flat discs: only Hybrid and PNG reproduce the 3D sphere lighting. In a 3D view the vector strategies also draw every connectivity edge over the cells; Hybrid and PNG hide the ones behind cells, as the screen does. Export all views writes each multiview panel.',
    ],
    links: [
      doc('Download options', 'k_figure_export/02_export_ui_walkthrough', 'download-options-and-large-dataset-strategies'),
      doc('Choose a format', 'k_figure_export/03_export_formats_and_renderers', 'decision-table-choose-the-right-mode'),
    ],
  },
  'community-bundle': {
    title: 'Merged bundles',
    body: [
      'An author merged duplicate suggestions into one bundle. Its vote total counts each person once, however many of the merged cards they voted on.',
      'If you did not vote on the bundle’s main card, your bundle vote comes from your votes on its members (the majority; a tie counts as none) and shows with a dashed badge. Each card keeps its own comments; merge rows show the chain and any notes.',
    ],
    links: [
      doc('Merge duplicates', 'j_community_annotation/02_author_guide', 'merge-duplicate-suggestions-moderation'),
    ],
  },
  'community-annotated-columns': {
    title: 'Annotated columns',
    body: [
      'Which categorical columns are open for voting. Pick a column and add it to, or remove it from, the annotation list; voting then happens per category of that column.',
      'With a repository connected, only its authors (maintain or admin) can change the list, and publishing writes it for everyone.',
    ],
    links: [
      doc('Annotated columns', 'j_community_annotation/03_ui_reference', 'annotated-columns-author-only'),
    ],
  },
  'cell-info': {
    title: 'Cell info',
    body: [
      'Shows a card for the cell under the pointer: its value of the field the view is colored by and, for a numeric field, where that value sits on the color scale. For a categorical field it counts the cells of that category visible in the view, which are exactly the cells selecting the category would pick. It works in every view of a grid.',
      'On a touch screen, press and hold a cell. The card stays until the next touch.',
      'It is on by default. It never loads a field and never redraws the plot, and it waits while the camera moves. On a view of 250,000 cells or more the lookup walks a spatial index, built once in a worker (the first hover starts it): until it is ready the card says it is preparing the lookup, and names the cell as soon as it is.',
    ],
    links: [
      doc('Cell info', 'd_fields_coloring_legends/08_cell_info', 'what-the-card-shows'),
      doc('Performance', 'd_fields_coloring_legends/08_cell_info', 'cost-on-large-datasets'),
    ],
  },
  'cell-info-categories': {
    title: 'Show recent fields',
    body: [
      'Adds the cell’s label in up to four other categorical fields you have recently colored by, so you can read, for example, its cluster, batch and sample while the view is colored by cell type.',
      'Recent means already in memory: a field is listed once you have colored by it in this session. Hovering never loads a field, which keeps the card free on large datasets.',
    ],
    links: [
      doc('Cell info', 'd_fields_coloring_legends/08_cell_info', 'what-the-card-shows'),
    ],
  },
  'gene-sample': {
    title: 'Gene read for a sample of the cells',
    body: [
      'This file stores expression cell by cell (sparse CSR, or dense in blocks of whole cells), so a gene\'s values are spread over every cell\'s row: reading one gene for every cell reads the whole matrix once. The map shows every open cell; a gene is read for the first of them in a fixed order, a sample sized so the first gene takes about 20 seconds on this connection (or so its gene index fits memory). Every later gene is read for the same cells, from the index the first one built.',
      'The other cells have no value for the gene: they are drawn faded, close to the background, beneath the cells read; the cells read are drawn larger so the pattern shows. Filters on the gene keep the cells not read; analyses use the cells read and say how many.',
      `Click the line to change how many: ${placePath(PLACES.session, PLACES.subsampling)}, Genes read for.`,
    ],
    links: [
      doc('Genes on a sample of the cells', 'b_data_loading/21_subsampled_loading', 'genes-on-a-sample-of-the-cells'),
      doc('Genes read for', 'b_data_loading/21_subsampled_loading', 'genes-read-for'),
    ],
  },
  'gene-read': {
    title: 'Genes read for',
    body: [
      'How many of the open cells a gene is read for, as a share of them. It is not Cells to open: that chooses which cells are on the map; this, among the cells open, how many each gene has a value for. 100% is every open cell, however few Cells to open opened.',
      'It shows only for a file stored cell by cell (sparse CSR, or dense in blocks of whole cells), where one gene of every cell reads the whole matrix: a gene is first read for a sample of the open cells, sized so the first gene takes about 20 seconds on this connection.',
      'The slider stops at the share read now, then 1, 5, 10, 25, 50 and 100% above it (up to the most cells whose gene index fits this device). The line under it says the cells and what reading them downloads and takes, at the connection\'s speed as measured now. Read reads genes for them: the cells read are kept and only the added ones are read, in steps that double; Stop keeps what is read.',
      'It applies to every gene: the coloring, analyses (their results are then marked Stale) and exports. A session saved after it reads the same cells again when it opens.',
    ],
    links: [
      doc('Genes read for', 'b_data_loading/21_subsampled_loading', 'genes-read-for'),
      doc('Genes on a sample of the cells', 'b_data_loading/21_subsampled_loading', 'genes-on-a-sample-of-the-cells'),
    ],
  },
  'zero-gray': {
    title: 'Gray for zero',
    body: [
      'Off: a gene\'s 0 is a value like any other, drawn in the color scale\'s lowest color.',
      'On (the default, for most cells of most genes are 0): the cells where the gene is 0 are drawn in a gray made from the background (a step darker than a light one, a step lighter than a dark one), beneath the cells that express it, so the colors show only where it is expressed. The color scale then starts at its first color that stands out more than this gray, so a cell with a little of the gene is not fainter than one with none.',
      'For genes with no negative value (scaled data has none of this). On a log scale 0 has no logarithm and is gray either way. It is saved with the session, and figures, kept views and the cell card draw what the view draws.',
    ],
    links: [
      doc('Gray for zero', 'd_fields_coloring_legends/04_legend_behavior', 'gray-for-zero'),
    ],
  },
  'small-groups-on-top': {
    title: 'Small groups on top',
    body: [
      'Off (the default): where cells overlap, chance decides which lies on top, the same each time, whatever their group or their row in the file, so a large group can cover most of a small one.',
      'On: the groups are drawn from the largest to the smallest, each over every larger one, so a rare cell type is not buried. A small group then looks denser than its share of the cells where it overlaps others: use it to find groups, not to compare how many cells they have.',
      'Sizes are counted over all open cells, so a filter does not change the order. In 3D a cell well in front still hides those behind it. The smoke cloud and density ink add up their cells in any order, so they do not change. Each view keeps its own; it is saved with the session, and figures draw what the view draws.',
    ],
    links: [
      doc('Small groups on top', 'd_fields_coloring_legends/04_legend_behavior', 'small-groups-on-top'),
    ],
  },
  'log-color-scale': {
    title: 'Log color scale',
    body: [
      'Colors follow the logarithm of each value, which spreads out a field whose values span several orders of magnitude. On by default for a gene shown as raw counts, off for everything else. Only the coloring changes: filters and the visible range still use the raw values.',
      'Zero, negative and missing values have no logarithm and take the None color.',
    ],
    links: [
      doc('Log scale', 'd_fields_coloring_legends/03_color_by_behavior', 'log-scale-coloring-only'),
      doc('Log scale toggle', 'd_fields_coloring_legends/04_legend_behavior', 'log-scale-toggle'),
    ],
  },
  'color-rescale': {
    title: 'Rescale colors',
    body: [
      'On: the color map stretches across the visible range set below, so the cells you keep use every color and small differences stand out.',
      'Off: colors span the field’s full data range, so one color always means the same value, whatever the range.',
    ],
    links: [
      doc('Rescale to range', 'd_fields_coloring_legends/03_color_by_behavior', 'rescale-to-range-contrast-control'),
    ],
  },
  'live-filtering': {
    title: 'Live filtering',
    body: [
      'On: cells outside the visible range are hidden as you drag the sliders.',
      'Off: drag freely, then press Filter to apply the range once. This is smoother on large datasets, where every drag step refilters millions of cells. It stays off for every field and view until you turn it on.',
    ],
    links: [
      doc('Live filtering vs Filter', 'd_fields_coloring_legends/03_color_by_behavior', 'live-filtering-vs-filter-performance-predictability'),
    ],
  },
  'filters': {
    title: 'Filters',
    body: [
      'Every filter hiding cells in the selected view, from the legend, the range sliders and the outlier filter. Untick one to pause it; remove it to drop it.',
      'Filters belong to the view they were set in: other views and kept views are not changed. Hidden cells are not drawn and cannot be selected.',
    ],
    links: [
      doc('Active filters', 'e_filtering/03_filter_stack_ui_active_filters', 'practical-path-what-each-control-means-exact-semantics'),
      doc('Filtering', 'e_filtering/01_filtering_mental_model', 'mental-model-one-sentence'),
    ],
  },
  'outlier-filter': {
    title: 'Outlier filter',
    body: [
      'Hides cells far from the center of their category in a latent space (an `obsm` array such as scVI or PCA), not in the 2D/3D layout. The value is a share of each category: at 95% the farthest 5% of every category are hidden; at 100% nothing is.',
      'Without a latent space the filter is one button, Choose latent space, which opens ' + PLACES.dataMapping.name + ' (“Outliers in”) with this file’s candidate arrays; its title names them. A file written by `prepare()` or `cellucid_prepare()` with a latent space stores every categorical field’s distances, so the filter works at once; for any other file the first use reads the latent space once to compute them, with progress and Cancel, and says how much it reads.',
      'Only categories of at least 10 cells are measured (a file or launch can set another number, `centroid_min_points`). The filter applies to the active field in the selected view.',
    ],
    links: [
      doc('Outlier filtering', 'e_filtering/02_outlier_filtering_per_active_field', 'what-this-filter-is-and-is-not'),
      doc('Stored or computed', 'e_filtering/02_outlier_filtering_per_active_field', 'stored-or-computed'),
    ],
  },

  // ------------------------------------------------------------ Highlighting
  'selection': {
    title: 'Selection',
    body: [
      'Hold Alt and click or drag on the plot to select with the chosen tool. Add Shift to add to the selection, or Ctrl to subtract from it; Alt alone intersects with the selection in progress.',
      'Select mode does the same without Alt, for touch screens: a tap or drag with one finger selects, two fingers still zoom and pan, and Combine chooses how a new selection joins the last.',
      {
        list: [
          `${SELECTION_TOOLS.annotation.name} (${SELECTION_TOOLS.annotation.term}): the clicked cell’s category, or a value range, on the field of the view you click in.`,
          `${SELECTION_TOOLS.knn.name} (${SELECTION_TOOLS.knn.term}): neighbors of the clicked cell through the graph; drag further for more steps. Graph status appears in notifications.`,
          `${SELECTION_TOOLS.proximity.name} (${SELECTION_TOOLS.proximity.term}): cells within a radius of the clicked cell in 3D; drag to widen it.`,
          `${SELECTION_TOOLS.lasso.name}: cells inside a drawn outline. Rotate and draw again to intersect, carving out a 3D region.`,
          `${SELECTION_TOOLS.box.name}: cells inside a box dragged from corner to corner, as a lasso drawn along its sides.`,
        ],
      },
    ],
    links: [
      doc('Selection tools', 'f_highlighting_selection/02_selection_tools_document_each_tool', 'tool-overview-choose-quickly'),
      doc('Universal rules', 'f_highlighting_selection/02_selection_tools_document_each_tool', 'universal-rules-apply-to-all-tools'),
    ],
  },
  'highlights': {
    title: 'Highlights',
    body: [
      'Each selection becomes a highlighted group on the current page. Pages are alternative sets of groups: switch tabs to compare them, or add a page with +.',
      'Groups drive Analysis (each page is a group of cells to compare) and can be turned into a new categorical field with Create categorical.',
      'While a page highlights cells a view shows, the view\'s other cells are tinted toward the background, and so are a figure\'s; untick Tint the other cells to keep their colors.',
    ],
    links: [
      doc('Pages and groups', 'f_highlighting_selection/03_highlight_ui', 'highlight-pages-tabs-alternative-workspaces'),
      doc('Create categorical', 'f_highlighting_selection/03_highlight_ui', 'create-categorical-turn-pages-into-a-real-obs-column'),
    ],
  },

  // ------------------------------------------------------------ Camera path
  'keyframes': {
    title: 'Keyframes',
    body: [
      'Save position records the camera of the focused view as a keyframe. With two or more, a playback bar appears over the plot.',
      'Under each keyframe: its hold, the seconds the camera rests there before moving on (empty for none), then its time to the next, set or left to auto, where Default speed decides it. Keyframes are saved in sessions.',
    ],
    links: [
      doc('Camera path keyframes', 'c_core_interactions/08_camera_path', 'the-keyframes-list'),
    ],
  },
  'playback': {
    title: 'Playback',
    body: [
      'How the camera travels between keyframes. Path shape: Smooth curve passes through every keyframe (a Catmull-Rom spline), Straight goes from one to the next in straight lines, Bezier curves between them (a cubic Bézier). Turning: Smooth turns at an even rate along the shortest arc (SLERP), Direct turns each angle on its own (Euler angles). Easing is how the path starts and ends (from rest, to rest, or moving); every transition keeps its time.',
      'Loop repeats the path. Autoplay starts a ready path at once; it is off by default, and a restored session plays only if it was saved with Autoplay on.',
    ],
    links: [
      doc('Camera path playback', 'c_core_interactions/08_camera_path', 'playback-settings'),
    ],
  },
  'default-speed': {
    title: 'Default speed',
    body: [
      'How fast the camera travels between keyframes whose timing is auto. Keyframes with a set duration keep it.',
    ],
    links: [
      doc('Camera path playback', 'c_core_interactions/08_camera_path', 'playback-settings'),
    ],
  },

  // ---------------------------------------------------------- Figure export
  'figure-page': {
    title: 'Figure page',
    body: [
      'Several views, plots and texts as one figure, at the size they print. A panel keeps the picture it was added with, whatever you show after; at another size it is drawn again of the same data, its text at its printed size.',
      'Drag a panel to put it beside, above or below another, and the border between two to share their width. A row’s height is the box beside it; empty, the row is as high as its plots come. A panel’s tools draw it again as it is now, or take it off.',
      'Out of date means the data under a panel changed since: the cells open or highlighted, a field’s values, a name, an order or a color it shows, a result computed again. Another camera or filter does not count.',
    ],
    links: [
      doc('The figure page', 'k_figure_export/10_figure_page', 'a-panel-keeps-its-picture'),
      doc('Its layout', 'k_figure_export/10_figure_page', 'the-layout'),
    ],
  },
  'figure-export': {
    title: 'Figure export',
    body: [
      'Saves the view as it is drawn: the same cells, colors, filters and camera, with an optional title, axes, legend and highlighted selection.',
      'SVG and PDF keep text and the legend editable for a paper figure; with hundreds of thousands of points, their hybrid strategy rasterizes the points so the file stays manageable. PNG is a raster at the DPI you choose and opens anywhere.',
      'A figure holds what the view shows, its connectivity edges, vector field and PAGA graph included. Volumetric smoke and Density ink cannot be drawn as circles, so with them Full and Optimized vector stop with a message; Hybrid and PNG draw them as on screen.',
    ],
    links: [
      doc('Export walkthrough', 'k_figure_export/02_export_ui_walkthrough', 'fast-path-export-a-decent-figure-in-2-minutes'),
      doc('SVG, PDF or PNG', 'k_figure_export/03_export_formats_and_renderers', 'decision-table-choose-the-right-mode'),
    ],
  },

  // -------------------------------------------------------------- Shortcuts
  'shortcuts-general': {
    title: 'General shortcuts',
    body: [
      'Shortcuts act on the focused view. A text field or a list keeps the keys typed in it, and a dialog keeps its own; after a slider, a checkbox or a button the keys work at once. Press ? to open this panel from anywhere.',
      'Ctrl/⌘+Z and Shift+Ctrl/⌘+Z (or Ctrl+Y, except on a Mac) undo and redo steps of the history, also with a slider or checkbox focused; a text field keeps its own undo. `/` opens the agent chat.',
    ],
    links: [
      doc('Camera shortcuts', 'c_core_interactions/02_camera_controls_advanced', 'keyboard-shortcuts-that-affect-camera-navigation'),
    ],
  },
  'shortcuts-navigation': {
    title: 'Navigation keys',
    body: [
      `W A S D orbit, pan or move depending on the navigation mode; hold Shift to go faster. Their speed is the Keyboard speed setting in ${PLACES.navigation.name}.`,
    ],
    links: [
      doc('Camera shortcuts', 'c_core_interactions/02_camera_controls_advanced', 'keyboard-shortcuts-that-affect-camera-navigation'),
    ],
  },
  'shortcuts-zoom': {
    title: 'Zoom keys',
    body: [
      'Zoom in and out in Orbit and Planar mode; each has two keys, so one is in reach on any keyboard layout. Free-fly has no zoom: W and S move forward and back instead.',
    ],
    links: [
      doc('Camera shortcuts', 'c_core_interactions/02_camera_controls_advanced', 'keyboard-shortcuts-that-affect-camera-navigation'),
    ],
  },
  'shortcuts-free-fly': {
    title: 'Free-fly keys',
    body: [
      'E and Q move the camera straight up and down, whichever way it faces. Esc releases a captured pointer, so the mouse moves the cursor again.',
    ],
    links: [
      doc('Free-fly controls', 'c_core_interactions/02_camera_controls_advanced', 'free-fly-controls'),
    ],
  },
  'shortcuts-history': {
    title: 'History list keys',
    body: [
      'With a row of the History list focused (click one, or Tab to the list). They act on that row; the History (i) lists them too.',
    ],
    links: [
      doc('The history', 'm_state_history/01_the_history', 'the-history-graph'),
    ],
  },
  'shortcuts-list': {
    title: 'Keys of lists',
    body: [
      'A list as long as the data, the legend\'s categories, an analysis\'s groups and the genes of a list, is one stop of Tab: Tab goes through the row last used and then leaves the list, and these keys go from row to row.',
    ],
    links: [
      doc('Keyboard shortcuts', 'o_accessibility_privacy_security/03_keyboard_shortcuts', 'categories-groups-and-genes'),
    ],
  },
  'shortcuts-move': {
    title: 'Moving by keys',
    body: [
      'What you can drag, you can move by keys the same way: a panel floated or docked, a highlight page into Create categorical and its order, a legend category onto another to merge them. Focus its handle, pick it up, choose where it goes (each place is announced), and drop it there.',
    ],
    links: [
      doc('Keyboard shortcuts', 'o_accessibility_privacy_security/03_keyboard_shortcuts', 'moving-by-keys'),
    ],
  },
  'shortcuts-selection': {
    title: 'Selection keys',
    body: [
      'Alt runs the active selection tool. Esc first cancels a selection in progress, then leaves Select mode. X clears the highlights on the current page.',
    ],
    links: [
      doc('Selection tools', 'f_highlighting_selection/02_selection_tools_document_each_tool', 'universal-rules-apply-to-all-tools'),
    ],
  },

  // ------------------------------------------------------------- Benchmark
  'synthetic-data': {
    title: 'Synthetic data',
    body: [
      'Replaces the open dataset with generated points, to find how many cells this device draws smoothly. Reload the page to get the dataset back.',
      `The pattern changes how hard the data is: Uniform random is the worst case for level of detail and culling, Atlas-like resembles a real atlas. Change rendering settings in ${PLACES.visualization.name} while it runs.`,
    ],
    links: [
      doc('Benchmark tools', 'n_benchmarking_performance/05_benchmark_tools', 'quick-start-3-minutes'),
      doc('Data patterns', 'n_benchmarking_performance/05_benchmark_tools', 'data-patterns-how-to-choose'),
    ],
  },
  'diagnostics': {
    title: 'Diagnostics',
    body: [
      'Analyze performance runs a short measurement of the current view, names what limits the frame rate (fill rate, vertex count, CPU, level-of-detail selection and others), and lists what to change.',
      'Copy situation report copies the browser, GPU, dataset size and renderer state as text, for a bug report. Read it for anything private before you share it.',
    ],
    links: [
      doc('Analyze performance', 'n_benchmarking_performance/05_benchmark_tools', 'analyze-performance-why-is-it-slow'),
      doc('Situation report', 'n_benchmarking_performance/05_benchmark_tools', 'copy-situation-report-use-this-for-bug-reports'),
    ],
  },

  // -------------------------------------------------- Community annotation
  'community-intro': {
    title: 'Community annotation',
    body: [
      'Lets a group vote on labels for the categories of a column, with the votes kept in a GitHub repository.',
      'Connect an annotation repository to start. Voting controls appear only while a repository is connected.',
    ],
    links: [
      doc('Community annotation', 'j_community_annotation/index', 'quickstart-choose-your-path'),
      doc('Connect a repository', 'j_community_annotation/01_annotator_guide', 'connect-to-the-annotation-repo-first-time'),
    ],
  },
  'community-sync': {
    title: 'GitHub sync',
    body: [
      'Votes and suggestions are saved in this browser first; publishing them to GitHub is optional, but a browser can remove what it keeps: publish what matters. Pull before you work to see everyone else’s votes.',
      'Repository authors choose which columns can be annotated. Your GitHub sign-in is kept for this tab and expires after 8 hours; Sign out revokes it. The GitHub App reaches only the repositories you enable.',
    ],
    links: [
      doc('Pull latest', 'j_community_annotation/01_annotator_guide', 'pull-latest-what-it-does-and-why-it-matters'),
      doc('Publish your work', 'j_community_annotation/01_annotator_guide', 'publish-your-work-direct-push-vs-pull-request'),
    ],
  },
  'community-consensus-column': {
    title: 'Consensus column',
    body: [
      'Builds a local obs column from the current votes: each category becomes its consensus label, Disputed, or Pending (a label agreed as literally “Pending” keeps its own category; the status is then “Pending (status)”).',
      'Its rule starts as the column’s repository rule. It is a history step naming each category’s outcome, so it replays by name; a Pull or vote that changes the consensus marks it “consensus changed since built”, with Rebuild. It publishes nothing.',
    ],
    links: [
      doc('Consensus column', 'j_community_annotation/02_author_guide', 'build-a-consensus-column-optional-local'),
    ],
  },
  'community-consensus-settings': {
    title: 'Consensus settings',
    body: [
      'How votes on this column become a consensus label: the threshold a suggestion’s net support must reach, and how many annotators must vote first.',
      'Changes stay in this browser until you click Apply; publishing as an author writes them to `annotations/config.json` for everyone.',
    ],
    links: [
      doc('Tune consensus rules', 'j_community_annotation/02_author_guide', 'tune-consensus-rules-per-column'),
      doc('How consensus is computed', 'j_community_annotation/index', 'how-consensus-is-computed'),
    ],
  },
  'community-profile': {
    title: 'Profile',
    body: [
      'An optional name, title, ORCID and LinkedIn shown with your votes. Your GitHub username comes from sign-in.',
      'The profile is saved in this browser until you publish, which writes it to your user file in the repository; Pull reloads it.',
    ],
    links: [
      doc('Profile and identity', 'j_community_annotation/03_ui_reference', 'profile-optional-and-your-identity-modal'),
    ],
  },
  'community-snapshot': {
    title: 'Consensus snapshot',
    body: [
      'Downloads `cellucid-consensus.json`: the current consensus for every annotated column, for use in other tools.',
      'It is built in this browser from the files last pulled, and never written back to GitHub. Pull first for the latest votes.',
    ],
    links: [
      doc('Export a consensus snapshot', 'j_community_annotation/02_author_guide', 'export-a-consensus-snapshot-for-downstream-tools'),
    ],
  },
  'community-cache': {
    title: 'Local cache',
    body: [
      {
        list: [
          'Clear session forgets your unpublished votes, suggestions and comments for this dataset and repository.',
          'Clear downloads removes the copies of repository files kept to make Pull faster.',
        ],
      },
      'Neither writes anything to GitHub.',
    ],
    links: [
      doc('Snapshot and cache', 'j_community_annotation/03_ui_reference', 'consensus-snapshot-local-cache'),
      doc('Where data lives', 'j_community_annotation/index', 'where-data-lives-local-vs-github'),
    ],
  },

  // ------------------------------------------------------- Cite and Share
  'group-categories': {
    title: 'Group categories',
    body: [
      'Makes a new categorical field whose categories are groups of this field\'s: type the group each category joins (a lineage from cell types: Ductal and Ngn3 low EP into Progenitor). Categories given the same group become one, colored as the first of them.',
      'A category left empty keeps its name, or, with Others into, joins that category. The field it is made from stays as it is; the new one is shown, and one Undo removes it.',
    ],
    links: [
      doc('Group categories', 'd_fields_coloring_legends/02_field_selector_ux', 'group-categories-into-a-new-field'),
    ],
  },
  'from-table': {
    title: 'Add facts from a table',
    body: [
      'Adds what you know of each donor, sample or other category (age, sex, dose, outcome) as new columns of the cells: every cell gets the value of its category. Choose a CSV, paste rows copied from Excel with their header, read the numbers in the labels (82 from "82-year-old stage"), or type in the table.',
      'The line under it says which column of your table names the categories. A name spelled otherwise (C1 A for c1_A) is taken only where no other could be meant; press it if it is wrong. A category without a value stays without one, and a column whose rows disagree about a category is not added.',
      'A table with a row for each cell (doublet scores, clusters of your own) is matched by the cells\' barcodes: tick the columns to add. Samples can have barcodes in common; "Rows of" then says whose rows are read.',
      'T and B cell receptors (Cell Ranger\'s filtered_contig_annotations.csv, or AIRR) become each cell\'s clone, its size in its sample and its chains. Give the files of all samples at once: each finds its own by its barcodes. A clone is never joined between donors.',
      'What you add is a column of your own: a session saves it and a shared link carries it as it does your other columns. Sharing the steps only leaves the values out, and with "Agents see names and summaries only" on, no agent gets them. One Undo removes them all; of a table of cells, one column at a time.',
    ],
    links: [
      doc('Add facts from a table', 'd_fields_coloring_legends/02_field_selector_ux', 'add-facts-from-a-table'),
    ],
  },
  'combine-fields': {
    title: 'Combine categories',
    body: [
      'Makes one categorical field of two: a cell of CD14+ Monocytes that is stimulated is of "CD14+ Monocytes \u00b7 stimulated". Use it where a method or a plot takes a single field: marker genes of a cell type in each condition, a heatmap, a pathway activity.',
      'Only the combinations cells have are listed, in the order of the first field, then of the other. A cell without a category in one of the two has none. Both fields stay as they are; the new one is shown, and one Undo removes it. To add a third, combine the new field again.',
    ],
    links: [
      doc('Combine categories', 'd_fields_coloring_legends/02_field_selector_ux', 'combine-two-categorical-fields'),
    ],
  },
  'cut-field': {
    title: 'Cut into ranges',
    body: [
      'Makes a new categorical field from numbers: each cell takes the range its value lies in. Cut at the values you type, a space between them (0 parts the cells that do not express a gene from those that do), or into quantiles, parts of as many cells each (4: quartiles). A value at a cut is in the lower range, and equal values stay together.',
      'Type a label for a range (low, high), or leave it empty to keep the range as its name. A cell without a value has no category. The field it is made from stays as it is; the new one is shown, and one Undo removes it.',
    ],
    links: [
      doc('Cut into ranges', 'd_fields_coloring_legends/02_field_selector_ux', 'cut-a-numeric-field-into-ranges'),
    ],
  },
  'order-categories': {
    title: 'The order of categories',
    body: [
      'The order this field\'s categories are listed in: its legend, the figures you save, the plots and tables of the analyses, every list of its groups and what is exported. Colors, cells and results stay as they are.',
      'Drag a category by its grip (or pick it up with Enter and move it with the arrow keys), or order them all with a button and change what is left. As text shows the names one a line: edit them, or paste a list; the categories you leave out follow in the order they have.',
    ],
    links: [
      doc('The order of categories', 'd_fields_coloring_legends/04_legend_behavior', 'the-order-of-categories'),
    ],
  },
  'cite': {
    title: 'Citing Cellucid',
    body: [
      'Cite this reference when you use the web app, the Python package or the R package. The version is the one you are using now; the three share their version numbers.',
      'For a built-in sample dataset, also cite the study it came from; each sample records its citation.',
    ],
    links: [
      doc('Citing a sample', 'b_data_loading/12_sample_dataset_provenance', 'what-to-do-with-this'),
    ],
  },
  'share-link': {
    title: 'Share link',
    body: [
      'A link to app.cellucid.com that reopens this dataset for anyone, carrying only what picks the dataset.',
      'It reopens the dataset, not your view of it, unless it names a session: With a session, below.',
      'Only a sample, a link to published data (in its public form: what granted access is left out) or a server other people can reach has a link; a file from disk, a notebook or a server on localhost does not.',
    ],
    links: [
      doc('Which datasets can be shared', 'l_sessions_sharing/13_share_links_badges_and_embeds', 'which-datasets-can-be-shared'),
    ],
  },
  'share-session': {
    title: 'With a session',
    body: [
      `To share what you see (colors, filters, highlights, results, steps), write a session file with ${placePath(PLACES.state, PLACES.sessionFile)} › Save…, put it where others can read it (a GitHub repository, Zenodo, your web space) and give its address here.`,
      'The link then opens the dataset and the session on it. The file is read once here, to see that it is there and was saved on these cells and genes.',
      'Whoever opens it sees the session as you saved it. What they do on it is theirs, in their browser, and changes nothing of your file.',
    ],
    links: [
      doc('A link that opens a session', 'l_sessions_sharing/13_share_links_badges_and_embeds', 'a-link-that-opens-a-session'),
    ],
  },
  'share-badge': {
    title: 'Open in Cellucid badge',
    body: [
      'Markdown for a README, a wiki page or an issue. It renders as a small badge that opens this dataset in one click.',
      'Put it in the repository that hosts your data.',
    ],
    links: [
      doc('Badge', 'l_sessions_sharing/13_share_links_badges_and_embeds', 'open-in-cellucid-badge'),
      doc('Dataset repositories', 'b_data_loading/11_custom_dataset_repository', 'the-repository-contract'),
    ],
  },
  'share-embed': {
    title: 'Embed',
    body: [
      'HTML for a lab website, a project page or a supplementary site: the viewer opens inside a frame on that page.',
      { list: [
        'Full width and 640 px tall suits most pages; below 720 px wide the viewer uses its phone layout.',
        'Visitors need a browser with WebGL2.',
        'The frame loads only when it scrolls into view.',
        'It sends no usage statistics about your page\'s visitors.',
      ] },
    ],
    links: [
      doc('Embedding', 'l_sessions_sharing/13_share_links_badges_and_embeds', 'embed-in-a-web-page'),
    ],
  },

  // ----------------------------------------------- Composition and dot plot
  'analysis-samples': {
    title: 'Samples',
    body: [
      'Shows how alike the samples (donors) of the study are, by the expression of each cell type and by their shares of the types, and which fields explain what separates them: the condition, or the sex, the site, the kit. Run it before comparing groups.',
      'A field that explains the samples and is not what you compare can be taken out of the comparison: Adjust for it, behind the result line’s (i), sets it in Differential expression.',
    ],
    links: [doc('Samples', 'h_analysis/23_analysis_mode_samples', 'what-samples-answers')],
  },
  'samples-together': {
    title: 'The samples together',
    body: [
      'One dataset holds the cells of all of them, told apart by the column sample. It takes the genes every sample has, and counts where every file has them.',
    ],
    links: [doc('Several samples as one dataset', 'b_data_loading/18_open_loom_and_10x', 'several-samples-as-one-dataset')],
  },
  'samples-samples': {
    title: 'Samples',
    body: ['The field naming each cell’s sample or donor: each is a dot. At least 3 are needed. Found by its name when there is one, the sample before the donor: a donor’s control and stimulated sample are two dots.'],
    links: [doc('Samples, cell types and fields', 'h_analysis/23_analysis_mode_samples', 'samples-cell-types-and-fields')],
  },
  'samples-cell-types': {
    title: 'Cell types',
    body: ['One run makes a map of the samples for every cell type, and one of their shares of the types. None: one map, of all cells as one, where a difference in shares passes for one in expression.'],
    links: [doc('Samples, cell types and fields', 'h_analysis/23_analysis_mode_samples', 'samples-cell-types-and-fields')],
  },
  'samples-fields': {
    title: 'Fields',
    body: [
      'What may explain where the samples lie. Automatic takes every field that has one value in all cells of a sample, differs between samples and, of categories, has at most half as many as there are samples: one of more names the samples, and would seem to explain anything.',
      'How many molecules and how many cells a sample has are always among them.',
    ],
    links: [doc('Samples, cell types and fields', 'h_analysis/23_analysis_mode_samples', 'samples-cell-types-and-fields')],
  },
  'samples-cells': {
    title: 'Cells',
    body: ['Compare the samples by all open cells, the cells the view shows, or those of a page. Automatic takes the cells shown while the view hides any, else all; a page is then its visible cells too. A sample with fewer cells of a type than the minimum, or fewer than 1,000 molecules in them, is not on that type’s map: its values are mostly noise.'],
    links: [doc('Cells', 'h_analysis/23_analysis_mode_samples', 'cells')],
  },
  'samples-map': {
    title: 'Map',
    body: [
      'Counts are summed per sample and normalized as pseudobulk is (edgeR: filterByExpr, TMM, log-CPM); a matrix that is not counts is averaged. The genes that vary most between the samples make the components: principal components, as DESeq2’s plotPCA.',
      'Shares are centered log-ratios of the cells of each type.',
    ],
    links: [doc('How it is computed', 'h_analysis/23_analysis_mode_samples', 'how-it-is-computed')],
  },
  'analysis-clones': {
    title: 'Clones',
    body: [
      'Shows how far the T or B cells of each group are expanded in every sample, tests whether that differs between conditions, and shows which groups share their clones.',
      'It needs a field that says which clone each cell is of. Drop Cell Ranger’s filtered_contig_annotations.csv or an AIRR table on the window to add one.',
    ],
    links: [doc('Clones', 'h_analysis/26_analysis_mode_clones', 'what-clones-answers')],
  },
  'clones-clones': {
    title: 'Clones',
    body: ['The field naming each cell’s clone. A cell with no value has none and is not counted. Found by its name when there is one: clone, clone_id, clonotype, CTstrict.'],
    links: [doc('Clones, groups and samples', 'h_analysis/26_analysis_mode_clones', 'clones-groups-and-samples')],
  },
  'clones-groups': {
    title: 'Groups',
    body: ['The groups whose expansion is told apart and whose clones are compared: cell types, clusters or tissues. None: all cells as one.'],
    links: [doc('Clones, groups and samples', 'h_analysis/26_analysis_mode_clones', 'clones-groups-and-samples')],
  },
  'clones-samples': {
    title: 'Samples',
    body: ['The field a clone’s size is counted within, and the replicate of the test. Choose the donor to see what a donor’s tissues share (Groups: the tissue), or to compare each donor with itself.'],
    links: [doc('Clones, groups and samples', 'h_analysis/26_analysis_mode_clones', 'clones-groups-and-samples')],
  },
  'clones-condition': {
    title: 'Condition',
    body: ['The groups of samples to compare, such as treated and untreated. Each group of cells is tested by itself over the samples.'],
    links: [doc('The test', 'h_analysis/26_analysis_mode_clones', 'the-test-of-clones')],
  },
  'clones-reference': {
    title: 'Reference',
    body: ['The condition every other one is compared with. Of two, it says which is over which. None, with more than two: only whether any differs.'],
    links: [doc('The test', 'h_analysis/26_analysis_mode_clones', 'the-test-of-clones')],
  },
  'clones-adjust-for': {
    title: 'Adjust for',
    body: ['Fields of the samples (sex, site, batch, age) to take out of the comparison. Each costs samples. One that goes with the condition cannot be taken out.'],
    links: [doc('The test', 'h_analysis/26_analysis_mode_clones', 'the-test-of-clones')],
  },
  'clones-cells': {
    title: 'Cells',
    body: ['Count all cells, those the view shows, or those of a page. Automatic takes the cells shown while the view hides any, else all. A clone’s size is of its whole sample either way.'],
    links: [doc('Clones, groups and samples', 'h_analysis/26_analysis_mode_clones', 'clones-groups-and-samples')],
  },
  'clones-expanded': {
    title: 'Expanded from',
    body: ['From how many cells in one sample a clone is expanded. The share expanded, its test and the table of the largest clones follow it.'],
    links: [doc('What is shown', 'h_analysis/26_analysis_mode_clones', 'the-numbers-of-clones')],
  },
  'clones-min-cells': {
    title: 'Min cells per sample',
    body: ['A sample with fewer cells of a group is left out of that group. Below about 100, which clone was caught is mostly luck.'],
    links: [doc('What is shown', 'h_analysis/26_analysis_mode_clones', 'the-numbers-of-clones')],
  },
  'clones-test': {
    title: 'Test',
    body: [
      'A linear model over the samples, for each group and each of the two numbers: the chance that two cells are of one clone, on its logarithm, and the share expanded, on its logit.',
      'Neither number moves with how many cells were read, so samples of different depth can be compared.',
    ],
    links: [doc('The test', 'h_analysis/26_analysis_mode_clones', 'the-test-of-clones')],
  },
  'clones-paired': {
    title: 'Pair samples',
    body: ['Compares each sample or donor with itself, where it has cells in several conditions. At least 3 are needed. The others are left out.'],
    links: [doc('The test', 'h_analysis/26_analysis_mode_clones', 'the-test-of-clones')],
  },
  'analysis-composition': {
    title: 'Composition',
    body: [
      'Counts the cells of every cell type in every sample, shows the proportions as stacked bars and, with a condition, tests each cell type for a change in proportion between the conditions.',
      'The samples are the replicates; without a samples field the cells are, and the result says so.',
    ],
    links: [doc('Composition', 'h_analysis/12_analysis_mode_composition', 'what-composition-answers')],
  },
  'composition-cell-types': {
    title: 'Cell types',
    body: ['The categorical field whose categories are counted. By default the field the cells are colored by.'],
    links: [doc('Cell types, samples and condition', 'h_analysis/12_analysis_mode_composition', 'cell-types-samples-and-condition')],
  },
  'composition-samples': {
    title: 'Samples',
    body: [
      'The field naming each cell’s sample, donor or library: the biological replicate the tests run across. Found by its name when there is one.',
      'A sample with cells in two conditions is counted once per condition.',
    ],
    links: [doc('Cell types, samples and condition', 'h_analysis/12_analysis_mode_composition', 'cell-types-samples-and-condition')],
  },
  'composition-condition': {
    title: 'Condition',
    body: [
      'What is compared: the groups of a field, such as disease or treatment, or a number of the samples, such as age, dose or days. None shows the composition without a test.',
      'Along a number, the test asks whether a cell type’s share rises or falls steadily with it. A share that rises and falls again can be missed.',
    ],
    links: [doc('Cell types, samples and condition', 'h_analysis/12_analysis_mode_composition', 'cell-types-samples-and-condition'), doc('Follow a number', 'h_analysis/12_analysis_mode_composition', 'follow-a-number')],
  },
  'composition-compare-as': {
    title: 'Compare as',
    body: ['The categories of this field write numbers, such as days 0, 7 and 28. Groups compares them as conditions, in no order. A number follows them as an amount: one steady change for each day more, which takes fewer samples to see.'],
    links: [doc('Follow a number', 'h_analysis/12_analysis_mode_composition', 'follow-a-number')],
  },
  'composition-reference': {
    title: 'Reference',
    body: [
      'The condition the others are compared with, such as healthy or untreated: above 0 is more in the other one. Each has its own change and p-value for every cell type, and its own marks in the Per sample plot.',
      'Automatic: of two conditions, the one whose name says so (control, untreated, healthy, before), else the one listed first; in an order you made by hand in the field’s legend, always the first. Of more there is none until you choose, and one test asks only whether any of them differs.',
      'The p-values are corrected within each comparison, as limma, edgeR and DESeq2 give them, so what one condition shows does not change when another is added. The more comparisons, the more often one of them shows a change that is only chance: about 1 result in 10 with 2, 1 in 7 with 3. Hold a finding to “p, any” beside them, one test of all the conditions at once.',
    ],
    links: [doc('Compare each condition with a reference', 'h_analysis/12_analysis_mode_composition', 'compare-each-condition-with-a-reference')],
  },
  'composition-adjust-for': {
    title: 'Adjust for',
    body: [
      'Fields of the samples that change the proportions beside the condition: sex, site, batch, age. Each becomes a term of the linear model, a category or a number, so the conditions are compared between samples alike in them. Samples shows which fields matter.',
      'A field must hold one value in all of a sample’s cells. Each costs samples: Run says when too few are left, or when a field goes with the condition so closely that nothing can tell them apart.',
    ],
    links: [doc('Adjust for other fields', 'h_analysis/12_analysis_mode_composition', 'adjust-for-other-fields')],
  },
  'composition-cells': {
    title: 'Cells',
    body: ['Count all open cells, the cells the view shows (its filters applied), or the cells of one highlight page. Automatic counts the cells shown while the view hides any, else all; a page is then its visible cells too. Cells missing any of the fields are not counted.'],
    links: [doc('Cells', 'h_analysis/12_analysis_mode_composition', 'cells')],
  },
  'composition-only-types': {
    title: 'Only these cell types',
    body: ['Count only the chosen cell types: their proportions then add up to 100% among themselves, such as T-cell subsets within T cells. Without a type that changes much, the others are compared by themselves: its rise no longer lowers their proportions.'],
    links: [doc('Cells', 'h_analysis/12_analysis_mode_composition', 'cells')],
  },
  'composition-test': {
    title: 'Test',
    body: [
      'Logit proportions: propeller’s linear model of each cell type’s proportion across samples. How much samples differ is judged for each type with what the other types say of it, which helps most with few samples. Two conditions, or a number, give a moderated t-test, more conditions an F-test.',
      'Centered log-ratios: the same model of each type against the average of all of them. With few types, one that changes much moves that average, and so every other type: test without it instead (Only these cell types).',
      'Ranks of proportions: Wilcoxon or Kruskal-Wallis. They assume the least, need more samples, adjust for nothing, and follow no number.',
      'Cell types named by a vote in computed clusters move a little with the clustering. Before relying on a small difference, cluster with another seed or resolution, vote again and run this again.',
    ],
    links: [doc('Tests', 'h_analysis/12_analysis_mode_composition', 'tests'), doc('Without samples', 'h_analysis/12_analysis_mode_composition', 'without-samples')],
  },
  'composition-paired': {
    title: 'Pair samples',
    body: [
      'When the same samples (donors) have cells in several conditions, each is compared with itself: the sample is a term of the linear model, of as many conditions as there are; ranks take the Wilcoxon signed-rank test of two (R 4.6 wilcox.test, paired: exact below 50 pairs). Samples in one condition only are left out.',
      'With a number measured several times in each sample, such as days after a treatment, the number is followed within each: the sample’s cells at each value are one observation. The change is taken to be alike in all of them; where they change at very different rates, the p-values are too small.',
      'Each cell type is tested over the pairs holding any of its cells: a pair without it says nothing about it. A type in fewer than 3 such pairs is not tested.',
      'Pairing needs at least 3 samples with cells in several conditions. Ranks need exactly two conditions among the chosen cells: choose a page holding the two.',
    ],
    links: [doc('Paired samples', 'h_analysis/12_analysis_mode_composition', 'paired-samples')],
  },
  'composition-correction': {
    title: 'Multiple testing',
    body: ['Adjusts the p-values over the cell types, those of each comparison by themselves: Benjamini-Hochberg (false discovery rate) or Bonferroni.'],
    links: [doc('Tests', 'h_analysis/12_analysis_mode_composition', 'tests')],
  },
  'composition-display': {
    title: 'Display',
    body: ['Bars per sample or per condition, the order of the cell types, and proportions or counts. Changing these redraws the result without counting again.'],
    links: [doc('Display', 'h_analysis/12_analysis_mode_composition', 'display')],
  },
  'analysis-compare-results': {
    title: 'Compare results',
    body: [
      'Puts results you already have side by side: the response of two cell types, two doses, two tests of one question. Each gene is a point, at its change in the first and in the second.',
      'It draws and does not test. To ask whether two cell types respond differently, use Differential expression, Within: One category against another.',
    ],
    links: [
      doc('Compare results', 'h_analysis/25_analysis_mode_compare_results', 'what-it-is-for'),
      doc('Not a test', 'h_analysis/25_analysis_mode_compare_results', 'why-two-lists-are-not-a-difference'),
    ],
  },
  'compare-of': {
    title: 'Results',
    body: [
      'Any run of Marker genes, Differential expression or Enrichment in this history, also one you undid or ran over. Marker genes brings a comparison a group, a run in each category one a category.',
      'Genes are matched by their identifier, sets by their name; the two are not mixed. The comparison keeps what it read, so it stays when those results change.',
    ],
    links: [doc('What is compared', 'h_analysis/25_analysis_mode_compare_results', 'what-is-compared')],
  },
  'compare-draw': {
    title: 'Plot',
    body: [
      'Two against each other: each gene is a point, at its change in one comparison and in the other. Heatmap: every comparison of the results is a column, each gene a row.',
      'A heatmap needs one number for all its columns: fold changes with fold changes, NES with NES.',
    ],
    links: [doc('The heatmap', 'h_analysis/25_analysis_mode_compare_results', 'the-heatmap-of-all')],
  },
  'compare-heatmap': {
    title: 'Heatmap',
    body: [
      'The rows are the strongest genes of each comparison, or the genes you list. By themselves they stand by how many comparisons share them, or, of cells, one comparison’s after another’s.',
      'Stars are each comparison’s own adjusted p: 0.05, 0.01, 0.001. A comparison of cells has none, because with thousands of cells nearly every gene would. A gray square was not tested, which is not “no change”.',
      'A run by limma-trend shows the change of a gene with few counts too small: draw runs by edgeR quasi-likelihood to compare cell types that express it differently.',
    ],
    links: [doc('The heatmap', 'h_analysis/25_analysis_mode_compare_results', 'the-heatmap-of-all')],
  },
  'compare-pair': {
    title: 'First and Second',
    body: [
      'First is drawn across, Second up. A gene on the dashed diagonal changes as much in both; one near a line at 0 changes in one alone.',
      'Turn second around reads B against A in place of A against B, for two results that were run in opposite directions.',
    ],
    links: [doc('Reading the plot', 'h_analysis/25_analysis_mode_compare_results', 'reading-the-plot')],
  },
  'compare-kinds': {
    title: 'Significant',
    body: [
      'A gene counts in a comparison by that comparison’s own adjusted p and the size of its change. The colors and the counts follow from it; the correlation does not: it is over every gene tested in both.',
      'A gene significant in one only is not yet a difference. It may just miss the cutoff in the other, or that other has fewer cells or donors.',
    ],
    links: [doc('Not a test', 'h_analysis/25_analysis_mode_compare_results', 'why-two-lists-are-not-a-difference')],
  },
  'compare-no-test': {
    title: 'Two lists are no difference',
    body: [
      'The colors show which list each gene is in. Whether its change is really another in one than in the other is a question of its own, with a test of its own.',
    ],
    links: [doc('Not a test', 'h_analysis/25_analysis_mode_compare_results', 'why-two-lists-are-not-a-difference')],
  },
  'compare-plot': {
    title: 'The plot',
    body: [
      'Names stand by the genes that change most in both, then in one, and by those you list. A point past an axis is a triangle at its end; its own numbers show when you point at it.',
      'A run by limma-trend shows the change of a gene with few counts too small, so two cell types can differ here only by how much they express it; edgeR quasi-likelihood shows it whole.',
    ],
    links: [doc('Reading the plot', 'h_analysis/25_analysis_mode_compare_results', 'reading-the-plot')],
  },
  'analysis-enrichment': {
    title: 'Enrichment',
    body: [
      'Finds the gene sets (pathways, processes) that the genes of a Marker genes or Differential expression result, or of gene programs, point to, or how active pathways and transcription factors look from them.',
      'It reads that result’s numbers, not the cells. Press Run: when an analysis’s result is missing or out of date, it runs first. Gene programs take minutes, so you run them yourself.',
    ],
    links: [doc('Enrichment', 'h_analysis/21_analysis_mode_enrichment', 'what-enrichment-shows')],
  },
  'enrichment-of': {
    title: 'The result it reads',
    body: [
      'Marker genes: each group is a column, compared with the rest as that result compared it. Differential expression: the one comparison, its first side higher. The later of the two is read until you choose.',
      'Gene programs (Compute, Scores): each program is a column, its genes by their score in it: how far above its mean a gene is where the program is used.',
      'Every gene the result tested is used, not only those it lists. When the result changes, the enrichment says it is out of date.',
    ],
    links: [doc('The result it reads', 'h_analysis/21_analysis_mode_enrichment', 'the-result-it-reads')],
  },
  'enrichment-method': {
    title: 'Method',
    body: [
      'Ranked: do a set’s genes gather at the top or the bottom of all genes, ranked by the test’s score? Preranked GSEA, as R’s fgsea. The choice when in doubt: it needs no cutoff.',
      'Gene list: does the list of genes that pass the cutoffs hold more of a set than chance would? A hypergeometric test (over-representation).',
      'Activity: do the targets of a pathway or a transcription factor move as its network says, up or down? A linear model per source, as decoupler’s ulm.',
    ],
    links: [doc('Method', 'h_analysis/21_analysis_mode_enrichment', 'method')],
  },
  'enrichment-sets': {
    title: 'Gene sets and networks',
    body: [
      'From the Cellucid library, or your own GMT file or network table. Hallmark (50 broad processes) reads quickly; Reactome and Gene Ontology are finer, larger and overlap more.',
      'The first choice follows the organism your gene names look like. The file’s license and paper are under the choice and go with every export.',
    ],
    links: [
      doc('Gene sets', 'h_analysis/21_analysis_mode_enrichment', 'gene-sets-and-networks'),
      doc('The library', 'h_analysis/20_gene_set_library', 'what-the-library-is'),
    ],
  },
  'enrichment-genes': {
    title: 'Genes',
    body: [
      'Ranked: genes are ordered by the test’s score (z or t), which weighs the difference by how sure it is, or by log2 fold change alone.',
      'Gene list: every gene that passes the result’s own cutoffs, not only the top ones it lists, or the cutoffs given here; of a program, the genes of its highest scores. The background is what the list is compared with: every gene tested, or only those that are in some set.',
      'A gene expressed in fewer cells than Min cells expressing is left out: its score is mostly noise.',
    ],
    links: [doc('Genes', 'h_analysis/21_analysis_mode_enrichment', 'genes')],
  },
  'enrichment-test': {
    title: 'Test',
    body: [
      'Sets with too few or too many of their genes in the data are left out: a tiny set follows one gene, a huge one says little. The result line counts them.',
      'Ranked: First draws gives every set a p-value from random sets; the sets those cannot tell from the strongest are then followed down to 1e-50. log2err is how far a p-value may be off, in powers of two. Another seed, or fgsea in R, gives p-values within it.',
    ],
    links: [doc('Test', 'h_analysis/21_analysis_mode_enrichment', 'test')],
  },
  'enrichment-plot': {
    title: 'The plot',
    body: [
      'The strongest sets of each group or program. A dot’s color is the effect (red: higher in it, blue: lower), its area how small the adjusted p is; no dot where the set has no p-value there. One column is drawn as bars, pale where the adjusted p is over 0.05.',
      'Press a mark to see its genes and, for a ranking, the running score.',
    ],
    links: [doc('The plot', 'h_analysis/21_analysis_mode_enrichment', 'the-plot')],
  },
  'enrichment-table': {
    title: 'These numbers',
    body: [
      'NES: the enrichment score over that of random sets of its size, so sets of any size compare; above 0 the set is higher in the group. Fold enrichment: how many times more of the set the list has than chance. Activity score: the t-value of the source’s weights.',
      'Adj. p: corrected for the number of sets tested in the group (Benjamini-Hochberg). A gray one is still being refined; no row moves while it is.',
      'Leading edge: the genes that make the score. A small p from a test of cells says these genes move together, not that another donor would show it.',
    ],
    links: [doc('Reading the numbers', 'h_analysis/21_analysis_mode_enrichment', 'reading-the-numbers')],
  },
  'analysis-communication': {
    title: 'Communication',
    body: [
      'Draws a Ligand-receptor result of Compute: how many ligand and receptor pairs stand out between each two cell types, and which ones.',
      'It runs nothing and reads no cells: it follows the result, and draws the newest one unless you choose another.',
    ],
    links: [doc('Communication', 'h_analysis/22_analysis_mode_communication', 'what-communication-shows')],
  },
  'communication-of': {
    title: 'The result shown',
    body: ['A Ligand-receptor result of Compute, by its name. Newest follows the last one computed; a result you choose stays.'],
    links: [doc('What Communication shows', 'h_analysis/22_analysis_mode_communication', 'what-communication-shows')],
  },
  'communication-result': {
    title: 'The interactions shown',
    body: [
      'The line says how many interactions are drawn; the table above says which of them, of which result and list of pairs, and whether that result is out of date.',
      'An interaction is a ligand and its receptor, from one cell type to another.',
    ],
    links: [doc('Reading the ranks', 'h_analysis/22_analysis_mode_communication', 'reading-the-ranks')],
  },
  'communication-show': {
    title: 'Show',
    body: [
      'Pairs of types: how many interactions each sender (a row) and receiver (a column) have. Press a square to see them.',
      'Interactions: the strongest ones, each a ligand and its receptor, in the pairs of types they are strongest in. Top is how many, and at most as many pairs of types.',
    ],
    links: [doc('Pairs of types', 'h_analysis/22_analysis_mode_communication', 'pairs-of-types'), doc('Interactions', 'h_analysis/22_analysis_mode_communication', 'interactions')],
  },
  'communication-types': {
    title: 'From and To',
    body: ['From: the types that send, which express the ligand. To: the types that receive, which express the receptor. A type can send to itself.'],
    links: [doc('Interactions', 'h_analysis/22_analysis_mode_communication', 'interactions')],
  },
  'communication-rank': {
    title: 'Magnitude and specificity',
    body: [
      'Magnitude: how strongly a pair is expressed, perhaps by every type. Specificity: how particular it is to its two types, perhaps at a low level. Both are ranks among the rows of this result, and a small one is strong.',
      'CellPhoneDB mean: the mean expression of the two genes, a large one is strong.',
      'Max specificity rank keeps what is particular to its types. A rank is not a p-value.',
    ],
    links: [doc('Reading the ranks', 'h_analysis/22_analysis_mode_communication', 'reading-the-ranks')],
  },
  'communication-rows': {
    title: 'Interactions shown',
    body: ['Which interactions are counted, drawn and listed: those particular enough to their two types, and those of the genes you name. The result keeps every one.'],
    links: [doc('Interactions shown', 'h_analysis/22_analysis_mode_communication', 'interactions-shown')],
  },
  'communication-genes': {
    title: 'Ligand or receptor',
    body: ['Only the interactions whose ligand or receptor is one of these genes, or a complex that holds one. Type names apart by commas, spaces or lines.'],
    links: [doc('Interactions shown', 'h_analysis/22_analysis_mode_communication', 'interactions-shown')],
  },
  'communication-beside': {
    title: 'A second result',
    body: [
      'Draws another Ligand-receptor result beside the first, such as one computed on the cells of each condition.',
      'They are two rankings, each of its own interactions. A larger count or a smaller rank in one is no test of a change: more cells alone can make both.',
    ],
    links: [doc('Two conditions side by side', 'h_analysis/22_analysis_mode_communication', 'two-conditions-side-by-side')],
  },
  'communication-table': {
    title: 'These numbers',
    body: [
      'Magnitude rank: how strongly the pair is expressed. Specificity rank: how particular it is to its two types. Small is strong in both.',
      'Mean: of the ligand in the sender and the receptor in the receiver. CellPhoneDB p: the share of shuffles of the cell types with a mean as high; it is no test across donors.',
      'Press a gene to color the cells by it; a complex is colored by its gene of the lowest mean. The CSV has every column of LIANA.',
    ],
    links: [doc('Reading the ranks', 'h_analysis/22_analysis_mode_communication', 'reading-the-ranks')],
  },
  'analysis-genome-heatmap': {
    title: 'Genome heatmap',
    body: [
      'Draws a Copy number result of Compute along the genome: a row a group of cells, red where its genes are expressed more than in the normal cells, blue where less.',
      'It runs nothing and reads no cells: it follows the result, and draws the newest one unless you choose another.',
    ],
    links: [doc('Genome heatmap', 'h_analysis/24_analysis_mode_genome_heatmap', 'what-the-genome-heatmap-shows')],
  },
  'genome-heatmap-of': {
    title: 'The result shown',
    body: ['A Copy number result of Compute, by its name. Newest follows the last one computed; a result you choose stays. Its rows are the field chosen under Rows when it was run.'],
    links: [doc('What the Genome heatmap shows', 'h_analysis/24_analysis_mode_genome_heatmap', 'what-the-genome-heatmap-shows')],
  },
  'genome-heatmap-result': {
    title: 'What is drawn',
    body: [
      'A square is a window of neighboring genes in a group. A whole chromosome or arm of one color is what a gain or a loss of DNA looks like; a thin stripe is more often genes that are switched on together.',
      'Press a square to color the cells by their mean on its chromosome arm.',
      'It is inferred from expression: not a measurement of DNA, nor a diagnosis.',
    ],
    links: [doc('Reading the picture', 'h_analysis/24_analysis_mode_genome_heatmap', 'reading-the-picture')],
  },
  'genome-heatmap-by': {
    title: 'Rows by',
    body: [
      'The field whose groups are the rows. The field of the run is drawn window by window.',
      'Any other field, such as clusters or samples, is drawn by chromosome arm: the mean of each cell’s own arms, which the result keeps, so nothing is run again.',
    ],
    links: [doc('Choosing what is drawn', 'h_analysis/24_analysis_mode_genome_heatmap', 'choosing-what-is-drawn')],
  },
  'genome-heatmap-rows': {
    title: 'Groups and chromosomes',
    body: [
      'Which groups and which chromosomes are drawn. The result keeps every one.',
      'Order: as the field lists its groups, or the ones furthest from the normal cells first. The normal cells stand last in either.',
    ],
    links: [doc('Choosing what is drawn', 'h_analysis/24_analysis_mode_genome_heatmap', 'choosing-what-is-drawn')],
  },
  'genome-heatmap-colors': {
    title: 'Order and colors',
    body: [
      'Color limit: the change that has the darkest color, a gain and a loss alike. Left blank, 99% of what is drawn lies within it. Set the same limit on two results to compare their colors.',
      'The change is a natural log fold change: 0.1 is about 10% more. One extra copy of two would be 0.41 in every cell, and shows as less.',
    ],
    links: [doc('Choosing what is drawn', 'h_analysis/24_analysis_mode_genome_heatmap', 'choosing-what-is-drawn')],
  },
  'genome-heatmap-table': {
    title: 'These numbers',
    body: [
      'Change: the mean over the windows of the arm, a natural log fold change from the normal cells. Above 0 looks like a gain, below 0 like a loss. No test is made.',
      'Press an arm to color the cells by it. The CSV has every window.',
    ],
    links: [doc('Reading the picture', 'h_analysis/24_analysis_mode_genome_heatmap', 'reading-the-picture')],
  },
  'analysis-dotplot': {
    title: 'Dot plot',
    body: [
      'For each listed gene and each group: the color is the mean expression, the size the fraction of cells expressing it. Matrix plot shows the means only. Numeric fields (QC metrics, scores, activities) are drawn the same way, beside the genes or alone.',
      'Only the listed genes are read.',
    ],
    links: [doc('Dot plot', 'h_analysis/13_analysis_mode_dot_plot', 'what-a-dot-plot-shows')],
  },
  'dotplot-group-by': {
    title: 'Group by and Split by',
    body: [
      'Group by is the categorical field whose groups are the rows. By default the field the cells are colored by.',
      'Split by draws each group once for each category of a second field, such as disease against control: a row each, under a bracket with the group’s name.',
    ],
    links: [doc('Group by and genes', 'h_analysis/13_analysis_mode_dot_plot', 'group-by-and-genes')],
  },
  'dotplot-genes': {
    title: 'Genes',
    body: [
      'One or more named gene sets, each a bracketed block of columns. Type, paste or import genes, or take them from the library of published sets or the marker genes result.',
      'Genes the dataset lacks are left out and listed on a chip. Surface proteins are listed after the genes (“CD4 · prot”) and drawn beside them, in a block, a color scale and a cutoff of their own.',
    ],
    links: [doc('Group by and genes', 'h_analysis/13_analysis_mode_dot_plot', 'group-by-and-genes')],
  },
  'dotplot-fields': {
    title: 'Numeric fields',
    body: [
      'Numeric columns of the cells drawn after the genes, or alone: QC metrics, scores, activities, your own numbers. Their values are as stored.',
      'Fields of different units share no color scale: Color › Automatic then scales each gene and field to 0–1 over the groups. The dots show the share of cells above the cutoff.',
    ],
    links: [doc('Numeric fields', 'h_analysis/13_analysis_mode_dot_plot', 'numeric-fields')],
  },
  'dotplot-groups': {
    title: 'Groups and cells',
    body: ['Show all groups or a chosen few, of all open cells, the visible cells or one highlight page. Automatic takes the visible cells while the view hides any, else every cell; a page is then its visible cells too.'],
    links: [doc('Groups and cells', 'h_analysis/13_analysis_mode_dot_plot', 'groups-and-cells')],
  },
  'dotplot-values': {
    title: 'Values',
    body: [
      'The color: the mean, or the mean scaled 0–1 or to z per gene (or field). Automatic is the mean, scaled 0–1 once fields of another unit are drawn. A cell expresses a gene when its value is above the cutoff (0). The mean can be taken over the expressing cells only.',
      'As scanpy’s dotplot.',
    ],
    links: [doc('Values', 'h_analysis/13_analysis_mode_dot_plot', 'values')],
  },
  'dotplot-proteins': {
    title: 'Proteins beside genes',
    body: [
      'Proteins and hashtags have a color scale and a cutoff of their own: no color and no dot is compared across the two.',
      'Protein above, left empty, is ln 2 (0.69) of CLR: the cells whose count is above their own mean protein, CLR being taken within each cell. Of dsb it is 3.5, its authors’ threshold; of values the file holds already normalized, 0.',
    ],
    links: [doc('Proteins beside genes', 'h_analysis/13_analysis_mode_dot_plot', 'proteins-beside-genes')],
  },
  'dotplot-layout': {
    title: 'Layout',
    body: ['Dot plot, matrix plot or stacked violin (each gene’s distribution per group), swapped axes, the group order (by size, or by the field’s dendrogram), the color map and the largest dot. Changing these redraws without reading genes again.'],
    links: [doc('Layout', 'h_analysis/13_analysis_mode_dot_plot', 'layout')],
  },

  // ---------------------------------------------------------------- Compute
  'compute-normalized-to': {
    title: 'Normalized to',
    body: [
      'Every cell’s counts are scaled to this total before log1p. 10,000 is scanpy’s usual target; the median of the cells’ totals is Single-cell Best Practices’ (normalize_total with target_sum=None), taken once when chosen and kept as that number.',
      `It is the session’s setting, the same as ${placePath(PLACES.dataMapping, PLACES.expressionValues)}: the values shown, the analyses and Compute all use it, and changing it here changes it there. A step records the number it used, so a result computed to another target says it is out of date. Shown while the method at its options normalizes the counts: QC metrics and the flavors that model counts never do.`,
    ],
    links: [doc('Expression values', 'b_data_loading/13_data_mapping', 'expression-values')],
  },
  'compute-diagnostic': {
    title: 'Diagnostics',
    body: [
      'A plot drawn from the result alone, to choose its options well: QC metrics’ distributions and total counts against genes, QC flags’ thresholds in each group (the dashed lines are the bounds), a gene selection’s genes against their mean (the selected ones apart, the cut-offs dashed) and PCA’s variance by component (the elbow where it flattens, and the components neighbors read).',
      'Expand opens it large with its numbers beside it, and saves it as PNG, SVG or PDF, or its numbers as CSV. Nothing is computed to draw it: a result whose values are not here says so and offers Make.',
    ],
    links: [doc('The Computed list', 'h_analysis/14_compute_methods', 'the-computed-list')],
  },

  // ------------------------------------------- Sign-in steps (Drive, OneDrive)
  'sign-in-google': {
    title: 'Google Drive sign-in',
    body: [
      'What Cellucid gets: access to the files you choose for it in Google’s file picker, which opens already showing this file. Google words it as “see, edit, create and delete” because that permission has no read-only form; Cellucid only reads.',
      'Where the data goes: your browser reads the file straight from Google. The file and the sign-in never pass through a Cellucid server.',
      'What is kept: the sign-in, for this tab, until it expires (about an hour; one click renews it), the tab closes or you sign out; never in a link, a session file or a figure. The parts of the file read are kept in this browser under its version (Stored).',
      'To revoke it: Sign out, or myaccount.google.com/permissions.',
    ],
    links: [
      doc('Google Drive', 'b_data_loading/16_private_drive_onedrive', 'google-drive'),
      doc('What is kept', 'b_data_loading/16_private_drive_onedrive', 'what-cellucid-sees-and-keeps'),
      doc('Revoke access', 'b_data_loading/16_private_drive_onedrive', 'revoke-access'),
    ],
  },
  'sign-in-microsoft': {
    title: 'OneDrive sign-in',
    body: [
      'OneDrive serves no file without a sign-in, even one shared with anyone. What Cellucid gets: permission to read your files and the files shared with you, used only for the file you open.',
      'A work or school account opening a colleague’s file needs one more permission, which many organizations let only an administrator approve, once for everyone.',
      'Where the data goes: your browser reads the file straight from Microsoft; the file and the sign-in never pass through a Cellucid server. What is kept: the sign-in, for this tab, about an hour; it renews itself for up to 24 hours until a reload, then one click signs in again. Microsoft cannot revoke it: Sign out forgets it; to remove Cellucid\'s access, account.live.com/consent/Manage or myapps.microsoft.com.',
    ],
    links: [
      doc('OneDrive', 'b_data_loading/16_private_drive_onedrive', 'onedrive-and-sharepoint'),
      doc('Administrator approval', 'b_data_loading/16_private_drive_onedrive', 'work-and-school-accounts-administrator-approval'),
      doc('Revoke access', 'b_data_loading/16_private_drive_onedrive', 'revoke-access'),
    ],
  },
};

const REQUIRED_KEYS = Object.freeze(['title', 'body', 'links']);

function freezeTip(key, tip) {
  for (const field of REQUIRED_KEYS) {
    if (!(field in tip)) throw new TypeError(`Info tip "${key}" has no ${field}`);
  }
  if (typeof tip.title !== 'string' || !tip.title.trim()) {
    throw new TypeError(`Info tip "${key}" needs a title`);
  }
  if (!Array.isArray(tip.body) || tip.body.length === 0) {
    throw new TypeError(`Info tip "${key}" needs a body`);
  }
  if (!Array.isArray(tip.links) || tip.links.length === 0) {
    throw new TypeError(`Info tip "${key}" needs at least one docs link`);
  }
  return Object.freeze({
    title: tip.title,
    body: Object.freeze(tip.body.map(block => (
      typeof block === 'string' ? block : Object.freeze({ list: Object.freeze([...block.list]) })
    ))),
    links: Object.freeze([...tip.links]),
  });
}

/**
 * Every tip, keyed by the name markup and components refer to it by. The
 * tips of Compute's rows, methods and options are the method registry's own
 * words (`compute/methods/index.js` `methodTips`): a method added there has
 * its tips here.
 */
export const INFO_TIPS = Object.freeze(Object.fromEntries(
  Object.entries({ ...TIPS, ...methodTips() }).map(([key, tip]) => [key, freezeTip(key, tip)]),
));

/** The absolute URL of one docs link. */
export function docsUrl(link) {
  const page = `${DOCS_BASE_URL}${link.page}.html`;
  return link.anchor === null ? page : `${page}#${link.anchor}`;
}

function requireInfoTip(key) {
  if (typeof key !== 'string' || !Object.hasOwn(INFO_TIPS, key)) {
    throw new TypeError(`Unknown info tip "${String(key)}"`);
  }
  return INFO_TIPS[key];
}

/** Append `text` to `parent`, setting `backticked` spans as code. */
function appendRichText(documentRef, parent, text) {
  const parts = text.split('`');
  if (parts.length % 2 === 0) {
    throw new TypeError(`Unbalanced code span in info tip text: ${text}`);
  }
  parts.forEach((part, index) => {
    if (part === '') return;
    if (index % 2 === 1) {
      const code = documentRef.createElement('code');
      code.textContent = part;
      parent.appendChild(code);
    } else {
      parent.appendChild(documentRef.createTextNode(part));
    }
  });
}

/**
 * Fill an `.info-tooltip` element with the tip `key`: a title row with a close
 * button, the body, and the docs links. Any previous content is replaced.
 *
 * @param {HTMLElement} popover
 * @param {string} key
 */
export function renderInfoTip(popover, key) {
  const tip = requireInfoTip(key);
  const documentRef = popover.ownerDocument;
  const el = (tag, className) => {
    const node = documentRef.createElement(tag);
    if (className) node.className = className;
    return node;
  };

  const content = el('div', 'info-tooltip-content');
  const header = el('div', 'info-tip-header');
  const title = el('p', 'info-tip-title');
  title.textContent = tip.title;
  const close = el('button', 'info-tip-close');
  close.type = 'button';
  close.setAttribute('aria-label', `Close: ${tip.title}`);
  close.setAttribute('data-info-tip-close', '');
  close.textContent = '×';
  header.append(title, close);
  content.appendChild(header);
  // The component's own live lines stay, first under the title.
  for (const live of popover.querySelectorAll('[data-info-tip-live]')) {
    content.appendChild(live);
  }

  for (const block of tip.body) {
    if (typeof block === 'string') {
      const paragraph = el('p', 'info-tip-text');
      appendRichText(documentRef, paragraph, block);
      content.appendChild(paragraph);
    } else {
      const list = el('ul', 'info-tip-list');
      for (const item of block.list) {
        const li = el('li');
        appendRichText(documentRef, li, item);
        list.appendChild(li);
      }
      content.appendChild(list);
    }
  }

  const links = el('p', 'info-tip-links');
  const lead = el('span', 'info-tip-links-lead');
  lead.textContent = 'Learn more:';
  links.appendChild(lead);
  tip.links.forEach((link, index) => {
    if (index > 0) {
      const separator = el('span', 'info-tip-links-separator');
      separator.setAttribute('aria-hidden', 'true');
      separator.textContent = '·';
      links.appendChild(separator);
    }
    const anchor = el('a', 'info-tip-link');
    anchor.href = docsUrl(link);
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = link.label;
    links.appendChild(anchor);
  });
  content.appendChild(links);

  popover.replaceChildren(content);
  popover.dataset.infoTip = key;
}

/** Render every static tip in `root` that names a key with `data-info-tip`. */
export function renderStaticInfoTips(root) {
  for (const popover of root.querySelectorAll('.info-tooltip[data-info-tip]')) {
    renderInfoTip(popover, popover.dataset.infoTip);
  }
}
