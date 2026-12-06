# A view, drawn (SPECS §21.5): the address its frame opens, the tracks sent
# to it once it is up, and the requests made after.

# A share link's workspace, read back as the app reads it: base64url of
# deflate-raw (SPECS §5.5), inflated by node's zlib.
shared_workspace <- function(widget) {
    node <- Sys.which("node")
    skip_if(!nzchar(node), "no node to inflate a share link with")
    payload <- sub("^.*#session=", "", widget$x$src)
    script <- paste0("process.stdout.write(require('zlib').inflateRawSync(",
        "Buffer.from(process.argv[1], 'base64url')).toString())")
    json <- system2(node, c("-e", shQuote(script), payload), stdout = TRUE)
    jsonlite::fromJSON(paste(json, collapse = "\n"), simplifyVector = FALSE)
}

test_that("a view is drawn as the site framed, its keys in the fragment", {
    local_no_viewer()
    widget <- drawn(chromosomix("https://data.example/yeast.cool",
        focus = "IV:1000001-1400000", transform = "log10", balance = TRUE))
    expect_s3_class(widget, "chromosomix")
    expect_match(widget$x$src, "^https://chromosomix\\.app/\\?embed=1#")
    # The block counted from 0, as the map's keys count.
    expect_equal(fragment(widget), list(
        uri = "https://data.example/yeast.cool", view = "region",
        region = "IV:1000000-1400000", transform = "log10",
        balance = "true"))
    expect_length(widget$x$files, 0L)
    expect_false(widget$x$browser)
})

test_that("a block's columns, a window and a resolution are keys too", {
    local_no_viewer()
    widget <- drawn(chromosomix("https://d.example/a.cool",
        focus = "II:1-100000|III:50001-60000", window = "II:10001-20000",
        resolution = 1000))
    expect_equal(fragment(widget), list(uri = "https://d.example/a.cool",
        view = "region", region = "II:0-100000", region2 = "III:50000-60000",
        focus = "II:10000-20000", resolution = "1000"))
    # A view of its own is kept: a block read in the deck, say.
    deck <- drawn(chromosomix("https://d.example/a.cool", focus = "II:1-10",
        view = "deck"))
    expect_equal(fragment(deck)$view, "deck")
})

test_that("the fragment is written in the app's key order and spelling", {
    expect_equal(chromosomix:::view_hash(list(transform = "log2",
        uri = "https://d.example/a.mcool::/resolutions/5000", vmax = 12.5)),
        "uri=https://d.example/a.mcool::/resolutions/5000&transform=log2&vmax=12.5")
    expect_equal(chromosomix:::view_hash(list(uri = "a b.cool",
        maps = "b.cool|c.cool", locus = "I:1,000-2,000", contacts = 1e7)),
        "uri=a%20b.cool&maps=b.cool|c.cool&contacts=10000000&locus=I:1,000-2,000")
    # The lower triangle's own reading (§5.10) after the map's.
    expect_equal(chromosomix:::view_hash(list(vmax2 = 3, oe2 = TRUE,
        uri = "a.cool", lower = TRUE, flip = TRUE)),
        "uri=a.cool&flip=true&lower=true&oe2=true&vmax2=3")
})

test_that("tracks go to the frame once it is up, and with no map it opens on its picker", {
    local_no_viewer()
    widget <- drawn(chromosomix("https://d.example/a.cool",
        tracks = c("https://d.example/ATAC.bw", "s3://bucket/genes.gtf")))
    expect_equal(widget$x$files,
        list("https://d.example/ATAC.bw", "s3://bucket/genes.gtf"))
    browser <- drawn(chromosomix(tracks = "https://d.example/ATAC.bw"))
    expect_equal(browser$x$src, "https://chromosomix.app/?embed=1")
    expect_true(browser$x$browser)
    # One file is still a list to the frame, not a string.
    expect_match(as.character(htmlwidgets:::toJSON(browser$x)),
        '"files":\\["https://d.example/ATAC.bw"\\]')
})

test_that("an index is named beside its file when it is not where it is looked for", {
    local_no_viewer()
    bam <- Rsamtools::BamFile("https://d.example/a.bam",
        index = "https://d.example/idx/a.bam.bai")
    beside <- Rsamtools::BamFile("https://d.example/b.bam",
        index = "https://d.example/b.bam.bai")
    bigwig <- rtracklayer::BigWigFile("https://d.example/c.bw")
    widget <- drawn(chromosomix("https://d.example/a.cool",
        tracks = list(bam, beside, bigwig)))
    expect_equal(widget$x$files, list(
        "https://d.example/a.bam#index=https://d.example/idx/a.bam.bai",
        "https://d.example/b.bam", "https://d.example/c.bw"))
})

