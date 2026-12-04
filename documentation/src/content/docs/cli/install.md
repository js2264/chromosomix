---
title: "Installing the command line"
description: "Install the chromosomix command from npm or run it in its container, pin the release a pipeline runs, and check which build you have."
---

The `chromosomix` command runs the tasks of the **Analysis** panel from a shell, with the same parameters and results. It needs Node.js 22.12 or later:

```sh
node --version
```

## Install the latest release

```sh
npm install -g chromosomix
```

Check that it answers by listing its tasks:

```sh
chromosomix tasks
```

## Pin a release

A pipeline or a methods section should name the release it used:

```sh
npm install -g chromosomix@<version>
```

Or run a release with `npx`, without installing anything:

```sh
npx chromosomix@<version> insulation sample.cool --window 10 --out results/
```

Releases are listed on [GitHub](https://github.com/js2264/chromosomix/releases) and [npm](https://www.npmjs.com/package/chromosomix).

## In a container

Every release is also an image, with Node.js and the command line of that release in it, for `linux/amd64` and `linux/arm64`. It needs neither Node.js nor a network where it runs:

```sh
docker run --rm -v "$PWD:$PWD" -w "$PWD" ghcr.io/js2264/chromosomix:<version> \
    chromosomix insulation sample.mcool::/resolutions/10000 --window 10 --out results/
```

Apptainer and Singularity run the same image:

```sh
apptainer exec docker://ghcr.io/js2264/chromosomix:<version> chromosomix tasks
```

`latest` is the newest release, but a pipeline should name the version. The tags are listed on [GitHub](https://github.com/js2264/chromosomix/pkgs/container/chromosomix).

## Check which build you have

```sh
chromosomix --version
```

It prints four lines, and runs nothing else:

```text
chromosomix <version> (<commit>)
node <version> on <platform>-<arch>
h5wasm <version>
@gmod/bbi <version>
```

The last two are the libraries that read every map and track, which npm settles at install time: two installs of one release can differ, so keep all four lines in a pipeline's record. Every table the command writes opens with the release, as `# chromosomix <version> cli`.

## From a clone

To run a change that is not released yet:

```sh
git clone https://github.com/js2264/chromosomix
cd chromosomix
npm install
npm run build:cli && npm link
```

`npm link` puts this build on your `PATH` as `chromosomix`.

Next: [Running a task](/cli/running/), then [In a pipeline](/cli/pipelines/).
