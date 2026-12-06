# A view, described (SPECS §21.5): what `chromosomix()` makes, what its
# accessors read and change, and how it says what it is.

#' The chromosomix viewer, from R
#'
#' `chromosomix()` describes a view in the chromosomix viewer - a contact map
#' with the maps and tracks beside it, a 1D genome browser, a 3D model next to
#' a map - as a [ChromosomixView], which is drawn as the viewer itself wherever
#' it is printed: the RStudio viewer or a browser at the console, an R Markdown
#' or Quarto page, a Shiny app ([renderChromosomix()]). It is the viewer's own
#' embed in an `<iframe>`, with its side panels and its gestures, driven over
#' its message channel; nothing is uploaded.
#'
#' What it opens on is one of:
#'
#' * a **contact map**, by its path or address (`.cool`, `.mcool`, `.hic`,
#'   `.pairs`, a HiC-Pro `.matrix`; `"x.mcool::/resolutions/5000"` for one
#'   resolution of a multi-resolution file), or as HiCExperiment names one - a
#'   `CoolFile`, `McoolFile`, `HicFile`, `HicproFile` or `PairsFile`. Several
#'   are a deck, the first the view's own and the others beside it;
#' * a **HiCExperiment**: the file it was imported from, at its focus and its
#'   resolution, with its topological features (compartments, borders, loops,
#'   viewpoints) as tracks. The viewer draws the file's contacts and
#'   normalises them itself; a score computed in R (`detrended`, `ratio`, ...)
#'   has no file to be read from, and `oe = TRUE` asks the viewer for
#'   observed / expected;
#' * **nothing** - `NULL`, or ranges or a track file as `map` - for a 1D
#'   genome browser of the tracks alone, whose first track is the tab's.
#'
#' A file is a path on this machine, served to the viewer by byte range from
#' this R session ([serve()]) once the view is drawn, or an address the app
#' opens: `https://`, `s3://`, `gs://`, a Dropbox or Google Drive share. A
#' track is any of those, a BiocFile (`BigWigFile`, `BEDFile`, `GFFFile`, ...)
#' or an Rsamtools file (`BamFile`, `TabixFile`), whose index goes with it - or
#' an object of ranges this session holds: a `GRanges` (a BED, or a bedGraph
#' when it has a numeric `score` and no `name` and no range overlaps another),
#' a `GRangesList` (a BED12 of transcripts), a `GInteractions` or a `Pairs` of
#' `GRanges` (a BEDPE, drawn on the map as arrowheads and boxes as well as
#' beside it), or a coverage `RleList` (a bedGraph). Those are sent to the
#' viewer as a file's bytes, so a knitted page carries them in itself; they
#' need a viewer that takes files from R, from the release after 0.21.0.
#'
#' **Coordinates are counted as a GRanges counts**: from 1, both ends
#' included. `focus = "IV:1000001-1400000"` is the 400 kb from base 1,000,001
#' to base 1,400,000 - the string the viewer's locus box shows for it, and the
#' one HiCExperiment's `focus` takes. A focus is also a `GRanges` of one range,
#' or of two for an off-diagonal block - the rows, then the columns, as
#' `"II:1-100000|III:1-50000"` writes it - or a `GInteractions` of one pair.
#'
#' @param map What the view opens on: a contact map, several (a deck), a
#'   HiCExperiment, or nothing, as above.
#' @param tracks The tracks put beside the map once it is drawn, in order: a
#'   list (named, for [trackNames()]) or a character vector of files and
#'   objects, as above. A map or a 3D model among them opens beside the map,
#'   a workspace as its tabs, as the viewer's `+` opens them.
#' @param focus The block of the map the view reads, counted from 1: a string,
#'   a GRanges of one range or two, or a GInteractions of one pair. With no
#'   focus a map opens whole.
#' @param locus Where a 1D browser is placed, written the same way.
#' @param resolution The bin size to draw the map at, in base pairs: one of
#'   the file's resolutions, or a multiple of one.
#' @param ... Any other key of the view as the app's address bar carries it,
#'   one value each: `transform` (`"log10"`, `"log2"`, `"log1p"`,
#'   `"none"`), `colormap`, `balance`, `vmin`, `vmax`, `oe`, `smooth`,
#'   `view`, .... `region` is `focus`'s other name, counted from 1 too, and
#'   `region2` the columns of an off-diagonal block.
#' @param window A window inside the focus the map opens zoomed to, which the
#'   reader can pan out of to the whole focus.
#' @param bookmarks A GRanges of places to keep beside the view, listed in
#'   the viewer's Bookmarks card; see [bookmarks()].
#' @param marks A GInteractions of marks to draw on the map; see [marks()].
#' @param viewer The build of the viewer in the frame; see
#'   [resolve_viewer()].
#' @param title The frame's title, for a screen reader.
#' @param width,height The widget's size: CSS units, or a number of pixels.
#' @param elementId An id for the widget's element.
#' @return A [ChromosomixView].
#' @seealso [chromosomix_goto()] and its siblings to move a view;
#'   [chromosomixOutput()] for Shiny; [chromosomixSession()] for a view the
#'   console drives as the reader moves it; [ChromosomixFile] to read and write
#'   the app's workspaces.
#' @examples
#' yeast <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast"
#' view <- chromosomix(
#'     file.path(yeast, "Yeast_microC_G2M_1kb.cool"),
#'     focus = "IV:1000001-1400000",
#'     tracks = list(ATAC = file.path(yeast, "Yeast_ATAC.bw")),
#'     transform = "log10"
#' )
#' view
#'
#' ## Ranges this session holds, as tracks: a GRanges and a GInteractions.
#' peaks <- GenomicRanges::GRanges(c("IV:1100001-1102000",
#'     "IV:1250001-1251000"), name = c("p1", "p2"))
#' loops <- InteractionSet::GInteractions(
#'     GenomicRanges::GRanges("IV:1100001-1105000"),
#'     GenomicRanges::GRanges("IV:1250001-1255000"))
#' view <- chromosomix_add(view, peaks = peaks, loops = loops)
#' trackNames(view)
#'
#' ## A 1D genome browser of tracks alone.
#' chromosomix(tracks = file.path(yeast, "Yeast_ATAC.bw"),
#'     locus = "IV:1000001-1100000")
#' @export
chromosomix <- function(map = NULL, tracks = NULL, focus = NULL, locus = NULL,
    resolution = NULL, ..., window = NULL, bookmarks = NULL, marks = NULL,
    viewer = NULL, title = "chromosomix", width = "100%", height = 600,
    elementId = NULL) {
    from <- .map_parts(map, focus = focus, resolution = resolution)
    .make_view(from$maps,
        tracks = c(from$tracks, as.list(.as_sources(tracks))),
        focus = from$focus, locus = locus, resolution = from$resolution, ...,
        window = window, bookmarks = bookmarks, marks = marks,
        viewer = viewer, title = title, width = width, height = height,
        elementId = elementId)
}

