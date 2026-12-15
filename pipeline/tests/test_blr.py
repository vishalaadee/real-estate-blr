"""Bengaluru additions: zones and local bodies, RERA numbers and dates, stations, generic map points, crawl order."""
import json

import app_data
import build_city
import osm_fetch
import select_projects
import zones


def square(cx, cy, r=0.05):
    return [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r], [cx - r, cy - r]]


def boundaries(tmp_path):
    feats = [
        {"type": "Feature", "properties": {"name": "Bengaluru East City Corporation", "kind": "corporation"},
         "geometry": {"type": "MultiPolygon", "coordinates": [[square(77.70, 12.97)]]}},
        {"type": "Feature", "properties": {"name": "Bangalore East", "kind": "taluk"},
         "geometry": {"type": "MultiPolygon", "coordinates": [[square(77.72, 12.97, 0.12)]]}},
        {"type": "Feature", "properties": {"name": "Hosur", "kind": "taluk"},
         "geometry": {"type": "MultiPolygon", "coordinates": [[square(77.83, 12.74, 0.06)]]}},
    ]
    f = tmp_path / "boundaries.geojson"
    f.write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    return f


def test_zone_is_the_corporation_inside_gba_and_the_direction_outside(tmp_path):
    z = zones.Zoner("bangalore", (77.5946, 12.9716), path=boundaries(tmp_path))
    inside = z(77.70, 12.97)
    assert inside == {"zone": "East", "gba": "Bengaluru East City Corporation", "taluk": "Bangalore East", "state": "Karnataka"}
    outskirts = z(77.80, 12.97)  # east of the corporation, still in the taluk
    assert outskirts["zone"] == "East" and outskirts["gba"] is None and outskirts["taluk"] == "Bangalore East"
    hosur = z(77.83, 12.74)
    assert hosur["zone"] == "South" and hosur["state"] == "Tamil Nadu"
    assert z(77.59, 13.25)["zone"] == "North" and z(77.40, 12.95)["zone"] == "West"


def test_corporation_zone_names():
    assert zones.corporation_zone("Bengaluru Central City Corporation") == "Central"
    assert zones.corporation_zone("Bengaluru North City Corporation") == "North"
    assert zones.corporation_zone("Somewhere else") is None


def test_rera_numbers_split_and_cleaned():
    p = {"rera_ids": ["PRM/KA/RERA/1251/309/PR/160124/006550"],
         "rera_id": "PRM/KA/RERA/1251/309/PR/160124/006550 / PRM/KA/RERA/1251/309/PR/171014/000161"}
    assert build_city.rera_ids(p) == ["PRM/KA/RERA/1251/309/PR/160124/006550", "PRM/KA/RERA/1251/309/PR/171014/000161"]
    assert build_city.rera_ids({"rera_id": "Applied"}) == [] and build_city.rera_ids({"rera_id": "NA"}) == []
    assert build_city.rera_ids({"rera_id": "TN/29/Building/0013/2021"}) == ["TN/29/BUILDING/0013/2021"]


def test_rera_dates_read_either_date_order_by_serial():
    ids = ["PRM/KA/RERA/1251/309/PR/171014/000161",  # only YYMMDD works: 2017-10-14
           "PRM/KA/RERA/1251/309/PR/280922/005282",  # only DDMMYY works: 2022-09-28
           "PRM/KA/RERA/1251/309/PR/271123/006444",  # 2023-11-27
           "PRM/KA/RERA/1251/310/PR/181122/005481"]  # both work; serial 5481 sits between Sep 2022 and Nov 2023
    d = build_city.rera_dates(ids)
    assert d[ids[0]] == "2017-10-14" and d[ids[1]] == "2022-09-28" and d[ids[3]] == "2022-11-18"


def test_status_normalised():
    assert build_city.norm_status({"status": "Ongoing"}) == "Under Construction"
    assert build_city.norm_status({"card_status": "New Launch"}) == "New Launch"
    assert build_city.norm_status({"status": "Ready to Move"}) == "Ready To Move"