test_that("objects of ranges are sent as a file's bytes, counted from 0", {
    local_no_viewer()
    peaks <- GenomicRanges::GRanges(c("II:1-100", "II:201-300"),
        name = c("a", "b"), score = c(5, 7))
    signal <- GenomicRanges::GRanges(c("II:1-100", "II:101-200"),
        score = c(1.5, 2))
    anchors <- GenomicRanges::GRanges(c("II:1-100", "III:1-50"))
    loops <- InteractionSet::GInteractions(anchors[1], anchors[2])
    exons <- GenomicRanges::GRanges(c("II:101-200", "II:301-400"),
        strand = "+")
    genes <- GenomicRanges::GRangesList(t1 = exons)
    coverage <- GenomicRanges::coverage(GenomicRanges::GRanges(
        c("II:1-10", "II:5-20")))
    ends <- GenomicRanges::GRanges(c("II:1-10", "III:11-20"))
    pairs <- S4Vectors::Pairs(ends[1], ends[2], score = 3)
    widget <- drawn(chromosomix("https://d.example/a.cool", tracks = list(
        peaks = peaks, signal = signal, loops = loops, genes = genes,
        coverage = coverage, "my pairs!" = pairs)))
    files <- widget$x$files
    expect_equal(vapply(files, `[[`, "", "name"), c("peaks.bed",
        "signal.bedgraph", "loops.bedpe", "genes.bed", "coverage.bedgraph",
        "my_pairs_.bedpe"))
    expect_equal(sent_text(files[[1]]),
        "II\t0\t100\ta\t5\t.\nII\t200\t300\tb\t7\t.\n")
    expect_equal(sent_text(files[[2]]), "II\t0\t100\t1.5\nII\t100\t200\t2\n")
    expect_equal(sent_text(files[[3]]),
        "II\t0\t100\tIII\t0\t50\t.\t0\t.\t.\n")
    expect_equal(sent_text(files[[4]]),
        "II\t100\t400\tt1\t0\t+\t100\t400\t0\t2\t100,100\t0,200\n")
    expect_equal(sent_text(files[[5]]),
        "II\t0\t4\t1\nII\t4\t10\t2\nII\t10\t20\t1\n")
    expect_equal(sent_text(files[[6]]),
        "II\t0\t10\tIII\t10\t20\t.\t3\t.\t.\n")
    # Each a name and its bytes, to the frame: an object, not a string.
    expect_match(as.character(htmlwidgets:::toJSON(widget$x)),
        '"files":\\[\\{"name":"peaks.bed","data":"')
})

test_that("ranges that overlap, or that carry names, are a BED", {
    overlapping <- GenomicRanges::GRanges(c("II:1-100", "II:51-150"),
        score = c(1, 2))
    expect_equal(chromosomix:::.as_text_file(overlapping)$extension, "bed")
    named <- GenomicRanges::GRanges("II:1-100", score = 1, name = "x")
    expect_equal(chromosomix:::.as_text_file(named)$extension, "bed")
    expect_equal(chromosomix:::.as_text_file(
        GenomicRanges::GRanges("II:1-100", score = 1))$extension, "bedgraph")
    across <- GenomicRanges::GRangesList(GenomicRanges::GRanges(
        c("II:1-10", "III:1-10")))
    expect_error(chromosomix:::.as_text_file(across), "more than one sequence")
})

test_that("bookmarks and marks are carried in the frame's address, as a share link carries a tab", {
    local_no_viewer()
    view <- chromosomix("https://d.example/a.cool", focus = "II:1-100000",
        tracks = list(ATAC = "https://d.example/a.bw"),
        bookmarks = GenomicRanges::GRanges("II:1001-2000", label = "here"),
        marks = GenomicRanges::GRanges("II:5001-9000"))
    widget <- drawn(view)
    expect_match(widget$x$src,
        "^https://chromosomix\\.app/\\?embed=1#session=[A-Za-z0-9_-]+$")
    # The tracks still go as an add.
    expect_equal(widget$x$files, list("https://d.example/a.bw"))
    workspace <- shared_workspace(widget)
    expect_equal(workspace$kind, "chromosomix.workspace")
    expect_equal(workspace$active, 0L)
    tab <- workspace$tabs[[1]]
    expect_equal(tab$state, list(uri = "https://d.example/a.cool",
        view = "region", region = "II:0-100000"))
    expect_length(tab$tracks, 0L)
    expect_equal(tab$bookmarks, list(list(id = "b1", label = "here",
        contig = "II", start = 1000L, end = 2000L)))
    expect_equal(tab$manual, list(list(id = "m1", kind = "rect",
        a = list(contig = "II", from = 5000L, to = 9000L),
        b = list(contig = "II", from = 5000L, to = 9000L),
        colour = "#111318")))
})