# The view every method makes, from maps and everything else. Its maps are
# `.maps`, which no key of the app is: `maps` is the deck's key.
.make_view <- function(.maps, tracks = NULL, focus = NULL, locus = NULL,
    resolution = NULL, ..., window = NULL, bookmarks = NULL, marks = NULL,
    viewer = NULL, title = "chromosomix", width = "100%", height = 600,
    elementId = NULL) {
    keys <- .check_keys(list(...))
    keys <- keys[!vapply(keys, is.null, NA)]
    # `region` is `focus` by its address-bar name; `region2` its columns.
    if (!is.null(keys[["region"]])) {
        if (!is.null(focus)) {
            stop("Give the block as `focus` or as `region`, not both.",
                call. = FALSE)
        }
        focus <- keys[["region"]]
        if (!is.null(keys[["region2"]])) {
            focus <- paste(.focus_text(focus), .as_locus(keys[["region2"]]),
                sep = "|")
        }
    } else if (!is.null(keys[["region2"]])) {
        stop("`region2` names the columns of a block whose rows are `focus`.",
            call. = FALSE)
    }
    keys$region <- NULL
    keys$region2 <- NULL
    if (!is.null(keys[["uri"]])) {
        stop("The map is the first argument, `map`, not a `uri` key.",
            call. = FALSE)
    }
    .check_values(keys)
    tracks <- .as_sources(tracks)
    names(tracks) <- .track_names(tracks)
    new("ChromosomixView",
        maps = .as_sources(.maps, "A map"),
        tracks = tracks,
        focus = .focus_text(focus),
        window = .as_locus(window),
        locus = .as_locus(locus),
        resolution = .as_resolution(resolution),
        keys = keys,
        bookmarks = .as_bookmarks(bookmarks),
        marks = .as_marks(marks),
        viewer = if (is.null(viewer)) character() else as.character(viewer),
        options = list(title = title, width = width, height = height,
            elementId = elementId))
}

# Every key one value, refused by name where it is not.
.check_values <- function(keys) {
    for (key in names(keys)) {
        value <- keys[[key]]
        if (!is.null(value) && length(value) != 1L) {
            stop("`", key, "` is given ", length(value), " values, and a ",
                "key takes one, written as the address bar writes it: ",
                "genomes = \"a,b\" for two genomes.", call. = FALSE)
        }
    }
    invisible(keys)
}

