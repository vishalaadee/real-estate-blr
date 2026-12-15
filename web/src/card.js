// The society details view. Renders from the small index row at once, then again with the full record
// (links, sources, reviews, photos) when its file arrives.
import { esc, kmLabel, metres } from './dom.js';
import { AMENITY_KEYS, distKm, feetLabel, formatINR, matchUnit, priceFor, roomPasses } from './filters.js';
import { lineDots, lineInfo } from './transit.js';

export const REPO = 'https://github.com/vishalaadee/real-estate-blr';
export const STATE_LABEL = { match: 'Fits your search', likely: 'Likely fits', probable: 'Probably fits (estimated)', unknown: 'Not checked yet', no: "Doesn't fit your filters" };
const NEAR_ROWS = [['rail', 'Railway station'], ['park', 'Park'], ['school', 'School'], ['hospital', 'Hospital'], ['shopping', 'Mall or supermarket']];
const AMEN_LABEL = { squash: 'Squash', pool: 'Pool', gym: 'Gym', club: 'Clubhouse', tennis: 'Tennis', badminton: 'Badminton', jogging: 'Jogging track', kids: 'Kids play' };
const link = (href, text, cls = '') => (href ? `<a${cls ? ` class="${cls}"` : ''} href="${esc(href)}" target="_blank" rel="noopener">${text}</a>` : '');

export function statusShort(st) {
  if (!st) return '';
  return /ready/i.test(st) ? 'Ready to move' : /under|ongoing|launch/i.test(st) ? 'Under construction' : st;
}

export function bhkList(s) {
  const set = new Set();
  for (const u of s.unit_types) if (u.bhk) set.add(u.bhk);
  for (const b of Object.keys(s.prices)) set.add(+b);
  const v = [...set].filter(Boolean).sort((a, b) => a - b);
  return v.length ? `${v.join(', ')} BHK` : '';
}

function priceCell(real, est, rent, flag, rangeFlag) {
  const mo = rent ? '/mo' : '';
  if (real?.median) {
    const why = typeof flag === 'string' ? flag : 'this median looks like a listing typo';
    const range = real.n > 1 ? `${formatINR(real.min)} to ${formatINR(real.max)} · ` : '';
    const n = real.n ? `${real.n} listing${real.n > 1 ? 's' : ''}` : 'median of listings';
    return `<b${flag ? ' class="flagged"' : ''}>${formatINR(real.median)}${mo}</b><span class="fine">${range}${n}${rangeFlag ? ' · some odd listings' : ''}</span>`
      + (flag ? `<span class="fine warn">⚠ ${esc(why)}${est?.value ? `. Our estimate: ~${formatINR(est.value)}${mo}` : ''}</span>` : '');
  }
  if (est?.value) return `<b class="est">~${formatINR(est.value)}${mo}</b><span class="fine">estimate${est.basis ? `: ${esc(est.basis)}` : ''}</span>`;
  return '<span class="fine">no data</span>';
}

function unitLabel(u) {
  if (u.label) return u.label;
  const size = u.super_sqft || u.size_sqft || u.carpet_sqft;
  return [u.bhk ? `${u.bhk} BHK` : 'Unit', size ? `${Math.round(size).toLocaleString('en-IN')} sq ft` : ''].filter(Boolean).join(' ');
}

