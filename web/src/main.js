import './style.css';
import { $, copyText, debounce, esc, kmLabel, metres, perFrame, plural, store, toast } from './dom.js';
import { loadCities, loadCity, loadFull, stationsOf } from './data.js';
import { DEFAULT_CRITERIA, NEAR, RANK, ZONES, distKm, formatINR, matchSociety, possessionYear, priceFor } from './filters.js';
import { searchSocieties } from './search.js';
import { STATE_LABEL, bhkList, monthLabel, renderDetail, statusShort, zoneLabel } from './card.js';
import { LOC_SORTS, areaStats, comingStations, localityRowsHtml, sortLocalities, stationsHtml, zoneCardsHtml } from './areas.js';
import { renderGuide, wireGuide } from './guide.js';
import { LINE_COLORS, lineDots } from './transit.js';

// ---------- constants ----------
const params = new URLSearchParams(location.search);
const wide = matchMedia('(min-width: 760px)'); // list and map side by side
const KINDS = [['apartment', 'Apartment'], ['villa', 'Villa'], ['builder floor', 'Builder floor'], ['plot', 'Plot']];
const AMEN = { pool: 'Pool', gym: 'Gym', club: 'Clubhouse', kids: 'Kids play', jogging: 'Jogging track', tennis: 'Tennis', badminton: 'Badminton', squash: 'Squash' };
const NEAR_LABEL = { metro: 'Metro', park: 'Park', school: 'School', hospital: 'Hospital', shopping: 'Mall or supermarket' };
const ROOMS = [[100, '10×10'], [110, '10×11'], [120, '10×12'], [132, '11×12'], [144, '12×12'], [160, '12×13']];
const KMS = [1, 2, 3, 5, 8, 10, 15, 20];
const METRO_KM = [['', 'Any'], ['1', '1 km'], ['2', '2 km'], ['3', '3 km']];
const READY_BY = [['', 'Any'], ['2026', '2026'], ['2027', '2027'], ['2028', '2028'], ['2029', '2029']];
const VIEWS = ['list', 'filters', 'detail', 'saved', 'areas', 'guide'];
const BUY = [2e6, 3e6, 4e6, 5e6, 6e6, 7e6, 8e6, 9e6, 1e7, 1.25e7, 1.5e7, 1.75e7, 2e7, 2.5e7, 3e7, 4e7, 5e7, 7.5e7, 1e8, 1.5e8, 2e8];
const RENT = [1e4, 1.5e4, 2e4, 2.5e4, 3e4, 3.5e4, 4e4, 5e4, 6e4, 7.5e4, 1e5, 1.25e5, 1.5e5, 2e5, 3e5, 5e5];
const SIZES = [500, 750, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 4000, 5000];
const SORTS = [['best', 'Best match'], ['price', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['distance', 'Closest to office'],
  ['rating', 'Resident rating'], ['listings', 'Most listings'], ['score', 'Overall score'], ['possession', 'Possession: soonest'], ['rera', 'RERA: newest registration']];
const PAGE = 30;
const SHOWN = ['match', 'likely', 'probable'];
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>';

// ---------- state ----------
const app = {
  cities: {}, cityId: null, meta: null, societies: [], byId: new Map(), states: new Map(), dist: null,
  crit: structuredClone(DEFAULT_CRITERIA), sort: 'best', shown: PAGE, showUnknown: false,
  saved: [], selected: null, view: 'list', mapOpen: false,
  hubs: [], allAmen: [], hasRooms: false, counts: {},
  map: null, mapInit: null,
  stations: [], stats: null, areaSort: 'n', areaZone: '', areaQ: '', areaShown: 40, coming: [], guidePrefill: null, compare: false,
};
let mapModule = null;
function loadMapModule() {
  if (!mapModule) {
    // warm up the connection to the map tiles while the map code downloads (only when a map is wanted)
    const l = Object.assign(document.createElement('link'), { rel: 'preconnect', href: 'https://tiles.openfreemap.org', crossOrigin: '' });
    document.head.append(l);
    mapModule = import('./map.js');
  }
  return mapModule;
}
const cityName = () => app.cities[app.cityId]?.name || '';

// ---------- start ----------
async function boot() {
  wireStatic();
  try { app.cities = await loadCities(); } catch { app.cities = {}; }
  const ids = Object.keys(app.cities);
  if (!ids.length) return listMessage('No city data has been built yet. Run the data pipeline first (see README, "Add a city").');
  const want = params.get('city'), last = store.get('ff-city', null);
  app.cityId = ids.includes(want) ? want : ids.includes(last) ? last : ids[0];
  store.set('ff-city', app.cityId);
  $('city').replaceChildren(...ids.map((id) => new Option(app.cities[id].name, id, false, id === app.cityId)));
  $('city').hidden = ids.length < 2;
  $('city-name').hidden = ids.length >= 2;
  $('city-name').textContent = cityName();
  document.title = `Real Estate ${app.cityId === 'bangalore' ? 'BLR' : cityName()} · every housing project in ${cityName()}`;
  if (wide.matches) loadMapModule().catch(() => {}); // download the map code while the data loads
  await loadData();
}

async function loadData() {
  listMessage(`Loading ${cityName()} societies…`);
  let data;
  try { data = await loadCity(app.cityId); } catch {
    listMessage(`Could not load ${cityName()}. Check your connection.`, 'Try again', loadData);
    return;
  }
  app.meta = data.meta;
  app.societies = data.societies;
  app.byId = new Map(app.societies.map((s) => [s.id, s]));
  app.hubs = app.meta.city.hubs || [];
  app.stations = stationsOf(app.meta);
  app.stats = null;
  const freq = new Map();
  for (const s of app.societies) for (const a of s.amenities) freq.set(a, (freq.get(a) || 0) + 1);
  app.allAmen = [...freq].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n }));
  app.hasRooms = app.societies.some((s) => s.unit_types.some((u) => u.bedrooms.length || u.est_short != null || u.ai));
  // saved list (the old version of the app kept it under ff-list-<city>); a shared link adds to it, never replaces it
  const mine = store.get(`ff-saved-${app.cityId}`, null) ?? store.get(`ff-list-${app.cityId}`, []);
  const shared = [...new Set(params.get('list')?.split(',') || [])].filter((id) => app.byId.has(id));
  app.saved = [...new Set([...(Array.isArray(mine) ? mine : []), ...shared])].filter((id) => app.byId.has(id));
  store.set(`ff-saved-${app.cityId}`, app.saved);
  app.crit = restoreCrit();
  if (shared.length) {
    app.crit.only = shared;
    setTimeout(() => toast(`Showing a shared list of ${plural(shared.length, 'project')}. They are now in your saved list too.`, 5000), 300);
  }
  app.sort = store.get('ff-sort', 'best');
  if (app.sort === 'distance' && !app.crit.within) app.sort = 'best';

  $('list-msg').hidden = true;
  buildFilters();
  buildFooter();
  applyFilters();
  if (wide.matches) initMap();
  history.replaceState({ v: 'list', d: 0 }, '', urlFor({ v: 'list' }));
  const open = params.get('open');
  if (open && app.byId.has(open)) openDetail(open);
  if (!store.get('ff-seen-help', false)) {
    store.set('ff-seen-help', true);
    toast(app.hubs.length ? 'Tip: tap a zone, or set your office under Filters. Areas compares localities; Guide has a cost calculator.' : 'Tip: Help explains the colours and where every number comes from.', 6000);
  }
}

function restoreCrit() {
  const c = structuredClone(DEFAULT_CRITERIA);
  const saved = store.get(`ff-crit-${app.cityId}`, null);
  if (saved && typeof saved === 'object') {
    for (const k of Object.keys(c)) {
      if (!(k in saved) || Array.isArray(c[k]) !== Array.isArray(saved[k])) continue; // ignore anything malformed
      c[k] = saved[k];
    }
  }
  if (c.mode !== 'rent') c.mode = 'buy';
  if (c.within && !(Number.isFinite(c.within.lat) && Number.isFinite(c.within.lng) && c.within.km > 0)) c.within = null;
  if (c.only) c.only = c.only.filter((id) => app.byId.has(id));
  if (c.only && !c.only.length) c.only = null;
  return c;
}
const saveCrit = debounce(() => store.set(`ff-crit-${app.cityId}`, app.crit), 300);

function listMessage(text, action, fn) {
  const el = $('list-msg');
  el.hidden = false;
  el.innerHTML = `${esc(text)}${action ? ` <button class="linkbtn" id="msg-act">${esc(action)}</button>` : ''}`;
  if (fn) $('msg-act').onclick = fn;
}

