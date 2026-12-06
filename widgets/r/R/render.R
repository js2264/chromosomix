# A view, drawn (SPECS §21.5): the htmlwidget a ChromosomixView is printed as.
#
# The frame opens on its address: the viewer's build, `?embed=1`, and the
# view's keys in the fragment - its map, its block counted from 0 as the map
# keys count, its locus as the locus box writes one - or, for a view with
# bookmarks or marks, the whole tab as a shared link carries one. Its tracks,
# which no key names, go to the frame as one `chromosomix:add` once it says it
# is ready: files by address, objects of ranges as a file's bytes. With no map
# the frame opens on its picker, the first track becomes the tab's, and where
# the view goes is a navigate made after the tracks.

# Past this much, a view's objects of ranges make a page heavy enough to say
# so: they are carried in it, in base64.
.INLINE_WARN_BYTES <- 20 * 1024^2

.as_widget <- function(view, requests = list(), live = NULL) {
    base <- resolve_viewer(if (length(view@viewer)) view@viewer else NULL)
    state <- .view_state(view)
    entries <- .track_entries(view)
    warn_if_refused(base, entries)
    src <- paste0(base, "?embed=1")
    if (length(view@maps) > 0L) {
        src <- paste0(src, "#", .frame_hash(view, state))
    } else {
        requests <- c(.picker_requests(view, state), requests)
    }
    x <- list(
        src = src,
        files = lapply(entries, function(entry) entry$value),
        title = view@options$title,
        base = base,
        # What `chromosomix_goto()` moves until the viewer has said what it
        # shows: the view it was opened on, and with no map the browser.
        browser = .shows_browser(view),
        requests = requests,
        live = live
    )
    height <- view@options$height
    htmlwidgets::createWidget(
        "chromosomix", x,
        width = view@options$width, height = height,
        package = "chromosomix", elementId = view@options$elementId,
        sizingPolicy = htmlwidgets::sizingPolicy(
            defaultWidth = "100%", defaultHeight = height, padding = 0,
            viewer.fill = TRUE, browser.fill = TRUE,
            knitr.figure = FALSE, knitr.defaultWidth = "100%",
            knitr.defaultHeight = height
        )
    )
}

# The fragment a frame with a map opens on: the view's keys, or - for a view
# with bookmarks or marks - its whole tab, as a shared link carries one. The
# tracks go as an `add` either way, as they do beside a fragment: the link's
# tab carries what the frame has no message for.
.frame_hash <- function(view, state) {
    if (length(view@bookmarks) > 0L || length(view@marks) > 0L) {
        return(.session_hash(.workspace(list(.workspace_tab(view, state)))))
    }
    view_hash(state)
}

# No map: the frame opens on its picker and its first file becomes the tab's,
# so where the view goes is a patch, made once the files are in - the frame
# carries its messages out in order.
.picker_requests <- function(view, state) {
    if (length(view@bookmarks) > 0L || length(view@marks) > 0L) {
        warning("Bookmarks and marks are kept on a map, and this view has ",
            "none: they are not drawn.", call. = FALSE)
    }
    state <- state[!vapply(state, is.null, NA)]
    if (length(state) == 0L) return(list())
    list(list(type = "navigate", state = state))
}

# The view's keys as the frame's fragment carries them: its map and its deck
# named by `addr` - by address for the frame, by a name a workspace keeps for
# a file - its block and its window counted from 0, its locus from 1.
.view_state <- function(view, addr = .source_address, typed = FALSE) {
    maps <- as.list(view@maps)
    state <- list()
    if (length(maps) > 0L) {
        state$uri <- addr(maps[[1]])
        if (length(maps) > 1L) {
            state$maps <- paste(vapply(maps[-1], addr, ""), collapse = "|")
        }
    }
    if (length(view@focus)) {
        block <- .as_block(view@focus)
        if (is.null(view@keys[["view"]])) state$view <- "region"
        state$region <- .locus_text(block[[1]], machine = TRUE)
        if (length(block) == 2L) {
            state$region2 <- .locus_text(block[[2]], machine = TRUE)
        }
    }
    if (length(view@window)) {
        state$focus <- .locus_text(.as_block(view@window)[[1]],
            machine = TRUE)
    }
    if (length(view@locus)) state$locus <- view@locus
    if (length(view@resolution)) state$resolution <- view@resolution
    keys <- view@keys
    for (key in names(keys)) {
        value <- keys[[key]]
        # A file named by a key is named as the map is; any other value is
        # as given, or as the fragment spells it.
        if (key %in% c("uri", "uri2", "maps") || !typed) {
            value <- view_value(key, value, addr)
        }
        state[key] <- list(value)
    }
    if (typed) return(state[!vapply(state, is.null, NA)])
    lapply(state, function(value) {
        if (is.null(value)) NULL else value_text(value)
    })
}

# The view's tracks as the frame is sent them, in order: an address, or a
# file's name and bytes.
.track_entries <- function(view) {
    tracks <- as.list(view@tracks)
    entries <- lapply(seq_along(tracks), function(i) {
        track <- tracks[[i]]
        if (.is_inline(track)) {
            bytes <- .source_bytes(track, names(tracks)[[i]])
            return(list(inline = TRUE, size = bytes$size,
                value = list(name = bytes$name, data = bytes$data)))
        }
        list(inline = FALSE, size = 0, value = .source_address(track))
    })
    total <- sum(vapply(entries, `[[`, 0, "size"))
    if (total > .INLINE_WARN_BYTES) {
        warning("The view's ranges are ", .whole_number(total / 1024^2),
            " MB of text, carried in the page in base64. A large track reads ",
            "better as a file beside the data, named by its address: ",
            "rtracklayer's export(), then that file as the track.",
            call. = FALSE)
    }
    entries
}

#' @importFrom methods setOldClass
setOldClass(c("chromosomix", "htmlwidget"))


#' @rdname ChromosomixView-class
#' @name coerce,ChromosomixView,htmlwidget-method
#' @aliases coerce,ChromosomixView,htmlwidget-method
#' @details `as(view, "htmlwidget")` is the view as the htmlwidget it is
#'   drawn as, for what takes one: [htmlwidgets::saveWidget()],
#'   [htmltools::tagList()].
setAs("ChromosomixView", "htmlwidget", function(from) .as_widget(from))

#' @exportS3Method knitr::knit_print
knit_print.ChromosomixView <- function(x, ...) {
    knitr::knit_print(.as_widget(x), ...)
}
