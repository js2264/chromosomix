# The contacts a view shows, read into R (SPECS §21.5): the block of its map
# the view reads, at its resolution, as HiCExperiment reads a map.

#' Read the contacts a view shows
#'
#' `import()` of a [ChromosomixView] reads the block of its map the view
#' reads - its [focus()], at its [resolution()] - into a
#' [HiCExperiment::HiCExperiment], as [HiCExperiment::import()] reads a
#' `.cool`, an `.mcool`, a `.hic` or a HiC-Pro matrix: what the viewer shows,
#' to work on in R. A view with no focus reads the whole map, and one with no
#' resolution reads the file's first, or the one its address names
#' (`"x.mcool::/resolutions/5000"`).
#'
#' The map is read where it is, on this machine; one named by an address is
#' read by the viewer, not here. A resolution the view draws by adding up a
#' file's bins - a multiple of one of its resolutions - is read at the
#' file's resolution nearest it that it is a multiple of, with a message.
#'
#' @param con A [ChromosomixView], or a [ChromosomixSession]: the view the
#'   reader is looking at.
#' @param format,text Not used.
#' @param ... Passed to HiCExperiment's `import()`: `metadata`,
#'   `pairsFile`, ....
#' @return A [HiCExperiment::HiCExperiment].
#' @examples
#' mcool <- system.file("extdata", "yeast_II-III.mcool",
#'     package = "chromosomix")
#' view <- chromosomix(mcool, focus = "II:100001-300000", resolution = 4000)
#' hic <- import(view)
#' hic
#'
#' ## The view's block, at a resolution it adds the file's bins up to.
#' import(zoom(view, 8000))
#' @name import-ChromosomixView
#' @aliases import,ChromosomixView,ANY,ANY-method
NULL

#' @rdname import-ChromosomixView
#' @export
setMethod("import", c("ChromosomixView", "ANY", "ANY"),
    function(con, format, text, ...) {
        if (length(con@maps) == 0L) {
            stop("This view has no map to read: it is a 1D browser of ",
                "its tracks.", call. = FALSE)
        }
        file <- .contacts_file(con@maps[[1]])
        args <- list(file)
        if (length(con@focus)) args$focus <- con@focus
        resolution <- if (length(con@resolution)) con@resolution else
            HiCExperiment::resolution(file)
        if (!is.null(resolution)) {
            read <- .readable_resolution(file, resolution)
            # A `.cool` is read at the one resolution it holds, which is not
            # named: named, HiCExperiment looks for it as an `.mcool` keeps it.
            if (!.is_single_cool(file)) args$resolution <- read
        }
        do.call(BiocIO::import, c(args, list(...)))
    })

# A map as HiCExperiment names one, from a path or a file of its own: the
# resolution an `.mcool`'s address names is the file's.
.contacts_file <- function(x) {
    if (is(x, "CoolFile") || is(x, "HicFile") || is(x, "HicproFile")) {
        return(x)
    }
    if (is(x, "PairsFile")) {
        stop("import() of a view reads a contact matrix. A .pairs ",
            "file is read as a GInteractions by import(PairsFile(path)).",
            call. = FALSE)
    }
    path <- .source_path(x)
    if (!is.character(path) || .has_scheme(path)) {
        stop(path, " is an address, read by the viewer: import() reads a ",
            "map on this machine.", call. = FALSE)
    }
    at <- regexpr("::", path, fixed = TRUE)
    group <- if (at < 0) "" else substr(path, at + 2L, nchar(path))
    file <- path.expand(if (at < 0) path else substr(path, 1L, at - 1L))
    found <- regmatches(group, regexec("resolutions/([0-9]+)", group))[[1]]
    resolution <- if (length(found)) as.numeric(found[[2]]) else NULL
    if (!file.exists(file)) {
        stop(file, " is not a file on this machine.", call. = FALSE)
    }
    file <- .without_tilde(file)
    extension <- tolower(sub("^.*\\.", "", sub("\\.(gz|bgz)$", "", file)))
    switch(extension,
        cool = ,
        mcool = HiCExperiment::CoolFile(file, resolution = resolution),
        hic = HiCExperiment::HicFile(file, resolution = resolution),
        pairs = stop("import() of a view reads a contact matrix. A ",
            ".pairs file is read as a GInteractions by ",
            "import(PairsFile(path)).", call. = FALSE),
        matrix = stop("A HiC-Pro matrix is read with its bins: name the ",
            "map HicproFile(matrix, bed = bins).", call. = FALSE),
        stop(basename(file), " is not a map HiCExperiment reads: a .cool, ",
            ".mcool, .hic or HiC-Pro matrix.", call. = FALSE))
}

# A path HiCExperiment reads as it is given. HiCExperiment takes every `~` in
# a path for the home directory, not only a leading one, and Windows writes
# one into each short name it gives a long one - the temporary directory is
# `C:\Users\RUNNER~1\AppData\Local\Temp\...` on a runner - so such a path is
# given in its long form; one that still holds a `~` is refused, said why,
# rather than read as a file that is not there.
.without_tilde <- function(file) {
    if (!grepl("~", file, fixed = TRUE)) return(file)
    file <- normalizePath(file, winslash = "/", mustWork = TRUE)
    if (grepl("~", file, fixed = TRUE)) {
        stop(file, " has a ~ in it, which HiCExperiment reads as the home ",
            "directory wherever it is: import() reads the map from a path ",
            "without one.", call. = FALSE)
    }
    file
}

# A resolution the file holds: the one asked for, or the coarsest of the
# file's that it is a multiple of - the nearest it - said in a message.
.readable_resolution <- function(file, resolution) {
    available <- .held_resolutions(file)
    if (length(available) == 0L || resolution %in% available) {
        return(resolution)
    }
    divisors <- available[resolution %% available == 0]
    if (length(divisors) == 0L) {
        held <- paste(.whole_number(available), collapse = ", ")
        stop(basename(BiocIO::resource(file)), " has no resolution ",
            .whole_number(resolution), " is a multiple of: it holds ", held,
            ".", call. = FALSE)
    }
    read <- max(divisors)
    message("The view draws bins of ", .whole_number(resolution), ", which ",
        basename(BiocIO::resource(file)), " does not hold: read at ",
        .whole_number(read), ".")
    read
}

# The resolutions a file holds, or none for one HiCExperiment cannot list:
# read without the line HiCExperiment prints of them, with `cat()`.
.held_resolutions <- function(file) {
    held <- NULL
    utils::capture.output(held <- tryCatch(
        suppressMessages(HiCExperiment::availableResolutions(file)),
        error = function(e) NULL))
    as.numeric(held)
}

# Whether a map is a `.cool`, which holds one resolution at its root, rather
# than an `.mcool`, which holds each of its own under `/resolutions`.
.is_single_cool <- function(file) {
    if (!is(file, "CoolFile")) return(FALSE)
    path <- path.expand(BiocIO::resource(file))
    groups <- tryCatch(rhdf5::h5ls(path, recursive = FALSE)[["name"]],
        error = function(e) character())
    length(groups) > 0L && !"resolutions" %in% groups
}
