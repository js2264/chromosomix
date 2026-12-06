# Moving a view, and putting more in it (SPECS §21.5).
#
# Of a view not yet drawn, a request is a change to it: a view is a value,
# and the frame is drawn from what it says. Of a view on screen - in Shiny
# through a proxy, at the console through a session - it is a message to the
# frame, made in order, each once the one before it is done.

#' Move a view, and put more in it
#'
#' Three requests, made of a view - and of one on screen:
#'
#' * `chromosomix_goto()` moves the view to a place: the map's block, or the
#'   1D browser's locus when that is what the view shows;
#' * `chromosomix_navigate()` changes any key of the view: `focus` (or
#'   `region`), `locus`, `window` and `resolution` as [chromosomix()] takes
#'   them, counted from 1, and any other key as the app's address bar spells
#'   it, one value each; `NULL` takes one away;
#' * `chromosomix_add()` puts more files and objects of ranges beside the map,
#'   as [chromosomix()]'s `tracks` takes them: a track among the tracks,
#'   another map or a 3D model beside the map, a workspace's tabs.
#'
#' Of a [ChromosomixView], each returns the view changed - a view is a value,
#' drawn from what it says, so `chromosomix(map) |> chromosomix_goto(where)`
#' is the view drawn at `where`. Of a view on screen - a Shiny output, through
#' [chromosomixProxy()], or one the console drives, a [ChromosomixSession] -
#' each is sent to the viewer, which makes them in the order they were made,
#' each once the one before it is done: a locus asked for after tracks were
#' added is the locus on those tracks. Moves in a row are laid on as one;
#' additions never are.
#'
#' @param view A [ChromosomixView], a proxy from [chromosomixProxy()], a
#'   [ChromosomixSession], or the htmlwidget a view is drawn as.
#' @param where Where to go, counted from 1: `"II:100001-200000"`, a block
#'   `"II:1-100000|III:1-50000"`, a GRanges of one range or two, a
#'   GInteractions of one pair.
#' @param ... `chromosomix_navigate()`: keys and their values, named.
#'   `chromosomix_add()`: files and objects, named for [trackNames()] where a
#'   name is given.
#' @return `view`, changed or with the request sent, so requests chain.
#' @examples
#' yeast <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast"
#' view <- chromosomix(file.path(yeast, "Yeast_microC_G2M_1kb.cool")) |>
#'     chromosomix_goto("IV:1150001-1300000") |>
#'     chromosomix_navigate(transform = "log2", oe = TRUE) |>
#'     chromosomix_add(ATAC = file.path(yeast, "Yeast_ATAC.bw"))
#' focus(view)
#' trackNames(view)
#' @name chromosomix-requests
#' @aliases chromosomix_goto,ChromosomixView-method
#'   chromosomix_navigate,ChromosomixView-method
#'   chromosomix_add,ChromosomixView-method
#'   chromosomix_goto,htmlwidget-method chromosomix_navigate,htmlwidget-method
#'   chromosomix_add,htmlwidget-method
#'   chromosomix_goto,chromosomix_proxy-method
#'   chromosomix_navigate,chromosomix_proxy-method
#'   chromosomix_add,chromosomix_proxy-method
NULL

#' @rdname chromosomix-requests
#' @export
setGeneric("chromosomix_goto",
    function(view, where, ...) standardGeneric("chromosomix_goto"),
    signature = "view")

#' @rdname chromosomix-requests
#' @export
setGeneric("chromosomix_navigate",
    function(view, ...) standardGeneric("chromosomix_navigate"),
    signature = "view")

#' @rdname chromosomix-requests
#' @export
setGeneric("chromosomix_add",
    function(view, ...) standardGeneric("chromosomix_add"),
    signature = "view")

# ---------------------------------------------------------------------------
# Of a view not yet drawn: a change to it.
# ---------------------------------------------------------------------------

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_goto", "ChromosomixView", function(view, where, ...) {
    range(view) <- where
    view
})

# The keys R names by their own words, which a view holds in its slots.
.SLOT_KEYS <- c("focus", "region", "region2", "locus", "window",
    "resolution")

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_navigate", "ChromosomixView", function(view, ...) {
    patch <- .check_keys(list(...), "Every key")
    given <- names(patch)
    if ("region" %in% given && "focus" %in% given) {
        stop("Give the block as `focus` or as `region`, not both.",
            call. = FALSE)
    }
    block <- if ("focus" %in% given) patch[["focus"]] else patch[["region"]]
    if (any(c("focus", "region") %in% given)) {
        if (!is.null(patch[["region2"]])) {
            block <- paste(.focus_text(block), .as_locus(patch[["region2"]]),
                sep = "|")
        }
        focus(view) <- block
    } else if ("region2" %in% given) {
        rows <- .as_block(focus(view))
        if (is.null(rows)) {
            stop("`region2` names the columns of a block whose rows are ",
                "the focus.", call. = FALSE)
        }
        focus(view) <- if (is.null(patch[["region2"]])) {
            .block_text(rows[1L])
        } else {
            paste(.block_text(rows[1L]), .as_locus(patch[["region2"]]),
                sep = "|")
        }
    }
    if ("locus" %in% given) view@locus <- .as_locus(patch[["locus"]])
    if ("window" %in% given) view@window <- .as_locus(patch[["window"]])
    if ("resolution" %in% given) {
        view@resolution <- .as_resolution(patch[["resolution"]])
    }
    rest <- patch[setdiff(given, .SLOT_KEYS)]
    if (!is.null(rest[["uri"]])) {
        stop("A view's map is changed by making another view.", call. = FALSE)
    }
    .check_values(rest)
    keys <- view@keys
    for (key in names(rest)) keys[key] <- list(rest[[key]])
    view@keys <- keys[!vapply(keys, is.null, NA)]
    validObject(view)
    view
})

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_add", "ChromosomixView", function(view, ...) {
    added <- .as_sources(list(...))
    if (length(added) == 0L) return(view)
    names(added) <- .track_names(added, taken = names(view@tracks))
    view@tracks <- c(view@tracks, added)
    view
})

