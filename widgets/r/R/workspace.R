# Workspaces (SPECS §5.6, §8.6): every tab of a window of the app in one file,
# `<name>.chromosomix.json` - what its save button writes and its window
# opens. Read here into views, and written from them.
#
# A workspace names its files by address, or by a path relative to itself:
# opened from an address, the app resolves those against it; dropped on the
# window, it asks its reader for the local files it names. A tab's tracks are
# written as their addresses alone (`annotations/addressed.ts`), which the app
# reads into the rows it would have made for those files freshly opened.

.WORKSPACE_KIND <- "chromosomix.workspace"
# The version of the format this package reads and writes (`CONFIG_VERSION`).
.WORKSPACE_VERSION <- 1L

#' Views, together
#'
#' A `ChromosomixViewList` is a list of [ChromosomixView]s - the tabs of a
#' workspace, as [import()] reads one from a [ChromosomixFile] and [export()]
#' writes one. Its names are the tabs' names, and its [S4Vectors::metadata()]
#' says, for one read from a file, when the file was written (`createdAt`),
#' by what (`producer`) and which tab was in front (`active`).
#'
#' @param ... [ChromosomixView]s, or one list of them.
#' @return A `ChromosomixViewList`.
#' @examples
#' views <- ChromosomixViewList(
#'     whole = chromosomix("https://example.org/sample.mcool"),
#'     chr2 = chromosomix("https://example.org/sample.mcool",
#'         focus = "chr2:10000001-14000000"))
#' names(views)
#' @export
ChromosomixViewList <- function(...) {
    views <- list(...)
    if (length(views) == 1L && is.list(views[[1]]) &&
        !is(views[[1]], "ChromosomixView")) {
        views <- views[[1]]
    }
    new("ChromosomixViewList", listData = as.list(views))
}

# What wrote a workspace, as the app writes its own name there.
.producer <- function() {
    sprintf("chromosomix R package %s",
        format(utils::packageVersion("chromosomix")))
}

.now <- function() {
    format(Sys.time(), "%Y-%m-%dT%H:%M:%OS3Z", tz = "UTC")
}

# A workspace of tabs, as the app writes one (`state/workspace.ts`).
.workspace <- function(tabs, active = 0L) {
    list(kind = .WORKSPACE_KIND, version = .WORKSPACE_VERSION,
        createdAt = .now(), producer = .producer(),
        active = if (length(tabs) > 0L) as.integer(active) else -1L,
        tabs = tabs)
}

# One tab: where it is, what is beside it, and what its reader kept and drew.
.workspace_tab <- function(view, state, tracks = list(), name = NULL) {
    tab <- list()
    if (!is.null(name) && !is.na(name) && nzchar(name)) tab$name <- name
    tab$state <- state[!vapply(state, is.null, NA)]
    tab$tracks <- as.list(tracks)
    tab$manual <- .mark_records(view@marks)
    tab$bookmarks <- .bookmark_records(view@bookmarks)
    tab
}

.json <- function(x, pretty = FALSE) {
    jsonlite::toJSON(x, auto_unbox = TRUE, null = "null", digits = NA,
        pretty = pretty)
}

# ---------------------------------------------------------------------------
# Names, as a workspace keeps them
# ---------------------------------------------------------------------------

.has_scheme <- function(text) grepl("^[A-Za-z][A-Za-z0-9+.-]*://", text)

# A path made absolute without following a link in its last part: a
# DataLad or git-annex file is a link, and the name it is read by is its own.
.absolute <- function(path) {
    path <- path.expand(path)
    directory <- normalizePath(dirname(path), winslash = "/",
        mustWork = FALSE)
    paste0(directory, if (endsWith(directory, "/")) "" else "/",
        basename(path))
}

