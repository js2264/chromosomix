# Coordinates (SPECS §26.1).
#
# Everything this package takes and gives back is counted as a GRanges counts:
# from 1, both ends included. "IV:1000001-1400000" is the 400 kb from base
# 1,000,001 to base 1,400,000 - the string the viewer's own locus box shows
# for it, and the one HiCExperiment's `focus` takes. The viewer's map keys
# (`region`, `region2` and its one-shot `focus`) count from 0 with the end
# excluded, as cooler does: a block is written that way on its way to the
# frame and read back from it, one base apart.
#
# A block is the part of a map a view reads: one locus, its rows and its
# columns, or two - the rows, then the columns - for an off-diagonal block,
# written "A|B" as HiCExperiment writes it.

# One locus: a sequence, and its first and last base, both NA for the whole
# sequence.
.locus <- function(seqnames, start = NA_real_, end = NA_real_) {
    list(seqnames = as.character(seqnames), start = as.numeric(start),
        end = as.numeric(end))
}

.whole <- function(locus) is.na(locus$start)

# A number as the address bar writes one: whole, no exponent, no separator.
.whole_number <- function(value) sprintf("%.0f", as.numeric(value))

# The en dash a locus box writes, and the multiplication sign between the two
# loci of a block, as UTF-8 bytes: matched byte by byte, so a session in a
# locale that is not UTF-8 reads them too, and kept out of the source as
# escapes, which such a session cannot parse into the characters.
.EN_DASH <- rawToChar(as.raw(c(0xe2, 0x80, 0x93)))
.TIMES <- rawToChar(as.raw(c(0xc3, 0x97)))

.ascii_dashes <- function(text) {
    text <- gsub(.EN_DASH, "-", as.character(text), fixed = TRUE,
        useBytes = TRUE)
    gsub(.TIMES, " x ", text, fixed = TRUE, useBytes = TRUE)
}

# "IV:1,000,001-1,400,000", "IV:1000001..1400000", the same with an en dash,
# "IV:1000001" (one base) or "IV" (the whole sequence). `machine`: as the
# viewer's map keys write one, counted from 0 with the end excluded.
.parse_locus <- function(text, machine = FALSE) {
    text <- trimws(.ascii_dashes(text))
    if (length(text) != 1L || is.na(text) || !nzchar(text)) {
        stop("A locus is one string, such as \"IV:1000001-1400000\".",
            call. = FALSE)
    }
    pattern <- paste0("^(.*):([0-9][0-9,_]*)",
        "(?:\\s*(?:-|\\.\\.)\\s*([0-9][0-9,_]*))?$")
    found <- regmatches(text, regexec(pattern, text, perl = TRUE))[[1]]
    if (length(found) == 0L) {
        if (grepl("[:\\s]", text, perl = TRUE)) {
            stop("\"", text, "\" is not a locus: write one as ",
                "\"IV:1000001-1400000\", or a sequence's name alone.",
                call. = FALSE)
        }
        return(.locus(text))
    }
    number <- function(part) as.numeric(gsub("[,_]", "", part))
    start <- number(found[[3]])
    single <- !nzchar(found[[4]])
    end <- if (single) start else number(found[[4]])
    if (machine) {
        start <- start + 1
        if (single) end <- start
    }
    if (start < 1) {
        stop("\"", text, "\" starts at base ", .whole_number(start),
            ", and bases are counted from 1.", call. = FALSE)
    }
    if (end < start) {
        stop(sprintf("\"%s\" ends before it starts.", text), call. = FALSE)
    }
    .locus(trimws(found[[2]]), start, end)
}

# A locus as the viewer's locus box shows one, or as its map keys take one.
.locus_text <- function(locus, machine = FALSE) {
    if (.whole(locus)) return(locus$seqnames)
    start <- if (machine) locus$start - 1 else locus$start
    sprintf("%s:%s-%s", locus$seqnames, .whole_number(start),
        .whole_number(locus$end))
}

# A block, from what a user hands over: a string ("IV:1-100", "A|B", "A x B"),
# a GRanges of one or two ranges, or a GInteractions or Pairs of one pair.
.as_block <- function(x) {
    if (is.null(x)) return(NULL)
    if (is(x, "GInteractions")) {
        if (length(x) != 1L) {
            stop("A focus is one block: a GInteractions of one pair.",
                call. = FALSE)
        }
        return(.simplify_block(list(
            .range_locus(InteractionSet::anchors(x, type = "first")),
            .range_locus(InteractionSet::anchors(x, type = "second")))))
    }
    if (is(x, "Pairs")) {
        if (length(x) != 1L) {
            stop("A focus is one block: a Pairs of one pair.", call. = FALSE)
        }
        return(.simplify_block(list(.range_locus(S4Vectors::first(x)),
            .range_locus(S4Vectors::second(x)))))
    }
    if (is(x, "GenomicRanges")) {
        if (!length(x) %in% c(1L, 2L)) {
            stop("A focus is one range, or two - the rows, then the ",
                "columns - and this GRanges has ", length(x), ".",
                call. = FALSE)
        }
        block <- lapply(seq_along(x), function(i) .range_locus(x[i]))
        return(.simplify_block(block))
    }
    if (is.character(x) && length(x) == 1L && !is.na(x)) {
        parts <- strsplit(.ascii_dashes(x), "\\s*\\|\\s*|\\s+x\\s+",
            perl = TRUE)[[1]]
        if (!length(parts) %in% c(1L, 2L) || any(!nzchar(trimws(parts)))) {
            stop("\"", x, "\" is not a block: one locus, or two written ",
                "\"rows|columns\".", call. = FALSE)
        }
        return(.simplify_block(lapply(parts, .parse_locus)))
    }
    if (is.character(x) && length(x) == 3L) {
        return(list(.locus(x[[1]], as.numeric(x[[2]]), as.numeric(x[[3]]))))
    }
    stop("A focus is a string such as \"IV:1000001-1400000\" or ",
        "\"II:1-100000|III:1-100000\", a GRanges of one or two ranges, or a ",
        "GInteractions of one pair.", call. = FALSE)
}

# The one range of a GRanges as a locus.
.range_locus <- function(x) {
    .locus(as.character(seqnames(x))[[1L]], BiocGenerics::start(x)[[1L]],
        BiocGenerics::end(x)[[1L]])
}

# Two loci that are one are one: the square on the diagonal.
.simplify_block <- function(block) {
    if (length(block) == 2L && identical(block[[1]], block[[2]])) {
        return(block[1L])
    }
    block
}

.block_text <- function(block) {
    if (is.null(block)) return(character())
    paste(vapply(block, .locus_text, ""), collapse = "|")
}

# A locus as GRanges takes one; a whole sequence, whose length a view does
# not know, ends at the largest integer.
.locus_granges <- function(loci) {
    starts <- vapply(loci, function(l) if (.whole(l)) 1 else l$start, 0)
    ends <- vapply(loci, function(l)
        if (.whole(l)) .Machine$integer.max else l$end, 0)
    GenomicRanges::GRanges(vapply(loci, `[[`, "", "seqnames"),
        IRanges::IRanges(starts, ends))
}

# A focus kept as HiCExperiment keeps one: a string, or nothing.
.focus_text <- function(x) .block_text(.as_block(x))

# A locus for the 1D browser: one range, as a string the locus box reads.
.as_locus <- function(x) {
    if (is.null(x)) return(character())
    block <- .as_block(x)
    if (length(block) != 1L) {
        stop("A locus is one range: the 1D browser shows one stretch.",
            call. = FALSE)
    }
    .locus_text(block[[1]])
}
