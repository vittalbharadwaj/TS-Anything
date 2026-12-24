# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
RUN --mount=type=bind,target=/src --mount=type=tmpfs,target=/build --mount=type=tmpfs,target=/tmp --mount=type=secret,id=proxy_ca \
    set -eu; export NODE_USE_ENV_PROXY=1; \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    cp -R /src/. /build/; cd /build; corepack enable; \
    pnpm --store-dir=/tmp/store install --frozen-lockfile; pnpm build; \
    cp -R README.md LICENSE docs llms.txt packages/cli/; \
    pnpm --store-dir=/tmp/store --offline --filter ts-anything deploy --prod /opt/ts-anything; \
    chmod -R a+rX /opt/ts-anything; chmod 0755 /opt/ts-anything/dist/index.js; \
    node /opt/ts-anything/dist/index.js --version

FROM node:22-bookworm-slim
ARG TARGETARCH
ENV PATH="/usr/local/go/bin:${PATH}"
RUN --mount=type=secret,id=proxy_ca \
    set -eu; \
    case "$TARGETARCH" in \
      amd64) digest=7226736c2339719cda28fbf3a54d71aa63bcefe376e98cef00034268dab24840 ;; \
      arm64) digest=3392582988a273a87ab5043ee1b2c9c17a2c3c00580bf9326c47a2e0aaaeac92 ;; \
      *) echo "Unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    apt-get update; apt-get install -y --no-install-recommends python3 bubblewrap util-linux curl ca-certificates; \
    if [ -f /run/secrets/proxy_ca ]; then export CURL_CA_BUNDLE=/run/secrets/proxy_ca; fi; \
    curl -fsSL "https://go.dev/dl/go1.27.4.linux-$TARGETARCH.tar.gz" -o /tmp/go.tar.gz; \
    printf '%s  %s\n' "$digest" /tmp/go.tar.gz | sha256sum -c -; \
    tar -xzf /tmp/go.tar.gz -C /usr/local --exclude='go/test' --exclude='go/doc' --exclude='go/api'; \
    rm /tmp/go.tar.gz; apt-get purge -y --auto-remove curl; apt-get clean; rm -rf /var/lib/apt/lists/*; \
    mkdir -p /work; chown node:node /work; ln -s /opt/ts-anything/dist/index.js /usr/local/bin/ts-anything
COPY --from=build /opt/ts-anything /opt/ts-anything
WORKDIR /work
USER node
ENTRYPOINT ["ts-anything"]
CMD ["--help"]
