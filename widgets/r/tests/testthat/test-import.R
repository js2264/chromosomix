# The contacts a view shows, read into a HiCExperiment (SPECS §21.5).

test_that("a view's block is read at its resolution", {
    view <- chromosomix(yeast_mcool(), focus = "II:100001-200000",
        resolution = 4000)
    hic <- import(view)
    expect_s4_class(hic, "HiCExperiment")
    expect_equal(HiCExperiment::resolution(hic), 4000)
    expect_equal(HiCExperiment::focus(hic), "II:100001-200000")
    pairs <- HiCExperiment::interactions(hic)
    expect_gt(length(pairs), 0L)
    for (side in c("first", "second")) {
        anchors <- InteractionSet::anchors(pairs, side)
        expect_true(all(as.character(GenomicRanges::seqnames(anchors)) ==
            "II"))
        expect_true(all(BiocGenerics::start(anchors) >= 100001 &
            BiocGenerics::end(anchors) <= 200000))
    }
    # Off the diagonal: the rows, then the columns.
    block <- import(refocus(view, "II:100001-200000|III:1-100000"))
    expect_equal(HiCExperiment::focus(block), "II:100001-200000|III:1-100000")
    expect_true(all(as.character(GenomicRanges::seqnames(
        InteractionSet::anchors(HiCExperiment::interactions(block),
            "second"))) == "III"))
})

test_that("a resolution the view adds bins up to is read at the nearest the file holds", {
    view <- chromosomix(yeast_mcool(), focus = "III:1-100000")
    expect_message(hic <- import(zoom(view, 8000)),
        "draws bins of 8000.*read at 4000")
    expect_equal(HiCExperiment::resolution(hic), 4000)
    expect_message(coarse <- import(zoom(view, 32000)), "read at 16000")
    expect_equal(HiCExperiment::resolution(coarse), 16000)
    expect_error(import(zoom(view, 6000)),
        "no resolution 6000 is a multiple of: it holds 4000, 16000")
    # The resolution the address names, and the file's first with none.
    named <- chromosomix(paste0(yeast_mcool(), "::/resolutions/16000"),
        focus = "III")
    expect_equal(HiCExperiment::resolution(import(named)), 16000)
    expect_equal(HiCExperiment::resolution(import(view)), 4000)
    cool <- chromosomix(HiCExperiment::CoolFile(yeast_mcool(),
        resolution = 16000), focus = "III:1-50000")
    expect_equal(HiCExperiment::resolution(import(cool)), 16000)
})

test_that("a .cool, which holds one resolution, is read without naming it", {
    # The .mcool's 4 kb, as a .cool of its own: its groups at the root.
    cool <- withr::local_tempfile(fileext = ".cool")
    rhdf5::h5createFile(cool)
    from <- rhdf5::H5Fopen(yeast_mcool())
    to <- rhdf5::H5Fopen(cool)
    for (group in c("bins", "chroms", "indexes", "pixels")) {
        rhdf5::H5Ocopy(from, paste0("/resolutions/4000/", group), to,
            paste0("/", group))
    }
    rhdf5::H5Fclose(from)
    rhdf5::H5Fclose(to)
    view <- chromosomix(cool, focus = "II:100001-200000", resolution = 4000)
    expect_equal(resolutions(view), 4000)
    hic <- import(view)
    expect_s4_class(hic, "HiCExperiment")
    expect_equal(HiCExperiment::resolution(hic), 4000L)
    expect_equal(HiCExperiment::focus(hic), "II:100001-200000")
    # Drawn coarser, by adding its bins up: read at its own, said so.
    expect_message(coarser <- import(zoom(view, 8000)), "read at 4000")
    expect_equal(HiCExperiment::resolution(coarser), 4000L)
})

test_that("a map whose path holds a ~ is read from its long form, or refused", {
    # HiCExperiment reads every ~ as the home directory; Windows writes one
    # in each short name, its temporary directory's among them.
    dir <- withr::local_tempdir()
    held <- file.path(dir, "maps~1")
    dir.create(held)
    file.copy(yeast_mcool(), file.path(held, "a.mcool"))
    view <- chromosomix(file.path(held, "a.mcool"), focus = "II:1-50000",
        resolution = 4000)
    expect_error(import(view), "has a ~ in it")
    expect_null(resolutions(view))
    # A path that is another's name for one without: a link, here, as a
    # short name is on Windows.
    skip_on_os("windows")
    long <- file.path(dir, "long")
    dir.create(long)
    file.copy(yeast_mcool(), file.path(long, "a.mcool"))
    file.symlink(file.path(long, "a.mcool"), file.path(dir, "b~1.mcool"))
    linked <- chromosomix(file.path(dir, "b~1.mcool"), focus = "II:1-50000",
        resolution = 4000)
    expect_equal(resolutions(linked), c(4000, 16000))
    hic <- import(linked)
    expect_equal(HiCExperiment::resolution(hic), 4000L)
    expect_equal(HiCExperiment::focus(hic), "II:1-50000")
})

test_that("a map is read on this machine, as HiCExperiment reads one", {
    expect_error(import(chromosomix("https://d.example/a.mcool")),
        "is an address, read by the viewer")
    expect_error(import(chromosomix(tracks = "https://d.example/a.bw")),
        "no map to read")
    dir <- tempfile("maps-")
    dir.create(dir)
    on.exit(unlink(dir, recursive = TRUE), add = TRUE)
    file.create(file.path(dir, c("a.pairs", "b.matrix", "c.txt")))
    expect_error(import(chromosomix(file.path(dir, "a.pairs"))),
        "import\\(PairsFile\\(path\\)\\)")
    expect_error(import(chromosomix(file.path(dir, "b.matrix"))),
        "HicproFile\\(matrix, bed = bins\\)")
    expect_error(import(chromosomix(file.path(dir, "c.txt"))),
        "not a map HiCExperiment reads")
    expect_error(import(chromosomix(file.path(dir, "none.cool"))),
        "not a file on this machine")
})
