"""Small files for the website, so a phone never downloads the whole city at once.

The full <city>.json (about 10 MB for Gurugram) and <city>-details.json stay as they are for the CLI and the
MCP server. The website loads:

  app/<city>.json      one compact row per society: only what the filters, the list and the map need
                       (names and amenities as indexes into shared lists, prices as medians, distances in metres)
  app/<city>/<n>.json  the full record of about 40 societies per file, grouped by locality, fetched when a
                       society is opened (so opening a few neighbours costs one small request)

usage: python app_data.py <city>   rebuilds the app files from web/public/data/<city>.json (+ -details.json)
       build_city.py calls write() itself, so after a normal build there is nothing to run.
"""
import json
import pathlib
import sys
from collections import Counter

ROOT = pathlib.Path(__file__).parent
WEB = ROOT.parent / "web" / "public" / "data"
CITIES_FILE = ROOT.parent / "data" / "cities.json"
NEAR_KEYS = ["park", "metro", "rail", "school", "hospital", "shopping"]
PER_SHARD = 40
VERSION = 2


def _dict(values):
    """Distinct values, most frequent first, and a value -> index lookup."""
    order = [v for v, _ in sorted(Counter(v for v in values if v is not None).items(), key=lambda kv: (-kv[1], str(kv[0])))]
    return order, {v: i for i, v in enumerate(order)}


def _num(v):
    """Whole numbers as ints, so 233.0 is written as 233."""
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


def _unit(u):
    c = {"b": u.get("bhk")}
    for key, short in (("size_sqft", "s"), ("super_sqft", "ss"), ("carpet_sqft", "cs"), ("est_short", "es"), ("est_area", "ea")):
        if u.get(key) is not None:
            c[short] = _num(u[key])
    if u.get("size_range"):
        c["sr"] = [_num(x) for x in u["size_range"]]
    if u.get("bedrooms"):
        c["bd"] = [[round(a, 3), round(b, 3)] for a, b in u["bedrooms"]]
    if u.get("rooms_complete"):
        c["c"] = 1
    if u.get("ai"):
        c["ai"] = {k: v for k, v in u["ai"].items() if v is not None}
    if c["b"] is None:
        del c["b"]
    return c


FLAG_BITS = {"buy": 1, "rent": 2, "buy_range": 4, "rent_range": 8}


def _prices(prices):
    """{bhk: [buy median, rent median, buy estimate, rent estimate, flag bits]} (null where missing)."""
    out = {}
    for bhk, p in (prices or {}).items():
        bits = sum(FLAG_BITS.get(k, 0) for k in (p.get("flags") or {}))
        row = [(p.get("buy") or {}).get("median"), (p.get("rent") or {}).get("median"),
               (p.get("buy_est") or {}).get("value"), (p.get("rent_est") or {}).get("value"), bits]
        if any(v for v in row):
            out[str(bhk)] = [_num(v) for v in row]
    return out


