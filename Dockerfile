# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /build
RUN corepack enable
COPY . .
RUN --mount=type=secret,id=proxy_ca \
    export NODE_USE_ENV_PROXY=1; \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    pnpm install --frozen-lockfile && pnpm build && pnpm pack:release /packages

FROM node:22-bookworm-slim
ARG TARGETARCH
ENV PATH="/usr/local/go/bin:${PATH}"
RUN --mount=type=secret,id=proxy_ca \
    set -eu; \
    case "$TARGETARCH" in \
      amd64) digest=7226736c2339719cda28fbf3a54d71aa63bcefe376e98cef00034268dab24840 ;; \
      arm64) digest=3392582988a273a87ab5043ee1b2c9c17a2c3c00580bf9326c47a2e0aaaeac92 ;; \
      *) echo "Unsupported Go image architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends python3 bubblewrap util-linux curl ca-certificates; \
    if [ -f /run/secrets/proxy_ca ]; then export CURL_CA_BUNDLE=/run/secrets/proxy_ca; fi; \
    curl -fsSL "https://go.dev/dl/go1.27.4.linux-$TARGETARCH.tar.gz" -o /tmp/go.tar.gz; \
    printf '%s  %s\n' "$digest" /tmp/go.tar.gz | sha256sum -c -; \
    tar -xzf /tmp/go.tar.gz -C /usr/local; \
    rm -f /tmp/go.tar.gz; \
    rm -rf /var/lib/apt/lists/*
COPY --from=build /packages/ts-anything-*.tgz /tmp/
RUN --mount=type=secret,id=proxy_ca \
    export NODE_USE_ENV_PROXY=1; \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm install --global --no-audit /tmp/ts-anything-*.tgz && rm -f /tmp/ts-anything-*.tgz
WORKDIR /work
USER node
ENTRYPOINT ["ts-anything"]
CMD ["--help"]
