# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Development toolchain. Nothing here ships with the application but Open CASCADE and Netgen,
# built here from their pins and copied into the packages (decision 488). The build context is the
# repository, cut down by Dockerfile.dockerignore to what the first stage reads.

# Open CASCADE with its patches, then Netgen against it, into one prefix. Rebuilt when a pin, a
# patch, a recipe or the toolkit list of FindOCCT.cmake changes: about 35 minutes on four jobs.
# TKXCAF depends on the visualization toolkits, and TKService includes Xlib.
FROM ubuntu:24.04 AS deps
ARG DEPS_JOBS=4
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl git g++ cmake ninja-build zlib1g-dev libx11-dev \
    && rm -rf /var/lib/apt/lists/*
COPY scripts/in-container/occt.sh scripts/in-container/netgen.sh /src/scripts/in-container/
COPY scripts/windows/deps.lock /src/scripts/windows/
COPY scripts/occt-patches /src/scripts/occt-patches
COPY engine/cmake/FindOCCT.cmake /src/engine/cmake/
RUN version="$(awk '$1 == "occt" { print $2 }' /src/scripts/windows/deps.lock)" \
    && OCCT_WORK=/tmp/occt OCCT_JOBS="$DEPS_JOBS" /src/scripts/in-container/occt.sh "$version" /opt/monge3d-deps \
    && NETGEN_WORK=/tmp/netgen NETGEN_JOBS="$DEPS_JOBS" /src/scripts/in-container/netgen.sh /opt/monge3d-deps \
    && rm -rf /tmp/occt /tmp/netgen

FROM ubuntu:24.04

ARG NODE_VERSION=24.21.0
ARG NODE_SHA256=fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6
ARG PNPM_VERSION=12.11.2
ARG REUSE_VERSION=6.2.0
# Must equal the playwright version in ui/package.json: each release drives one
# exact browser build.
ARG PLAYWRIGHT_VERSION=1.64.0

ENV DEBIAN_FRONTEND=noninteractive

# GTK 3 (LGPL-2.1+) is only for the smoke run of the desktop shell, which Electron links.
# NSIS (zlib licence) compiles the Windows installer on Linux; only its installer stub and
# plugins end up inside monge3d-setup-x64.exe (scripts/windows/THIRD-PARTY.txt).
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl xz-utils git jq \
        g++ cmake ninja-build ccache clang-tidy \
        catch2 libslvs1-dev nlohmann-json3-dev \
        libeigen3-dev libamgcl-dev libsuitesparse-dev libopenblas-dev libspectra-dev \
        python3-venv \
        libgtk-3-0t64 libegl1 libegl-mesa0 libgbm1 \
        nsis \
    && rm -rf /var/lib/apt/lists/*

# CMake finds the toolkits and nglib there; their run paths find each other.
COPY --from=deps /opt/monge3d-deps /opt/monge3d-deps
ENV CMAKE_PREFIX_PATH=/opt/monge3d-deps

RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" -o /tmp/node.tar.xz \
    && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
    && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner \
    && rm /tmp/node.tar.xz \
    && npm install -g "pnpm@${PNPM_VERSION}" \
    && npm cache clean --force

# Headless browser for the visual bench (scripts/capture). Development only.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD= npx --yes "playwright@${PLAYWRIGHT_VERSION}" install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm

RUN python3 -m venv /opt/reuse \
    && /opt/reuse/bin/pip install --no-cache-dir "reuse[charset-normalizer]==${REUSE_VERSION}" \
    && ln -s /opt/reuse/bin/reuse /usr/local/bin/reuse

# The base image ships uid/gid 1000 as "ubuntu"; files written to the bind-mounted
# repository must belong to the host user, so that account is reused.
RUN groupmod -n builder ubuntu \
    && usermod -l builder -d /home/builder -m -s /bin/bash ubuntu \
    && mkdir -p /work/build /work/ui/node_modules \
    && chown -R 1000:1000 /work /home/builder

ENV HOME=/home/builder \
    CCACHE_DIR=/home/builder/.cache/ccache \
    PNPM_HOME=/home/builder/.local/share/pnpm \
    CI=1

USER 1000:1000
WORKDIR /work
CMD ["bash"]

LABEL org.monge3d.project=monge3d
