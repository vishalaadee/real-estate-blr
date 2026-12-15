"""Which part of the city a point is in, and which local body governs it.

Inside Greater Bengaluru (GBA) the zone is the city corporation the point falls in: North, East, South, West or
Central. Outside GBA limits the zone is the direction from the city centre (so Sarjapur is East, Devanahalli North,
Electronic City South) and the point is marked as outside GBA, with its taluk.

Boundaries come from OpenStreetMap (osm_fetch.py writes out/<city>/boundaries.geojson).
"""
import json
import math
import pathlib

from geo import bbox, point_in_ring

ROOT = pathlib.Path(__file__).parent
ZONES = ["North", "East", "South", "West", "Central"]
TAMIL_NADU = {"Hosur", "Denkanikottai", "Shoolagiri", "Krishnagiri"}


def corporation_zone(name):
    """'Bengaluru East City Corporation' -> 'East'."""
    for z in ZONES:
        if f" {z} " in f" {name} ":
            return z
    return None


def direction(center, lng, lat):
    """Compass quarter of a point seen from the centre: North, East, South or West."""
    dx = (lng - center[0]) * math.cos(math.radians(center[1]))
    dy = lat - center[1]
    bearing = (math.degrees(math.atan2(dx, dy)) + 360) % 360
    return ["North", "East", "South", "West"][int(((bearing + 45) % 360) // 90)]


class Zoner:
    def __init__(self, city, center, path=None):
        self.center = center
        path = path or ROOT / "out" / city / "boundaries.geojson"
        self.areas = []
        if pathlib.Path(path).exists():
            for f in json.loads(pathlib.Path(path).read_text())["features"]:
                rings = [poly[0] for poly in f["geometry"]["coordinates"]]
                self.areas.append((f["properties"]["kind"], f["properties"]["name"], [(r, bbox(r)) for r in rings]))

    def _inside(self, kind, lng, lat):
        for k, name, rings in self.areas:
            if k != kind:
                continue
            for ring, (x0, y0, x1, y1) in rings:
                if x0 <= lng <= x1 and y0 <= lat <= y1 and point_in_ring((lng, lat), ring):
                    return name
        return None

    def __call__(self, lng, lat):
        corp = self._inside("corporation", lng, lat)
        taluk = self._inside("taluk", lng, lat)
        if taluk:
            taluk = taluk.replace(" taluku", "").replace(" taluk", "")
        zone = corporation_zone(corp) if corp else direction(self.center, lng, lat)
        return {"zone": zone, "gba": corp, "taluk": taluk,
                "state": "Tamil Nadu" if taluk in TAMIL_NADU else "Karnataka"}