def test_generic_points_move_to_the_locality_or_drop():
    city = (77.57754, 12.962896)
    mk = lambda name, loc, lng, lat: {"name": name, "locality": loc, "lng": lng, "lat": lat}
    ps = [mk(f"W{i}", "Whitefield", 77.74 + i * 0.003, 12.97 + i * 0.002) for i in range(4)]
    ps += [mk("A", "Whitefield", *city), mk("B", "Devanahalli", *city), mk("C", "Anekal", *city), mk("D", "Nowhere", *city)]
    out, moved, dropped = build_city.fix_generic_points(ps, core=(77.5946, 12.9716))
    a = next(p for p in out if p["name"] == "A")
    assert a["approx"] and 77.74 <= a["lng"] <= 77.75
    assert moved == 1 and dropped == 3 and len(out) == 5
    area = (77.71506, 13.24033)  # an area's point, far from the centre: kept, marked approximate
    ps = [mk(n, loc, *area) for n, loc in (("E", "Devanahalli"), ("F", "Bagalur"), ("G", "Airport Road"), ("H", "Devanahalli"))]
    out, moved, dropped = build_city.fix_generic_points(ps, core=(77.5946, 12.9716))
    assert len(out) == 4 and all(p["approx"] for p in out) and dropped == 0


def test_nearest_station():
    st = [{"name": "Indiranagar", "lines": ["Purple"], "lat": 12.9784, "lng": 77.6386, "status": "open"},
          {"name": "Far", "lines": ["Green"], "lat": 13.2, "lng": 77.3, "status": "open"}]
    n = build_city.nearest_station(st, (77.6400, 12.9790))
    assert n["name"] == "Indiranagar" and n["m"] < 200 and n["lines"] == ["Purple"]
    assert build_city.nearest_station(st, (77.9, 12.5)) is None


def test_station_helpers():
    assert osm_fetch.clean_station("Agara Lake (u/c)") == "Agara Lake"
    assert osm_fetch.clean_station("Nagawara (Proposed)") == "Nagawara"
    assert osm_fetch.line_of({"colour": "#FF49A7"}) == "Pink" and osm_fetch.line_of({"line": "blue"}) == "Blue"
    assert osm_fetch.station_status({"railway": "construction", "construction": "station"}) == "construction"
    assert osm_fetch.station_status({"railway": "station"}) == "open"


def test_simplify_keeps_a_closed_ring():
    import math
    ring = [[77.6 + 0.1 * math.cos(a / 50 * 2 * math.pi), 12.9 + 0.1 * math.sin(a / 50 * 2 * math.pi)] for a in range(50)]
    ring.append(ring[0])
    out = osm_fetch.simplify(ring)
    assert out[0] == out[-1] and 8 <= len(out) <= 51


def test_crawl_order_puts_new_projects_first():
    idx = [{"mb_id": "1", "card_status": "Ready To Move", "units": 900},
           {"mb_id": "2", "card_status": "Under Construction", "units": 10},
           {"mb_id": "3", "card_status": "Ready To Move", "rera_ids": ["X"]},
           {"mb_id": "4", "card_status": "Ready To Move", "possession_date": "2019-01-01"}]
    assert [p["mb_id"] for p in select_projects.order(idx)] == ["2", "3", "4", "1"]


def test_app_index_carries_zone_rera_and_stations():
    s = {"id": "s1", "name": "A", "lat": 12.97, "lng": 77.7, "kind": "apartment", "zone": "East", "gba": "Bengaluru East City Corporation",
         "taluk": "Bangalore East", "state": "Karnataka", "rera_ids": ["PRM/KA/RERA/1251/309/PR/160124/006550"], "rera_date": "2024-01-16",
         "possession_date": "2027-12", "metro": {"name": "Indiranagar", "lines": ["Purple"], "m": 800, "status": "open"},
         "unit_types": [{"bhk": 2, "size_sqft": 1200}, {"bhk": 2, "size_sqft": 1200}]}
    doc = {"city": {"id": "bangalore"}, "societies": [s],
           "transit": [{"name": "Indiranagar", "lines": ["Purple"], "status": "open", "kind": "metro", "lat": 12.97, "lng": 77.64}]}
    index, shards = app_data.build(doc)
    row = index["s"][0]
    assert index["dict"]["zone"][row["z"]] == "East" and row["rx"] == 1 and row["rd"] == 202401 and row["pd"] == 202712
    assert index["dict"]["stations"][row["mo"][0]][0] == "Indiranagar" and row["mo"][1] == 800
    assert len(row["u"]) == 1  # identical units sent once
    assert shards[0]["s1"]["rera_ids"] == s["rera_ids"]