// ---------- filtering ----------
function applyFilters() {
  if (!app.meta) return;
  const c = app.crit;
  const counts = { match: 0, likely: 0, probable: 0, unknown: 0, no: 0 };
  const states = new Map();
  for (const s of app.societies) {
    const st = matchSociety(s, c);
    states.set(s.id, st);
    counts[st]++;
  }
  app.states = states;
  app.counts = counts;
  app.dist = c.within ? new Map(app.societies.map((s) => [s.id, distKm(c.within.lat, c.within.lng, s.lat, s.lng)])) : null;
  if (app.sort === 'distance' && !c.within) app.sort = 'best';
  app.shown = PAGE;
  saveCrit();
  syncFilters();
  renderPills();
  renderResults();
  updateMapSoon();
  if (app.view === 'detail' && app.selected) renderDetailView();
}

function ranked() {
  const keep = app.showUnknown ? [...SHOWN, 'unknown'] : SHOWN;
  const c = app.crit, st = app.states;
  const list = app.societies.filter((s) => keep.includes(st.get(s.id)));
  const price = (s) => priceFor(s, c.mode, c.bhk)?.value;
  const by = {
    best: (a, b) => RANK[st.get(b.id)] - RANK[st.get(a.id)] || b.verified - a.verified || (b.score || 0) - (a.score || 0),
    price: (a, b) => (price(a) ?? Infinity) - (price(b) ?? Infinity),
    'price-desc': (a, b) => (price(b) ?? -1) - (price(a) ?? -1),
    distance: (a, b) => (app.dist?.get(a.id) ?? 0) - (app.dist?.get(b.id) ?? 0),
    rating: (a, b) => (b.rating || 0) - (a.rating || 0) || (b.rating_count || 0) - (a.rating_count || 0),
    listings: (a, b) => (b.sale_count + b.rent_count) - (a.sale_count + a.rent_count),
    score: (a, b) => (b.score || 0) - (a.score || 0),
    possession: (a, b) => possKey(a) - possKey(b),
    rera: (a, b) => (b.rera_date || '').localeCompare(a.rera_date || ''),
  }[app.sort] || ((a, b) => 0);
  return list.sort(by);
}

const roomFilterOn = () => !!(app.crit.room || app.crit.roomArea);
// ready homes first (0), then by promised possession month; unknown last
const possKey = (s) => (/ready/i.test(s.status || '') ? 0 : s.possession_date ? +s.possession_date.replace('-', '') : (possessionYear(s) || 9999) * 100 + 12);

function metroBit(s) {
  if (s.metro && s.metro.m <= 2000) return `${lineDots(s.metro.lines)}${metres(s.metro.m)}`;
  if (s.metro_soon && s.metro_soon.m <= 2000) return `${lineDots(s.metro_soon.lines, true)}${metres(s.metro_soon.m)} coming`;
  return '';
}

function money(s) {
  const p = priceFor(s, app.crit.mode, app.crit.bhk);
  if (!p) return '';
  return `${p.estimated ? '~' : ''}${formatINR(p.value)}${app.crit.mode === 'rent' ? '/mo' : ''}`;
}

function rowHtml(s) {
  const st = app.states.get(s.id);
  const saved = app.saved.includes(s.id);
  const m = money(s);
  const d = app.dist?.get(s.id);
  const uc = /under|launch/i.test(s.status || '');
  const meta = [
    roomFilterOn() || st === 'unknown' ? `<i class="dot ${st}"></i>${{ match: 'Fits', likely: 'Likely', probable: 'Probably', unknown: 'Not checked' }[st] || ''}` : '',
    esc(bhkList(s)), uc ? (s.possession_date ? `Possession ${monthLabel(s.possession_date)}` : esc(statusShort(s.status))) : /ready/i.test(s.status || '') ? 'Ready' : esc(statusShort(s.status)),
    s.rera_n || s.rera_ids?.length ? '<span class="tag-rera">RERA</span>' : '', metroBit(s), s.rating ? `★ ${s.rating.toFixed(1)}` : '',
    d != null ? `${kmLabel(d)} to ${app.crit.within?.name?.includes('coming') ? 'station' : 'office'}` : '',
  ].filter(Boolean).join(' · ');
  return `<li class="row" data-id="${s.id}">
    <button class="row-main" data-act="open">
      <span class="r1"><span class="nm">${esc(s.name)}</span><span class="pr${m.startsWith('~') ? ' est' : ''}">${m ? `${app.crit.mode === 'buy' ? '<small>from</small> ' : ''}${m}` : '<small>no price yet</small>'}</span></span>
      <span class="r2">${[s.locality, s.zone && `${s.zone}${s.gba ? '' : ' outskirts'}`, s.developer].filter(Boolean).map(esc).join(' · ')}</span>
      <span class="r3">${meta}</span>
    </button>
    <button class="star${saved ? ' on' : ''}" data-act="save" aria-pressed="${saved}" aria-label="${saved ? 'Remove from saved' : 'Save'}: ${esc(s.name)}">${STAR}</button>
  </li>`;
}

function renderResults() {
  const list = ranked();
  const { match, likely, probable, unknown } = app.counts;
  const total = match + likely + probable;
  $('count').textContent = total.toLocaleString('en-IN');
  $('count-label').textContent = total === 1 ? 'project' : 'projects';
  const sub = [];
  if (roomFilterOn()) sub.push(`${match} fit`, `${likely} likely`, `${probable} probably`);
  if (unknown) sub.push(`${unknown.toLocaleString('en-IN')} not checked`);
  $('count-sub').textContent = sub.length ? ` · ${sub.join(', ')}` : '';
  $('map-count').textContent = `${plural(total, 'project')}`;
  $('map-legend').innerHTML = (roomFilterOn() || unknown
    ? '<span><i class="dot match"></i>Fits</span><span><i class="dot likely"></i>Likely</span><span><i class="dot probable"></i>Probably</span><span><i class="dot unknown"></i>Not checked</span><span><i class="dot no"></i>No</span>'
    : '<span><i class="dot match"></i>Fits your filters</span><span><i class="dot no"></i>Other projects</span>')
    + (app.stations.length ? `<span><i class="ln" style="--c:${LINE_COLORS.Purple}"></i>Metro</span><span><i class="ln soon" style="--c:${LINE_COLORS.Blue}"></i>Metro coming</span>` : '');
  $('legend').hidden = !roomFilterOn();
  $('legend').innerHTML = roomFilterOn() ? '<span><i class="dot match"></i>Fits: every bedroom read and big enough</span><span><i class="dot likely"></i>Likely: rooms read so far pass</span><span><i class="dot probable"></i>Probably: estimated from home size</span><span><i class="dot unknown"></i>Not checked: no bedroom sizes yet</span>' : '';

  const rows = list.slice(0, app.shown).map(rowHtml).join('');
  let empty = '';
  if (!list.length) {
    const pills = activeFilters();
    empty = `<li class="empty"><p><b>No projects match.</b> Try removing a filter:</p><div class="pills">${pills.map(([l], i) => `<button class="pill" data-act="unpill" data-i="${i}">${esc(l)} <span aria-hidden="true">×</span></button>`).join('')}</div>
      ${unknown && !app.showUnknown ? `<p>${plural(unknown, 'project')} could not be checked (no data for this filter yet). <button class="linkbtn" data-act="unknown">Show them</button></p>` : ''}
      <button class="ghost small" data-act="reset">Reset all filters</button></li>`;
  }
  $('results').innerHTML = rows + empty;
  const left = list.length - app.shown;
  $('more').hidden = left <= 0;
  $('more').textContent = `Show ${Math.min(PAGE, left)} more (${left.toLocaleString('en-IN')} left)`;
  if (list.length && unknown && !app.showUnknown) {
    $('more').hidden = false;
    if (left <= 0) $('more').textContent = `Also show ${plural(unknown, 'project')} not checked yet`;
  }
}

function onMore() {
  const left = ranked().length - app.shown;
  if (left > 0) app.shown += PAGE;
  else app.showUnknown = true;
  renderResults();
}

// ---------- active filter pills ----------
function budgetLabel() {
  const c = app.crit, rent = c.mode === 'rent';
  const lo = rent ? c.minRent : c.minPrice, hi = rent ? c.maxRent : c.maxPrice, f = (v) => formatINR(v) + (rent ? '/mo' : '');
  return lo && hi ? `${f(lo)} to ${f(hi)}` : lo ? `From ${f(lo)}` : hi ? `Up to ${f(hi)}` : '';
}

