# What a frame opens on is its address (SPECS §5.5, §21.5): the view's keys in
# the fragment, in the app's own order and spelling - or, for a view carrying
# what no key can - bookmarks, marks - the whole tab as a share link carries
# one, `#session=` and a workspace of one tab, deflated.

# The view state's keys, in the order the app writes them
# (`state/ViewState.ts`).
KEY_ORDER <- c(
    "uri", "uri2", "maps", "view", "genome", "genome2", "genomes", "region",
    "region2", "focus", "regions", "cells", "contacts", "locus", "ideogram",
    "level", "resolution", "transform", "colormap", "vmin", "vmax", "balance",
    "score", "oe", "arms", "smooth", "op", "flip", "lower", "score2", "oe2", "pred2",
    "smooth2", "transform2", "colormap2", "vmin2", "vmax2", "circle",
    "sections", "lines", "split", "top"
)

# A value as the fragment spells it: a switch as `true` or `false`, a number
# whole rather than in R's scientific notation, and with a point whatever
# `options(OutDec)` says.
value_text <- function(value) {
    if (is.logical(value)) return(if (isTRUE(value)) "true" else "false")
    if (is.numeric(value)) {
        return(format(value, scientific = FALSE, trim = TRUE, digits = 15,
            decimal.mark = "."))
    }
    as.character(value)
}

# Percent-escaped as the app writes its fragment: letters, digits, `-_.~` and
# the `/:,|` it leaves readable.
escape <- function(text) {
    bytes <- charToRaw(enc2utf8(text))
    safe <- bytes %in% charToRaw(paste0("ABCDEFGHIJKLMNOPQRSTUVWXYZ",
        "abcdefghijklmnopqrstuvwxyz0123456789-_.~/:,|"))
    out <- sprintf("%%%02X", as.integer(bytes))
    out[safe] <- vapply(bytes[safe], rawToChar, "")
    paste(out, collapse = "")
}

# A view state as the app writes it into the fragment: its keys in order.
view_hash <- function(state) {
    state <- state[!vapply(state, is.null, NA)]
    keys <- c(intersect(KEY_ORDER, names(state)),
        setdiff(names(state), KEY_ORDER))
    values <- vapply(keys, function(key) escape(value_text(state[[key]])), "")
    paste(sprintf("%s=%s", keys, values), collapse = "&")
}

# The deck's own words among `maps`, which name a cell rather than a file: an
# empty one, a 3D model's, a tracks cell's (`panels/deck.ts`).
DECK_WORDS <- c("~", "3d", "tracks")

# A deck as `maps` writes it, each of its files named by `addr`: an address
# the frame reads, or a name a workspace keeps.
maps_text <- function(maps, addr = address) {
    parts <- strsplit(as.character(maps), "|", fixed = TRUE)[[1]]
    served <- vapply(parts, function(part) {
        if (trimws(part) %in% c("", DECK_WORDS)) part else addr(part)
    }, "", USE.NAMES = FALSE)
    paste(served, collapse = "|")
}

# A view key's value as the frame is sent it: one value, as the address bar
# writes it, and a file (`uri`, `uri2`, each of a deck's `maps`) named by
# `addr`. `NULL` is kept: it takes the key away.
view_value <- function(key, value, addr = address) {
    if (is.null(value)) return(NULL)
    if (length(value) != 1L) {
        stop("`", key, "` is given ", length(value), " values, and a key ",
            "takes one, written as the address bar writes it: genomes = ",
            "\"a,b\" for two genomes.", call. = FALSE)
    }
    if (key %in% c("uri", "uri2")) return(addr(value))
    if (identical(key, "maps")) return(maps_text(value, addr))
    value_text(value)
}

view_values <- function(values, addr = address) {
    out <- lapply(seq_along(values), function(i) {
        view_value(names(values)[[i]], values[[i]], addr)
    })
    names(out) <- names(values)
    out
}

# Keys named as the address bar names them, or refused by name.
.check_keys <- function(keys, what = "Every view keyword") {
    if (length(keys) > 0L &&
        (is.null(names(keys)) || any(!nzchar(names(keys))))) {
        stop(what, " is named, as the address bar names it: ",
            "transform = \"log10\", oe = TRUE.", call. = FALSE)
    }
    invisible(keys)
}

# deflate-raw, as the app's share links are written (`state/shareLink.ts`):
# R's zlib stream without its two-byte header and four-byte checksum.
.deflate_raw <- function(bytes) {
    stream <- memCompress(bytes, type = "gzip")
    stream[seq.int(3L, length(stream) - 4L)]
}

.base64url <- function(bytes) {
    text <- gsub("\n", "", jsonlite::base64_enc(bytes), fixed = TRUE)
    text <- chartr("+/", "-_", text)
    sub("=+$", "", text)
}

# A workspace as the fragment a share link carries: `session=` and the file,
# deflated and in base64url.
.session_hash <- function(workspace) {
    json <- jsonlite::toJSON(workspace, auto_unbox = TRUE, null = "null",
        digits = NA)
    paste0("session=", .base64url(.deflate_raw(charToRaw(enc2utf8(json)))))
}
