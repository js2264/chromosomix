# Bookmarks and marks (SPECS §8.1): what a reader keeps beside a map and
# draws on it, as Bioconductor holds the same things - places as a GRanges,
# marks on a contact map as a GInteractions, one pair of anchors per mark.

#' Bookmarks and marks
#'
#' Two things a reader of the viewer keeps with a map, which a view carries
#' as Bioconductor objects:
#'
#' * **bookmarks**, the places listed in the viewer's Bookmarks card, are a
#'   GRanges with a `label` column and a `resolution` one - the bin size the
#'   map was at when the place was kept, or `NA`;
#' * **marks**, drawn on the map, are a GInteractions of one pair of anchors
#'   per mark, with a `kind` column: an `"arrowhead"` points at the pixel of
#'   its two anchors - a loop, off the diagonal; a `"rect"` is a box over the
#'   block of its two anchors - a domain on the diagonal, the contacts of two
#'   loci off it; a `"line"` draws guide lines through the base of its first
#'   anchor, `axis` saying which (`"vertical"`, `"horizontal"`, `"both"`).
#'   `colour` is each mark's colour, and missing is the viewer's palette.
#'
#' A view's bookmarks and marks are drawn with it, carried in the frame's
#' address as a shared link carries a tab (SPECS §5.6); they are read from a
#' workspace and written into one by [import()] and [export()] with a
#' [ChromosomixFile]. Coordinates are counted from 1, as a GRanges counts.
#'
#' @param x A [ChromosomixView].
#' @param value A GRanges of places (`bookmarks<-`), or a GInteractions of
#'   marks (`marks<-`); a GRanges given as marks is a box on the diagonal per
#'   range. `NULL` empties either.
#' @return `bookmarks()`: a GRanges. `marks()`: a GInteractions. The setters:
#'   the view, changed.
#' @examples
#' view <- chromosomix("https://example.org/sample.mcool",
#'     focus = "chr2:10000001-14000000")
#' bookmarks(view) <- GenomicRanges::GRanges(
#'     c("chr2:10500001-10600000", "chr2:12000001-12100000"),
#'     label = c("a boundary", "a loop"))
#' tads <- GenomicRanges::GRanges("chr2:10000001-11000000")
#' marks(view) <- tads
#' marks(view)
#' @name bookmarks
#' @aliases bookmarks,ChromosomixView-method
#'   bookmarks<-,ChromosomixView-method marks,ChromosomixView-method
#'   marks<-,ChromosomixView-method
NULL

#' @rdname bookmarks
#' @export
setMethod("bookmarks", "ChromosomixView", function(x) x@bookmarks)

#' @rdname bookmarks
#' @export
setReplaceMethod("bookmarks", "ChromosomixView", function(x, value) {
    x@bookmarks <- .as_bookmarks(value)
    x
})

#' @rdname bookmarks
#' @export
setMethod("marks", "ChromosomixView", function(x) x@marks)

#' @rdname bookmarks
#' @export
setReplaceMethod("marks", "ChromosomixView", function(x, value) {
    x@marks <- .as_marks(value)
    x
})

.MARK_KINDS <- c("arrowhead", "rect", "line")
.LINE_AXES <- c("vertical", "horizontal", "both")
# What the viewer cycles hand-drawn marks through (`annotations/manual.ts`).
.MARK_PALETTE <- c("#111318", "#c0392b", "#1f5fa9", "#0f8a5f")

.as_bookmarks <- function(x) {
    if (is.null(x)) return(GenomicRanges::GRanges())
    if (is.character(x)) x <- .locus_granges(lapply(x, .parse_locus))
    if (!is(x, "GenomicRanges")) {
        stop("Bookmarks are a GRanges of places.", call. = FALSE)
    }
    x <- GenomicRanges::granges(x, use.mcols = TRUE)
    columns <- S4Vectors::mcols(x)
    label <- columns[["label"]]
    if (is.null(label)) label <- columns[["name"]]
    if (is.null(label)) label <- names(x)
    if (is.null(label)) label <- rep("", length(x))
    label <- as.character(label)
    label[is.na(label)] <- ""
    resolution <- columns[["resolution"]]
    if (is.null(resolution)) resolution <- rep(NA_real_, length(x))
    S4Vectors::mcols(x) <- S4Vectors::DataFrame(label = label,
        resolution = as.numeric(resolution))
    names(x) <- NULL
    x
}

