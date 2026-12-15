#!/bin/bash
# Build Real Estate BLR end to end: every Magicbricks project in Bengaluru, OpenStreetMap places, metro and rail
# stations (open and under construction), GBA city corporation and taluk boundaries, the data files, tests and the
# website. Needs internet (magicbricks.com, maps.mail.ru or overpass-api.de, registry.npmjs.org).
# Safe to re-run: downloads are cached, so it resumes where it stopped.
#   ./build-bangalore.sh              everything
#   ./build-bangalore.sh data         only the data (no npm)
#   ./build-bangalore.sh data 8000    only the 8,000 most useful projects (new and RERA projects first)
set -euo pipefail
cd "$(dirname "$0")"
step() { printf '\n== %s ==\n' "$1"; }

cd pipeline
step "1/7 Magicbricks project list (about 30,000 projects, 20 to 30 minutes)"
python3 mb_crawl.py list bangalore
step "2/7 Crawl order: new launches and projects under construction, then RERA projects, then newer and larger societies"
python3 select_projects.py bangalore ${2:-}
step "3/7 Project pages (hours for the whole city; polite, cached, resumable: stop with Ctrl-C and run again)"
python3 mb_crawl.py projects bangalore
step "4/7 OpenStreetMap: nearby places, metro and suburban rail stations, GBA and taluk boundaries"
python3 osm_fetch.py bangalore
step "5/7 Build the data files"
python3 build_city.py bangalore
if python3 -c "import pytest" 2>/dev/null; then python3 -m pytest -q; else echo "(pytest not installed, skipping pipeline tests: pip install pytest)"; fi
[ "${1:-}" = "data" ] && { echo "Data built in web/public/data. Run: cd web && npm install && npm run dev"; exit 0; }

cd ../web
step "6/7 Install and test the website"
npm install
npx vitest run --root .. cli web/src
step "7/7 Build the website"
npm run build
printf '\nDone. See it with:  cd web && npm run preview   (or npm run dev)\nPushing to main deploys it to GitHub Pages (.github/workflows/pages.yml).\n'
