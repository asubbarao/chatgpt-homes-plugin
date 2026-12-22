"""Hosts the homes server on Modal, inside its monthly free credit. From the repo folder:

    PUBLIC_HOST=<workspace>--homes-web.us-east.modal.run MODAL_IMAGE_BUILDER_VERSION=2025.06 modal deploy deploy/modal_app.py

PUBLIC_HOST must be exactly the host the deploy prints: the server answers to no other name. Apartment List asks Modal's machines
for proof of a browser, which is a refusal, so HOMES_CLOSED_SOURCES asks it for nothing and could_not_read says it is missing.

It runs only while somebody is asking and for 15 minutes after. The homes it has read are kept for as long as it runs: they
are today's listings, so a fresh start reads them again. The map of the country ships inside the image; where refresh_map.py has
made a newer one for the same SQL, the server starts with that, so a new map needs no deploy.
"""
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

import modal

PORT = 8000
REPO = "/app"
KEPT = Path("/kept")
NODE = "node@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e"  # 22-bookworm-slim; Modal cannot read a tag and a digest together
# npm start sets the same number; see plugin/src/index.ts for why.
ENV = {"HOST": "0.0.0.0", "PORT": str(PORT), "PUBLIC_HOST": os.environ.get("PUBLIC_HOST", ""), "SERVICE_VERSION": os.environ.get("GITHUB_SHA", "")[:7], "UV_THREADPOOL_SIZE": "128",
       "HOMES_CLOSED_SOURCES": "apartmentlist",
       # Two processors are ours, but the container shows the host's 18 and DuckDB would take a thread for each. Both can be set for one deploy, to compare.
       "HOMES_THREADS": os.environ.get("HOMES_THREADS", "4"), "HOMES_DB": os.environ.get("HOMES_DB", "data/landed.duckdb")}
LOCAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

if modal.is_local():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from refresh_map import map_key
    ENV["MAP_KEY"] = map_key(LOCAL)

image = modal.Image.debian_slim(python_version="3.12").apt_install("curl", "ca-certificates").dockerfile_commands(
    f"COPY --from={NODE} /usr/local/bin/node /usr/local/bin/node",
    f"COPY --from={NODE} /usr/local/lib/node_modules /usr/local/lib/node_modules",
    "RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx",
)
if modal.is_local():  # what to copy is only known on the machine that deploys
    image = (
        image.add_local_file(f"{LOCAL}/plugin/package.json", f"{REPO}/plugin/package.json", copy=True)
        .add_local_file(f"{LOCAL}/plugin/package-lock.json", f"{REPO}/plugin/package-lock.json", copy=True)
        .run_commands(f"cd {REPO}/plugin && npm ci --no-audit --no-fund")
        .add_local_dir(f"{LOCAL}/db", f"{REPO}/db", copy=True)
        .add_local_file(f"{LOCAL}/deploy/install_duckdb.sh", f"{REPO}/deploy/install_duckdb.sh", copy=True)
        .run_commands(f"sh {REPO}/deploy/install_duckdb.sh")
        .add_local_dir(f"{LOCAL}/plugin", f"{REPO}/plugin", copy=True, ignore=["node_modules", "dist", "test", "evals"])
        # DuckDB's extensions are downloaded into the image, so that a cold start waits for none of them.
        .run_commands(f"cd {REPO}/plugin && node build.mjs && npm run --silent extensions")
        .env(ENV)
    )

app = modal.App("homes", image=image)
volume = modal.Volume.from_name("homes-map", create_if_missing=True)


def newest_map(repo: Path, kept: Path, key: str) -> str:
    """Puts the last refreshed map in place of the image's, if there is one made by this very SQL. Any trouble leaves the image's."""
    data, new, began = repo / "db/static/data", repo / "db/static/data.new", time.time()
    used = "image"
    try:
        if key and (kept / key / "us").is_dir() and (kept / key / "ask").is_dir():
            shutil.copytree(kept / key, new)
            data.rename(repo / "db/static/data.image")
            new.rename(data)
            used = "refreshed"
    except OSError as error:
        used = f"image, because of {type(error).__name__}"
        shutil.rmtree(new, ignore_errors=True)
        if not data.exists():
            (repo / "db/static/data.image").rename(data)
    print(json.dumps({"event_name": "map.used", "severity_text": "INFO", "map": used, "key": key, "ms": round((time.time() - began) * 1000)}), flush=True)
    return used


# One machine, so that a list on screen always asks the server that is reading for it. Four gigabytes are set aside; the homes
# (3 GB at most) and the map's own Quack API processes (under 1 GB each) together may pass that, and nothing may pass eight.
@app.function(cpu=2.0, memory=(4096, 8192), max_containers=1, scaledown_window=900, timeout=3600, volumes={str(KEPT): volume.read_only()})
@modal.concurrent(max_inputs=100)
@modal.web_server(PORT, startup_timeout=90)
def web():
    newest_map(Path(REPO), KEPT, os.environ.get("MAP_KEY", ""))

    # Modal does not look at the server again once it has started. If it ends, it is started again here, with the homes it had read.
    def run():
        while True:
            code = subprocess.run(["node_modules/.bin/tsx", "src/index.ts"], cwd=f"{REPO}/plugin").returncode
            print(f"The server ended ({code}); starting it again.", flush=True)
            time.sleep(1)

    threading.Thread(target=run, daemon=True).start()
