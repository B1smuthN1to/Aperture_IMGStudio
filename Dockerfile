# syntax=docker/dockerfile:1

# Stage 1: Run contract & routing tests before packaging runtime image
FROM oven/bun:1-slim AS verify
WORKDIR /usr/src/app

COPY package.json ./
COPY shared ./shared
COPY server ./server
COPY public ./public
COPY docs/prompt-guides ./docs/prompt-guides
COPY tests ./tests

RUN bun test

# Stage 2: Minimal non-root production runtime
FROM oven/bun:1-slim AS release
WORKDIR /usr/src/app

RUN mkdir -p /data && chown -R bun:bun /data /usr/src/app

COPY --from=verify --chown=bun:bun /usr/src/app/package.json ./package.json
COPY --from=verify --chown=bun:bun /usr/src/app/shared ./shared
COPY --from=verify --chown=bun:bun /usr/src/app/server ./server
COPY --from=verify --chown=bun:bun /usr/src/app/public ./public
COPY --from=verify --chown=bun:bun /usr/src/app/docs/prompt-guides ./docs/prompt-guides

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3456 \
    STUDIO_DATA_DIR=/data

VOLUME ["/data"]
USER bun
EXPOSE 3456/tcp

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3456) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

ENTRYPOINT ["bun", "server/index.js"]
