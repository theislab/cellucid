#!/usr/bin/env python3
"""
What a night of the web app's tests asks, or a run by hand in its shape
(`.github/workflows/test.yml`, the job `kind`), as the line a step gives as its
output:

    python3 scripts/what-a-night-asks.py COMMIT >> "$GITHUB_OUTPUT"

- `run=nothing`: a night of exactly this commit has ended, or a run by hand, and
  every part of it said green or red. Asking again would tell nothing new: what
  it left red stays red until a newer commit or a newer answer. Every other job
  is then skipped. A run by hand never is: whoever starts it wants its answer.
- `run=night`: a push's run of exactly this commit has ended so. The night does
  not ask the same of the same commit again: a red part there is the push's to
  say, and is not red twice.
- `run=night-and-push`: no such run. It still goes on, a newer push ended it, a
  part of it gave no answer (it ran out of time, or GitHub gave it no machine or
  lost it), or there was no push; or GitHub does not say. The night then asks
  what a push asks too.

Why, in a sentence, goes to the run's summary. It reads GitHub through `gh` and
never fails: a night that asks too much is late, one that asks too little is
wrong. Sunday's night does not ask here: it always runs the whole matrix.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from github_runs import GitHubUnread, ask  # noqa: E402

# What starts a run that asks at least what a night does.
NIGHTS = ("schedule", "workflow_dispatch")


def said(job):
    """Whether the part said green or red. One whose machine GitHub lost, or never gave, is called a failure, and no step of it failed."""
    return job["conclusion"] == "success" or (job["conclusion"] == "failure" and any(step["conclusion"] == "failure" for step in job["steps"]))


def answered(run):
    """Whether every part of `run` has said green or red. One in which the first job alone ran asked nothing."""
    if run["status"] != "completed" or run["conclusion"] not in ("success", "failure"):
        return False
    # The filter asks for each part's last attempt: a part run again answers for itself.
    parts, page = [], 1
    while True:
        listed = ask(f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100&page={page}")
        parts += listed["jobs"]
        if len(parts) >= listed["total_count"] or not listed["jobs"]:
            break
        page += 1
    asked = [part for part in parts if part["conclusion"] != "skipped"]
    return len(asked) > 1 and all(map(said, asked))


def what_a_night_asks(commit, by_hand):
    """(the kind of run, why)."""
    short = commit[:9]
    try:
        runs = ask(f"actions/workflows/test.yml/runs?head_sha={commit}&per_page=100")["workflow_runs"]
        night, push = (next((run for run in runs if run["event"] in events and answered(run)), None) for events in (() if by_hand else NIGHTS, ("push",)))
    except (GitHubUnread, ValueError, KeyError) as error:
        return "night-and-push", f"GitHub does not say what of {short} was answered ({error}), so this run asks what a push asks too"
    if night is not None:
        ended = "passed" if night["conclusion"] == "success" else "was red, and stays so until a newer commit or a run by hand"
        return "nothing", f"Nothing new since {night['created_at'][:10]}: this commit, {short}, was asked in run {night['id']}, which {ended}"
    if push is not None:
        return "night", f"The push of {short} was answered by run {push['id']}, so this run leaves that out"
    return "night-and-push", f"No push's run of {short} has answered in every part, so this run asks what a push asks too"


def main():
    (commit,) = sys.argv[1:]
    run, why = what_a_night_asks(commit, os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch")
    print(f"run={run}")
    why = f"{' '.join(why.split())}."
    print(why, file=sys.stderr)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf-8") as page:
            page.write(f"{why}\n")


if __name__ == "__main__":
    main()
