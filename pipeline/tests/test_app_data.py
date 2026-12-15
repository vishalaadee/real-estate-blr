import json

import app_data


def society(sid, name, locality, **over):
    s = {"id": sid, "name": name, "developer": "Prestige Group", "locality": locality, "lat": 12.9698123, "lng": 77.7500456,
         "status": "Ready To Move", "possession": "2019", "kind": "apartment", "verified": False, "rating": 4.2, "rating_count": 10,
         "sale_count": 5, "rent_count": 0, "score": 6.5, "price_min": 9000000.0, "price_max": None, "towers": 4, "units": 400.0,
         "acres": 8, "amenities": ["Gym", "Swimming Pool"], "amen_facts": {},
         "unit_types": [{"label": "3 BHK 1,600 sq ft", "bhk": 3, "size_sqft": 1600.0, "bedrooms": [], "rooms_complete": False,
                         "confidence": "portal", "source": "https://example.com/p", "page": None, "est_short": 10.2, "est_area": 121}],
         "prices": {"3": {"buy": {"median": 15000000, "min": 14000000, "max": 16000000, "n": 3},
                          "rent_est": {"value": 37500, "basis": "price × city rental yield (3.0%)"},
                          "flags": {"buy_range": "some listings are far from the others"}}},
         "nearby": {"metro": {"m": 850.0, "name": "Whitefield (Kadugodi)", "n": 1}, "park": {"m": 420.0, "name": None, "n": 2}},
         "url": "https://example.com/p", "shape": "generated"}
    s.update(over)
    return s


def doc(*societies):
    return {"city": {"id": "bangalore", "name": "Bengaluru", "center": [77.62, 12.96], "zoom": 10.9},
            "price_model": {"pairs": 10, "city_yield": 0.03, "log_price_rent_correlation": 0.9, "bhk_yield": {}, "locality_yield": {}},
            "room_model": None, "counts": {"on_map": len(societies)}, "sources": ["Magicbricks project pages"], "societies": list(societies)}


def test_index_row_is_compact_and_complete_for_filters():
    a = society("s1", "Prestige Lakeside Habitat", "Varthur")
    index, shards = app_data.build(doc(a), {"s1": {"reviews": [{"text": "Good"}], "description": "Lake views"}})
    row = index["s"][0]
    d = index["dict"]
    assert row["i"] == "s1" and row["n"] == "Prestige Lakeside Habitat"
    assert (row["y"], row["x"]) == (12.96981, 77.75005)
    assert d["loc"][row["l"]] == "Varthur" and d["dev"][row["d"]] == "Prestige Group"
    assert d["kind"][row["k"]] == "apartment" and d["status"][row["st"]] == "Ready To Move"
    assert sorted(d["amen"][j] for j in row["a"]) == ["Gym", "Swimming Pool"]
    assert row["u"] == [{"b": 3, "s": 1600, "es": 10.2, "ea": 121}]
    # buy median, rent median, buy estimate, rent estimate, flag bits (buy_range = 4)
    assert row["pr"] == {"3": [15000000, None, None, 37500, 4]}
    assert row["nb"] == [420, 850, None, None, None, None]
    assert row["un"] == 400 and isinstance(row["un"], int)
    assert row["pm"] == [9000000, None]
    assert "url" not in row and "rent_count" not in row  # links live in the detail file; zeros are left out
    assert index["room_model_n"] == 0 and index["shards"] == 1
    full = shards[row["h"]]["s1"]
    assert full["url"] == "https://example.com/p" and full["reviews"] == [{"text": "Good"}] and "shape" not in full


def test_shards_group_neighbours_and_stay_small():
    socs = [society(f"s{i}", f"Society {i}", "Whitefield" if i % 2 else "Hebbal") for i in range(90)]
    index, shards = app_data.build(doc(*socs), per_shard=40)
    assert index["shards"] == len(shards) == 3
    assert all(len(sh) <= 40 for sh in shards)
    by = {r["i"]: r["h"] for r in index["s"]}
    hebbal = {by[f"s{i}"] for i in range(0, 90, 2)}
    assert hebbal == {0, 1}  # 45 Hebbal societies fill shard 0 and start shard 1, never mixed into shard 2
    assert sum(len(sh) for sh in shards) == 90


def test_write_removes_stale_shards_and_lists_built_cities(tmp_path):
    socs = [society(f"s{i}", f"Society {i}", "Whitefield") for i in range(85)]
    app_data.write(tmp_path, doc(*socs))
    assert len(list((tmp_path / "app" / "bangalore").glob("*.json"))) == 3
    app_data.write(tmp_path, doc(*socs[:10]))
    assert len(list((tmp_path / "app" / "bangalore").glob("*.json"))) == 1
    cities = app_data.write_cities(tmp_path, {"bangalore": {"name": "Bengaluru"}, "mumbai": {"name": "Mumbai"}})
    assert cities == {"bangalore": {"name": "Bengaluru", "societies": 10}}
    assert json.loads((tmp_path / "cities.json").read_text()) == cities
