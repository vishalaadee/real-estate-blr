"""Fetch nearby places (parks, metro and rail stations, schools, hospitals, malls) for a city bbox from Overpass, once.

usage: python osm_fetch.py <city>           -> out/<city>/osm_pois.json      nearby places
                                               out/<city>/transit.json       metro and suburban rail stations, open and upcoming
                                               out/<city>/boundaries.geojson city corporations and taluks (zones and authority)
       python osm_fetch.py <city> --shapes  -> also out/<city>/osm_areas.geojson and osm_buildings.geojson
                                               (building outlines, only for build_city.py --shapes)
"""
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).parent
CACHE = ROOT / "cache" / "osm"
OUT = ROOT / "out"
CITIES = json.loads((ROOT.parent / "data" / "cities.json").read_text())
CITY = next((a for a in sys.argv[1:] if a in CITIES), "bangalore")
BBOX = tuple(CITIES[CITY]["bbox"])  # south, west, north, east
OUT = OUT / CITY
CACHE = CACHE / CITY
MIRRORS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]


def overpass(query, name):
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"{name}.json"
    if f.exists():
        return json.loads(f.read_text())
    body = urllib.parse.urlencode({"data": query}).encode()
    for url in MIRRORS * 2:
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "flat-finder/0.1"})
            raw = urllib.request.urlopen(req, timeout=300).read()
            data = json.loads(raw)
            f.write_bytes(raw)
            return data
        except Exception as e:
            print("mirror failed", url, e, flush=True)
            time.sleep(10)
    raise SystemExit("all Overpass mirrors failed")


def _pts(geom):
    return [(round(p["lon"], 6), round(p["lat"], 6)) for p in geom]


def ring_from_relation(el):
    """Join a multipolygon relation's outer member ways into closed rings."""
    segs = [_pts(m["geometry"]) for m in el.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring += s[1:]
                elif s[-1] == ring[-1]:
                    ring += s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s[:-1] + ring
                elif s[0] == ring[0]:
                    ring = s[::-1][:-1] + ring
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        if len(ring) >= 4:
            rings.append(ring)
    return rings


def height_of(tags):
    try:
        if tags.get("height"):
            return float(str(tags["height"]).split()[0])
        if tags.get("building:levels"):
            return float(tags["building:levels"]) * 3.2
    except ValueError:
        pass
    return None


def main():
    s, w, n, e = BBOX
    bb = f"({s},{w},{n},{e})"
    areas = overpass(f'[out:json][timeout:280];(way["landuse"="residential"]["name"]{bb};relation["landuse"="residential"]["name"]{bb};);out geom;', "areas")
    feats = []
    for el in areas["elements"]:
        rings = ring_from_relation(el) if el["type"] == "relation" else [_pts(el["geometry"])]
        for r in rings:
            feats.append({"type": "Feature", "properties": {"osm": f"{el['type']}/{el['id']}", "name": el["tags"]["name"]},
                          "geometry": {"type": "Polygon", "coordinates": [r]}})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "osm_areas.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    print("areas", len(feats))

    blds = overpass(f'[out:json][timeout:280];way["building"]{bb};out geom;', "buildings")
    bf = []
    for el in blds["elements"]:
        if "geometry" not in el:
            continue
        r = _pts(el["geometry"])
        if r[0] != r[-1]:
            r.append(r[0])
        bf.append({"type": "Feature", "properties": {"osm": el["id"], "h": height_of(el.get("tags", {}))},
                   "geometry": {"type": "Polygon", "coordinates": [r]}})
    (OUT / "osm_buildings.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": bf}))
    print("buildings", len(bf))


POI_QUERY = """[out:json][timeout:280];(
  way["leisure"="park"]{bb};relation["leisure"="park"]{bb};node["leisure"="park"]{bb};
  node["railway"="station"]{bb};way["railway"="station"]{bb};node["station"="subway"]{bb};node["railway"="halt"]{bb};
  node["amenity"="school"]{bb};way["amenity"="school"]{bb};
  node["amenity"="hospital"]{bb};way["amenity"="hospital"]{bb};
  node["shop"="mall"]{bb};way["shop"="mall"]{bb};way["shop"="supermarket"]{bb};node["shop"="supermarket"]{bb};
);out center tags;"""