.as_resolution <- function(x) {
    if (is.null(x)) return(numeric())
    x <- as.numeric(x)
    if (length(x) != 1L || !is.finite(x) || x <= 0) {
        stop("A resolution is one bin size, in base pairs.", call. = FALSE)
    }
    x
}

# A name for every track: the one it was given, else its file's, else what
# it holds - each made unique.
.track_names <- function(tracks, taken = character()) {
    given <- names(tracks)
    if (is.null(given)) given <- rep("", length(tracks))
    given[is.na(given)] <- ""
    for (i in seq_along(tracks)) {
        if (nzchar(given[[i]])) next
        given[[i]] <- if (.is_file_source(tracks[[i]])) {
            sub("\\.(gz|bgz)$", "", .source_label(tracks[[i]]))
        } else {
            sprintf("track%d", length(taken) + i)
        }
    }
    utils::tail(make.unique(c(taken, given), sep = "_"), length(given))
}

# ---------------------------------------------------------------------------
# What a view opens on, by what `map` is
# ---------------------------------------------------------------------------

# The parts of a view its map gives: its maps, the tracks it brings, and the
# focus and resolution it opens at where none is given.
setGeneric(".map_parts",
    function(map, focus = NULL, resolution = NULL) {
        standardGeneric(".map_parts")
    },
    signature = "map")

.parts <- function(maps = list(), tracks = list(), focus = NULL,
    resolution = NULL) {
    list(maps = maps, tracks = tracks, focus = focus, resolution = resolution)
}

setMethod(".map_parts", "NULL", function(map, focus, resolution) {
    .parts(focus = focus, resolution = resolution)
})

setMethod(".map_parts", "character", function(map, focus, resolution) {
    .parts(as.list(map), focus = focus, resolution = resolution)
})

setMethod(".map_parts", "list", function(map, focus, resolution) {
    .parts(map, focus = focus, resolution = resolution)
})

setMethod(".map_parts", "List", function(map, focus, resolution) {
    if (.is_inline(map)) return(.browser_parts(map, focus, resolution))
    .parts(as.list(map), focus = focus, resolution = resolution)
})

# A map HiCExperiment names: the file's resolution where a block is read. A
# whole map opens at the resolution the viewer fits it at, as an `.mcool`'s
# file names its finest whether or not it was asked for.
.contacts_parts <- function(map, focus, resolution) {
    if (is.null(resolution) && !is.null(focus)) {
        resolution <- HiCExperiment::resolution(map)
    }
    .parts(list(map), focus = focus, resolution = resolution)
}

#' @importClassesFrom HiCExperiment CoolFile HicFile HicproFile PairsFile
#'   HiCExperiment
setMethod(".map_parts", "CoolFile", function(map, focus, resolution) {
    .contacts_parts(map, focus, resolution)
})

setMethod(".map_parts", "HicFile", function(map, focus, resolution) {
    .contacts_parts(map, focus, resolution)
})

setMethod(".map_parts", "HicproFile", function(map, focus, resolution) {
    .contacts_parts(map, focus, resolution)
})

setMethod(".map_parts", "PairsFile", function(map, focus, resolution) {
    .parts(list(map), focus = focus, resolution = resolution)
})

setMethod(".map_parts", "HiCExperiment", function(map, focus, resolution) {
    if (is.null(focus)) focus <- HiCExperiment::focus(map)
    if (is.null(resolution)) resolution <- HiCExperiment::resolution(map)
    computed <- setdiff(names(HiCExperiment::scores(map)),
        c("count", "balanced"))
    if (length(computed) > 0L) {
        computed <- paste(computed, collapse = ", ")
        message("The viewer draws the file's contacts and balances them ",
            "itself; ", computed, ", computed in R, is not drawn. ",
            "`oe = TRUE` asks it for observed / expected.")
    }
    .parts(list(BiocGenerics::fileName(map)), .feature_tracks(map),
        focus = focus, resolution = resolution)
})

# A HiCExperiment's topological features, as tracks: those that hold
# something, under their own names.
.feature_tracks <- function(x) {
    features <- HiCExperiment::topologicalFeatures(x)
    kept <- vapply(as.list(features), function(feature) {
        .is_inline(feature) && length(feature) > 0L
    }, NA)
    as.list(features)[kept]
}

# A track as `map`: no map, and a 1D browser of it, its first track.
.browser_parts <- function(map, focus, resolution) {
    .parts(tracks = list(map), focus = focus, resolution = resolution)
}

