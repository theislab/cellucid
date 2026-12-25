#!/usr/bin/env python3
"""
How long each browser spec file takes on each of GitHub's machines, for
`scripts/browser-spec-seconds.json`: the bounded runner deals the spec files
out to its parts by it (`scripts/lib/browser-parts.mjs`).

    python3 scripts/measure-browser-specs.py

It reads what the nights of a week, as many runs by hand (each a night, or the
whole matrix) and the newest five pushes left (the artifact `whole-run-tests`,
`scripts/report-second-tries.mjs --whole-run`), in which each part says how long
its spec files took. One of those nights is Sunday's, which ran the whole
matrix; what a push is asked, the other nights leave out. A file's seconds are
the median over the runs, for one hosted machine may be half as fast as the
next, of those that ran as many tests of it as the newest one did: a file that
grew takes what it takes now. A file no run measured keeps the seconds it has,
and one that is gone from the tree leaves the list.

It takes a few seconds, and nothing fails while the list is old: a spec that is
not in it weighs the median, so its part may be longer than the others and no
test is lost. Where GitHub does not answer, or no run has left a measure, it
says so, changes nothing and exits 1.

It asks GitHub through `gh` (signed in, reading only) and needs nothing else.
"""

import json
import re
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from github_runs import NIGHTS_OF_A_WEEK, GitHubUnread, newest, record_of  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SECONDS = ROOT / "scripts" / "browser-spec-seconds.json"
SPECS = ROOT / "tests" / "browser"
PUSHES = 5

# Each machine's columns, in the order the file writes them. The last holds the specs that run against the real Python and R
# packages, most of whose tests are skipped without them.
CELLS = [f"{system} {engine}" for system in ("Linux", "macOS", "Windows") for engine in ("chromium", "firefox", "webkit")
         if (system, engine) != ("Windows", "webkit")] + ["Linux chromium packages"]
# By its name (the job's, in the workflow): a part that runs the specs with the packages, and one that runs some specs otherwise
# than the parts that are dealt by these seconds do.
WITH_PACKAGES, OTHERWISE = re.compile(r"viewer against .*\(specs "), re.compile(r"viewer against|smoke specs")


def measures_of(record):
    """`{(spec, cell): (seconds, tests)}` of one run."""
    found = {}
    for part in record.get("took", []):
        name = part["part"] or ""
        packages = WITH_PACKAGES.search(name) is not None
        if OTHERWISE.search(name) and not packages:
            continue
        engine, system = part["where"].split(", ")
        for spec, took in part["files"].items():
            found[spec, f"{system} {engine}" + (" packages" if packages else "")] = took["seconds"], took["tests"]
    return found


def seconds_of(measures, had):
    """The seconds to write for one spec in one cell, of the runs' measures of it, the newest first, and those it had."""
    if not measures:
        return had
    return round(statistics.median(seconds for seconds, tests in measures if tests == measures[0][1]))


def main():
    try:
        records = [record_of(run["id"]) for run in newest(schedule=NIGHTS_OF_A_WEEK, workflow_dispatch=NIGHTS_OF_A_WEEK, push=PUSHES)]
    except GitHubUnread as error:
        print(f"{SECONDS.name} stays as it is: {error}", file=sys.stderr)
        return 1
    measured = [measures_of(record) for record in records if record is not None]
    specs = sorted(path.relative_to(ROOT).as_posix() for path in SPECS.glob("*.spec.mjs"))
    if not any((spec, cell) in run for run in measured for spec in specs for cell in CELLS):
        print(f"{SECONDS.name} stays as it is: no run has left how long the specs took.", file=sys.stderr)
        return 1

    before = json.loads(SECONDS.read_text(encoding="utf-8"))
    rows = {}
    for spec in specs:
        had = dict(zip(before["cells"], before["seconds"].get(spec, [])))
        row = [seconds_of([run[spec, cell] for run in measured if (spec, cell) in run], had.get(cell)) for cell in CELLS]
        if any(value is not None for value in row):
            rows[spec] = row

    # A spec a line, so a refresh shows what each takes now beside what it took.
    lines = ",\n".join(f"    {json.dumps(spec)}: {json.dumps(row)}" for spec, row in rows.items())
    SECONDS.write_text(f'{{\n  "cells": {json.dumps(CELLS)},\n  "seconds": {{\n{lines}\n  }}\n}}\n', encoding="utf-8")
    changed = sum(before["seconds"].get(spec) != row for spec, row in rows.items())
    print(f"{SECONDS.name}: {len(measured)} run{'s' * (len(measured) != 1)} read, {changed} of {len(rows)} specs changed; "
          f"{len(specs) - len(rows)} of the tree not measured yet.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
