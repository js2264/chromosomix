---
title: "Track attributes"
description: "Say what each track and map is — biosample, target, stage — draw it beside the names, and sort, colour, group, tick and name the tracks by it."
---

Twelve bigWigs from ENCODE open as `ENCFF979PWH` to `ENCFF529HLC`, and nothing on the picture says
which is CTCF in K562 and which is H3K27me3 in HepG2. An **attribute** says it: a name and a value,
`biosample: K562`, `target: CTCF`, `stage: 30m`, on a track or a map. The [genome
browser](/browse/genome-browser/), and a contact map in its corners, draw the ones you choose as a
strip of coloured cells before the data, and the tracks can then be sorted, coloured, grouped,
ticked and named by them. This is IGV's *sample information*, with the table filled in for you
wherever the app already knows it. To see it on real tracks, open the **Linear tracks** example: each
of its tracks says its layer, its assay and what it holds.

![The 1D browser on nine Hi-C compartment and insulation tracks of a mitosis time course, with a strip of coloured cells for the stage and the kind of each track between the names and the data, and the Attributes card listing each value with its colour.](../../../assets/screens/browse/attributes-strip.webp)

An attribute is text, with no type or unit: what you do with one needs only to know that two values
are the same or not. Names are compared without regard to case (`Biosample` is `biosample`); values
are not, so `K562` and `k562` are two values, and the legend lists both, which is how a typo is
found. An empty value is no value.

## Where attributes come from

- **From a data store or a hub, with nothing to do.** A row of a [data store](/files/stores/)
  opened as a track or a map brings its columns as attributes, under the columns' names, and the
  pairs of its `attributes` ([Your own data store](/advanced/data-store/)). A track from a [UCSC
  track hub](/advanced/track-hubs/) brings its `metadata` and its `subGroups`.
- **From a sample sheet** you load or drop on the table (below).
- **Typed or pasted** into the table.
- **Split from the names**, when they hold them: `G2_4DNFILLAMSTE_compartments` is a stage, an
  accession and a kind.

Tracks with no attribute yet show nothing new: the **Attributes** card (**Aesthetics** panel) says
where they come from and offers **edit the table…**.

## The table

**edit the table…** opens every track, in the Tracks card's order, then every map, a column per
attribute. It is a spreadsheet to the keyboard:

