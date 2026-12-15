// Areas: Bengaluru by zone and locality (projects, typical prices and rents, metro access), and the metro and
// rail stations that are coming. Numbers are medians of live listing medians, never our estimates.
import { esc, plural } from './dom.js';
import { ZONES, distKm, formatINR } from './filters.js';
import { LINE_COLORS, RAIL_COLOR, lineInfo } from './transit.js';

const median = (v) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const MIN_N = 3; // fewer societies with real listings than this: show no median

function listing(s, bhk, mode) {
  const p = s.prices?.[bhk];
  return p && !p.flags?.[mode] ? p[mode]?.median ?? null : null;
}

function summarise(list) {
  const flats = list.filter((s) => s.kind === 'apartment' || s.kind === 'builder floor'); // villas would skew BHK prices
  const pick = (bhk, mode) => flats.map((s) => listing(s, bhk, mode)).filter((v) => v != null);
  const b2 = pick(2, 'buy'), b3 = pick(3, 'buy'), r2 = pick(2, 'rent');
  const zones = new Map();
  for (const s of list) if (s.zone) zones.set(s.zone, (zones.get(s.zone) || 0) + 1);
  return {
    n: list.length,
    zone: [...zones].sort((a, b) => b[1] - a[1])[0]?.[0] || null,
    inGba: list.filter((s) => s.gba).length,
    uc: list.filter((s) => /under|launch/i.test(s.status || '')).length,
    rera: list.filter((s) => s.rera_n || s.rera_ids?.length).length,
    buy2: b2.length >= MIN_N ? median(b2) : null, buy3: b3.length >= MIN_N ? median(b3) : null, rent2: r2.length >= MIN_N ? median(r2) : null,
    metro: list.length ? list.filter((s) => (s.metro?.m ?? Infinity) <= 1500).length / list.length : 0,
    soon: list.length ? list.filter((s) => (s.metro_soon?.m ?? Infinity) <= 1500).length / list.length : 0,
  };
}

export function areaStats(societies) {
  const byZone = new Map(ZONES.map((z) => [z, []])), byLoc = new Map();
  for (const s of societies) {
    if (s.zone && byZone.has(s.zone)) byZone.get(s.zone).push(s);
    if (s.locality) { if (!byLoc.has(s.locality)) byLoc.set(s.locality, []); byLoc.get(s.locality).push(s); }
  }
  return {
    zones: ZONES.map((z) => ({ name: z, ...summarise(byZone.get(z)) })).filter((z) => z.n),
    localities: [...byLoc].map(([name, list]) => ({ name, ...summarise(list) })),
  };
}

export const LOC_SORTS = [['n', 'Most projects'], ['buy2', 'Cheapest 2 BHK'], ['buy2-desc', 'Priciest 2 BHK'], ['rent2', 'Cheapest 2 BHK rent'],
  ['metro', 'Most near a metro'], ['soon', 'Most near a coming metro'], ['uc', 'Most under construction'], ['name', 'Name']];

export function sortLocalities(list, by) {
  const nul = (v, dir = 1) => (v == null ? Infinity : v * dir);
  const cmp = {
    n: (a, b) => b.n - a.n,
    buy2: (a, b) => nul(a.buy2) - nul(b.buy2) || b.n - a.n,
    'buy2-desc': (a, b) => nul(a.buy2, -1) - nul(b.buy2, -1) || b.n - a.n,
    rent2: (a, b) => nul(a.rent2) - nul(b.rent2) || b.n - a.n,
    metro: (a, b) => b.metro - a.metro || b.n - a.n,
    soon: (a, b) => b.soon - a.soon || b.n - a.n,
    uc: (a, b) => b.uc - a.uc || b.n - a.n,
    name: (a, b) => a.name.localeCompare(b.name),
  }[by] || ((a, b) => b.n - a.n);
  return [...list].sort(cmp);
}

const pct = (x) => `${Math.round(x * 100)}%`;
const money = (v, rent) => (v == null ? '<span class="fine">–</span>' : `${formatINR(v)}${rent ? '<small class="per">/mo</small>' : ''}`);

export function zoneCardsHtml(zones) {
  return zones.map((z) => `<button class="zcard" data-act="zone" data-z="${esc(z.name)}">
      <span class="zc-h"><b>${esc(z.name)}</b><small>${plural(z.n, 'project')}</small></span>
      <span class="zc-p"><span><small>2 BHK</small>${money(z.buy2)}</span><span><small>3 BHK</small>${money(z.buy3)}</span><span><small>2 BHK rent</small>${money(z.rent2, true)}</span></span>
      <span class="zc-f">${z.uc ? `${z.uc.toLocaleString('en-IN')} under construction · ` : ''}${z.rera.toLocaleString('en-IN')} with RERA no. · ${pct(z.metro)} near a metro${z.n - z.inGba ? ` · ${(z.n - z.inGba).toLocaleString('en-IN')} outside GBA` : ''}</span>
    </button>`).join('');
}

export function localityRowsHtml(list) {
  return list.map((l) => `<tr data-act="loc" data-l="${esc(l.name)}" tabindex="0">
      <th scope="row"><span class="ln-name">${esc(l.name)}</span><small>${[l.zone, plural(l.n, 'project'), l.metro >= 0.5 ? `metro ${pct(l.metro)}` : '', l.soon >= 0.3 ? `coming metro ${pct(l.soon)}` : ''].filter(Boolean).map(esc).join(' · ')}</small></th>
      <td>${money(l.buy2)}</td><td>${money(l.buy3)}</td><td>${money(l.rent2, true)}</td></tr>`).join('');
}

// Stations under construction, grouped by line and stretch, each with the number of projects within 1.5 km.
export function comingStations(stations, societies) {
  const groups = new Map();
  for (const t of stations) {
    if (t.status !== 'construction') continue;
    const key = lineInfo(t);
    if (!groups.has(key)) groups.set(key, { label: key, color: t.kind === 'suburban' ? RAIL_COLOR : LINE_COLORS[t.lines[0]] || RAIL_COLOR, stations: [] });
    const n = societies.reduce((k, s) => k + (Math.abs(s.lat - t.lat) < 0.02 && distKm(t.lat, t.lng, s.lat, s.lng) <= 1.5 ? 1 : 0), 0);
    groups.get(key).stations.push({ ...t, n });
  }
  for (const g of groups.values()) g.stations.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return [...groups.values()].sort((a, b) => b.stations.length - a.stations.length);
}

export function stationsHtml(groups) {
  return groups.map((g, gi) => `<div class="st-group"><p class="st-line"><i class="ln soon" style="--c:${g.color}"></i>${esc(g.label)}</p>
      <div class="chips">${g.stations.map((t, i) => `<button class="chip" data-act="station" data-g="${gi}" data-i="${i}">${esc(t.name)} <small>${t.n}</small></button>`).join('')}</div></div>`).join('');
}
