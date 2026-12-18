#!/usr/bin/env python
"""Build the oracle the list of a sequence's edits is held to (SPECS §8.8).

The 1D browser saves the edit of a reference's letters as a VCF against the
file it was opened from (``src/ui/sequenceExport.ts``'s ``editsVcf``), built
from the edit's folded parts (``src/genome/sequenceEdit.ts``'s ``changesOf``).
The reference implementation of what such a list means is ``bcftools
consensus``: the file, with every record put in, is the edited sequence. This
script writes a small reference and a set of lists of edits — every shape the
writer makes, at a sequence's start and end, in soft-masked and ``N`` stretches,
two records one base apart — and has bcftools put each list into the reference.

Run with any Python that has pysam, which carries bcftools, bgzip and tabix::

    uv pip install pysam==0.24.1        # or: pip install pysam
    npm run fixtures:sequence-edits

Writes ``test/golden/sequence_edits/edits.json``, committed, which
``test/unit/sequence-edits-golden.test.ts`` holds the app to, twice: each
list's records typed in as the reader's steps must read as bcftools'
consensus, and the app's own list of that edit must be the records it was
given. So every record here is written as the app writes one — upper case, cut
to where it differs, an insertion or a deletion padded with the base before it
(at a sequence's start, the base after), and never padded with a base the
indel's own last base repeats, which the app would cut and move a base to the
left — and the script refuses one that is not.

bcftools writes ``ALT`` in lower case where the reference's base at ``POS`` is
lower case, keeping a soft-masked stretch soft-masked; the app types bases in
upper case. The test compares the two without case, and the case of every base
the edit did not touch is compared exactly.
"""

from __future__ import annotations

import json
import random
import tempfile
from pathlib import Path

import pysam
import pysam.bcftools as bcftools
import pysam.version

OUT = Path(__file__).resolve().parent.parent / "test" / "golden" / "sequence_edits" / "edits.json"


def reference() -> dict[str, str]:
    """Three sequences: one with a soft-masked stretch and a run of N, two plain."""
    rng = random.Random(20261217)
    letters = lambda n: "".join(rng.choice("ACGT") for _ in range(n))  # noqa: E731
    a = list(letters(120))
    for i in range(40, 60):
        a[i] = a[i].lower()
    for i in range(80, 85):
        a[i] = "N"
    return {"chrA": "".join(a), "chrB": letters(60), "chrC": letters(30)}


def canonical(seqs: dict[str, str], chrom: str, pos: int, ref: str, alt: str) -> None:
    """Refuse a record the app would write otherwise: see the module's docstring."""
    seq = seqs[chrom]
    assert ref == ref.upper() and alt == alt.upper(), (chrom, pos, "upper case")
    assert seq[pos - 1 : pos - 1 + len(ref)].upper() == ref, (chrom, pos, "REF is not the reference")
    if len(ref) == len(alt):
        assert ref[0] != alt[0] and ref[-1] != alt[-1], (chrom, pos, "a substitution cut to where it differs")
        return
    # At a sequence's start an indel is padded with the base after it, and
    # either reading of a one-base REF there is the same record.
    if pos == 1 and len(ref) == 1 and alt.endswith(ref):
        return
    if pos == 1 and len(alt) == 1 and ref.endswith(alt):
        return
    if alt.startswith(ref) and len(ref) == 1:  # an insertion, padded before
        assert alt[-1] != ref, (chrom, pos, "an insertion ending in its padding base moves left")
        return
    if ref.startswith(alt) and len(alt) == 1:  # a deletion, padded before
        assert ref[-1] != alt, (chrom, pos, "a deletion ending in its padding base moves left")
        return
    assert ref[0] != alt[0] and ref[-1] != alt[-1], (chrom, pos, "a replacement cut to where it differs")


