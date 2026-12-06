# What a view names a file by until it is drawn (SPECS §21.5).
#
# A source is one of three things:
#
# * a file the viewer reads where it is: a path on this machine or an address,
#   as a string, a BiocFile (rtracklayer's BigWigFile, BEDFile, GFFFile, ...;
#   HiCExperiment's CoolFile, HicFile, HicproFile, PairsFile) or an Rsamtools
#   file (BamFile, TabixFile, FaFile), whose index goes with it;
# * a Bioconductor object of ranges this session holds - a GRanges, a
#   GRangesList, a GInteractions, a Pairs of GRanges, a coverage RleList - sent
#   to the frame as a file's bytes once it is drawn: BED, bedGraph or BEDPE,
#   counted from 0 as those formats count. Nothing is written to disk and
#   nothing is served, so a knitted page carries them in itself.
#
# Paths are not served until the view is drawn: a view is a description, and
# describing one opens no port.

.SIDECARS <- c(".bai", ".csi", ".tbi", ".fai", ".crai")

# The object kinds sent as bytes.
.is_inline <- function(x) {
    is(x, "GenomicRanges") || is(x, "GRangesList") ||
        is(x, "GInteractions") || is(x, "RleList") ||
        (is(x, "Pairs") && is(S4Vectors::first(x), "GenomicRanges"))
}

.is_file_source <- function(x) {
    (is.character(x) && length(x) == 1L && !is.na(x) && nzchar(x)) ||
        is(x, "BiocFile") || is(x, "RsamtoolsFile")
}

.check_source <- function(x, what = "A file") {
    if (.is_file_source(x) || .is_inline(x)) {
        if (is(x, "BiocFile") && !is.character(BiocIO::resource(x))) {
            stop(what, " is read by the viewer where it is, so a ",
                class(x)[[1]], " on a connection cannot be one: name its ",
                "path.", call. = FALSE)
        }
        return(invisible(x))
    }
    stop(what, " is a path or an address, a BiocFile, a BamFile or ",
        "TabixFile, or a GRanges, GRangesList, GInteractions, Pairs or ",
        "RleList - not a ", class(x)[[1]], ".", call. = FALSE)
}

# A list of sources from what a user hands over: one source, a character
# vector of several, or a list or List of them. Names are kept.
.as_sources <- function(x, what = "A track") {
    if (is.null(x)) return(S4Vectors::SimpleList())
    if (is.character(x)) {
        x <- as.list(x)
    } else if (is(x, "List") && !.is_inline(x)) {
        x <- as.list(x)
    } else if (!is.list(x)) {
        x <- list(x)
    }
    for (each in x) .check_source(each, what)
    S4Vectors::SimpleList(x)
}

# The path or the address a file source names, as given.
.source_path <- function(x) {
    if (is.character(x)) return(x)
    if (is(x, "RsamtoolsFile")) return(BiocGenerics::path(x))
    if (is(x, "BiocFile")) return(BiocIO::resource(x))
    NA_character_
}

# How a source reads in a summary: its file's name, or what it holds.
.source_label <- function(x) {
    if (.is_file_source(x)) {
        path <- .source_path(x)
        return(sub("^.*/", "", sub("[?#].*$", "", path)))
    }
    count <- function(noun) {
        sprintf("%s of %s %s%s", class(x)[[1]], format(length(x),
            big.mark = ","), noun, if (length(x) == 1L) "" else "s")
    }
    if (is(x, "GInteractions") || is(x, "Pairs")) return(count("pair"))
    if (is(x, "RleList")) return(sprintf("coverage (%s)", class(x)[[1]]))
    count("range")
}

# A file source as the frame is sent it: its address (`address()`, or the
# name `addr` gives it), with what the viewer needs beside it - an index that
# is not where it would look (`#index=`), the bins of a HiC-Pro matrix
# (`#bins=`).
.source_address <- function(x, addr = address) {
    if (is.character(x)) return(addr(x))
    if (is(x, "RsamtoolsFile")) {
        path <- BiocGenerics::path(x)
        index <- tryCatch(Rsamtools::index(x), error = function(e) NA)
        out <- addr(path)
        if (length(index) == 1L && !is.na(index) && nzchar(index) &&
            !index %in% paste0(path, .SIDECARS)) {
            out <- paste0(out, "#index=", addr(index))
        }
        return(out)
    }
    if (is(x, "HicproFile")) {
        out <- addr(BiocIO::resource(x))
        bed <- x@bed
        if (length(bed) == 1L && !is.na(bed) && nzchar(bed)) {
            out <- paste0(out, "#bins=", addr(bed))
        }
        return(out)
    }
    addr(BiocIO::resource(x))
}

# A name for an object sent as bytes: what the user called it, made a file
# name, with the extension that says what the bytes are.
.file_name <- function(label, extension) {
    label <- gsub("[^A-Za-z0-9._-]+", "_", label)
    label <- sub("^[._]+", "", label)
    if (!nzchar(label)) label <- "track"
    paste0(label, ".", extension)
}

# An in-memory source as the frame is sent it: a file name and its bytes, in
# base64, which the widget's script makes a `File` of.
.source_bytes <- function(x, label) {
    written <- .as_text_file(x)
    bytes <- charToRaw(enc2utf8(written$text))
    list(name = .file_name(label, written$extension),
        data = gsub("\n", "", jsonlite::base64_enc(bytes), fixed = TRUE),
        size = length(bytes))
}

