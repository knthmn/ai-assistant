FROM debian:trixie-slim AS kasmvnc

ARG KASMVNC_VERSION=1.5.0
ARG KASMVNC_SHA256_ARM64=fbb11589958a2acccd2d67f67944be79ac1e8e3a1d6172c0e6db6dc59e55a919
ARG KASMVNC_SHA256_AMD64=80b241de7dfe53bba2b7e1cc5ac8c5246d72271efa16be2d4f76607f30fab1c4

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && arch="$(dpkg --print-architecture)" \
  && case "$arch" in \
      arm64) sha=${KASMVNC_SHA256_ARM64} ;; \
      amd64) sha=${KASMVNC_SHA256_AMD64} ;; \
      *) echo "unsupported architecture" >&2; exit 1 ;; \
    esac \
  && curl -fsSLo /kasmvnc.deb "https://github.com/kasmtech/KasmVNC/releases/download/v${KASMVNC_VERSION}/kasmvncserver_trixie_${KASMVNC_VERSION}_${arch}.deb" \
  && echo "${sha}  /kasmvnc.deb" | sha256sum -c - \
  && dpkg-deb -x /kasmvnc.deb /kasmvnc-files \
  && mv /kasmvnc-files/usr/share/kasmvnc/www /viewer-client \
  && rm -rf /kasmvnc-files

FROM debian:trixie-slim

ARG MISE_VERSION=v2026.10.15
ARG MISE_SHA256_ARM64=3abbaac305a465ef038eb4ea07b961c037a8b639108005e43f8e2c00a8f67c11
ARG MISE_SHA256_X64=e3b186d4c70627f27037be615becaf4acfb30e41fb6a1819486717dc94e4e2a9
ARG UV_VERSION=0.13.3
ARG NODE_VERSION=24
ARG AGENT_BROWSER_VERSION=0.39.1

ENV PATH=/root/.local/share/mise/shims:/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl e2fsprogs fd-find file git jq less \
    openssh-server procps psmisc python3 python3-pip python3-venv ripgrep \
    tzdata unzip wget xz-utils zip \
  && rm -rf /var/lib/apt/lists/*

RUN case "$(dpkg --print-architecture)" in \
      arm64) arch=arm64; sha=${MISE_SHA256_ARM64} ;; \
      amd64) arch=x64; sha=${MISE_SHA256_X64} ;; \
      *) echo "unsupported architecture" >&2; exit 1 ;; \
    esac \
  && curl -fsSLo /usr/local/bin/mise "https://github.com/jdx/mise/releases/download/${MISE_VERSION}/mise-${MISE_VERSION}-linux-${arch}" \
  && echo "${sha}  /usr/local/bin/mise" | sha256sum -c - \
  && chmod 755 /usr/local/bin/mise \
  && mise use -g node@${NODE_VERSION} \
  && mise exec -- npm config set prefix /usr/local \
  && curl -LsSf https://astral.sh/uv/${UV_VERSION}/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh

COPY --from=kasmvnc /kasmvnc.deb /tmp/kasmvnc.deb
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    /tmp/kasmvnc.deb chromium openbox x11-xserver-utils libnss3-tools \
    fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/* /tmp/kasmvnc.deb

RUN mkdir -p /opt/agent-browser \
  && npm install --prefix /opt/agent-browser --no-fund --no-audit agent-browser@${AGENT_BROWSER_VERSION} \
  && /opt/agent-browser/node_modules/.bin/agent-browser --version

COPY browser/browser-desktop browser/agent-browser /usr/local/bin/
COPY browser/close.mjs /usr/local/lib/browser-desktop/close.mjs
COPY browser/policies.json /etc/chromium/policies/managed/assistant.json
RUN chmod 755 /usr/local/bin/browser-desktop /usr/local/bin/agent-browser

RUN echo "PATH=\"$PATH\"" > /etc/environment
