# A view the console drives (SPECS §21.5): what its page says, read; what R
# asks of it, queued for every page; and once end to end, over a WebSocket.

new_session <- function(...) {
    session <- chromosomixSession(..., draw = FALSE)
    withr::defer(close(session), envir = parent.frame())
    session
}

# A page's socket, as httpuv hands one to the app.
fake_socket <- function(path) {
    socket <- new.env()
    socket$request <- list(PATH_INFO = path)
    socket$sent <- character()
    socket$closed <- FALSE
    socket$send <- function(text) socket$sent <- c(socket$sent, text)
    socket$close <- function() socket$closed <- TRUE
    socket$onMessage <- function(handler) socket$hear <- function(text) {
        handler(FALSE, text)
    }
    socket$onClose <- function(handler) socket$gone <- handler
    socket
}

said <- function(socket) {
    lapply(socket$sent, jsonlite::fromJSON, simplifyVector = FALSE)
}

test_that("a session is a BrowserSession of rtracklayer's, with an address of its own", {
    local_no_viewer()
    session <- new_session(yeast_mcool(), focus = "II:1-100000")
    expect_s4_class(session, "ChromosomixSession")
    expect_true(is(session, "BrowserSession"))
    expect_match(session@live$address,
        "^http://127\\.0\\.0\\.1:[0-9]+/live/[0-9a-f]{32}$")
    # Before its page has said anything, it is the view it was made of.
    expect_null(chromosomix_state(session))
    expect_equal(range(session), GenomicRanges::GRanges("II:1-100000"))
    expect_equal(focus(session), "II:1-100000")
    expect_equal(fileName(session), yeast_mcool())
    expect_output(show(session), "state: not yet said by the page")
    made <- browserSession("Chromosomix", yeast_mcool())
    on.exit(close(made), add = TRUE)
    expect_s4_class(made, "ChromosomixSession")
    expect_false(made@live$drawn)
    # Its page, as a widget for a page of one's own, connects to it.
    widget <- as(made, "htmlwidget")
    expect_equal(widget$x$live$url, made@live$address)
    expect_true(made@live$drawn)
})

test_that("what a page says is read, and requests are sent to it in order", {
    local_no_viewer()
    session <- new_session(yeast_mcool())
    live <- session@live
    chromosomix_goto(session, "II:100001-200000")
    socket <- fake_socket(paste0("/live/", live$token))
    chromosomix:::.open_socket(socket)
    expect_length(live$sockets, 1L)
    # A page that has none of them is sent every request so far.
    socket$hear('{"type": "hello", "seen": 0}')
    expect_equal(said(socket), list(list(type = "request", seq = 1L,
        request = list(type = "goto", region = "II:100000-200000",
            region2 = NULL, locus = "II:100001-200000"))))
    socket$hear(paste0('{"type": "ready", "version": "0.22.0", "accepts":',
        ' ["address"], "adds": ["address", "file"]}'))
    socket$hear(paste0('{"type": "state", "state": {"uri": "http://127.0.0.1:',
        '1/x.mcool", "view": "region", "region": "II:100000-200000", ',
        '"region2": "III:0-50000", "resolution": 4000}}'))
    socket$hear(paste0('{"type": "rendered", "report": {"maps": [{"title": ',
        '"x.mcool", "binsize": 4000, "resolution": 4000}]}}'))
    socket$hear('{"type": "notice", "text": "Too old."}')
    socket$hear("not json")
    expect_equal(live$ready$version, "0.22.0")
    expect_equal(chromosomix_state(session)$region, "II:100000-200000")
    expect_equal(range(session), GenomicRanges::GRanges(
        c("II:100001-200000", "III:1-50000")))
    expect_equal(range(activeView(session)), range(session))
    expect_equal(resolution(session), 4000)
    expect_equal(live$notice, "Too old.")
    out <- capture.output(show(session))
    expect_true("pages: 1 connected" %in% out)
    expect_true("viewer: chromosomix 0.22.0" %in% out)
    expect_true("range: II:100001-200000 x III:1-50000" %in% out)
    expect_true("drawn: x.mcool at 4000 bp" %in% out)
    # Asked now, sent now; a page that hears it twice makes it once.
    chromosomix_navigate(session, oe = TRUE, transform = NULL)
    chromosomix_add(session, peaks = GenomicRanges::GRanges("II:1-10"))
    track(session, "more") <- "https://d.example/b.bw"
    expect_equal(trackNames(session), c("peaks", "more"))
    expect_equal(track(session, "more"), "https://d.example/b.bw")
    sent <- said(socket)
    expect_equal(vapply(sent, `[[`, 0L, "seq"), 1:4)
    expect_equal(sent[[2]]$request, list(type = "navigate",
        state = list(oe = "true", transform = NULL)))
    expect_equal(sent[[3]]$request$files[[1]]$name, "peaks.bed")
    expect_equal(sent[[4]]$request$files, list("https://d.example/b.bw"))
    # A page back after a reconnect is sent what it has not had.
    again <- fake_socket(paste0("/live/", live$token))
    chromosomix:::.open_socket(again)
    again$hear('{"type": "hello", "seen": 3}')
    expect_equal(vapply(said(again), `[[`, 0L, "seq"), 4L)
    socket$gone()
    expect_length(live$sockets, 1L)
    # A socket for no session, or none of this one's, is closed.
    stray <- fake_socket(paste0("/live/", strrep("0", 32)))
    chromosomix:::.open_socket(stray)
    expect_true(stray$closed)
    odd <- fake_socket("/elsewhere")
    chromosomix:::.open_socket(odd)
    expect_true(odd$closed)
})