function bedroomsTable(units, crit) {
  const rooms = crit.room || crit.roomArea;
  const rows = units.filter((u) => !crit.bhk.length || !u.bhk || crit.bhk.includes(u.bhk)).slice(0, 14).map((u) => {
    const v = rooms || crit.minSqft ? matchUnit(u, crit) : null;
    const bad = (r) => (crit.roomArea ? r[0] * r[1] < crit.roomArea : crit.room && !roomPasses(r, crit.room));
    let text;
    if (u.ai) {
      const a = u.ai;
      const bits = [a.min_short != null && `narrowest ${feetLabel(a.min_short)}`, a.long_lb != null && `all at least ${feetLabel(a.long_lb)} long`, a.area_lb != null && `at least ${a.area_lb} sq ft`].filter(Boolean);
      text = `${bits.join(', ') || 'partly read'} <span class="fine">(AI reading of the plan, not confirmed)</span>`;
    } else if (u.bedrooms?.length) {
      text = u.bedrooms.map((r) => `<span class="${bad(r) ? 'fail' : ''}">${feetLabel(r[0])} × ${feetLabel(r[1])}</span>`).join(', ')
        + (u.rooms_complete ? '' : ' <span class="fine">(not every room read)</span>');
    } else if (u.est_short != null) {
      text = `<span class="fine">plan not read · probably at least ${feetLabel(u.est_short)} wide, ~${u.est_area} sq ft</span>`;
    } else text = '<span class="fine">not read yet</span>';
    const src = u.source ? link(u.source, u.confidence === 'primary' ? `plan${u.page ? ` p.${esc(u.page)}` : ''}` : u.confidence === 'ocr' || u.confidence === 'ai' ? 'plan' : 'portal') : '';
    const verdict = v ? `<span class="badge ${v}">${{ unknown: 'unread', probable: 'probably', match: 'fits', no: 'no' }[v] || v}</span>` : '';
    return `<tr><td>${esc(unitLabel(u))}</td><td>${text}</td><td>${verdict}${src ? `<div>${src}</div>` : ''}</td></tr>`;
  });
  return rows.length ? `<table class="units"><thead><tr><th>Home</th><th>Bedrooms</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table>` : '<p class="fine">No unit types listed.</p>';
}

// "What will it really cost?": opens the calculator with this home's price (the cheapest BHK you picked)
function costLink(s, crit) {
  const p = priceFor(s, 'buy', crit.bhk);
  if (!p) return '';
  const uc = /under|launch/i.test(s.status || '') ? 1 : 0;
  return `<p class="cost-link"><button class="linkbtn" data-act="cost" data-price="${Math.round(p.value)}" data-uc="${uc}">Total cost to buy at ${formatINR(p.value)}: stamp duty, registration${uc ? ', GST' : ''} and EMI →</button></p>`;
}

function sparkline(trend) {
  const vals = trend.map((t) => t[1]), lo = Math.min(...vals), hi = Math.max(...vals), w = 160, h = 32;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6)).toFixed(1)}`).join(' ');
  const ch = ((vals.at(-1) - vals[0]) / vals[0]) * 100;
  return `<div class="trend"><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}"/></svg>
    <span class="fine">Price per sq ft ${esc(trend[0][0])} to ${esc(trend.at(-1)[0])}: ₹${vals[0].toLocaleString('en-IN')} to ₹${vals.at(-1).toLocaleString('en-IN')} (${ch >= 0 ? '+' : ''}${ch.toFixed(0)}%)</span></div>`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function monthLabel(ym) {
  const [y, m] = String(ym || '').split('-');
  return y && m ? `${MONTHS[+m - 1] || ''} ${y}`.trim() : y || '';
}

export function zoneLabel(s) {
  if (!s.zone) return '';
  return `${s.zone} Bengaluru${s.gba ? '' : ' (outskirts)'}`;
}

function areaSection(s, city) {
  if (!s.zone && !s.taluk) return '';
  const body = s.gba
    ? `<li><span>Local body<small>Greater Bengaluru Authority (GBA)</small></span><b>${esc(s.gba.replace('Bengaluru ', ''))}</b></li>`
    : `<li><span>Local body<small>outside GBA limits: panchayat, town council or planning authority</small></span><b>Outside GBA</b></li>`;
  const note = s.state && s.state !== 'Karnataka'
    ? `This project is in ${esc(s.state)}: its RERA, stamp duty and property records follow ${esc(s.state)} rules, not Karnataka's.`
    : s.gba ? 'Inside GBA, property records (e-Khata) come from e-Aasthi. Registration needs the final e-Khata.'
      : 'Outside GBA, property records come from the panchayat or town council (E-Swathu). Check the khata and the approving authority before you buy.';
  return `<section><h3>Area and local body</h3><ul class="kv">
      <li><span>Zone</span><b>${esc(zoneLabel(s))}</b></li>${body}
      ${s.taluk ? `<li><span>Taluk</span><b>${esc(s.taluk)}${s.state && s.state !== 'Karnataka' ? `, ${esc(s.state)}` : ''}</b></li>` : ''}
    </ul><p class="fine">${note} <button class="linkbtn" data-act="guide" data-sec="khata">How to check</button></p></section>`;
}