setMethod(".map_parts", "BiocFile", function(map, focus, resolution) {
    .browser_parts(map, focus, resolution)
})

#' @importClassesFrom Rsamtools RsamtoolsFile
setMethod(".map_parts", "RsamtoolsFile", function(map, focus, resolution) {
    .browser_parts(map, focus, resolution)
})

#' @importClassesFrom GenomicRanges GenomicRanges GRangesList
#' @importClassesFrom IRanges RleList
#' @importClassesFrom S4Vectors Pairs List
setMethod(".map_parts", "GenomicRanges", function(map, focus, resolution) {
    .browser_parts(map, focus, resolution)
})

setMethod(".map_parts", "GInteractions", function(map, focus, resolution) {
    .browser_parts(map, focus, resolution)
})

setMethod(".map_parts", "Pairs", function(map, focus, resolution) {
    .browser_parts(map, focus, resolution)
})

setMethod(".map_parts", "ANY", function(map, focus, resolution) {
    .check_source(map, "A map")
})

# ---------------------------------------------------------------------------
# What a view says it is
# ---------------------------------------------------------------------------

# Whether the view is the 1D browser: as its `view` key says, else with no
# map and no block - a block given with no map is of the first track, which
# may be a map.
.shows_browser <- function(view) {
    shown <- view@keys[["view"]]
    if (!is.null(shown)) return(identical(shown, "browser"))
    length(view@maps) == 0L && length(view@focus) == 0L
}

.listing <- function(label, items, limit = 4L) {
    count <- length(items)
    if (count == 0L) return(sprintf("%s(0):", label))
    shown <- utils::head(items, limit)
    more <- if (count > limit) sprintf(" ... and %d more", count - limit)
        else ""
    sprintf("%s(%d): %s%s", label, count, paste(shown, collapse = ", "),
        more)
}

#' @rdname ChromosomixView-class
#' @param object A `ChromosomixView`.
#' @export
setMethod("show", "ChromosomixView", function(object) {
    cat("class: ChromosomixView\n")
    maps <- as.list(object@maps)
    if (length(maps) == 0L) {
        cat("map: none (a 1D browser of its tracks)\n")
    } else {
        cat(sprintf("map: %s\n", .source_path(maps[[1]])))
        if (length(maps) > 1L) {
            cat(.listing("deck", vapply(maps[-1], .source_label, "")), "\n",
                sep = "")
        }
    }
    if (length(object@focus)) cat(sprintf("focus: %s\n", object@focus))
    if (length(object@window)) cat(sprintf("window: %s\n", object@window))
    if (length(object@locus)) cat(sprintf("locus: %s\n", object@locus))
    if (length(object@resolution)) {
        cat(sprintf("resolution: %s\n", .whole_number(object@resolution)))
    }
    tracks <- as.list(object@tracks)
    described <- vapply(seq_along(tracks), function(i) {
        label <- .source_label(tracks[[i]])
        name <- names(tracks)[[i]]
        if (identical(label, name)) name else sprintf("%s (%s)", name, label)
    }, "")
    cat(.listing("tracks", described), "\n", sep = "")
    keys <- object@keys
    if (length(keys)) {
        cat(.listing("keys", sprintf("%s = %s", names(keys),
            vapply(keys, value_text, "")), limit = 6L), "\n", sep = "")
    }
    if (length(object@bookmarks)) {
        cat(sprintf("bookmarks(%d)\n", length(object@bookmarks)))
    }
    if (length(object@marks)) cat(sprintf("marks(%d)\n", length(object@marks)))
    if (length(object@viewer)) cat(sprintf("viewer: %s\n", object@viewer))
    # Drawn where it is shown, as a plot is: at the console, in the viewer.
    if (interactive() && isTRUE(getOption("chromosomix.draw", TRUE))) {
        print(.as_widget(object))
    }
    invisible(object)
})

# ---------------------------------------------------------------------------
# Accessors and verbs
# ---------------------------------------------------------------------------

