---
title: "Moving around"
description: "Pan and zoom a map, type a locus, go to a sequence or a gene, and step back to where you were."
---

Dragging and scrolling move the **picture**, and leave the address alone; the map reads what they
bring into view as you go, without stopping ([Resolution and the zoom](#resolution-and-the-zoom)).
The locus box, the zoom steps, the crumbs and the sequence keys change the **range**: they read a
new block, the address follows, and the back button undoes them.

## Pan and zoom

- **Drag**, or one finger on a touch screen, to pan; a tap opens what it lands on.
- **Scroll** up or down, or pinch, to zoom about the pointer. With the pointer on the diagonal, or
  within four pixels of it, the zoom is about the diagonal, so the view stays on it.
- **Scroll sideways** to slide along the map's columns. On a Mac, hold <kbd>⌘</kbd> and two fingers
  move it in any direction.
- **Double-click** (a double tap), <kbd>0</kbd>, or the first button of the **picture** row on the
  **Map** card (in the **Aesthetics** panel) undoes every pan and zoom: the whole sequence, range or
  genome you opened, at the resolution that fits the screen, however far in you had zoomed.

Panning and zooming reach as far as the sequence the range is on, or the genome on the whole
genome: near the edge of what was read, the map reads on ahead of you. To see another sequence,
change the range.

## The size of the map

A map opens square and as large as the window allows. Its lower-right corner carries two short
strokes, as the corner of a text box you can resize does: drag it to make the map bigger or smaller.
Point near any edge of the map for a bar that does the same. The map stays square either way;
double-click the corner or a bar for the size it opens at, with every track it made shorter (below)
back at its height. Make a track above or below the map taller and the square shrinks to fit.

The map, its tracks and the `+` under them fit the window together, whatever else is on the page:
the note offering your last tabs back, a [deck](/browse/deck/)'s bar and its maps' headings, a
heading on two lines. The map takes the height they leave it and gets it back when they go, down to
a smallest size it keeps. So does a metagenome's map drawn as a circle or as two lines, and the whole
metagenome's square; a table of genomes, contigs, chromosomes or cells ends in the window too, its
rows scrolling inside it. In a window too short even for that, the tracks above and under the map
are drawn shorter instead, every one by the same share of its height, and at their own heights again
as soon as there is room: the heights you gave them are kept, and saved with the view. Drag one of
them taller meanwhile and it takes the room from the others.

Drag the map bigger than the room its tracks leave it and the tracks make way: the ones above and
under the map get shorter so that it can be taller, the ones beside it narrower so that it can be
wider, every track by the same fraction of its height, until each is as thin as a track is drawn.
They only shrink as far as the map can use: a map the window holds narrower takes nothing from the
tracks under it. Drag back and the tracks come back, until you let go; press <kbd>Esc</kbd> before
letting go to put the map and every track as they were. In a [deck](/browse/deck/) the tracks of
every map make way together, whichever map you drag.

Make the map smaller again later — a drag, the corner, or an arrow key on a bar — and the tracks it
took the room from get it back: each the same share of what it gave up, as far as the map's new size
leaves room, and all of it once the map is back at the size it took it at. A track you have resized
yourself since is left at the height you gave it, and a reload forgets what the map took.

This browser keeps the size for every tab and after a reload, and every map of a
[deck](/browse/deck/) has the same one. A [turned map](/browse/turn/) has a size of its own.

## Zoom into a region

- <kbd>Shift</kbd>-drag along either axis to **zoom**: the picture fills with that stretch, on the
  diagonal, in place. While <kbd>Shift</kbd> is down, the readout and the crosshair snap to the
  diagonal.
- <kbd>⌥ Option</kbd>-drag (<kbd>Alt</kbd> on Windows and Linux) a box to **refocus**: it opens as a
  view of its own, read at its own resolution — on the diagonal as a window, off it as the block
  between its two stretches. Add <kbd>Shift</kbd> to keep it square on the diagonal.
- While the pointer is over the map, its corner says which is which: *⇧ + drag to zoom*, *⌥ + drag
  to refocus on a region*, *⇧ + ⌥ + drag to refocus along the diagonal*.
- Both copy what they framed, counted from 1 without separators: `chrIV:500001-510000`, or
  `chrI:1-10000|chrII:40001-50000` for a box, rows then columns.
- A click on a window of one sequence opens all of it. On the whole genome, a click opens the
  chromosome under the pointer or, off the diagonal, the block between two.

![A Micro-C map of yeast chromosome IV from 1.0 to 1.4 Mb with the pointer over it, and under the key in its top-right corner the lines "⇧ + drag to zoom", "⌥ + drag to refocus on a region", "⇧ + ⌥ + drag to refocus along the diagonal" and "click to see the whole of IV".](../../../assets/screens/browse/navigating-zoom-hint.webp "live: #uri=https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast/Yeast_microC_G2M_1kb.cool&view=region&region=IV:1000000-1400000&balance=true&transform=log10")

## Stay on the diagonal

A map opens free: a drag goes where your hand does. <kbd>Space</kbd>, or the diagonal button in the
**picture** row, slides the view onto the diagonal and holds it there: every drag, scroll, arrow key
and <kbd>⌥ Option</kbd>-drag box then runs along it, until you press again to let go. The lock holds
from one sequence to the next and on every map of a [deck](/browse/deck/), until you let go or reload
the page; the app always opens with it off. It is greyed where the map has no diagonal, as on two
different sequences, and on a [turned map](/browse/turn/).

A drag takes the view as far from the diagonal as your hand goes, on a yeast genome or a human
chromosome alike. However far off you are, <kbd>Space</kbd> brings you back: the view goes to the
nearest place on the diagonal, at the zoom it is at, and is held there. On a chromosome too long to
read whole, the stretch there is read first, so the view moves a moment after the press; move before
it does and the press is forgotten.

Off the diagonal, contacts are orders of magnitude fainter than on it, so a map you drag away from
the line has its automatic colour range measured on what is in view once you stop; back on the
line, it gets the range it had there before. A bound you typed is kept
([Contact maps](/browse/contact-maps/)).

## Type a place

The box beside the heading shows the window as IGV, UCSC and papers print it,
`IV:1,000,001-1,400,000`: counted from 1, both ends included, so a coordinate copied from another
browser lands on the same bases. Type a place and press <kbd>Enter</kbd> or **go**; <kbd>/</kbd>
puts the caret in the box.

| Type | To open |
|---|---|
| `IV` | the whole sequence |
| `IV:1,000,001-1,400,000` | that window; commas optional, and `IV:1.2Mb-1.4Mb`, an en dash and Ensembl's `IV:1000001..1400000` are read too |
| `I:1-200,000 × II:1-200,000` | the block between two windows, rows then columns |
| a gene's name or accession | that gene, from the starred feature set (below) |
| a band, such as `Xq28` | that band, from a cytoBand you have loaded |

Between two windows, an `x` with a space either side, a `|`, or a space before the second name works
as well as `×`. A sequence may be spelt as another tool spells it (`chr1` for a file that says `1`);
a name the file does not have is refused, with the names it has.

### Go to a gene

Load a gene model, or any named features, and the box searches it as you type, by name or accession:
up to ten matches, an exact name first. Picking one frames the gene with a quarter of its length
either side. The box searches the set whose star is filled on the **Tracks** card; press another
row's star to switch.

![The locus box with RAD5 typed into it and nine genes listed under it, each with its accession and its span: RAD5 itself first, then RAD59, RAD57, RAD55 and the others whose names start so.](../../../assets/screens/browse/navigating-gene-search.webp)

A sequence's name still opens the sequence: it heads the list, above the genes that begin with it,
and <kbd>Enter</kbd> opens it.

![The locus box with IV typed into it: its first row, in bold, is IV · the whole sequence, and under it the gene IVY1 with its accession and its span.](../../../assets/screens/browse/navigating-sequence-first.webp)

## Go to another sequence

- <kbd>&gt;</kbd> and <kbd>&lt;</kbd> (<kbd>.</kbd> and <kbd>,</kbd> on a QWERTY keyboard), or the
  `‹ ›` buttons beside the title, open the next and the previous sequence in the file's order.
- In the **Chromosomes** table, from the crumb after the file's name or <kbd>c</kbd>, click a row.
- On the **Sequences** card, in the **General** panel, click a name for the whole sequence, or tick
  several to draw them against each other; **show the whole genome** clears the ticks.
- In the **Whole genome**, from the arrow beside the **Chromosomes** crumb or <kbd>w</kbd>, click a
  cell. Where it is a large read, it waits for a button that says what it will read.
- The **Genome minimap**, in the **General** panel, marks the view on every sequence laid end to
  end: click a sequence's band to open it, or drag across the strip for a window.

## Zoom and step by range

The buttons beside the box, `10×` and `3×` out and `3×` and `10×` in, scale the window about its
centre and read it again, from one bin up to the whole sequence. The two arrows after **go** move
the window half its width upstream or downstream. On a block between two sequences they are all
greyed.

## Resolution and the zoom

With **refine on zoom** ticked, at the head of the resolution row
([Resolution](/browse/contact-maps/#resolution)), and no resolution picked, a map opens at about the
size of the screen: a
whole chromosome is read from a coarser resolution the file stores, a cell or so to each pixel, which
is what puts it on screen in a fraction of a second. It is always one the file stores, the nearest to
a pixel: the slider's thumb sits on a slot. The whole genome (<kbd>W</kbd>) opens the same way,
whichever resolution the link opened the file at. As you zoom in, the finer data is read for the
stretch you are looking at, down to the finest resolution the file stores, whichever it was opened
at: while you go on zooming in, nothing is read, and the moment you pause, the stretch you paused on
is. The map never stops following the scroll or the drag while it reads: for a moment its cells are
larger and a small spinner turns in its top right corner, then it sharpens where you are. The
slider follows, greyed, its thumb moving from slot to slot. The line under the heading says what one
cell is worth at any moment, `785 × 785 bins · effective resolution: 250 kb` on a whole chromosome,
and the key in the map's corner names the same resolution under its title.
As you pan, the stretch ahead of the edge of what was read is read before you reach it. With
**balanced** counts, the zoom stops at the finest resolution the file has weights for: a file whose
finest resolution was never balanced, such as an `.mcool` stored down to 10 bp and balanced from
100 bp, comes to rest at 100 bp; on **counts** it goes on to 10 bp. A file balanced the other way
round, at the fine end of its ladder only — 10, 20 and 50 bp of one stored up to 1 kb, opened at
50 bp — has no balanced resolution above a chromosome's first picture: that picture, and a
resolution you pick with no weights, are summed from the nearest finer one that has them, never
finer than the one the file was opened at. Its whole genome is then read at the resolution the file
was opened at, which on a large file waits for **compute whole genome**, with a line saying why and
**view raw counts** beside it, which draws the counts from the coarse resolutions at once.

Untick it to pick the resolution yourself — a slot, the box, <kbd>-</kbd> or <kbd>+</kbd> — and the
map is drawn at it wherever you zoom; unticking keeps the resolution on screen as your pick, so
nothing jumps. A pick is read where you are, keeping the window you zoomed to, and goes in the link,
so a link opens at it, with *refine on zoom* unticked. A window too wide for that resolution, 8,192
bins a side, is drawn coarser, and the line under the heading says so — *10 kb is too fine for this
window: zoom in* — until you zoom in far enough for it. Inside what was read, panning and zooming
read nothing more; past its edge, the map reads on. Tick *refine on zoom* to hand the resolution back
to the zoom; maps you open while it is unticked are drawn at the resolution they were opened at until
you pick another. **Refine on zoom** is also in the command palette (<kbd>⌘ P</kbd> or
<kbd>Ctrl P</kbd>), where it does what the tick does; it applies to every map, and this browser
remembers it.

A figure is the map as it is on screen, at the resolution it is drawn at
([Figures](/browse/figures/#saving-a-view)): zoom in, or pick a resolution, for a finer one. An
analysis runs at the resolution you picked, or at the one the file was opened at, never at the
screen's ([Analyses](/analyses/#what-a-task-reads)).

A block of several million cells — a whole chromosome at a fine resolution picked — is first drawn
at the size of the screen, which is what makes it appear quickly. Its finer detail is drawn when you
first zoom in: for a moment after that zoom the picture is softer, then it sharpens. Nothing is read
again, since the block is already in hand.

And with *refine on zoom* off and no resolution picked, while such a block is still being read, the
window is shown from a coarser resolution the file stores, when it has one: clicking a whole
chromosome puts a coarse map on screen in a fraction of a second, with a spinner in its corner, and
the map at the file's resolution replaces it when it arrives. The coarse map's key says its own
resolution. Its cells are sums of many finer ones, so its compartments look stronger than they will
in the finer map. You can scroll, drag and hover it straight away: the finer map lands on the stretch
you have moved to, or fills the panel if you have not moved. Saving or copying the figure, and
running an analysis, wait for the finer map, and the Export card says so. A window that is already
about as coarse as that is read once, as before.

## Crumbs, back and forward

Click a crumb in the trail above the view to go back to it: the file's name (which opens another
file), the **Chromosomes** table (its arrow switches to the **Whole genome**), the sequence, the
window. The far end of the bar holds the map's **resolution** and **contacts**
([Reading a contact map](/browse/contact-maps/)).

**Go back** and **Go forward**, in the window's header, are the browser's back and forward; the
chevron beside **Go back** lists up to twenty earlier steps, nearest first, to jump to one.

A step is a crumb, a typed locus, a zoom or pan button, or a change of sequence; a drag, a scroll or
a pinch is not. So a link you copy opens the window you opened, not wherever you panned. In the
genome browser, the address (`locus=`) follows every move without adding steps.

## From the keyboard

Besides the keys above, <kbd>-</kbd> and <kbd>+</kbd> step one resolution coarser or finer (with
*refine on zoom* unticked),
<kbd>b</kbd> bookmarks the view, and <kbd>?</kbd> lists every shortcut. Once you have clicked the
map, the arrow keys pan, <kbd>Page Up</kbd> and <kbd>Page Down</kbd> zoom about the centre, and
<kbd>Home</kbd> refits. Once you have clicked the genome browser's tracks, the arrow keys pan,
<kbd>-</kbd> and <kbd>+</kbd> zoom by three like the `3×` buttons, and <kbd>0</kbd> shows the whole
genome. The full list is in [Keyboard and command palette](/browse/keyboard/).
