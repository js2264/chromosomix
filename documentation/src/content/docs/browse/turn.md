---
title: "The 45° view"
description: "Turn a map of one sequence by 45° so that position runs along the bottom and distance from the diagonal up the side, with the tracks lined up above and below it."
---

Turned by 45°, a map lays its diagonal along the bottom, with distance from it up the side, and the
tracks above and below it line up with the picture. A domain becomes a triangle standing on the
axis, a loop a dot at the height of its span.

![A Micro-C map of yeast chromosome IV from 1.0 to 1.4 Mb turned by 45°, its diagonal along the bottom and separation up the side, with the sequence's GC, the genes, ATAC-seq and its peaks, and Pol II over input lined up under it.](../../../assets/screens/browse/turn-turned-map.webp "live: #uri=https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast/Yeast_microC_G2M_1kb.cool&view=region&region=IV:1000000-1400000&balance=true&transform=log10&flip=true")

## Turning a map

Press the turn button in the **picture** row of the **Map** card, in the **Aesthetics** panel. Its
icon is the shape a press gives: a triangle, or a square once turned. A link asks for it with
`flip=true`.

- It is offered only on one sequence against itself, at bin level: a chromosome or a window of one.
  A circular sequence framed across its origin with **ori** turns like any other. Pressed far off
  the diagonal of a chromosome too long to read whole, it reads the stretch across the view against
  itself first, and turns once that is in.
- A map opens square unless its link says otherwise, and once turned stays turned as you move around
  the same file.
- A press keeps the stretch of genome you are looking at: zoomed onto 600–930 kb, the band shows
  600–930 kb across, and pressed again the map is square on that stretch, on its diagonal.
- In a [deck](/browse/deck/) it turns every map, and every band following the first map reaches as
  far from the diagonal as the first map's. A map moving on its own keeps its own depth. Pointing at
  one map draws a small × at the same contact on the others, and a tick in their tracks at each of
  its two ends; a contact further from the diagonal than a band reaches is not marked on it.

## Reading a turned map

- A cell sits above the midpoint of its two bins, at half their separation. Nothing is stretched: a
  domain's two edges meet at a right angle.
- The ruler up the side reads **separation**: a contact between two places 100 kb apart reads 100
  kb.
- The two top corners are blank, not zero: their contacts reach outside the window that was read.
- Turning does not change the colours.
- Pointing at the map draws an X through the contact, the two lines along which one of its ends
  stays put (a V near the axis), and a hairline through the tracks at each end. Pointing at a track,
  above the band or below it, draws a V on the band: every contact that place takes part in, either
  side.

## The size of the band

Drag the bar along the top to make the band taller or shorter, and either end to make it wider or
narrower; it stays centred and the tracks follow. Its lower-right corner carries two short strokes,
as a square map's does: drag it to change both at once, the corner staying under the pointer. Press
<kbd>Esc</kbd> before letting go to put the band back as it was, and double-click a handle or the
corner for all the room there is. It opens as wide as the panel allows and a quarter as tall.

Zooming changes what the band holds, not its size, and there is no panning up or down. This browser
keeps the size for every tab and after a reload, and every map of a deck shares it.

## Two maps in one turned square

A square of two files, or of two readings of one ([Comparing two maps](/browse/comparing/)), turns
into two bands mirrored about one axis, each half the height: the first file grows up, the second
down, each named on its own side. The ruler counts outwards both ways, and a pointer in the lower
band reads the lower file. A ratio or a difference stays one band.

## Tracks and marks

Tracks stand above the band and below it. The ones above or left of the square map are drawn above
the band, the ones below or right of it below, and a track on two edges of one side appears there
once. Every track grows up the page. Turn the map back and each track is where you put it, growing
the way it did there.

While a track, a file or a row of the **Tracks** card is dragged over a turned map, the map offers
**above the map** and **below the map**, and nothing down its sides; a track's right-click menu
offers the same two under **Draw it**. A track moved from one to the other stays where you put it:
moved below the band, it is under the square map when you turn it back, and moved above, it is above
it.

![The yeast Micro-C map turned by 45°, ATAC-seq and its peaks above the band, the sequence's GC, the genes and Pol II over input below it, while a track carried by its handle shows one rectangle, below the map.](../../../assets/screens/browse/turn-tracks-above-and-below.webp)

Marks follow the places they name:

- a **line** becomes a V standing on the axis, carried straight on through the tracks above and
  below;
- a **domain**, or a rectangle on the diagonal, becomes a triangle, its apex at the height of its
  span;
- a **loop** becomes a dot at the height of its span, and an **arrowhead** stands above the dot it
  names, pointing down at it;
- a **rectangle** off the diagonal becomes a parallelogram leaning at 45°.

A call further from the diagonal than the band reaches is not drawn.

## What a drag means

On a turned map, every drag works along the bottom axis:

- a plain **drag** pans along the axis;
- <kbd>Shift</kbd>-drag, in either direction, zooms to the stretch and copies its coordinates; the
  map's corner says *⇧ + drag to zoom*;
- <kbd>⌥ Option</kbd>-drag (<kbd>Alt</kbd> on Windows and Linux) selects a full-height band and
  opens that stretch as a window of its own; the corner says *⌥ + drag to refocus on a stretch*.

**draw on map**, on the **Manual annotations** card, is the exception: it reads both ends of the
drag in the square, so press over one contact and let go over another to draw the rectangle they
span. Hold <kbd>Shift</kbd> for the square on the diagonal through the two places.

The diagonal lock is greyed while the map is turned.