function reraSection(s, f, city) {
  const ids = f.rera_ids || s.rera_ids || [];
  const uc = /under|launch/i.test(s.status || '');
  const url = city.rera_url || 'https://rera.karnataka.gov.in';
  if (!ids.length && s.rera_n) return `<section><h3>RERA</h3><p class="fine">${s.rera_n} registration number${s.rera_n > 1 ? 's' : ''} on the listing; loading…</p></section>`;
  if (!ids.length) {
    return `<section><h3>RERA</h3><p class="fine">${uc
      ? `No RERA number on the listing. A new project with more than 8 homes, or on more than 500 sq m, must be registered before it is sold: ask the builder for the number and check it on ${link(url, esc(city.rera || 'the RERA site'))}.`
      : `No RERA number on the listing. Projects finished before RERA came into force (2017) did not need one; for a newer project, ask for it and check ${link(url, esc(city.rera || 'the RERA site'))}.`}</p></section>`;
  }
  const dated = new Map((f.rera_list || []).map((r) => [r.id, r.date]));
  const rows = ids.slice(0, 6).map((id) => {
    const d = dated.get(id) || (ids.length === 1 ? s.rera_date : null);
    const when = d ? `registered ${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : '';
    return `<li><span><code>${esc(id)}</code>${when ? `<small>${when}</small>` : ''}</span><b>${link(url, 'Verify')}</b></li>`;
  }).join('') + (ids.length > 6 ? `<li><span class="fine">and ${ids.length - 6} more phases</span></li>` : '');
  return `<section><h3>RERA ${ids.length > 1 ? `<span class="fine">(${ids.length} phases)</span>` : ''}</h3><ul class="kv rera">${rows}</ul>
    <p class="fine">As shown on the listing. On ${esc(city.rera || 'RERA')} check the promised completion date, the quarterly progress updates and any complaints before you pay. <button class="linkbtn" data-act="guide" data-sec="rera">What to check</button></p></section>`;
}

function transitSection(s) {
  const rows = [];
  if (s.metro) rows.push(`<li><span>${lineDots(s.metro.lines)}Metro now<small>${esc(s.metro.name)} · ${esc(lineInfo(s.metro))}</small></span><b>${metres(s.metro.m)}</b></li>`);
  else rows.push('<li><span>Metro now<small>no open station within 5 km</small></span><b>–</b></li>');
  if (s.metro_soon && s.metro_soon.m <= 3000) rows.push(`<li><span>${lineDots(s.metro_soon.lines, true)}Metro coming<small>${esc(s.metro_soon.name)} · ${esc(lineInfo(s.metro_soon))}</small></span><b>${metres(s.metro_soon.m)}</b></li>`);
  if (s.rail_soon && s.rail_soon.m <= 3000) rows.push(`<li><span>Suburban rail coming<small>${esc(s.rail_soon.name)} · ${esc(lineInfo({ ...s.rail_soon, kind: 'suburban' }))}</small></span><b>${metres(s.rail_soon.m)}</b></li>`);
  return `<section><h3>Metro and rail</h3><ul class="kv transit">${rows.join('')}</ul><p class="fine">${s.approx ? '<b>Approximate position:</b> the listing gives only the locality, so these distances are rough. ' : ''}Straight-line distance to the station. Opening dates are official targets and have slipped before.</p></section>`;
}

export function renderDetail(s, full, ctx) {
  const { crit, state, office, hubs, city, loading, failed } = ctx;
  const f = full || {};
  const rooms = crit.room || crit.roomArea;
  const showState = state !== 'match' || rooms;
  const badges = [
    showState ? `<span class="badge ${state}">${STATE_LABEL[state]}</span>` : '',
    s.verified ? '<span class="badge match">Bedrooms checked by hand</span>' : s.ai_read ? '<span class="badge likely">Plans read by OCR/AI</span>' : '',
  ].join('');

  const psf = s.psf_range && s.psf_range[0] ? `₹${s.psf_range[0].toLocaleString('en-IN')}${s.psf_range[1] && s.psf_range[1] !== s.psf_range[0] ? ` to ₹${s.psf_range[1].toLocaleString('en-IN')}` : ''}/sq ft` : '';
  const facts = [
    ['Type', f.config_text || s.kind, 'wide'],
    ['Status', [statusShort(s.status), (s.possession_date || s.possession) && !/ready/i.test(s.status || '') ? `possession ${monthLabel(s.possession_date) || s.possession}` : s.possession && `since ${s.possession}`].filter(Boolean).join(', ')],
    ['Zone', zoneLabel(s)], ['Builder price', psf],
    ['Towers', s.towers], ['Homes', s.units && Number(s.units).toLocaleString('en-IN')], ['Land', s.acres && `${s.acres} acres`],
    ['Residents', s.rating ? `★ ${s.rating.toFixed(1)} (${s.rating_count || 0})` : ''],
  ].filter(([, v]) => v).map(([k, v, cls]) => `<div${cls ? ` class="${cls}"` : ''}><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');

  const prices = f.prices || s.prices;
  const priceRows = Object.entries(prices).filter(([b]) => !crit.bhk.length || crit.bhk.includes(+b)).map(([b, p]) =>
    `<tr><th scope="row">${b} BHK${p.psf ? `<span class="fine">₹${p.psf.toLocaleString('en-IN')}/sq ft</span>` : ''}</th><td>${priceCell(p.buy, p.buy_est, false, p.flags?.buy, p.flags?.buy_range)}</td><td>${priceCell(p.rent, p.rent_est, true, p.flags?.rent, p.flags?.rent_range)}</td></tr>`).join('');
  const listings = s.sale_count || s.rent_count ? `${(s.sale_count || 0).toLocaleString('en-IN')} for sale, ${(s.rent_count || 0).toLocaleString('en-IN')} for rent on Magicbricks` : 'No live listings right now';
  const builderRange = !priceRows && (s.price_min || s.price_max) ? `<p>Builder price range: <b>${[s.price_min, s.price_max].filter(Boolean).map(formatINR).join(' to ')}</b></p>` : '';

  const nearestHubs = hubs.length ? hubs.map((h) => ({ ...h, d: distKm(s.lat, s.lng, h.lat, h.lng) })).sort((a, b) => a.d - b.d).slice(0, 3) : [];
  const commute = office || nearestHubs.length ? `<section><h3>Commute</h3><ul class="kv">
      ${office ? `<li><span>${esc(office.name)}</span><b>${kmLabel(distKm(s.lat, s.lng, office.lat, office.lng))}</b></li>` : ''}
      ${nearestHubs.filter((h) => h.name !== office?.name).map((h) => `<li><span>${esc(h.name)}</span><b>${kmLabel(h.d)}</b></li>`).join('')}
    </ul><p class="fine">Straight-line distance. Check travel time at peak hours before you decide.</p></section>` : '';

  const near = f.nearby || s.nearby;
  const nearRows = NEAR_ROWS.filter(([k]) => near[k]).map(([k, l]) => `<li><span>${l}${near[k].name ? `<small>${esc(near[k].name)}</small>` : ''}</span><b>${metres(near[k].m)}</b></li>`).join('');

  const parts = f.score_parts || {};
  const score = s.score != null ? `<div class="score"><b>${s.score}</b><span>/10</span><p class="fine">Overall score: residents' rating 50%, what is close by 30%, amenities 20%.${parts.nearby != null ? ` Here: residents ${parts.residents ?? 'not rated'}, close by ${parts.nearby}, amenities ${parts.amenities}.` : ''}</p></div>` : '';

  const ratingBars = f.ratings && Object.keys(f.ratings).length ? `<div class="bars">${Object.entries(f.ratings).map(([k, v]) => `<div><span>${esc(k)}</span><i style="--w:${(v / 5) * 100}%"></i><b>${v}</b></div>`).join('')}</div>` : '';
  const reviews = f.reviews?.length ? `<div class="reviews">${f.reviews.slice(0, 3).map((r) => `<blockquote>${esc(r.text)}<cite>${esc(r.by || 'Resident')}${r.date ? ` · ${esc(r.date)}` : ''}</cite></blockquote>`).join('')}</div>` : '';

  const want = crit.amenities.flatMap((k) => AMENITY_KEYS[k] || [k.slice(2)]);
  const amenFacts = Object.entries(f.amen_facts || {}).map(([k, x]) => `<span class="hit">${esc(AMEN_LABEL[k] || k)}: ${esc(x.value)}${x.source ? ` (${link(x.source, `p.${esc(x.page)}`)})` : ''}</span>`).join('');
  const amen = s.amenities.map((a) => `<span class="${want.some((w) => a.toLowerCase().includes(w)) ? 'hit' : ''}">${esc(a)}</span>`).join('');

  const photos = f.images?.length ? `<div class="photos">${f.images.slice(0, 12).map((im) => `<a href="${esc(im.full)}" target="_blank" rel="noopener"><img src="${esc(im.thumb)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentElement.remove()"></a>`).join('')}</div>` : '';

  const plans = Object.entries(f.plan_links || {}).map(([b, urls]) => urls.slice(0, 2).map((u, i) => link(u, `${b} BHK plan${urls.length > 1 ? ` ${i + 1}` : ''}`)).join(' ')).join(' ');
  const issue = `${REPO}/issues/new?title=${encodeURIComponent(`Research: ${s.name}`)}&body=${encodeURIComponent(`Please verify room sizes and amenities for ${s.name} (${s.locality || ''}, ${city.name}).\n\nPortal page: ${f.url || ''}\n${f.brochure_url ? `Brochure: ${f.brochure_url}` : ''}`)}`;
  const gmaps = f.gmaps || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name}, ${s.locality || ''}, ${city.name}`)}`;
  const status = failed ? '<p class="state-msg">Could not load the full details. <button class="linkbtn" id="d-retry">Try again</button></p>'
    : loading ? '<p class="fine loading">Loading prices, sources and reviews…</p>' : '';

  return `
    <div class="d-head">
      <h1 class="d-name">${esc(s.name)}</h1>
      <p class="d-sub">${[s.locality, s.developer].filter(Boolean).map(esc).join(' · ')}</p>
      ${badges ? `<div class="badges">${badges}</div>` : ''}
    </div>
    ${photos}
    <dl class="facts">${facts}</dl>
    <div class="d-actions">
      ${link(`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`, 'Directions', 'btn')}
      ${link(gmaps, 'Google Maps and reviews', 'btn')}
      ${link(f.url, 'Listings', 'btn')}
    </div>
    ${status}
    <section><h3>Buy and rent</h3>
      ${priceRows ? `<table class="prices"><thead><tr><th></th><th>Buy</th><th>Rent</th></tr></thead><tbody>${priceRows}</tbody></table>` : builderRange || '<p class="fine">No price data yet.</p>'}
      <p class="fine">${listings}. "~" marks our estimate, not a listing.</p>
      ${f.trend?.length > 1 ? sparkline(f.trend) : ''}
    </section>
    ${costLink(s, crit)}
    ${commute}
    ${transitSection(s)}
    ${reraSection(s, f, city)}
    ${areaSection(s, city)}
    <section><h3>Bedrooms</h3>${bedroomsTable(f.unit_types || s.unit_types, crit)}</section>
    ${nearRows ? `<section><h3>Close by</h3><ul class="kv near">${nearRows}</ul></section>` : ''}
    ${score || ratingBars || reviews ? `<section><h3>Residents and score</h3>${score}${ratingBars}${reviews}</section>` : ''}
    ${amen || amenFacts ? `<section><h3>Amenities <span class="fine">(${s.amenities.length})</span></h3><div class="amen">${amenFacts}${amen}</div></section>` : ''}
    ${f.description ? `<details class="about"><summary>About this project</summary><p>${esc(f.description)}</p></details>` : ''}
    <section class="d-links">
      ${f.brochure_url ? link(f.brochure_url, 'Brochure') : ''}
      ${plans}
      ${!s.verified && full ? link(issue, 'Ask for a bedroom size check') : ''}
    </section>
    <p class="fine">Listings, ratings, photos and RERA numbers: Magicbricks. Close by, metro, zones and taluks: OpenStreetMap.</p>`;
}
