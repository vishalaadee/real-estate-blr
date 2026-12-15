# Real Estate BLR

**Every housing project in Bengaluru on one map**, for people hunting for a home to buy or rent. For each project: prices and rents from live listings, its RERA registration, the zone and local body it falls under, the nearest open metro and the metro being built near it, what is close by, and a cost calculator for stamp duty, registration, GST and the EMI.

Live site: **https://vishalaadee.github.io/real-estate-blr/** (deployed from `main` by GitHub Actions).

## What it does

- **Filter by zone and locality.** North, East, South, West and Central Bengaluru, one tap away above the list. Inside Greater Bengaluru (GBA) a zone is one of its five city corporations; outside GBA limits a project goes to the zone in its direction and is marked "outskirts", with its taluk (Anekal, Hosakote, Devanahalli...). Then pick localities within those zones.
- **RERA.** Each project shows the K-RERA registration numbers on its listing (all phases), when each was registered, and a link to verify on rera.karnataka.gov.in. Filter to projects that show a number.
- **Metro now and metro coming.** The nearest open station (Purple, Green, Yellow, Pink) and the nearest station under construction (Pink underground, Blue line on the Outer Ring Road and to the airport, suburban rail), with the official opening targets. Filter by either distance.
- **Possession.** Under-construction projects show the promised possession month; filter "ready, or possession by 2027".
- **Areas page.** Zone cards and a sortable locality table: projects, median 2 and 3 BHK prices and 2 BHK rent from live listings, share near a metro, under construction. Every station being built, with how many projects are within 1.5 km; tap one to see homes around it.
- **Buyer's guide.** What to check on K-RERA, e-Khata (e-Aasthi inside GBA, E-Swathu outside), stamp duty slabs, cess and surcharge, the 2% registration fee, GST, TDS under the Income-tax Act 2025, home loan rates and the metro timelines, each linked to its source. A total-cost calculator and an EMI calculator; "Total cost to buy" on any project opens them with its price.
- **Compare.** Star projects, then compare them side by side: prices and rents per BHK, builder price per sq ft, possession, RERA, metro now and coming, local body, ratings, size.
- Everything from Flat Finder, the project this is built on: buy or rent, budget, BHK, home size, the smallest bedroom you can live with, amenities, parks, schools and hospitals nearby, distance to your office (Manyata, ORR, ITPB, Electronic City...), resident ratings, saved lists you can share, CSV downloads, and a light, fast map.

## Where the data comes from

| Data | Source | Notes |
| --- | --- | --- |
| Projects, prices, rents, ratings, photos, RERA numbers on listings, possession dates | Magicbricks list and project pages | ~29,000 Bengaluru projects listed; project pages crawled newest first (see below) |
| Zones (GBA city corporations) and taluks | OpenStreetMap boundaries | the five corporations total about 720 sq km |
| Metro and suburban rail stations, open and under construction | OpenStreetMap (route relations and station tags) | lines from the route stop positions |
| Parks, schools, hospitals, malls | OpenStreetMap | |
| Rules, fees, timelines in the guide | linked news and official pages | checked December 2026 |

RERA numbers are as the listing shows them; the K-RERA site is the record and is linked on every project. Map positions that the portal gives only at locality level are marked approximate. Projects the portal places on a generic city point are moved to their locality's centre or left out.

## Build the data

The pipeline is plain Python 3.9+, no dependencies. It needs internet access to magicbricks.com and an Overpass server (maps.mail.ru or overpass-api.de). One command does everything and resumes where it stopped:

```bash
./build-bangalore.sh              # data, tests and the website
./build-bangalore.sh data         # data only
./build-bangalore.sh data 8000    # data, crawling only the 8,000 most useful project pages
```

Step by step:

```bash
cd pipeline
python3 mb_crawl.py list bangalore         # every list page: ~29,000 projects, 20 to 30 minutes
python3 select_projects.py bangalore       # crawl order: new launches and under construction, RERA, newer, larger
python3 mb_crawl.py projects bangalore     # project pages (map position, prices, listings); polite, cached, resumable
python3 osm_fetch.py bangalore             # places, metro and rail stations, GBA and taluk boundaries
python3 build_city.py bangalore            # writes web/public/data/
```

The project crawl is the long part (a page every second or two per worker, hours for the whole city). Stop it any time with Ctrl-C and build with what it has; run it again to continue. `MB_WORKERS` and `MB_DELAY` change its pace; keep it gentle. The repository keeps the last crawl's results gzipped (`pipeline/out/bangalore/mb_index.json.gz`, `mb_projects.json.gz`), so `python3 build_city.py bangalore` works on a fresh clone without crawling.

## Run and test

```bash
cd web && npm install && npm run dev       # http://localhost:5173/
npm run build                              # static site in web/dist
cd pipeline && python3 -m pytest -q        # pipeline tests
cd web && npx vitest run --root .. cli web/src   # website, CLI and data tests
```

`web/src/data.test.js` checks that the compact files the website loads filter exactly like the full data. Pushing to `main` runs all tests and deploys `web/dist` to GitHub Pages (`.github/workflows/pages.yml`; in the repository settings, Pages must use "GitHub Actions" as its source).

Links: `?open=<project id>` opens a project, `?list=<id,id>` opens a shared list. Press `/` to search; typing "east blr" offers the East zone.

## Files

| File | Used by |
| --- | --- |
| `web/public/data/app/bangalore.json` | the website: one compact row per project, plus the station list |
| `web/public/data/app/bangalore/<n>.json` | the website: full records of ~40 neighbouring projects, loaded when one is opened |
| `web/public/data/app/bangalore-zones.json` | the website: GBA city corporation outlines for the map |
| `web/public/data/bangalore.json`, `-details.json` | the CLI and the MCP connector |
| `web/public/data/bangalore-societies.csv`, `-units.csv` | downloads: one row per project (zone, local body, RERA numbers, metro, prices) and per unit type |

## Use it from Claude or a terminal

`web/functions/mcp.js` is an MCP server (Streamable HTTP) for Cloudflare Pages Functions: deploy `web/` to Cloudflare Pages (`npx wrangler pages deploy dist`) and add `https://<your-site>/mcp` as a custom connector in Claude. Its search takes zones, RERA, metro and possession filters too, and `breakdown` can group by zone. GitHub Pages serves the website only.

```bash
npx github:vishalaadee/real-estate-blr --bhk 2,3 --max-rent 45k --amenity pool
```

`skills/flat-finder/SKILL.md` is a Claude Code skill for building and checking the data.

## What the colours mean

Orange fits your filters; amber "likely" and yellow "probably" appear only with a bedroom-size filter (rooms partly read, or estimated from the home's size); white with a grey ring is "not checked yet"; small grey dots do not fit. On the map, coloured dots are open metro stations (line colours), rings are stations under construction, and the blue outlines are the GBA city corporations.

## Buy or rent prices

Per BHK: medians, ranges and counts of live Magicbricks listings. Where a project has no listings, a marked estimate ("~") with the working: rent from price (or price from rent) using the rental yield measured on projects that have both, or unit size × the project's price per sq ft. Listing prices that look like typos are marked ⚠ and not used for filtering. Area medians use only real listings of flats, and only when at least 3 projects have them.

## Credits

Built on [Flat Finder](https://github.com/kairothq/flat-finder) (MIT). Data: Magicbricks (listings), OpenStreetMap contributors (ODbL: places, stations, boundaries), OpenFreeMap (street map). Not legal, tax or investment advice: verify RERA, title and approvals before you pay.
