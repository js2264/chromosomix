# A view the console drives (SPECS §21.5): drawn at the console, in the
# RStudio viewer or a browser, with a line open between its page and this R
# session - a WebSocket on the session's own server. The page tells R where
# its reader is, as a Shiny output tells its server; R asks it to move and to
# take more, and every page the session is drawn on is asked the same, in
# order, from the first request on.
#
# It is rtracklayer's BrowserSession for this viewer, as UCSCSession is the
# UCSC Genome Browser's: `browseGenome(ranges, "Chromosomix")` draws ranges in
# it, `track<-` adds to it, `browserView()` moves it.

# The sessions open in this R session, by the token their pages connect with.
.sessions <- new.env(parent = emptyenv())

#' A view the console drives
#'
#' `chromosomixSession()` draws a view at the console - in the RStudio
#' viewer, or a browser - and keeps a line open to it: the reader moves the
#' view by hand and R reads where it is, reads the contacts on screen into a
#' HiCExperiment, and moves the view and adds to it, in place. It is a
#' [BrowserSession][rtracklayer::BrowserSession-class] for the chromosomix
#' viewer, as rtracklayer's
#' `UCSCSession` is the UCSC Genome Browser's, so
#' `browseGenome(ranges, "Chromosomix")` draws ranges in it.
#'
#' What the page says reaches R while R is idle, as it does in Shiny:
#'
#' * `range()` is where the reader is - the block of the map, rows then
#'   columns, or the 1D browser's locus - as a GRanges, counted from 1;
#'   `focus()` is the block as a focus string, and `resolution()` the bin
#'   size of the map on screen;
#' * `chromosomix_state()` is the viewer's whole view state, as its address
#'   bar writes it, and `NULL` before the page has said it;
#' * [import()] reads the contacts on screen - the block, at the bin size
#'   drawn - into a [HiCExperiment::HiCExperiment], from a map on this
#'   machine; `as(session, "ChromosomixView")` is the view on screen, to draw
#'   again, save with [export()] or keep.
#'
#' And what R asks of it is made on every page the session is drawn on, in
#' order: [chromosomix_goto()], [chromosomix_navigate()] and
#' [chromosomix_add()], as of a view; `browserView(session, range)` and
#' `track(session, name) <- ranges`, as rtracklayer asks a browser; and
#' `browserView(session)` draws the session again, on a page of its own.
#' `close()` ends it.
#'
#' `browserSession("Chromosomix", map, ...)` makes a session as rtracklayer
#' makes one, not yet drawn: `browserView()` draws it. So does
#' `browseGenome(ranges, "Chromosomix")`, which draws the ranges, as a
#' track, where they are; `browserView(session, range)` moves it after.
#' `as(session, "htmlwidget")` is the session's page as a widget, for a page
#' of one's own ([htmlwidgets::saveWidget()]): opened while this R session
#' runs, it connects, and is sent every request made of the session.
#'
#' The viewer leaves pan and zoom out of its state, as it leaves them out of
#' its address bar: `range()` of a map is its block, the part read whole,
#' which the reader moves by the locus box, the overview or a bookmark.
#'
#' @param map,... What the view opens on and everything else, as
#'   [chromosomix()] takes them; or a [ChromosomixView], drawn as it is.
#' @param draw Whether to draw the session now: at an interactive console, by
#'   default. One not drawn is drawn by `browserView()`.
#' @param x,object,con,view A `ChromosomixSession`.
#' @param where Where to go, counted from 1, as [chromosomix_goto()] takes
#'   it.
#' @param name A track's name.
#' @param value A track to add: a file or an object of ranges, as
#'   [chromosomix()]'s `tracks` takes them.
#' @param range Where to go: a GRanges, a string, a GInteractions, as
#'   [chromosomix_goto()] takes them. The first range of several.
#' @param track Not used: every track the session has is drawn.
#' @param format,text Not used.
#' @param na.rm Not used.
#' @return `chromosomixSession()`: a `ChromosomixSession`. `browserView()`
#'   and `activeView()`: a `ChromosomixBrowserView`, which says where it is
#'   with `range()`; `browserViews()`, a list of them. The others: as their
#'   generics say.
#' @seealso [chromosomix()] for a view drawn once, as it is; [import()] and
#'   [HiCExperiment::HiCExperiment] for the contacts it reads.
#' @examples
#' mcool <- system.file("extdata", "yeast_II-III.mcool",
#'     package = "chromosomix")
#'
#' ## A session not drawn: until a page says where its reader is, it is
#' ## where it was opened, and what R asks of it is kept for the page.
#' session <- chromosomixSession(mcool, focus = "II:1-400000", draw = FALSE)
#' range(session)
#' chromosomix_goto(session, "III:1-200000")
#' close(session)
#'
#' if (interactive()) {
#'     session <- chromosomixSession(mcool, focus = "II:1-400000")
#'     ## ... the reader moves the view, then:
#'     range(session)
#'     hic <- import(session)
#'     chromosomix_goto(session, "III:1-200000")
#'
#'     ## Ranges in the viewer, as rtracklayer draws them in UCSC's.
#'     peaks <- GenomicRanges::GRanges(c("II:120001-121000",
#'         "II:250001-251000"))
#'     browseGenome(peaks, "Chromosomix")
#' }
#' @name ChromosomixSession-class
#' @aliases ChromosomixSession ChromosomixBrowserView-class
#'   chromosomix_state,ChromosomixSession-method
#'   show,ChromosomixSession-method range,ChromosomixSession-method
#'   range,ChromosomixBrowserView-method focus,ChromosomixSession-method
#'   resolution,ChromosomixSession-method fileName,ChromosomixSession-method
#'   import,ChromosomixSession,ANY,ANY-method
#'   coerce,ChromosomixSession,ChromosomixView-method
#'   coerce,ChromosomixSession,htmlwidget-method
#'   browserView,ChromosomixSession-method
#'   browserViews,ChromosomixSession-method
#'   activeView,ChromosomixSession-method
#'   track<-,ChromosomixSession,ANY-method track,ChromosomixSession-method
#'   trackNames,ChromosomixSession-method close,ChromosomixSession-method
#'   chromosomix_goto,ChromosomixSession-method
#'   chromosomix_navigate,ChromosomixSession-method
#'   chromosomix_add,ChromosomixSession-method
#'   initialize,ChromosomixSession-method
#' @importClassesFrom rtracklayer BrowserSession BrowserView
#' @exportClass ChromosomixSession ChromosomixBrowserView
setClass("ChromosomixSession", contains = "BrowserSession",
    slots = c(live = "environment"))