def build(doc, details=None, per_shard=PER_SHARD):
    """(index, shards) from a full city doc. shards: list of {society id: full record (with details)}."""
    details = details or {}
    soc = doc["societies"]
    amen, amen_ix = _dict(a for s in soc for a in s.get("amenities") or [])
    loc, loc_ix = _dict(s.get("locality") for s in soc)
    dev, dev_ix = _dict(s.get("developer") for s in soc)
    status, status_ix = _dict(s.get("status") for s in soc)
    kind, kind_ix = _dict(s.get("kind") for s in soc)
    zone, zone_ix = _dict(s.get("zone") for s in soc)
    gba, gba_ix = _dict(s.get("gba") for s in soc)
    taluk, taluk_ix = _dict(s.get("taluk") for s in soc)
    # stations: [name, "Line,Line", status, kind, lat, lng]; societies point at them by index
    transit = doc.get("transit") or []
    st_ix = {(t["name"], t["status"], t["kind"]): i for i, t in enumerate(transit)}

    # shards: neighbours together (same locality), about per_shard societies each
    order = sorted(soc, key=lambda s: (s.get("locality") or "~", s["name"].lower(), s["id"]))
    shard_of, shards = {}, []
    for i, s in enumerate(order):
        n = i // per_shard
        if n == len(shards):
            shards.append({})
        shard_of[s["id"]] = n
        full = {k: v for k, v in s.items() if k not in ("shape", "osm_area")}
        full.update(details.get(s["id"]) or {})
        shards[n][s["id"]] = full

    rows = []
    for s in soc:
        c = {"i": s["id"], "n": s["name"], "y": round(s["lat"], 5), "x": round(s["lng"], 5), "k": kind_ix[s["kind"]], "h": shard_of[s["id"]]}
        if s.get("developer") is not None:
            c["d"] = dev_ix[s["developer"]]
        if s.get("locality") is not None:
            c["l"] = loc_ix[s["locality"]]
        if s.get("status") is not None:
            c["st"] = status_ix[s["status"]]
        for key, short in (("possession", "p"), ("rating", "r"), ("rating_count", "rc"), ("sale_count", "sc"), ("rent_count", "rn"),
                           ("score", "sco"), ("towers", "tw"), ("units", "un"), ("acres", "ac")):
            if s.get(key) not in (None, 0, ""):
                c[short] = _num(s[key])
        if s.get("price_min") or s.get("price_max"):
            c["pm"] = [_num(s.get("price_min")), _num(s.get("price_max"))]
        if s.get("verified"):
            c["v"] = 1
        if s.get("approx"):
            c["ax"] = 1
        if s.get("ai_read"):
            c["ai"] = 1
        if s.get("amenities"):
            c["a"] = sorted(amen_ix[a] for a in s["amenities"])
        if s.get("amen_facts"):
            c["af"] = {k: {"value": f.get("value")} for k, f in s["amen_facts"].items()}
        if s.get("unit_types"):
            seen, units = set(), []
            for u in map(_unit, s["unit_types"]):  # identical units filter identically: send each once
                key = json.dumps(u, sort_keys=True)
                if key not in seen:
                    seen.add(key)
                    units.append(u)
            c["u"] = units
        pr = _prices(s.get("prices"))
        if pr:
            c["pr"] = pr
        nb = s.get("nearby") or {}
        if nb:
            c["nb"] = [_num((nb.get(k) or {}).get("m")) for k in NEAR_KEYS]
        if s.get("zone"):
            c["z"] = zone_ix[s["zone"]]
        if s.get("gba"):
            c["g"] = gba_ix[s["gba"]]
        if s.get("taluk"):
            c["t"] = taluk_ix[s["taluk"]]
        if s.get("state") and s["state"] != "Karnataka":
            c["sx"] = s["state"]
        if s.get("rera_ids"):
            c["rx"] = len(s["rera_ids"])  # how many; the numbers themselves are in the detail files
        if s.get("rera_date"):
            c["rd"] = int(s["rera_date"][:7].replace("-", ""))  # 2023-11-27 -> 202311
        if s.get("possession_date"):
            c["pd"] = int(s["possession_date"][:7].replace("-", ""))
        if s.get("psf_range"):
            c["ps"] = [_num(round(x)) for x in s["psf_range"]]
        for key, short, kind_ in (("metro", "mo", "metro"), ("metro_soon", "ms", "metro"), ("rail_soon", "rs", "suburban")):
            t = s.get(key)
            if t and (t["name"], t["status"], kind_) in st_ix:
                c[short] = [st_ix[(t["name"], t["status"], kind_)], _num(t["m"])]
        rows.append(c)

    m = doc.get("price_model") or {}
    index = {
        "v": VERSION,
        "city": doc["city"],
        "counts": doc.get("counts") or {},
        "price_model": {k: m.get(k) for k in ("pairs", "city_yield", "log_price_rent_correlation")},
        "room_model_n": (doc.get("room_model") or {}).get("n") or 0,
        "sources": doc.get("sources") or [],
        "dict": {"amen": amen, "loc": loc, "dev": dev, "status": status, "kind": kind, "near": NEAR_KEYS,
                 "zone": zone, "gba": gba, "taluk": taluk,
                 "stations": [[t["name"], ",".join(t["lines"]), t["status"], t["kind"], t["lat"], t["lng"]] for t in transit]},
        "shards": len(shards),
        "s": rows,
    }
    return index, shards


def write(web_dir, doc, details=None):
    """Write app/<city>.json and app/<city>/<n>.json, removing shard files left over from a bigger build."""
    city = doc["city"]["id"]
    index, shards = build(doc, details)
    app = pathlib.Path(web_dir) / "app"
    sdir = app / city
    sdir.mkdir(parents=True, exist_ok=True)
    (app / f"{city}.json").write_text(json.dumps(index, separators=(",", ":"), ensure_ascii=False))
    keep = set()
    for n, shard in enumerate(shards):
        f = sdir / f"{n}.json"
        f.write_text(json.dumps(shard, separators=(",", ":"), ensure_ascii=False))
        keep.add(f.name)
    for f in sdir.glob("*.json"):
        if f.name not in keep:
            f.unlink()
    return index


def write_cities(web_dir, all_cfg=None):
    """cities.json: the cities the website can show, in data/cities.json order (the first is the default)."""
    all_cfg = all_cfg or json.loads(CITIES_FILE.read_text())
    app = pathlib.Path(web_dir) / "app"
    out = {}
    for c, cfg in all_cfg.items():
        f = app / f"{c}.json"
        if f.exists():
            counts = json.loads(f.read_text()).get("counts") or {}
            out[c] = {"name": cfg["name"], "societies": counts.get("on_map")}
    (pathlib.Path(web_dir) / "cities.json").write_text(json.dumps(out, ensure_ascii=False))
    return out


def main(city):
    full = WEB / f"{city}.json"
    if not full.exists():
        raise SystemExit(f"{full} not found: run build_city.py {city} first")
    doc = json.loads(full.read_text())
    doc.pop("events", None)
    cfg = json.loads(CITIES_FILE.read_text()).get(city)
    if cfg:  # refresh the city's settings (view, RERA, job hubs) from data/cities.json
        import build_city
        doc["city"] = build_city.city_meta(city, cfg)
    det = WEB / f"{city}-details.json"
    details = json.loads(det.read_text()) if det.exists() else {}
    index = write(WEB, doc, details)
    write_cities(WEB)
    raw = len(json.dumps(index, separators=(",", ":"), ensure_ascii=False).encode())
    print(f"{city}: {len(index['s'])} societies, index {raw / 1e6:.2f} MB, {index['shards']} detail files")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "bangalore")
