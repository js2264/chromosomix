---
title: "The genome browser"
description: "Browse a genome as tracks along one axis, with or without a contact map, and place the same tracks along the edges of a map."
---

The genome browser stacks tracks along one axis, every sequence laid end to end. A tab shows it when
it holds a genome but no map; beside a map, the same tracks line the map's edges.

![The genome browser on 50 kb of yeast chromosome IV, with the sequence's GC content, the genes on both strands, MNase, ATAC-seq and its peaks, the Micro-C anchors, and Pol II over input with its peaks stacked under one ruler.](../../../assets/screens/browse/genome-browser-tracks.webp "live: ?config=https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast/Yeast_tracks.chromosomix.json")

## Opening it

Open a `chrom.sizes`, a FASTA or `.2bit`, a bigWig, a bigBed, a BAM, a VCF, a cytoBand or a feature
file with no map open, and the tab becomes a browser over its genome
([Opening files](/files/opening/)), as it does for a 3D structure. A feature file gives only lower
bounds for the lengths, and the summary line ends *lengths inferred (rounded up)*: drop a
`chrom.sizes` or a bigWig on the tab for the real ones.

With a map open, <kbd>v</kbd> cycles through the map with its tracks, the tracks alone and the map
alone. On the **Contact maps** card, the map row's eye hides the map, and its **×** closes it,
keeping its genome, tracks and marks in the browser. Drop a `.cool` on the browser and it becomes
the tab's map.

## Moving along the genome

The locus box, **go**, the zoom steps and the gestures, from **drag** and **scroll** to
<kbd>⌥ Option</kbd>-drag and <kbd>&lt;</kbd> <kbd>&gt;</kbd>, work as on a map
([Moving around](/browse/navigating/)). In the browser, also:

- the box takes a single position, `IV:450000`, for a window around it, and `*` for the whole
  genome;
- drag along the **ruler** to zoom to a stretch, **click** a sequence's name on it to go there, and
  **double-click** for the whole genome;
- a drag across two sequences zooms but copies nothing;
- once you have clicked the tracks, the arrow keys pan, <kbd>-</kbd> and <kbd>+</kbd> zoom like the
  `3×` buttons, and <kbd>0</kbd> shows the whole genome.

The card beside the pointer reads every track at that position. The address holds the window as
`locus=`, with `view=browser` ([Link keys](/reference/links/)), so a link you copy opens where you
are. Tick sequences on the **Sequences** card (**General** panel) to make the axis those alone;
**show the whole genome** clears the ticks.

## Lanes and tracks

A **track** is a file you loaded, or a task's result, with its settings; a **lane** is a place where
it is drawn. Each track is a row of the **Tracks** card (**Annotations** panel), in lane order, with
an eye that hides it, a chevron for its settings, a **×** that removes it and a grip to reorder.
Drop a file on the card, or on its **Load a track** zone, to add one ([Tracks and
features](/files/tracks/)); a genome published with tracks has a button that loads them all.

On a lane:

- click the colour chip to recolour the track, and the name to rename it;
- click either end of the value range to type a bound, which turns autoscale off; ⇅ turns it back
  on, and <kbd>Tab</kbd> moves to the next bound, then the next track;
- drag the lane's lower border to resize it: a short pill on the border, below the pointer, shows
  where it is and turns blue once the pointer is on it. Drag its handle, in the margin, to move it;
- drag across the lane, or scroll over it with <kbd>⌘</kbd> held (<kbd>Alt</kbd> on Windows and
  Linux), to move its ceiling;
- right-click it for **Copy this** (the lane as a PNG), **Colour…**, **Range** (**Auto**, or fixed),
  **Hide**, **Remove** and **Duplicate**; on a feature, the menu starts with **About it…**,
  **Zoom to it**, **Copy its name** and **Copy its position**.

The bar under the last lane resizes every track in proportion: drag it or step it with the arrow
keys, and double-click it to fill the window; <kbd>Esc</kbd> during a drag undoes it. On the
**Tracks** card of the **Aesthetics** panel, **all tracks** autoscales every lane (<kbd>y</kbd>),
gives them one height that fills the room (<kbd>h</kbd>) or shrinks them to the shortest, and
**track height** sets one height for all, from 12 to 400 pixels.

## How a track is drawn

A track of values — a bigWig, bedGraph, wig or bedMethyl, a BAM's depth — is drawn in a **style**:

| Style | Draws |
|---|---|
| `area`, `line`, `bar` | the value as a filled area, a line, or a bar for each value |
| `points` | a dot for each value: a Manhattan plot, for p-values or sparse scores |
| `heatmap` | the value as a colour, costing no height; several in one lane stack, each with its **colours** |
| `ribbon` | the band between this track and the next in its lane, for a set of quantiles |

The switches on the **Tracks** card of the **Aesthetics** panel apply to every lane: **track fill**
shades the area under a line, **track floor** rules each lane's foot, and **track outline** draws a
dark hairline along the top of a filled area and of bars, and round every feature, so stacked areas
read as shapes. A `line` track, or an `area` with its fill off, has no shape to outline and keeps its
own colour with the outline on.

**scale** is linear or `log₂`, where a value at or below zero leaves a gap. **limits** sets the
lane's foot, an optional centre the bars grow from (1 for a ratio) and its head; a head below the
foot turns the track upside down, as **flip** does. On autoscale the two boxes, and the line under
them, show the range the lane is drawn on now — the one its name reads — and follow it as you move,
so typing a bound starts from what is on screen; once a bound is typed they stay as you set them.

A track of features — genes, peaks, a BED, bigBed or VCF — draws blocks, or transcripts as exons on
a thin line, thick where they code. Zoomed far out, the lane counts them.

- **rows**: **expanded** (the default, with names and the strands apart), **squished** (thin rows,
  no names) or **collapsed** (one row).
- **colour by**: strand (the track's colour forward, a turned hue reverse, grey for none) or any
  column, such as a GTF's `biotype`, with a key under the picker.
- **point strands** ends each stranded feature in a point.

## The Annotations panel

Besides **Contact maps**, **Structures** and **Tracks**, the **Annotations** panel holds **Manual
annotations**, whose buttons beside the browser read **pick on track** and **draw on track**: a mark
lands on the diagonal, and a map opened later shows it ([Annotations and
bookmarks](/browse/annotations/)). With a map open, **Metadata annotations** draws the map file's
own columns, such as a cooler's balancing weight, as tracks.

### Editing several tracks at once

Tick two or more rows of the **Tracks** card (<kbd>Shift</kbd>-click for a range) and a box above
the list offers **hide** or **show**, **remove**, **clear**, and the settings — colour, height,
style, scale, flip, limits, group, location — for every ticked track they apply to, reading *mixed*
where they differ. With two ticked, **combine…** makes a track of their **ratio** or **difference**,
worked out on their own intervals.

### What each track is

A track can say what it is — `biosample: K562`, `target: CTCF` — and the browser draws the
attributes you choose as a strip of coloured cells before the data, after the names when they are in
a column, which a click on a cell ticks by value and a click on an attribute's name sorts the tracks
by. The **attribute strip** switch, beside the name column's at the end of the *all tracks* row,
shows or hides it; it is on to begin with. The **Attributes** card (**Aesthetics** panel), the pills
under each row of the Tracks card and the table behind **edit the table…** are the rest of it:
[Track attributes](/browse/track-attributes/).

## Groups

A group is a set of tracks read on one scale, such as replicates. Tick their rows and choose a group
in the box above the list, or set **group** in a track's settings, where **new group…** makes one.
A bar in the group's colour joins its lanes at the left edge of the browser, with the group's name
written beside it, before the track names.
The **Groups** card (**Aesthetics** panel) switches each group between one lane and a lane each, and
between one pair of limits, which makes the members comparable, and one each; two buttons give every
member the tallest's or the shortest's height. A group's eye hides its members, and the **×** beside
one takes it out.

## Reads from a BAM

A BAM opens as two rows of the **Tracks** card: its **depth**, the mean coverage per bin, a track
like any other; and `… · reads`, the reads themselves, drawn only in the browser. Each row is
resized, hidden or closed on its own. **min MAPQ** and **hide duplicates** (off by default) set the
reads both rows count. Secondary and supplementary alignments never count, nor does a spliced read's
intron; **junction arcs** draws the introns over the depth, as a sashimi plot does.

On the reads row:

- **draw as**: **pairs** (the default: both ends of a fragment on one row, joined by a dotted
  thread), **fragments** (one bar each) or **reads** (every record alone, for a single-end library);
- **colour by**: **strand**, **pair** (proper or discordant), **insert** size, **mate** (where the
  mate went), **mapq**, **base modification** or **none**;
- **split reads** outlines the other pieces of a read split across a breakpoint, never counting
  them;
- click a read for its flags, CIGAR, clips, mate and insert size.

**base modification** reads the `MM` and `ML` tags that nanopore and PacBio basecallers write: red
where a call is modified, blue where not, fainter the less sure. Under the picker, choose the
modification and how sure a call must be. On the depth row, **% modified** draws the share of
modified calls at each base or bin. Mismatches with the reference are marked on the reads and, with
the genome's FASTA open, on the depth row too, once more than a fifth of a bin disagrees.

A BAM has no zoomed-out summary, so too wide a window draws nothing until you zoom in. For a whole
chromosome's coverage, a bigWig made from the BAM is faster ([Tracks and features](/files/tracks/)).

## The sequence lane

A FASTA or `.2bit` gives the genome and a lane: the GC content per bin, then the bases once each has
a pixel. Beside a map it is always the GC content.

- **reading frames**, in the lane's settings, adds the six frames, `+1` to `+3` over `−1` to `−3`:
  close in, each codon with its amino acid, starts green and stops red; further out, the starts and
  stops alone. Beside the switch, pick any of NCBI's genetic codes (table 4 for a Mycoplasma).
- **Copy sequence**, on the lane's right-click menu, copies the bases in view, keeping their case.
- Drag across the letters to select a stretch, and <kbd>⌘ C</kbd> (<kbd>Ctrl C</kbd>) copies it, or
  its protein on a frame.

A FASTA over 64 MB, read a window at a time through its `.fai`, draws its GC content only in windows
under 4 Mb ([Reference sequences](/files/sequences/)).

## Finding a sequence

<kbd>⌘ F</kbd> (<kbd>Ctrl F</kbd>) opens the browser's own find in place of the page's: a **find**
lane under the sequence, with a box at its right end. Type or paste a sequence and every place it reads
is found as you type, exactly and on both strands, in one lane of hits:

- the count says which hit you are on, `3 of 17`; the arrows beside it, or <kbd>Enter</kbd> and
  <kbd>⇧ Enter</kbd> in the box, go to the next hit and the one before, and **select its letters**
  on the sequence lane, ready to copy, or to type over once <kbd>Esc</kbd> has left the box;
- the ⇆ button searches the forward strand alone, and **×** closes the find and its lane;
- the find is exact: `A`, `C`, `G`, `T` and `N` each find only themselves, case and spaces do not
  matter, and a code such as `R` is refused — for a consensus with codes or mismatches, use
  [Find a motif](/analyses/motif/), which also counts the sites per bin;
- it searches the sequence as it reads now, your edits included, and searches again after every edit.

With no sequence loaded, <kbd>⌘ F</kbd> puts the caret in the locus box, which finds a place or a gene.

## Editing the sequence

With no map open, the letters of a sequence can be edited: substituted, deleted, inserted or pasted
over. Drag across the letters to select a stretch, or click between two of them to put the caret
there: either is editing them, so a base you type replaces the selection or goes in at the caret, and
<kbd>A</kbd>, <kbd>C</kbd>, <kbd>G</kbd> and <kbd>T</kbd> type bases rather than run their
shortcuts. The letters are ringed in blue, and a badge under the caret says where you are.

<kbd>Esc</kbd> stops editing. A stretch stays selected, to copy, and the keys are the app's again;
**edit**, beside **copy** at the end of the selection, or <kbd>Enter</kbd>, edits it again, as does
**Edit the letters selected** on the lane's right-click menu. Where the letters cannot be edited — with a
map open, in a cell of the deck, or on a second sequence while another has edits — a selection is
only for copying, and a base key on it says why nothing was typed.

Editing never changes a file. The FASTA you opened is only read: the edits are kept beside it, with
the session, and leave as a new file when you save them (below).

| Key | While editing |
| --- | --- |
| a base: <kbd>A</kbd> <kbd>C</kbd> <kbd>G</kbd> <kbd>T</kbd> <kbd>N</kbd> | Replaces the selection, or goes in at the caret: one base over one is a substitution. Another IUPAC code goes in by pasting it |
| <kbd>⌫</kbd> / <kbd>⌦</kbd> | Deletes the selection, or the base before / after the caret |
| <kbd>←</kbd> <kbd>→</kbd>, with <kbd>⇧</kbd> | Move the caret a base; with <kbd>⇧</kbd>, select |
| a click, a drag | Puts the caret between two bases; selects a stretch. Also how editing begins |
| <kbd>⌘ V</kbd> / <kbd>⌘ X</kbd> / <kbd>⌘ A</kbd> | Pastes a sequence over the selection, numbers and a FASTA header dropped; cuts; selects the whole sequence |
| <kbd>⌘ Z</kbd> / <kbd>⇧ ⌘ Z</kbd> | Undoes and redoes an edit, also when not editing |
| <kbd>Esc</kbd> or <kbd>Enter</kbd> | Stops editing; so does a click on another track |

While editing, the letter keys type bases and no shortcut: a key that is no base types nothing, and
says that <kbd>Esc</kbd> gives the keys back. The edits are marked on the lane in
purple: a bar over and under the bases you typed, with ends where they were inserted, and a notch
where bases were taken out; zoomed out, a tick on the GC trace. The ruler, the locus box and the
readout are in the edited sequence's coordinates, and the card beside the pointer says when a base
was typed over the file's, inserted, or moved from where the file has it. Every other track is
drawn through your edits: a gene after a deletion moves up with it, and an inserted stretch is a gap
in the other tracks.

The sequence lane's menu also has **Undo the last edit**, **Redo**, **Revert every edit**, which
undoes them all and keeps them to redo, and **Save the edited sequence as FASTA…**, which writes
every sequence of the reference, the edited ones as they now read, to a new file, `<name>.edited.fa`;
it refuses the name of the file you opened, which it never writes over.

**Save the list of edits as VCF…**, beside it, writes what you changed as a VCF, `<name>.edits.vcf`:
one record per change, against the file you opened and in its coordinates. A substitution is its
bases, `T` → `G`; an insertion or a deletion carries the base before it, as VCF does; bases you
typed over the same bases are no change. `INFO/EDIT` names each change — *substitution*,
*insertion*, *deletion* or *replacement* — and `INFO/EPOS` says where it is in the edited sequence.
`bcftools consensus -f <your FASTA> <name>.edits.vcf.gz` rebuilds the edited sequence from the two,
a genome browser draws the list over the original, and chromosomix opens it as a variant track. A
sequence you deleted whole has no VCF record and is named in the file's header instead.

The edits
are kept with the session and in a saved session file. One sequence file is edited at a time, and the
tasks of the **Analysis** panel read the file as it was opened: to analyse the edited sequence, save
it and open the FASTA.

## Tracks beside a map

Beside a contact map, tracks stack on its four edges. A track's **location**, in its settings, has a
mark for each edge, lit where the track is drawn; a track can be on several. Drag a file over the
map and a strip lights along each edge, with *on this map* in the middle: let go on a strip for that
edge. A lane dragged by its handle moves to another edge. A [turned map](/browse/turn/#tracks-and-marks)
has two places for tracks, above its band and below it.

Lanes above and below the map grow up the page; on the left they grow away from the map, on the
right towards it. On a lane's right-click menu, **Grow away from the map** (or **Grow towards the
map**) turns it over, and **Draw it** moves it to another edge. Pairs — a BEDPE, interact or
longrange file — and called loops are drawn on the map as circles, or as arcs along an edge; a BED,
or a set an analysis called, as points, markers or corners along the diagonal, or as a track.

**name column** (<kbd>u</kbd>) moves the tracks' names from over their lanes to beside them, in the
map's corners. The strip of the [attributes](/browse/track-attributes/#beside-a-map) you draw stands
in those corners either way, under its own switch, **attribute strip**, beside the name column's. In
a [deck](/browse/deck/) each map has its own lanes.

A lane beside a map is resized as one in the 1D browser is, by its lower border — or its right
border, on a lane down a side of the map — on all four edges: drag down or to the right to make it
taller. The border carries the same pill as the 1D browser's. Above the map and on its left, that is
the border against the map. A lane shares the map's axis: drag along it to pan the map, scroll to zoom, and
<kbd>Shift</kbd>-drag to zoom the map to that stretch on the diagonal and copy its coordinates. A
form that asks for a place, such as the [4C profile](/analyses/fourc/)'s anchor, has a **pick on
map** button: press it, and your next drag on a map names the place.

## Circular sequences

Nothing in a `.cool` or a FASTA says a sequence is circular: tick its **circular** box in the
**Chromosomes** table (the crumb after the file's name, or <kbd>c</kbd>). Its **origin**, where
replication starts, counted from 1, is the first base until you or the [Origin and
terminus](/analyses/oriter/) task set another; type a position to move it, or empty it to go back. A
declared sequence wears a `↻` on the **Sequences** card.

When a contact map first opens, its longest sequences are checked for contacts joining their two
ends; those that look circular are ticked, and a banner says so. This only adds ticks, once per
file. A genome opened as tracks has nothing to check: tick its circles yourself, and a map opened on
it later takes them.

A tick makes [P(s)](/analyses/expected/), [insulation](/analyses/insulation/), the directionality
index, the HiC score, the scalogram, [compartments](/analyses/compartments/) and the tasks read from
the origin measure separation the short way round. [Chromosight](/analyses/chromosight/) and the
map's own O/E, unless **arms** is on, do not, so a seam at the junction is not a feature of the
data.

On the map, a window may be typed across the origin (`chrom:2,900,000-100,000` on a 3 Mb circle),
and **ori** on the **Map** card frames the circle with the origin in the middle. The declarations
are kept with the file and in a saved workspace, not in a link.