# `path` as reached from `directory`: "data/x.mcool", "../x.mcool". A path on
# another drive keeps its own root.
.relative_path <- function(path, directory) {
    path <- .absolute(path)
    directory <- normalizePath(path.expand(directory), winslash = "/",
        mustWork = FALSE)
    to <- strsplit(path, "/", fixed = TRUE)[[1]]
    from <- strsplit(directory, "/", fixed = TRUE)[[1]]
    from <- from[nzchar(from) | seq_along(from) == 1L]
    shared <- 0L
    while (shared < min(length(to), length(from)) &&
        identical(to[[shared + 1L]], from[[shared + 1L]])) {
        shared <- shared + 1L
    }
    if (shared == 0L) return(path)
    paste(c(rep("..", length(from) - shared), to[-seq_len(shared)]),
        collapse = "/")
}

# A file as a workspace in `directory` names it: an address as it is, a path
# relative to the workspace, the `::group` inside a container kept.
.workspace_name <- function(text, directory) {
    if (.has_scheme(text)) return(text)
    at <- regexpr("::", text, fixed = TRUE)
    if (at < 0) return(.relative_path(text, directory))
    paste0(.relative_path(substr(text, 1L, at - 1L), directory),
        substr(text, at, nchar(text)))
}

# A name a workspace keeps, resolved where the workspace is: against its
# address, or its directory. What rides after a `#` - an index, a HiC-Pro
# matrix's bins - is resolved the same way.
.resolve_name <- function(text, base) {
    parts <- strsplit(text, "#", fixed = TRUE)[[1]]
    if (length(parts) == 0L) return(text)
    main <- .resolve_one(parts[[1]], base)
    rest <- vapply(parts[-1], function(part) {
        found <- regmatches(part, regexec("^(index|bins)=(.*)$", part))[[1]]
        if (length(found) == 0L) return(part)
        paste0(found[[2]], "=", .resolve_one(found[[3]], base))
    }, "", USE.NAMES = FALSE)
    paste(c(main, rest), collapse = "#")
}

.resolve_one <- function(text, base) {
    if (.has_scheme(text) || !nzchar(text)) return(text)
    at <- regexpr("::", text, fixed = TRUE)
    path <- if (at < 0) text else substr(text, 1L, at - 1L)
    group <- if (at < 0) "" else substr(text, at, nchar(text))
    resolved <- if (.has_scheme(base)) {
        .resolve_url(path, base)
    } else if (grepl("^(/|~|[A-Za-z]:[/\\\\])", path)) {
        path
    } else {
        .absolute(file.path(dirname(base), path))
    }
    paste0(resolved, group)
}

# A relative reference resolved against an address, as a browser resolves
# one (RFC 3986 §5.2), for the paths a workspace names.
.resolve_url <- function(path, base) {
    base <- sub("[?#].*$", "", base)
    found <- regmatches(base,
        regexec("^([A-Za-z][A-Za-z0-9+.-]*:)(//[^/]*)?(.*)$", base))[[1]]
    scheme <- found[[2]]
    authority <- found[[3]]
    if (startsWith(path, "//")) return(paste0(scheme, path))
    directory <- if (nzchar(found[[4]])) found[[4]] else "/"
    target <- if (startsWith(path, "/")) {
        path
    } else {
        paste0(sub("[^/]*$", "", directory), path)
    }
    segments <- strsplit(target, "/", fixed = TRUE)[[1]][-1]
    kept <- character()
    for (segment in segments) {
        if (identical(segment, "..")) {
            if (length(kept)) kept <- kept[-length(kept)]
        } else if (!identical(segment, ".")) {
            kept <- c(kept, segment)
        }
    }
    tail <- if (grepl("/\\.{0,2}$", target) && length(kept)) "/" else ""
    paste0(scheme, authority, "/", paste(kept, collapse = "/"), tail)
}

# ---------------------------------------------------------------------------
# Written
# ---------------------------------------------------------------------------

