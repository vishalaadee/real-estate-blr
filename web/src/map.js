// The map: a flat, light street map with one dot per society. Loaded on demand (see main.js), so the list
// works before, and without, the map library. No globe, 3D, satellite imagery, fog or animations.
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { LINE_COLORS, RAIL_COLOR } from './transit.js';

const STYLE = 'https://tiles.openfreemap.org/styles/positron'; // free, no key, OpenStreetMap data
export const COLORS = { match: '#e8590c', likely: '#f59f00', probable: '#fcc419', unknown: '#ffffff', no: '#adb5bd' };
const RANK = { match: 4, likely: 3, probable: 2, unknown: 1, no: 0 };
const byState = (vals, fallback) => ['match', ['get', 'st'], ...Object.entries(vals).flat(), fallback];
const radius = (no, unknown, other) => byState({ no, unknown }, other);

function stationGeo(stations) {
  return { type: 'FeatureCollection', features: (stations || []).map((t) => ({
    type: 'Feature',
    properties: { name: t.status === 'open' ? t.name : `${t.name} (${t.kind === 'suburban' ? 'suburban rail' : 'metro'}, coming)`, open: t.status === 'open' ? 1 : 0,
      color: t.kind === 'suburban' ? RAIL_COLOR : LINE_COLORS[t.lines[0]] || RAIL_COLOR, rail: t.kind === 'suburban' ? 1 : 0 },
    geometry: { type: 'Point', coordinates: [t.lng, t.lat] },
  })) };
}