![The attributes table over the nine tracks, with the stage, accession and kind columns split from their names and the first track's stage cell held, and the load a sample sheet…, split the names… and download buttons at its top.](../../../assets/screens/browse/attributes-table.webp)

| Key | What it does |
| --- | --- |
| arrows | move between cells |
| typing | replaces the cell with what you type |
| <kbd>Enter</kbd> or <kbd>F2</kbd> | edits the cell in place; <kbd>←</kbd> and <kbd>→</kbd> then move the caret |
| <kbd>Enter</kbd> while editing | writes the cell and moves down (<kbd>⇧ Shift</kbd>: up) |
| <kbd>Tab</kbd> | writes the cell and moves right, to the next row's first at the end (<kbd>⇧ Shift</kbd>: back) |
| <kbd>Home</kbd>, <kbd>End</kbd> | the row's first and last cells |
| <kbd>Delete</kbd>, <kbd>Backspace</kbd> | empty the cell |
| <kbd>Escape</kbd> | puts back the cell being edited, or closes a column's menu; otherwise closes the table |

A block copied from a spreadsheet and **pasted** fills from the cell it is pasted in, down and
across. A cell offers the values its column already holds as you type, so `K562` is not typed three
ways, and widens as you type past its column's width. **+ attribute** adds a column; a column's name
opens its menu, which also renames or removes it. The columns stay where they are while the table is
open, a renamed one included. The table writes as it goes: there is nothing to save, and the
Attributes card's line says what was done, with **undo**.

The download button saves the table as a **sample sheet** that IGV reads too, keyed by file name,
with the colours of the attributes drawn.

## Sample sheets

**load a sample sheet…**, or a file dropped on the table, reads a table of text: tab-, comma- or
semicolon-separated, as a spreadsheet saves it, or IGV's [sample information
file](https://igv.org/doc/desktop/#FileFormats/SampleInfo/).

```text
#sampleTable
ID	biosample	target	replicate
ENCFF979PWH.bigWig	K562	CTCF	1
ENCFF734CUT	GM12878	CTCF	1
#colors
biosample	K562	213,94,0
biosample	GM12878	#0072b2
```

- The **header** names the attributes; the **first column** names a track or a map: its file's
  address or name, with or without its suffixes, or the name it is shown under, in any case. The
  closest match wins, so a row `K562_CTCF` does not take `K562_CTCF.rep2.bw` from the row naming it.
- A **`#sampleMapping`** section joins a track to a row of the table, a track and a sample per line.
- A **`#colors`** section gives a value its colour, as `r,g,b` or `#rrggbb`; `*` as the value means
  every value of the attribute, and as the attribute every attribute.
- A value from a sheet replaces the track's value of that name and leaves its others. Nothing is
  added or removed, and the table says what matched: *3 rows matched 3 tracks · “ENCFF999XXX”
  matches nothing here.* A workbook (`.xlsx`) is refused: save it as text first.

## Splitting the names

**split the names…**, on the table, splits every track's name — or its file's — at the separators
you switch on (`_`, `-`, `.`, space) and shows each piece as a column with the values it would hold.
Name the columns worth keeping — naming one ticks it — and press **add**. A column whose value
differs on every track (an accession) and one with the same value everywhere start unticked; a name
that falls into a different number of pieces than the others is listed and left alone. With tracks
ticked on the Tracks card, only those are split, so a session holding two naming schemes is split
one scheme at a time.

## The strip

The browser draws up to three attributes until you choose: those with two values or more that are
not one per track. The **eye** beside an attribute on the Attributes card draws it or stops drawing
it; **also held:** lists the others, each a press from being drawn. The strip stands before the
data: after the names when they are in their [name column](/browse/genome-browser/#lanes-and-tracks)
(<kbd>u</kbd>), at the start of the plot when they are written over the tracks. It has a switch of its
own, **attribute strip** (a box cut into columns), beside the name column's at the end of the *all
tracks* row of the Tracks card; it is on to begin with, and turning it off gives the room back
without forgetting which attributes are drawn. With the names in their column, the strip takes its
room beside them, not from them: in a narrow window, where the column keeps to a third of the view, a
name too long for it is cut in the middle (`G2_4DNFILLAMS…compartments`) rather than run under the
strip.

![The Linear tracks example on yeast chromosome XIV, its seven tracks each with a cell for its layer, its assay and its kind between the names and the data, and the pointer on the kind of the ATAC track: the three coverage tracks' cells outlined with a hairline and the column's other kinds faint.](../../../assets/screens/browse/attributes-hover.webp)

- **Point** at a cell for the attribute, the value and how many tracks hold it. The cell and every
  other cell of its value in the column are outlined, and the column's other values fade: the
  tracks a click ticks, and the ones it leaves.
- **Click** a cell to tick that value's tracks on the Tracks card, so the batch box sets them
  together; <kbd>⇧ Shift</kbd>-click adds them to what is ticked, and a second click on the same
  value unticks them. While tracks are ticked, however they were, the cells of the others stay
  faint in every column, so the strip shows what the batch box will set.
- **Click** an attribute's name, over its column, to sort the tracks by it; click again to sort them
  the other way, and a third time to put them back in the order they had before. An arrow after the
  name says which way they stand: ▲ in the order of the attribute's values, ▼ the reverse. Sort by
  another name on the way and its third click still puts back the order from before your first sort;
  a track moved by hand since is a new order, and the next click sorts afresh.
- **Right-click** an attribute's name for its menu.

The colours are the tracks' own where the tracks are coloured by that attribute, whoever coloured
them; otherwise a softer palette, so one blue does not mean K562 in one column and CTCF in the next.
Each value's swatch on the Attributes card is a colour picker; a colour picked is that value's
alone, and the other values keep theirs. Saved figures, PNG and PDF, carry the strip and a key under
the picture ([Figures and export](/browse/figures/)), without the arrow, the outlines or the faded
cells.

### Beside a map

Each stack of tracks beside a map draws its strip in the map's corner that follows it clockwise
([Tracks beside a map](/browse/genome-browser/#tracks-beside-a-map)): between its names and its data
with the **name column** on, and alone, in a corner just wide enough for it, with the names written
over the tracks. It is a column per attribute beside the tracks above and below the map, a row per
attribute beside those to its left and right. The attributes' names are written past the stack's
last track, away from the map, and are pointed at, clicked and right-clicked as in the browser;
pointing at a cell outlines its value's cells in all four stacks at once. A saved figure of the map
has one key under it, for every stack's strip.

![A yeast Micro-C map with tracks on its four edges and their names in its corners, each stack's strip of assay and kind between its names and its data, the attributes' names written past the outer track of each stack, and the tracks sorted by kind — the peaks before the signals below the map and right of it — with ▲ after each kind.](../../../assets/screens/browse/attributes-map.webp)

## What an attribute does

From its menu — a right-click on its name over the strip, its chevron on the Attributes card, or its
column in the table:

- **Sort the tracks by it**: the tracks holding it in the order of its values, in the places they
  held; the others stay where they are. Once they are sorted by it, the item is the next click on
  the name instead: **descending**, then **Put the tracks back in their order**.
- **Colour the tracks by it**: one colour per value. The palette switch beside the name does the
  same.
- **Group the tracks by it**: an autoscale group per value, sharing one axis, each a run of lanes.
  The groups gather where the first of their tracks stood; a track holding no value that sat among
  them, an input say, follows them.
- **Show the tracks of** a value, or hide them, and **Tick the tracks of** a value (for an attribute
  of twelve values or fewer).
- **Name the tracks from attributes…**: a template such as `{biosample} {target}`, previewed track
  by track before it is applied — to the ticked tracks if any, to all otherwise. `{name}` is the
  current name and `{file}` the file's without its suffix; a missing attribute is dropped with the
  space before it, and brackets holding nothing else go too — `{target} ({biosample})` names a track
  with no biosample `CTCF`. A track the template would leave nameless keeps its name.
- **Draw it beside the names**, or not.

Each is an ordinary change to the tracks — their order, colours, groups, names — and nothing stays
bound to the attribute: a track recoloured by hand afterwards keeps its colour. The Attributes card
keeps a line saying what the last change did, *grouped 12 tracks by biosample*, and **undo** puts
back exactly what it replaced.

## Maps

A contact map holds attributes too: the table lists the maps under the tracks, a sample sheet's row
naming a map's file describes it, and a store row opened as a map brings its columns. The
[Contact maps card](/browse/contact-maps/) writes them under each map's name. From an attribute's
menu, **Sort the maps by it** reorders the [deck](/browse/deck/), and **Name the maps from
attributes…** names them through a template.

## What is kept

A track's attributes are kept with it — in the session, a saved
[workspace](/browse/sessions-and-links/), across a change of resolution and onto a duplicate — and
so are the maps', which attributes are drawn and their colours. They are not in the address: a link
says what is looked at, not what it is, though tracks opened from a store or a hub bring theirs back
wherever the link opens them. Nothing leaves your machine, and no file you opened is changed.
