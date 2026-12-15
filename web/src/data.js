// Loads the small app files written by pipeline/app_data.py and turns each compact row back into the
// society shape filters.js expects. Full records (links, sources, reviews, photos) come per locality group
// from app/<city>/<n>.json, only when someone opens a society.

const FLAG_KEYS = [['buy', 1], ['rent', 2], ['buy_range', 4], ['rent_range', 8]];

function unitFrom(c) {
  const u = { bhk: c.b ?? null, bedrooms: c.bd || [], rooms_complete: !!c.c };
  if (c.s != null) u.size_sqft = c.s;
  if (c.ss != null) u.super_sqft = c.ss;
  if (c.cs != null) u.carpet_sqft = c.cs;
  if (c.sr) u.size_range = c.sr;
  if (c.es != null) u.est_short = c.es;
  if (c.ea != null) u.est_area = c.ea;
  if (c.ai) u.ai = c.ai;
  return u;
}

function pricesFrom(pr) {
  const out = {};
  for (const [bhk, [buy, rent, buyEst, rentEst, bits]] of Object.entries(pr || {})) {
    const p = {};
    if (buy != null) p.buy = { median: buy };
    if (rent != null) p.rent = { median: rent };
    if (buyEst != null) p.buy_est = { value: buyEst };
    if (rentEst != null) p.rent_est = { value: rentEst };
    if (bits) p.flags = Object.fromEntries(FLAG_KEYS.filter(([, b]) => bits & b).map(([k]) => [k, true]));
    out[bhk] = p;
  }
  return out;
}

function nearbyFrom(nb, keys) {
  const out = {};
  (nb || []).forEach((m, i) => { if (m != null) out[keys[i]] = { m }; });
  return out;
}

// a station reference [index into dict.stations, metres] -> { name, lines, status, m }
function stationFrom(ref, stations) {
  const t = ref && stations?.[ref[0]];
  return t ? { name: t[0], lines: t[1] ? t[1].split(',') : [], status: t[2], kind: t[3], m: ref[1] } : null;
}

// 202311 -> "2023-11"
const ym = (v) => (v ? `${String(v).slice(0, 4)}-${String(v).slice(4, 6)}` : null);

export function stationsOf(index) {
  return (index.dict.stations || []).map(([name, lines, status, kind, lat, lng]) => ({ name, lines: lines ? lines.split(',') : [], status, kind, lat, lng }));
}

export function hydrate(index) {
  const D = index.dict;
  return index.s.map((c) => ({
    id: c.i,
    name: c.n,
    developer: c.d != null ? D.dev[c.d] : null,
    locality: c.l != null ? D.loc[c.l] : null,
    lat: c.y,
    lng: c.x,
    kind: D.kind[c.k],
    status: c.st != null ? D.status[c.st] : null,
    possession: c.p ?? null,
    verified: !!c.v,
    approx: !!c.ax,
    ai_read: !!c.ai,
    rating: c.r ?? null,
    rating_count: c.rc ?? 0,
    sale_count: c.sc ?? 0,
    rent_count: c.rn ?? 0,
    score: c.sco ?? null,
    towers: c.tw ?? null,
    units: c.un ?? null,
    acres: c.ac ?? null,
    price_min: c.pm?.[0] ?? null,
    price_max: c.pm?.[1] ?? null,
    amenities: (c.a || []).map((j) => D.amen[j]),
    amen_facts: c.af || {},
    unit_types: (c.u || []).map(unitFrom),
    prices: pricesFrom(c.pr),
    nearby: nearbyFrom(c.nb, D.near),
    zone: c.z != null ? D.zone[c.z] : null,
    gba: c.g != null ? D.gba[c.g] : null,
    taluk: c.t != null ? D.taluk[c.t] : null,
    state: c.sx || 'Karnataka',
    rera_ids: [], // the numbers come with the full record (loadFull); the list knows how many
    rera_n: c.rx || 0,
    rera_date: ym(c.rd),
    possession_date: ym(c.pd),
    psf_range: c.ps ?? null,
    metro: stationFrom(c.mo, D.stations),
    metro_soon: stationFrom(c.ms, D.stations),
    rail_soon: stationFrom(c.rs, D.stations),
    shard: c.h,
  }));
}

export async function loadCities() {
  const r = await fetch('data/cities.json');
  if (!r.ok) throw new Error(`cities.json: HTTP ${r.status}`);
  return r.json();
}

export async function loadCity(id) {
  const r = await fetch(`data/app/${id}.json`);
  if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
  const index = await r.json();
  return { meta: index, societies: hydrate(index) };
}

// Full records, cached per file. A failed request is not cached, so "try again" works.
const shards = new Map();
export function loadFull(cityId, s) {
  const key = `${cityId}/${s.shard}`;
  if (!shards.has(key)) {
    const p = fetch(`data/app/${key}.json`).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    p.catch(() => shards.delete(key));
    shards.set(key, p);
  }
  return shards.get(key).then((all) => all[s.id] || null);
}
