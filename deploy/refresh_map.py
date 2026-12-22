"""Rebuilds the map of the country every Monday from the newest public data, on Modal. From the repo folder:

    MODAL_IMAGE_BUILDER_VERSION=2025.06 modal deploy deploy/refresh_map.py      # from then on it runs by itself
    MODAL_IMAGE_BUILDER_VERSION=2025.06 modal run deploy/refresh_map.py         # once, now

It runs the same steps as db/static/README.md ("Rebuild it") on an empty machine. The result is kept in the volume homes-map
only if check.sql holds and every question of questions.sql is answered right; otherwise the map in use stays. A source that is
down is replaced by its last good download.

A map belongs to the SQL that made it, so it is kept under map_key(): a server uses it only if its own SQL has the same key.
"""
import hashlib
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

import modal

REPO = "/app"
KEPT = Path("/kept")
LOCAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

image = modal.Image.debian_slim(python_version="3.12").apt_install("curl", "ca-certificates", "unzip").pip_install("duckdb-cli==2.0.1")
if modal.is_local():
    image = image.add_local_dir(f"{LOCAL}/db", f"{REPO}/db", copy=True, ignore=["static/data"])

app = modal.App("homes-map", image=image)
volume = modal.Volume.from_name("homes-map", create_if_missing=True)

STEPS = ["2_land", "3_overture", "4_build", "check", "5_derive"]
WRONG = """SELECT CASE WHEN count(*) > 0 THEN error('wrong answers to questions ' || string_agg(n::VARCHAR, ', ')) END
FROM answers WHERE NOT passes AND coalesce(answer NOT LIKE 'not in the data%', true)"""


def map_key(repo: str) -> str:
    """The SQL that makes and reads the map, as one short name."""
    files = [Path(repo, "db/addresses.sql"), *sorted(Path(repo, "db/static").glob("*.sql"))]
    return hashlib.sha256(b"\0".join(f.name.encode() + b"\0" + f.read_bytes() for f in files)).hexdigest()[:12]


def note(**fields):
    print(json.dumps({"timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **fields}), flush=True)


def duckdb(*commands: str):
    subprocess.run(["duckdb", "-bail", *(part for command in commands for part in ("-c", command))], cwd=REPO, check=True)


def downloads(folder: Path) -> set[str]:
    """What the script fetched, without what it unpacked or left half done."""
    return {str(f.relative_to(folder)) for f in [*folder.glob("*"), *folder.glob("drive_times/*")] if f.is_file() and f.suffix != ".part"}


def copy(names: set[str], source: Path, target: Path):
    for name in names:
        (target / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(source / name, target / name)


def download():
    """Every source fresh. What cannot be had today is taken from the last run that could."""
    raw, kept = Path(REPO, "data/static/raw"), KEPT / "raw"
    script = ["bash", "db/static/1_download.sh"]
    if subprocess.run(script, cwd=REPO).returncode:
        old = downloads(kept) - downloads(raw)
        note(event_name="map.source_down", severity_text="WARN", files=sorted(old))
        copy(old, kept, raw)
        subprocess.run(script, cwd=REPO, check=True)  # skips what is there, and unpacks it
    copy(downloads(raw), raw, kept)


@app.function(schedule=modal.Cron("0 8 * * 1"), volumes={str(KEPT): volume}, cpu=4.0, memory=16384, timeout=6 * 3600, max_containers=1)
def refresh():
    began, step = time.time(), "1_download"
    try:
        download()
        Path(REPO, "db/static/data/ask").mkdir(parents=True, exist_ok=True)
        for step in STEPS:
            duckdb(f".read db/static/{step}.sql")
        step = "questions"
        duckdb(".read db/static/questions.sql", WRONG)
    except Exception as error:
        note(event_name="map.refresh", severity_text="ERROR", outcome="failed", step=step, **{"error.type": type(error).__name__})
        raise
    key = map_key(REPO)
    new, live = KEPT / f"{key}.new", KEPT / key
    shutil.rmtree(new, ignore_errors=True)
    shutil.copytree(f"{REPO}/db/static/data", new)
    shutil.rmtree(live, ignore_errors=True)
    new.rename(live)
    done = {"event_name": "map.refresh", "severity_text": "INFO", "outcome": "ok", "map": key, "minutes": round((time.time() - began) / 60)}
    (KEPT / "newest.json").write_text(json.dumps({**done, "built": time.strftime("%Y-%m-%d", time.gmtime())}))
    volume.commit()
    note(**done)


@app.local_entrypoint()
def main():
    refresh.remote()