def poi_kind(t):
    if t.get("leisure") == "park":
        return "park"
    if t.get("railway") in ("station", "halt") or t.get("station"):
        # Namma Metro (BMRCL), Delhi Metro and similar: subway-style stations, or a metro network or operator.
        # Only stations can be metro: a supermarket called "Metro ..." stays a shop.
        who = f"{t.get('network', '')} {t.get('operator', '')} {t.get('name', '')}".lower()
        if t.get("station") in ("subway", "light_rail", "monorail") or t.get("subway") == "yes" or "metro" in who or "bmrcl" in who:
            return "metro"
        return "rail"
    if t.get("amenity") in ("school", "hospital"):
        return t["amenity"]
    if t.get("shop") in ("mall", "supermarket"):
        return "shopping"
    return None


def fetch_pois():
    s, w, n, e = BBOX
    data = overpass(POI_QUERY.replace("{bb}", f"({s},{w},{n},{e})"), "pois")
    out = []
    for el in data["elements"]:
        c = el.get("center") or ({"lat": el["lat"], "lon": el["lon"]} if "lat" in el else None)
        k = poi_kind(el.get("tags", {}))
        if c and k:
            out.append({"k": k, "name": el.get("tags", {}).get("name"), "lng": round(c["lon"], 5), "lat": round(c["lat"], 5)})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "osm_pois.json").write_text(json.dumps(out))
    from collections import Counter
    print("pois", Counter(p["k"] for p in out))


# ---------- transit: metro and suburban rail, open and under construction ----------
LINE_COLOURS = {"#8e24aa": "Purple", "#009933": "Green", "yellow": "Yellow", "#ff49a7": "Pink", "blue": "Blue", "orange": "Orange", "red": "Red"}


def clean_station(name):
    """'Agara Lake (u/c)' -> 'Agara Lake'; 'Nagawara (Proposed)' -> 'Nagawara'."""
    import re
    name = re.sub(r"\s*\((u/c|uc|proposed|under construction)\)\s*$", "", name or "", flags=re.I)
    name = re.sub(r"\s*(\(proposed\)|metro station)\s*$", "", name, flags=re.I)
    return name.strip()


def line_of(tags):
    """A station's line from its own tags (OSM puts it in colour or line on stations under construction)."""
    for k in ("line", "subway:line", "colour"):
        v = (tags.get(k) or "").strip().lower()
        if v in LINE_COLOURS:
            return LINE_COLOURS[v]
        if v.capitalize() in LINE_COLOURS.values():
            return v.capitalize()
    return None


def station_status(tags):
    if tags.get("railway") == "proposed" or tags.get("proposed"):
        return "proposed"
    if tags.get("construction") or tags.get("construction:railway") or tags.get("railway") == "construction" or "(u/c)" in (tags.get("name") or ""):
        return "construction"
    return "open"


