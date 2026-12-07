---
title: "R, Quarto and Shiny"
description: "Put the chromosomix viewer on an R Markdown or Quarto page, in the RStudio viewer or in a Shiny app with the R package, draw Bioconductor objects in it, and read what it shows back into R."
---

The `chromosomix` R package puts the app on an R Markdown or Quarto page, in the RStudio viewer or in Shiny, moved from R. It speaks Bioconductor: a view is read and changed with HiCExperiment's and rtracklayer's generics, the ranges an R session holds are drawn as tracks, and the contacts on screen come back as a `HiCExperiment`.

## Install

```r
install.packages("chromosomix",
    repos = c("https://js2264.r-universe.dev", BiocManager::repositories()))
```

[R-universe](https://js2264.r-universe.dev/chromosomix) builds it from the repository for Windows, macOS and Linux; `BiocManager::repositories()` is where its Bioconductor dependencies come from. The package is numbered as Bioconductor numbers one, 0.99.0 until Bioconductor takes it, not with the app's version. Or from GitHub:

```r
remotes::install_github("js2264/chromosomix", subdir = "widgets/r",
    repos = BiocManager::repositories())
```

Or from a clone, with its Bioconductor dependencies first:

```r
BiocManager::install(c("HiCExperiment", "InteractionSet", "rtracklayer"))
install.packages("widgets/r", repos = NULL, type = "source")
```

It needs R 4.3 or later; shiny for an app, openssl to check a viewer it downloads, and rstudioapi behind RStudio Server. `vignette("chromosomix")` walks through all of it on a small yeast map the package carries.

## A map and its tracks

```r
library(chromosomix)

yeast <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast"
chromosomix(
    file.path(yeast, "Yeast_microC_G2M_1kb.cool"),
    focus = "IV:1000001-1400000",
    tracks = file.path(yeast, c("Yeast_ATAC.bw", "Yeast_annotations.gtf")),
    transform = "log10"
)
```

![An R Markdown page rendered to HTML, showing the chunk above and under it the widget: the viewer's bar, on two lines at this width, and the yeast Micro-C map of IV:1.0–1.4 Mb on a log10 scale, with the top of its ATAC-seq track under it, the rest of the tracks a scroll down the frame.](../../../assets/screens/embed/r-markdown-widget.webp)

`chromosomix()` returns a view, a `ChromosomixView`, which is drawn wherever it is printed. **Coordinates are counted from 1, both ends included**, as a `GRanges` counts them and as the viewer's locus box writes them: `"IV:1000001-1400000"` is 400 kb starting at base 1,000,001.

| Argument | What it is |
| --- | --- |
| `map` | the contact map: a path or an address, a `CoolFile`, `HicFile`, `HicproFile` or `PairsFile`, or a `HiCExperiment`. `::` names a group inside a file: `"sample.mcool::/resolutions/5000"`. `NULL` for a 1D browser of the tracks |
| `tracks` | files and objects added once the view is drawn, as the header's **+** adds them ([below](#tracks-from-bioconductor-objects)), named for `trackNames()` where a name is given |
| `focus` | the part of the map to read: `"IV:1000001-1400000"`, or `"II:1-100000\|III:1-50000"` for an off-diagonal block, rows then columns, as HiCExperiment writes a focus; or a `GRanges` of one range or two. `region` is its other name |
| `locus` | where a 1D browser is placed: `"IV:400,001-460,000"` |
| `resolution` | the bin size the map is drawn at, in base pairs |
| `window` | a stretch inside the focus the map opens zoomed to, which the reader can pan out of |
| `bookmarks`, `marks` | places kept beside the map, and marks drawn on it ([below](#bookmarks-and-marks)) |
| `...` | any other key of the view from [Link keys](/reference/links/), named: `transform`, `colormap`, `balance`, `vmin`, `vmax`, `oe`, `smooth`, `view`… |
| `viewer` | the build of the viewer in the frame ([below](#which-viewer)) |
| `width`, `height` | the widget's size, in CSS units or pixels; `"100%"` and 600 by default |
| `title`, `elementId` | the frame's title, for a screen reader, and an id for the widget's element |

A key takes one value, as a link writes it: `maps = "a.cool|b.cool"`, not a vector. A path under `uri`, `uri2` or `maps` is served like the map.

A view is read and changed with the generics Bioconductor users know, each returning a changed copy: `focus()`, `refocus()`, `resolution()`, `resolutions()` and `zoom()` from HiCExperiment, `track()` and `trackNames()` from rtracklayer, `fileName()`, and `range()`, where the view is as a `GRanges`.

To make the widget taller or shorter, drag the grip under the frame's corner, or focus it and use the arrow keys; a double click puts back the `height` it was given.

## Moving it before it is drawn

A rendered page has no R behind it, so move the view before it is drawn. Each request returns the view changed:

```r
chromosomix(file.path(yeast, "Yeast_microC_G2M_1kb.cool"), focus = "IV:1000001-1400000") |>
    chromosomix_goto("IV:1150001-1300000") |>
    chromosomix_navigate(transform = "log2", oe = TRUE) |>
    chromosomix_add(file.path(yeast, "Yeast_structure.g3d.gz"))
```

- `chromosomix_goto()` reads another block of the map, or moves the 1D browser's locus. It takes a string, a `GRanges` of one range or two, or a `GInteractions` of one pair.
- `chromosomix_navigate()` changes only the keys you give; `NULL` removes a key.
- `chromosomix_add()` adds files and objects as the header's **+** does; a 3D model opens in a cell of its own beside the map.

## Tracks from Bioconductor objects

A track is a path or an address, a BiocIO file (`BigWigFile`, `BEDFile`, `GFFFile`…), a `BamFile` or `TabixFile` whose index goes with it — or ranges the R session holds:

| Object | Drawn as |
| --- | --- |
| `GRanges` | a bedGraph when it has a numeric `score` column, no `name` and no overlapping ranges; a BED otherwise |
| `GRangesList` | a BED12: one feature per element, its ranges as blocks |
| `GInteractions`, `Pairs` | a BEDPE, drawn on the map as well as beside it |
| `RleList` | a bedGraph of the coverage |

```r
peaks <- GenomicRanges::GRanges(c("IV:1105001-1106000", "IV:1201001-1202500"))
loops <- InteractionSet::GInteractions(
    GenomicRanges::GRanges("IV:1120001-1124000"),
    GenomicRanges::GRanges("IV:1180001-1184000"))
chromosomix(file.path(yeast, "Yeast_microC_G2M_1kb.cool"),
    focus = "IV:1000001-1400000",
    tracks = list(ATAC = file.path(yeast, "Yeast_ATAC.bw"), peaks = peaks, loops = loops))
```

An object is written as the text of that file and carried in the page, so a rendered page draws it with no R behind it. That needs a viewer from 0.22.0 on; an older one draws the rest and says how many it left out. A large track reads better as a file: write it with rtracklayer's `export()`, and name the file.

A `HiCExperiment` opens on its file, at its focus and resolution, with the topological features it holds — `loops`, `borders`, `compartments` — as tracks. The viewer balances the file's contacts itself, so a score computed in R is not drawn.

## Reading what it shows into R

`import()` of a view reads the block it shows, at its resolution, into a `HiCExperiment` — the contacts on screen, to work on in R:

```r
mcool <- system.file("extdata", "yeast_II-III.mcool", package = "chromosomix")
view <- chromosomix(mcool, focus = "II:100001-300000", resolution = 4000)
hic <- import(view)
import(zoom(refocus(view, "II:150001-250000|III:1-100000"), 8000))
```

The map is read where it is, on this machine; one named by an address is the viewer's to read. A resolution the viewer draws by adding up a file's bins is read at the file's nearest resolution it is a multiple of, with a message. HiCExperiment reads every `~` in a path as your home folder, so a map is read from a path without one: a Windows short name such as `RUNNER~1` is read in its long form, and a folder or file whose own name has a `~` in it is refused — move or link the map elsewhere.

## Bookmarks and marks

```r
domain <- GenomicRanges::GRanges("II:100001-180000")
bookmarks(view) <- GenomicRanges::GRanges("II:180001-200000", label = "a boundary")
marks(view) <- c(
    InteractionSet::GInteractions(domain, domain, kind = "rect"),
    InteractionSet::GInteractions(GenomicRanges::GRanges("II:120001-124000"),
        GenomicRanges::GRanges("II:160001-164000"), kind = "arrowhead"))
```

Bookmarks are a `GRanges` with a `label` column, listed in the viewer's Bookmarks card. Marks are a `GInteractions`, one pair of anchors per mark, with a `kind`: an `"arrowhead"` points at the pixel of its two anchors, a `"rect"` boxes the block of its two anchors, a `"line"` draws guide lines through its first anchor (`axis`: `"vertical"`, `"horizontal"` or `"both"`). A `colour` column sets each mark's colour. A `GRanges` given as marks is a box on the diagonal per range.

## Workspaces

```r
export(view, ChromosomixFile("yeast.chromosomix.json"))
views <- import(ChromosomixFile("yeast.chromosomix.json"))
```

`export()` writes views as a workspace the app opens — one tab per view, with its tracks, bookmarks and marks — and objects of ranges as files in a folder beside it. `import()` reads one the app saved: a view per tab, every file named relative to the workspace.

## A 1D browser

With no map, the first file becomes the view's: a bigWig opens a genome browser over its assembly, with the rest as its tracks.

```r
chromosomix(
    tracks = file.path(yeast, c("Yeast_ATAC.bw", "Yeast_ChIP_Pol2-vs-input.bw", "Yeast_annotations.gtf")),
    locus = "IV:400,001-460,000",
    height = 540
)
```

## In Shiny

```r
library(shiny)
library(chromosomix)

map <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast/Yeast_microC_G2M_1kb.cool"

ui <- fluidPage(
    textInput("where", "Go to", "IV:1150001-1300000"),
    actionButton("go", "Go"),
    chromosomixOutput("view", height = "800px"),
    verbatimTextOutput("range")
)

server <- function(input, output, session) {
    output$view <- renderChromosomix(chromosomix(map, focus = "IV:1000001-1400000"))
    observeEvent(input$go, chromosomix_goto(chromosomixProxy("view"), input$where))
    output$range <- renderText(as.character(input$view_range))
}

shinyApp(ui, server)
```

![The Shiny app above after a press on Go: the Go to box holding IV:1150001-1300000, the widget's map gone to IV:1,150,001-1,300,000, and under it the range the viewer reports back to R, IV:1150001-1300000.](../../../assets/screens/embed/r-shiny-app.webp)

- `chromosomixOutput()` places the widget (`"100%"` wide, `"600px"` high by default); `renderChromosomix()` draws a view, as a new frame each time.
- `chromosomixProxy("view")` drives the widget on screen without redrawing it: pass it to `chromosomix_goto()`, `chromosomix_navigate()` or `chromosomix_add()` in place of a view.
- The viewer reports back as inputs named after the output, here `view`:

| Input | What it is |
| --- | --- |
| `input$view_range` | where the reader is, as a `GRanges` counted from 1: the block of the map, rows then columns, or the 1D browser's locus |
| `input$view_state` | where the view is: a list of the keys a link carries (`uri`, `view`, `region`, `locus`…), `NULL` on the landing page. It changes as the reader moves from block to block and changes the scale |
| `input$view_rendered` | the report of the last finished picture: what is drawn, at which resolution |
| `input$view_version` | the viewer's version, once its frame is up |
| `input$view_notice` | what the frame could not do — a viewer too old to take files |
| `input$view_height` | the height in pixels the reader left the widget at with the grip under it |

`input$view_state` is written as a link writes it, so its `region` counts from 0; `input$view_range` counts from 1, as the rest of the package does.

A fuller app comes with the package: `shiny::runApp(system.file("examples", "app.R", package = "chromosomix"))`.

## At the console

`chromosomixSession()` draws a view in the RStudio viewer or a browser and keeps a line open to it, so R reads where the reader has taken it and moves it in place:

```r
session <- chromosomixSession(mcool, focus = "II:1-400000")
# … move the view by hand, then:
range(session)        # where the reader is, as a GRanges
hic <- import(session) # the contacts on screen
chromosomix_goto(session, "III:1-200000")
close(session)
```

What the viewer says reaches R when R is idle, as it does in Shiny. A session is rtracklayer's `BrowserSession` for this viewer, so `browseGenome(peaks, "Chromosomix")` draws ranges in it, `track(session, "peaks") <- peaks` adds a track, and `browserView(session, range)` moves it. The viewer leaves pan and zoom out of its state, so `range()` of a map is the block the reader read, which they move with the locus box, the overview or a bookmark.

## Files on this machine

This R session serves a path to the viewer by byte range, from `127.0.0.1`, while R is idle. Nothing is uploaded.

- The file's folder is served, so sidecars beside it (`.bai`, `.fai`, `.tbi`, `.px2`) are found. Nothing else is served but what its links point to, and never a name starting with a dot.
- A link is followed, with its index read from beside the link, as DataLad and git-annex files need.
- `serve(file)` returns the address the viewer reads a local file at; `address(file)` keeps an address and serves a path.

:::caution[A rendered page draws local files only while R runs]
A Knit or a `quarto render` ends once the page is written, so a page for other people names its files by address: `https://`, `s3://`, `gs://`, a Dropbox or Google Drive share. Knitting warns at the first local file served. Objects of ranges are carried in the page, and draw.
:::

Behind RStudio Server, only a viewer this session serves (`install_viewer()`'s, or a built `dist/`) reads local files. `CHROMOSOMIX_PUBLIC_URL`, with `{port}` where the port goes, names any other way in.

## Which viewer

`viewer =`, or the option `chromosomix.viewer`, names the build in the frame:

| `viewer =` | The build |
| --- | --- |
| nothing | `CHROMOSOMIX_VIEWER` if it is set, else a build fetched by `install_viewer()`, else https://chromosomix.app/ |
| a version, `"0.17.0"` | that release, kept for good at `https://chromosomix.app/v/v0.17.0/`: what a page that must draw the same picture next year names |
| an address | any build, a lab's own copy of the viewer among them |
| a folder | a built `dist/` on this machine, served beside the data |

**Tracks need a viewer from 0.17.0 on, and objects of ranges one from 0.22.0 on.** An older build draws the map but nothing it cannot take, and says so above the frame (in Shiny, as `input$<id>_notice`); naming an older release warns at once.

**With files on this machine, prefer a build served beside them.** `install_viewer()` fetches the viewer from npm once (checked with openssl, if installed) and caches it in R's user cache directory, or `CHROMOSOMIX_CACHE`, so the page works offline. `install_viewer("0.19.0")` fetches a given release; a knitted page names it by its release's address on the site. Otherwise Chrome asks the reader once to let the site reach this machine.

## The examples

`vignette("chromosomix")` is the package's tour, on a yeast `.mcool` it carries. `system.file("examples", "demo.Rmd", package = "chromosomix")` is an R Markdown page of the yeast demo. The widget is an embed, which keeps and drops what [an embedded view](/embed/web-page/) does; the package's notes are in [its README](https://github.com/js2264/chromosomix/blob/main/widgets/r/README.md).
