import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseArgs, parseFeet, parsePrice, search } from './flatfinder.mjs';

it('reads feet and prices', () => {
  expect(parseFeet("11'3")).toBe(11.25);
  expect(parseFeet('11.25')).toBe(11.25);
  expect(parsePrice('3cr')).toBe(3e7);
  expect(parsePrice('90L')).toBe(9e6);
});

it('searches the Bengaluru data with the website\'s filters', () => {
  const city = JSON.parse(readFileSync(new URL('../web/public/data/bangalore.json', import.meta.url)));
  const o = parseArgs(['--bhk', '2,3', '--max-price', '2cr']);
  const rows = search(city, o);
  expect(rows.length > 0).toBe(true);
  expect(rows.every((r) => r.v === 'match')).toBe(true);
  expect(rows.every((r) => r.s.unit_types.some((u) => [2, 3].includes(u.bhk)) || r.s.unit_types.length === 0)).toBe(true);
  const ready = search(city, parseArgs(['--ready']));
  expect(ready.every((r) => /ready/i.test(r.s.status || ''))).toBe(true);
});

it('reads monthly rent', () => {
  expect(parsePrice('80k')).toBe(80000);
  expect(parseArgs(['--max-rent', '80k']).crit).toMatchObject({ mode: 'rent', maxRent: 80000 });
});
