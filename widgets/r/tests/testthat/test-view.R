# A view (SPECS §21.5): what chromosomix() makes from what a Bioconductor
# user holds, and the generics that read and change it.

test_that("a map is a path, an address or a file HiCExperiment names", {
    view <- chromosomix("https://d.example/a.mcool",
        focus = "II:1-100000", resolution = 5000, transform = "log10")
    expect_s4_class(view, "ChromosomixView")
    expect_equal(fileName(view), "https://d.example/a.mcool")
    expect_equal(focus(view), "II:1-100000")
    expect_equal(resolution(view), 5000)
    expect_equal(view@keys, list(transform = "log10"))
    cool <- HiCExperiment::CoolFile(yeast_mcool(), resolution = 16000)
    expect_equal(fileName(chromosomix(cool)), yeast_mcool())
    # A whole map opens at the viewer's own fit; a block at the file's.
    expect_null(resolution(chromosomix(cool)))
    expect_equal(resolution(chromosomix(cool, focus = "II")), 16000)
    deck <- chromosomix(c("https://d.example/a.cool", "https://d.example/b.cool"))
    expect_length(deck@maps, 2L)
})

test_that("a HiCExperiment is its file at its focus and resolution, its features as tracks", {
    hic <- HiCExperiment::import(
        HiCExperiment::CoolFile(yeast_mcool(), resolution = 16000),
        focus = "II:1-400000")
    borders <- GenomicRanges::GRanges("II:100001-104000")
    HiCExperiment::topologicalFeatures(hic, "borders") <- borders
    view <- chromosomix(hic)
    expect_equal(focus(view), "II:1-400000")
    expect_equal(resolution(view), 16000)
    expect_equal(trackNames(view), "borders")
    expect_identical(track(view, "borders"), borders)
    HiCExperiment::scores(hic, "detrended") <- rep(0, length(hic))
    expect_message(chromosomix(hic), "detrended, computed in R")
})

test_that("ranges or a track as the map are a 1D browser of them", {
    peaks <- GenomicRanges::GRanges("II:1-100", score = 2)
    view <- chromosomix(peaks, locus = "II:1-1000")
    expect_length(view@maps, 0L)
    expect_equal(trackNames(view), "track1")
    expect_equal(range(view), GenomicRanges::GRanges("II:1-1000"))
    bw <- rtracklayer::BigWigFile("https://d.example/ATAC.bw")
    expect_equal(trackNames(chromosomix(bw)), "ATAC.bw")
    expect_equal(trackNames(chromosomix(NULL, tracks = list(a = bw, b = peaks))),
        c("a", "b"))
})

test_that("tracks are named, uniquely, and refused by name when they are not tracks", {
    view <- chromosomix("https://d.example/a.cool",
        tracks = list("https://d.example/x.bw", "https://d.example/x.bw",
            GenomicRanges::GRanges("II:1-2")))
    expect_equal(trackNames(view), c("x.bw", "x.bw_1", "track3"))
    expect_error(chromosomix("https://d.example/a.cool", tracks = list(1)),
        "not a numeric")
    connection <- file(tempfile(fileext = ".bed"))
    on.exit(close(connection), add = TRUE)
    expect_error(chromosomix("https://d.example/a.cool", tracks = list(
        rtracklayer::BEDFile(connection))), "name its path")
})

test_that("focus is HiCExperiment's: rows then columns, from 1", {
    view <- chromosomix("https://d.example/a.cool", focus = "II:1-100")
    view <- refocus(view, "II:1-100|III:1-50")
    expect_equal(range(view), GenomicRanges::GRanges(c("II:1-100", "III:1-50")))
    focus(view) <- GenomicRanges::GRanges("IV:11-20")
    expect_equal(focus(view), "IV:11-20")
    view <- chromosomix("https://d.example/a.cool", focus = "II:1-1000",
        window = "II:101-200")
    expect_equal(view@window, "II:101-200")
    # A new focus drops a window inside the old one.
    focus(view) <- "III:1-10"
    expect_length(view@window, 0L)
    # `region` is focus's other name, and `region2` its columns.
    view <- chromosomix("https://d.example/a.cool", region = "II:1-10",
        region2 = "III:1-5")
    expect_equal(focus(view), "II:1-10|III:1-5")
    expect_error(chromosomix("https://d.example/a.cool", focus = "II:1-2",
        region = "II:1-2"), "not both")
    expect_error(chromosomix("https://d.example/a.cool", region2 = "II:1-2"),
        "columns")
    expect_error(chromosomix("https://d.example/a.cool", uri = "b.cool"),
        "first argument")
})

test_that("zoom sets a resolution, resolutions are the file's", {
    view <- chromosomix(yeast_mcool(), focus = "II:1-100000")
    expect_equal(resolutions(view), c(4000, 16000))
    expect_equal(resolution(zoom(view, 8000)), 8000)
    expect_null(resolutions(chromosomix("https://d.example/a.mcool")))
    expect_error(zoom(view, -1), "one bin size")
})

test_that("tracks are read, replaced and taken away by name", {
    view <- chromosomix("https://d.example/a.cool")
    track(view, "peaks") <- GenomicRanges::GRanges("II:1-10")
    track(view, "atac") <- "https://d.example/a.bw"
    expect_equal(trackNames(view), c("peaks", "atac"))
    expect_equal(track(view, "atac"), "https://d.example/a.bw")
    track(view, "peaks") <- NULL
    expect_equal(trackNames(view), "atac")
    expect_error(track(view, "none"), "no track named")
})

test_that("a view is changed by the requests, as a value", {
    view <- chromosomix("https://d.example/a.cool") |>
        chromosomix_goto("II:1-100|III:1-50") |>
        chromosomix_navigate(transform = "log2", oe = TRUE) |>
        chromosomix_add(peaks = GenomicRanges::GRanges("II:1-2"),
            "https://d.example/b.bw")
    expect_equal(focus(view), "II:1-100|III:1-50")
    expect_equal(view@keys, list(transform = "log2", oe = TRUE))
    expect_equal(trackNames(view), c("peaks", "b.bw"))
    view <- chromosomix_navigate(view, transform = NULL, region2 = NULL,
        locus = "II:5-10", resolution = 1000)
    expect_equal(view@keys, list(oe = TRUE))
    expect_equal(focus(view), "II:1-100")
    expect_equal(view@locus, "II:5-10")
    expect_equal(resolution(view), 1000)
    expect_error(chromosomix_navigate(view, transform = c("a", "b")),
        "given 2 values")
    expect_error(chromosomix_navigate(view, "log2"), "named")
    # In a 1D browser, goto places the locus.
    browser <- chromosomix(tracks = "https://d.example/b.bw") |>
        chromosomix_goto(GenomicRanges::GRanges("II:11-20"))
    expect_equal(browser@locus, "II:11-20")
})

test_that("a view says what it is, and keeps metadata", {
    view <- chromosomix("https://d.example/a.cool", focus = "II:1-10",
        tracks = list(atac = "https://d.example/a.bw"), oe = TRUE)
    S4Vectors::metadata(view)$note <- "kept"
    expect_equal(S4Vectors::metadata(view)$note, "kept")
    out <- capture.output(show(view))
    expect_equal(out[1:3], c("class: ChromosomixView",
        "map: https://d.example/a.cool", "focus: II:1-10"))
    expect_true("tracks(1): atac (a.bw)" %in% out)
    expect_true("keys(1): oe = true" %in% out)
    expect_true(validObject(view))
})