setClass("ChromosomixBrowserView", contains = "BrowserView")

#' @rdname ChromosomixSession-class
#' @export
setGeneric("chromosomix_state",
    function(x) standardGeneric("chromosomix_state"))

#' @rdname ChromosomixSession-class
#' @export
chromosomixSession <- function(map = NULL, ..., draw = interactive()) {
    view <- if (is(map, "ChromosomixView")) map else chromosomix(map, ...)
    session <- new("ChromosomixSession", view = view)
    if (isTRUE(draw)) .draw(session@live)
    session
}

# `browserSession("Chromosomix", ...)` makes one with `new()`, and so does
# `browseGenome(..., browser = "Chromosomix")`: what is given is what
# `chromosomix()` takes. It is drawn by `browserView()`, as rtracklayer's
# sessions are opened.
setMethod("initialize", "ChromosomixSession",
    function(.Object, map = NULL, ..., view = NULL) {
        .Object <- methods::callNextMethod(.Object)
        if (is.null(view)) view <- chromosomix(map, ...)
        live <- new.env(parent = emptyenv())
        live$view <- view
        live$tracks <- as.list(view@tracks)
        live$requests <- list()
        live$sockets <- list()
        live$state <- NULL
        live$rendered <- NULL
        live$ready <- NULL
        live$notice <- NULL
        live$open <- TRUE
        live$drawn <- FALSE
        files <- file_server()
        repeat {
            token <- new_token()
            if (!exists(token, envir = .sessions, inherits = FALSE)) break
        }
        live$token <- token
        live$address <- sprintf("%s/live/%s", public_base(files$port), token)
        assign(token, live, envir = .sessions)
        .Object@live <- live
        .Object
    })

# The session's page: the view it was made of, which connects to the session
# as it opens and is then sent every request made so far.
.live_widget <- function(live) {
    live$drawn <- TRUE
    .as_widget(live$view, live = list(url = live$address))
}

# The session drawn on a page of its own: the widget shown, as at the
# console, in the RStudio viewer or a browser.
.draw <- function(live) {
    widget <- .live_widget(live)
    methods::show(widget)
    invisible(widget)
}

# A request, made on every page open now and kept for every page drawn later.
.ask_live <- function(live, request) {
    if (!isTRUE(live$open)) {
        stop("This session is closed: open another with chromosomixSession().",
            call. = FALSE)
    }
    seq <- length(live$requests) + 1L
    live$requests[[seq]] <- request
    text <- .json(list(type = "request", seq = seq, request = request))
    for (socket in live$sockets) try(socket$send(text), silent = TRUE)
    invisible(seq)
}

