/**
 * The notebook widget in a real JupyterLab, from Python and from R: a cell
 * runs `cellucid.show_anndata(...)` (Python) or `cellucid_view(...)` (R, in
 * IRkernel), the widget's output frames this site's app (another origin than
 * JupyterLab's), the app reads the dataset and talks to the kernel only
 * through the widget (no data server, no port), it renders, a lasso drawn in
 * the frame reaches the kernel as a selection, what a hook prints of it is
 * shown under the viewer, and a command from the kernel reaches the viewer.
 *
 * Needs CELLUCID_PYTHON set to an interpreter with JupyterLab, anywidget and
 * cellucid's dependencies; without it the file is skipped, as the other live-
 * server specs are, and CELLUCID_REQUIRE_VIEWERS=1 (set by the CI job that
 * runs this spec) makes that a failure. The R test needs CELLUCID_R, an R
 * with IRkernel and cellucid-r's dependencies (and pkgload); it is skipped
 * without it, and under CELLUCID_REQUIRE_VIEWERS=1 that is a failure too. The kernels load the cellucid-python and cellucid-r checkouts
 * beside this repository (or CELLUCID_PYTHON_ROOT / CELLUCID_R_ROOT), never an
 * installed copy.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runChild } from '../helpers/sync-child.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { expect, test } from './helpers/test.mjs';
import { endInterpreter, viewerInterpreter } from './helpers/viewer-interpreters.mjs';

const PYTHON = viewerInterpreter('CELLUCID_PYTHON');
const R = viewerInterpreter('CELLUCID_R');
const here = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_SOURCE = path.join(
  process.env.CELLUCID_PYTHON_ROOT ?? path.resolve(here, '..', '..', '..', 'cellucid-python'),
  'src',
);
const R_SOURCE = process.env.CELLUCID_R_ROOT ?? path.resolve(here, '..', '..', '..', 'cellucid-r');

const CELLS = 2_000;

// Two clusters of cells on a 2-D UMAP, two categorical columns and three genes.
const MAKE_DATASET = `
import sys
import anndata as ad, numpy as np, pandas as pd
rng = np.random.default_rng(7)
n = ${CELLS}
umap = np.concatenate([rng.normal(-4, 1, (n // 2, 2)), rng.normal(4, 1, (n - n // 2, 2))]).astype(np.float32)
adata = ad.AnnData(
    X=rng.poisson(1.0, (n, 3)).astype(np.float32),
    obs=pd.DataFrame({"cell_type": pd.Categorical(["left"] * (n // 2) + ["right"] * (n - n // 2)),
                      "batch": pd.Categorical(["a", "b"] * (n // 2))},
                     index=[f"cell{i}" for i in range(n)]),
    var=pd.DataFrame(index=["GeneA", "GeneB", "GeneC"]),
    obsm={"X_umap": umap},
)
adata.write_h5ad(sys.argv[1])
`;

// Room for the notebook's toolbar, the output and the viewer's canvas whole.
test.use({ viewport: { width: 1440, height: 1200 } });

const code = source => ({ cell_type: 'code', execution_count: null, metadata: {}, outputs: [], source });

function pythonNotebook(appUrl) {
  return {
    cells: [
      code([
        'import cellucid\n',
        `viewer = cellucid.show_anndata("demo.h5ad", dataset_name="Demo", dataset_id="demo", web_source_url=${JSON.stringify(appUrl)}, height=640)\n`,
        '@viewer.on_selection\n',
        'def report(event):\n',
        '    print("HOOK", len(event["cells"]), event["source"])',
      ]),
      code([
        'selection = viewer.state.selection\n',
        'print("RESULT", viewer.state.ready is not None, viewer._server.is_running(), ',
        'None if selection is None else len(selection["cells"]), None if selection is None else selection["source"])',
      ]),
      code(['viewer.color_by(field={"source": "obs", "key": "batch"})']),
    ],
    metadata: { kernelspec: { name: 'python3', display_name: 'Python 3 (ipykernel)', language: 'python' } },
    nbformat: 4,
    nbformat_minor: 5,
  };
}

function rNotebook(appUrl) {
  return {
    cells: [
      code([
        `pkgload::load_all(${JSON.stringify(R_SOURCE)}, quiet = TRUE)\n`,
        `viewer <- cellucid_view("demo.h5ad", dataset_id = "demo", dataset_name = "Demo", web_source_url = ${JSON.stringify(appUrl)})\n`,
        'invisible(cellucid_on(viewer, "selection", function(event) cat("HOOK", length(event$cells), event$source, "\\n")))',
      ]),
      code([
        'selection <- cellucid_selection(viewer)\n',
        'cat("RESULT", !is.null(viewer$ready), is.null(viewer$server), length(selection$cells), selection$source, "\\n")',
      ]),
      code(['cellucid_color_by(viewer, field = list(source = "obs", key = "batch"))']),
    ],
    metadata: { kernelspec: { name: 'ir', display_name: 'R', language: 'R' } },
    nbformat: 4,
    nbformat_minor: 5,
  };
}

/**
 * Where the JupyterLab `child` answers: it takes a free port itself (`--port=0`) and writes which into its runtime folder
 * (`jpserver-<pid>.json`) once it holds it. A port looked up here first could be another program's by the time it starts.
 */