#' Read and write workspaces
#'
#' A workspace (`.chromosomix.json`) is every tab of a window of the app in
#' one file. `import()` reads one into a [ChromosomixViewList] of
#' [ChromosomixView]s, one per tab; `export()` writes views as one, which the
#' app opens - dropped on its window, or from `?config=<address>` when the
#' workspace is published beside its data.
#'
#' A workspace written here names each map and track by its address, or by
#' its path relative to the workspace; the objects of ranges a view holds are
#' written beside it, in a directory named after it (`<name>_files/`), as BED,
#' bedGraph, BED12 or BEDPE files, and named there. Each view is a tab, named
#' after the list's names, with its bookmarks and its marks. A view with no map
#' is a tab of its first track, as the app opens a track alone.
#'
#' A workspace read here is read for what a view holds: each tab's maps, its
#' view, its tracks by their addresses, its bookmarks and its marks, every
#' coordinate counted from 1. The rest of what the app keeps in a tab - each
#' track's colours and heights, the tables' filters, the deck's arrangement -
#' is not read, and a workspace written back from it names its tracks afresh.
#' A track the app had from a file dropped on its window is read where it is
#' beside the workspace, and is otherwise left out, with a message.
#'
#' @param con A [ChromosomixFile], or (`export()`) a path ending in
#'   `.chromosomix.json`.
#' @param object A [ChromosomixView], a [ChromosomixViewList] or a list of
#'   views.
#' @param format,text Not used: the format is the file's.
#' @param ... Not used.
#' @return `import()`: a [ChromosomixViewList]. `export()`: the
#'   [ChromosomixFile], invisibly.
#' @examples
#' yeast <- "https://rsglab-data.s3.eu-west-3.amazonaws.com/demo/yeast"
#' view <- chromosomix(file.path(yeast, "Yeast_microC_G2M_1kb.cool"),
#'     focus = "IV:1000001-1400000",
#'     tracks = list(ATAC = file.path(yeast, "Yeast_ATAC.bw")))
#' bookmarks(view) <- GenomicRanges::GRanges("IV:1100001-1150000",
#'     label = "a boundary")
#' file <- ChromosomixFile(tempfile(fileext = ".chromosomix.json"))
#' export(view, file)
#' views <- import(file)
#' views[[1]]
#' bookmarks(views[[1]])
#' @name ChromosomixFile-io
#' @aliases import,ChromosomixFile,ANY,ANY-method
#'   export,ChromosomixView,ChromosomixFile,ANY-method
#'   export,ChromosomixViewList,ChromosomixFile,ANY-method
#'   export,list,ChromosomixFile,ANY-method
#'   export,ChromosomixView,character,ANY-method
#'   export,ChromosomixViewList,character,ANY-method
NULL

#' @rdname ChromosomixFile-io
#' @export
setMethod("export", c("ChromosomixViewList", "ChromosomixFile", "ANY"),
    function(object, con, format, ...) {
        path <- BiocIO::resource(con)
        if (!is.character(path) || .has_scheme(path)) {
            stop("A workspace is written on this machine: name its path.",
                call. = FALSE)
        }
        path <- path.expand(path)
        directory <- dirname(.absolute(path))
        if (!dir.exists(directory)) {
            stop(sprintf("%s is not a directory on this machine.", directory),
                call. = FALSE)
        }
        written <- .write_files(object, path)
        tabs <- lapply(seq_along(object), function(i) {
            view <- object[[i]]
            name <- names(object)[i]
            if (is.null(name) || is.na(name) || !nzchar(name)) {
                name <- S4Vectors::metadata(view)[["name"]]
            }
            .export_tab(view, written[[i]], directory, name)
        })
        active <- S4Vectors::metadata(object)[["active"]]
        active <- if (is.numeric(active) && length(active) == 1L &&
            active >= 1 && active <= length(tabs)) active - 1L else 0L
        json <- .json(.workspace(tabs, active), pretty = TRUE)
        writeLines(enc2utf8(json), path, useBytes = TRUE)
        invisible(con)
    })

#' @rdname ChromosomixFile-io
#' @export
setMethod("export", c("ChromosomixView", "ChromosomixFile", "ANY"),
    function(object, con, format, ...) {
        export(ChromosomixViewList(object), con)
    })

