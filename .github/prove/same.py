"""same.py olddir newdir: do the landed files hold the same rows, in the columns that the new ones have?"""
import os, sys, duckdb
old, new = sys.argv[1:3]
c = duckdb.connect(); c.execute("INSTALL spatial; LOAD spatial; SET memory_limit='11GB'")
LEVELS = "GEO_ID[1:9] IN ('0100000US','0400000US','0500000US','0600000US','1400000US','1600000US','860Z200US','9700000US','9600000US','9500000US','310M700US')"
KEEP = {"transit_routes": "regexp_matches(route_type_text, 'Subway|Tram,|^Rail$|Ferry|Cable tram|Monorail|Funicular')", "food_stores": "Store_Type IN ('Supermarket','Super Store','Grocery Store')",
        "hospital_ratings": "stars IS NOT NULL", "state_taxes": "trim(\"Item\") IN ('T40','T09')", "acs_b25001": LEVELS, "acs_b25003": LEVELS, "acs_b25004": LEVELS}
for name in sorted({f.split(".")[0] for d in (old, new) for f in os.listdir(d)}):
    at = lambda d: f"'{d}/flood/*.parquet'" if name == "flood" else f"'{d}/{name}.parquet'"
    try:
        kinds = lambda d: {r[0]: r[1] for r in c.execute(f"DESCRIBE FROM {at(d)}").fetchall()}
        a, b = kinds(old), kinds(new)
        off = {k: (a.get(k), b[k]) for k in b if a.get(k) != b[k]}
        cols = ", ".join(f'ST_AsWKB("{k}"::GEOMETRY) AS "{k}"' if b[k].startswith("GEOMETRY") else f'"{k}"::VARCHAR AS "{k}"' if b[k] != "DOUBLE" or a.get(k) != "DOUBLE" else f'round("{k}", 9) AS "{k}"' for k in b if k in a)
        where = KEEP.get(name, "true")
        empty = lambda d: "NOT ST_IsEmpty(geom::GEOMETRY)" if name == "flood" else "NOT ST_IsEmpty(shape::GEOMETRY)" if name == "rural_ineligible" else "true"
        q = lambda d, w: c.execute(f"SELECT count(*), sum(hash(x)) FROM (SELECT {cols} FROM {at(d)} WHERE {w} AND {empty(d)}) x").fetchone()
        x, y = q(old, where), q(new, "true")
        all_old = c.execute(f"SELECT count(*) FROM {at(old)}").fetchone()[0]
        size = lambda d: sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(f"{d}/{name}" if name == "flood" else d) for f in fs if name == "flood" or f == f"{name}.parquet") / 1e6
        print(f"{'same   ' if x == y else 'DIFFERS'} {name:24} {x[0]:>9} {y[0]:>9} rows (of {all_old}), {len(a)} to {len(b)} columns, {size(old):.1f} to {size(new):.1f} MB {off or ''}", flush=True)
        if x != y and x[0] == y[0]:
            for k in b:
                if k in a and not b[k].startswith("GEOMETRY"):
                    h = lambda d, w: c.execute(f'SELECT sum(hash("{k}"::VARCHAR)) FROM {at(d)} WHERE {w}').fetchone()
                    if h(old, where) != h(new, "true"): print("          column", k, c.execute(f'SELECT list("{k}")[1:4] FROM (SELECT "{k}" FROM {at(new)} EXCEPT SELECT "{k}" FROM {at(old)} LIMIT 4)').fetchone())
    except Exception as e: print("ERROR  ", name, str(e)[:400], flush=True)
