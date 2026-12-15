#!/usr/bin/env python
"""Build the `pairtools sample` oracle for the sample the .pairs importer draws (SPECS §3.7).

Run with the interpreter ``fixtures:pairstats`` uses — pairtools 1.1.2 under
Python 3.12 or older, since it imports the ``pipes`` module 3.13 removed::

    uv venv -p 3.12 .venv-pairtools && uv pip install -p .venv-pairtools pairtools==1.1.2 h5py
    METACOOLER_PYTHON=.venv-pairtools/bin/python npm run fixtures:pairsample

Writes ``test/golden/pairs_sample/``, which ``test/unit/pairs-sample.test.ts``
holds ``src/pairs/sample.ts`` and the import's sample to. Committed, so the test
runs on every push with nothing to build; this script is how the files were
made, and how to make them again.

- ``random.json``: what CPython's ``random.random()`` returns after
  ``random.seed(seed)``, for seeds of one 32-bit word and of two, at the first
  draws and across the points where MT19937 regenerates its 624 words — the
  generator ``pairtools sample`` draws with, on its own, so a fault in the port
  is named as the generator's rather than as a record kept wrongly.
- For each case, ``<case>.ids``: the read ids of the records ``pairtools sample
  FRACTION --seed SEED`` keeps of the pairs-stats fixture
  (``test/golden/pairs_stats/sample.pairs.gz``, every pair type pairtools writes,
  the unmapped and a sequence the header does not declare among them), one a
  line in the order it writes them; and ``<case>.stats``, what ``pairtools
  stats`` writes for the file it wrote.

The cases are the app's default seed at 10 %, a share typed as a percentage
(5.58 %, which is the fraction ``0.0558``, not ``5.58 / 100``) with a seed of 0,
and a seed past 2³², which ``random.seed`` splits into two words; and about a
number of records, 3,000, which the app draws as the share that number is of
the fixture's records to four significant digits — worked out here as Python
would, and written with the records it was counted against to
``counts.json``.
"""

from __future__ import annotations

import gzip
import json
import random
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "test" / "golden" / "pairs_stats" / "sample.pairs.gz"
OUT = ROOT / "test" / "golden" / "pairs_sample"

CASES = [
    ("0.1", 1),
    ("0.0558", 0),
    ("0.025", 4294967301),
]

#: About a number of records, and the seed: drawn at that number over the
#: fixture's records, to four significant digits.
COUNTS = [(3000, 1)]

SEEDS = [0, 1, 42, 4294967295, 4294967296, 4294967301, 9007199254740991]
AT = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 311, 312, 313, 623, 624, 625, 1247, 1248, 99_999]


def case_name(fraction: str, seed: int) -> str:
    return f"{fraction}-seed{seed}"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    pairtools = str(Path(sys.executable).with_name("pairtools"))

    draws = {}
    for seed in SEEDS:
        rng = random.Random(seed)
        values = [rng.random() for _ in range(max(AT) + 1)]
        draws[str(seed)] = {str(at): values[at] for at in AT}
    (OUT / "random.json").write_text(json.dumps({"seeds": draws}, indent=1) + "\n")

    body = 0
    with gzip.open(FIXTURE, "rt") as fixture:
        for line in fixture:
            if not line.startswith("#"):
                body += 1

    counts = {}
    for records, seed in COUNTS:
        fraction = f"{records / body:.4g}"
        counts[str(records)] = {"seed": seed, "records": body, "fraction": fraction}
        CASES.append((fraction, seed))
    (OUT / "counts.json").write_text(json.dumps(counts, indent=1) + "\n")

    with tempfile.TemporaryDirectory() as scratch:
        for fraction, seed in CASES:
            name = case_name(fraction, seed)
            sampled = Path(scratch) / f"{name}.pairs"
            subprocess.run(
                [pairtools, "sample", fraction, str(FIXTURE), "--seed", str(seed), "-o", str(sampled)],
                check=True,
            )
            ids = [
                line.split("\t", 1)[0]
                for line in sampled.read_text().splitlines()
                if line != "" and not line.startswith("#")
            ]
            (OUT / f"{name}.ids").write_text("\n".join(ids) + "\n")
            subprocess.run([pairtools, "stats", str(sampled), "-o", str(OUT / f"{name}.stats")], check=True)
            print(f"{name}: kept {len(ids)} of {body} records")

    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
