# Coordinates (SPECS §26.1): counted from 1 in R, as a GRanges counts; from 0
# with the end excluded in the frame's map keys.

test_that("a locus is read as the locus box writes one, from 1", {
    locus <- chromosomix:::.parse_locus("IV:1,000,001-1,400,000")
    expect_equal(locus, list(seqnames = "IV", start = 1000001, end = 1400000))
    en_dash <- rawToChar(as.raw(c(0xe2, 0x80, 0x93)))
    expect_equal(chromosomix:::.parse_locus(paste0("IV:1", en_dash, "10")),
        list(seqnames = "IV", start = 1, end = 10))
    expect_equal(chromosomix:::.parse_locus("IV:5..9")$end, 9)
    expect_equal(chromosomix:::.parse_locus("IV:7"),
        list(seqnames = "IV", start = 7, end = 7))
    expect_true(chromosomix:::.whole(chromosomix:::.parse_locus("chrX")))
    expect_error(chromosomix:::.parse_locus("IV:0-10"), "counted from 1")
    expect_error(chromosomix:::.parse_locus("IV:10-5"), "ends before")
    expect_error(chromosomix:::.parse_locus("IV:a-b"), "not a locus")
})

test_that("the frame's map keys are one base apart, both ways", {
    rows <- chromosomix:::.parse_locus("II:0-100000", machine = TRUE)
    expect_equal(rows, list(seqnames = "II", start = 1, end = 100000))
    expect_equal(chromosomix:::.locus_text(rows), "II:1-100000")
    expect_equal(chromosomix:::.locus_text(rows, machine = TRUE),
        "II:0-100000")
    whole <- chromosomix:::.parse_locus("II", machine = TRUE)
    expect_equal(chromosomix:::.locus_text(whole, machine = TRUE), "II")
})

test_that("a block is one locus or two, from a string or a Bioconductor object", {
    block <- chromosomix:::.as_block("II:1-100000|III:1-50000")
    expect_length(block, 2L)
    expect_equal(chromosomix:::.block_text(block), "II:1-100000|III:1-50000")
    times <- rawToChar(as.raw(c(0xc3, 0x97)))
    expect_equal(chromosomix:::.focus_text(
        paste0("II:1-10 ", times, " III:1-5")), "II:1-10|III:1-5")
    expect_equal(chromosomix:::.focus_text("II:1-10 x III:1-5"),
        "II:1-10|III:1-5")
    # The same locus twice is the square on the diagonal.
    expect_equal(chromosomix:::.focus_text("II:1-10|II:1-10"), "II:1-10")
    gr <- GenomicRanges::GRanges(c("II:101-200", "III:1-50"))
    expect_equal(chromosomix:::.focus_text(gr), "II:101-200|III:1-50")
    gi <- InteractionSet::GInteractions(gr[1], gr[2])
    expect_equal(chromosomix:::.focus_text(gi), "II:101-200|III:1-50")
    expect_equal(chromosomix:::.focus_text(c("II", 1, 10)), "II:1-10")
    expect_error(chromosomix:::.focus_text(c(gr, gr)), "has 4")
    expect_error(chromosomix:::.as_block("a|b|c"), "not a block")
    expect_error(chromosomix:::.as_locus("II:1-10|III:1-5"), "one range")
})

test_that("a number is written whole, with no exponent", {
    expect_equal(chromosomix:::.whole_number(1e7), "10000000")
    old <- options(scipen = -10)
    on.exit(options(old))
    expect_equal(chromosomix:::.locus_text(
        chromosomix:::.locus("II", 100000, 2e5)), "II:100000-200000")
})
