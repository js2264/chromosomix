# A view in a Shiny app (SPECS §21.5): drawn by an output, driven through a
# proxy, and heard as the output's inputs.

#' A view in a Shiny app
#'
#' `chromosomixOutput()` and `renderChromosomix()` put a [ChromosomixView] in
#' a Shiny app. What the viewer says comes back as inputs named after the
#' output:
#'
#' * `input$<id>_range` - where the reader is, as a GRanges counted from 1:
#'   the block of the map, rows then columns, or the 1D browser's locus;
#'   empty on the viewer's picker;
#' * `input$<id>_state` - the viewer's whole view state, as its address bar
#'   writes it, a list, `NULL` on its picker; it changes as the reader moves
#'   from block to block and changes the scale;
#' * `input$<id>_rendered` - the report of the last finished picture (what is
#'   drawn, at what resolution);
#' * `input$<id>_version` - the viewer's version, once its frame is up;
#' * `input$<id>_height` - the height in pixels the reader left the view at,
#'   with the grip under its frame;
#' * `input$<id>_notice` - what the view says above a frame too old to take
#'   the tracks it was given.
#'
#' `chromosomixProxy()` drives a view already on screen, without drawing it
#' again: [chromosomix_goto()], [chromosomix_navigate()] and
#' [chromosomix_add()] take it in place of a view. A request through a proxy
#' is sent once the outputs of the flush it was made in are, so a view drawn
#' in that flush is on the page first; one that reaches the page before its
#' view is drawn is held, and made after the view's own. Drawn again by
#' `renderChromosomix()`, the view is a new frame, and only the new view's
#' requests are made in it.
#'
#' @param outputId The output's id.
#' @param width,height Its size, in CSS units.
#' @param expr An expression that returns a [ChromosomixView] (or the
#'   htmlwidget one is drawn as).
#' @param env The environment `expr` is evaluated in.
#' @param quoted Whether `expr` is already quoted.
#' @param session The Shiny session the output is in.
#' @return `chromosomixOutput()`: the output's UI. `renderChromosomix()`: a
#'   render function. `chromosomixProxy()`: a proxy for the requests.
#' @examples
#' if (interactive()) {
#'     library(shiny)
#'     mcool <- system.file("extdata", "yeast_II-III.mcool",
#'         package = "chromosomix")
#'     ui <- fluidPage(
#'         textInput("where", "Go to", "II:200001-400000"),
#'         actionButton("go", "Go"),
#'         chromosomixOutput("view", height = "600px"),
#'         verbatimTextOutput("range")
#'     )
#'     server <- function(input, output, session) {
#'         output$view <- renderChromosomix(
#'             chromosomix(mcool, focus = "II:1-400000"))
#'         observeEvent(input$go,
#'             chromosomix_goto(chromosomixProxy("view"), input$where))
#'         output$range <- renderPrint(input$view_range)
#'     }
#'     shinyApp(ui, server)
#' }
#' @export
chromosomixOutput <- function(outputId, width = "100%", height = "600px") {
    htmlwidgets::shinyWidgetOutput(outputId, "chromosomix", width, height,
        package = "chromosomix")
}

#' @rdname chromosomixOutput
#' @export
renderChromosomix <- function(expr, env = parent.frame(), quoted = FALSE) {
    if (!quoted) expr <- substitute(expr)
    # A view is drawn as its htmlwidget: the expression's value, made one.
    expr <- as.call(list(.drawn, expr))
    htmlwidgets::shinyRenderWidget(expr, chromosomixOutput, env,
        quoted = TRUE)
}

.drawn <- function(value) {
    if (is(value, "ChromosomixView")) return(.as_widget(value))
    value
}

#' @rdname chromosomixOutput
#' @export
chromosomixProxy <- function(outputId,
    session = shiny::getDefaultReactiveDomain()) {
    if (is.null(session)) {
        stop("chromosomixProxy() is called from a Shiny server function.",
            call. = FALSE)
    }
    structure(list(id = session$ns(outputId), session = session),
        class = "chromosomix_proxy")
}

#' @export
print.chromosomix_proxy <- function(x, ...) {
    cat(sprintf("<chromosomix proxy for output %s>\n", x$id))
    invisible(x)
}

# `input$<id>_range`: the state the frame sent, read as a GRanges.
.register_range_handler <- function(...) {
    shiny::registerInputHandler("chromosomix.range", function(data, ...) {
        .state_range(data)
    }, force = TRUE)
}
