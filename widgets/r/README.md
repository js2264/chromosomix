# chromosomix for R

The [chromosomix](https://chromosomix.app/) viewer in R, as Bioconductor
speaks: a contact map with its tracks, a 1D genome browser or a 3D model -
the app itself, its side panels and its gestures - opened on a path, a
HiCExperiment file or a `HiCExperiment`, with `GRanges` and `GInteractions`
beside it, drawn at the console, on an R Markdown or Quarto page or in a
Shiny app, and read back into a `HiCExperiment`.

```r
library(chromosomix)

yeast <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast"
view <- chromosomix(
    file.path(yeast, "Yeast_microC_G2M_1kb.cool"),
    focus = "IV:1000001-1400000",
    tracks = list(ATAC = file.path(yeast, "Yeast_ATAC.bw"),
        peaks = GenomicRanges::GRanges("IV:1105001-1106000")),
    transform = "log10"
)
view                      # drawn: the viewer itself
focus(view)               # "IV:1000001-1400000", counted from 1
view <- zoom(refocus(view, "IV:1100001-1300000"), 2000)

hic <- import(chromosomix(
    system.file("extdata", "yeast_II-III.mcool", package = "chromosomix"),
    focus = "II:100001-300000", resolution = 4000))   # a HiCExperiment
```

The vignette, `vignette("chromosomix")`, walks through it. The package's
examples are `system.file("examples", "demo.Rmd", package = "chromosomix")`,
an R Markdown page, and
`shiny::runApp(system.file("examples", "app.R", package = "chromosomix"))`,
the same map in Shiny.

## Install

```r
# from R-universe, which builds it from the repository with the app's
# version; its Bioconductor dependencies come from Bioconductor
install.packages("chromosomix",
    repos = c("https://js2264.r-universe.dev", BiocManager::repositories()))
# or from GitHub
remotes::install_github("js2264/chromosomix", subdir = "widgets/r",
    repos = BiocManager::repositories())
# or, from a clone of the repository
BiocManager::install(c("HiCExperiment", "InteractionSet", "rtracklayer"))
install.packages("widgets/r", repos = NULL, type = "source")
```

Nothing is uploaded: the viewer reads every file from where it is, by byte
range.

## A view

`chromosomix()` returns a `ChromosomixView`, an S4 value extending
`S4Vectors::Annotated`, drawn as the viewer wherever it is printed. It opens
on a contact map - a path or an address, a `CoolFile`, `HicFile`,
`HicproFile` or `PairsFile`, a `HiCExperiment` (its file at its focus and
resolution, its topological features as tracks) - or on nothing, for a 1D
browser of its tracks. Its parts are read and changed with the generics
Bioconductor users know: `focus()`, `refocus()`, `resolution()`,
`resolutions()`, `zoom()`, `fileName()`, `range()`, `track()`,
`trackNames()`, `metadata()`, and `bookmarks()` and `marks()`.

**Coordinates are counted as a `GRanges` counts**, from 1 with both ends
included: `"IV:1000001-1400000"` is what the viewer's locus box writes. A
focus is HiCExperiment's, `"II:1-100000|III:1-50000"` for an off-diagonal
block (rows, then columns), or a `GRanges` of one range or two.

A track is a path, an address, a `BiocFile` (`BigWigFile`, `BEDFile`, ...),
a `BamFile` or `TabixFile` whose index goes with it - or ranges the session
holds, sent to the viewer as a file's bytes: a `GRanges` (BED, or bedGraph),
a `GRangesList` (BED12), a `GInteractions` or `Pairs` (BEDPE, drawn on the
map too), a coverage `RleList`.

`import(view)` reads the contacts the view shows into a `HiCExperiment`;
`export(views, ChromosomixFile("x.chromosomix.json"))` writes views as a
workspace the app opens, and `import()` of one reads the app's own.

## Moving it

Of a view before it is drawn, requests are changes to it; of one on screen
- through `chromosomixProxy()` in Shiny, or a session at the console - they
are sent to it, made in order, each once the one before it is done:

```r
chromosomix(map, tracks = c("ATAC.bw", "MNase.bw")) |>
    chromosomix_goto("IV:1150001-1300000") |>            # a block, or a locus
    chromosomix_navigate(transform = "log2", oe = TRUE) |>  # any key; NULL removes one
    chromosomix_add("Yeast_structure.g3d.gz")              # a track, a map, a 3D model
```

In Shiny, what the viewer says comes back as inputs: `input$<id>_range`
(where the reader is, a `GRanges`), `_state`, `_rendered`, `_version`,
`_height`, `_notice`:

```r
output$view <- renderChromosomix(chromosomix(map, focus = "IV:1000001-1400000"))
observeEvent(input$go, chromosomix_goto(chromosomixProxy("view"), input$where))
output$where <- renderPrint(input$view_range)
```

At the console, `chromosomixSession()` draws a view and keeps a WebSocket
open to it on the session's own server: `range(session)` is where the reader
has moved it, `import(session)` the contacts on screen, and the requests move
it in place. It is rtracklayer's `BrowserSession` for this viewer:
`browseGenome(ranges, "Chromosomix")` draws ranges in it.

## Files on this machine

A path on this machine is served to the viewer by byte range from this R
session, from a small server on `127.0.0.1` (`serve()`). The directory a file
is named in is what is served, under a random token, so a file's sidecars -
`.bai`, `.fai`, `.tbi`, `.px2` - are read from beside it. Nothing outside it
is served but what a link in it points to, and no name that starts with a dot.
A `::` after a container names a group in it: `"sample.mcool::/resolutions/5000"`.

The server answers while R is idle: at the console, in RStudio, under Shiny.
**A rendered page that names local files draws them only while the R session
that rendered it runs**, so a page for others names its files by address.
Behind RStudio Server the server is reached through RStudio's own proxy (with
rstudioapi installed); `CHROMOSOMIX_PUBLIC_URL` names any other way in, with
`{port}` where the port goes.

## Which viewer

`viewer =` - or the option `chromosomix.viewer` - names the build in the
frame: nothing for `CHROMOSOMIX_VIEWER`, else a build `install_viewer()`
fetched, else https://chromosomix.app/; a release (`"0.21.0"`, kept for ever
at `https://chromosomix.app/v/v0.21.0/`); any address; a built `dist/` on this
machine. Tracks need a viewer from 0.17.0 on, and ranges sent as bytes one
from 0.22.0 on; an older release named is warned of.

## How it works

A view is drawn as the viewer's embed (`?embed=1`, SPECS §21 in the
repository) in an `<iframe>`, whose `postMessage` channel carries
`chromosomix:navigate`, `chromosomix:where` and `chromosomix:add` in and
`chromosomix:state` and `chromosomix:rendered` out; the view is in the
frame's fragment, or, with bookmarks and marks, the whole tab as a shared
link carries one. The Jupyter widget in `widgets/python/` is the same frame
and the same conversation.

## Licence

GPL (>= 3), as chromosomix.
