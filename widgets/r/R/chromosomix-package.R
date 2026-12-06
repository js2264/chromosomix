#' chromosomix: the chromosomix viewer, from R
#'
#' The chromosomix viewer (<https://chromosomix.app/>) - a contact map with
#' its tracks, a 1D genome browser or a 3D model of a genome - at the
#' console, on an R Markdown or Quarto page and in a Shiny app, described and
#' read with Bioconductor's own classes:
#'
#' * [chromosomix()] describes a view, a [ChromosomixView], drawn wherever it
#'   is printed; [focus()], [resolution()], [track()], [bookmarks()] and
#'   [marks()] read and change it, and [chromosomix_goto()] and its siblings
#'   move it;
#' * [import()] of a view reads the contacts it shows into a
#'   [HiCExperiment::HiCExperiment];
#' * [chromosomixSession()] draws a view the console keeps driving and
#'   reading as its reader moves it - rtracklayer's [browseGenome()] for this
#'   viewer;
#' * [ChromosomixFile] reads and writes the app's workspaces;
#' * [chromosomixOutput()] puts a view in Shiny, where it reports where the
#'   reader has taken it.
#'
#' Files on this machine are served to the viewer by byte range from this R
#' session ([serve()]); nothing is uploaded. The vignette,
#' `vignette("chromosomix")`, walks through all of it on a small yeast map
#' the package carries; `system.file("examples", package = "chromosomix")`
#' holds an R Markdown page and a Shiny app.
#'
#' @keywords internal
#' @import methods
#' @importFrom Seqinfo seqnames
"_PACKAGE"
