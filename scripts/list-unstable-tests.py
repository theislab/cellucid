#!/usr/bin/env python3
"""
The unstable tests of the newest runs of the web app's tests on GitHub: one
table over the runs, the test seen last first. It is the list to work off
before the next push. A test that failed and then passed alone kept its run
green (`scripts/lib/second-tries.mjs`), and many such failures are a defect of
the app that only a slow moment shows.

    python3 scripts/list-unstable-tests.py [--runs 20] [--json [FILE]] [--repository cellucid-python]

It reads the web app's runs, or those of the Python package or the R package
(`--repository cellucid-r`), whose suites try again by the same rule and leave
the same record.

First come those to **treat as red**, told for each engine and system apart:

- a test that was red in the newest run its file ran in. Until it is mended the
  next push meets it again, and spends a run on what is known;
- a test that failed first in 3 of the last 5 runs its file ran in, whatever
  came after. One that needs the test before it fails in every batch and passes
  alone in every run, so it would be unstable for ever and never red.

Last come the tests that passed **near their limit**: in the newest run of their
file they took more than two thirds of the time they have. Nothing failed, and
one slower machine makes them red: they are to be made shorter. The web app's
runs alone say so; the packages' keep no test's time.

It asks GitHub through `gh` (signed in, reading only) for the newest finished
runs of the tests and for the joined record each left
(`node scripts/report-second-tries.mjs --whole-run`), and always for the nights
of a week, for what only a night asks, or only Sunday's (every spec on macOS and
Windows), is otherwise lost behind a few days of pushes. A run that a newer push ended is
passed over. One whose record has expired, or whose last job left none, is
counted in the last line. A test that was only ever red, and is so no more, is not
listed. It exits 0 whatever it finds, and 1 when GitHub could not be read.

`--json` prints the rows of the unstable tests as JSON instead, `--json FILE`
writes them to FILE beside the text (an empty list when nothing was found). In a row, `treatAsRed`
holds an entry for each place the test is to be treated as red in: `where`,
`failed` of `runs`, `red` (whether it was red in the newest of them), and
`commit`, that of the newest run it failed in there.

It needs Python and `gh` and nothing else, so it runs where neither Node nor
the repository's dependencies are installed.
"""

import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from github_runs import NIGHTS_OF_A_WEEK, REPOSITORIES, GitHubUnread, gh, newest, record_of  # noqa: E402

# A test is to be treated as red when it was red in the newest run of its file in one place, or failed first in TREAT_AS_RED of the last LAST_RUNS.
TREAT_AS_RED, LAST_RUNS = 3, 5


def jobs_of(run_id, repository):
    """The address of each job of run `run_id`, by its name."""
    pages = json.loads(gh("api", "--paginate", "--slurp", f"repos/{repository}/actions/runs/{run_id}/jobs?per_page=100"))
    return {job["name"]: job["html_url"] for page in pages for job in page["jobs"]}


def near_of(record):
    """The tests that passed near their limit in the run that left `record`; one that says nothing of it names none."""
    return record.get("near", [])


def read_run(run, repository):
    record = record_of(run["id"], repository)
    return {"seen": run["created_at"], "url": run["html_url"], "commit": run["head_sha"], "record": record,
            "jobs": jobs_of(run["id"], repository) if record is not None and (record["tests"] or near_of(record)) else {}}


def key_of(test):
    """What a test is told by over runs: never its line, which an edit moves."""
    return test["file"], test["spec"], test["title"]


def failed_first(run):
    """{test: {the place it failed first in: whether it was red there}}, of one run."""
    places = {}
    for test in run["record"]["tests"]:
        there = places.setdefault(key_of(test), {})
        for one in test["met"]:
            there[one["where"]] = there.get(one["where"], False) or test["outcome"] == "red"
    return places


def treat_as_red(key, places, recorded, failures):
    """The places among `places` where the test `key` was red in the newest run of its file, or failed first in most of the last ones."""
    file, spec, _ = key
    found = []
    for where in places:
        last = [(run, failed.get(key, {}).get(where)) for run, failed in zip(recorded, failures)
                if where in failed.get(key, {}) or (spec or file) in run["record"]["ran"].get(where, ())][:LAST_RUNS]
        commits = [run["commit"] for run, red in last if red is not None]
        red = last[0][1] is True
        if red or len(commits) >= TREAT_AS_RED:
            found.append({"where": where, "failed": len(commits), "runs": len(last), "red": red, "commit": commits[0]})
    return found