async function whereLabAnswers(child, runtime, token, output) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`JupyterLab exited: ${output()}`);
    try {
      const { port } = JSON.parse(readFileSync(path.join(runtime, `jpserver-${child.pid}.json`), 'utf8'));
      const origin = `http://127.0.0.1:${port}`;
      if ((await fetch(`${origin}/api/status?token=${token}`)).ok) return origin;
    } catch {
      // Its file is not there, not whole yet, or it does not answer yet.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`JupyterLab did not start: ${output()}`);
}

/**
 * A JupyterLab on a free port serving `root`, whose kernels are exactly
 * `kernels` (name -> kernel.json), whatever the machine has registered.
 */
async function startLab(root, kernels) {
  for (const [name, spec] of Object.entries(kernels)) {
    const directory = path.join(root, '.data', 'kernels', name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'kernel.json'), JSON.stringify(spec));
  }
  const runtime = path.join(root, '.runtime');
  const token = randomBytes(24).toString('hex');
  let output = '';
  // `-m jupyterlab`, not `-m jupyter lab`: the latter runs whichever
  // `jupyter-lab` comes first on PATH, with that installation's extensions.
  const lab = spawn(PYTHON, [
    '-m', 'jupyterlab',
    '--no-browser',
    '--port=0',
    '--ServerApp.ip=127.0.0.1',
    `--ServerApp.root_dir=${root}`,
    `--IdentityProvider.token=${token}`,
    '--LabApp.check_for_updates_class=jupyterlab.NeverCheckForUpdate',
  ], {
    cwd: root,
    env: {
      ...process.env,
      PYTHONPATH: [PYTHON_SOURCE, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
      JUPYTER_CONFIG_DIR: path.join(root, '.jupyter'),
      JUPYTER_DATA_DIR: path.join(root, '.data'),
      JUPYTER_RUNTIME_DIR: runtime,
      JUPYTERLAB_WORKSPACES_DIR: path.join(root, '.workspaces'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  lab.stdout.on('data', chunk => { output += chunk; });
  lab.stderr.on('data', chunk => { output += chunk; });
  const origin = await whereLabAnswers(lab, runtime, token, () => output);
  return {
    url: notebook => `${origin}/lab/tree/${notebook}?token=${token}`,
    stop: () => endInterpreter(lab, { said: () => output }),
  };
}

/** Run the notebook cell at `index` (0-based) and wait until it has run. */
async function runCell(page, index, timeout = 60_000) {
  const cell = page.locator('.jp-Notebook .jp-Cell').nth(index);
  await cell.locator('.jp-InputArea-editor').click();
  await page.keyboard.press('Shift+Enter');
  await expect(cell.locator('.jp-InputPrompt')).not.toHaveText(/\[\s*\*?\s*\]/, { timeout });
}

/**
 * The notebook at `url` (three cells: show, report, color by) run against
 * the widget: it renders, a lasso reaches the kernel, a command reaches the
 * viewer. Returns the report cell's text and the lassoed cell count.
 */
async function exerciseNotebook(page, url, appOrigin, label) {
  const consoleErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto(url);
  await expect(page.locator('.jp-Notebook .jp-Cell')).toHaveCount(3, { timeout: 60_000 });
  await expect(page.locator('#jp-main-statusbar')).toContainText('Idle', { timeout: 120_000 });
  // JupyterLab's news question would sit over the output.
  const news = page.getByRole('button', { name: 'No', exact: true });
  if (await news.isVisible().catch(() => false)) await news.click();

  const started = Date.now();
  // The first cell loads the package (R compiles it on first load).
  await runCell(page, 0, 300_000);
  const frameElement = page.locator('iframe.cellucid-widget-frame');
  await expect(frameElement, `the widget did not render: ${consoleErrors.join(' | ')}`).toHaveCount(1, { timeout: 60_000 });
  expect(await frameElement.getAttribute('src')).toBe(`${appOrigin}/?viewer=embedded`);
  const app = page.frameLocator('iframe.cellucid-widget-frame');
  await expect(app.locator('html')).toHaveAttribute('data-startup-phase', 'ready', { timeout: 120_000 });
  console.log(`[notebook widget] ${label}: cell run to viewer ready in ${Date.now() - started} ms`);

  // It drew the cells: the viewer's own picker finds cells across the canvas.
  const appFrame = page.frame({ url: /viewer=embedded/ });
  const found = await appFrame.evaluate(() => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas').getBoundingClientRect();
    const seen = new Set();
    for (let y = canvas.top + 5; y < canvas.bottom; y += 6) {
      for (let x = canvas.left + 5; x < canvas.right; x += 6) {
        const cell = viewer.pickCellAtScreen(x, y);
        if (cell >= 0) seen.add(cell);
      }
    }
    return seen.size;
  });
  expect(found).toBeGreaterThan(100);

  // A lasso over the canvas's visible part, confirmed: a saved selection,
  // sent to the kernel. It is drawn once, when the lasso is the tool in use
  // and the viewer is at rest (`readyForGesture`).
  await app.locator('.highlight-mode-btn[data-mode="lasso"]').click();
  await app.locator('#glcanvas').scrollIntoViewIfNeeded();
  await readyForGesture(appFrame);
  const box = await app.locator('#glcanvas').boundingBox();
  const viewport = page.viewportSize();
  const top = Math.max(box.y, 0) + 10;
  const bottom = Math.min(box.y + box.height, viewport.height) - 10;
  // The sidebar and its toggle float over the canvas's top left, shown or
  // hidden: the lasso starts clear of both. A start on the toggle's edge is
  // a press on the toggle, and the gesture's release there clicks it.
  const floating = [await app.locator('#sidebar').boundingBox(), await app.locator('#sidebar-toggle').boundingBox()];
  const left = Math.max(box.x, ...floating.filter(part => part !== null).map(part => part.x + part.width)) + 10;
  const right = Math.min(box.x + box.width, viewport.width) - 10;
  const corners = [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]];
  const frameBox = await frameElement.boundingBox();
  const startsOn = await appFrame.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id ?? null,
    [corners[0][0] - frameBox.x, corners[0][1] - frameBox.y]);
  expect(startsOn, 'the lasso starts on the canvas').toBe('glcanvas');
  await page.mouse.move(corners[0][0], corners[0][1]);
  await page.keyboard.down('Alt');
  await page.mouse.down();
  for (const [x, y] of corners.slice(1)) await page.mouse.move(x, y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(app.locator('#lasso-step-controls')).toBeAttached();
  // Confirmed by its button's click; where the select bar lands in the
  // output, JupyterLab's own side panel may cover it.
  await app.locator('#lasso-confirm-btn').dispatchEvent('click');
  // The saved selection is listed in the sidebar, which a widget this size opens closed.
  if (await app.locator('#sidebar').evaluate(sidebar => sidebar.classList.contains('hidden'))) {
    await app.locator('#sidebar-toggle').click();
  }
  const lassoRow = app.locator('[data-highlight-id]', { hasText: 'Lasso' }).first();
  await expect(lassoRow).toBeVisible();
  const lassoed = Number((await lassoRow.textContent()).match(/Lasso\s*([\d,]+)/)[1].replace(/,/g, ''));
  expect(lassoed).toBeGreaterThan(0);

  // The hook ran between the cells: what it printed is under the viewer, where it was made.
  await expect(page.locator('.jp-Notebook .jp-Cell').first().locator('.cellucid-widget-printed')).toHaveText(`HOOK ${lassoed} lasso`);

  // The next cell reads what reached the kernel between the cells.
  await runCell(page, 1);
  const result = page.locator('.jp-Notebook .jp-Cell').nth(1).locator('.jp-OutputArea-output');
  // The whole line: what a cell prints reaches its output in pieces.
  await expect(result).toHaveText(/RESULT .+ lasso\s*$/);
  const report = (await result.textContent()).trim();

  // A command from the kernel reaches the viewer: color by the batch (the
  // cell types color the dataset when it opens, so coloring by them changes nothing).
  await runCell(page, 2);
  await expect(app.locator('#categorical-field option:checked')).toHaveText('batch');
  // It is a step of the viewer's history, labeled with the notebook's
  // language (a Python widget's runtime is "jupyter"; its steps are Python's).
  // The step is recorded once the action settles, after the control shows the new field.
  await expect.poll(() => appFrame.evaluate(() => [...window._cellucidHistories.current().active.steps.values()]
    .filter(step => step.by.origin === 'host').map(step => [step.type, step.by.host])))
    .toEqual([['color.by', label.toLowerCase()]]);
  expect(consoleErrors.filter(text => /cellucid/i.test(text))).toEqual([]);
  return { report, lassoed };
}

function datasetIn(root) {
  const made = runChild(PYTHON, ['-c', MAKE_DATASET, path.join(root, 'demo.h5ad')], { encoding: 'utf8' });
  expect(made.status, made.stderr).toBe(0);
}

test.skip(PYTHON === null, 'CELLUCID_PYTHON names no interpreter with JupyterLab');

test('Python: a notebook cell shows the viewer, and a lasso and a command cross the widget', async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const appOrigin = new URL(baseURL).origin;
  const root = mkdtempSync(path.join(tmpdir(), 'cellucid-lab-'));
  let lab = null;
  try {
    datasetIn(root);
    writeFileSync(path.join(root, 'demo.ipynb'), JSON.stringify(pythonNotebook(appOrigin)));
    lab = await startLab(root, {
      python3: {
        argv: [PYTHON, '-m', 'ipykernel_launcher', '-f', '{connection_file}'],
        display_name: 'Python 3 (ipykernel)',
        language: 'python',
      },
    });
    const { report, lassoed } = await exerciseNotebook(page, lab.url('demo.ipynb'), appOrigin, 'Python');
    // ready, no server running (the data went through the widget), the cells, the tool.
    expect(report).toBe(`RESULT True False ${lassoed} lasso`);
  } finally {
    await lab?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('R: cellucid_view() in IRkernel shows the viewer, and a lasso and a command cross the widget', async ({ page, baseURL }) => {
  test.skip(R === null, 'CELLUCID_R names no R with IRkernel');
  test.setTimeout(600_000);
  const appOrigin = new URL(baseURL).origin;
  const root = mkdtempSync(path.join(tmpdir(), 'cellucid-lab-r-'));
  let lab = null;
  try {
    datasetIn(root);
    writeFileSync(path.join(root, 'demo.ipynb'), JSON.stringify(rNotebook(appOrigin)));
    lab = await startLab(root, {
      ir: {
        argv: [R, '--slave', '-e', 'IRkernel::main()', '--args', '{connection_file}'],
        display_name: 'R',
        language: 'R',
      },
    });
    const { report, lassoed } = await exerciseNotebook(page, lab.url('demo.ipynb'), appOrigin, 'R');
    // ready, no server (the data went through the widget), the cells, the tool.
    expect(report).toBe(`RESULT TRUE TRUE ${lassoed} lasso`);
  } finally {
    await lab?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
