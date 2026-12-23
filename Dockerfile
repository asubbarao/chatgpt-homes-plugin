# The homes server as one container, for any host that runs a Dockerfile (Railway does so by itself).
#   docker build -t homes . && docker run -p 8000:8000 homes      then http://127.0.0.1:8000/mcp
# The host sets PORT. PUBLIC_HOST is the name the server answers to; on Railway it is known already.
FROM python:3.12-slim-bookworm AS duckdb
WORKDIR /src
COPY db/requirements.txt db/
COPY deploy/install_duckdb.sh deploy/
RUN sh deploy/install_duckdb.sh

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
COPY --from=duckdb /usr/local/bin/duckdb /usr/local/bin/duckdb
WORKDIR /app/plugin
COPY plugin/package.json plugin/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY db /app/db
COPY plugin ./
# DuckDB's extensions are downloaded into the image, so that a start waits for none of them.
RUN node build.mjs && npm run --silent extensions && npm prune --omit=dev --no-audit --no-fund
# Sized for 1 GB: DuckDB spills what does not fit to disk, and a second thread (Miami) or 32 files of home records at once (Dallas and Phoenix together) need more than there is. A bigger machine can raise them all.
ENV HOST=0.0.0.0 PORT=8000 HOMES_MEMORY=300MB MAP_MEMORY=180MB HOMES_THREADS=1 HOMES_RECORDS_AT_ONCE=4 HOMES_CLOSED_SOURCES=apartmentlist
CMD ["sh", "-c", "export PUBLIC_HOST=${PUBLIC_HOST:-$RAILWAY_PUBLIC_DOMAIN} SERVICE_VERSION=${SERVICE_VERSION:-$(printf %.7s \"$RAILWAY_GIT_COMMIT_SHA\")}; exec node --import tsx src/index.ts"]
