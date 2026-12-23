"""prof.py step.sql plansdir memory threads: runs a step and says what each statement took."""
import os; os.environ["MAP_MEMORY"] = __import__("sys").argv[3]
import json, pathlib, re, resource, sys, time, duckdb
step, out, mem, threads = sys.argv[1:5]
pathlib.Path(out).mkdir(parents=True, exist_ok=True)
def text(p): return "".join(text(m[1]) + "\n" if (m := re.match(r"\.read (\S+)", l)) else l for l in open(p))
c = duckdb.connect()

c.execute(f"SET threads={threads}")
total = time.time(); bad = 0
for n, s in enumerate(c.extract_statements(text(step)), 1):
    sql = re.sub(r"\s+", " ", re.sub(r"(?m)^\s*--.*$|\s--\s.*$", "", s.query)).strip()
    name = (re.findall(r"landed/([\w]+)", sql) or [sql[:60]])[-1]
    f = f"{out}/{n}.json"
    try:
        if re.match(r"COPY|CREATE (OR REPLACE )?TEMP TABLE", sql): c.execute(f"SET enable_profiling='json'; SET profiling_output='{f}'")
        t = time.time(); r = c.execute(s); r.fetchall() if r.description else None; t = time.time() - t
        c.execute("PRAGMA disable_profiling")
    except Exception as e:
        bad += 1; print(f"{n:3} FAILED {name}: {str(e)[:600]}", flush=True)
        try: c.execute("PRAGMA disable_profiling")
        except Exception: pass
        continue
    if not os.path.exists(f): continue
    p = json.load(open(f)); p = p.get("system") or p
    peak = p.get("peak_buffer_memory", p.get("system_peak_buffer_memory", 0)); spill = p.get("peak_temp_dir_size", p.get("system_peak_temp_dir_size", 0))
    print(f"{n:3} {t:8.2f} s  peak {peak/1e6:7.0f} MB  spill {spill/1e6:6.0f} MB  whole process so far {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024:6} MB  {name}", flush=True)
print(f"total {time.time()-total:.1f} s, process peak {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024} MB, {bad} failed", flush=True)