function activeFilters() {
  const c = app.crit, out = [];
  const add = (label, clear) => out.push([label, clear]);
  if (c.only) add(c.only.length === app.saved.length && c.only.every((id) => app.saved.includes(id)) ? 'Saved only' : `Shared list (${c.only.length})`, () => { c.only = null; });
  if (c.q) add(`Name: ${c.q}`, () => { c.q = ''; $('q').value = ''; });
  if (c.zones.length) add(c.zones.length === 1 ? `${c.zones[0]} Bengaluru` : c.zones.join(', '), () => { c.zones = []; });
  for (const l of c.localities) add(l, () => { c.localities = c.localities.filter((x) => x !== l); });
  if (c.insideGba) add('Inside GBA', () => { c.insideGba = false; });
  if (c.within) add(`${c.within.km} km of ${c.within.name}`, () => { c.within = null; app.map?.setOffice(null); });
  if (budgetLabel()) add(budgetLabel(), () => { c.minPrice = c.maxPrice = c.minRent = c.maxRent = null; });
  if (c.kinds.join() !== DEFAULT_CRITERIA.kinds.join()) add(c.kinds.length ? c.kinds.map((k) => KINDS.find(([v]) => v === k)?.[1] || k).join(', ') : 'Any type', () => { c.kinds = [...DEFAULT_CRITERIA.kinds]; });
  if (c.minSqft || c.maxSqft) add(c.minSqft && c.maxSqft ? `${c.minSqft} to ${c.maxSqft} sq ft` : c.minSqft ? `${c.minSqft}+ sq ft` : `Up to ${c.maxSqft} sq ft`, () => { c.minSqft = 0; c.maxSqft = null; });
  if (c.roomArea) add(`Bedrooms ${c.roomArea}+ sq ft`, () => { c.roomArea = null; });
  if (c.room) add(`Bedrooms ${c.room.a}×${c.room.b} ft+`, () => { c.room = null; });
  for (const k of c.near) add(`${NEAR_LABEL[k] || k} within ${NEAR[k].m >= 1000 ? `${NEAR[k].m / 1000} km` : `${NEAR[k].m} m`}`, () => { c.near = c.near.filter((x) => x !== k); });
  for (const k of c.amenities) add(AMEN[k] || app.allAmen.find((a) => a.name.toLowerCase() === k.slice(2))?.name || k.slice(2), () => { c.amenities = c.amenities.filter((x) => x !== k); });
  if (c.ready) add('Ready to move', () => { c.ready = false; });
  if (c.underConstruction) add('Under construction', () => { c.underConstruction = false; });
  if (c.minRating) add(`Rated ${c.minRating}+`, () => { c.minRating = null; });
  if (c.readyBy) add(`Ready by ${c.readyBy}`, () => { c.readyBy = null; });
  if (c.rera) add('RERA number shown', () => { c.rera = false; });
  if (c.metroKm) add(`Metro within ${c.metroKm} km`, () => { c.metroKm = null; });
  if (c.metroSoonKm) add(`Coming metro within ${c.metroSoonKm} km`, () => { c.metroSoonKm = null; });
  return out;
}

function renderPills() {
  const pills = activeFilters();
  $('pills').innerHTML = pills.map(([l], i) => `<button class="pill" data-i="${i}" aria-label="Remove filter: ${esc(l)}">${esc(l)} <span aria-hidden="true">×</span></button>`).join('')
    + (pills.length > 1 ? '<button class="linkbtn" data-reset>Clear all</button>' : '');
  for (const id of ['f-count', 'map-f-count']) { $(id).hidden = !pills.length; $(id).textContent = pills.length; }
}

function removePill(i) {
  const p = activeFilters()[i];
  if (!p) return;
  p[1]();
  app.showUnknown = false;
  applyFilters();
}

function resetFilters() {
  const mode = app.crit.mode;
  app.crit = { ...structuredClone(DEFAULT_CRITERIA), mode };
  app.showUnknown = false;
  $('q').value = '';
  app.map?.setOffice(null);
  applyFilters();
}

// ---------- filter controls (built once, then kept in sync) ----------
const chipHtml = (val, label, extra = '') => `<button class="chip" data-v="${esc(val)}" aria-pressed="false"${extra}>${label}</button>`;
const setPressed = (root, isOn) => root.querySelectorAll('[data-v]').forEach((b) => { const on = isOn(b.dataset.v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
const toggle = (arr, v) => { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); };

function onChips(id, fn) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (b && !b.disabled) { fn(b.dataset.v); applyFilters(); }
  });
}

function buildFilters() {
  const c = () => app.crit;
  $('q-bhk').innerHTML = [1, 2, 3, 4, 5].map((n) => chipHtml(n, n === 5 ? '5+' : `${n}`, ` aria-label="${n === 5 ? '5 or more' : n} BHK"`)).join('') + '<span class="bhk-l">BHK</span>';
  onChips('q-bhk', (v) => { toggle(c().bhk, +v); if (+v === 5) toggle(c().bhk, 6); });

  const zoneN = new Map();
  for (const s of app.societies) if (s.zone) zoneN.set(s.zone, (zoneN.get(s.zone) || 0) + 1);
  const zonesHere = ZONES.filter((z) => zoneN.get(z));
  $('q-zone').hidden = !zonesHere.length;
  $('q-zone').innerHTML = chipHtml('all', 'All') + zonesHere.map((z) => chipHtml(z, z)).join('');
  $('f-zone').innerHTML = zonesHere.map((z) => chipHtml(z, `${z} <small>${zoneN.get(z).toLocaleString('en-IN')}</small>`)).join('');
  $('f-zone').closest('fieldset').hidden = !zonesHere.length && !app.societies.some((s) => s.locality);
  const onZone = (v) => { if (v === 'all') c().zones = []; else toggle(c().zones, v); c().localities = c().localities.filter((l) => !c().zones.length || c().zones.includes(localityZone(l))); };
  onChips('q-zone', onZone);
  onChips('f-zone', onZone);
  $('loc-q').addEventListener('input', perFrame(locList));
  $('loc-list').addEventListener('change', (e) => { if (e.target.dataset.v) { toggle(c().localities, e.target.dataset.v); applyFilters(); } });
  $('f-gba').onchange = () => { c().insideGba = $('f-gba').checked; applyFilters(); };
  $('f-gba').closest('label').hidden = !app.societies.some((s) => s.gba);
  const segs = (id, items, key, conv) => {
    $(id).innerHTML = items.map(([v, l]) => `<button data-v="${v}" aria-pressed="false">${l}</button>`).join('');
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      c()[key] = b.dataset.v ? conv(b.dataset.v) : null;
      applyFilters();
    });
  };
  segs('f-metro', METRO_KM, 'metroKm', Number);
  segs('f-metro-soon', METRO_KM, 'metroSoonKm', Number);
  segs('f-ready-by', READY_BY, 'readyBy', Number);
  $('f-metro').closest('fieldset').hidden = !app.stations.length;
  $('f-rera').onchange = () => { c().rera = $('f-rera').checked; applyFilters(); };

  const kindsHere = new Map();
  for (const s of app.societies) kindsHere.set(s.kind, (kindsHere.get(s.kind) || 0) + 1);
  $('f-kind').innerHTML = KINDS.filter(([k]) => kindsHere.get(k)).map(([k, l]) => chipHtml(k, `${l} <small>${kindsHere.get(k).toLocaleString('en-IN')}</small>`)).join('');
  onChips('f-kind', (v) => toggle(c().kinds, v));

  $('f-hub').addEventListener('change', () => {
    const v = $('f-hub').value, km = c().within?.km || 10;
    if (!v) c().within = null;
    else if (v === 'here') { useMyLocationAsOffice(km); return; }
    else if (v === 'picked') return;
    else { const h = app.hubs[+v]; c().within = { name: h.name, lat: h.lat, lng: h.lng, km }; }
    officeChanged();
  });
  $('f-km').innerHTML = KMS.map((k) => chipHtml(k, `${k} km`)).join('');
  onChips('f-km', (v) => {
    if (!c().within) return;
    c().within.km = +v;
    app.map?.setOffice(c().within);
    whenMapVisible(() => app.map?.fitOffice());
  });
  $('f-pick').onclick = pickOffice;

  $('f-near').innerHTML = Object.entries(NEAR_LABEL).map(([k, l]) => chipHtml(k, `${l} <small>${NEAR[k].m >= 1000 ? `${NEAR[k].m / 1000} km` : `${NEAR[k].m} m`}</small>`)).join('');
  onChips('f-near', (v) => toggle(c().near, v));

  $('f-room').innerHTML = chipHtml('', 'Any') + ROOMS.map(([a, l]) => chipHtml(a, `${a} sq ft <small>${l}</small>`)).join('');
  onChips('f-room', (v) => { c().room = null; c().roomArea = v ? +v : null; });
  $('f-est').onchange = () => { c().estimates = $('f-est').checked; applyFilters(); };
  $('h-room').textContent = app.hasRooms
    ? 'Every bedroom must be at least this big. Sizes come from floor plans and brochures; "probably fits" is a cautious estimate from the home\'s size.'
    : `Bedroom sizes have not been read for ${cityName()} yet, so this filter can only mark societies as "not checked". Each society still links to its floor plans.`;

  $('f-amen').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    toggle(c().amenities, b.dataset.v);
    applyFilters();
  });
  $('amen-more').addEventListener('toggle', () => { if ($('amen-more').open) amenList(); });
  $('amen-q').addEventListener('input', perFrame(amenList));
  $('amen-list').addEventListener('change', (e) => { if (e.target.dataset.v) { toggle(c().amenities, e.target.dataset.v); applyFilters(); } });

  $('f-status').innerHTML = [['any', 'Any'], ['ready', 'Ready to move'], ['uc', 'Under construction']].map(([v, l]) => `<button data-v="${v}" aria-pressed="false">${l}</button>`).join('');
  $('f-status').addEventListener('click', (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v;
    if (!v) return;
    c().ready = v === 'ready';
    c().underConstruction = v === 'uc';
    applyFilters();
  });
  $('f-rating').innerHTML = [['', 'Any'], ['3.5', '3.5+'], ['4', '4+'], ['4.5', '4.5+']].map(([v, l]) => `<button data-v="${v}" aria-pressed="false">${l}</button>`).join('');
  $('f-rating').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    c().minRating = b.dataset.v ? +b.dataset.v : null;
    applyFilters();
  });

  for (const [id, key] of [['f-pmin', 'min'], ['f-pmax', 'max']]) $(id).onchange = () => setBudget(key, $(id).value);
  for (const [id, key] of [['f-smin', 'minSqft'], ['f-smax', 'maxSqft']]) $(id).onchange = () => {
    const v = $(id).value ? +$(id).value : null;
    if (key === 'minSqft') c().minSqft = v || 0; else c().maxSqft = v;
    if (c().minSqft && c().maxSqft && c().minSqft > c().maxSqft) c()[key === 'minSqft' ? 'maxSqft' : 'minSqft'] = key === 'minSqft' ? null : 0;
    applyFilters();
  };
  $('sort').innerHTML = SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
}

