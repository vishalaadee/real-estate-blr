"""Polite, cached, resumable Magicbricks crawler.

usage: python mb_crawl.py list <city>      # all list pages -> out/<city>/mb_index.json
       python mb_crawl.py projects <city>  # every project page -> out/<city>/mb_projects.json
<city> is a key in data/cities.json (default bangalore).
"""
import gzip
import hashlib
import json
import os
import pathlib
import sys
import threading
import time
import urllib.error
import urllib.request

import mb_parse

ROOT = pathlib.Path(__file__).parent
CACHE = ROOT / "cache" / "mb"
OUT = ROOT / "out"
CITIES = json.loads((ROOT.parent / "data" / "cities.json").read_text())
CITY = next((a for a in sys.argv[1:] if a in CITIES), "bangalore")
CFG = CITIES[CITY]
LIST_URL = "https://www.magicbricks.com/residential-projects-in-" + CFG["magicbricks"] + "-nprid/page-{}"
OUT = OUT / CITY
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
DELAY = float(os.environ.get("MB_DELAY", 1.0))  # seconds each worker waits after a page
WORKERS = int(os.environ.get("MB_WORKERS", 3))  # pages fetched at the same time; keep it small, the site is shared


def cache_file(url):
    return CACHE / (hashlib.sha1(url.encode()).hexdigest() + ".html.gz")


class Blocked(SystemExit):
    pass


_fails = {"n": 0}
_lock = threading.Lock()
MAX_FAILS = 12  # this many pages in a row that fail or look blocked: stop, do not hammer


def fetch(url, must="SERVER_PRELOADED_STATE_"):
    """The page's HTML, from the cache or the site. A page without `must` in it (a block page, captcha
    or error) is not cached; after MAX_FAILS such pages in a row the crawl stops with Blocked."""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = cache_file(url)
    if f.exists() and f.stat().st_size > 2000:
        return gzip.decompress(f.read_bytes()).decode("utf-8", "ignore")
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            html = urllib.request.urlopen(req, timeout=40).read().decode("utf-8", "ignore")
            time.sleep(DELAY)
            if must and must not in html:
                raise ValueError("page does not look like a Magicbricks page (blocked?)")
            f.write_bytes(gzip.compress(html.encode("utf-8"), 6))
            with _lock:
                _fails["n"] = 0
            return html
        except urllib.error.HTTPError as e:
            if e.code == 404:  # project removed: not a block
                return None
            print("  retry", attempt + 1, url, e, flush=True)
            time.sleep(5 * (attempt + 1))
        except Exception as e:  # network hiccup or odd page: back off and retry
            print("  retry", attempt + 1, url, e, flush=True)
            time.sleep(5 * (attempt + 1))
    with _lock:
        _fails["n"] += 1
        if _fails["n"] >= MAX_FAILS:
            raise Blocked(f"{MAX_FAILS} pages in a row failed or looked blocked (last: {url}). "
                          "Stopping instead of working around it; what is cached so far is kept, re-run later to resume.")
    return None


def crawl_list():
    url = LIST_URL.format(1)
    first = fetch(url)
    if not first:
        raise SystemExit(f"Could not reach {url}. Check the internet connection: magicbricks.com must be reachable.")
    total = mb_parse.parse_total(first)
    if not total:
        cache_file(url).unlink(missing_ok=True)  # do not keep a block page or captcha in the cache
        raise SystemExit("Magicbricks did not return a project list (blocked, a captcha, or the page changed). "
                         "Do not work around a block: try again later, or open the page in a browser to see what it shows.")
    pages = -(-total // 20)
    projects = {}
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:  # same politeness as the project crawl
        for n, html in enumerate(ex.map(lambda n: fetch(LIST_URL.format(n), must='"totalCount"'), range(1, pages + 1)), 1):
            for c in mb_parse.parse_list_page(html or ""):
                projects.setdefault(c["psmid"], mb_parse.card_to_project(c))
            if n % 50 == 0 or n == pages:
                print(f"list {n}/{pages}: {len(projects)} projects", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "mb_index.json").write_text(json.dumps(list(projects.values()), indent=0))
    print("total reported", total, "collected", len(projects))


def crawl_projects():
    f = OUT / "mb_index.json"
    if not f.exists() and f.with_name("mb_index.json.gz").exists():
        f.write_bytes(gzip.decompress(f.with_name("mb_index.json.gz").read_bytes()))
    index = json.loads(f.read_text())
    pick = OUT / "mb_pick.json"  # optional: only these project ids (see select_projects.py)
    if pick.exists():
        rank = {mb_id: i for i, mb_id in enumerate(json.loads(pick.read_text()))}
        index = sorted((p for p in index if p["mb_id"] in rank), key=lambda p: rank[p["mb_id"]])  # most useful first
        print(f"{len(index)} projects picked in {pick.name}", flush=True)
    from concurrent.futures import ThreadPoolExecutor

    def one(p):
        html = fetch(p["url"])
        try:
            detail = mb_parse.parse_project_page(html) if html else {}
        except Exception as e:
            print("  parse failed", p["url"], e, flush=True)
            detail = {}
        return {**p, **{k: v for k, v in detail.items() if v not in (None, [], "")}}

    out = []
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        for i, merged in enumerate(ex.map(one, index), 1):
            out.append(merged)
            if i % 100 == 0 or i == len(index):
                print(f"project {i}/{len(index)}", flush=True)
                (OUT / "mb_projects.json").write_text(json.dumps(out, indent=0))


if __name__ == "__main__":
    {"list": crawl_list, "projects": crawl_projects}[sys.argv[1]]()
