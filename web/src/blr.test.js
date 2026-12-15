import { describe, expect, it } from 'vitest';
import { DEFAULT_CRITERIA, matchSociety, possessionYear } from './filters.js';
import { costBreakdown, emi } from './guide.js';
import { areaStats, sortLocalities } from './areas.js';
import { lineInfo } from './transit.js';

const soc = (over = {}) => ({ kind: 'apartment', status: 'Ready To Move', amenities: [], amen_facts: {}, unit_types: [], prices: {}, nearby: {}, ...over });
const crit = (over = {}) => ({ ...structuredClone(DEFAULT_CRITERIA), ...over });

describe('Bengaluru filters', () => {
  const east = soc({ zone: 'East', gba: 'Bengaluru East City Corporation', rera_n: 2, metro: { m: 800 }, metro_soon: { m: 2500 } });
  const north = soc({ zone: 'North', gba: null, status: 'Under Construction', possession_date: '2028-06', metro_soon: { m: 900 } });
  it('zones', () => {
    expect(matchSociety(east, crit({ zones: ['East'] }))).toBe('match');
    expect(matchSociety(north, crit({ zones: ['East', 'South'] }))).toBe('no');
    expect(matchSociety(north, crit({ zones: [] }))).toBe('match');
  });
  it('inside GBA and RERA', () => {
    expect(matchSociety(north, crit({ insideGba: true }))).toBe('no');
    expect(matchSociety(east, crit({ insideGba: true, rera: true }))).toBe('match');
    expect(matchSociety(north, crit({ rera: true }))).toBe('no');
    expect(matchSociety(soc({ rera_ids: ['PRM/KA/RERA/1'] }), crit({ rera: true }))).toBe('match'); // full records carry the numbers
  });
  it('open and coming metro distance', () => {
    expect(matchSociety(east, crit({ metroKm: 1 }))).toBe('match');
    expect(matchSociety(north, crit({ metroKm: 3 }))).toBe('no');
    expect(matchSociety(north, crit({ metroSoonKm: 1 }))).toBe('match');
    expect(matchSociety(east, crit({ metroSoonKm: 2 }))).toBe('no');
  });
  it('ready by a year', () => {
    expect(possessionYear(north)).toBe(2028);
    expect(matchSociety(north, crit({ readyBy: 2027 }))).toBe('no');
    expect(matchSociety(north, crit({ readyBy: 2028 }))).toBe('match');
    expect(matchSociety(east, crit({ readyBy: 2026 }))).toBe('match'); // ready already
    expect(matchSociety(soc({ status: 'Under Construction' }), crit({ readyBy: 2030 }))).toBe('no'); // no date: unknown
  });
});

describe('cost calculator', () => {
  it('₹80 lakh flat under construction', () => {
    const r = costBreakdown({ price: 80e5, gst: 0.05 });
    expect(r.dutyRate).toBe(0.05);
    expect(r.duty).toBe(4e5);
    expect(r.cess).toBeCloseTo(4e4);
    expect(r.surcharge).toBeCloseTo(8e3);
    expect(r.registration).toBe(1.6e5);
    expect(r.gst).toBe(4e5);
    expect(r.total).toBeCloseTo(80e5 + 4e5 + 4e4 + 8e3 + 1.6e5 + 4e5);
    expect(r.tds).toBe(8e4);
  });
  it('slabs for a new flat, 5% for a resale, guidance value when higher', () => {
    expect(costBreakdown({ price: 18e5 }).dutyRate).toBe(0.02);
    expect(costBreakdown({ price: 40e5 }).dutyRate).toBe(0.03);
    expect(costBreakdown({ price: 40e5, newFlat: false }).dutyRate).toBe(0.05);
    const g = costBreakdown({ price: 40e5, guidance: 60e5, newFlat: false, gst: 0 });
    expect(g.duty).toBe(3e5);
    expect(g.tds).toBe(4e4); // stamp duty value 60 lakh: TDS applies
    expect(costBreakdown({ price: 40e5, gst: 0 }).tds).toBe(0);
  });
  it('EMI', () => {
    expect(Math.round(emi(50e5, 8.5, 20))).toBe(43391);
    expect(emi(12e5, 0, 10)).toBe(1e4);
    expect(emi(0, 8, 20)).toBe(0);
  });
});

describe('areas', () => {
  const p = (b) => ({ 2: { buy: { median: b }, rent: { median: b / 300 } } });
  const list = [
    soc({ locality: 'Whitefield', zone: 'East', gba: 'x', prices: p(1e7), metro: { m: 900 } }),
    soc({ locality: 'Whitefield', zone: 'East', gba: 'x', prices: p(1.2e7) }),
    soc({ locality: 'Whitefield', zone: 'East', gba: null, prices: p(0.8e7), status: 'Under Construction', rera_n: 1 }),
    soc({ locality: 'Hebbal', zone: 'North', gba: 'y', prices: p(2e7) }),
    soc({ locality: 'Hebbal', zone: 'North', gba: 'y', kind: 'villa', prices: p(9e7) }),
  ];
  it('zone and locality medians use flats with real listings, at least 3', () => {
    const { zones, localities } = areaStats(list);
    const e = zones.find((z) => z.name === 'East');
    expect(e.n).toBe(3);
    expect(e.buy2).toBe(1e7);
    expect(e.uc).toBe(1);
    expect(e.rera).toBe(1);
    expect(e.inGba).toBe(2);
    expect(zones.find((z) => z.name === 'North').buy2).toBe(null); // one flat: too few
    expect(localities.find((l) => l.name === 'Whitefield').metro).toBeCloseTo(1 / 3);
  });
  it('sorts localities', () => {
    const { localities } = areaStats(list);
    expect(sortLocalities(localities, 'n')[0].name).toBe('Whitefield');
    expect(sortLocalities(localities, 'buy2')[0].name).toBe('Whitefield'); // Hebbal has no median: last
    expect(sortLocalities(localities, 'name')[0].name).toBe('Hebbal');
  });
});

describe('transit', () => {
  it('says which stretch and when', () => {
    expect(lineInfo({ name: 'Agara Lake', lines: ['Blue'], status: 'construction', kind: 'metro' })).toMatch(/Silk Board to KR Puram/);
    expect(lineInfo({ name: 'Hebbal', lines: ['Blue'], status: 'construction', kind: 'metro' })).toMatch(/airport/);
    expect(lineInfo({ name: 'Shivajinagar', lines: ['Pink'], status: 'construction', kind: 'metro' })).toMatch(/May 2027/);
    expect(lineInfo({ name: 'Banaswadi', lines: [], status: 'construction', kind: 'suburban' })).toMatch(/Mallige/);
    expect(lineInfo({ name: 'Indiranagar', lines: ['Purple'], status: 'open', kind: 'metro' })).toBe('Purple line');
  });
});