def cases(seqs: dict[str, str]) -> list[dict]:
    """The lists, each records `(chrom, pos, ref, alt)` in order, none touching another."""
    a, b, c = seqs["chrA"], seqs["chrB"], seqs["chrC"]
    other = lambda base: "C" if base.upper() != "C" else "G"  # noqa: E731
    up = lambda text: text.upper()  # noqa: E731

    def insertion(seq: str, pos: int, bases: str) -> tuple[int, str, str]:
        pad = up(seq[pos - 1])
        if bases[-1] == pad:
            bases = bases[:-1] + other(pad)
        return pos, pad, pad + bases

    def deletion(seq: str, pos: int, count: int) -> tuple[int, str, str]:
        # The padding base at `pos`, then `count` bases gone; one more if the last would repeat it.
        while up(seq[pos + count - 1]) == up(seq[pos - 1]):
            count += 1
        return pos, up(seq[pos - 1 : pos + count]), up(seq[pos - 1])

    def substitution(seq: str, pos: int, count: int) -> tuple[int, str, str]:
        ref = up(seq[pos - 1 : pos - 1 + count])
        return pos, ref, "".join(other(base) if i in (0, count - 1) else base for i, base in enumerate(ref))

    def replacement(seq: str, pos: int, count: int, bases: str) -> tuple[int, str, str]:
        ref = up(seq[pos - 1 : pos - 1 + count])
        if bases[0] == ref[0]:
            bases = other(ref[0]) + bases[1:]
        if bases[-1] == ref[-1]:
            bases = bases[:-1] + other(ref[-1])
        return pos, ref, bases

    def at_start_insertion(seq: str, bases: str) -> tuple[int, str, str]:
        return 1, up(seq[0]), bases + up(seq[0])

    def at_start_deletion(seq: str, count: int) -> tuple[int, str, str]:
        return 1, up(seq[: count + 1]), up(seq[count])

    snv = ("chrA", *substitution(a, 10, 1))
    mnv = ("chrA", *substitution(a, 20, 3))
    ins = ("chrA", *insertion(a, 30, "GATTACA"))
    dele = ("chrA", *deletion(a, 70, 5))
    rep = ("chrB", *replacement(b, 10, 4, "TA"))
    start_ins = ("chrB", *at_start_insertion(b, "GG"))
    start_del = ("chrC", *at_start_deletion(c, 3))
    end_del = ("chrB", *deletion(b, len(b) - 4, 3))
    end_snv = ("chrA", *substitution(a, len(a), 1))
    soft_snv = ("chrA", *substitution(a, 45, 1))
    soft_ins = ("chrA", *insertion(a, 50, "CC"))
    n_run = ("chrA", *replacement(a, 80, 7, "GGG"))
    near_snv = ("chrB", *substitution(b, 30, 1))
    near_ins = ("chrB", *insertion(b, 32, "TT"))
    near_del = ("chrB", *deletion(b, 34, 2))

    lists = {
        "snv": [snv],
        "mnv": [mnv],
        "insertion": [ins],
        "deletion": [dele],
        "replacement": [rep],
        "insertion at a start": [start_ins],
        "deletion at a start": [start_del],
        "at the ends": [end_snv, end_del],
        "soft-masked": [soft_snv, soft_ins],
        "over a run of N": [n_run],
        "one base apart": [near_snv, near_ins, near_del],
        "everything": [snv, mnv, ins, soft_snv, soft_ins, dele, n_run, end_snv, start_ins, rep, near_snv, near_ins, near_del, end_del, start_del],
    }
    out = []
    order = list(seqs)
    for name, records in lists.items():
        records = sorted(records, key=lambda r: (order.index(r[0]), r[1]))
        for chrom, pos, ref, alt in records:
            canonical(seqs, chrom, pos, ref, alt)
        for first, second in zip(records, records[1:]):
            if first[0] == second[0]:
                assert first[1] + len(first[2]) < second[1], (name, first, second, "records touch")
        out.append({"name": name, "records": [{"chrom": r[0], "pos": r[1], "ref": r[2], "alt": r[3]} for r in records]})
    return out


def consensus(work: Path, fasta: Path, seqs: dict[str, str], case: dict) -> dict[str, str]:
    """bcftools consensus of the reference with the case's records put in."""
    vcf = work / "case.vcf"
    lines = ["##fileformat=VCFv4.2", *(f"##contig=<ID={k},length={len(v)}>" for k, v in seqs.items())]
    lines.append("#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO")
    lines += [f"{r['chrom']}\t{r['pos']}\t.\t{r['ref']}\t{r['alt']}\t.\t.\t." for r in case["records"]]
    vcf.write_text("\n".join(lines) + "\n")
    gz = work / "case.vcf.gz"
    pysam.tabix_compress(str(vcf), str(gz), force=True)
    pysam.tabix_index(str(gz), preset="vcf", force=True)
    text = bcftools.consensus("-f", str(fasta), str(gz))
    out: dict[str, str] = {}
    name = None
    for line in text.splitlines():
        if line.startswith(">"):
            name = line[1:].split()[0]
            out[name] = ""
        elif name is not None:
            out[name] += line.strip()
    return out


def main() -> None:
    seqs = reference()
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        fasta = work / "ref.fa"
        fasta.write_text("".join(f">{k}\n{v}\n" for k, v in seqs.items()))
        pysam.faidx(str(fasta))
        listed = cases(seqs)
        for case in listed:
            case["consensus"] = consensus(work, fasta, seqs, case)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps(
            {
                "tool": f"bcftools {pysam.version.__bcftools_version__} consensus, through pysam {pysam.version.__version__}",
                "reference": seqs,
                "cases": listed,
            },
            indent=1,
        )
        + "\n"
    )
    print(f"wrote {OUT.relative_to(OUT.parents[3])}: {len(listed)} lists of edits")


if __name__ == "__main__":
    main()