#' Read and change a view
#'
#' A [ChromosomixView] is read and changed with the generics a Bioconductor
#' user already knows, each returning a changed copy, as values are changed in
#' R:
#'
#' * `fileName()` - the path or address of the view's own map, as given;
#' * `focus()` and `focus<-`, `refocus()` - the block of the map the view
#'   reads, as HiCExperiment writes a focus, counted from 1: `"II:1-100000"`,
#'   or `"II:1-100000|III:1-50000"` for an off-diagonal block, rows then
#'   columns; `NULL` for the whole map. A new focus drops a `window` inside
#'   the old one;
#' * `resolution()` and `zoom()` - the bin size the map is drawn at, in base
#'   pairs; `resolutions()` - the ones its file holds, read from it where it
#'   is on this machine;
#' * `range()` and `range<-` - what the view shows as a GRanges: the 1D
#'   browser's locus, or the focus's rows and its columns;
#' * `trackNames()`, `track()` and `track<-` - the tracks, by name; a value of
#'   `NULL` takes one away;
#' * [bookmarks()] and [marks()];
#' * `metadata()` - a list kept beside the view, as any
#'   [S4Vectors::Annotated] object keeps one.
#'
#' @param x,object A `ChromosomixView`.
#' @param value,focus The new value.
#' @param resolution A bin size, in base pairs.
#' @param name A track's name.
#' @param ... Not used.
#' @param na.rm Not used.
#' @return The getters: the value. The setters, `refocus()` and `zoom()`: the
#'   view, changed.
#' @examples
#' view <- chromosomix("https://example.org/sample.mcool",
#'     focus = "chr2:10000001-14000000")
#' focus(view)
#' view <- refocus(view, "chr2:11000001-12000000|chr3:1-1000000")
#' range(view)
#' view <- zoom(view, 10000)
#' resolution(view)
#' track(view, "peaks") <- GenomicRanges::GRanges("chr2:11500001-11501000")
#' trackNames(view)
#' @name ChromosomixView-accessors
#' @aliases fileName,ChromosomixView-method focus,ChromosomixView-method
#'   focus<-,ChromosomixView-method refocus,ChromosomixView-method
#'   resolution,ChromosomixView-method resolutions,ChromosomixView-method
#'   zoom,ChromosomixView-method range,ChromosomixView-method
#'   range<-,ChromosomixView-method trackNames,ChromosomixView-method
#'   track,ChromosomixView-method track<-,ChromosomixView-method
NULL

#' @rdname ChromosomixView-accessors
#' @export
setMethod("fileName", "ChromosomixView", function(object, ...) {
    if (length(object@maps) == 0L) return(NA_character_)
    .source_path(object@maps[[1]])
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("focus", "ChromosomixView", function(x) {
    if (length(x@focus)) x@focus else NULL
})

#' @rdname ChromosomixView-accessors
#' @export
setReplaceMethod("focus", "ChromosomixView", function(x, value) {
    x@focus <- .focus_text(value)
    x@window <- character()
    x
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("refocus", "ChromosomixView", function(x, focus) {
    focus(x) <- focus
    x
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("resolution", "ChromosomixView", function(x) {
    if (length(x@resolution)) x@resolution else NULL
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("zoom", "ChromosomixView", function(x, resolution) {
    x@resolution <- .as_resolution(resolution)
    x
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("resolutions", "ChromosomixView", function(x) {
    if (length(x@maps) == 0L) return(NULL)
    file <- tryCatch(.contacts_file(x@maps[[1]]), error = function(e) NULL)
    if (is.null(file)) return(NULL)
    .held_resolutions(file)
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("range", "ChromosomixView", function(x, ..., na.rm = FALSE) {
    if (.shows_browser(x) || length(x@focus) == 0L) {
        if (length(x@locus)) return(.locus_granges(.as_block(x@locus)))
        if (length(x@focus) == 0L) return(GenomicRanges::GRanges())
    }
    .locus_granges(.as_block(x@focus))
})

#' @rdname ChromosomixView-accessors
#' @importFrom rtracklayer range<-
#' @export
setReplaceMethod("range", "ChromosomixView", function(x, ..., value) {
    if (.shows_browser(x)) {
        x@locus <- .as_locus(value)
    } else {
        focus(x) <- value
    }
    x
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("trackNames", "ChromosomixView", function(object, ...) {
    names(object@tracks)
})

#' @rdname ChromosomixView-accessors
#' @export
setMethod("track", "ChromosomixView", function(object, name, ...) {
    if (missing(name)) return(object@tracks)
    if (!name %in% names(object@tracks)) {
        stop(sprintf("The view has no track named \"%s\".", name),
            call. = FALSE)
    }
    object@tracks[[name]]
})

#' @rdname ChromosomixView-accessors
#' @export
setReplaceMethod("track", "ChromosomixView", function(object, name, ...,
    value) {
    tracks <- as.list(object@tracks)
    if (is.null(value)) {
        tracks[[name]] <- NULL
    } else {
        .check_source(value, "A track")
        tracks[[name]] <- value
    }
    object@tracks <- S4Vectors::SimpleList(tracks)
    object
})