# ---------------------------------------------------------------------------
# Of a view on screen: a message to its frame.
# ---------------------------------------------------------------------------

# A goto as the frame's page takes it: the block both ways, since the page
# knows, as R does not, whether the frame shows a map or a 1D browser now.
.goto_request <- function(where) {
    block <- .as_block(where)
    list(type = "goto",
        region = .locus_text(block[[1]], machine = TRUE),
        region2 = if (length(block) == 2L) {
            .locus_text(block[[2]], machine = TRUE)
        },
        locus = .locus_text(block[[1]]))
}

# A patch in the frame's own keys: a block and a window counted from 0, a
# locus as the locus box writes one, a file as an address.
.frame_patch <- function(patch) {
    .check_keys(patch, "Every key")
    out <- list()
    for (key in names(patch)) {
        changed <- .frame_keys(key, patch[[key]])
        out[names(changed)] <- changed
    }
    out
}

# One key of a patch as the frame names it: `focus` (or `region`) is its
# block, both of its keys; `window` is its one-shot `focus`. NULL takes a key
# away.
.frame_keys <- function(key, value) {
    machine <- function(x) .locus_text(x, machine = TRUE)
    if (key %in% c("focus", "region")) {
        block <- .as_block(value)
        return(list(region = if (length(block)) machine(block[[1]]),
            region2 = if (length(block) == 2L) machine(block[[2]])))
    }
    if (is.null(value)) {
        named <- switch(key, window = "focus", key)
        return(stats::setNames(list(NULL), named))
    }
    switch(key,
        region2 = list(region2 = machine(.as_block(value)[[1]])),
        window = list(focus = machine(.as_block(value)[[1]])),
        locus = list(locus = .as_locus(value)),
        stats::setNames(list(view_value(key, value)), key))
}

# Files and objects as the frame is sent them, by address or as bytes.
.add_request <- function(...) {
    added <- .as_sources(list(...))
    if (length(added) == 0L) return(NULL)
    names(added) <- .track_names(added)
    holder <- new("ChromosomixView", tracks = added)
    entries <- .track_entries(holder)
    list(request = list(type = "add",
        files = lapply(entries, function(entry) entry$value)),
        entries = entries)
}

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_goto", "htmlwidget", function(view, where, ...) {
    ask(view, .goto_request(where))
})

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_navigate", "htmlwidget", function(view, ...) {
    patch <- list(...)
    if (length(patch) == 0L) return(view)
    ask(view, list(type = "navigate", state = .frame_patch(patch)))
})

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_add", "htmlwidget", function(view, ...) {
    made <- .add_request(...)
    if (is.null(made)) return(view)
    warn_if_refused(view$x$base, made$entries)
    ask(view, made$request)
})

setOldClass("chromosomix_proxy")

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_goto", "chromosomix_proxy", function(view, where,
    ...) {
    ask(view, .goto_request(where))
})

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_navigate", "chromosomix_proxy", function(view, ...) {
    patch <- list(...)
    if (length(patch) == 0L) return(invisible(view))
    ask(view, list(type = "navigate", state = .frame_patch(patch)))
})

#' @rdname chromosomix-requests
#' @export
setMethod("chromosomix_add", "chromosomix_proxy", function(view, ...) {
    made <- .add_request(...)
    if (is.null(made)) return(invisible(view))
    ask(view, made$request)
})

# Said here for a release named by its address; any other build says at run
# time whether it takes files, above the frame.
warn_if_refused <- function(base, entries) {
    release <- release_of(base)
    if (is.null(release) || length(entries) == 0L) return(invisible())
    inline <- sum(vapply(entries, function(entry) isTRUE(entry$inline), NA))
    if (release < TAKES_FILES) {
        warning("The viewer in this frame, chromosomix ", format(release),
            ", cannot take files from R, so ", length(entries), " will not ",
            "be added: name one from ", format(TAKES_FILES), " on.",
            call. = FALSE)
    } else if (inline > 0L && release < TAKES_BYTES) {
        warning("The viewer in this frame, chromosomix ", format(release),
            ", takes files by address only, so ", inline, " object",
            if (inline == 1L) "" else "s", " of ranges will not be added: ",
            "name one from ", format(TAKES_BYTES), " on.", call. = FALSE)
    }
    invisible()
}

ask <- function(view, request) {
    if (inherits(view, "chromosomix_proxy")) {
        session <- view$session
        message <- list(id = view$id, request = request)
        # Once this flush's outputs are sent: a widget drawn in it is on the
        # page before what is asked of it. One still not drawn holds it.
        session$onFlushed(function() {
            session$sendCustomMessage("chromosomix-request", message)
        }, once = TRUE)
        return(invisible(view))
    }
    if (inherits(view, "chromosomix") && inherits(view, "htmlwidget")) {
        view$x$requests <- c(view$x$requests, list(request))
        return(view)
    }
    stop("A request is made of a view from chromosomix(), a proxy from ",
        "chromosomixProxy() or a session from chromosomixSession().",
        call. = FALSE)
}
