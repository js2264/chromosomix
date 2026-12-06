# Loading and unloading the package.

.onLoad <- function(libname, pkgname) {
    # Shiny is suggested, not imported: `input$<id>_range` is read once it is
    # loaded, whenever that is.
    if (isNamespaceLoaded("shiny")) .register_range_handler()
    setHook(packageEvent("shiny", "onLoad"), .register_range_handler)
    invisible()
}

.onUnload <- function(libpath) {
    if (!is.null(.files$server)) {
        try(httpuv::stopServer(.files$server), silent = TRUE)
        .files$server <- NULL
    }
    invisible()
}
