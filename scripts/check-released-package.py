"""What a person does with the ``cellucid`` package they installed, done once beside this checkout's page.

``check-released-package.mjs`` runs it with the Python of an environment that holds the newest released package and
nothing of the checkouts beside it, and uses only what the package offers its users: a script's viewer
(:mod:`cellucid.jupyter`) and ``cellucid mcp --headless``. Everything it opens it makes itself, and it asks the page for
nothing of another host, so an outage elsewhere never makes it red.

    python scripts/check-released-package.py <folder of the site>

It prints ``{"open": <address>}`` where a browser has to open the script's viewer, a line for each thing done, and why
one was not. It exits 1 when one was not done.
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from typing import Any

import anndata as ad
import cellucid.jupyter as jupyter
import numpy as np
import pandas as pd

#: The most one answer of the page is waited for, in seconds: a fence against a page that never answers.
PATIENCE = 240


def served(site: Path) -> str:
    """The address the site is served at, each file as the media type its own list names."""
    types = {asset["path"]: asset["content_type"] for asset in json.loads((site / "cellucid-web-assets.json").read_text(encoding="utf-8"))["assets"]}

    class Handler(http.server.SimpleHTTPRequestHandler):
        def guess_type(self, path: str | os.PathLike[str]) -> str:
            return types.get(Path(path).relative_to(site).as_posix()) or super().guess_type(path)

        def log_message(self, *_: object) -> None:
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(site)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}"


def dataset() -> ad.AnnData:
    """Counts of 300 cells in three groups, each group with genes of its own."""
    cells, genes = 300, 30
    rng = np.random.default_rng(7)
    group = np.arange(cells) % 3
    return ad.AnnData(
        rng.poisson(1 + 6 * (np.arange(genes)[None, :] % 3 == group[:, None])).astype(np.float32),
        obs=pd.DataFrame({"group": pd.Categorical([f"g{each}" for each in group])}, index=[f"c{at}" for at in range(cells)]),
        var=pd.DataFrame(index=[f"gene{at}" for at in range(genes)]),
        obsm={"X_umap": (rng.normal(size=(cells, 2)) + 5 * group[:, None]).astype(np.float32)},
    )


def done(what: str, right: bool, answer: object) -> None:
    """Say that ``what`` was done, or end with what came instead."""
    if not right:
        raise RuntimeError(f"{what}: {answer}")
    print(f"done: {what}", flush=True)


def from_a_script(adata: ad.AnnData, site: str, folder: Path) -> None:
    """A viewer opened from a script: read, compute, analyse, draw, push a column, and take the session back."""
    viewer = jupyter.AnnDataViewer(adata, port=0, auto_open=False, web_source_url=site, web_cache_dir=str(folder / "web"))
    try:
        print(json.dumps({"open": viewer.viewer_url}), flush=True)

        def act(action: str, **params: Any) -> Any:
            return viewer.act(action, **params).result(PATIENCE)

        summary = act("dataset.summary", when_open=True)
        done("a script's viewer opens", summary["cells"]["total"] == adata.n_obs, summary)
        act("compute.qc-metrics")
        ran = act("analysis.run", analysis="markers")
        done("a script computes and analyses", ran["rows"] > 0, ran)
        act("figure.export", save_to=folder / "figure.svg")
        done("a script saves a figure", (folder / "figure.svg").stat().st_size > 0, "an empty file")
        halves = pd.Series(pd.Categorical.from_codes(np.arange(adata.n_obs) % 2, ["low", "high"]), index=adata.obs_names)
        viewer.push(halves, key="Halves").result(PATIENCE)
        back = adata.copy()
        viewer.apply_session_to_anndata(back, viewer.request_session(), dry_run=False)
        done("a script takes the session back", {"total_counts", "Halves"} <= set(back.obs), list(back.obs))
    finally:
        viewer.stop()


def from_an_agent(adata: ad.AnnData, site: str, folder: Path) -> None:
    """An agent's app at work through ``cellucid mcp --headless``: open a file, compute, analyse, save a figure."""
    study = folder / "study"
    study.mkdir()
    adata.write_h5ad(study / "cells.h5ad")
    server = subprocess.Popen(
        [sys.executable, "-m", "cellucid", "mcp", "--headless", "--folder", str(study), "--port", "0", "--web-source-url", site, "--web-cache-dir", str(folder / "web")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
        env={**os.environ, "CELLUCID_AGENTS_DIR": str(folder / "agents"), "CLAUDE_PROJECT_DIR": str(study)},
    )
    assert server.stdin is not None and server.stdout is not None
    fence = threading.Timer(4 * PATIENCE, server.kill)
    fence.start()
    asked = 0

    def send(message: dict[str, Any]) -> None:
        server.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        server.stdin.flush()

    def ask(method: str, params: dict[str, Any]) -> dict[str, Any]:
        nonlocal asked
        asked += 1
        send({"id": asked, "method": method, "params": params})
        for line in server.stdout:
            message = json.loads(line)
            if message.get("id") == asked and "method" not in message:
                if "result" not in message:
                    raise RuntimeError(f"{method}: {message}")
                return message["result"]
        raise RuntimeError(f"cellucid mcp ended before it answered {method} {params}")

    def call(tool: str, **arguments: Any) -> str:
        result = ask("tools/call", {"name": tool, "arguments": arguments})
        text = "\n".join(block["text"] for block in result["content"] if block["type"] == "text")
        if result.get("isError"):
            raise RuntimeError(f"{tool}: {text}")
        return text

    try:
        ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "claude-code", "version": "1"}})
        send({"method": "notifications/initialized"})
        opened = call("cellucid_open", path="cells.h5ad")
        done("an agent opens a file", f'"total":{adata.n_obs}' in opened, opened)
        names = {tool["name"] for tool in ask("tools/list", {})["tools"]}
        done("an agent is told its tools", {"cellucid_open", "cellucid_find_tools", "cellucid_call"} <= names, names)
        call("compute_qc_metrics")
        ran = call("analysis_run", analysis="markers")
        done("an agent computes and analyses", '"total_rows":' in ran, ran)
        call("figure_export", format="svg")
        figures = list(study.glob("*/*.svg"))
        done("an agent saves a figure", len(figures) == 1 and figures[0].stat().st_size > 0, figures)
        server.stdin.close()
        done("cellucid mcp ends with its app", server.wait(PATIENCE) == 0, f"exit {server.returncode}")
    finally:
        fence.cancel()
        server.kill()


def main() -> int:
    adata = dataset()
    failed = 0
    with tempfile.TemporaryDirectory() as made:
        site = served(Path(sys.argv[1]).resolve())
        for walk in (from_a_script, from_an_agent):
            folder = Path(made) / walk.__name__
            folder.mkdir()
            try:
                walk(adata, site, folder)
            except Exception as error:
                failed = 1
                print(f"not done: {type(error).__name__}: {error}", flush=True)
    return failed


if __name__ == "__main__":
    sys.exit(main())
