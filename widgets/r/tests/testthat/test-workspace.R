# Workspaces (SPECS §5.6, §8.6): views written as the file the app opens, and
# the file the app writes read back into views.

local_workspace_dir <- function(env = parent.frame()) {
    dir <- tempfile("workspace-")
    dir.create(file.path(dir, "data"), recursive = TRUE)
    do.call(on.exit, list(substitute(unlink(dir, recursive = TRUE),
        list(dir = dir)), add = TRUE), envir = env)
    normalizePath(dir, winslash = "/")
}

test_that("a view is written as a tab the app opens, its files named beside it", {
    dir <- local_workspace_dir()
    file.create(file.path(dir, "data", "a.mcool"))
    view <- chromosomix(
        paste0(file.path(dir, "data", "a.mcool"), "::/resolutions/4000"),
        focus = "II:100001-200000|III:1-50000", window = "II:120001-140000",
        resolution = 4000, transform = "log10", balance = TRUE,
        tracks = list(ATAC = "https://d.example/ATAC.bw",
            peaks = GenomicRanges::GRanges("II:101-200", name = "p")),
        bookmarks = GenomicRanges::GRanges("II:150001-160000",
            label = "here", resolution = 4000),
        marks = InteractionSet::GInteractions(
            GenomicRanges::GRanges(c("II:120001-125000", "III:1-2"))[1],
            GenomicRanges::GRanges(c("II:1-2", "III:10001-12000"))[2],
            kind = "rect"))
    path <- file.path(dir, "mine.chromosomix.json")
    file <- export(view, path)
    expect_s4_class(file, "ChromosomixFile")
    json <- jsonlite::fromJSON(path, simplifyVector = FALSE)
    expect_equal(json$kind, "chromosomix.workspace")
    expect_equal(json$version, 1L)
    expect_match(json$producer, "^chromosomix R package ")
    expect_match(json$createdAt, "^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z$")
    expect_equal(json$active, 0L)
    tab <- json$tabs[[1]]
    expect_equal(tab$state, list(uri = "data/a.mcool::/resolutions/4000",
        view = "region", region = "II:100000-200000", region2 = "III:0-50000",
        focus = "II:120000-140000", resolution = 4000L, transform = "log10",
        balance = TRUE))
    # An address as it is; an object of ranges written beside, and named.
    expect_equal(tab$tracks,
        list("https://d.example/ATAC.bw", "mine_files/peaks.bed"))
    expect_equal(readLines(file.path(dir, "mine_files", "peaks.bed")),
        "II\t100\t200\tp\t0\t.")
    expect_equal(tab$bookmarks, list(list(id = "b1", label = "here",
        contig = "II", start = 150000L, end = 160000L, binsize = 4000L)))
    expect_equal(tab$manual, list(list(id = "m1", kind = "rect",
        a = list(contig = "II", from = 120000L, to = 125000L),
        b = list(contig = "III", from = 10000L, to = 12000L),
        colour = "#111318")))
})

test_that("what is written is read back as it was", {
    dir <- local_workspace_dir()
    file.create(file.path(dir, "data", c("a.mcool", "b.cool")))
    first <- chromosomix(c(file.path(dir, "data", "a.mcool"),
        file.path(dir, "data", "b.cool")),
        focus = "II:100001-200000|III:1-50000", window = "II:120001-140000",
        resolution = 4000, transform = "log10", oe = TRUE,
        tracks = list(signal = GenomicRanges::GRanges("II:1-100",
            score = 2.5), "https://d.example/x.bam#index=https://d.example/i/x.bai"),
        bookmarks = GenomicRanges::GRanges("II:150001-160000",
            label = "here"),
        marks = InteractionSet::GInteractions(
            GenomicRanges::GRanges(c("II:120001-120001", "II:5001-5001")),
            GenomicRanges::GRanges(c("III:10001-10001", "II:5001-5001")),
            kind = c("arrowhead", "line"), axis = c("both", "vertical"),
            colour = c("#c0392b", NA)))
    second <- chromosomix(tracks = list("https://d.example/ATAC.bw"),
        locus = "IV:1001-2000")
    views <- ChromosomixViewList(loops = first, browser = second)
    S4Vectors::metadata(views)$active <- 2L
    path <- file.path(dir, "both.chromosomix.json")
    export(views, ChromosomixFile(path))
    read <- import(ChromosomixFile(path))
    expect_s4_class(read, "ChromosomixViewList")
    expect_equal(names(read), c("loops", "browser"))
    expect_equal(S4Vectors::metadata(read)$active, 2L)
    expect_match(S4Vectors::metadata(read)$producer, "^chromosomix R package")
    back <- read[["loops"]]
    expect_equal(vapply(as.list(back@maps), identity, ""),
        file.path(dir, "data", c("a.mcool", "b.cool")))
    expect_equal(focus(back), focus(first))
    expect_equal(back@window, first@window)
    expect_equal(resolution(back), 4000)
    expect_equal(back@keys, list(transform = "log10", oe = TRUE))
    expect_equal(trackNames(back), c("signal.bedgraph", "x.bam"))
    expect_equal(track(back, "signal.bedgraph"),
        file.path(dir, "both_files", "signal.bedgraph"))
    expect_equal(track(back, "x.bam"),
        "https://d.example/x.bam#index=https://d.example/i/x.bai")
    expect_equal(bookmarks(back), bookmarks(first))
    expect_equal(marks(back), marks(first))
    browser <- read[["browser"]]
    expect_length(browser@maps, 0L)
    expect_equal(trackNames(browser), "ATAC.bw")
    expect_equal(browser@locus, "IV:1001-2000")
    expect_equal(range(browser), GenomicRanges::GRanges("IV:1001-2000"))
})