.as_marks <- function(x) {
    if (is.null(x)) {
        x <- InteractionSet::GInteractions(GenomicRanges::GRanges(),
            GenomicRanges::GRanges())
    }
    if (is(x, "GenomicRanges")) {
        boxes <- InteractionSet::GInteractions(GenomicRanges::granges(x),
            GenomicRanges::granges(x))
        S4Vectors::mcols(boxes) <- S4Vectors::mcols(x)
        if (is.null(S4Vectors::mcols(boxes)[["kind"]])) {
            S4Vectors::mcols(boxes)$kind <- rep("rect", length(boxes))
        }
        x <- boxes
    }
    if (is(x, "Pairs")) {
        pairs <- InteractionSet::GInteractions(S4Vectors::first(x),
            S4Vectors::second(x))
        S4Vectors::mcols(pairs) <- S4Vectors::mcols(x)
        x <- pairs
    }
    if (!is(x, "GInteractions")) {
        stop("Marks are a GInteractions of anchor pairs, with a `kind` ",
            "column: \"arrowhead\", \"rect\" or \"line\".", call. = FALSE)
    }
    S4Vectors::mcols(x) <- .mark_columns(S4Vectors::mcols(x), length(x))
    x
}

# Marks' `kind`, `axis` and `colour`, checked, and filled in where missing.
.mark_columns <- function(columns, n) {
    kind <- columns[["kind"]]
    if (is.null(kind)) kind <- rep("arrowhead", n)
    kind <- as.character(kind)
    if (!all(kind %in% .MARK_KINDS)) {
        quoted <- function(x) paste0("\"", x, "\"", collapse = ", ")
        stop("A mark's kind is one of ", quoted(.MARK_KINDS), ", not ",
            quoted(unique(setdiff(kind, .MARK_KINDS))), ".", call. = FALSE)
    }
    axis <- columns[["axis"]]
    if (is.null(axis)) axis <- rep("both", n)
    axis <- as.character(axis)
    axis[is.na(axis)] <- "both"
    if (!all(axis[kind == "line"] %in% .LINE_AXES)) {
        stop("A line's axis is \"vertical\", \"horizontal\" or \"both\".",
            call. = FALSE)
    }
    colour <- columns[["colour"]]
    if (is.null(colour)) colour <- columns[["color"]]
    if (is.null(colour)) colour <- rep(NA_character_, n)
    colour <- as.character(colour)
    missing <- is.na(colour) | !nzchar(colour)
    colour[missing] <- .MARK_PALETTE[(which(missing) - 1L) %%
        length(.MARK_PALETTE) + 1L]
    S4Vectors::DataFrame(kind = kind, axis = axis, colour = colour)
}

# ---------------------------------------------------------------------------
# As the app writes them (`annotations/bookmarks.ts`, `annotations/manual.ts`):
# counted from 0, a bookmark's end and a box's edges excluded.
# ---------------------------------------------------------------------------

.bookmark_records <- function(x) {
    if (length(x) == 0L) return(list())
    columns <- S4Vectors::mcols(x)
    lapply(seq_along(x), function(i) {
        record <- list(id = sprintf("b%d", i), label = columns[["label"]][[i]],
            contig = as.character(seqnames(x))[[i]],
            start = BiocGenerics::start(x)[[i]] - 1,
            end = BiocGenerics::end(x)[[i]])
        if (!is.na(columns[["resolution"]][[i]])) {
            record$binsize <- columns[["resolution"]][[i]]
        }
        record
    })
}

