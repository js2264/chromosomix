# Which build of the viewer a view frames, and what is said of one too old
# for what it is given (SPECS §21.5).

test_that("a release is named by its permanent address, and a build by its own", {
    local_no_viewer()
    expect_equal(resolve_viewer("0.16.0"), "https://chromosomix.app/v/v0.16.0/")
    expect_equal(resolve_viewer("v0.16.0"),
        "https://chromosomix.app/v/v0.16.0/")
    expect_equal(resolve_viewer("https://lab.example/viewer"),
        "https://lab.example/viewer/")
    expect_equal(resolve_viewer(), "https://chromosomix.app/")
    old <- options(chromosomix.viewer = "0.15.0")
    on.exit(options(old), add = TRUE)
    expect_equal(resolve_viewer(), "https://chromosomix.app/v/v0.15.0/")
    # And a view names its own.
    view <- chromosomix("https://d.example/a.cool", viewer = "0.21.0")
    expect_match(drawn(view)$x$src,
        "^https://chromosomix\\.app/v/v0\\.21\\.0/\\?embed=1#")
})

test_that("a local build is served beside the data", {
    local_no_viewer()
    dir <- tempfile("dist-")
    dir.create(dir)
    on.exit(unlink(dir, recursive = TRUE), add = TRUE)
    writeLines("<!doctype html>", file.path(dir, "index.html"))
    expect_match(resolve_viewer(dir),
        "^http://127\\.0\\.0\\.1:[0-9]+/[0-9a-f]{32}/$")
    expect_error(resolve_viewer(file.path(dir, "nothing-here")),
        "no index.html")
})

test_that("knitting, a fetched build is named by its permanent address rather than served", {
    local_no_viewer()
    cache <- Sys.getenv("CHROMOSOMIX_CACHE")
    build <- file.path(cache, "viewer", "0.17.0")
    dir.create(build, recursive = TRUE)
    writeLines("<!doctype html>", file.path(build, "index.html"))
    expect_match(resolve_viewer(),
        "^http://127\\.0\\.0\\.1:[0-9]+/[0-9a-f]{32}/$")
    old <- options(knitr.in.progress = TRUE)
    on.exit(options(old), add = TRUE)
    expect_equal(resolve_viewer(), "https://chromosomix.app/v/v0.17.0/")
    expect_match(drawn(chromosomix("https://d.example/a.cool"))$x$src,
        "^https://chromosomix\\.app/v/v0\\.17\\.0/\\?embed=1#")
    # A build named is the build named.
    expect_equal(resolve_viewer("0.16.0"), "https://chromosomix.app/v/v0.16.0/")
    assign("warned", NULL, envir = chromosomix:::.files)
    expect_warning(served <- resolve_viewer(build),
        "only while this R session runs")
    expect_match(served, "^http://127\\.0\\.0\\.1:")
})

test_that("a fetched build is put in place whole, or not at all", {
    local_no_viewer()
    work <- tempfile("npm-")
    dir.create(file.path(work, "package", "dist", "assets"), recursive = TRUE)
    writeLines("<!doctype html>",
        file.path(work, "package", "dist", "index.html"))
    writeLines("console.log(1)",
        file.path(work, "package", "dist", "assets", "app.js"))
    writeLines("{}", file.path(work, "package", "package.json"))
    tarball <- file.path(work, "chromosomix.tgz")
    old <- setwd(work)
    utils::tar(tarball, c("package"), compression = "gzip", tar = "internal")
    setwd(old)
    target <- file.path(Sys.getenv("CHROMOSOMIX_CACHE"), "viewer", "0.17.0")

    # A digest that is not npm's: nothing is put in place.
    wrong <- function(file) as.raw(rep(0, 64))
    integrity <- paste0("sha512-", gsub("\n", "",
        jsonlite::base64_enc(as.raw(rep(1, 64))), fixed = TRUE))
    expect_error(chromosomix:::install_tarball(tarball, target, integrity,
        sha512 = wrong), "not the tarball npm describes")
    expect_false(dir.exists(target))
    expect_length(installed_viewers(), 0L)
    # No sha512 to check it with: it is installed unchecked.
    expect_equal(chromosomix:::install_tarball(tarball, target, integrity,
        sha512 = function(file) NULL), target)
    expect_true(file.exists(file.path(target, "assets", "app.js")))
    expect_equal(installed_viewers(), target)
    expect_length(list.files(dirname(target), all.files = TRUE,
        no.. = TRUE), 1L)

    # The digest npm gives, checked with the system's sha512sum.
    skip_if(!nzchar(Sys.which("sha512sum")), "no sha512sum")
    sha512sum <- function(file) {
        # The digest alone: GNU's sha512sum starts the line with a backslash
        # when the name holds one, as a Windows path does.
        line <- system2("sha512sum", shQuote(file), stdout = TRUE)
        hex <- regmatches(line, regexpr("[0-9a-f]{128}", line))[[1]]
        as.raw(strtoi(substring(hex, seq(1, 127, 2), seq(2, 128, 2)), 16L))
    }
    good <- paste0("sha512-", gsub("\n", "",
        jsonlite::base64_enc(sha512sum(tarball)), fixed = TRUE))
    expect_equal(nchar(good), 7L + 88L)
    expect_true(chromosomix:::intact(tarball, paste(good, "sha1-abc"),
        sha512 = sha512sum))
    expect_false(chromosomix:::intact(tarball, integrity, sha512 = sha512sum))
    expect_true(is.na(chromosomix:::intact(tarball, NULL,
        sha512 = sha512sum)))
    # One cut short before, with no index.html, is replaced.
    unlink(target, recursive = TRUE)
    dir.create(target)
    writeLines("half", file.path(target, "half.js"))
    expect_equal(chromosomix:::install_tarball(tarball, target, good,
        sha512 = sha512sum), target)
    expect_true(file.exists(file.path(target, "index.html")))
    expect_false(file.exists(file.path(target, "half.js")))
})

test_that("a release too old for what it is given is warned of", {
    local_no_viewer()
    expect_warning(drawn(chromosomix("https://d.example/a.cool",
        tracks = "https://d.example/a.bw", viewer = "0.16.0")),
        "cannot take files")
    widget <- drawn(chromosomix("https://d.example/a.cool", viewer = "0.16.0"))
    expect_warning(chromosomix_add(widget, "https://d.example/b.bw"),
        "1 will not be added")
    # Ranges this session holds need a frame that takes bytes.
    ranges <- GenomicRanges::GRanges("II:1-2")
    expect_warning(drawn(chromosomix("https://d.example/a.cool",
        tracks = list(ranges, "https://d.example/a.bw"), viewer = "0.21.0")),
        "takes files by address only, so 1 object of ranges")
    expect_warning(chromosomix_add(drawn(chromosomix(
        "https://d.example/a.cool", viewer = "0.20.0")), a = ranges,
        b = ranges), "2 objects of ranges")
    # A release that takes them, or a build that names no release, says
    # nothing here: it says at run time.
    expect_no_warning(drawn(chromosomix("https://d.example/a.cool",
        tracks = "https://d.example/a.bw", viewer = "0.17.0")))
    expect_no_warning(drawn(chromosomix("https://d.example/a.cool",
        tracks = list(ranges), viewer = "0.22.0")))
    expect_no_warning(drawn(chromosomix("https://d.example/a.cool",
        tracks = list(ranges), viewer = "https://lab.example/v/")))
})
