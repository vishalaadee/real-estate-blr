import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { hydrate } from './data.js';
import { DEFAULT_CRITERIA, matchSociety, priceFor } from './filters.js';

// The website filters the compact app file; the CLI and MCP server filter the full file.
// For every society and a spread of searches, both must give the same verdict and price.
const full = new URL('../public/data/bangalore.json', import.meta.url);
const app = new URL('../public/data/app/bangalore.json', import.meta.url);

describe('compact app data', () => {
  it('filters exactly like the full data', () => {
    if (!existsSync(full) || !existsSync(app)) return; // data not built
    const big = JSON.parse(readFileSync(full)).societies;
    const small = new Map(hydrate(JSON.parse(readFileSync(app))).map((s) => [s.id, s]));
    expect(small.size).toBe(big.length);
    const c = (over) => ({ ...structuredClone(DEFAULT_CRITERIA), ...over });
    const searches = [
      c({}), c({ kinds: [] }), c({ bhk: [3] }), c({ bhk: [2, 3], mode: 'rent', maxRent: 45000 }), c({ maxPrice: 2e7, minPrice: 1e7 }),
      c({ roomArea: 132 }), c({ roomArea: 120, estimates: false, bhk: [3, 4] }), c({ room: { a: 11.25, b: 12.25 }, minSqft: 1620 }),
      c({ amenities: ['pool', 'squash'] }), c({ amenities: ['n:club house'] }), c({ near: ['metro', 'park'] }), c({ ready: true, maxSqft: 1500 }),
      c({ underConstruction: true, minRating: 4 }), c({ localities: ['Whitefield'] }), c({ within: { lat: 12.9698, lng: 77.75, km: 5 } }), c({ q: 'prestige' }),
      c({ zones: ['East', 'North'] }), c({ insideGba: true, rera: true }), c({ metroKm: 1 }), c({ metroSoonKm: 2, zones: ['East'] }), c({ readyBy: 2027 }),
    ];
    let checked = 0;
    for (const s of big) {
      const h = small.get(s.id);
      for (const q of searches) {
        const a = matchSociety(s, q), b = matchSociety(h, q);
        if (a !== b) throw new Error(`${s.name}: ${a} vs ${b} for ${JSON.stringify(q)}`);
        for (const mode of ['buy', 'rent']) {
          const pa = priceFor(s, mode, q.bhk), pb = priceFor(h, mode, q.bhk);
          if ((pa?.value ?? null) !== (pb?.value ?? null) || (pa?.estimated ?? null) !== (pb?.estimated ?? null)) throw new Error(`${s.name}: price ${mode} ${pa?.value} vs ${pb?.value}`);
        }
        checked++;
      }
    }
    expect(checked).toBe(big.length * searches.length);
  });
});
