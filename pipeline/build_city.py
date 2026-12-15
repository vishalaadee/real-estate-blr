"""Merge Magicbricks projects, OSM nearby places and verified research into the web data files.

usage: python build_city.py <city> [--shapes]
  -> web/public/data/<city>.json and <city>-details.json  (full data: CLI and the MCP server)
     web/public/data/<city>-societies.csv, <city>-units.csv  (downloads)
     web/public/data/app/<city>.json + app/<city>/*.json     (small files the website loads, see app_data.py)
     web/public/data/cities.json                             (cities the website can show)
  --shapes also writes <city>-shapes.geojson (building outlines). The website no longer draws them.
"""
import json
import math
import pathlib
import re
import sys
from collections import defaultdict

import csv
import statistics
import urllib.parse

import app_data
import geo
import pricing
import rooms_model
import verified
import zones

ROOT = pathlib.Path(__file__).parent
OUT = ROOT / "out"
WEB = ROOT.parent / "web" / "public" / "data"
CITIES_FILE = ROOT.parent / "data" / "cities.json"
GENERIC = {"the", "of", "at", "in", "sector", "gurgaon", "gurugram", "bangalore", "bengaluru", "residency", "residences", "homes",
           "apartments", "apartment", "towers", "tower", "heights", "city", "phase", "park", "estate",
           "floors", "society", "cghs", "group", "housing", "and", "by", "new", "greens", "green", "plaza"}
TOWER_H = 55.0  # visual default height (m) for generated apartment towers; shapes are not data


def read_json(path):
    """path, or path + ".gz" (the repository keeps the big crawl outputs gzipped); None when neither exists."""
    import gzip
    path = pathlib.Path(path)
    if path.exists():
        return json.loads(path.read_text())
    gz = path.with_name(path.name + ".gz")
    return json.loads(gzip.decompress(gz.read_bytes())) if gz.exists() else None


def located_box(cfg, margin=0.15):
    """(south, west, north, east) a project must sit in. Points outside are portal geocoding errors
    (another city, or 0,0). Uses the city's "keep" box, else its bbox plus a margin."""
    if cfg.get("keep"):
        return tuple(cfg["keep"])
    s, w, n, e = cfg["bbox"]
    return (s - margin, w - margin, n + margin, e + margin)


def is_located(p, box):
    s, w, n, e = box
    return bool(p.get("lat") and p.get("lng")) and s < p["lat"] < n and w < p["lng"] < e


def tokens(name):
    return {t for t in re.findall(r"[a-z0-9]+", (name or "").lower()) if t not in GENERIC and len(t) > 2}


UNIT_KIND = {"10002": "apartment", "10021": "apartment", "10003": "builder floor", "10000": "plot", "10017": "villa",
             "10007": "commercial", "10008": "commercial", "10009": "commercial", "10022": "apartment"}


def kind_of(p):
    t = (p.get("config_text") or "").lower()
    if not t:
        codes = [u["kind"] for u in (p.get("configs") or {}).get("units", []) or p.get("card_units") or []] + (p.get("type_codes") or [])
        kinds = [UNIT_KIND.get(c, "other") for c in codes]
        if kinds:
            for k in ("apartment", "builder floor", "villa", "plot", "commercial"):
                if k in kinds:
                    return k
        return infer_kind_from_name(p)
    if "apartment" in t or "penthouse" in t or "studio" in t or "flat" in t:
        return "apartment"
    if "floor" in t:
        return "builder floor"
    if "villa" in t or "house" in t:
        return "villa"
    if "plot" in t or "land" in t:
        return "plot"
    return "apartment" if re.search(r"\bbhk\b", t) else "other"


def infer_kind_from_name(p):
    """Last resort when the portal gives no type. Marked as inferred on the card."""
    n = " " + (p.get("name") or "").lower() + " "
    if re.search(r"\b(plots?|land)\b", n):
        return "plot~"
    if re.search(r"\b(villas?|kothi|bungalows?)\b", n):
        return "villa~"
    if re.search(r"\bfloors?\b", n):
        return "builder floor~"
    if re.search(r"\b(business|centre|center|mall|plaza|office|offices|commercial|corporate|hotel|hub|arcade|market|retail|square|district|spaces?)\b", n) and not p.get("units"):
        return "commercial~"
    if re.search(r"\b(business|corporate|mall|office|commercial|district)\b", n):
        return "commercial~"
    return "apartment~"


class Grid:
    """Bucket features by 0.01 degree cells for fast nearby lookups."""

    def __init__(self, items, key):
        self.cells = defaultdict(list)
        for it in items:
            x, y = key(it)
            self.cells[(int(x * 100), int(y * 100))].append(it)

    def near(self, pt, r=1):
        cx, cy = int(pt[0] * 100), int(pt[1] * 100)
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                yield from self.cells.get((cx + dx, cy + dy), [])