// the zone most of a locality's projects are in (a locality can cross a zone boundary)
let locZones = null;
function localityZone(l) {
  if (!locZones) {
    const m = new Map();
    for (const s of app.societies) {
      if (!s.locality || !s.zone) continue;
      if (!m.has(s.locality)) m.set(s.locality, new Map());
      const z = m.get(s.locality);
      z.set(s.zone, (z.get(s.zone) || 0) + 1);
    }
    locZones = new Map([...m].map(([l, z]) => [l, [...z].sort((a, b) => b[1] - a[1])[0][0]]));
  }
  return locZones.get(l) || null;
}

function locList() {
  const c = app.crit, q = $('loc-q').value.trim().toLowerCase();
  const n = new Map();
  for (const s of app.societies) {
    if (!s.locality || (c.zones.length && !c.zones.includes(s.zone))) continue;
    n.set(s.locality, (n.get(s.locality) || 0) + 1);
  }
  const picked = c.localities.filter((l) => !n.has(l)).map((l) => [l, 0]);
  const list = [...picked, ...[...n].filter(([l]) => !q || l.toLowerCase().includes(q)).sort((a, b) => b[1] - a[1])].slice(0, q ? 60 : 30);
  $('loc-list').innerHTML = list.map(([l, k]) => `<label><input type="checkbox" data-v="${esc(l)}"${c.localities.includes(l) ? ' checked' : ''}> ${esc(l)} <small>${k ? `${localityZone(l) || ''} · ${k}` : ''}</small></label>`).join('')
    || '<p class="fine">No locality by that name in these zones.</p>';
}

function setBudget(end, value) {
  const c = app.crit, rent = c.mode === 'rent', v = value ? +value : null;
  const lo = rent ? 'minRent' : 'minPrice', hi = rent ? 'maxRent' : 'maxPrice';
  c[end === 'min' ? lo : hi] = v;
  if (c[lo] && c[hi] && c[lo] > c[hi]) c[end === 'min' ? hi : lo] = null; // keep the range valid
  applyFilters();
}

function options(steps, value, none, fmt) {
  const list = value && !steps.includes(value) ? [...steps, value].sort((a, b) => a - b) : steps;
  return [`<option value="">${none}</option>`, ...list.map((v) => `<option value="${v}"${v === value ? ' selected' : ''}>${fmt(v)}</option>`)].join('');
}