# A page's socket, opened: its session's requests from the one after the
# last the page has, then whatever it says.
.open_socket <- function(ws) {
    path <- ws$request$PATH_INFO
    token <- sub("^/live/", "", if (is.character(path)) path else "")
    live <- if (grepl("^[0-9a-f]{32}$", token)) {
        get0(token, envir = .sessions, inherits = FALSE)
    }
    if (is.null(live)) {
        ws$close()
        return(invisible())
    }
    id <- new_token()
    live$sockets[[id]] <- ws
    ws$onMessage(function(binary, text) {
        if (!binary) .hear(live, ws, text)
    })
    ws$onClose(function() live$sockets[[id]] <- NULL)
    invisible()
}

.hear <- function(live, ws, text) {
    said <- tryCatch(jsonlite::fromJSON(text, simplifyVector = FALSE),
        error = function(e) NULL)
    if (!is.list(said) || !is.character(said[["type"]])) return(invisible())
    switch(said[["type"]],
        hello = {
            seen <- if (is.numeric(said[["seen"]])) said[["seen"]] else 0
            for (seq in seq_along(live$requests)) {
                if (seq <= seen) next
                ws$send(.json(list(type = "request", seq = seq,
                    request = live$requests[[seq]])))
            }
        },
        ready = live$ready <- said[c("version", "accepts", "adds")],
        state = live$state <- said[["state"]],
        rendered = live$rendered <- said[["report"]],
        notice = live$notice <- said[["text"]],
        NULL)
    invisible()
}

# ---------------------------------------------------------------------------
# What the page says
# ---------------------------------------------------------------------------

#' @rdname ChromosomixSession-class
#' @export
setMethod("chromosomix_state", "ChromosomixSession", function(x) {
    x@live$state
})

# A state as the frame writes it, as a GRanges counted from 1: the map's
# block, or the 1D browser's locus.
.state_range <- function(state) {
    if (!is.list(state)) return(GenomicRanges::GRanges())
    if (identical(state[["view"]], "browser")) {
        if (!is.character(state[["locus"]])) return(GenomicRanges::GRanges())
        return(.locus_granges(list(.parse_locus(state[["locus"]]))))
    }
    if (!is.character(state[["region"]])) return(GenomicRanges::GRanges())
    block <- list(.parse_locus(state[["region"]], machine = TRUE))
    if (is.character(state[["region2"]])) {
        block <- c(block,
            list(.parse_locus(state[["region2"]], machine = TRUE)))
    }
    .locus_granges(block)
}