#' @rdname ChromosomixFile-io
#' @export
setMethod("export", c("list", "ChromosomixFile", "ANY"),
    function(object, con, format, ...) {
        export(ChromosomixViewList(object), con)
    })

.workspace_path <- function(con) {
    if (!grepl("\\.chromosomix\\.json$", con, ignore.case = TRUE)) {
        stop("\"", con, "\" does not end in .chromosomix.json, which a ",
            "workspace's name does: name it so, or name the file ",
            "ChromosomixFile(path).", call. = FALSE)
    }
    ChromosomixFile(con)
}

#' @rdname ChromosomixFile-io
#' @export
setMethod("export", c("ChromosomixView", "character", "ANY"),
    function(object, con, format, ...) {
        export(ChromosomixViewList(object), .workspace_path(con))
    })

#' @rdname ChromosomixFile-io
#' @export
setMethod("export", c("ChromosomixViewList", "character", "ANY"),
    function(object, con, format, ...) {
        export(object, .workspace_path(con))
    })

# The objects of ranges each view holds, written beside the workspace in a
# directory of its own: for each view, its tracks' names in the workspace -
# the file's path, relative to it - or NULL for a file track.
.write_files <- function(views, path) {
    stem <- sub("(\\.chromosomix)?\\.json$", "", basename(path),
        ignore.case = TRUE)
    folder <- paste0(stem, "_files")
    used <- character()
    paths <- vector("list", length(views))
    for (i in seq_along(views)) {
        tracks <- as.list(views[[i]]@tracks)
        paths[[i]] <- vector("list", length(tracks))
        for (j in seq_along(tracks)) {
            if (!.is_inline(tracks[[j]])) next
            written <- .as_text_file(tracks[[j]])
            name <- .file_name(names(tracks)[[j]], written$extension)
            name <- utils::tail(make.unique(c(used, name), sep = "_"), 1L)
            used <- c(used, name)
            dir.create(file.path(dirname(path), folder), showWarnings = FALSE)
            writeBin(charToRaw(enc2utf8(written$text)),
                file.path(dirname(path), folder, name))
            paths[[i]][j] <- list(paste0(folder, "/", name))
        }
    }
    paths
}

.export_tab <- function(view, written, directory, name) {
    name_of <- function(x) {
        .source_address(x, function(text) .workspace_name(text, directory))
    }
    tracks <- as.list(view@tracks)
    entries <- lapply(seq_along(tracks), function(j) {
        if (!is.null(written[[j]])) written[[j]] else name_of(tracks[[j]])
    })
    state <- .view_state(view, addr = name_of, typed = TRUE)
    if (length(view@maps) == 0L) {
        if (length(entries) == 0L) {
            stop("A view with no map and no track is no tab: a ",
                "workspace's tab is of a file.", call. = FALSE)
        }
        # A track alone is a tab of its own file, drawn in the 1D browser.
        state <- c(list(uri = entries[[1]]), state)
        if (is.null(state[["view"]])) state$view <- "browser"
        entries <- entries[-1]
    }
    .workspace_tab(view, state, entries, name)
}

# ---------------------------------------------------------------------------
# Read
# ---------------------------------------------------------------------------

#' @rdname ChromosomixFile-io
#' @export
setMethod("import", c("ChromosomixFile", "ANY", "ANY"),
    function(con, format, text, ...) {
        resource <- BiocIO::resource(con)
        if (!is.character(resource)) {
            stop("A workspace is read from its path or its address.",
                call. = FALSE)
        }
        parsed <- .read_workspace(resource)
        base <- if (.has_scheme(resource)) resource else .absolute(resource)
        tabs <- if (is.list(parsed[["tabs"]])) parsed[["tabs"]] else list()
        views <- lapply(tabs, .read_tab, base = base)
        kept <- !vapply(views, is.null, NA)
        views <- views[kept]
        if (length(views) == 0L) {
            stop(resource, " has no tab this package can read.",
                call. = FALSE)
        }
        names(views) <- make.unique(vapply(views, .tab_name, ""),
            sep = "_")
        out <- ChromosomixViewList(views)
        active <- parsed[["active"]]
        active <- if (is.numeric(active)) active + 1L else 1L
        # The front tab among those read: one dropped moves those after it.
        active <- sum(kept[seq_len(min(active, length(kept)))])
        S4Vectors::metadata(out) <- list(
            createdAt = .json_text(parsed[["createdAt"]]),
            producer = .json_text(parsed[["producer"]]),
            active = max(1L, active))
        out
    })

