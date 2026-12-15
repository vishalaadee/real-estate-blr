"""Order the projects from the list crawl so the project-page crawl fetches the most useful ones first.

usage: python select_projects.py <city> [max]   -> out/<city>/mb_pick.json (project ids, most useful first)

The list pages carry no map position, so every society on the map needs its own project page. A city like
Bengaluru has close to 30,000 projects; at a polite pace that is hours of crawling. This puts first:
  1. new launches and projects under construction (what buyers ask about, and what RERA covers),
  2. RERA-registered projects,
  3. societies finished since 2016,
  4. large societies (100+ homes),
  5. everything else, bigger first.
mb_crawl.py projects <city> then crawls in this order and can be stopped and resumed at any time.
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).parent
CITIES = json.loads((ROOT.parent / "data" / "cities.json").read_text())


def year(p):
    for k in ("possession_date", "possession", "launch_date"):
        v = str(p.get(k) or "")[:4]
        if v.isdigit():
            return int(v)
    return None


def tier(p):
    if p.get("card_status") in ("Under Construction", "New Launch"):
        return 0
    if p.get("rera_ids") or p.get("rera_listed"):
        return 1
    if (year(p) or 0) >= 2016:
        return 2
    if (p.get("units") or 0) >= 100:
        return 3
    return 4


def order(index):
    return sorted(index, key=lambda p: (tier(p), -(p.get("units") or 0), -(p.get("ranking") or 0), str(p["mb_id"])))


def main(city, limit=None):
    out = ROOT / "out" / city
    index = json.loads((out / "mb_index.json").read_text())
    picked = order(index)[: limit or None]
    (out / "mb_pick.json").write_text(json.dumps([p["mb_id"] for p in picked]))
    from collections import Counter
    print(f"{len(picked)} of {len(index)} projects picked;", dict(sorted(Counter(tier(p) for p in picked).items())))


if __name__ == "__main__":
    city = next((a for a in sys.argv[1:] if a in CITIES), "bangalore")
    n = next((int(a) for a in sys.argv[1:] if a.isdigit()), None)
    main(city, n)
