# The package's own generics, and the ones it takes from Bioconductor
# packages - re-exported, so `library(chromosomix)` is enough to use them.

#' @rdname bookmarks
#' @export
setGeneric("bookmarks", function(x) standardGeneric("bookmarks"))

#' @rdname bookmarks
#' @export
setGeneric("bookmarks<-",
    function(x, value) standardGeneric("bookmarks<-"))

#' @rdname bookmarks
#' @export
setGeneric("marks", function(x) standardGeneric("marks"))

#' @rdname bookmarks
#' @export
setGeneric("marks<-", function(x, value) standardGeneric("marks<-"))

# The generics a ChromosomixView and a ChromosomixSession answer to,
# re-exported so that `library(chromosomix)` is enough to call them.

#' @importFrom BiocIO import
#' @return As each generic's own page says; of a [ChromosomixView], as
#'   [ChromosomixView-accessors], [import-ChromosomixView] and
#'   [ChromosomixFile-io] say, and of a [ChromosomixSession], as its page
#'   says.
#' @examples
#' mcool <- system.file("extdata", "yeast_II-III.mcool",
#'     package = "chromosomix")
#' view <- chromosomix(mcool, focus = "II:100001-300000")
#' focus(view)
#' resolutions(view)
#' resolution(zoom(view, 8000))
#' trackNames(view)
#' @export
BiocIO::import

#' @importFrom BiocIO export
#' @export
BiocIO::export

#' @importFrom HiCExperiment focus
#' @export
HiCExperiment::focus

#' @importFrom HiCExperiment focus<-
#' @export
HiCExperiment::`focus<-`

#' @importFrom HiCExperiment refocus
#' @export
HiCExperiment::refocus

#' @importFrom HiCExperiment resolution
#' @export
HiCExperiment::resolution

#' @importFrom HiCExperiment resolutions
#' @export
HiCExperiment::resolutions

#' @importFrom HiCExperiment zoom
#' @export
HiCExperiment::zoom

#' @importFrom BiocGenerics fileName
#' @export
BiocGenerics::fileName

#' @importFrom rtracklayer track
#' @export
rtracklayer::track

#' @importFrom rtracklayer track<-
#' @export
rtracklayer::`track<-`

#' @importFrom rtracklayer trackNames
#' @export
rtracklayer::trackNames

#' @importFrom rtracklayer browseGenome
#' @export
rtracklayer::browseGenome

#' @importFrom rtracklayer browserSession
#' @export
rtracklayer::browserSession

#' @importFrom rtracklayer browserView
#' @export
rtracklayer::browserView

#' @importFrom rtracklayer browserViews
#' @export
rtracklayer::browserViews

#' @importFrom rtracklayer activeView
#' @export
rtracklayer::activeView

#' @importFrom S4Vectors metadata
#' @export
S4Vectors::metadata
