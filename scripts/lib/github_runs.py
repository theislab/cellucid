"""
What the newest runs of the tests left on GitHub, the web app's or those of a
package whose runs leave the same (`REPOSITORIES`), for the scripts that read it
before a push (`scripts/list-unstable-tests.py`) and for the parts of the next
run (`scripts/measure-browser-specs.py`). Through `gh`, signed in, reading only.

A run leaves one artifact, `whole-run-tests`: its joined record
(`scripts/report-second-tries.mjs --whole-run`).
"""

import functools
import itertools
import json
import subprocess
import tempfile
import time
from pathlib import Path

REPOSITORY = "theislab/cellucid"
# The repositories whose runs leave a joined record, by the name one asks for them by, and the workflow that leaves it.
REPOSITORIES = {"cellucid": REPOSITORY, "cellucid-python": "theislab/cellucid-python", "cellucid-r": "theislab/cellucid-r"}
WORKFLOWS = {REPOSITORY: "test.yml", "theislab/cellucid-python": "test.yml", "theislab/cellucid-r": "R-CMD-check.yaml"}
# The artifact that holds a run's joined record, and the file in it.
ARTIFACT = "whole-run-tests"
# A week of nights holds Sunday's, which alone runs the whole matrix (`.github/workflows/test.yml`).
NIGHTS_OF_A_WEEK = 7
# GitHub answers 502 to some questions for minutes at a time: how long to wait before each time it is asked again.
WAITS_S = (2, 5, 10, 20)
# What asking again does not change.
FINAL = ("HTTP 401", "HTTP 403", "HTTP 404", "gh auth login")


class GitHubUnread(Exception):
    """GitHub gave no answer, and why."""


def gh(*arguments):
    for wait in (*WAITS_S, None):
        try:
            answer = subprocess.run(["gh", *arguments], capture_output=True, encoding="utf-8")
        except OSError as error:
            raise GitHubUnread(f"gh does not start: {error}") from error
        if answer.returncode == 0:
            return answer.stdout
        said = answer.stderr.strip()
        if wait is None or any(final in said for final in FINAL):
            raise GitHubUnread(said or f"gh ended with {answer.returncode}")
        time.sleep(wait)


def ask(route, repository=REPOSITORY):
    return json.loads(gh("api", f"repos/{repository}/{route}"))


def finished_runs(event=None, repository=REPOSITORY):
    """The newest runs of the tests that ran to their end, the newest first: a run that a newer push ended says nothing."""
    listed = ask(f"actions/workflows/{WORKFLOWS[repository]}/runs?status=completed&per_page=100" + (f"&event={event}" if event else ""), repository)
    return [run for run in listed["workflow_runs"] if run["conclusion"] in ("success", "failure")]


@functools.cache
def asked_nothing(run_id, repository=REPOSITORY):
    """Whether only the first job of the night `run_id` ran, for a night of its commit had ended (`scripts/what-a-night-asks.py`). GitHub
    calls that a success, and it is no answer. A short page is enough: such a night has a dozen parts, and any other more that ran."""
    jobs = ask(f"actions/runs/{run_id}/jobs?per_page=30", repository)["jobs"]
    return sum(job["conclusion"] != "skipped" for job in jobs) <= 1


def newest(repository=REPOSITORY, **events):
    """The newest runs, the newest first: of each event as many as is said (`schedule=7`), of any event under `any`; a run once. A
    night that asked nothing is passed over."""
    chosen = {}
    for event, number in events.items():
        runs = (run for run in finished_runs(None if event == "any" else event, repository)
                if run["event"] != "schedule" or not asked_nothing(run["id"], repository))
        chosen.update({run["id"]: run for run in itertools.islice(runs, number)})
    return sorted(chosen.values(), key=lambda run: run["created_at"], reverse=True)


def record_of(run_id, repository=REPOSITORY):
    """Run `run_id`'s joined record, or None when it left none or it has expired."""
    artifacts = ask(f"actions/runs/{run_id}/artifacts?name={ARTIFACT}", repository)["artifacts"]
    if all(artifact["expired"] for artifact in artifacts):
        return None
    with tempfile.TemporaryDirectory(prefix="cellucid-run-") as folder:
        gh("run", "download", str(run_id), "--repo", repository, "--name", ARTIFACT, "--dir", folder)
        return json.loads((Path(folder) / f"{ARTIFACT}.json").read_text(encoding="utf-8"))
