# How inst/extdata/yeast_II-III.mcool was made: chromosomes II and III of the
# yeast Micro-C map the repository's demo reads (demo/yeast/
# Yeast_microC_G2M_1kb.cool, open2c's cooler format at 1 kb), summed into bins
# of 4 kb and 16 kb, balanced by iterative correction, and written as an
# .mcool with rhdf5. Run from the repository's root:
#
#   Rscript widgets/r/inst/scripts/make-extdata.R
#
# It is small enough to ship (about 110 kB) and is what the package's
# examples, tests and vignette read when they read contacts in R.

library(rhdf5)

source <- "demo/yeast/Yeast_microC_G2M_1kb.cool"
target <- "widgets/r/inst/extdata/yeast_II-III.mcool"
kept <- c("II", "III")
resolutions <- c(4000L, 16000L)

chroms <- h5read(source, "chroms")
offsets <- as.numeric(h5read(source, "indexes/chrom_offset"))
bin_offsets <- as.numeric(h5read(source, "indexes/bin1_offset"))
which_kept <- match(kept, chroms$name)
first_bin <- offsets[min(which_kept)]
last_bin <- offsets[max(which_kept) + 1] - 1
stopifnot(identical(which_kept, seq(min(which_kept), max(which_kept))))
rows <- seq(bin_offsets[first_bin + 1] + 1, bin_offsets[last_bin + 2])
pixels <- lapply(c("bin1_id", "bin2_id", "count"), function(name) {
    as.numeric(h5read(source, paste0("pixels/", name), index = list(rows)))
})
names(pixels) <- c("bin1", "bin2", "count")
pixels <- as.data.frame(pixels)
pixels <- pixels[pixels$bin2 <= last_bin, ]
bins <- data.frame(
    chrom = as.character(h5read(source, "bins/chrom",
        index = list(seq(first_bin + 1, last_bin + 1)))),
    start = as.numeric(h5read(source, "bins/start",
        index = list(seq(first_bin + 1, last_bin + 1)))))

# Iterative correction (cooler's `balance`, without its filters but the
# empty bins): weights w with sum_j w_i c_ij w_j the same for every bin.
balance <- function(matrix) {
    n <- nrow(matrix)
    weight <- rep(1, n)
    empty <- rowSums(matrix) == 0
    weight[empty] <- NaN
    matrix[empty, ] <- 0
    matrix[, empty] <- 0
    for (i in seq_len(200)) {
        corrected <- matrix * outer(ifelse(empty, 0, weight),
            ifelse(empty, 0, weight))
        margin <- rowSums(corrected)
        scale <- margin[!empty] / mean(margin[!empty])
        if (max(abs(scale - 1)) < 1e-5) break
        weight[!empty] <- weight[!empty] / scale
    }
    weight / sqrt(mean(rowSums(matrix * outer(ifelse(empty, 0, weight),
        ifelse(empty, 0, weight)))[!empty]))
}

write_int <- function(file, name, values) {
    h5createDataset(file, name, length(values), storage.mode = "integer",
        chunk = min(length(values), 10000L), level = 6)
    h5write(as.integer(values), file, name)
}

write_cool <- function(file, group, resolution) {
    lengths <- chroms$length[which_kept]
    names(lengths) <- kept
    nbins <- ceiling(lengths / resolution)
    starts <- unlist(lapply(nbins, function(n) (seq_len(n) - 1) * resolution))
    chrom <- rep(seq_along(kept) - 1L, nbins)
    ends <- pmin(starts + resolution, rep(lengths, nbins))
    # Each 1 kb bin in its coarse bin.
    coarse_offset <- c(0, cumsum(nbins))[match(bins$chrom, kept)]
    to <- coarse_offset + bins$start %/% resolution
    b1 <- to[pixels$bin1 - first_bin + 1]
    b2 <- to[pixels$bin2 - first_bin + 1]
    key <- b1 * sum(nbins) + b2
    count <- rowsum(pixels$count, key, reorder = TRUE)
    key <- as.numeric(rownames(count))
    bin1 <- key %/% sum(nbins)
    bin2 <- key %% sum(nbins)
    count <- as.numeric(count)
    n <- sum(nbins)
    dense <- matrix(0, n, n)
    dense[cbind(bin1 + 1, bin2 + 1)] <- count
    dense[cbind(bin2 + 1, bin1 + 1)] <- count
    weight <- balance(dense)

    h5createGroup(file, group)
    for (part in c("bins", "chroms", "pixels", "indexes")) {
        h5createGroup(file, paste0(group, "/", part))
    }
    fid <- H5Fopen(file)
    enum <- H5Tenum_create(dtype_id = "H5T_NATIVE_INT")
    for (i in seq_along(kept)) H5Tenum_insert(enum, kept[[i]], i - 1L)
    space <- H5Screate_simple(n)
    dataset <- H5Dcreate(fid, paste0(group, "/bins/chrom"), enum, space)
    H5Dwrite(dataset, chrom, h5type = enum)
    H5Dclose(dataset)
    H5Sclose(space)
    H5Fclose(fid)
    write_int(file, paste0(group, "/bins/start"), starts)
    write_int(file, paste0(group, "/bins/end"), ends)
    h5createDataset(file, paste0(group, "/bins/weight"), n,
        storage.mode = "double", chunk = n, level = 6)
    h5write(weight, file, paste0(group, "/bins/weight"))
    h5write(kept, file, paste0(group, "/chroms/name"))
    write_int(file, paste0(group, "/chroms/length"), lengths)
    write_int(file, paste0(group, "/pixels/bin1_id"), bin1)
    write_int(file, paste0(group, "/pixels/bin2_id"), bin2)
    write_int(file, paste0(group, "/pixels/count"), count)
    write_int(file, paste0(group, "/indexes/chrom_offset"),
        c(0, cumsum(nbins)))
    write_int(file, paste0(group, "/indexes/bin1_offset"),
        c(0, cumsum(tabulate(bin1 + 1, nbins = n))))
    attributes <- list(
        "bin-size" = resolution, "bin-type" = "fixed",
        "creation-date" = "2026-12-05T00:00:00",
        "format" = "HDF5::Cooler",
        "format-url" = "https://github.com/open2c/cooler",
        "format-version" = 3L,
        "generated-by" = "chromosomix inst/scripts/make-extdata.R",
        "genome-assembly" = "unknown",
        "metadata" = "{}", "nbins" = n, "nchroms" = length(kept),
        "nnz" = length(count), "storage-mode" = "symmetric-upper",
        "sum" = sum(count))
    fid <- H5Fopen(file)
    gid <- H5Gopen(fid, group)
    for (name in names(attributes)) {
        h5writeAttribute(attributes[[name]], gid, name)
    }
    H5Gclose(gid)
    H5Fclose(fid)
}

unlink(target)
h5createFile(target)
h5createGroup(target, "resolutions")
for (resolution in resolutions) {
    write_cool(target, paste0("resolutions/", resolution), resolution)
}
fid <- H5Fopen(target)
h5writeAttribute("HDF5::MCOOL", fid, "format")
h5writeAttribute(2L, fid, "format-version")
H5Fclose(fid)
h5closeAll()
message(sprintf("%s: %.0f kB", target, file.size(target) / 1024))