def match_area(project, area_grid):
    """OSM named area that contains the project point, or a name-matching one within 300 m."""
    pt = (project["lng"], project["lat"])
    pt_tokens = tokens(project["name"])
    best, best_score = None, 0
    for a in area_grid.near(pt):
        ring = a["geometry"]["coordinates"][0]
        inside = geo.point_in_ring(pt, ring)
        shared = len(pt_tokens & tokens(a["properties"]["name"]))
        if not inside and not shared:
            continue
        d = 0 if inside else geo.dist_m(pt, geo.centroid(ring))
        if d > 300:
            continue
        # skip neighbourhood-sized areas (whole sectors, DLF phases) unless the project itself is that big
        size = geo.area_m2(ring)
        limit = max(250_000, 3 * (project.get("acres") or 0) * 4047)
        if size > limit:
            continue
        score = shared * 10 + (5 if inside else 0) - d / 100
        if score > best_score:
            best, best_score = a, score
    return best


def fix_generic_points(projects, core=None, shared=4, far_m=12000):
    """The portal puts projects it cannot place on a generic point (the city centre, or an area's centre).
    A point shared by several projects from 3+ localities is generic: move those projects to their locality's centre
    (the median of its projects that have their own point). Without one, a project on the city-centre point (within
    3 km of `core`) is dropped and one on an area's point stays there, marked approximate. A project far from the rest
    of its locality is moved the same way. Points shared by several projects are marked approximate."""
    from collections import defaultdict
    key = lambda p: (round(p["lat"], 5), round(p["lng"], 5))
    at = defaultdict(list)
    for p in projects:
        at[key(p)].append(p)
    generic = {k for k, ps in at.items() if len(ps) >= shared and len({(q.get("locality") or "").lower() for q in ps}) >= 3}
    pts = defaultdict(list)
    for p in projects:
        if key(p) not in generic and p.get("locality") and len(at[key(p)]) < shared:
            pts[p["locality"].lower()].append((p["lng"], p["lat"]))
    centre = {l: (statistics.median(x for x, _ in v), statistics.median(y for _, y in v)) for l, v in pts.items() if len(v) >= 3}
    out, moved, dropped = [], 0, 0
    for p in projects:
        loc = (p.get("locality") or "").lower()
        far = loc in centre and geo.dist_m((p["lng"], p["lat"]), centre[loc]) > far_m
        if key(p) in generic or far:
            if loc in centre:
                p["lng"], p["lat"] = centre[loc]
                moved += 1
            elif core and geo.dist_m((p["lng"], p["lat"]), core) < 3000:
                dropped += 1
                continue
            p["approx"] = True
        elif len(at[key(p)]) >= shared:
            p["approx"] = True
        out.append(p)
    return out, moved, dropped


def dedupe(projects):
    """Merge listings with the same name tokens less than 400 m apart (phases, duplicates)."""
    kept = []
    for p in projects:
        for q in kept:
            if tokens(p["name"]) == tokens(q["name"]) and tokens(p["name"]) and \
                    geo.dist_m((p["lng"], p["lat"]), (q["lng"], q["lat"])) < 400:
                q.setdefault("merged", []).append(p["url"])
                break
        else:
            kept.append(p)
    return kept


def portal_units(p):
    units = []
    for u in (p.get("configs") or {}).get("units", []) or p.get("card_units") or []:
        units.append({"label": f"{u['bhk']} BHK {int(u['sqft']):,} sq ft" if u["bhk"] else f"{int(u['sqft']):,} sq ft",
                      "bhk": u["bhk"], "size_sqft": u["sqft"], "bedrooms": [], "rooms_complete": False,
                      "confidence": "portal", "source": p["url"], "page": None})
    return units


def norm(name):
    return " ".join(re.findall(r"[a-z0-9]+", (name or "").lower()))


def match_verified(v, projects, taken=()):
    """Portal project for a verified society: a match name must appear whole in the portal name, same sector if known."""
    best = None
    for p in projects:
        if p["mb_id"] in taken:
            continue
        if v.get("sector") and not re.search(rf"\b{re.escape(str(v['sector']))}\b", p.get("locality") or ""):
            continue
        n = f" {norm(p['name'])} "
        if any(f" {norm(m)} " in n for m in v["match"]):
            if best is None or len(p["name"]) < len(best["name"]):
                best = p
    return best


