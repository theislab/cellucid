#!/usr/bin/env python3
"""
The contract test files that cost many processor seconds: a list to look at
before a push, not a limit. Every `npm test` pays each file's price, on
GitHub's machines with three or four processors, and nothing else shows it: a
new file of a minute passes like one of a second.

    python3 scripts/list-heavy-contract-tests.py                 # the test files that differ from origin/main
    python3 scripts/list-heavy-contract-tests.py --all           # every one (an hour of processor time and more)
    python3 scripts/list-heavy-contract-tests.py FILE [FILE ...] # these

The files that differ are the changed and new `tests/*.test.mjs`, and those
that import a module of `tests/` that changed or is new. Each file runs alone
in a process, as `npm test` runs one that asks for its own, and what the system
says that process and all it started took is its price: the seconds the runner
names at the end of a run are of files beside one another, waiting for a
processor included. A price still varies by about a third with what else the
machine runs.

It names every file over 20 processor seconds (`--over N`), the dearest first,
and says of a file that failed that it did. It exits 0 whatever it finds. It
needs Python and Node, on Linux or macOS.
"""

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TESTS = ROOT / "tests"
GUARD = (ROOT / "scripts" / "network-guard-preload.mjs").as_uri()
OVER = 20
# Processors kept for each file: many start threads of their own.
PROCESSORS_A_FILE = 4
IMPORT = re.compile(r"""(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]""")


def git(*arguments):
    return subprocess.run(["git", "-C", str(ROOT), *arguments], check=True, capture_output=True, encoding="utf-8").stdout.split("\0")


def every_file():
    return sorted(TESTS.glob("*.test.mjs"))


def files_that_differ(since):
    """The test files that differ from `since`, and those that import a module of `tests/` that does."""
    named = [*git("diff", "-z", "--name-only", since, "--", "tests"), *git("ls-files", "-z", "--others", "--exclude-standard", "--", "tests")]
    changed = {(ROOT / name).resolve() for name in named if name.endswith(".mjs")}
    return [file for file in every_file()
            if file in changed or any((TESTS / name).resolve() in changed for name in IMPORT.findall(file.read_text(encoding="utf-8")))]


def price(file, scratch, compiled):
    """The processor seconds `file` takes alone in a process, with every process it starts; and whether it passed."""
    folder = Path(tempfile.mkdtemp(dir=scratch))
    environment = {"NODE_COMPILE_CACHE": compiled, **os.environ, "TMPDIR": str(folder)}
    child = subprocess.Popen(["node", "--import", GUARD, "--test-reporter=tap", str(file)], cwd=ROOT, env=environment,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    _, status, used = os.wait4(child.pid, 0)
    child.returncode = os.waitstatus_to_exitcode(status)
    shutil.rmtree(folder, ignore_errors=True)
    return used.ru_utime + used.ru_stime, child.returncode == 0


def processors():
    """The processors this process may use."""
    return len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*", type=Path, metavar="FILE", help="test files (default: those that differ from --since)")
    parser.add_argument("--all", action="store_true", help="every contract test file")
    parser.add_argument("--since", default="origin/main", help="the commit the tree is compared with (default: origin/main)")
    parser.add_argument("--over", type=float, default=OVER, metavar="N", help=f"name the files over N processor seconds (default: {OVER})")
    options = parser.parse_args()
    files = every_file() if options.all else [file.resolve() for file in options.files] or files_that_differ(options.since)
    if not files:
        print(f"No contract test file differs from {options.since}.")
        return
    missing = [str(file) for file in files if not file.is_file()]
    if missing:
        raise SystemExit(f"No such file: {', '.join(missing)}")

    done, said = 0, threading.Lock()

    def measured(file):
        nonlocal done
        seconds, passed = price(file, scratch, compiled)
        with said:
            done += 1
            print(f"{done}/{len(files)} {file.name}: {seconds:.1f}", file=sys.stderr)
        return seconds, passed, file

    with tempfile.TemporaryDirectory(prefix="cellucid-heavy-") as scratch:
        compiled = str(Path(scratch) / "compiled")
        with ThreadPoolExecutor(max(1, processors() // PROCESSORS_A_FILE)) as pool:
            prices = sorted(pool.map(measured, files), reverse=True)
    heavy = [row for row in prices if row[0] > options.over]
    for seconds, passed, file in prices:
        if seconds > options.over or not passed:
            print(f"{seconds:8.1f}  {file.relative_to(ROOT).as_posix() if file.is_relative_to(ROOT) else file}{'' if passed else '  (it failed)'}")
    print(f"{len(heavy)} of {len(files)} contract test files took more than {options.over:g} processor seconds, of {sum(row[0] for row in prices):.0f} together.")


if __name__ == "__main__":
    main()
