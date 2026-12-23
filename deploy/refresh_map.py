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

# Sites that refuse a cloud machine are not asked from one. Their files were fetched once from a computer at home and put in the
# volume under raw/. This one has its version in its address, so it never changes; newer.sh does not see a new version.
REFUSED = {"risk_index.zip"}
THREADS, MEMORY = 4, "12GB"  # of the 16 GB asked for; the spatial extension takes some outside this limit
SAME_RUN = 2 * 86400  # seconds: younger downloads are from a run that failed, not from last week's

STEPS = ["2_land", "3_overture", "4_build", "5_derive", "check"]  # the check reads what 5_derive makes, too
WRONG = """SELECT CASE WHEN count(*) > 0 THEN error('wrong answers to questions ' || string_agg(n::VARCHAR, ', ')) END
FROM answers WHERE NOT passes AND coalesce(answer NOT LIKE 'not in the data%', true)"""


def map_key(repo: str) -> str:
    """The SQL that makes and reads the map, as one short name."""
    files = [Path(repo, "db/addresses.sql"), *sorted(Path(repo, "db/static").glob("*.sql"))]
    return hashlib.sha256(b"\0".join(f.name.encode() + b"\0" + f.read_bytes() for f in files)).hexdigest()[:12]


def note(**fields):
    print(json.dumps({"timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **fields}), flush=True)


def duckdb(step: str, *commands: str):
    """DuckDB sizes itself by the whole machine, not by the share of it this job has, so it is told. What a step took is written down."""
    limits = f"SET threads = {THREADS}; SET memory_limit = '{MEMORY}'"
    args = ["duckdb", "-bail", *(part for command in (limits, *commands) for part in ("-c", command))]
    began = time.time()
    _, status, used = os.wait4(subprocess.Popen(args, cwd=REPO, env={**os.environ, "MAP_MEMORY": MEMORY}).pid, 0)
    code = os.waitstatus_to_exitcode(status)
    note(event_name="map.step", severity_text="ERROR" if code else "INFO", outcome="failed" if code else "ok", step=step, seconds=round(time.time() - began), peak_mb=used.ru_maxrss // 1024)
    if code:
        raise subprocess.CalledProcessError(code, ["duckdb", step])


def downloads(folder: Path) -> set[str]:
    """What the script fetched in full, without what it unpacked or left half done."""
    files = [f for f in [*folder.glob("*"), *folder.glob("drive_times/*")] if f.is_file() and f.suffix not in (".part", ".geojson", ".done")]  # the last two: map layers as they were kept until December 2026
    # A map layer comes as many pages, <layer>_<n>.ndjson, and is whole once <layer>.all is there.
    whole = lambda f: (folder / f"{f.stem.rpartition('_')[0]}.all").exists() if f.suffix == ".ndjson" else f.suffix == ".all" or f.stat().st_size > 0
    return {str(f.relative_to(folder)) for f in files if whole(f)}


def copy(names: set[str], source: Path, target: Path):
    for name in names:
        (target / name).parent.mkdir(parents=True, exist_ok=True)
        part = target / f"{name}.part"  # so that a copy cut short is never taken for a whole file
        shutil.copy(source / name, part)
        part.rename(target / name)


def download():
    """Every source fresh. What cannot be had today is taken from the last run that could, and what a run stopped halfway had
    already fetched is not fetched again."""
    raw, kept = Path(REPO, "data/static/raw"), KEPT / "raw"
    script = ["bash", "db/static/1_download.sh"]
    kept.mkdir(parents=True, exist_ok=True)
    started = {name for name in downloads(kept) if time.time() - (kept / name).stat().st_mtime < SAME_RUN}
    ready = started | (REFUSED & downloads(kept))
    copy(ready, kept, raw)
    failed = subprocess.run(script, cwd=REPO).returncode
    copy(downloads(raw) - ready, raw, kept)  # at once, so that a failure further on loses none of it
    volume.commit()
    if failed:
        old = downloads(kept) - downloads(raw)
        note(event_name="map.source_down", severity_text="WARN", files=sorted(old))
        copy(old, kept, raw)
        subprocess.run(script, cwd=REPO, check=True)  # skips what is there, and unpacks it
        copy(downloads(raw) - ready - old, raw, kept)


@app.function(schedule=modal.Cron("0 8 * * 1"), volumes={str(KEPT): volume}, cpu=float(THREADS), memory=16384, timeout=6 * 3600, max_containers=1)
def refresh():
    began, step = time.time(), "1_download"
    try:
        download()
        Path(REPO, "db/static/data/ask").mkdir(parents=True, exist_ok=True)
        for step in STEPS:
            duckdb(step, f".read db/static/{step}.sql")
        step = "questions"
        duckdb(step, ".read db/static/questions.sql", WRONG)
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