test_that("a workspace the app wrote is read for what a view holds", {
    dir <- local_workspace_dir()
    file.create(file.path(dir, "beside.bed"))
    path <- file.path(dir, "app.chromosomix.json")
    writeLines(c('{"kind": "chromosomix.workspace", "version": 1,',
        '"createdAt": "2026-01-01T00:00:00.000Z",',
        '"producer": "chromosomix 0.21.0", "active": 1, "tabs": [',
        '{"name": "Whole", "state": {"uri":',
        '"https://d.example/a.mcool::/resolutions/5000", "view": "map",',
        '"transform": "log10", "balance": true, "vmax": 2.5, "x": 1},',
        '"tracks": [{"id": "t1", "source": {"kind": "remote",',
        '"name": "ATAC.bw", "url": "https://d.example/ATAC.bw"},',
        '"label": "ATAC"}, {"id": "t2", "source": {"kind": "local",',
        '"name": "dropped.bed"}, "label": "dropped"}, {"id": "t3",',
        '"source": {"kind": "local", "name": "beside.bed"},',
        '"label": "beside"}, {"id": "t4", "source": {"kind": "computed"}}],',
        '"bookmarks": [{"id": "x", "label": "boundary", "contig": "II",',
        '"start": 99, "end": 200, "binsize": 1000}, {"id": "bad"}],',
        '"manual": [{"id": "1", "kind": "arrowhead", "a": {"contig": "II",',
        '"bp": 1000.5}, "b": {"contig": "III", "bp": 2000},',
        '"colour": "#c0392b"}, {"id": "2", "kind": "line",',
        '"axis": "vertical", "at": {"contig": "II", "bp": 500},',
        '"colour": "#111318"}, {"id": "3", "kind": "oval"}]},',
        '{"state": {"uri": "data/b.cool", "view": "region",',
        '"region": "II:0-100000", "region2": "III:50000-60000",',
        '"focus": "II:1000-2000", "resolution": 1000,',
        '"maps": "data/c.cool|https://d.example/d.cool"},',
        '"tracks": ["data/peaks.bed", {"source": {"kind": "remote",',
        '"name": "x.bam", "url": "x.bam", "index": "idx/x.bam.bai"},',
        '"label": "reads"}]},',
        '{"state": {"uri": "https://d.example/ATAC.bw", "view": "browser",',
        '"locus": "II:1,001-20,000"}, "tracks": []},',
        '{"state": {"uri": ""}},',
        '{"state": {"uri": "https://d.example/a.cool", "maps": "3d|~"}}',
        ']}'), path)
    expect_message(views <- import(ChromosomixFile(path)),
        "Left out 1 track the app had from files dropped on its window.*dropped.bed")
    expect_equal(names(views), c("Whole", "b.cool", "ATAC.bw", "a.cool"))
    # The second tab was in front; the one dropped before it moves it.
    expect_equal(S4Vectors::metadata(views)$active, 2L)
    expect_equal(S4Vectors::metadata(views)$producer, "chromosomix 0.21.0")
    whole <- views[["Whole"]]
    expect_equal(fileName(whole), "https://d.example/a.mcool::/resolutions/5000")
    # In the app's own order of keys.
    expect_equal(whole@keys, list(view = "map", transform = "log10",
        vmax = 2.5, balance = TRUE))
    expect_equal(trackNames(whole), c("ATAC", "beside"))
    expect_equal(track(whole, "beside"), file.path(dir, "beside.bed"))
    expect_equal(bookmarks(whole), GenomicRanges::GRanges("II:100-200",
        label = "boundary", resolution = 1000))
    marks <- marks(whole)
    expect_equal(as.character(InteractionSet::anchors(marks, "first")),
        c("II:1001", "II:501"))
    expect_equal(as.character(InteractionSet::anchors(marks, "second")),
        c("III:2001", "II:501"))
    expect_equal(S4Vectors::mcols(marks)$kind, c("arrowhead", "line"))
    expect_equal(S4Vectors::mcols(marks)$axis, c("both", "vertical"))
    expect_equal(S4Vectors::mcols(marks)$colour, c("#c0392b", "#111318"))
    block <- views[["b.cool"]]
    expect_equal(fileName(block), file.path(dir, "data", "b.cool"))
    expect_equal(vapply(as.list(block@maps)[-1], identity, ""),
        c(file.path(dir, "data", "c.cool"), "https://d.example/d.cool"))
    expect_equal(focus(block), "II:1-100000|III:50001-60000")
    expect_equal(block@window, "II:1001-2000")
    expect_equal(resolution(block), 1000)
    expect_length(block@keys, 0L)
    expect_equal(trackNames(block), c("peaks.bed", "reads"))
    expect_equal(track(block, "reads"), paste0(file.path(dir, "x.bam"),
        "#index=", file.path(dir, "idx", "x.bam.bai")))
    browser <- views[["ATAC.bw"]]
    expect_length(browser@maps, 0L)
    expect_equal(browser@locus, "II:1001-20000")
    expect_length(browser@keys, 0L)
    expect_equal(views[["a.cool"]]@keys, list(maps = "3d|~"))
})