def shapes_for(s, area, bld_grid, sid_seed):
    feats = []
    is_tall = s["kind"] == "apartment"
    if area:
        ring = area["geometry"]["coordinates"][0]
        feats.append({"type": "Feature", "properties": {"sid": s["id"], "role": "site"}, "geometry": {"type": "Polygon", "coordinates": [ring]}})
        x0, y0, x1, y1 = geo.bbox(ring)
        inside = [b for b in bld_grid.near(geo.centroid(ring), r=2)
                  if x0 <= b["_c"][0] <= x1 and y0 <= b["_c"][1] <= y1 and geo.point_in_ring(b["_c"], ring)]
        if inside:
            for b in inside:
                h = b["properties"]["h"] or (TOWER_H if is_tall else 9.0)
                feats.append({"type": "Feature", "properties": {"sid": s["id"], "role": "bld", "h": h, "shape": "osm"}, "geometry": b["geometry"]})
            return feats, "osm"
        site, shape = ring, "osm-site"
    else:
        r = math.sqrt((s.get("acres") or 3) * 4047 / math.pi) if (s.get("acres") or 0) < 200 else 120
        site, shape = geo.circle((s["lng"], s["lat"]), max(40, min(r, 400))), "generated"
        feats.append({"type": "Feature", "properties": {"sid": s["id"], "role": "site"}, "geometry": {"type": "Polygon", "coordinates": [site]}})
    if s["kind"] == "plot":
        return feats, shape
    n = int(s.get("towers") or 0) or (max(2, min(12, round((s.get("units") or 300) / 120))) if is_tall else 8)
    w, d = (24, 18) if is_tall else (12, 10)
    for t in geo.generate_towers(site, n, seed=sid_seed, w_m=w, d_m=d):
        feats.append({"type": "Feature", "properties": {"sid": s["id"], "role": "bld", "h": TOWER_H if is_tall else 10.0, "shape": "generated"},
                      "geometry": {"type": "Polygon", "coordinates": [t]}})
    return feats, shape


RERA_LIKE = re.compile(r"[A-Z]{2,}.*\d.*/|/.*\d{4,}")


KRERA_ID = re.compile(r"PRM/KA/RERA/\d+/\d+/[A-Z]+/\d{6}/\d+", re.I)


def rera_ids(p):
    """Registration numbers from the list card and the project page, cleaned and without repeats.
    A project page can hold several phases in one field: "PRM/KA/RERA/.../006550 / PRM/KA/RERA/.../000161"."""
    raw = list(p.get("rera_ids") or [])
    text = str(p.get("rera_id") or "")
    found = KRERA_ID.findall(re.sub(r"\s+", "", text))
    raw += found or re.split(r"\s+/\s+|[,;|]+|\s{2,}", text)
    out = []
    for x in raw:
        x = re.sub(r"\s+", "", str(x)).upper().strip(".")
        if len(x) >= 10 and "/" in x and RERA_LIKE.search(x) and x not in out:
            out.append(x)
    return out


def _date(y, m, d):
    import datetime
    try:
        v = datetime.date(2000 + y, m, d)
    except ValueError:
        return None
    return v.isoformat() if datetime.date(2017, 1, 1) <= v <= datetime.date.today() else None


def _rera_parts(x):
    m = re.search(r"/PR/(\d{2})(\d{2})(\d{2})/(\d+)$", x)
    if not m:
        return None
    a, b, c, serial = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))
    # K-RERA wrote the date as YYMMDD in its early years and as DDMMYY later
    return serial, [v for v in {_date(a, b, c), _date(c, b, a)} if v]


def rera_dates(all_ids):
    """{K-RERA number: registration date}. Most numbers have one possible reading; for the rest, the running serial
    number at the end decides (numbers are given in order, so a neighbour's date is close)."""
    parts = {x: _rera_parts(x) for x in set(all_ids)}
    known = sorted((p[0], p[1][0]) for p in parts.values() if p and len(p[1]) == 1)
    serials = [k[0] for k in known]
    import bisect
    out = {}
    for x, p in parts.items():
        if not p or not p[1]:
            continue
        if len(p[1]) == 1 or not known:
            out[x] = min(p[1])
            continue
        i = bisect.bisect_left(serials, p[0])
        near = [known[j][1] for j in (i - 1, i) if 0 <= j < len(known)]
        gap = lambda d: min(abs((int(d[:4]) * 12 + int(d[5:7])) - (int(n[:4]) * 12 + int(n[5:7]))) for n in near)
        out[x] = min(p[1], key=gap)
    return out


def norm_status(p):
    t = (p.get("status") or p.get("card_status") or "").lower()
    if "launch" in t:
        return "New Launch"
    if "under" in t or "ongoing" in t or "construction" in t:
        return "Under Construction"
    if "ready" in t or "completed" in t:
        return "Ready To Move"
    return p.get("status") or p.get("card_status")


def nearest_station(stations, here, max_m=5000):
    best = None
    for st in stations:
        d = geo.dist_m(here, (st["lng"], st["lat"]))
        if d <= max_m and (best is None or d < best[1]):
            best = (st, d)
    if not best:
        return None
    st, d = best
    return {"name": st["name"], "lines": st["lines"], "m": round(d, -1), "status": st["status"]}