#' @rdname ChromosomixSession-class
#' @export
setMethod("range", "ChromosomixSession", function(x, ..., na.rm = FALSE) {
    state <- x@live$state
    if (is.null(state)) return(range(x@live$view))
    .state_range(state)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("focus", "ChromosomixSession", function(x) {
    state <- x@live$state
    if (is.null(state)) return(focus(x@live$view))
    if (!is.character(state[["region"]])) return(NULL)
    focus(as(x, "ChromosomixView"))
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("resolution", "ChromosomixSession", function(x) {
    state <- x@live$state
    if (is.numeric(state[["resolution"]])) return(state[["resolution"]])
    maps <- x@live$rendered$maps
    if (is.list(maps) && length(maps) > 0L &&
        is.numeric(maps[[1]]$resolution)) {
        return(maps[[1]]$resolution)
    }
    resolution(x@live$view)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("fileName", "ChromosomixSession", function(object, ...) {
    fileName(as(object, "ChromosomixView"))
})

# A file the frame names, as R names it: the path a served address stands
# for, an address as it is.
.named_here <- function(address) {
    local <- .local_path_of(address)
    if (is.null(local)) address else local
}

setAs("ChromosomixSession", "ChromosomixView", function(from) {
    live <- from@live
    view <- live$view
    state <- live$state
    view@tracks <- S4Vectors::SimpleList(live$tracks)
    if (!is.list(state) || !is.character(state[["uri"]])) return(view)
    tab <- .read_tab(list(state = state), base = getwd())
    maps <- lapply(as.list(tab@maps), .named_here)
    view@maps <- S4Vectors::SimpleList(maps)
    view@focus <- tab@focus
    view@window <- tab@window
    view@locus <- tab@locus
    view@resolution <- tab@resolution
    keys <- tab@keys
    if (!is.null(keys[["uri2"]])) keys$uri2 <- .named_here(keys[["uri2"]])
    view@keys <- keys
    view
})

setAs("ChromosomixSession", "htmlwidget", function(from) {
    .live_widget(from@live)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("import", c("ChromosomixSession", "ANY", "ANY"),
    function(con, format, text, ...) {
        view <- as(con, "ChromosomixView")
        drawn <- con@live$rendered$maps
        if (length(view@resolution) == 0L && is.list(drawn) &&
            length(drawn) > 0L && is.numeric(drawn[[1]]$binsize)) {
            view@resolution <- drawn[[1]]$binsize
        }
        import(view, ...)
    })

#' @rdname ChromosomixSession-class
#' @export
setMethod("show", "ChromosomixSession", function(object) {
    live <- object@live
    cat("class: ChromosomixSession\n")
    if (!isTRUE(live$open)) {
        cat("closed\n")
        return(invisible(object))
    }
    pages <- length(live$sockets)
    cat(sprintf("pages: %d connected\n", pages))
    if (!is.null(live$ready$version)) {
        cat(sprintf("viewer: chromosomix %s\n", live$ready$version))
    }
    where <- range(object)
    if (length(where)) {
        cat(sprintf("range: %s\n", paste(vapply(seq_along(where),
            function(i) .locus_text(.locus(
                as.character(seqnames(where))[[i]],
                BiocGenerics::start(where)[[i]],
                BiocGenerics::end(where)[[i]])), ""), collapse = " x ")))
    }
    if (!is.null(live$state)) {
        drawn <- live$rendered$maps
        if (is.list(drawn) && length(drawn) > 0L) {
            cat(sprintf("drawn: %s at %s bp\n", drawn[[1]]$title,
                .whole_number(drawn[[1]]$resolution)))
        }
    } else {
        cat("state: not yet said by the page\n")
    }
    cat(.listing("tracks", names(live$tracks)), "\n", sep = "")
    cat(sprintf("requests: %d\n", length(live$requests)))
    if (!is.null(live$notice)) cat(sprintf("notice: %s\n", live$notice))
    invisible(object)
})

# ---------------------------------------------------------------------------
# What R asks of the page
# ---------------------------------------------------------------------------

#' @rdname ChromosomixSession-class
#' @export
setMethod("chromosomix_goto", "ChromosomixSession",
    function(view, where, ...) {
        .ask_live(view@live, .goto_request(where))
        invisible(view)
    })

#' @rdname ChromosomixSession-class
#' @export
setMethod("chromosomix_navigate", "ChromosomixSession", function(view, ...) {
    patch <- list(...)
    if (length(patch) > 0L) {
        .ask_live(view@live, list(type = "navigate",
            state = .frame_patch(patch)))
    }
    invisible(view)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("chromosomix_add", "ChromosomixSession", function(view, ...) {
    added <- .as_sources(list(...))
    if (length(added) == 0L) return(invisible(view))
    live <- view@live
    names(added) <- .track_names(added, taken = names(live$tracks))
    holder <- new("ChromosomixView", tracks = added)
    entries <- .track_entries(holder)
    .ask_live(live, list(type = "add",
        files = lapply(entries, function(entry) entry$value)))
    live$tracks <- c(live$tracks, as.list(added))
    invisible(view)
})

#' @rdname ChromosomixSession-class
#' @export
setReplaceMethod("track", c("ChromosomixSession", "ANY"),
    function(object, name = deparse(substitute(value)), ..., value) {
        tracks <- list(value)
        names(tracks) <- name
        do.call(chromosomix_add, c(list(object), tracks))
        object
    })

#' @rdname ChromosomixSession-class
#' @export
setMethod("track", "ChromosomixSession", function(object, name, ...) {
    tracks <- object@live$tracks
    if (missing(name)) return(S4Vectors::SimpleList(tracks))
    if (!name %in% names(tracks)) {
        stop(sprintf("The session has no track named \"%s\".", name),
            call. = FALSE)
    }
    tracks[[name]]
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("trackNames", "ChromosomixSession", function(object, ...) {
    names(object@live$tracks)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("browserView", "ChromosomixSession",
    function(object, range, track, ...) {
        live <- object@live
        if (!missing(range) && length(range) > 0L) {
            where <- if (is(range, "GenomicRanges")) range[1L] else range
            .ask_live(live, .goto_request(where))
        }
        # Drawn once, or again when asked with no place to go.
        if (missing(range) || !isTRUE(live$drawn)) .draw(live)
        new("ChromosomixBrowserView", session = object)
    })

#' @rdname ChromosomixSession-class
#' @export
setMethod("browserViews", "ChromosomixSession", function(object) {
    lapply(seq_along(object@live$sockets), function(i) {
        new("ChromosomixBrowserView", session = object)
    })
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("activeView", "ChromosomixSession", function(object) {
    new("ChromosomixBrowserView", session = object)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("range", "ChromosomixBrowserView", function(x, ..., na.rm = FALSE) {
    range(x@session)
})

#' @rdname ChromosomixSession-class
#' @export
setMethod("close", "ChromosomixSession", function(con, ...) {
    live <- con@live
    for (socket in live$sockets) try(socket$close(), silent = TRUE)
    live$sockets <- list()
    live$open <- FALSE
    if (exists(live$token, envir = .sessions, inherits = FALSE)) {
        rm(list = live$token, envir = .sessions)
    }
    invisible(NULL)
})