# A workspace's JSON, refused unless it is a workspace of a version this
# package reads.
.read_workspace <- function(resource) {
    lines <- readLines(resource, warn = FALSE, encoding = "UTF-8")
    parsed <- tryCatch(
        jsonlite::fromJSON(paste(lines, collapse = "\n"),
            simplifyVector = FALSE),
        error = function(e) NULL)
    if (!is.list(parsed) || !identical(parsed[["kind"]], .WORKSPACE_KIND)) {
        stop(resource, " is not a chromosomix workspace.", call. = FALSE)
    }
    version <- parsed[["version"]]
    if (!is.numeric(version)) version <- 1
    if (version > .WORKSPACE_VERSION) {
        producer <- .json_text(parsed[["producer"]])
        stop(resource, " was written by a newer chromosomix (",
            if (is.null(producer)) "?" else producer, "), in version ",
            version, " of the format, which this package does not read: ",
            "update it.", call. = FALSE)
    }
    parsed
}

# One string of a workspace's JSON, or NULL.
.json_text <- function(value) {
    if (is.character(value) && length(value) == 1L) value
}

# A tab's name: its own, else its map's file's, else its first track's.
.tab_name <- function(view) {
    name <- S4Vectors::metadata(view)[["name"]]
    if (is.character(name) && length(name) == 1L && nzchar(name)) return(name)
    if (length(view@maps)) {
        return(.source_label(sub("::.*$", "", .source_path(view@maps[[1]]))))
    }
    if (length(view@tracks)) return(names(view@tracks)[[1]])
    "tab"
}

# One tab as a view, or NULL for one that names no file.
.read_tab <- function(tab, base) {
    if (!is.list(tab) || !is.list(tab[["state"]])) return(NULL)
    state <- tab[["state"]]
    uri <- state[["uri"]]
    if (!is.character(uri) || !nzchar(uri)) return(NULL)
    files <- .tab_files(state, .read_tracks(tab[["tracks"]], base),
        function(text) .resolve_name(text, base))
    focus <- .tab_focus(state)
    window <- .state_value(state, "focus")
    locus <- .state_value(state, "locus")
    resolution <- .state_value(state, "resolution")
    view <- new("ChromosomixView",
        maps = S4Vectors::SimpleList(files$maps),
        tracks = S4Vectors::SimpleList(files$tracks),
        focus = focus,
        window = if (is.null(window)) character() else
            .locus_text(.parse_locus(window, machine = TRUE)),
        locus = if (is.null(locus)) character() else .as_locus(locus),
        resolution = if (is.numeric(resolution)) resolution else numeric(),
        keys = .tab_keys(state, files, focus),
        bookmarks = .read_bookmarks(.records(tab[["bookmarks"]])),
        marks = .read_marks(.records(tab[["manual"]])))
    if (is.character(tab[["name"]]) && nzchar(tab[["name"]])) {
        S4Vectors::metadata(view)$name <- tab[["name"]]
    }
    view
}

# One value of a tab's state, or NULL.
.state_value <- function(state, key) {
    value <- state[[key]]
    if (is.null(value) || is.list(value) || length(value) != 1L) NULL
    else value
}