def write_zones(city, out):
    """The GBA city corporations as map outlines: web/public/data/app/<city>-zones.json (removed when there are none)."""
    f = WEB / "app" / f"{city}-zones.json"
    bfile = out / "boundaries.geojson"
    feats = [x for x in json.loads(bfile.read_text())["features"] if x["properties"]["kind"] == "corporation"] if bfile.exists() else []
    if not feats:
        f.unlink(missing_ok=True)
        return
    for x in feats:
        x["properties"] = {"zone": zones.corporation_zone(x["properties"]["name"]), "name": x["properties"]["name"]}
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))


def city_meta(city, cfg):
    """What the website and the MCP server need to know about a city (no societies)."""
    return {"id": city, "name": cfg["name"], "center": cfg["center"], "zoom": cfg["zoom"], "view": cfg.get("view") or cfg["bbox"],
            "rera": cfg.get("rera") or "RERA", "rera_url": cfg.get("rera_url"), "authority": cfg.get("authority"),
            "has_zones": (WEB / "app" / f"{city}-zones.json").exists(),
            # job hubs for the commute filter: name, area and point only (sources stay in data/cities.json)
            "hubs": [{k: h[k] for k in ("name", "area", "lat", "lng") if k in h} for h in cfg.get("hubs") or []]}


