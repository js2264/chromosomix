# chromosomix for R

The [chromosomix](https://chromosomix.app/) viewer as an htmlwidget: a contact map with its tracks,
a 1D genome browser or a 3D model on an R Markdown page, a Quarto page, the RStudio viewer or a
Shiny app — the app itself, its side panels and its gestures — driven from R, and in Shiny telling R
where the reader has taken it.

```r
library(chromosomix)

yeast <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast"
chromosomix(
  file.path(yeast, "Yeast_microC_G2M_1kb.cool"),
  region = "IV:1000000-1400000",
  tracks = file.path(yeast, c("Yeast_ATAC.bw", "Yeast_annotations.gtf")),
  transform = "log10"
)
```

The package's examples walk through it on the repository's yeast demo:
`system.file("examples", "demo.Rmd", package = "chromosomix")`, an R Markdown page, and
`shiny::runApp(system.file("examples", "app.R", package = "chromosomix"))`, the same map in Shiny.

## Install

```r
install.packages("chromosomix", repos = c("https://js2264.r-universe.dev", "https://cloud.r-project.org"))
# or
remotes::install_github("js2264/chromosomix", subdir = "widgets/r")
# or, from a clone of the repository
install.packages("widgets/r", repos = NULL, type = "source")
```

R-universe builds it from the repository; it carries the app's version.

It needs htmlwidgets, httpuv and jsonlite. Nothing is uploaded: the viewer reads every file from where
it is, by byte range.

## Files

A file is an **address** — any the app opens: `https://`, `s3://`, `gs://`, a Dropbox or Google Drive
share — or a **path on this machine**, which this R session serves to the viewer by byte range from a
small server on `127.0.0.1` (`serve()`). The directory a file is named in is what is served, under a
random token, so a file's sidecars — `.bai`, `.fai`, `.tbi`, `.px2` — are read from beside it as the
app expects. Nothing outside that directory is served but what a link in it points to, and no name
that starts with a dot (`.git`, `.ssh`). A file is served by the name you give it, a link as itself,
so a DataLad or git-annex file — a link into `.git/annex` — has its `.bai` read from beside the link.
A `::` after a container names a group in it, as in the app: `"sample.mcool::/resolutions/5000"`.

The server answers while R is idle: at the console, in RStudio, under Shiny. **A rendered page that
names local files draws them only while the R session that rendered it runs**, and a Knit or
`quarto render` session ends as soon as the page is written, so a page for others names its files by
address. Knitting, the first local file served says so in a warning, once a session; and a viewer
fetched by `install_viewer()` is named by its release's permanent address on the site,
`https://chromosomix.app/v/v<version>/`, rather than served from a session about to end.

Behind RStudio Server the server is reached through RStudio's own proxy (with rstudioapi installed);
`CHROMOSOMIX_PUBLIC_URL` names any other way in, with `{port}` where the port goes. **Behind RStudio
Server only a viewer served by the session reads local files** — `install_viewer()`'s, or a built
`dist/` — because RStudio's proxy asks for its login, and the public site's requests to it do not carry
it.

## Which viewer

`viewer =` — or the option `chromosomix.viewer` — names the build in the frame:

| `viewer =` | the build |
|---|---|
| nothing | `CHROMOSOMIX_VIEWER` if set, else a build fetched by `install_viewer()` (while knitting, its release's permanent address on the site), else https://chromosomix.app/ |
| `"0.17.0"` | that release, kept for ever at `https://chromosomix.app/v/v0.17.0/` — what a page that must draw the same picture next year names |
| an address | any build, a lab's own copy of the npm package's `dist/` among them |
| a directory | a built `dist/` on this machine, served beside the data |

**Tracks need a viewer from 0.17.0 on.** The frame takes the files a widget adds — its `tracks`, and
`chromosomix_add()` — through a message the viewer learned in 0.17.0. An older build draws the map and
nothing it adds, and says so above the frame (and, in Shiny, as `input$<id>_notice`); naming an older
release warns when the widget is made.

**With files on this machine, prefer a build served beside them.** `install_viewer()` fetches the npm
package once into R's user cache directory; every widget after uses it, so the app and the data are one
origin and the page works offline. The site in the frame reading `http://127.0.0.1` works too, but
Chrome asks the reader once to let the page reach this machine. The tarball is checked against the
sha512 npm gives for it where the openssl package is installed, and put in place whole or not at all.

## Driving it

Laid on a widget before it is drawn, which is how a static page moves its views:

```r
chromosomix(map, tracks = c("ATAC.bw", "MNase.bw")) |>
  chromosomix_goto("IV:1150000-1300000") |>          # a region — or a locus, in the 1D browser
  chromosomix_navigate(transform = "log2", oe = TRUE) |> # any key the address bar carries; NULL removes one
  chromosomix_add("Yeast_structure.g3d.gz")            # the header's +: a track, a map, a 3D model
```

Or, in Shiny, of a widget on screen, through a proxy; what the viewer says comes back as inputs:

```r
output$view <- renderChromosomix(chromosomix(map, region = "IV:1000000-1400000"))
observeEvent(input$go, chromosomix_goto(chromosomixProxy("view"), input$where))
output$region <- renderText(input$view_state$region)   # also input$view_rendered, _version, _notice
```

Each request is made in order, once the one before it is done: a locus asked for after tracks were
added is the locus on those tracks. Moves in a row are laid on as one; additions never are. A
request through a proxy is sent after the outputs of the same flush, and one that reaches the page
before its widget is drawn waits for it.

A key takes one value, written as the address bar writes it — `genomes = "a,b"`, not a vector — and
`uri`, `uri2` and each of a deck's `maps` are files, served like any other. With no map, `locus` (or
`region`) and the other keywords are laid on once the tracks are in.

The reader can change the widget's height with the grip under the frame, by dragging it or with the
arrow keys; a double click puts back the `height` it was given. In Shiny the height they leave it at
comes back as `input$<id>_height`, in pixels.

## How it works

The widget is the viewer's embed (`?embed=1`, SPECS §21 in the repository) in an `<iframe>`. Its
`postMessage` channel carries `chromosomix:navigate`, `chromosomix:where` and `chromosomix:add` from the
page and `chromosomix:state` and `chromosomix:rendered` back; the view the widget opens on is in the
frame's fragment, as a link to the app carries it. The Jupyter widget in `widgets/python/` is the same
frame and the same conversation.

## Licence

GPL (>= 3), as chromosomix.
