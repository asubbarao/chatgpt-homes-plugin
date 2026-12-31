"""Rebuilds the map of the country from the newest public data, on any machine with 6 GB of memory and 30 GB of disk to spare:

    python3 deploy/refresh_map.py

It runs the steps of db/static/README.md ("Rebuild it") on an empty data/static, and ends well only if check.sql holds and every question
of questions.sql is answered right. The new map is then in db/static/data. .github/workflows/map.yml runs it every month.

Each step writes one line of JSON: how long it took and the most memory it held. A source that is down is asked again twice; if
it stays down the run fails, and the map in use stays.
"""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
MEMORY = os.environ.get("MAP_MEMORY", "6GB")  # what step 4 was proved with; the spatial extension takes some outside this limit
WAIT = int(os.environ.get("MAP_WAIT", 600))  # seconds before a source that is down is asked again
RAW = REPO / "data/static/raw"
WRONG = """SELECT CASE WHEN count(*) > 0 THEN error('wrong answers to questions ' || string_agg(n::VARCHAR, ', ')) END
FROM answers WHERE NOT passes AND coalesce(answer NOT LIKE 'not in the data%', true)"""


def note(event: str, outcome: str, **fields):
    severity = "ERROR" if outcome == "failed" else "INFO"
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(json.dumps({"timestamp": now, "severity_text": severity, "event_name": event, "outcome": outcome, **fields}), flush=True)


def run(step: str, *command: str) -> bool:
    began = time.time()
    process = subprocess.Popen(command, cwd=REPO, env={**os.environ, "MAP_MEMORY": MEMORY})
    _, status, used = os.wait4(process.pid, 0)
    process.returncode = os.waitstatus_to_exitcode(status)
    peak = used.ru_maxrss // (1024 * 1024 if sys.platform == "darwin" else 1024)  # a Mac counts in bytes, Linux in kilobytes
    left = shutil.disk_usage(REPO).free // 10**9
    outcome = "failed" if process.returncode else "ok"
    note("map.step", outcome, step=step, seconds=round(time.time() - began), peak_mb=peak, disk_free_gb=left)
    return process.returncode == 0


def download() -> bool:
    """Files that are there are skipped, so another try asks only for what is missing."""
    for again in range(3):
        if again:
            time.sleep(WAIT)
        if run("1_download", "bash", "db/static/1_download.sh"):
            return True
    return False


def sql(step: str, *more: str) -> bool:
    commands = [f".read db/static/{step}.sql", *more]
    return run(step, "duckdb", "-bail", *(part for command in commands for part in ("-c", command)))


def refresh() -> str | None:
    """The step that failed, or nothing."""
    shutil.rmtree(REPO / "data/static/landed", ignore_errors=True)  # so that no step reads what an earlier run landed
    if not download():
        return "1_download"
    if not sql("2_land"):
        return "2_land"
    shutil.rmtree(RAW)  # 13 GB that no later step reads
    for folder in ("ask", "us", "build"):
        (REPO / "db/static/data" / folder).mkdir(parents=True, exist_ok=True)
    return next((step for step in ("3_overture", "4_build", "5_derive", "check") if not sql(step)), None) or (None if sql("questions", WRONG) else "questions")


if __name__ == "__main__":
    began = time.time()
    failed = refresh()
    note("map.refresh", "failed" if failed else "ok", minutes=round((time.time() - began) / 60), **({"step": failed} if failed else {}))
    sys.exit(1 if failed else 0)