def main(city="bangalore", with_shapes=False):
    all_cfg = json.loads(CITIES_FILE.read_text())
    if city not in all_cfg:
        raise SystemExit(f"unknown city {city!r}: add it to data/cities.json first ({', '.join(all_cfg)})")
    cfg = all_cfg[city]
    out = OUT / city
    raw = read_json(out / "mb_projects.json")
    if raw is None:
        raise SystemExit(f"no portal data for {city}: run  python3 mb_crawl.py list {city} && python3 mb_crawl.py projects {city}")
    box = located_box(cfg)
    located = [p for p in raw if is_located(p, box)]
    located, moved, dropped = fix_generic_points(located, core=cfg.get("core") or cfg["center"])
    not_located = len(raw) - len(located)
    print(f"positions: {moved} moved from a generic point to their locality, {dropped} dropped (no locality to place them in)")
    projects = dedupe(located)
    # building outlines are optional now: only --shapes needs OSM areas and buildings
    areas = json.loads((out / "osm_areas.geojson").read_text())["features"] if with_shapes and (out / "osm_areas.geojson").exists() else []
    area_grid = Grid(areas, lambda a: geo.centroid(a["geometry"]["coordinates"][0]))
    blds = json.loads((out / "osm_buildings.geojson").read_text())["features"] if with_shapes and (out / "osm_buildings.geojson").exists() else []
    for b in blds:
        b["_c"] = geo.centroid(b["geometry"]["coordinates"][0])
    bld_grid = Grid(blds, lambda b: b["_c"])

    vfile = verified.ROOT / "data" / "verified" / f"{city}.json"
    ver = verified.load_verified(vfile) if vfile.exists() else []
    societies, shapes, used_areas = [], [], set()
    zoner = zones.Zoner(city, cfg.get("core") or cfg["center"])  # GBA city corporation, or direction + taluk outside it
    for i, p in enumerate(projects):
        s = {"id": f"s{p['mb_id']}", "name": p["name"], "developer": p.get("developer"), "locality": p.get("locality"),
             "lat": round(p["lat"], 6), "lng": round(p["lng"], 6), "status": norm_status(p), "possession": p.get("possession"),
             "possession_date": (p.get("possession_date") or "")[:7] or None, "launch_date": (p.get("launch_date") or "")[:7] or None,
             "rera_ids": rera_ids(p), "units": p.get("units"), "towers": p.get("towers"), "acres": p.get("acres"),
             "price_min": p.get("price_min"), "price_max": p.get("price_max"), "kind": kind_of(p).rstrip("~"),
             "kind_inferred": kind_of(p).endswith("~"),
             "config_text": p.get("config_text"), "amenities": p.get("amenities") or [], "amen_facts": {},
             "unit_types": portal_units(p), "url": p["url"], "brochure_url": p.get("brochure_url"),
             "plan_links": {b: v["plan_images"] for b, v in ((p.get("configs") or {}).get("by_bhk") or {}).items() if v["plan_images"]},
             "verified": False, "note": None, "images": p.get("images") or [], "approx": bool(p.get("approx")),
             "rating": p.get("rating"), "rating_count": p.get("rating_count"), "review_count": p.get("review_count"),
             "ratings": p.get("ratings") or {}, "reviews": p.get("reviews") or [], "locality_rating": p.get("locality_rating"),
             "sale_count": p.get("sale_count"), "rent_count": p.get("rent_count"), "psf_now": p.get("psf_now"),
             "trend": p.get("trend") or [], "description": p.get("description"),
             "gmaps": "https://www.google.com/maps/search/?api=1&query=" + urllib.parse.quote(f"{p['name']}, {p.get('locality') or ''}, {cfg['name']}"),
             "prices": pricing.listing_stats(p)}
        if s["towers"] and s["towers"] > 60:  # portal typo (e.g. 1500 towers): not plausible, drop it
            s["towers"] = None
        s["rera_id"] = s["rera_ids"][0] if s["rera_ids"] else None
        psf = [v for v in (p.get("psf_min"), p.get("psf_max")) if v]
        if psf and s["kind"] in ("apartment", "builder floor", "villa") and 1500 <= min(psf) and max(psf) <= 100000:  # else a plot rate or a typo
            s["psf_range"] = [min(psf), max(psf)]
        if p.get("card_price_min") and not s["price_min"]:
            s["price_min"], s["price_max"] = p.get("card_price_min"), p.get("card_price_max")
        s.update(zoner(s["lng"], s["lat"]))
        p["_s"] = s
        societies.append(s)

    dates = rera_dates([x for s in societies for x in s["rera_ids"]])
    for s in societies:
        found = [dates[x] for x in s["rera_ids"] if x in dates]
        s["rera_date"] = min(found) if found else None  # the first phase registered
        s["rera_list"] = [{"id": x, "date": dates.get(x)} for x in s["rera_ids"]]

    taken = set()
    for v in ver:
        p = match_verified(v, projects, taken)
        if not p:
            print("verified society not found in portal data:", v["name"])
            continue
        taken.add(p["mb_id"])
        s = p["_s"]
        s["verified"] = bool(v["unit_types"])
        s["note"] = v["note"]
        s["amen_facts"] = v["amen_facts"]
        if v["unit_types"]:
            s["unit_types"] = v["unit_types"] + [u for u in s["unit_types"] if u["bhk"] not in {x["bhk"] for x in v["unit_types"]}]

    # bedroom sizes read from floor plan images: local OCR first (every printed size), Jev as a fallback and cross-check
    vdir = verified.ROOT / "data" / "verified"
    ai_plans = json.loads((vdir / f"{city}-ai.json").read_text())["plans"] if (vdir / f"{city}-ai.json").exists() else {}
    ocr_plans = json.loads((vdir / f"{city}-ocr.json").read_text())["plans"] if (vdir / f"{city}-ocr.json").exists() else {}
    by_sid = {s["id"]: s for s in societies}
    for url in sorted(set(ai_plans) | set(ocr_plans)):  # sorted: the same build gives the same file
        o, j = ocr_plans.get(url, {}), ai_plans.get(url, {})
        s = by_sid.get(o.get("sid") or j.get("sid"))
        if not s or s.get("verified"):
            continue
        bhk = j.get("bhk") or o.get("bhk_listed") or j.get("bhk_listed")
        sizes = [u.get("size_sqft") or u.get("super_sqft") for u in s["unit_types"] if u.get("bhk") == bhk and (u.get("size_sqft") or u.get("super_sqft"))]
        unit = {"label": f"{bhk} BHK floor plan", "bhk": bhk, "size_range": [min(sizes), max(sizes)] if sizes else None,
                "source": url, "page": "plan image"}
        beds = [b["ft"] for b in o.get("bedrooms") or []]
        if o.get("status") == "read":
            unit.update(bedrooms=[list(b) for b in beds], rooms_complete=True, confidence="ocr", checked_by=o.get("checked_by"))
        elif beds and o.get("status") != "OCR and Jev disagree":
            unit.update(bedrooms=[list(b) for b in beds], rooms_complete=False, confidence="ocr", checked_by="OCR, some bedrooms")
        elif j.get("status") == "read" and o.get("status") != "OCR and Jev disagree":
            ai = {k: j.get(k) for k in ("min_short", "long_lb", "long_ub", "area_lb", "area_ub")}
            if ai.get("area_lb"):
                ai["area_lb"] -= 2  # spot checks found a 119.9 sq ft room passed as "at least 120": keep a small margin
            unit.update(bedrooms=[], rooms_complete=False, ai=ai, confidence="ai", checked_by="Jev only")
        else:
            continue
        s["unit_types"].append(unit)
        s["ai_read"] = True

    # bedroom sizes OCR'd from builder brochure pages. A page can hold two unit plans side by side, so a
    # brochure reading is never "complete": a failing room still fails, passing rooms only make it "likely".
    br_file = vdir / f"{city}-brochures.json"
    brochures = json.loads(br_file.read_text())["brochures"] if br_file.exists() else {}
    for sid, b in brochures.items():
        s = by_sid.get(sid)
        if not s or s.get("verified") or b.get("status") != "read":
            continue
        seen = set()
        for pg in b["pages"]:
            beds = sorted(tuple(x["ft"]) for x in pg["bedrooms"])
            if not beds or tuple(beds) in seen:
                continue
            seen.add(tuple(beds))
            s["unit_types"].append({"label": f"{pg['bhk']} BHK plan" if pg.get("bhk") else "Unit plan", "bhk": pg.get("bhk"),
                                    "bedrooms": [list(x) for x in beds], "rooms_complete": False, "confidence": "ocr",
                                    "checked_by": "OCR of the brochure", "source": b["url"], "page": str(pg["page"])})
            s["ai_read"] = True

    # bedroom sizes OCR'd from HRERA filings (approved building plans, floor plan drawings); same caution as brochures
    hr_file = vdir / f"{city}-hrera.json"
    hrera = json.loads(hr_file.read_text())["societies"] if hr_file.exists() else {}
    for sid, h in hrera.items():
        s = by_sid.get(sid)
        if not s or s.get("verified"):
            continue
        seen = set()
        for doc in h.get("read", []):
            for pg in doc.get("pages", []):
                beds = sorted(tuple(x["ft"]) for x in pg["bedrooms"])
                if not beds or tuple(beds) in seen:
                    continue
                seen.add(tuple(beds))
                s["unit_types"].append({"label": f"{pg['bhk']} BHK plan" if pg.get("bhk") else "Unit plan", "bhk": pg.get("bhk"),
                                        "bedrooms": [list(x) for x in beds], "rooms_complete": False, "confidence": "ocr",
                                        "checked_by": f"OCR of HRERA filing: {doc['doc'].title()[:60]}", "source": h["project"], "page": str(pg["page"])})
                s["ai_read"] = True

    # floor plans found on other sites by the plan finder, then OCR'd (found_ocr.py)
    fd_file = vdir / f"{city}-found.json"
    found = json.loads(fd_file.read_text())["societies"] if fd_file.exists() else {}
    for sid, reads in found.items():
        s = by_sid.get(sid)
        if not s or s.get("verified"):
            continue
        for r in reads:
            pages = r.get("pages") or ([{"page": None, "bhk": r.get("bhk"), "bedrooms": r.get("bedrooms") or []}] if r.get("bedrooms") else [])
            for pg in pages:
                beds = sorted(tuple(x["ft"]) for x in pg["bedrooms"])
                if not beds:
                    continue
                s["unit_types"].append({"label": f"{pg['bhk']} BHK plan" if pg.get("bhk") else "Unit plan", "bhk": pg.get("bhk"),
                                        "bedrooms": [list(x) for x in beds], "rooms_complete": r.get("status") == "read" and r["kind"] == "image",
                                        "confidence": "ocr", "checked_by": "OCR of a plan found online", "source": r.get("found_on") or r["url"],
                                        "page": str(pg["page"]) if pg.get("page") else "plan image"})
                s["ai_read"] = True

    # smallest-bedroom lower bounds from unit size, for units whose plans are unread
    room_model = rooms_model.fit(ver)
    for s in societies:
        for u in s["unit_types"]:
            if not u.get("bedrooms"):
                lb = rooms_model.lower_bounds(room_model, u.get("super_sqft") or u.get("size_sqft"), u.get("bhk"))
                if lb:
                    u["est_short"], u["est_area"] = lb

    # nearby places from OpenStreetMap
    pois_file = out / "osm_pois.json"
    pois = json.loads(pois_file.read_text()) if pois_file.exists() else []
    poi_grid = Grid(pois, lambda q: (q["lng"], q["lat"]))
    for s in societies:
        here = (s["lng"], s["lat"])
        near = {}
        for q in poi_grid.near(here, r=3):
            d = geo.dist_m(here, (q["lng"], q["lat"]))
            if d > 3000:
                continue
            k = q["k"]
            if k not in near or d < near[k]["m"]:
                near[k] = {"m": round(d, -1), "name": q["name"], "n": near.get(k, {}).get("n", 0)}
            if d <= 1000:
                near[k]["n"] = near[k].get("n", 0) + 1
        s["nearby"] = near

    # metro and suburban rail, open and under construction (OSM): the nearest of each, up to 5 km away
    tr_file = out / "transit.json"
    stations = [st for st in (json.loads(tr_file.read_text()) if tr_file.exists() else []) if st["status"] in ("open", "construction")]
    metro_open = [st for st in stations if st["kind"] == "metro" and st["status"] == "open"]
    metro_soon = [st for st in stations if st["kind"] == "metro" and st["status"] == "construction"]
    rail_soon = [st for st in stations if st["kind"] == "suburban"]
    for s in societies:
        here = (s["lng"], s["lat"])
        s["metro"] = nearest_station(metro_open, here)
        s["metro_soon"] = nearest_station(metro_soon, here)
        s["rail_soon"] = nearest_station(rail_soon, here)
        if metro_open:  # the station list is better than the place search for metro: use it for "near a metro" too
            s["nearby"].pop("metro", None)
            if s["metro"] and s["metro"]["m"] <= 3000:
                within = sum(1 for st in metro_open if geo.dist_m(here, (st["lng"], st["lat"])) <= 1000)
                s["nearby"]["metro"] = {"m": s["metro"]["m"], "name": s["metro"]["name"], "n": within}

    # Flat Finder score (0-10): residents' rating, what is nearby, amenities. Shown with its parts.
    for s in societies:
        parts = {}
        if s.get("rating"):
            parts["residents"] = round(s["rating"] * 2, 1)
        nb = s["nearby"]
        reach = [nb.get("park", {}).get("m", 9e9) <= 500, nb.get("metro", {}).get("m", 9e9) <= 1500 or nb.get("rail", {}).get("m", 9e9) <= 1500,
                 nb.get("school", {}).get("m", 9e9) <= 1000, nb.get("hospital", {}).get("m", 9e9) <= 2000, nb.get("shopping", {}).get("m", 9e9) <= 1500]
        parts["nearby"] = round(10 * sum(reach) / len(reach), 1)
        parts["amenities"] = round(min(10, len(s["amenities"]) / 3), 1)
        w = {"residents": 0.5, "nearby": 0.3, "amenities": 0.2}
        tot = sum(w[k] for k in parts)
        s["score"] = round(sum(parts[k] * w[k] for k in parts) / tot, 1)
        s["score_parts"] = parts

    # prices: real listing medians first, then labelled estimates
    model = pricing.fit_yields(societies)
    print("price cells flagged as likely typos:", pricing.flag_outliers(societies))
    loc_psf = defaultdict(list)
    for s in societies:
        for b in s["prices"].values():
            if b.get("psf") and "buy" not in b.get("flags", {}):
                loc_psf[s["locality"]].append(b["psf"])
    for s in societies:
        sizes = defaultdict(list)
        for u in s["unit_types"]:
            size = u.get("super_sqft") or u.get("size_sqft")
            if u.get("bhk") and size:
                sizes[u["bhk"]].append(size)
        own = [b["psf"] for b in s["prices"].values() if b.get("psf") and "buy" not in b.get("flags", {})]
        psf = statistics.median(own) if own else s.get("psf_now") or (statistics.median(loc_psf[s["locality"]]) if len(loc_psf[s["locality"]]) >= 3 else None)
        if s["kind"] in ("apartment", "builder floor", "villa"):
            pricing.add_estimates(s, model, {b: statistics.median(v) for b, v in sizes.items()}, psf)
        s["prices"] = {str(b): v for b, v in sorted(s["prices"].items())}

    if with_shapes:
        for i, s in enumerate(societies):
            area = match_area(s, area_grid)
            if area and area["properties"]["osm"] in used_areas:
                area = None  # another society already owns this boundary
            if area:
                used_areas.add(area["properties"]["osm"])
                s["osm_area"] = area["properties"]["osm"]
            f, shape = shapes_for(s, area, bld_grid, i)
            s["shape"] = shape
            shapes.extend(f)

    WEB.mkdir(parents=True, exist_ok=True)
    write_zones(city, out)
    rera = cfg.get("rera") or "RERA"
    doc = {"city": city_meta(city, cfg),
           "price_model": model,
           "room_model": room_model,
           "counts": {"listed": len(raw), "on_map": len(societies), "not_located": not_located,
                      "ai_read": sum(1 for s in societies if s.get("ai_read")),
                      "for_sale": sum(s["sale_count"] or 0 for s in societies), "for_rent": sum(s["rent_count"] or 0 for s in societies),
                      "verified": sum(s["verified"] for s in societies),
                      "rera": sum(1 for s in societies if s["rera_ids"]),
                      "under_construction": sum(1 for s in societies if s["status"] in ("Under Construction", "New Launch"))},
           "sources": ["Magicbricks project pages", "OpenStreetMap contributors (places, metro and rail stations, GBA and taluk boundaries)",
                       f"{rera} registration numbers as shown on the listing (verify on {cfg.get('rera_url') or 'the RERA site'})"],
           "transit": stations,
           "societies": societies}
    details = {}
    for s in societies:  # heavy per-society text, loaded only when a card opens
        details[s["id"]] = {k: s.pop(k) for k in ("reviews", "description", "trend", "ratings", "images")}
    (WEB / f"{city}.json").write_text(json.dumps(doc, separators=(",", ":")))
    (WEB / f"{city}-details.json").write_text(json.dumps(details, separators=(",", ":")))
    app_data.write(WEB, doc, details)  # the small files the website loads
    for s in societies:
        s.update(details[s["id"]])
    write_csv(WEB / f"{city}-societies.csv", WEB / f"{city}-units.csv", societies)
    stale = WEB / f"{city}-shapes.geojson"
    if with_shapes:
        for f in shapes:
            f["geometry"]["coordinates"] = [[[round(x, 5), round(y, 5)] for x, y in r] for r in f["geometry"]["coordinates"]]
            if "h" in f["properties"]:
                f["properties"]["h"] = round(f["properties"]["h"])
        stale.write_text(json.dumps({"type": "FeatureCollection", "features": shapes}, separators=(",", ":")))
    elif stale.exists():
        stale.unlink()  # the website no longer loads outlines: do not ship 10 MB nobody reads
    app_data.write_cities(WEB, all_cfg)
    from collections import Counter
    print(doc["counts"], Counter(s["kind"] for s in societies), f"shape features {len(shapes)}" if with_shapes else "")