test_that("a workspace at an address names its files from there", {
    base <- "https://d.example/ws/x.chromosomix.json?token=1"
    view <- chromosomix:::.read_tab(list(state = list(uri = "b.cool",
        maps = "../c.cool"), tracks = list("/root.bw", "//e.example/y.bw")),
        base = base)
    expect_equal(fileName(view), "https://d.example/ws/b.cool")
    expect_equal(view@maps[[2]], "https://d.example/c.cool")
    expect_equal(as.list(view@tracks), list(root.bw = "https://d.example/root.bw",
        y.bw = "https://e.example/y.bw"))
    resolve <- chromosomix:::.resolve_url
    expect_equal(resolve("./y/./z.cool", "https://d.example/a/x.json"),
        "https://d.example/a/y/z.cool")
    expect_equal(resolve("../../../up.cool", "https://d.example/a/x.json"),
        "https://d.example/up.cool")
    expect_equal(resolve("dir/", "s3://bucket/a/x.json"), "s3://bucket/a/dir/")
})

test_that("a path is named from the workspace, its group kept", {
    name <- chromosomix:::.workspace_name
    expect_equal(name("/data/x/a.mcool::/resolutions/5000", "/data/ws"),
        "../x/a.mcool::/resolutions/5000")
    expect_equal(name("/data/ws/sub/a.bw", "/data/ws"), "sub/a.bw")
    expect_equal(name("https://d.example/a.bw", "/data/ws"),
        "https://d.example/a.bw")
})

test_that("what is not a workspace, or one too new, is refused", {
    dir <- local_workspace_dir()
    path <- file.path(dir, "x.chromosomix.json")
    writeLines('{"kind": "something.else"}', path)
    expect_error(import(ChromosomixFile(path)), "not a chromosomix workspace")
    writeLines('{"kind": "chromosomix.workspace", "version": 9, "tabs": []}',
        path)
    expect_error(import(ChromosomixFile(path)), "newer chromosomix")
    writeLines('{"kind": "chromosomix.workspace", "version": 1, "tabs": []}',
        path)
    expect_error(import(ChromosomixFile(path)), "no tab this package can read")
    view <- chromosomix("https://d.example/a.cool")
    expect_error(export(view, file.path(dir, "x.json")),
        "does not end in .chromosomix.json")
    expect_error(export(view, ChromosomixFile("https://d.example/x.json")),
        "written on this machine")
    expect_error(export(view, file.path(dir, "none", "x.chromosomix.json")),
        "not a directory")
    expect_error(export(chromosomix(), file.path(dir, "y.chromosomix.json")),
        "no map and no track")
})

test_that("views are a list of views, named for their tabs", {
    one <- chromosomix("https://d.example/a.cool")
    views <- ChromosomixViewList(a = one, b = one)
    expect_s4_class(views, "ChromosomixViewList")
    expect_equal(names(views), c("a", "b"))
    expect_identical(ChromosomixViewList(list(a = one, b = one)), views)
    expect_error(ChromosomixViewList(a = one, b = "x"))
    expect_s4_class(ChromosomixFile("x.chromosomix.json"), "ChromosomixFile")
})