export function createMap(el, { view, onClick, onHover, hoverHtml, stations = [], zonesUrl = null }) {
  // view: [south, west, north, east]
  const map = new maplibregl.Map({
    container: el,
    style: STYLE,
    bounds: [[view[1], view[0]], [view[3], view[2]]],
    fitBoundsOptions: { padding: 16 },
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    maxPitch: 0,
    renderWorldCopies: false,
    fadeDuration: 0, // labels appear at once instead of fading
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2), // 3x phone screens cost a lot for little gain
    refreshExpiredTiles: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

  let loaded = false, data = { type: 'FeatureCollection', features: [] }, office = null, sel = null, hov = null, picking = null;
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'hover-pop', maxWidth: '260px' });
  let officeMarker = null, youMarker = null;

  const ready = new Promise((resolve) => map.on('load', () => {
    loaded = true;
    // zones (GBA city corporations) and metro / suburban rail stations, under the society dots
    if (zonesUrl) {
      map.addSource('zones', { type: 'geojson', data: zonesUrl });
      map.addLayer({ id: 'zones-line', type: 'line', source: 'zones', paint: { 'line-color': '#5c7cfa', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 2], 'line-opacity': 0.55 } });
      map.addLayer({ id: 'zones-label', type: 'symbol', source: 'zones', maxzoom: 12.5,
        layout: { 'text-field': ['get', 'zone'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-transform': 'uppercase', 'text-letter-spacing': 0.12 },
        paint: { 'text-color': '#4263eb', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6, 'text-opacity': 0.8 } });
    }
    map.addSource('stations', { type: 'geojson', data: stationGeo(stations) });
    map.addLayer({ id: 'st-soon', type: 'circle', source: 'stations', filter: ['==', ['get', 'open'], 0],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 15, 6], 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 15, 2.5], 'circle-stroke-opacity': 0.75 } });
    map.addLayer({ id: 'st-open', type: 'circle', source: 'stations', filter: ['==', ['get', 'open'], 1],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 7], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 15, 2] } });
    map.addLayer({ id: 'st-label', type: 'symbol', source: 'stations', minzoom: 12.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Italic'], 'text-size': 11, 'text-anchor': 'bottom', 'text-offset': [0, -0.8],
        'text-max-width': 10, 'text-optional': true },
      paint: { 'text-color': ['get', 'color'], 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 } });
    map.addSource('pts', { type: 'geojson', data, promoteId: 'sid' });
    map.addSource('office', { type: 'geojson', data: officeGeo() });
    map.addLayer({ id: 'office-fill', type: 'fill', source: 'office', paint: { 'fill-color': '#1c7ed6', 'fill-opacity': 0.05 } });
    map.addLayer({ id: 'office-line', type: 'line', source: 'office', paint: { 'line-color': '#1c7ed6', 'line-width': 1.5, 'line-dasharray': [3, 2] } });
    map.addLayer({
      id: 'pts', type: 'circle', source: 'pts',
      layout: { 'circle-sort-key': ['get', 'r'] }, // matches drawn on top
      paint: {
        'circle-color': byState(COLORS, COLORS.no),
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, radius(1.6, 2.6, 3.6), 13, radius(3, 4.5, 6.5), 16, radius(4, 6, 9)],
        'circle-stroke-color': byState({ unknown: '#868e96', no: 'rgba(0,0,0,0)' }, '#ffffff'),
        'circle-stroke-width': byState({ no: 0 }, 1.2),
        'circle-opacity': byState({ no: 0.5 }, 1),
      },
    });
    map.addLayer({ id: 'pts-hover', type: 'circle', source: 'pts', filter: ['==', ['get', 'sid'], ''],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 6, 16, 12], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#212529', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'pts-sel', type: 'circle', source: 'pts', filter: ['==', ['get', 'sid'], sel || ''],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 7, 16, 13], 'circle-color': byState(COLORS, COLORS.no), 'circle-stroke-color': '#212529', 'circle-stroke-width': 3 } });
    map.addLayer({ id: 'pts-label', type: 'symbol', source: 'pts', minzoom: 13.5, filter: ['>=', ['get', 'r'], 2],
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.9],
        'text-max-width': 9, 'text-optional': true, 'symbol-sort-key': ['-', 10, ['get', 'r']] },
      paint: { 'text-color': '#343a40', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 } });
    resolve();
  }));

  // Taps: the dots are small, so take the best dot within a finger's width of the tap.
  map.on('click', (e) => {
    if (picking) { const done = picking; picking = null; map.getCanvas().style.cursor = ''; done({ lat: e.lngLat.lat, lng: e.lngLat.lng }); return; }
    if (!loaded) return;
    const p = e.point, pad = 14;
    const hits = map.queryRenderedFeatures([[p.x - pad, p.y - pad], [p.x + pad, p.y + pad]], { layers: ['pts'] });
    if (!hits.length) { onClick(null); return; }
    const d2 = (f) => { const q = map.project(f.geometry.coordinates); return (q.x - p.x) ** 2 + (q.y - p.y) ** 2; };
    hits.sort((a, b) => b.properties.r - a.properties.r || d2(a) - d2(b));
    onClick(hits[0].properties.sid);
  });

  // Hover (mouse only): outline the dot and show its name and price.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    map.on('mousemove', 'pts', (e) => {
      if (picking) return;
      const f = e.features.sort((a, b) => b.properties.r - a.properties.r)[0];
      map.getCanvas().style.cursor = 'pointer';
      if (f.properties.sid === hov) return;
      hov = f.properties.sid;
      map.setFilter('pts-hover', ['==', ['get', 'sid'], hov]);
      popup.setLngLat(f.geometry.coordinates).setHTML(hoverHtml(hov)).addTo(map);
      onHover?.(hov);
    });
    map.on('mouseleave', 'pts', () => {
      if (!picking) map.getCanvas().style.cursor = '';
      hov = null;
      map.setFilter('pts-hover', ['==', ['get', 'sid'], '']);
      popup.remove();
      onHover?.(null);
    });
  }

  function officeGeo() {
    if (!office) return { type: 'FeatureCollection', features: [] };
    const n = 64, ring = [];
    const dLat = office.km / 110.574, dLng = office.km / (111.32 * Math.cos((office.lat * Math.PI) / 180));
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * 2 * Math.PI;
      ring.push([office.lng + dLng * Math.cos(a), office.lat + dLat * Math.sin(a)]);
    }
    return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] };
  }

  const pad = () => (window.innerWidth < 760 ? 40 : 60);

  return {
    ready,
    // societies: [{id, name, lat, lng}], states: Map(id -> state)
    setData(societies, states) {
      data = { type: 'FeatureCollection', features: societies.map((s) => {
        const st = states.get(s.id) || 'no';
        return { type: 'Feature', properties: { sid: s.id, name: s.name, st, r: RANK[st] }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } };
      }) };
      if (loaded) map.getSource('pts').setData(data);
    },
    updateStates(states) {
      for (const f of data.features) {
        const st = states.get(f.properties.sid) || 'no';
        f.properties.st = st;
        f.properties.r = RANK[st];
      }
      if (loaded) map.getSource('pts').setData(data);
    },
    // move: bring the dot into view (from the list or search). A tap on the map itself does not move it.
    select(sid, at, move = true) {
      sel = sid;
      if (loaded) map.setFilter('pts-sel', ['==', ['get', 'sid'], sid || '']);
      if (sid && at && move) {
        const visible = map.getBounds().contains([at.lng, at.lat]) && map.getZoom() >= 13;
        if (!visible) map.easeTo({ center: [at.lng, at.lat], zoom: Math.max(map.getZoom(), 14), duration: 450 });
      }
    },
    hover(sid) {
      if (!loaded) return;
      map.setFilter('pts-hover', ['==', ['get', 'sid'], sid || '']);
    },
    fit(points, maxZoom = 15) {
      if (!points.length) return;
      if (points.length === 1) { map.easeTo({ center: points[0], zoom: Math.max(map.getZoom(), 14), duration: 450 }); return; }
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const [x, y] of points) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
      map.fitBounds([[w, s], [e, n]], { padding: pad(), maxZoom, duration: 450 });
    },
    showView(v) { map.fitBounds([[v[1], v[0]], [v[3], v[2]]], { padding: 16, duration: 0 }); },
    setOffice(o) {
      office = o;
      if (loaded) map.getSource('office').setData(officeGeo());
      if (!o) { officeMarker?.remove(); officeMarker = null; return; }
      if (!officeMarker) {
        const pin = document.createElement('div');
        pin.className = 'office-pin';
        pin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21V5l8-2v18M12 8h8v13M7 8h2M7 12h2M7 16h2M15 12h2M15 16h2"/></svg>';
        officeMarker = new maplibregl.Marker({ element: pin, anchor: 'center' });
      }
      officeMarker.setLngLat([o.lng, o.lat]).addTo(map);
    },
    fitOffice() {
      if (!office) return;
      const d = office.km / 110.574, e = office.km / (111.32 * Math.cos((office.lat * Math.PI) / 180));
      map.fitBounds([[office.lng - e, office.lat - d], [office.lng + e, office.lat + d]], { padding: pad(), duration: 450 });
    },
    pick() {
      map.getCanvas().style.cursor = 'crosshair';
      popup.remove();
      return new Promise((resolve) => { picking = resolve; });
    },
    cancelPick() { if (picking) { picking(null); picking = null; map.getCanvas().style.cursor = ''; } },
    showYou(lat, lng) {
      if (!youMarker) { const el2 = document.createElement('div'); el2.className = 'you'; youMarker = new maplibregl.Marker({ element: el2 }); }
      youMarker.setLngLat([lng, lat]).addTo(map);
      map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 13.5), duration: 450 });
    },
    resize() { map.resize(); },
    map,
  };
}