def write_csv(soc_path, unit_path, societies):
    """Flat exports: one row per society, and one row per unit type with bedroom sizes."""
    cols = ["id", "name", "developer", "locality", "zone", "gba_corporation", "taluk", "type", "lat", "lng", "status", "possession",
            "possession_date", "rera_ids", "rera_registered_on", "towers", "units", "acres",
            "listings_for_sale", "listings_for_rent", "price_range_min", "price_range_max", "price_per_sqft",
            "nearest_metro", "nearest_metro_m", "upcoming_metro", "upcoming_metro_m", "upcoming_suburban_rail", "upcoming_suburban_rail_m"]
    for b in range(1, 6):
        cols += [f"buy_{b}bhk_median", f"buy_{b}bhk_estimate", f"rent_{b}bhk_median", f"rent_{b}bhk_estimate", f"{b}bhk_price_flag"]
    cols += ["rating", "rating_count", "review_count", "amenities", "verified", "smallest_bedroom_ft", "magicbricks_url", "google_maps_url"]
    with open(soc_path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(cols)
        for s in societies:
            rooms = [r for u in s["unit_types"] for r in (u.get("bedrooms") or [])]
            smallest = min(rooms, key=lambda r: r[0]) if rooms else None
            st = lambda k: (s.get(k) or {}).get("name") and f'{s[k]["name"]} ({", ".join(s[k]["lines"]) or "line n/a"})'
            row = [s["id"], s["name"], s["developer"], s["locality"], s.get("zone"), s.get("gba"), s.get("taluk"), s["kind"], s["lat"], s["lng"],
                   s["status"], s["possession"], s.get("possession_date"), "; ".join(s.get("rera_ids") or []), s.get("rera_date"),
                   s["towers"], s["units"], s["acres"], s["sale_count"], s["rent_count"], s["price_min"], s["price_max"], s["psf_now"],
                   st("metro"), (s.get("metro") or {}).get("m"), st("metro_soon"), (s.get("metro_soon") or {}).get("m"),
                   (s.get("rail_soon") or {}).get("name"), (s.get("rail_soon") or {}).get("m")]
            for b in range(1, 6):
                p = s["prices"].get(str(b), {})
                row += [(p.get("buy") or {}).get("median"), (p.get("buy_est") or {}).get("value"),
                        (p.get("rent") or {}).get("median"), (p.get("rent_est") or {}).get("value"),
                        "; ".join(f"{k}: {v}" for k, v in (p.get("flags") or {}).items()) or None]
            row += [s["rating"], s["rating_count"], s["review_count"], "; ".join(s["amenities"]), s["verified"],
                    f"{smallest[0]:.2f} x {smallest[1]:.2f}" if smallest else None, s["url"], s["gmaps"]]
            w.writerow(row)
    with open(unit_path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["society_id", "society", "unit", "bhk", "super_sqft", "carpet_sqft", "listed_sqft", "bedrooms_ft", "all_bedrooms_read",
                    "ai_narrowest_bedroom_ft", "ai_every_bedroom_long_side_at_least_ft", "ai_every_bedroom_area_at_least_sqft", "confidence", "source", "page"])
        for s in societies:
            for u in s["unit_types"]:
                w.writerow([s["id"], s["name"], u["label"], u.get("bhk"), u.get("super_sqft"), u.get("carpet_sqft"), u.get("size_sqft"),
                            "; ".join(f"{a:.2f} x {b:.2f}" for a, b in u.get("bedrooms") or []), u.get("rooms_complete"),
                            (u.get("ai") or {}).get("min_short"), (u.get("ai") or {}).get("long_lb"), (u.get("ai") or {}).get("area_lb"),
                            u.get("confidence"), u.get("source"), u.get("page")])


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    main(args[0] if args else "bangalore", with_shapes="--shapes" in sys.argv)