test_that("a share link is deflate-raw in base64url, as the app writes one", {
    bytes <- charToRaw(strrep('{"kind":"chromosomix.workspace"}', 20))
    deflated <- chromosomix:::.deflate_raw(bytes)
    # zlib's own header and checksum put back, it is the bytes again.
    adler <- function(bytes) {
        a <- 1
        b <- 0
        for (byte in as.integer(bytes)) {
            a <- (a + byte) %% 65521
            b <- (b + a) %% 65521
        }
        as.raw(c(b %/% 256, b %% 256, a %/% 256, a %% 256))
    }
    stream <- c(as.raw(c(0x78, 0x9c)), deflated, adler(bytes))
    expect_identical(memDecompress(stream, "gzip"), bytes)
    text <- chromosomix:::.base64url(as.raw(c(0xfb, 0xff, 0xfe, 0x00)))
    expect_equal(text, "-__-AA")
})

test_that("requests are laid on the widget in order, as the frame will make them", {
    local_no_viewer()
    widget <- drawn(chromosomix("https://d.example/a.cool")) |>
        chromosomix_goto("II:100001-200000|III:1-50000") |>
        chromosomix_navigate(transform = "log2", oe = TRUE, vmax = NULL) |>
        chromosomix_add("https://d.example/b.bw")
    expect_equal(widget$x$requests, list(
        list(type = "goto", region = "II:100000-200000",
            region2 = "III:0-50000", locus = "II:100001-200000"),
        list(type = "navigate", state = list(transform = "log2",
            oe = "true", vmax = NULL)),
        list(type = "add", files = list("https://d.example/b.bw"))))
    # A key taken away reaches the frame as null.
    expect_match(as.character(htmlwidgets:::toJSON(widget$x)), '"vmax":null')
    expect_error(chromosomix:::ask(list(), list(type = "goto")),
        "made of a view from chromosomix")
})

test_that("a patch of the frame counts a block from 0 and a locus from 1", {
    patch <- chromosomix:::.frame_patch(list(focus = "II:11-20|III:1-5",
        window = "II:13-14", locus = "II:1,001-2,000", resolution = 5000))
    expect_equal(patch, list(region = "II:10-20", region2 = "III:0-5",
        focus = "II:12-14", locus = "II:1001-2000", resolution = "5000"))
    expect_equal(chromosomix:::.frame_patch(list(region = NULL)),
        list(region = NULL, region2 = NULL))
})

test_that("a proxy sends each request to its output, namespaced, once the outputs are sent", {
    sent <- list()
    flushed <- list()
    session <- list(
        ns = function(id) paste0("mod-", id),
        sendCustomMessage = function(type, message) {
            sent[[length(sent) + 1L]] <<- list(type = type, message = message)
        },
        onFlushed = function(callback, once = TRUE) {
            expect_true(once)
            flushed[[length(flushed) + 1L]] <<- callback
        })
    proxy <- chromosomixProxy("view", session = session)
    expect_output(print(proxy), "proxy for output mod-view")
    chromosomix_goto(proxy, "IV:1-2")
    chromosomix_add(proxy, "https://d.example/b.bw",
        peaks = GenomicRanges::GRanges("IV:1-2"))
    chromosomix_navigate(proxy, oe = TRUE)
    # Nothing before the flush: the widget it is for may be drawn in it.
    expect_length(sent, 0L)
    for (callback in flushed) callback()
    expect_equal(sent[[1]], list(type = "chromosomix-request",
        message = list(id = "mod-view", request = list(type = "goto",
            region = "IV:0-2", region2 = NULL, locus = "IV:1-2"))))
    files <- sent[[2]]$message$request$files
    expect_equal(files[[1]], "https://d.example/b.bw")
    expect_equal(files[[2]]$name, "peaks.bed")
    expect_equal(sent[[3]]$message$request,
        list(type = "navigate", state = list(oe = "true")))
})

test_that("with no map, where the view goes is a patch made after the files", {
    local_no_viewer()
    widget <- drawn(chromosomix(tracks = "https://d.example/ATAC.bw",
        locus = "IV:400001-460000", smooth = 2))
    expect_equal(widget$x$src, "https://chromosomix.app/?embed=1")
    expect_equal(widget$x$requests, list(list(type = "navigate",
        state = list(locus = "IV:400001-460000", smooth = "2"))))
    expect_true(widget$x$browser)
    # A block with no map: the first file may be a map.
    framed <- drawn(chromosomix(tracks = "https://d.example/a.mcool",
        focus = "IV:1-2"))
    expect_equal(framed$x$requests, list(list(type = "navigate",
        state = list(view = "region", region = "IV:0-2"))))
    expect_false(framed$x$browser)
    # And the requests laid on after it come after it.
    moved <- drawn(chromosomix(tracks = "https://d.example/ATAC.bw",
        transform = "log2")) |> chromosomix_goto("IV:5-6")
    expect_equal(vapply(moved$x$requests, `[[`, "", "type"),
        c("navigate", "goto"))
    expect_length(drawn(chromosomix(
        tracks = "https://d.example/ATAC.bw"))$x$requests, 0L)
    expect_warning(drawn(chromosomix(tracks = "https://d.example/ATAC.bw",
        bookmarks = GenomicRanges::GRanges("IV:1-2"))), "not drawn")
})

