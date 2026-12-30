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
# What is downloaded comes first and by itself: the host keeps these steps until their own files change, so most deploys download nothing,
# and a site that is down or an extension brought out meanwhile cannot spoil them.
COPY plugin/package.json plugin/package-lock.json ./
RUN npm ci --no-audit --no-fund
# DuckDB's extensions are in the image, so that a start waits for none of them.
COPY db/extensions.sql db/setup.sql /app/db/
RUN for again in 1 2 3; do npm run --silent extensions && exit 0; sleep 10; done; exit 1
COPY db /app/db
COPY plugin ./
RUN node build.mjs && npm prune --omit=dev --no-audit --no-fund
# Sized for 1 GB: DuckDB spills what does not fit to disk, and 32 files of home records read at once ran out of memory. A bigger machine can raise them all.
# One thread for each question, because several are nearly always under way and each has a worker of its own: with two a search was no faster, cost a
# tenth more processor time, and ran out of memory sooner (docs/evaluation/speed.md, "Every setting of DuckDB").
ENV HOST=0.0.0.0 PORT=8000 HOMES_MEMORY=400MB MAP_MEMORY=180MB HOMES_THREADS=1 HOMES_RECORDS_AT_ONCE=4 HOMES_CLOSED_SOURCES=apartmentlist
# Memory that was freed goes back to the system after 30 ms, by a thread of the allocator's own. At once (0) cost a third of all processor time: seven
# searches took 27 to 30 s in place of 19, one thread each, and held about 45 MB less. Without any of this the homes process grew to 830 MB on three big
# searches at once and the system ended it, though its DuckDB had a limit of 300 MB. With it, eight real searches held at most 472 MB. The first is for
# DuckDB's allocator, the others for the C library's.
ENV DUCKDB_JE_MALLOC_CONF=dirty_decay_ms:30,muzzy_decay_ms:0,narenas:2,retain:false,background_thread:true MALLOC_TRIM_THRESHOLD_=131072 MALLOC_MMAP_THRESHOLD_=131072
# The server is started once here and asked whether it is healthy. If it is not there is no image, and the version that is live stays live:
# Railway stops it before it starts a new one, because both need the volume. The map is on that volume, so an empty one with the same columns stands in for it.
RUN if [ ! -d /app/db/static/data ]; then cp -r /app/db/static/empty /app/db/static/data && touch /tmp/stand-in; fi && \
  (MAP=required HOST=127.0.0.1 HOMES_DB=/tmp/check/homes.duckdb READ_SITES=no node --import tsx src/index.ts &) && \
  for second in $(seq 60); do \
    if curl -sf http://127.0.0.1:$PORT/health; then rm -rf /tmp/check; if [ -f /tmp/stand-in ]; then rm -r /app/db/static/data /tmp/stand-in; fi; exit 0; fi; sleep 1; \
  done; exit 1
# From here on a server without its map does not start.
ENV MAP=required
CMD ["sh", "-c", "export PUBLIC_HOST=${PUBLIC_HOST:-$RAILWAY_PUBLIC_DOMAIN} SERVICE_VERSION=${SERVICE_VERSION:-$(printf %.7s \"$RAILWAY_GIT_COMMIT_SHA\")}; exec node --import tsx src/index.ts"]
