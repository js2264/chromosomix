# The package's classes (SPECS §21.5).

#' A view in the chromosomix viewer
#'
#' A `ChromosomixView` is what [chromosomix()] makes: a description of what the
#' viewer shows - a contact map and the maps beside it, the block of it to
#' read, the tracks next to it, a 1D browser's locus, the scale and the colours
#' - which is drawn as the viewer itself wherever it is printed: in the RStudio
#' viewer or a browser at the console, on an R Markdown or Quarto page, in a
#' Shiny app ([renderChromosomix()]). Describing a view reads no file and opens
#' no port; drawing it does.
#'
#' It extends [S4Vectors::Annotated], so [S4Vectors::metadata()] holds
#' whatever a user wants to keep beside it, and its parts are read and
#' changed with the generics a Bioconductor user knows - HiCExperiment's
#' [HiCExperiment::focus()], [HiCExperiment::refocus()],
#' [HiCExperiment::resolution()] and [HiCExperiment::zoom()],
#' rtracklayer's [rtracklayer::track()] and [rtracklayer::trackNames()],
#' BiocGenerics' [BiocGenerics::fileName()] and [base::range()] - and with
#' [bookmarks()] and [marks()]. [BiocIO::import()] of a view reads the
#' contacts it shows into a `HiCExperiment`, and [BiocIO::export()] writes it
#' as a workspace the app opens ([ChromosomixFile]).
#'
#' Every coordinate is counted as a GRanges counts, from 1 with both ends
#' included: `"IV:1000001-1400000"` is the 400 kb that starts at base
#' 1,000,001, as the viewer's locus box writes it.
#'
#' @slot maps A [S4Vectors::SimpleList] of the maps the view opens: the first
#'   is the view's own, and the others are the deck beside it. Each is a path
#'   or an address, or a BiocFile.
#' @slot tracks A named [S4Vectors::SimpleList] of the tracks beside the map,
#'   in order: files, and objects of ranges sent as bytes.
#' @slot focus The block of the map the view reads, as HiCExperiment writes a
#'   focus - `"II:1-100000"`, or `"II:1-100000|III:1-50000"` for an
#'   off-diagonal block, rows then columns - or empty for the whole map.
#' @slot window A window inside the focus the map opens zoomed to, which the
#'   reader can pan out of, or empty.
#' @slot locus The 1D browser's window, or empty.
#' @slot resolution The bin size the map is drawn at, in base pairs, or
#'   empty.
#' @slot keys The other keys of the view, as the app's address bar spells
#'   them: `transform`, `colormap`, `balance`, `oe`, `view`, ....
#' @slot bookmarks A GRanges of places kept beside the view, with columns
#'   `label` and `resolution`.
#' @slot marks A GInteractions of marks drawn on the map: arrowheads at a
#'   pixel, rectangles over a block and guide lines, as column `kind` says.
#' @slot viewer The build of the viewer in the frame; see
#'   [resolve_viewer()].
#' @slot options The widget's `title`, `width`, `height` and `elementId`.
#' @return `show()` prints what the view shows - and, in an interactive
#'   session, draws it - and returns the view, invisibly.
#'   `as(view, "htmlwidget")`: the htmlwidget the view is drawn as.
#' @seealso [chromosomix()], which makes one.
#' @examples
#' view <- chromosomix("https://example.org/sample.mcool",
#'     focus = "chr2:10000001-14000000", resolution = 5000)
#' view
#' focus(view)
#' range(view)
#' @aliases ChromosomixView
#' @exportClass ChromosomixView
#' @importClassesFrom S4Vectors Annotated SimpleList
#' @importClassesFrom GenomicRanges GRanges
#' @importClassesFrom InteractionSet GInteractions
setClass("ChromosomixView",
    contains = "Annotated",
    slots = c(
        maps = "SimpleList",
        tracks = "SimpleList",
        focus = "character",
        window = "character",
        locus = "character",
        resolution = "numeric",
        keys = "list",
        bookmarks = "GRanges",
        marks = "GInteractions",
        viewer = "character",
        options = "list"
    ),
    prototype = prototype(
        maps = S4Vectors::SimpleList(),
        tracks = S4Vectors::SimpleList(),
        bookmarks = GenomicRanges::GRanges(),
        marks = InteractionSet::GInteractions(GenomicRanges::GRanges(),
            GenomicRanges::GRanges()),
        options = list(title = "chromosomix", width = "100%", height = 600,
            elementId = NULL)
    )
)

setValidity("ChromosomixView", function(object) {
    problems <- character()
    for (name in c("focus", "window", "locus", "viewer")) {
        if (length(methods::slot(object, name)) > 1L) {
            problems <- c(problems, sprintf("`%s` is one string, or none.",
                name))
        }
    }
    resolution <- object@resolution
    if (length(resolution) > 1L ||
        (length(resolution) == 1L && !(is.finite(resolution) &&
            resolution > 0))) {
        problems <- c(problems,
            "`resolution` is one bin size in base pairs, or none.")
    }
    if (length(object@tracks) > 0L && (is.null(names(object@tracks)) ||
        anyDuplicated(names(object@tracks)))) {
        problems <- c(problems, "Every track has a name of its own.")
    }
    if (length(problems) == 0L) TRUE else problems
})

#' A chromosomix workspace file
#'
#' A workspace is every tab of a window of the app in one file,
#' `<name>.chromosomix.json`: each tab's view, its tracks, its bookmarks and
#' the marks drawn on its map - what the app's save button writes, and what
#' it opens dropped on its window or from `?config=<address>`.
#' `ChromosomixFile()` names one, for [BiocIO::import()], which reads it into
#' a list of [ChromosomixView]s, and [BiocIO::export()], which writes views as
#' one.
#'
#' A workspace written here opens in the app: each view is a tab, its maps
#' and tracks named by address or by a path relative to the workspace, and the
#' tracks an R session holds in memory written beside it as BED, bedGraph or
#' BEDPE files. A local path is a file the app asks its reader for, as it asks
#' for any local file a workspace names (SPECS §8.6).
#'
#' @param resource The workspace's path or address.
#' @return `ChromosomixFile()`: a `ChromosomixFile`.
#' @seealso [import,ChromosomixFile,ANY,ANY-method] and
#'   [export,ChromosomixView,ChromosomixFile,ANY-method].
#' @examples
#' file <- ChromosomixFile(tempfile(fileext = ".chromosomix.json"))
#' file
#' @exportClass ChromosomixFile
#' @importClassesFrom BiocIO BiocFile
setClass("ChromosomixFile", contains = "BiocFile")

#' @rdname ChromosomixFile-class
#' @export
ChromosomixFile <- function(resource) {
    new("ChromosomixFile", resource = resource)
}

#' @rdname ChromosomixViewList
#' @exportClass ChromosomixViewList
setClass("ChromosomixViewList", contains = "SimpleList",
    prototype = prototype(elementType = "ChromosomixView"))