test_that("a key takes one value, as the address bar writes it", {
    local_no_viewer()
    expect_error(chromosomix("https://d.example/a.cool",
        genomes = c("a", "b")),
        "`genomes` is given 2 values.*genomes = \"a,b\"")
    expect_error(chromosomix(tracks = "https://d.example/a.bw",
        vmax = numeric()), "`vmax` is given 0 values")
    widget <- drawn(chromosomix("https://d.example/a.cool"))
    expect_error(chromosomix_navigate(widget,
        transform = c("log2", "log10")), "`transform` is given 2 values")
    expect_error(chromosomix_navigate(widget, "log2"), "named")
})

test_that("a number is written with a point, whatever OutDec says", {
    local_no_viewer()
    old <- options(OutDec = ",")
    on.exit(options(old), add = TRUE)
    expect_equal(chromosomix:::value_text(12.5), "12.5")
    expect_equal(fragment(drawn(chromosomix("https://d.example/a.cool",
        vmax = 2.5)))$vmax, "2.5")
    widget <- chromosomix_navigate(drawn(chromosomix(
        "https://d.example/a.cool")), vmin = 0.25)
    expect_equal(widget$x$requests[[1]]$state$vmin, "0.25")
    expect_equal(sent_text(drawn(chromosomix("https://d.example/a.cool",
        tracks = list(s = GenomicRanges::GRanges("II:1-2",
            score = 0.5))))$x$files[[1]]), "II\t0\t2\t0.5\n")
})

test_that("uri2 and the files of a deck are addresses, a local path served", {
    local_no_viewer()
    dir <- tempfile("deck-")
    dir.create(dir)
    on.exit(unlink(dir, recursive = TRUE), add = TRUE)
    hdf5 <- as.raw(c(0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a))
    writeBin(hdf5, file.path(dir, "b.mcool"))
    writeBin(hdf5, file.path(dir, "c.cool"))
    view <- chromosomix(c("https://d.example/a.cool",
        paste0(file.path(dir, "b.mcool"), "::/resolutions/5000")),
        uri2 = file.path(dir, "c.cool"))
    hash <- fragment(drawn(view))
    expect_match(hash$uri2, paste0(served_pattern, "c\\.cool$"))
    expect_match(hash$maps,
        paste0(served_pattern, "b\\.mcool::/resolutions/5000$"))
    # The deck's own words, as its key writes them.
    keyed <- chromosomix("https://d.example/a.cool", maps = paste(
        paste0(file.path(dir, "b.mcool"), "::/resolutions/5000"), "3d",
        "https://d.example/x.cool", "~", "tracks", sep = "|"))
    maps <- strsplit(fragment(drawn(keyed))$maps, "|", fixed = TRUE)[[1]]
    expect_length(maps, 5L)
    expect_match(maps[[1]],
        paste0(served_pattern, "b\\.mcool::/resolutions/5000$"))
    expect_equal(maps[-1], c("3d", "https://d.example/x.cool", "~", "tracks"))
    moved <- chromosomix_navigate(drawn(view), uri = file.path(dir, "b.mcool"),
        maps = file.path(dir, "c.cool"), uri2 = NULL)
    state <- moved$x$requests[[1]]$state
    expect_match(state$uri, paste0(served_pattern, "b\\.mcool$"))
    expect_match(state$maps, paste0(served_pattern, "c\\.cool$"))
    expect_true("uri2" %in% names(state) && is.null(state$uri2))
    expect_error(chromosomix_navigate(drawn(view),
        uri2 = file.path(dir, "none.cool")), "not a file")
})

test_that("a view is knitted as its widget", {
    local_no_viewer()
    skip_if_not_installed("knitr")
    # As an HTML page is knitted, which draws widgets rather than pictures.
    old <- knitr::opts_knit$get("rmarkdown.pandoc.to")
    knitr::opts_knit$set(rmarkdown.pandoc.to = "html")
    on.exit(knitr::opts_knit$set(rmarkdown.pandoc.to = old), add = TRUE)
    view <- chromosomix("https://d.example/a.cool", focus = "II:1-10")
    printed <- knitr::knit_print(view)
    expect_s3_class(printed, "knit_asis")
    expect_match(as.character(printed), "chromosomix", fixed = TRUE)
})