.read_bookmarks <- function(records) {
    kept <- Filter(function(r) is.list(r) && is.character(r[["contig"]]) &&
        is.numeric(r[["start"]]) && is.numeric(r[["end"]]), records)
    if (length(kept) == 0L) return(.as_bookmarks(NULL))
    gr <- GenomicRanges::GRanges(vapply(kept, `[[`, "", "contig"),
        IRanges::IRanges(vapply(kept, function(r) r[["start"]] + 1, 0),
            vapply(kept, function(r) max(r[["end"]], r[["start"]] + 1), 0)))
    S4Vectors::mcols(gr) <- S4Vectors::DataFrame(
        label = vapply(kept, function(r) {
            if (is.character(r[["label"]])) r[["label"]] else ""
        }, ""),
        resolution = vapply(kept, function(r) {
            if (is.numeric(r[["binsize"]])) r[["binsize"]] else NA_real_
        }, 0))
    gr
}

.mark_records <- function(x) {
    if (length(x) == 0L) return(list())
    columns <- S4Vectors::mcols(x)
    first <- InteractionSet::anchors(x, type = "first")
    second <- InteractionSet::anchors(x, type = "second")
    point <- function(anchor, i) {
        list(contig = as.character(seqnames(anchor))[[i]],
            bp = BiocGenerics::start(anchor)[[i]] - 1)
    }
    span <- function(anchor, i) {
        list(contig = as.character(seqnames(anchor))[[i]],
            from = BiocGenerics::start(anchor)[[i]] - 1,
            to = BiocGenerics::end(anchor)[[i]])
    }
    lapply(seq_along(x), function(i) {
        kind <- columns[["kind"]][[i]]
        mark <- list(id = sprintf("m%d", i), kind = kind)
        if (kind == "line") {
            mark$axis <- columns[["axis"]][[i]]
            mark$at <- point(first, i)
        } else if (kind == "arrowhead") {
            mark$a <- point(first, i)
            mark$b <- point(second, i)
        } else {
            mark$a <- span(first, i)
            mark$b <- span(second, i)
        }
        mark$colour <- columns[["colour"]][[i]]
        mark
    })
}

.read_marks <- function(records) {
    is_point <- function(p) is.list(p) && is.character(p[["contig"]]) &&
        is.numeric(p[["bp"]])
    is_span <- function(s) is.list(s) && is.character(s[["contig"]]) &&
        is.numeric(s[["from"]]) && is.numeric(s[["to"]])
    kept <- Filter(function(m) {
        if (!is.list(m) || !is.character(m[["kind"]])) return(FALSE)
        switch(m[["kind"]],
            line = is_point(m[["at"]]),
            arrowhead = is_point(m[["a"]]) && is_point(m[["b"]]),
            rect = is_span(m[["a"]]) && is_span(m[["b"]]),
            FALSE)
    }, records)
    if (length(kept) == 0L) return(.as_marks(NULL))
    anchor <- function(m, side) {
        if (m[["kind"]] == "line") side <- "at"
        p <- m[[side]]
        if (m[["kind"]] == "rect") {
            from <- p[["from"]] + 1
            return(list(p[["contig"]], from, max(p[["to"]], from)))
        }
        base <- floor(p[["bp"]]) + 1
        list(p[["contig"]], base, base)
    }
    rows <- lapply(kept, anchor, side = "a")
    columns <- lapply(kept, anchor, side = "b")
    # Both sides on the same sequences, as the anchors of one map are.
    levels <- unique(c(vapply(rows, `[[`, "", 1L),
        vapply(columns, `[[`, "", 1L)))
    granges <- function(parts) {
        GenomicRanges::GRanges(
            factor(vapply(parts, `[[`, "", 1L), levels = levels),
            IRanges::IRanges(vapply(parts, `[[`, 0, 2L),
                vapply(parts, `[[`, 0, 3L)))
    }
    # In the order they were kept: the rows' anchor, then the columns'.
    marks <- InteractionSet::GInteractions(granges(rows), granges(columns))
    S4Vectors::mcols(marks) <- S4Vectors::DataFrame(
        kind = vapply(kept, `[[`, "", "kind"),
        axis = vapply(kept, function(m) {
            if (is.character(m[["axis"]])) m[["axis"]] else "both"
        }, ""),
        colour = vapply(kept, function(m) {
            if (is.character(m[["colour"]])) m[["colour"]] else NA_character_
        }, ""))
    .as_marks(marks)
}