# Ranges as the text of the format that holds them.
.as_text_file <- function(x) {
    if (is(x, "RleList")) x <- .coverage_ranges(x)
    if (is(x, "GInteractions")) {
        return(list(text = .bedpe_text(InteractionSet::anchors(x, "first"),
            InteractionSet::anchors(x, "second"), S4Vectors::mcols(x)),
            extension = "bedpe"))
    }
    if (is(x, "Pairs")) {
        return(list(text = .bedpe_text(S4Vectors::first(x),
            S4Vectors::second(x), S4Vectors::mcols(x)), extension = "bedpe"))
    }
    if (is(x, "GRangesList")) {
        return(list(text = .bed12_text(x), extension = "bed"))
    }
    if (.is_signal(x)) {
        return(list(text = .bedgraph_text(x), extension = "bedgraph"))
    }
    list(text = .bed_text(x), extension = "bed")
}

# Coverage as the runs that are not zero, each with its value as a score.
.coverage_ranges <- function(x) {
    ranges <- methods::as(x, "GRanges")
    ranges[S4Vectors::mcols(ranges)[["score"]] != 0]
}

# A signal - a score per range, no names, no range over another - is a
# bedGraph, which the viewer draws as a signal; anything else is a BED.
.is_signal <- function(x) {
    columns <- S4Vectors::mcols(x)
    is.numeric(columns[["score"]]) && is.null(columns[["name"]]) &&
        IRanges::isDisjoint(x)
}

.chrom <- function(x) as.character(seqnames(x))
.start0 <- function(x) .whole_number(BiocGenerics::start(x) - 1)
.end1 <- function(x) .whole_number(BiocGenerics::end(x))

.lines <- function(...) {
    rows <- paste(..., sep = "\t")
    if (length(rows) == 0L) return("")
    paste0(paste(rows, collapse = "\n"), "\n")
}

# A number as a text file writes it: as short as it is exact to 15 digits,
# each on its own, with a point and no exponent.
.number_text <- function(x) {
    trimws(formatC(as.numeric(x), digits = 15, format = "fg",
        decimal.mark = "."))
}

# A range with no value is no part of a signal: it is left out.
.bedgraph_text <- function(x) {
    score <- S4Vectors::mcols(x)[["score"]]
    kept <- !is.na(score)
    x <- x[kept]
    .lines(.chrom(x), .start0(x), .end1(x), .number_text(score[kept]))
}

.column <- function(columns, name, default, n) {
    value <- columns[[name]]
    if (is.null(value)) return(rep(default, n))
    value <- as.character(value)
    value[is.na(value) | !nzchar(value)] <- default
    value
}

.strand_text <- function(x) {
    strand <- as.character(BiocGenerics::strand(x))
    strand[strand == "*"] <- "."
    strand
}

.score_text <- function(columns, n) {
    score <- columns[["score"]]
    if (!is.numeric(score)) return(rep("0", n))
    out <- .number_text(score)
    out[is.na(score)] <- "0"
    out
}

.bed_text <- function(x) {
    columns <- S4Vectors::mcols(x)
    n <- length(x)
    names <- if (is.null(columns[["name"]]) && !is.null(names(x))) {
        names(x)
    } else {
        .column(columns, "name", ".", n)
    }
    .lines(.chrom(x), .start0(x), .end1(x), names, .score_text(columns, n),
        .strand_text(x))
}

.bedpe_text <- function(first, second, columns) {
    n <- length(first)
    .lines(.chrom(first), .start0(first), .end1(first), .chrom(second),
        .start0(second), .end1(second), .column(columns, "name", ".", n),
        .score_text(columns, n), .strand_text(first), .strand_text(second))
}

# A GRangesList as BED12: one row per element, its ranges as the blocks - a
# transcript and its exons. Every element lies on one sequence and strand.
.bed12_text <- function(x) {
    x <- x[S4Vectors::elementNROWS(x) > 0L]
    if (length(x) == 0L) return("")
    rows <- vapply(seq_along(x), function(i) {
        part <- sort(x[[i]])
        chrom <- unique(.chrom(part))
        strand <- unique(.strand_text(part))
        if (length(chrom) != 1L || length(strand) != 1L) {
            stop("Element ", i, " of the GRangesList lies on more than ",
                "one sequence or strand, which BED12 cannot write.",
                call. = FALSE)
        }
        start <- min(BiocGenerics::start(part)) - 1
        end <- max(BiocGenerics::end(part))
        sizes <- paste0(.whole_number(BiocGenerics::width(part)),
            collapse = ",")
        starts <- paste0(.whole_number(BiocGenerics::start(part) - 1 - start),
            collapse = ",")
        name <- if (is.null(names(x))) NA else names(x)[[i]]
        if (is.na(name) || !nzchar(name)) name <- "."
        paste(chrom, .whole_number(start), .whole_number(end), name, "0",
            strand, .whole_number(start), .whole_number(end), "0",
            length(part), sizes, starts, sep = "\t")
    }, "")
    paste0(paste(rows, collapse = "\n"), "\n")
}