# A tab's maps and tracks: its file and the deck beside it - a deck of words
# rather than files is the key `maps` - or, for the 1D browser of a track
# alone, no map and the track the tab's file.
.tab_files <- function(state, tracks, resolve) {
    uri <- state[["uri"]]
    maps <- list(resolve(uri))
    keys <- list()
    deck <- .state_value(state, "maps")
    if (!is.null(deck)) {
        parts <- strsplit(deck, "|", fixed = TRUE)[[1]]
        if (all(!trimws(parts) %in% c("", DECK_WORDS))) {
            maps <- c(maps, lapply(parts, resolve))
        } else {
            keys$maps <- maps_text(deck, resolve)
        }
    }
    browser <- identical(.state_value(state, "view"), "browser")
    if (browser && length(maps) == 1L && .is_track_name(uri)) {
        tracks <- c(stats::setNames(list(maps[[1]]),
            .track_names(maps[1])), tracks)
        maps <- list()
    }
    list(maps = maps, tracks = tracks, keys = keys)
}

# A tab's block as a focus: its rows, and its columns off the diagonal.
.tab_focus <- function(state) {
    region <- .state_value(state, "region")
    if (is.null(region)) return(character())
    block <- list(.parse_locus(region, machine = TRUE))
    region2 <- .state_value(state, "region2")
    if (!is.null(region2)) {
        block <- c(block, list(.parse_locus(region2, machine = TRUE)))
    }
    .block_text(.simplify_block(block))
}

# A tab's other keys, less a `view` its focus or its want of a map says.
.tab_keys <- function(state, files, focus) {
    keys <- files$keys
    taken <- c("uri", "maps", "region", "region2", "focus", "locus",
        "resolution")
    for (key in setdiff(intersect(KEY_ORDER, names(state)), taken)) {
        value <- .state_value(state, key)
        if (!is.null(value)) keys[[key]] <- value
    }
    # The view a block is read in, which a view with a focus says itself.
    if (length(focus) && identical(keys[["view"]], "region")) keys$view <- NULL
    if (length(files$maps) == 0L && identical(keys[["view"]], "browser")) {
        keys$view <- NULL
    }
    keys
}

.records <- function(x) if (is.list(x)) x else list()

# Whether a file is one the app opens as a track rather than as a map.
.is_track_name <- function(uri) {
    path <- tolower(sub("::.*$", "", sub("[?#].*$", "", uri)))
    path <- sub("\\.(gz|bgz)$", "", path)
    !grepl("\\.(cool|mcool|hic|pairs|matrix|metacool|mmetacool)$", path)
}

# A tab's tracks: an address as it is, a row of the app's by its address or,
# for a file dropped on its window, by its name beside the workspace.
.read_tracks <- function(rows, base) {
    rows <- .records(rows)
    names <- character()
    missed <- character()
    tracks <- list()
    for (row in rows) {
        if (is.character(row) && length(row) == 1L && nzchar(row)) {
            tracks <- c(tracks, list(.resolve_name(row, base)))
            names <- c(names, "")
            next
        }
        if (!is.list(row) || !is.list(row[["source"]])) next
        source <- row[["source"]]
        label <- if (is.character(row[["label"]])) row[["label"]] else ""
        if (identical(source[["kind"]], "remote") &&
            is.character(source[["url"]])) {
            url <- .resolve_name(source[["url"]], base)
            if (is.character(source[["index"]]) && nzchar(source[["index"]])) {
                url <- paste0(url, "#index=",
                    .resolve_name(source[["index"]], base))
            }
            tracks <- c(tracks, list(url))
            names <- c(names, label)
        } else if (identical(source[["kind"]], "local") &&
            is.character(source[["name"]])) {
            beside <- .resolve_name(source[["name"]], base)
            if (!.has_scheme(beside) && file.exists(beside)) {
                tracks <- c(tracks, list(beside))
                names <- c(names, label)
            } else {
                missed <- c(missed, source[["name"]])
            }
        }
    }
    if (length(missed)) {
        listed <- paste(missed, collapse = ", ")
        message("Left out ", length(missed), " track",
            if (length(missed) == 1L) "" else "s", " the app had from files ",
            "dropped on its window, which are not beside the workspace: ",
            listed, ".")
    }
    names(tracks) <- names
    names(tracks) <- .track_names(tracks)
    tracks
}