def fetch_transit():
    sys.path.insert(0, str(ROOT))
    s, w, n, e = BBOX
    bb = f"({s},{w},{n},{e})"
    data = overpass(f"""[out:json][timeout:240];
(
  nwr["railway"="station"]["station"="subway"]{bb};
  nwr["railway"="station"]["network"~"Namma|BMRCL",i]{bb};
  nwr["construction:railway"="station"]{bb};
  nwr["construction"="station"]["network"]{bb};
  nwr["railway"="proposed"]["network"~"Namma",i]{bb};
);
out tags center;
relation["route"~"subway|light_rail"]{bb};
out body;
""", "transit")
    els = data["elements"]
    # route relations list stop positions, not stations: fetch those points and give each station the lines stopping within 350 m
    stops = overpass(f"""[out:json][timeout:120];
relation["route"~"subway|light_rail"]{bb}->.r;
node(r.r:"stop");
out skel;
""", "transit_stops")
    stop_at = {n["id"]: (n["lon"], n["lat"]) for n in stops["elements"] if "lat" in n}
    stop_lines = {}
    for r in (x for x in els if x["type"] == "relation"):
        t = r.get("tags", {})
        line = (t.get("ref") or (t.get("name") or "").split(" Line")[0]).strip().capitalize()
        for m in r.get("members", []):
            if m["type"] == "node" and m["ref"] in stop_at:
                stop_lines.setdefault(stop_at[m["ref"]], set()).add(line)

    def lines_near(lng, lat):
        from geo import dist_m
        return {l for pt, ls in stop_lines.items() if dist_m(pt, (lng, lat)) < 350 for l in ls}
    stations = []
    for el in (x for x in els if x["type"] != "relation"):
        t = el.get("tags", {})
        c = el.get("center") or ({"lat": el.get("lat"), "lon": el.get("lon")})
        name = clean_station(t.get("name") or t.get("name:en"))
        if not name or not c.get("lat"):
            continue
        net = (t.get("network") or "").lower()
        kind = "suburban" if "suburban" in net else "metro"
        status = station_status(t)
        lines = lines_near(c["lon"], c["lat"]) if status == "open" and kind == "metro" else set()
        if line_of(t):
            lines.add(line_of(t))
        stations.append({"name": name, "lat": round(c["lat"], 5), "lng": round(c["lon"], 5), "kind": kind,
                         "status": status, "lines": sorted(lines)})
    # one entry per station and status: OSM keeps separate nodes for platforms, entrances and interchanges
    merged = []
    for st in sorted(stations, key=lambda x: (x["status"] != "open", -len(x["lines"]))):
        twin = next((m for m in merged if m["name"].lower() == st["name"].lower() and m["kind"] == st["kind"] and m["status"] == st["status"]
                     and abs(m["lat"] - st["lat"]) < 0.004 and abs(m["lng"] - st["lng"]) < 0.004), None)
        if twin:
            twin["lines"] = sorted(set(twin["lines"]) | set(st["lines"]))
        else:
            merged.append(st)
    opened = [m for m in merged if m["status"] == "open"]
    merged = [m for m in merged if m["status"] == "open" or not any(
        o["name"].lower() == m["name"].lower() and abs(o["lat"] - m["lat"]) < 0.006 and abs(o["lng"] - m["lng"]) < 0.006 for o in opened)]
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "transit.json").write_text(json.dumps(merged, indent=0))
    from collections import Counter
    print("transit", Counter((m["kind"], m["status"]) for m in merged), Counter(l for m in merged for l in m["lines"]))


# ---------- boundaries: GBA city corporations and taluks ----------
def simplify(ring, tol=0.0003):
    """Douglas-Peucker in degrees (0.0003 is about 30 m): small enough for a map outline."""
    if len(ring) < 5:
        return ring

    def dp(pts):
        if len(pts) < 3:
            return pts
        (x1, y1), (x2, y2) = pts[0], pts[-1]
        dx, dy = x2 - x1, y2 - y1
        norm = (dx * dx + dy * dy) ** 0.5 or 1e-12
        far, idx = 0.0, 0
        for i in range(1, len(pts) - 1):
            d = abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / norm
            if d > far:
                far, idx = d, i
        if far <= tol:
            return [pts[0], pts[-1]]
        return dp(pts[: idx + 1])[:-1] + dp(pts[idx:])

    # a closed ring starts and ends on the same point, so split it at the point farthest from the start
    x0, y0 = ring[0]
    far = max(range(len(ring)), key=lambda i: (ring[i][0] - x0) ** 2 + (ring[i][1] - y0) ** 2)
    out = dp(list(ring[: far + 1]))[:-1] + dp(list(ring[far:]))
    if out[0] != out[-1]:
        out.append(out[0])
    return [[round(x, 5), round(y, 5)] for x, y in out]


def fetch_boundaries():
    s, w, n, e = BBOX
    bb = f"({s},{w},{n},{e})"
    data = overpass(f"""[out:json][timeout:240];
(
  relation["boundary"="administrative"]["admin_level"="8"]["name"~"City Corporation"]{bb};
  relation["boundary"="administrative"]["admin_level"="6"]{bb};
);
out geom;
""", "boundaries")
    feats = []
    for el in data["elements"]:
        t = el.get("tags", {})
        rings = [simplify(r) for r in ring_from_relation(el)]
        if not rings:
            continue
        level = int(t.get("admin_level", 0))
        feats.append({"type": "Feature", "properties": {"name": t.get("name:en") or t.get("name"), "kind": "corporation" if level == 8 else "taluk",
                                                        "state": t.get("is_in:state") or None},
                      "geometry": {"type": "MultiPolygon", "coordinates": [[r] for r in rings]}})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "boundaries.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    print("boundaries", [(f["properties"]["kind"], f["properties"]["name"]) for f in feats])


if __name__ == "__main__":
    if "--shapes" in sys.argv or "shapes" in sys.argv:
        main()
    fetch_pois()
    fetch_transit()
    fetch_boundaries()
