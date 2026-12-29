# The agents image of the chat's Docker harness: Ubuntu 24.04 with Xvfb, Herdr 0.1.21 and herdr-core 0.1.23, Claude
# Code, Pi, OpenCode, Codex, Gemini CLI, Copilot CLI, Grok, Antigravity CLI, PiG, oh-my-pi, Prime, Kimi Code, goose, Crush, Hermes and Command Code, plus the fake model server the agents answer to offline, and at-spi2-core with python3-dbus for
# the accessibility check that finds and presses the chat's toggle by name, ripgrep for the
# editor's search, and rsync and nc for a window opened from another. apt reads a dated Ubuntu snapshot;
# Node, herdr-core and the app are pinned by version and checked by sha256; the agents and the fake server are pinned
# by version while their own npm dependencies float. The build stops when an installed version is not the pinned one.
# Build: docker build -t herdr-chat-s0b test/agents
FROM ubuntu:24.04@sha256:b70dd3c4c01054b2d52f59986b17a9b070612a0a8eee1bc8a8dde885bd120e18
ENV DEBIAN_FRONTEND=noninteractive
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
# apt reads the Ubuntu archive as it was at one date (snapshot.ubuntu.com), so a rebuild installs the same packages.
# The snapshot service answers only over https and the base image has no CA certificates yet, so ca-certificates
# comes first without a TLS peer check on that host alone; apt still checks the archive's signed Release file and every
# package's hash against it. Every later fetch checks the peer.
ARG UBUNTU_SNAPSHOT=20261215T000000Z
RUN sed -i -E "s#http://(archive|security)\.ubuntu\.com/ubuntu/?#https://snapshot.ubuntu.com/ubuntu/${UBUNTU_SNAPSHOT}/#" \
      /etc/apt/sources.list.d/ubuntu.sources \
 && test "$(grep -c "^URIs: https://snapshot.ubuntu.com/ubuntu/${UBUNTU_SNAPSHOT}/$" /etc/apt/sources.list.d/ubuntu.sources)" = 2 \
 && apt-get -o Acquire::https::snapshot.ubuntu.com::Verify-Peer=false update \
 && apt-get -o Acquire::https::snapshot.ubuntu.com::Verify-Peer=false install -y --no-install-recommends ca-certificates \
 && apt-get update && apt-get install -y --no-install-recommends \
    curl tar xz-utils xvfb xdotool xclip x11-apps imagemagick procps \
    libvulkan1 mesa-vulkan-drivers libxkbcommon0 libxkbcommon-x11-0 libxcb1 \
    libxcb-xkb1 libx11-6 libx11-xcb1 libwayland-client0 fonts-dejavu-core fonts-noto-core \
    dbus-x11 at-spi2-core python3 python3-dbus git \
  && rm -rf /var/lib/apt/lists/*

# Node 22: Pi and mock-llm-server need Node 20 or later.
ARG NODE_VERSION=22.11.0
ARG NODE_SHA256=83bf07dd343002a26211cf1fcd46a9d9534219aad42ee02847816940bf610a72
RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" -o /tmp/node.tar.xz \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --exclude='*.md' --exclude=LICENSE \
 && rm /tmp/node.tar.xz \
 && test "$(node --version)" = "v${NODE_VERSION}"

# herdr-core from its release manifest (releases.herdr.dev/core/<version>/manifest.json), as Herdr's installer does.
ARG HC_VERSION=0.1.23
ARG HC_SHA256=c2779a183d8dae5183e08a3492b7fcb24e95d5da26386428365a884a9c02066d
RUN curl -fsSL "https://releases.herdr.dev/core/${HC_VERSION}/herdr-core-linux-x86_64.tar.gz" -o /tmp/hc.tar.gz \
 && echo "${HC_SHA256}  /tmp/hc.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/hc.tar.gz -C /usr/local/bin herdr-core \
 && ln -s herdr-core /usr/local/bin/hc \
 && rm /tmp/hc.tar.gz \
 && test "$(hc --version)" = "hc ${HC_VERSION}"

# The Herdr desktop app.
ARG HERDR_APP_VERSION=0.1.21
ARG HERDR_APP_SHA256=bcd5055b2309268cdd9e7fa4b6ddfa3e3abc5c6ffb133dcbe61cea44a4a51d35
RUN curl -fsSL "https://releases.herdr.dev/app/${HERDR_APP_VERSION}/herdr-app-linux-x86_64.tar.gz" -o /tmp/app.tar.gz \
 && echo "${HERDR_APP_SHA256}  /tmp/app.tar.gz" | sha256sum -c - \
 && mkdir -p "/opt/herdr-${HERDR_APP_VERSION}" \
 && tar -xzf /tmp/app.tar.gz -C "/opt/herdr-${HERDR_APP_VERSION}" --strip-components=1 \
 && ln -s "/opt/herdr-${HERDR_APP_VERSION}/herdr-app" "/usr/local/bin/herdr-app-${HERDR_APP_VERSION}" \
 && rm /tmp/app.tar.gz

# The agents, at exact versions.
RUN npm i -g @anthropic-ai/claude-code@2.1.351 @mariozechner/pi-coding-agent@0.73.1 opencode-ai@1.19.6 \
 && test "$(claude --version)" = "2.1.351 (Claude Code)" \
 && test "$(pi --version 2>&1)" = "0.73.1" \
 && test "$(opencode --version)" = "1.19.6"

# The fake model server, at an exact version, and the script that gives it each agent's canned replies.
RUN mkdir -p /opt/fake-server \
 && npm i --prefix /opt/fake-server --save-exact mock-llm-server@0.2.2 \
 && test "$(node -p 'require("/opt/fake-server/node_modules/mock-llm-server/package.json").version')" = "0.2.2"

# ripgrep, which the editor's Search view runs (`rg --json`) in the folder it searches; without it the view says rg is not
# installed. It is a layer of its own so a change here does not rebuild the agents above. apt reads the same dated snapshot.
RUN apt-get update && apt-get install -y --no-install-recommends ripgrep \
 && rm -rf /var/lib/apt/lists/* \
 && rg --version > /dev/null

# The programs macOS has and a window opened from another needs: rsync copies the mods into its home, and nc asks its socket
# whether it runs.
RUN apt-get update && apt-get install -y --no-install-recommends rsync netcat-openbsd \
 && rm -rf /var/lib/apt/lists/* \
 && test -x /usr/bin/rsync && test -x /usr/bin/nc

# A Pi that tells its terminal which conversation it is in (1.7 or newer), beside the older one above, whose screens the
# other checks read. It needs a newer Node than theirs, so it has one of its own; /opt/pi/bin/pi starts it.
ARG PI_NODE_VERSION=22.24.0
ARG PI_NODE_SHA256=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
ARG PI_VERSION=1.11.0
RUN mkdir -p /opt/pi/node /opt/pi/bin \
 && curl -fsSL "https://nodejs.org/dist/v${PI_NODE_VERSION}/node-v${PI_NODE_VERSION}-linux-x64.tar.xz" -o /tmp/node.tar.xz \
 && echo "${PI_NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && tar -xJf /tmp/node.tar.xz -C /opt/pi/node --strip-components=1 --exclude='*.md' --exclude=LICENSE \
 && rm /tmp/node.tar.xz \
 && PATH=/opt/pi/node/bin:$PATH npm i --prefix /opt/pi --save-exact "@earendil-works/pi-coding-agent@${PI_VERSION}" \
 && printf '#!/bin/sh\nPATH=/opt/pi/node/bin:$PATH exec /opt/pi/node_modules/.bin/pi "$@"\n' > /opt/pi/bin/pi \
 && chmod 755 /opt/pi/bin/pi && chmod -R a+rX /opt/pi \
 && test "$(/opt/pi/bin/pi --version 2>&1)" = "${PI_VERSION}"
# herdr-core gives a program no way to tell its conversation when it runs as root, so that Pi runs as this user.
RUN useradd --create-home --shell /bin/bash tester

# The OpenCode the chat reads (2.x keeps its sessions in a database, and npm has 1.x only), beside the older one above.
ARG OPENCODE_VERSION=2.4.4
ARG OPENCODE_SHA256=c70a43cb2fbbf9724aaba2c7fa47124f5af434f382083fab01508e08ed51c93c
RUN mkdir -p /opt/opencode2/bin \
 && curl -fsSL "https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-linux-x64.tar.gz" -o /tmp/opencode.tar.gz \
 && echo "${OPENCODE_SHA256}  /tmp/opencode.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/opencode.tar.gz -C /opt/opencode2/bin opencode \
 && rm /tmp/opencode.tar.gz \
 && test "$(/opt/opencode2/bin/opencode --version)" = "opencode v${OPENCODE_VERSION}"

# Codex as npm installs it: a `node` that starts the program for this machine.
ARG CODEX_VERSION=0.180.0
RUN npm i --prefix /opt/codex --save-exact "@openai/codex@${CODEX_VERSION}" \
 && test "$(/opt/codex/node_modules/.bin/codex --version)" = "codex-cli ${CODEX_VERSION}"

# Gemini CLI as npm installs it: a `node` that starts itself again as its own child.
ARG GEMINI_VERSION=0.74.1
RUN npm i --prefix /opt/gemini --save-exact "@google/gemini-cli@${GEMINI_VERSION}" \
 && test "$(/opt/gemini/node_modules/.bin/gemini --version)" = "${GEMINI_VERSION}"

# GitHub Copilot CLI as npm installs it: a `node` that starts the program for this machine.
ARG COPILOT_VERSION=1.0.129
RUN npm i --prefix /opt/copilot --save-exact "@github/copilot@${COPILOT_VERSION}" \
 && COPILOT_AUTO_UPDATE=false /opt/copilot/node_modules/.bin/copilot --version | grep -qF "${COPILOT_VERSION}" \
 && rm -rf /root/.copilot

# Grok as npm installs it: the package's script puts the program for this machine in the place of the `node` that starts it.
ARG GROK_VERSION=1.0.116
RUN npm i --prefix /opt/grok --save-exact "@xai-official/grok@${GROK_VERSION}" \
 && /opt/grok/node_modules/.bin/grok --version | grep -qF "${GROK_VERSION}" \
 && rm -rf /root/.grok

# Antigravity CLI from the address its installer reads in the release manifest
# (antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json), with the sum the manifest gives.
ARG ANTIGRAVITY_VERSION=1.6.4
ARG ANTIGRAVITY_BUILD=4620199824064512
ARG ANTIGRAVITY_SHA512=ec5844c3130cd78b9ccdb10ec9bf6f6ec960933b4cc3efe7c23c6a80b4635591d2a4b3cc9d8e25c5afe0b60adddca3452cbea67112bade42f09240ad5e1d3272
RUN mkdir -p /opt/antigravity \
 && curl -fsSL "https://storage.googleapis.com/antigravity-public/antigravity-cli/${ANTIGRAVITY_VERSION}-${ANTIGRAVITY_BUILD}/linux-x64/cli_linux_x64.tar.gz" -o /tmp/antigravity.tar.gz \
 && echo "${ANTIGRAVITY_SHA512}  /tmp/antigravity.tar.gz" | sha512sum -c - \
 && tar -xzf /tmp/antigravity.tar.gz -C /opt/antigravity antigravity \
 && mv /opt/antigravity/antigravity /opt/antigravity/agy \
 && rm /tmp/antigravity.tar.gz \
 && /opt/antigravity/agy --version | grep -qF "${ANTIGRAVITY_VERSION}" \
 && rm -rf /root/.gemini

# The agents that keep Pi's format, each from its release: PiG with the sum of its SHA256SUMS, oh-my-pi with the digest its
# release gives, Prime with the sum of its SHA256SUMS. They run as the user their core runs as.
ARG PIG_VERSION=0.9.6
ARG PIG_SHA256=1f94b8cba88cba51cb620e077482bc95d82583877d52d1236f20112a0eb38a42
RUN mkdir -p /opt/pig \
 && curl -fsSL "https://github.com/Pi-in-Go/PiG/releases/download/v${PIG_VERSION}/pig-${PIG_VERSION}-linux-amd64.tar.gz" -o /tmp/pig.tar.gz \
 && echo "${PIG_SHA256}  /tmp/pig.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/pig.tar.gz -C /opt/pig --strip-components=1 "pig-${PIG_VERSION}-linux-amd64/pig" \
 && rm /tmp/pig.tar.gz && chmod 755 /opt/pig/pig

ARG OMP_VERSION=19.8.15
ARG OMP_SHA256=22128f20eaf1b28b6970877548485120ce33061d40ef842622f4d532785d0b4e
RUN mkdir -p /opt/omp \
 && curl -fsSL "https://github.com/can1357/oh-my-pi/releases/download/v${OMP_VERSION}/omp-linux-x64" -o /opt/omp/omp \
 && echo "${OMP_SHA256}  /opt/omp/omp" | sha256sum -c - \
 && chmod 755 /opt/omp/omp

ARG PRIME_VERSION=0.10.10
ARG PRIME_SHA256=e9296ca88b4a452d2557b43121d9ef13854ea879cf64cb4bd2a92adc73c2a8e2
RUN mkdir -p /opt/prime \
 && curl -fsSL "https://github.com/PrimeIntellect-ai/prime-agent/releases/download/v${PRIME_VERSION}/prime-agent-${PRIME_VERSION}-linux-x64.tar.gz" -o /tmp/prime.tar.gz \
 && echo "${PRIME_SHA256}  /tmp/prime.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/prime.tar.gz -C /opt/prime \
 && rm /tmp/prime.tar.gz && chmod -R a+rX /opt/prime

# Kimi Code from the address its installer reads, with the sum its manifest gives. npm's needs a newer Node than the image has.
ARG KIMI_VERSION=2.11.1
ARG KIMI_SHA256=1b428052374b7f1c2b5753bccdc4f7a2d07837982f83213664a3ae798126b218
RUN mkdir -p /opt/kimi \
 && curl -fsSL "https://code.kimi.com/kimi-code/binaries/${KIMI_VERSION}/kimi-code-linux-x64" -o /opt/kimi/kimi \
 && echo "${KIMI_SHA256}  /opt/kimi/kimi" | sha256sum -c - \
 && chmod 755 /opt/kimi/kimi

# goose from its GitHub release.
ARG GOOSE_VERSION=1.64.0
ARG GOOSE_SHA256=a0a1f491f9adf74ed78ba81c0b75465aac3d7ff41dade4ff38c818336ad36b00
RUN mkdir -p /opt/goose \
 && curl -fsSL "https://github.com/aaif-goose/goose/releases/download/v${GOOSE_VERSION}/goose-x86_64-unknown-linux-gnu.tar.gz" -o /tmp/goose.tar.gz \
 && echo "${GOOSE_SHA256}  /tmp/goose.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/goose.tar.gz -C /opt/goose \
 && rm /tmp/goose.tar.gz && chmod -R a+rX /opt/goose && test -x /opt/goose/goose

# Crush from its GitHub release.
ARG CRUSH_VERSION=1.2.1
ARG CRUSH_SHA256=08ce8cb885c354d0a6585b48e6cfc188229b192efe31547581cd55a3827908f3
RUN mkdir -p /opt/crush \
 && curl -fsSL "https://github.com/charmbracelet/crush/releases/download/v${CRUSH_VERSION}/crush_${CRUSH_VERSION}_Linux_x86_64.tar.gz" -o /tmp/crush.tar.gz \
 && echo "${CRUSH_SHA256}  /tmp/crush.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/crush.tar.gz -C /opt/crush --strip-components 1 \
 && rm /tmp/crush.tar.gz && chmod -R a+rX /opt/crush && test -x /opt/crush/crush

# Hermes from the archive of its tag, with the packages of its lock file and a Python of its own, which the image has none of
# the right version of: uv reads both sums from what it was released with.
ARG UV_VERSION=0.13.5
ARG UV_SHA256=f68d291c75783122dad58ab77def0e13f3233f358731db5d6d7e8715603b928f
ARG HERMES_VERSION=1.1.2
ARG HERMES_SHA256=286541abb2def8b508cc7b0e795efe30412b5e907cb4fb608f2a2d6c79ec908e
RUN mkdir -p /opt/hermes \
 && curl -fsSL "https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-unknown-linux-gnu.tar.gz" -o /tmp/uv.tar.gz \
 && echo "${UV_SHA256}  /tmp/uv.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/uv.tar.gz -C /tmp --strip-components=1 uv-x86_64-unknown-linux-gnu/uv \
 && curl -fsSL "https://github.com/NousResearch/hermes-agent/archive/refs/tags/v${HERMES_VERSION}.tar.gz" -o /tmp/hermes.tar.gz \
 && echo "${HERMES_SHA256}  /tmp/hermes.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/hermes.tar.gz -C /opt/hermes --strip-components 1 --no-same-owner \
 && cd /opt/hermes && export UV_NO_CONFIG=1 UV_PYTHON_INSTALL_DIR=/opt/python UV_CACHE_DIR=/tmp/uv-cache UV_LINK_MODE=copy \
 && /tmp/uv sync --frozen --no-dev --python 3.14 \
 && rm -rf /tmp/uv /tmp/uv.tar.gz /tmp/uv-cache /tmp/hermes.tar.gz && chmod -R a+rX /opt/hermes /opt/python

# Command Code from npm.
ARG COMMAND_CODE_VERSION=1.100.3
RUN npm install --prefix /opt/command-code --no-fund --no-audit --save-exact "command-code@${COMMAND_CODE_VERSION}" \
 && chmod -R a+rX /opt/command-code && test -x /opt/command-code/node_modules/.bin/command-code

# A display whose windows are drawn by the graphics card, for the batteries: Xvfb has none.
RUN apt-get update -qq && apt-get install -y --no-install-recommends weston xwayland && rm -rf /var/lib/apt/lists/*

COPY serve.mjs /opt/fake-server/serve.mjs