test_that("the view on screen is a view, and its contacts a HiCExperiment", {
    local_no_viewer()
    session <- new_session(yeast_mcool(), tracks = list(
        peaks = GenomicRanges::GRanges("II:1-10")))
    live <- session@live
    served <- address(yeast_mcool())
    live$state <- list(uri = served, view = "region",
        region = "II:100000-200000", focus = "II:120000-140000",
        transform = "log10", oe = TRUE)
    live$rendered <- list(maps = list(list(title = "yeast", binsize = 8000,
        resolution = 8000)))
    view <- as(session, "ChromosomixView")
    expect_s4_class(view, "ChromosomixView")
    # The map by its path here, not the address it is served at.
    expect_equal(fileName(view), yeast_mcool())
    expect_equal(focus(view), "II:100001-200000")
    expect_equal(view@window, "II:120001-140000")
    expect_equal(view@keys, list(transform = "log10", oe = TRUE))
    expect_equal(trackNames(view), "peaks")
    expect_equal(focus(session), "II:100001-200000")
    expect_equal(resolution(session), 8000)
    # The bin size drawn, read at the nearest the file holds.
    expect_message(hic <- import(session), "read at 4000")
    expect_equal(HiCExperiment::focus(hic), "II:100001-200000")
    # A 1D browser is where its locus is.
    live$state <- list(uri = "https://d.example/a.bw", view = "browser",
        locus = "II:1,001-2,000")
    expect_equal(range(session), GenomicRanges::GRanges("II:1001-2000"))
    expect_null(focus(session))
})

test_that("a closed session is said to be, and asks nothing", {
    local_no_viewer()
    session <- chromosomixSession(yeast_mcool(), draw = FALSE)
    token <- session@live$token
    close(session)
    expect_false(exists(token, envir = chromosomix:::.sessions))
    expect_output(show(session), "closed")
    expect_error(chromosomix_goto(session, "II:1-10"), "session is closed")
})

test_that("a page connects over a WebSocket, and hears what R asks", {
    local_no_viewer()
    node <- Sys.which("node")
    skip_if(!nzchar(node), "no node to be the page")
    skip_if(system2(node, c("-e", shQuote(
        "process.exit(typeof WebSocket === 'function' ? 0 : 1)"))) != 0L,
        "this node has no WebSocket")
    session <- new_session(yeast_mcool(), focus = "II:1-100000")
    chromosomix_goto(session, "II:100001-200000")
    out <- tempfile("heard-", fileext = ".json")
    script <- tempfile("page-", fileext = ".mjs")
    writeLines(c(
        "import { writeFileSync } from 'node:fs'",
        "const [url, out] = process.argv.slice(2)",
        "const heard = []",
        "const ws = new WebSocket(url)",
        "ws.onopen = () => {",
        "  ws.send(JSON.stringify({ type: 'hello', seen: 0 }))",
        "  ws.send(JSON.stringify({ type: 'ready', version: '0.22.0',",
        "    accepts: ['address'], adds: ['address', 'file'] }))",
        "  ws.send(JSON.stringify({ type: 'state', state: { uri: 'x',",
        "    view: 'region', region: 'III:0-50000' } }))",
        "}",
        "ws.onmessage = (event) => {",
        "  heard.push(JSON.parse(event.data))",
        "  writeFileSync(out, JSON.stringify(heard))",
        "  if (heard.length >= 2) ws.close()",
        "}",
        "ws.onclose = () => process.exit(0)",
        "setTimeout(() => process.exit(1), 20000)"), script)
    url <- sub("^http", "ws", session@live$address)
    system2(node, c(script, url, out), wait = FALSE)
    wait_for <- function(done) {
        deadline <- Sys.time() + 15
        while (!isTRUE(done()) && Sys.time() < deadline) httpuv::service(50)
        isTRUE(done())
    }
    expect_true(wait_for(function() !is.null(chromosomix_state(session))))
    expect_equal(range(session), GenomicRanges::GRanges("III:1-50000"))
    expect_equal(session@live$ready$version, "0.22.0")
    chromosomix_navigate(session, oe = TRUE)
    heard <- function() {
        if (!file.exists(out)) return(list())
        tryCatch(jsonlite::fromJSON(out, simplifyVector = FALSE),
            error = function(e) list())
    }
    expect_true(wait_for(function() length(heard()) >= 2L))
    messages <- heard()
    expect_equal(messages[[1]]$request$locus, "II:100001-200000")
    expect_equal(messages[[2]]$seq, 2L)
    expect_equal(messages[[2]]$request$state, list(oe = "true"))
    expect_true(wait_for(function() length(session@live$sockets) == 0L))
})
