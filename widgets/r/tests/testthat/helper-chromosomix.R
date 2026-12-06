# What the tests share: no viewer named anywhere, the yeast map the package
# carries, and the frame's address taken apart.

local_no_viewer <- function(env = parent.frame()) {
    old <- options(chromosomix.viewer = NULL, chromosomix.draw = FALSE)
    names <- c("CHROMOSOMIX_VIEWER", "CHROMOSOMIX_CACHE",
        "CHROMOSOMIX_PUBLIC_URL")
    oldenv <- Sys.getenv(names, unset = NA)
    Sys.unsetenv(c("CHROMOSOMIX_VIEWER", "CHROMOSOMIX_PUBLIC_URL"))
    Sys.setenv(CHROMOSOMIX_CACHE = tempfile("no-cache-"))
    do.call(on.exit, list(substitute({
        options(old)
        for (name in names(oldenv)) {
            if (is.na(oldenv[[name]])) {
                Sys.unsetenv(name)
            } else {
                do.call(Sys.setenv, as.list(oldenv[name]))
            }
        }
    }, list(old = old, oldenv = oldenv)), add = TRUE), envir = env)
}

yeast_mcool <- function() {
    system.file("extdata", "yeast_II-III.mcool", package = "chromosomix")
}

# A view as the htmlwidget it is drawn as.
drawn <- function(view) as(view, "htmlwidget")

# The keys of a frame's fragment, decoded.
fragment <- function(widget) {
    body <- sub("^[^#]*#", "", widget$x$src)
    parts <- strsplit(strsplit(body, "&", fixed = TRUE)[[1]], "=",
        fixed = TRUE)
    stats::setNames(lapply(parts, function(p) utils::URLdecode(p[[2]])),
        vapply(parts, `[[`, "", 1))
}

# A file's bytes as the frame is sent them, read back.
sent_text <- function(entry) rawToChar(jsonlite::base64_dec(entry$data))

served_pattern <- "^http://127\\.0\\.0\\.1:[0-9]+/[0-9a-f]{32}/"