def over_runs(runs):
    """One row for each unstable test of `runs` (newest first), and each still red: those to treat as red, then the others, the one seen last first."""
    recorded = [run for run in runs if run["record"] is not None]
    rows = {}
    for run in recorded:
        for test in run["record"]["tests"]:
            key = key_of(test)
            row = rows.setdefault(key, {
                "file": test["file"], "line": test["line"], "spec": test["spec"], "title": test["title"], "treatAsRed": [], "where": [],
                "runs": 0, "times": 0, "red": 0,
                "lastSeen": run["seen"], "error": test["error"], "link": run["jobs"].get(test["met"][0]["part"], run["url"]),
            })
            if test["outcome"] == "red":
                row["red"] += 1
            else:
                row["runs"] += 1
                row["times"] += len(test["met"])
            row["where"] += [where for where in dict.fromkeys(one["where"] for one in test["met"]) if where not in row["where"]]
    failures = [failed_first(run) for run in recorded]
    for key, row in rows.items():
        row["treatAsRed"] = treat_as_red(key, row["where"], recorded, failures)
    return sorted((row for row in rows.values() if row["runs"] or row["treatAsRed"]), key=lambda row: not row["treatAsRed"])


def near_their_limit(recorded):
    """The tests that passed near their limit in the newest of the runs (newest first) their file ran in, for each place apart, the nearest first."""
    found, answered = [], set()
    for run in recorded:
        ran = {(file, where) for where, files in run["record"]["ran"].items() for file in files}
        found += [{**test, "link": run["jobs"].get(test["part"], run["url"])} for test in near_of(run["record"])
                  if (test["spec"] or test["file"], test["where"]) not in answered]
        answered |= ran
    return sorted(found, key=lambda test: test["seconds"] / test["limit"], reverse=True)


def count(number, noun):
    return f"{number} {noun}{'' if number == 1 else 's'}"


def place_of(test):
    return test["file"] if test["line"] is None else f"{test['file']}:{test['line']}"


def table_of(heads, rows):
    return "\n".join("| " + " | ".join(" ".join(cell.split()).replace("|", "\\|") for cell in cells) + " |" for cells in [heads, ["---"] * len(heads), *rows])


def table(rows, recorded):
    written = []

    def there(one):
        return "red in its newest run" if one["red"] else f"failed first in {one['failed']} of its last {one['runs']} runs"
    for row in rows:
        often = "; ".join([f"in {row['runs']} of {count(recorded, 'run')}, {count(row['times'], 'time')}"] * (row["runs"] > 0)
                          + [f"red in {row['red']}"] * (row["red"] > 0))
        held = {one["where"]: f" ({there(one)})" for one in row["treatAsRed"]}
        where = "; ".join(where + held.get(where, "") for where in row["where"])
        written.append([row["lastSeen"][:16].replace("T", " "), f"{place_of(row)} {row['title']}", where, often, row["error"], row["link"]])
    return table_of(["Last seen", "Test", "Where", "Unstable", "First error", "Link"], written)


def describe(rows, runs):
    """The tables and the last line, which counts what was unstable."""
    read = [run for run in runs if run["record"] is not None]
    recorded, near = len(read), near_their_limit(read)
    as_red = [row for row in rows if row["treatAsRed"]]
    others = rows[len(as_red):]
    said = []
    if as_red:
        said += [f"Treat as red: {count(len(as_red), 'test')}. The next push meets them again: mend them before it.", table(as_red, recorded)]
    if others:
        said += [f"Unstable: {count(len(others), 'test')}.", table(others, recorded)]
    if near:
        said += [f"Near their limit: {count(len(near), 'test')}. Each passed, and took more than two thirds of the time it has: make it shorter before a slower machine ends it.",
                 table_of(["Test", "Where", "Took", "Link"], [[f"{place_of(test)} {test['title']}", test["where"], f"{test['seconds']} of {test['limit']} s", test["link"]] for test in near])]
    without = len(runs) - recorded
    unstable = sum(row["runs"] > 0 for row in rows)
    said.append(f"{count(unstable, 'unstable test') if unstable else 'No unstable test'} in {count(recorded, 'run')}."
                + (f" {count(without, 'more run')} left no record." if without else ""))
    return "\n\n".join(said)


def main():
    parser = argparse.ArgumentParser(description="The unstable tests of the newest runs on GitHub: those to treat as red, then the one seen last first.")
    parser.add_argument("--runs", type=int, default=20, choices=range(1, 101), metavar="1..100", help="how many finished runs to read (20), the nights of a week beside them")
    parser.add_argument("--json", nargs="?", const="-", metavar="FILE", help="the rows as JSON, or the text and the rows in FILE")
    parser.add_argument("--repository", choices=REPOSITORIES, default="cellucid", help="whose runs (cellucid)")
    options = parser.parse_args()
    repository = REPOSITORIES[options.repository]
    try:
        with ThreadPoolExecutor(8) as pool:
            runs = list(pool.map(lambda run: read_run(run, repository), newest(repository, any=options.runs, schedule=NIGHTS_OF_A_WEEK)))
    except (GitHubUnread, OSError, ValueError, KeyError) as error:
        print(f"The unstable tests of the newest runs could not be read: {error}", file=sys.stderr)
        return 1
    rows = over_runs(runs)
    written = json.dumps(rows, indent=2)
    if options.json not in (None, "-"):
        Path(options.json).write_text(f"{written}\n", encoding="utf-8")
    print(written if options.json == "-" else describe(rows, runs))
    return 0


if __name__ == "__main__":
    sys.exit(main())
