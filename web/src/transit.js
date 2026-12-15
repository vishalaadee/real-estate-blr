// Metro and suburban rail: line colours and what is known about opening dates (checked December 2026).
// Small and dependency-free, so the list and the detail card can use it without loading the map.

export const LINE_COLORS = { Purple: '#8e24aa', Green: '#0b8a3e', Yellow: '#d4a600', Pink: '#e6399b', Blue: '#1c64d8', Orange: '#e8590c', Red: '#c92a2a' };
export const RAIL_COLOR = '#495057';

// Blue line phase 2A runs along the Outer Ring Road, Central Silk Board to KR Puram; the rest (2B) goes on to the airport.
const BLUE_2A = ['silk board', 'hsr layout', 'agara', 'ibbalur', 'bellandur', 'kadubeesanahalli', 'kodibisanahalli', 'marathahalli', 'isro', 'doddanakundi',
  'doddanekundi', 'drdo', 'saraswathi nagar', 'krishnarajapuram', 'kr puram', 'k r puram'];
// Suburban rail: Mallige line (corridor 2) and Kanaka line (corridor 4)
const MALLIGE = ['chikkabanavara', 'myadarahalli', 'shettyhalli', 'jalahalli', 'muthyala', 'mathikere', 'yesvantpur', 'yeshwanthpur', 'hebbal', 'kanakanagar',
  'nagawara', 'kaveri nagar', 'sevanagar', 'banaswadi', 'kasturinagar', 'baiyappanahalli', 'benniganahalli'];

export function lineInfo(t) {
  if (!t) return '';
  const n = t.name.toLowerCase();
  if (t.kind === 'suburban') {
    return MALLIGE.some((w) => n.includes(w)) ? 'Suburban rail, Mallige line: targeted for December 2028' : 'Suburban rail, Kanaka line: after the Mallige line (whole network targeted for March 2030)';
  }
  if (t.status === 'open') return `${t.lines.join(' and ')} line${t.lines.length > 1 ? 's' : ''}`;
  if (t.lines.includes('Pink')) return 'Pink line, underground part: trial runs since 5 December 2026, opening targeted for May 2027';
  if (t.lines.includes('Blue')) {
    return BLUE_2A.some((w) => n.includes(w))
      ? 'Blue line, Silk Board to KR Puram: trial runs since 24 November 2026, opening targeted for mid-2027'
      : 'Blue line, KR Puram to the airport: opening targeted for 2027 to March 2028, in stages';
  }
  if (t.lines.length) return `${t.lines.join(' and ')} line (phase 3): under construction, no firm opening date`;
  return 'Under construction';
}

export const lineDots = (lines = [], soon = false) =>
  lines.map((l) => `<i class="ln${soon ? ' soon' : ''}" style="--c:${LINE_COLORS[l] || RAIL_COLOR}" title="${l} line"></i>`).join('');
