# chromosomix's command line in a container (SPECS §22.5), for the pipelines
# whose steps run in one: ghcr.io/js2264/chromosomix:<version>.
#
# Built by .github/workflows/image.yml from the tarball `npm pack` makes at the
# release's tag, which is what npm publishes: the image holds the command line
# of that release and nothing it would fetch when it runs, since a cluster's
# nodes may have no network. Its context is that tarball alone (.dockerignore).
#
# The base is named on the FROM line itself, pinned, so that Dependabot, which
# does not follow a build argument, finds it and proposes the next one.
FROM ghcr.io/mamba-org/micromamba:2.10.0

# nodejs: the command line's engine, 22.12 or newer (package.json's `engines`).
# procps-ng: ps, which Nextflow runs in every step's container to measure it.
# Both from conda-forge, on the base plexembler's image uses too.
RUN micromamba install -y -n base -c conda-forge nodejs=24 procps-ng \
    && micromamba clean --all --yes

# The release's tarball, with the three dependencies the command line's bundle
# leaves external (SPECS §22.2) and nothing else.
COPY --chown=$MAMBA_USER:$MAMBA_USER chromosomix-*.tgz /tmp/
RUN micromamba run -n base npm install -g --omit=dev --no-audit --no-fund --no-update-notifier /tmp/chromosomix-*.tgz \
    && rm /tmp/chromosomix-*.tgz \
    && micromamba run -n base npm cache clean --force

# The environment on PATH without the entrypoint too: Nextflow runs a step's
# script with bash, and Apptainer and Singularity skip the entrypoint.
ENV PATH=/opt/conda/bin:$PATH

WORKDIR /home/mambauser
ENTRYPOINT ["/usr/local/bin/_entrypoint.sh"]