function syncFilters() {
  const c = app.crit, rent = c.mode === 'rent';
  document.querySelectorAll('#mode [data-m]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === c.mode));
  setPressed($('q-bhk'), (v) => c.bhk.includes(+v));
  setPressed($('f-kind'), (v) => c.kinds.includes(v));
  setPressed($('f-near'), (v) => c.near.includes(v));
  setPressed($('f-room'), (v) => (v ? c.roomArea === +v : !c.roomArea && !c.room));
  setPressed($('f-km'), (v) => c.within?.km === +v);
  $('f-km').querySelectorAll('button').forEach((b) => { b.disabled = !c.within; });
  setPressed($('f-status'), (v) => (v === 'ready' ? c.ready : v === 'uc' ? c.underConstruction : !c.ready && !c.underConstruction));
  setPressed($('f-rating'), (v) => (v ? c.minRating === +v : !c.minRating));
  setPressed($('q-zone'), (v) => (v === 'all' ? !c.zones.length : c.zones.includes(v)));
  setPressed($('f-zone'), (v) => c.zones.includes(v));
  setPressed($('f-metro'), (v) => (v ? c.metroKm === +v : !c.metroKm));
  setPressed($('f-metro-soon'), (v) => (v ? c.metroSoonKm === +v : !c.metroSoonKm));
  setPressed($('f-ready-by'), (v) => (v ? c.readyBy === +v : !c.readyBy));
  $('f-gba').checked = !!c.insideGba;
  $('f-rera').checked = !!c.rera;
  if (app.view === 'filters') locList();
  $('f-est').checked = c.estimates !== false;
  $('f-est').closest('label').hidden = !roomFilterOn();

  const steps = rent ? RENT : BUY, f = (v) => formatINR(v) + (rent ? '/mo' : '');
  $('l-budget').textContent = rent ? 'Monthly rent' : 'Budget';
  $('f-pmin').innerHTML = options(steps, rent ? c.minRent : c.minPrice, 'No min', f);
  $('f-pmax').innerHTML = options(steps, rent ? c.maxRent : c.maxPrice, 'No max', f);
  $('h-budget').textContent = rent ? 'Median rent of live listings, or our marked estimate.' : 'Median asking price of live listings, or our marked estimate.';
  $('f-smin').innerHTML = options(SIZES, c.minSqft || null, 'No min', (v) => `${v.toLocaleString('en-IN')} sq ft`);
  $('f-smax').innerHTML = options(SIZES, c.maxSqft, 'No max', (v) => `${v.toLocaleString('en-IN')} sq ft`);

  const hubOpts = ['<option value="">Not set</option>', ...app.hubs.map((h, i) => `<option value="${i}"${c.within?.name === h.name ? ' selected' : ''}>${esc(h.name)}${h.area && h.area !== h.name ? `, ${esc(h.area)}` : ''}</option>`)];
  if ('geolocation' in navigator) hubOpts.push(`<option value="here"${c.within?.name === 'My location' ? ' selected' : ''}>Use my current location</option>`);
  if (c.within && !app.hubs.some((h) => h.name === c.within.name) && c.within.name !== 'My location') hubOpts.push(`<option value="picked" selected>${esc(c.within.name)}</option>`);
  $('f-hub').innerHTML = hubOpts.join('');

  const custom = c.amenities.filter((k) => k.startsWith('n:'));
  $('f-amen').innerHTML = Object.entries(AMEN).map(([k, l]) => chipHtml(k, l)).join('')
    + custom.map((k) => chipHtml(k, `${esc(app.allAmen.find((a) => a.name.toLowerCase() === k.slice(2))?.name || k.slice(2))} <span aria-hidden="true">×</span>`)).join('');
  setPressed($('f-amen'), (v) => c.amenities.includes(v));
  $('amen-list').querySelectorAll('input[data-v]').forEach((i) => { i.checked = c.amenities.includes(i.dataset.v); });
  $('sort').value = app.sort;
  $('sort').querySelector('[value="distance"]').disabled = !c.within;
  $('f-done').textContent = `Show ${plural(app.counts.match + app.counts.likely + app.counts.probable, 'project')}`;
}

function amenList() {
  const q = $('amen-q').value.trim().toLowerCase();
  $('amen-list').innerHTML = app.allAmen.filter((a) => !q || a.name.toLowerCase().includes(q)).slice(0, 120).map((a) => {
    const key = `n:${a.name.toLowerCase()}`;
    return `<label><input type="checkbox" data-v="${esc(key)}"${app.crit.amenities.includes(key) ? ' checked' : ''}> ${esc(a.name)} <small>${a.n}</small></label>`;
  }).join('') || '<p class="fine">No amenity by that name.</p>';
}

// ---------- office / commute ----------
function officeChanged() {
  const w = app.crit.within;
  app.map?.setOffice(w);
  if (w && app.sort === 'best') app.sort = 'distance';
  applyFilters();
  if (w) whenMapVisible(() => app.map?.fitOffice());
}

// Moving a hidden map gives a wrong view (it has no size), so phones apply the move when the map opens.
let pendingMove = null;
const mapVisible = () => wide.matches || app.mapOpen;
function whenMapVisible(fn) {
  if (mapVisible() && app.map) fn();
  else pendingMove = fn;
}

function useMyLocationAsOffice(km) {
  if (!navigator.geolocation) return;
  toast('Finding your location…');
  navigator.geolocation.getCurrentPosition((p) => {
    app.crit.within = { name: 'My location', lat: p.coords.latitude, lng: p.coords.longitude, km };
    officeChanged();
    toast('Office set to your current location.');
  }, () => { toast('Could not get your location.'); syncFilters(); }, { timeout: 10000, maximumAge: 60000 });
}

async function pickOffice() {
  if (app.picking) return;
  app.picking = true;
  try { await pickOfficeOnce(); } finally { app.picking = false; $('pick-msg').hidden = true; }
}

async function pickOfficeOnce() {
  if (!wide.matches) { await goBackTo('list'); setMapOpen(true); }
  await initMap();
  if (!app.map) { toast('The map is not available, so pick an office from the list instead.'); return; }
  $('pick-msg').hidden = false;
  const at = await app.map.pick();
  $('pick-msg').hidden = true;
  if (!at) return;
  app.crit.within = { name: 'Point on map', lat: +at.lat.toFixed(5), lng: +at.lng.toFixed(5), km: app.crit.within?.km || 10 };
  officeChanged();
  toast(`Showing societies within ${app.crit.within.km} km of that point. Change the distance in Filters.`);
}

// ---------- map ----------
function initMap() {
  if (app.mapInit) return app.mapInit;
  app.mapInit = (async () => {
    let mod;
    try { mod = await loadMapModule(); } catch { mapMessage('The map could not load. The list still works.'); return; }
    try {
      app.map = mod.createMap($('map'), { view: cityView(), onClick: onMapClick, onHover: (id) => highlightRow(id), hoverHtml,
        stations: app.stations, zonesUrl: app.meta.city.has_zones ? `data/app/${app.cityId}-zones.json` : null });
    } catch {
      mapMessage('This browser could not start the map (WebGL is off). The list still works.');
      return;
    }
    app.map.setData(app.societies, app.states);
    if (app.crit.within) app.map.setOffice(app.crit.within);
    if (app.selected) { const s = app.byId.get(app.selected); app.map.select(s.id, s); }
    const slow = setTimeout(() => mapMessage('The map is taking long to load. The list works meanwhile.'), 15000);
    app.map.ready.then(() => { clearTimeout(slow); $('map-msg').hidden = true; });
  })();
  return app.mapInit;
}

function mapMessage(text) { $('map-msg').textContent = text; $('map-msg').hidden = false; }
const updateMapSoon = debounce(() => app.map?.updateStates(app.states), 120);

function hoverHtml(id) {
  const s = app.byId.get(id);
  if (!s) return '';
  const m = money(s);
  return `<b>${esc(s.name)}</b><br><span>${esc(s.locality || '')}${m ? ` · ${m}` : ''}</span>`;
}

function onMapClick(id) {
  if (!id) { $('peek').hidden = true; return; }
  if (!wide.matches) { showPeek(id); return; }
  openDetail(id, { fromMap: true });
}

function showPeek(id) {
  const s = app.byId.get(id);
  app.selected = id;
  app.map?.select(id, s, false);
  const saved = app.saved.includes(id), m = money(s), st = app.states.get(id);
  $('peek').innerHTML = `<button class="peek-main" data-act="open"><b>${esc(s.name)}</b><span>${[s.locality, bhkList(s), statusShort(s.status)].filter(Boolean).map(esc).join(' · ')}</span>
      <span class="peek-p">${m ? `${app.crit.mode === 'buy' ? 'from ' : ''}${m}` : 'No price yet'}${st !== 'match' ? ` · ${STATE_LABEL[st]}` : ''}</span></button>
    <button class="star${saved ? ' on' : ''}" data-act="save" aria-pressed="${saved}" aria-label="Save">${STAR}</button>
    <button class="iconbtn" data-act="close" aria-label="Close">×</button>`;
  $('peek').dataset.id = id;
  $('peek').hidden = false;
}

const highlightRow = perFrame((id) => {
  document.querySelectorAll('#results .row.hl').forEach((r) => r.classList.remove('hl'));
  if (id) document.querySelector(`#results .row[data-id="${CSS.escape(id)}"]`)?.classList.add('hl');
});

function setMapOpen(open, push = true) {
  if (wide.matches) return;
  if (open === app.mapOpen) return;
  app.mapOpen = open;
  document.body.classList.toggle('map-open', open);
  $('fab-label').textContent = open ? 'List' : 'Map';
  $('fab').setAttribute('aria-label', open ? 'Show list' : 'Show map');
  if (!open) $('peek').hidden = true;
  if (open) initMap().then(() => { app.map?.resize(); pendingMove?.(); pendingMove = null; });
  if (push && open) pushNav({ v: 'list', map: true });
}

// ---------- one society ----------
let detailFull = null, detailState = 'idle';
function openDetail(id, { push = true, fromMap = false } = {}) {
  const s = app.byId.get(id);
  if (!s) return;
  app.selected = id;
  detailFull = null;
  detailState = 'loading';
  $('peek').hidden = true;
  if (push && !(app.view === 'detail' && history.state?.id === id)) pushNav({ v: 'detail', id });
  if (!wide.matches) setMapOpen(false, false);
  showView('detail');
  $('side').scrollTop = 0;
  renderDetailView();
  app.map?.select(id, s, !fromMap);
  fetchFull(s);
}

function fetchFull(s) {
  loadFull(app.cityId, s).then((full) => {
    if (app.selected !== s.id) return;
    detailFull = full;
    detailState = full ? 'done' : 'failed';
    renderDetailView();
  }).catch(() => {
    if (app.selected !== s.id) return;
    detailState = 'failed';
    renderDetailView();
  });
}

function renderDetailView() {
  const s = app.byId.get(app.selected);
  if (!s) return;
  const saved = app.saved.includes(s.id);
  $('d-title').textContent = s.name;
  $('d-save').classList.toggle('on', saved);
  $('d-save').setAttribute('aria-pressed', saved);
  $('d-save').setAttribute('aria-label', saved ? 'Remove from saved' : 'Save');
  $('detail').innerHTML = renderDetail(s, detailFull, {
    crit: app.crit, state: app.states.get(s.id), office: app.crit.within, hubs: app.hubs, city: app.meta.city,
    loading: detailState === 'loading', failed: detailState === 'failed',
  });
  const retry = $('d-retry');
  if (retry) retry.onclick = () => { detailState = 'loading'; renderDetailView(); fetchFull(s); };
}

function closeDetailSelection() {
  app.selected = null;
  app.map?.select(null);
}

async function shareSociety() {
  const s = app.byId.get(app.selected);
  if (!s) return;
  const url = `${location.origin}${location.pathname}?city=${app.cityId}&open=${s.id}`;
  if (navigator.share && !wide.matches) { try { await navigator.share({ title: s.name, text: `${s.name}, ${s.locality || cityName()}`, url }); return; } catch { /* closed */ } }
  toast((await copyText(url)) ? 'Link copied.' : url, 5000);
}

// ---------- saved list ----------
function toggleSaved(id) {
  toggle(app.saved, id);
  store.set(`ff-saved-${app.cityId}`, app.saved);
  const on = app.saved.includes(id);
  document.querySelectorAll(`.row[data-id="${CSS.escape(id)}"] .star, #peek[data-id="${CSS.escape(id)}"] .star`).forEach((b) => {
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  });
  if (app.selected === id) { $('d-save').classList.toggle('on', on); $('d-save').setAttribute('aria-pressed', on); }
  renderSavedCount();
  if (app.crit.only) { app.crit.only = app.saved.length ? [...app.saved] : null; applyFilters(); }
  if (app.view === 'saved') renderSaved();
  toast(on ? 'Saved on this device.' : 'Removed from saved.');
}

function renderSavedCount() {
  $('saved-n').hidden = !app.saved.length;
  $('saved-n').textContent = app.saved.length;
}

function renderSaved() {
  const list = app.saved.map((id) => app.byId.get(id)).filter(Boolean);
  $('s-compare-bar').hidden = list.length < 2;
  $('s-compare').textContent = app.compare ? 'Hide comparison' : `Compare ${list.length > 6 ? 'the first 6' : 'side by side'}`;
  $('compare').hidden = !app.compare || list.length < 2;
  if (app.compare && list.length >= 2) $('compare').innerHTML = compareHtml(list.slice(0, 6));
  $('s-list').innerHTML = list.map(rowHtml).join('');
  $('s-empty').hidden = list.length > 0;
  $('s-only').checked = !!app.crit.only;
  for (const id of ['s-only', 's-share', 's-clear']) $(id).disabled = !list.length;
}

function addByNames() {
  const names = $('paste-text').value.split(/[\n,;]+/).map((t) => t.trim()).filter(Boolean);
  const found = [], missed = [];
  for (const n of names) {
    const hit = searchSocieties(app.societies, n, 1)[0];
    if (hit) { if (!app.saved.includes(hit.id)) app.saved.push(hit.id); found.push(`${n} → ${hit.name}`); } else missed.push(n);
  }
  store.set(`ff-saved-${app.cityId}`, app.saved);
  renderSavedCount();
  renderSaved();
  if (app.crit.only) { app.crit.only = [...app.saved]; applyFilters(); }
  $('paste-result').innerHTML = `${found.length ? `<b>Added ${found.length}:</b> ${found.map(esc).join(' · ')}` : ''}${missed.length ? `<br><b>Not found:</b> ${missed.map(esc).join(', ')}` : ''}`;
}

// ---------- compare saved projects ----------
function compareHtml(list) {
  const c = app.crit;
  const med = (s, b, mode) => { const p = s.prices?.[b]; const v = p && !p.flags?.[mode] ? p[mode]?.median ?? p[`${mode}_est`]?.value : null; return v ? `${p[mode]?.median ? '' : '~'}${formatINR(v)}${mode === 'rent' ? '/mo' : ''}` : '–'; };
  const rows = [
    ['Where', (s) => [s.locality, zoneLabel(s)].filter(Boolean).map(esc).join('<br>')],
    ['Local body', (s) => esc(s.gba ? s.gba.replace('Bengaluru ', '') : s.taluk ? `Outside GBA · ${s.taluk} taluk` : '–')],
    [c.mode === 'rent' ? 'Rent from' : 'Price from', (s) => esc(money(s) || '–')],
    ['2 BHK', (s) => `${med(s, 2, 'buy')}<br><small>${med(s, 2, 'rent')}</small>`],
    ['3 BHK', (s) => `${med(s, 3, 'buy')}<br><small>${med(s, 3, 'rent')}</small>`],
    ['Builder ₹/sq ft', (s) => (s.psf_range?.[0] ? `₹${s.psf_range[0].toLocaleString('en-IN')}` : '–')],
    ['Status', (s) => esc([statusShort(s.status), !/ready/i.test(s.status || '') && (monthLabel(s.possession_date) || s.possession)].filter(Boolean).join(', ') || '–')],
    ['RERA', (s) => (s.rera_n || s.rera_ids?.length ? `Yes${s.rera_date ? `<br><small>since ${monthLabel(s.rera_date.slice(0, 7))}</small>` : ''}` : 'Not shown')],
    ['Metro now', (s) => (s.metro ? `${lineDots(s.metro.lines)}${metres(s.metro.m)}<br><small>${esc(s.metro.name)}</small>` : '–')],
    ['Metro coming', (s) => (s.metro_soon && s.metro_soon.m <= 3000 ? `${lineDots(s.metro_soon.lines, true)}${metres(s.metro_soon.m)}<br><small>${esc(s.metro_soon.name)}</small>` : '–')],
    ['Residents', (s) => (s.rating ? `★ ${s.rating.toFixed(1)} <small>(${s.rating_count})</small>` : '–')],
    ['Score', (s) => (s.score != null ? `${s.score}/10` : '–')],
    ['Size', (s) => esc([s.units && `${s.units.toLocaleString('en-IN')} homes`, s.towers && `${s.towers} towers`, s.acres && `${s.acres} acres`].filter(Boolean).join(', ') || '–')],
    ['Amenities', (s) => String(s.amenities.length || '–')],
    ['Listings', (s) => `${s.sale_count} sale, ${s.rent_count} rent`],
    ...(c.within ? [['To ' + c.within.name, (s) => kmLabel(distKm(c.within.lat, c.within.lng, s.lat, s.lng))]] : []),
  ];
  return `<div class="cmp-scroll"><table class="cmp"><thead><tr><th></th>${list.map((s) => `<th scope="col"><button class="linkbtn" data-act="open" data-id="${esc(s.id)}">${esc(s.name)}</button></th>`).join('')}</tr></thead>
    <tbody>${rows.map(([k, f]) => `<tr><th scope="row">${esc(k)}</th>${list.map((s) => `<td>${f(s)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="fine">Prices are listing medians; ~ is our estimate. Lower line under a BHK price is the rent.</p>`;
}

// ---------- areas ----------
function renderAreas() {
  if (!app.stats) {
    app.stats = areaStats(app.societies);
    app.coming = comingStations(app.stations, app.societies);
  }
  const { zones, localities } = app.stats;
  const list = sortLocalities(localities.filter((l) => (!app.areaZone || l.zone === app.areaZone) && (!app.areaQ || l.name.toLowerCase().includes(app.areaQ.toLowerCase()))), app.areaSort);
  const zoneSeg = `<div class="seg wide" id="a-zone" role="group" aria-label="Zone">${['', ...zones.map((z) => z.name)].map((z) => `<button data-z="${esc(z)}" aria-pressed="${app.areaZone === z}">${z || 'All'}</button>`).join('')}</div>`;
  $('areas').innerHTML = `
    <p class="lead">Bengaluru by zone. Inside Greater Bengaluru (GBA) a zone is one of its five city corporations; projects outside GBA limits count in the zone in their direction. Prices are medians of live listings for flats.</p>
    ${zones.length ? `<div class="zcards">${zoneCardsHtml(zones)}</div>` : ''}
    <h3 class="a-h">Localities</h3>
    ${zones.length ? zoneSeg : ''}
    <div class="a-tools"><input type="search" id="a-q" placeholder="Find a locality" value="${esc(app.areaQ)}" aria-label="Find a locality">
      <label><span class="sr">Sort localities</span><select id="a-sort">${LOC_SORTS.map(([v, l]) => `<option value="${v}"${v === app.areaSort ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <table class="loc-table"><thead><tr><th>Locality</th><th>2 BHK</th><th>3 BHK</th><th>2 BHK rent</th></tr></thead>
      <tbody id="a-rows">${localityRowsHtml(list.slice(0, app.areaShown))}</tbody></table>
    ${list.length > app.areaShown ? `<button class="more" id="a-more">Show all ${list.length.toLocaleString('en-IN')} localities</button>` : list.length ? '' : '<p class="state-msg">No locality by that name.</p>'}
    ${app.coming.length ? `<h3 class="a-h">Metro and rail that is coming</h3><p class="fine">Stations under construction, with the number of projects within 1.5 km. Tap one to see homes around it.</p>${stationsHtml(app.coming)}` : ''}
    <p class="fine a-src">Zones and taluks: GBA and taluk boundaries from OpenStreetMap. Prices: Magicbricks listings. Opening dates: see the Guide.</p>`;
}

function onAreasClick(e) {
  const t = e.target.closest('[data-act], [data-z], #a-more');
  if (!t) return;
  const c = app.crit;
  if (t.id === 'a-more') { app.areaShown = 1e9; renderAreas(); return; }
  if (t.dataset.z != null && !t.dataset.act) { app.areaZone = t.dataset.z; app.areaShown = 40; renderAreas(); return; }
  const act = t.dataset.act;
  if (act === 'zone') { c.zones = [t.dataset.z]; c.localities = []; }
  else if (act === 'loc') { c.localities = [t.dataset.l]; c.zones = []; }
  else if (act === 'station') {
    const st = app.coming[+t.dataset.g]?.stations[+t.dataset.i];
    if (!st) return;
    c.within = { name: `${st.name} (coming ${st.kind === 'suburban' ? 'rail' : 'metro'})`, lat: st.lat, lng: st.lng, km: 2 };
    app.map?.setOffice(c.within);
    app.sort = 'distance';
  } else return;
  app.showUnknown = false;
  applyFilters();
  goBackTo('list').then(() => (c.within && act === 'station' ? whenMapVisible(() => app.map?.fitOffice()) : fitResults()));
}

// ---------- guide ----------
function renderGuideView() {
  $('guide').innerHTML = renderGuide(app.meta.city);
  wireGuide(app.guidePrefill);
  const sec = app.guideSection;
  app.guidePrefill = null;
  app.guideSection = null;
  if (sec) requestAnimationFrame(() => document.getElementById(`g-${sec}`)?.scrollIntoView({ block: 'start' }));
}

function openGuide(section, prefill) {
  app.guideSection = section;
  app.guidePrefill = prefill || null;
  if (app.view === 'guide') renderGuideView(); else openView('guide');
}

// ---------- search ----------
function buildSearch() {
  const input = $('q'), list = $('q-list');
  let items = [], active = -1;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
  const norm = (t) => (t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  const render = () => {
    const q = input.value.trim();
    if (!q || !app.societies.length) { items = []; close(); return; }
    const nq = norm(q);
    const locs = new Map(), devs = new Map();
    for (const s of app.societies) {
      if (s.locality && norm(s.locality).includes(nq)) locs.set(s.locality, (locs.get(s.locality) || 0) + 1);
      if (s.developer && norm(s.developer).includes(nq)) devs.set(s.developer, (devs.get(s.developer) || 0) + 1);
    }
    const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
    const socs = searchSocieties(app.societies, q, 6);
    const zone = ZONES.find((z) => new RegExp(`^${z.toLowerCase()}( (blr|bangalore|bengaluru|zone))?$|^(blr|bangalore|bengaluru) ${z.toLowerCase()}$`).test(nq));
    items = [
      ...(zone && app.societies.some((s) => s.zone === zone) ? [{ kind: 'zone', name: zone, n: app.societies.filter((s) => s.zone === zone).length }] : []),
      ...top(locs, 3).map(([name, n]) => ({ kind: 'area', name, n })),
      ...socs.map((s) => ({ kind: 'society', s })),
      ...top(devs, 2).map(([name, n]) => ({ kind: 'builder', name, n })),
    ];
    if (socs.length > 1 || !items.length) items.push({ kind: 'all', name: q });
    list.innerHTML = items.map((it, i) => {
      const cls = `${i === active ? 'on' : ''}`;
      if (it.kind === 'zone') return `<li role="option" id="qo-${i}" class="${cls}" data-i="${i}"><span class="tag">Zone</span><span class="t">${esc(it.name)} Bengaluru</span><small>${plural(it.n, 'project')}</small></li>`;
      if (it.kind === 'area') return `<li role="option" id="qo-${i}" class="${cls}" data-i="${i}"><span class="tag">Area</span><span class="t">${esc(it.name)}</span><small>${plural(it.n, 'project')}</small></li>`;
      if (it.kind === 'builder') return `<li role="option" id="qo-${i}" class="${cls}" data-i="${i}"><span class="tag">Builder</span><span class="t">${esc(it.name)}</span><small>${plural(it.n, 'project')}</small></li>`;
      if (it.kind === 'all') return `<li role="option" id="qo-${i}" class="${cls} all" data-i="${i}"><span class="t">${socs.length || items.length > 1 ? `All names matching "${esc(it.name)}"` : `No society, area or builder called "${esc(it.name)}"`}</span></li>`;
      const s = it.s;
      return `<li role="option" id="qo-${i}" class="${cls}" data-i="${i}"><span class="tag soc">Society</span><span class="t">${esc(s.name)}</span><small>${esc(s.locality || '')}</small></li>`;
    }).join('');
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', active >= 0 ? `qo-${active}` : '');
  };

  const pick = (it) => {
    if (!it) return;
    close();
    input.blur();
    const c = app.crit;
    if (it.kind === 'society') { input.value = ''; openDetail(it.s.id); return; }
    if (it.kind === 'zone') { c.zones = [it.name]; c.localities = []; c.q = ''; input.value = ''; }
    else if (it.kind === 'area') { c.localities = [it.name]; c.q = ''; input.value = ''; }
    else if (it.kind === 'builder') { c.q = it.name; c.localities = []; input.value = ''; }
    else if (it.kind === 'all') { if (!searchSocieties(app.societies, it.name, 1).length) return; c.q = it.name; input.value = ''; }
    app.showUnknown = false;
    applyFilters();
    if (app.view !== 'list') goBackTo('list');
    fitResults();
  };

  input.addEventListener('input', perFrame(() => { active = -1; render(); }));
  input.addEventListener('focus', render);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      render();
    } else if (e.key === 'Enter') { e.preventDefault(); pick(items[Math.max(0, active)]); }
    else if (e.key === 'Escape') { close(); input.blur(); }
  });
  list.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    e.preventDefault();
    pick(items[+li.dataset.i]);
  });
}

function fitResults() {
  whenMapVisible(() => {
    const pts = app.societies.filter((s) => SHOWN.includes(app.states.get(s.id))).map((s) => [s.lng, s.lat]);
    if (pts.length && pts.length < app.societies.length) app.map.fit(pts);
    else app.map.showView(cityView());
  });
}

// The city's default view; older data files without one fall back to where most societies are.
function cityView() {
  if (app.meta.city.view) return app.meta.city.view;
  const q = (arr, f) => arr.sort((a, b) => a - b)[Math.floor(f * (arr.length - 1))];
  const lat = app.societies.map((s) => s.lat), lng = app.societies.map((s) => s.lng);
  return [q(lat, 0.02), q(lng, 0.02), q(lat, 0.98), q(lng, 0.98)];
}

// ---------- views and the back button ----------
function urlFor(st) {
  const q = new URLSearchParams();
  q.set('city', app.cityId);
  if (st.v === 'detail' && st.id) q.set('open', st.id);
  return `?${q}`;
}

function pushNav(st) {
  const d = (history.state?.d || 0) + 1;
  history.pushState({ ...st, d }, '', urlFor(st));
}

function showView(v) {
  const from = app.view;
  if (from === 'list' && v !== 'list') app.listScroll = $('side').scrollTop;
  app.view = v;
  for (const id of VIEWS) $(`v-${id}`).hidden = id !== v;
  document.body.dataset.view = v;
  if (v !== 'detail' && app.selected && !app.mapOpen) closeDetailSelection();
  if (v === 'saved') renderSaved();
  if (v === 'filters') syncFilters();
  if (v === 'areas') renderAreas();
  if (v === 'guide') renderGuideView();
  document.querySelectorAll('#btn-areas, #btn-guide, #btn-saved').forEach((b) => b.classList.toggle('on', b.id === `btn-${v}`));
  // back on the list: where you were after looking at a society, the top after changing filters
  if (v === 'list' && from !== 'list') $('side').scrollTop = from === 'filters' ? 0 : app.listScroll || 0;
  else if (v !== from) $('side').scrollTop = 0;
}

function openView(v) {
  if (app.view === v && !app.mapOpen) return;
  pushNav({ v });
  if (!wide.matches) setMapOpen(false, false);
  showView(v);
}

function goBack() {
  if ((history.state?.d || 0) > 0) history.back();
  else { history.replaceState({ v: 'list', d: 0 }, '', urlFor({ v: 'list' })); applyNav({ v: 'list' }); }
}

// Go back until the given view is showing (used before actions that need the list or the map).
function goBackTo(v) {
  return new Promise((resolve) => {
    if (app.view === v && !app.mapOpen) { resolve(); return; }
    const step = () => {
      if ((app.view === v && !app.mapOpen) || !(history.state?.d > 0)) { removeEventListener('popstate', onPop); resolve(); return; }
      history.back();
    };
    const onPop = () => setTimeout(step, 0);
    addEventListener('popstate', onPop);
    step();
  });
}

function applyNav(st) {
  if (st.v === 'detail' && st.id && app.byId.has(st.id)) { openDetail(st.id, { push: false }); return; }
  if (!wide.matches) setMapOpen(!!st.map, false);
  showView(st.v || 'list');
}

addEventListener('popstate', (e) => { if (app.meta) applyNav(e.state || { v: 'list' }); });

// ---------- footer, help, export ----------
function buildFooter() {
  const c = app.meta.counts || {}, m = app.meta.price_model || {};
  $('dl-all').href = `data/${app.cityId}-societies.csv`;
  $('dl-units').href = `data/${app.cityId}-units.csv`;
  const rated = app.societies.filter((s) => s.rating).length;
  $('about').innerHTML = `${(c.on_map || app.societies.length).toLocaleString('en-IN')} housing projects in ${esc(cityName())}${c.rera ? ` (${c.rera.toLocaleString('en-IN')} showing a RERA number, ${(c.under_construction || 0).toLocaleString('en-IN')} under construction)` : ''}, with ${(c.for_sale || 0).toLocaleString('en-IN')} homes for sale and ${(c.for_rent || 0).toLocaleString('en-IN')} for rent on Magicbricks.
    Prices are medians of live listings; <b>~</b> marks our estimate (rent is about ${(((m.city_yield || 0.03) * 100)).toFixed(1)}% of the price a year here, measured on ${m.pairs || 0} society and BHK pairs).
    ${rated.toLocaleString('en-IN')} have resident ratings. Zones, taluks, metro and map data © OpenStreetMap contributors. Built on the open-source Flat Finder.`;
  $('help-body').innerHTML = `
    <p>Every housing project in ${esc(cityName())} that is listed on Magicbricks, on one map, with its zone and local body, RERA number, nearest open and coming metro, prices and rents. Set what you cannot live without and the list and map show what fits.</p>
    <p><b>Areas</b> compares zones and localities and lists the metro stations being built. <b>Guide</b> has what to check (RERA, khata), the taxes and a cost and EMI calculator.</p>
    <h3>Colours</h3>
    <ul class="legend-list">
      <li><i class="dot match"></i><b>Fits</b>: matches every filter. With a bedroom size set, every bedroom was read from a floor plan and passes.</li>
      <li><i class="dot likely"></i><b>Likely</b>: the bedrooms read so far pass, but not all were read.</li>
      <li><i class="dot probable"></i><b>Probably</b>: plans not read yet; a cautious estimate from the home's size passes.</li>
      <li><i class="dot unknown"></i><b>Not checked</b>: no data for that filter yet, so neither a pass nor a fail.</li>
      <li><i class="dot no"></i>Grey dots are societies that do not fit.</li>
    </ul>
    <h3>Where the numbers come from</h3>
    <p>Prices, rents, ratings and photos: live Magicbricks listings (medians). <b>~</b> marks our estimate, with the working shown on each society. ⚠ marks a listing price that looks like a typo; it is shown but not used for filters.</p>
    <p>Bedroom sizes, most trusted first: checked by hand from builder brochures and ${esc(app.meta.city.rera || 'RERA')} plans, OCR of floor plans, then AI readings (never more than "likely").</p>
    <p>Zones: the five Greater Bengaluru (GBA) city corporations; projects outside GBA limits are "outskirts", with their taluk. RERA numbers: as shown on the listing; verify each on K-RERA. Metro and rail stations, open and under construction, parks, schools, hospitals and malls: OpenStreetMap. Office distances are straight lines; check peak-hour travel time yourself.</p>
    <h3>Tips</h3>
    <p>Press <kbd>/</kbd> to search. Star societies to keep a list on this device and share it as a link. Download what you see as a CSV from the bottom of the list.</p>`;
}

function exportResults() {
  const c = app.crit;
  const cols = ['name', 'locality', 'zone', 'local_body', 'taluk', 'developer', 'verdict', 'type', 'status', 'possession', 'rera_ids', c.mode === 'rent' ? 'rent_from' : 'price_from', 'estimated', 'bhk', 'for_sale', 'for_rent',
    'score', 'resident_rating', 'towers', 'units', ...(c.within ? ['km_to_point'] : []), 'metro_station', 'metro_m', 'coming_metro_station', 'coming_metro_m', 'nearest_park_m', 'url'];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = ranked().map((s) => {
    const p = priceFor(s, c.mode, c.bhk);
    return [s.name, s.locality, s.zone, s.gba || (s.taluk ? 'Outside GBA' : ''), s.taluk, s.developer, app.states.get(s.id), s.kind, s.status, s.possession_date || s.possession, (s.rera_ids || []).join('; ') || (s.rera_n ? `${s.rera_n} (see the project page)` : ''),
      p?.value, p ? p.estimated : '', bhkList(s), s.sale_count, s.rent_count, s.score, s.rating,
      s.towers, s.units, ...(c.within ? [app.dist.get(s.id).toFixed(1)] : []), s.metro?.name, s.metro?.m, s.metro_soon?.name, s.metro_soon?.m, s.nearby.park?.m, `${location.origin}${location.pathname}?city=${app.cityId}&open=${s.id}`];
  });
  const blob = new Blob([[cols, ...rows].map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `real-estate-${app.cityId}-${c.mode}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Downloaded ${plural(rows.length, 'project')}.`);
}

function openDialog(id) {
  const d = $(id);
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
}

// ---------- wiring (once) ----------
function wireStatic() {
  $('city').onchange = () => { location.href = `?city=${encodeURIComponent($('city').value)}`; };
  $('mode').addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (!m || m === app.crit.mode) return;
    app.crit.mode = m;
    applyFilters();
  });
  $('btn-filters').onclick = () => openView('filters');
  $('map-filters').onclick = () => openView('filters');
  $('btn-saved').onclick = () => (app.view === 'saved' ? goBack() : openView('saved'));
  $('btn-help').onclick = () => openDialog('help');
  $('btn-areas').onclick = () => (app.view === 'areas' ? goBack() : app.meta && openView('areas'));
  $('btn-guide').onclick = () => (app.view === 'guide' ? goBack() : app.meta && openGuide());
  for (const id of ['f-back', 'f-done', 's-back', 'd-back', 'a-back', 'g-back']) $(id).onclick = goBack;
  $('areas').addEventListener('click', onAreasClick);
  $('areas').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('tr[data-act]')) onAreasClick(e); });
  $('areas').addEventListener('input', perFrame((e) => {
    if (e.target.id !== 'a-q') return;
    app.areaQ = e.target.value;
    app.areaShown = 40;
    const pos = e.target.selectionStart;
    renderAreas();
    $('a-q').focus();
    $('a-q').setSelectionRange(pos, pos);
  }));
  $('areas').addEventListener('change', (e) => { if (e.target.id === 'a-sort') { app.areaSort = e.target.value; renderAreas(); } });
  $('guide').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sec]');
    if (b) document.getElementById(`g-${b.dataset.sec}`)?.scrollIntoView({ block: 'start' });
  });
  $('detail').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'cost') openGuide('cost', { price: +b.dataset.price, uc: b.dataset.uc === '1' });
    else if (b.dataset.act === 'guide') openGuide(b.dataset.sec);
  });
  $('s-compare').onclick = () => { app.compare = !app.compare; renderSaved(); };
  $('compare').addEventListener('click', (e) => { const b = e.target.closest('[data-act="open"]'); if (b) openDetail(b.dataset.id); });
  $('f-reset').onclick = resetFilters;
  $('sort').onchange = () => { app.sort = $('sort').value; store.set('ff-sort', app.sort); app.shown = PAGE; renderResults(); };
  $('more').onclick = onMore;
  $('pills').addEventListener('click', (e) => {
    if (e.target.closest('[data-reset]')) { resetFilters(); return; }
    const b = e.target.closest('[data-i]');
    if (b) removePill(+b.dataset.i);
  });
  const rowClicks = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'reset') { resetFilters(); return; }
    if (act === 'unknown') { app.showUnknown = true; renderResults(); return; }
    if (act === 'unpill') { removePill(+e.target.closest('[data-i]').dataset.i); return; }
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (!id) return;
    if (act === 'save') toggleSaved(id);
    else if (act === 'open') openDetail(id);
    else if (act === 'close') { $('peek').hidden = true; closeDetailSelection(); }
  };
  $('results').addEventListener('click', rowClicks);
  $('s-list').addEventListener('click', rowClicks);
  $('peek').addEventListener('click', rowClicks);
  if (matchMedia('(hover: hover)').matches) {
    const hov = perFrame((id) => app.map?.hover(id));
    $('results').addEventListener('pointerover', (e) => hov(e.target.closest('.row')?.dataset.id || null));
    $('results').addEventListener('pointerleave', () => hov(null));
  }
  $('d-save').onclick = () => app.selected && toggleSaved(app.selected);
  $('d-share').onclick = shareSociety;
  $('s-only').onchange = () => { app.crit.only = $('s-only').checked && app.saved.length ? [...app.saved] : null; applyFilters(); };
  $('s-share').onclick = async () => {
    const url = `${location.origin}${location.pathname}?city=${app.cityId}&list=${app.saved.join(',')}`;
    toast((await copyText(url)) ? 'Share link copied. It opens this list on any device.' : url, 5000);
  };
  $('s-paste').onclick = () => { $('paste-result').textContent = ''; openDialog('paste'); };
  $('s-clear').onclick = () => {
    if (!confirm('Remove every saved society on this device?')) return;
    app.saved = [];
    store.set(`ff-saved-${app.cityId}`, app.saved);
    renderSavedCount();
    if (app.crit.only) { app.crit.only = null; applyFilters(); }
    renderSaved();
  };
  $('paste-add').onclick = (e) => { e.preventDefault(); addByNames(); };
  $('dl-results').onclick = exportResults;
  $('fab').onclick = () => (app.mapOpen ? goBack() : setMapOpen(true));
  $('m-fit').onclick = () => (app.crit.within ? app.map?.fitOffice() : fitResults());
  $('m-locate').onclick = () => {
    if (!navigator.geolocation) { toast('Location is not available in this browser.'); return; }
    navigator.geolocation.getCurrentPosition((p) => app.map?.showYou(p.coords.latitude, p.coords.longitude),
      () => toast('Could not get your location.'), { enableHighAccuracy: true, timeout: 10000 });
  };
  $('pick-cancel').onclick = () => { app.map?.cancelPick(); $('pick-msg').hidden = true; };
  addEventListener('keydown', (e) => {
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
    if (e.key === '/' && !typing) { e.preventDefault(); $('q').focus(); }
    else if (e.key === 'Escape' && !typing && !document.querySelector('dialog[open]') && (app.view !== 'list' || app.mapOpen)) goBack();
  });
  wide.addEventListener('change', () => {
    document.body.classList.remove('map-open');
    app.mapOpen = false;
    if (wide.matches && app.meta) initMap().then(() => app.map?.resize());
  });
  buildSearch();
  renderSavedCount();
}

boot().catch((e) => { console.error(e); listMessage('Something went wrong while starting the site. Reload the page to try again.'); });
