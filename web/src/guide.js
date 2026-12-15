// Buyer's guide for Bengaluru, with a total-cost and an EMI calculator. Rules checked in December 2026; every
// fact links to where it comes from. The calculators are plain functions so they can be tested.
import { esc } from './dom.js';
import { formatINR } from './filters.js';

export const CHECKED = 'December 2026';

// Karnataka stamp duty on a sale: 5%; the first sale of a new flat has lower slabs (2% up to ₹20 lakh, 3% up to ₹45 lakh).
// Duty is on the higher of the price and the guidance value. Cess 10% of the duty, surcharge 2% of the duty in
// Bengaluru, registration fee 2% of the value (since 31 August 2025). GST only on homes under construction.
export function costBreakdown({ price, guidance = 0, newFlat = true, gst = 0.05 }) {
  const value = Math.max(price || 0, guidance || 0);
  const dutyRate = newFlat ? (value <= 20e5 ? 0.02 : value <= 45e5 ? 0.03 : 0.05) : 0.05;
  const duty = value * dutyRate;
  const cess = duty * 0.1;
  const surcharge = duty * 0.02;
  const registration = value * 0.02;
  const gstAmount = (price || 0) * gst;
  const extra = duty + cess + surcharge + registration + gstAmount;
  return {
    value, dutyRate, duty, cess, surcharge, registration, gst: gstAmount, extra,
    total: (price || 0) + extra,
    tds: value >= 50e5 ? (price || 0) * 0.01 : 0, // withheld from what you pay the seller, not extra
  };
}

export function emi(principal, annualRatePct, years) {
  const n = Math.round(years * 12), r = annualRatePct / 1200;
  if (!(principal > 0) || !(n > 0)) return 0;
  if (!r) return principal / n;
  const f = (1 + r) ** n;
  return (principal * r * f) / (f - 1);
}

const L = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;
const SRC = {
  rera: 'https://rera.karnataka.gov.in',
  kaveri: 'https://kaveri.karnataka.gov.in',
  eaasthi: 'https://bbmpeaasthi.karnataka.gov.in',
  eswathu: 'https://eswathu.karnataka.gov.in',
  regfee: 'https://ksandk.com/md/newsletter/karnataka-doubles-property-registration-fee-in-2025/',
  duty: 'https://homefirstindia.com/blog/article/stamp-duty-registration-charges-karnataka',
  gst: 'https://www.brigadegroup.com/blog/residential/gst-impacts-residential-property-prices',
  tds: 'https://taxguru.in/income-tax/tds-property-transactions-transition-form-26qb-form-141.html',
  ekhata: 'https://citizenmatters.in/applying-for-e-khata-in-bengaluru-all-you-need-to-know/',
  eaasthi2: 'https://www.gktoday.in/greater-bengaluru-authority-launches-e-aasthi-2-0/',
  bkhata: 'https://www.oneindia.com/bengaluru/bengaluru-e-khata-delay-property-owners-asked-to-recheck-tax-approvals-as-gba-tightens-rules-7968202.html',
  escrow: 'https://www.brigadegroup.com/blog/residential/understanding-rera-karnataka',
  complaint: 'https://www.bajajfinserv.in/how-to-file-complaints-with-rera-karnataka',
  guidance: 'https://www.newkerala.com/news/a/amid-backlash-over-price-hike-ktaka-govt-likely-639.htm',
  repo: 'https://www.urbanmoney.com/blog/rbi-repo-rate-rises-to-6-impact-on-home-loans-emis-other-loans/',
  sbi: 'https://www.billcut.com/blogs/sbi-home-loan-interest-rate/',
  pink: 'https://thesouthfirst.com/karnataka/namma-metro-begins-trial-runs-on-pink-lines-longest-underground-stretch/',
  blue: 'https://www.oneindia.com/bengaluru/bengaluru-blue-line-metro-trial-runs-begin-on-orr-set-to-open-by-mid-2027-8269355.html',
  blue2: 'https://swarajyamag.com/news-brief/blue-line-metro-trial-operations-move-closer-to-mainline-testing-with-runs-from-byappanahalli-to-kr-puram',
  bsrp: 'https://www.oneindia.com/bengaluru/bengaluru-suburban-rail-project-4-stations-on-25-km-mallige-line-see-construction-progress-8248629.html',
};

export function renderGuide(city) {
  return `
  <p class="lead">What to check, what it costs and what is coming, for a home in ${esc(city.name || 'Bengaluru')}. Rules checked in ${CHECKED}; they change, so confirm the numbers before you pay.</p>
  <nav class="toc" aria-label="On this page">
    ${[['cost', 'Cost calculator'], ['emi', 'EMI'], ['rera', 'RERA'], ['khata', 'Khata'], ['taxes', 'Taxes and fees'], ['metro', 'Metro'], ['links', 'Official sites']]
      .map(([k, l]) => `<button class="chip" data-sec="${k}">${l}</button>`).join('')}
  </nav>

  <section id="g-cost" class="calc">
    <h3>Total cost to buy</h3>
    <div class="calc-grid">
      <label><span>Price of the home</span><input id="c-price" type="number" inputmode="numeric" min="0" step="100000" value="8000000"><small id="c-price-w"></small></label>
      <label><span>Guidance value <span class="fine">(optional)</span></span><input id="c-guid" type="number" inputmode="numeric" min="0" step="100000" placeholder="from Kaveri 2.0"></label>
      <label><span>The home is</span><select id="c-kind">
        <option value="uc">New, under construction (5% GST)</option>
        <option value="uca">New, under construction, affordable (1% GST)</option>
        <option value="ready">New and ready, with OC (no GST)</option>
        <option value="resale">Resale (no GST)</option>
      </select></label>
    </div>
    <table class="calc-out" id="c-out"></table>
    <p class="fine">Builders usually quote GST on top of the price. Affordable means up to ₹45 lakh and up to 60 sq m (646 sq ft) carpet in a metro city (${L(SRC.gst, 'GST rules')}). Not included: home loan fees, legal checks, khata transfer, maintenance deposit, parking and interiors.</p>
  </section>

  <section id="g-emi" class="calc">
    <h3>Home loan EMI</h3>
    <div class="calc-grid">
      <label><span>Loan amount</span><input id="e-amt" type="number" inputmode="numeric" min="0" step="100000" value="6400000"><small id="e-amt-w"></small></label>
      <label><span>Interest rate (% a year)</span><input id="e-rate" type="number" inputmode="decimal" min="0" max="20" step="0.05" value="8.5"></label>
      <label><span>Years</span><input id="e-yrs" type="number" inputmode="numeric" min="1" max="30" step="1" value="20"></label>
    </div>
    <p class="calc-big" id="e-out"></p>
    <p class="fine">The RBI raised the repo rate to 6.00% on 4 December 2026 (${L(SRC.repo, 'report')}); SBI's home loans started at 7.50% a year as of 6 December 2026 (${L(SRC.sbi, 'report')}). Floating rates move with the repo rate.</p>
  </section>

  <section id="g-rera">
    <h3>RERA: check the project first</h3>
    <ul class="ticks">
      <li>Search the project's registration number on ${L(SRC.rera, 'K-RERA')} (rera.karnataka.gov.in). The number on an ad or listing is a claim; the K-RERA page is the record.</li>
      <li>On the project page, read the promised completion date, the quarterly progress updates and any complaints or orders against the builder.</li>
      <li>Builders must keep 70% of buyers' money in a separate escrow account for that project (${L(SRC.escrow, 'source')}).</li>
      <li>A complaint to K-RERA is filed online with a ₹1,000 fee (${L(SRC.complaint, 'how')}).</li>
      <li>In this site, the RERA filter and the numbers on each project come from the listing. Use <b>Verify</b> on a project to open K-RERA.</li>
    </ul>
  </section>

  <section id="g-khata">
    <h3>Khata and the local body</h3>
    <ul class="ticks">
      <li>The Greater Bengaluru Authority (GBA) replaced BBMP in 2025, with five city corporations: North, East, South, West and Central. This site's zones are those corporations; projects outside GBA limits are marked "outskirts" with their taluk.</li>
      <li>Inside GBA, the property record is the e-Khata on ${L(SRC.eaasthi, 'e-Aasthi')}, and a sale deed is registered only with it (${L(SRC.ekhata, 'source')}). GBA launched e-Aasthi 2.0 on 22 September 2026 (${L(SRC.eaasthi2, 'source')}).</li>
      <li>Outside GBA, in panchayat areas, records are on ${L(SRC.eswathu, 'E-Swathu')} (Form 9 and Form 11B).</li>
      <li>Converting a B-Khata to an A-Khata needs municipal approval first, applied for on e-Aasthi (${L(SRC.bkhata, 'source')}). Ask which khata the home has before you pay a token.</li>
      <li>Projects in Hosur and nearby are in Tamil Nadu: Tamil Nadu's RERA, stamp duty and records apply there.</li>
    </ul>
  </section>

  <section id="g-taxes">
    <h3>Taxes and fees, in short</h3>
    <ul class="ticks">
      <li><b>Stamp duty</b>: 5%; for the first sale of a new flat, 2% up to ₹20 lakh and 3% from ₹20 to ₹45 lakh. Plus a cess of 10% of the duty and a surcharge of 2% of the duty in Bengaluru (${L(SRC.duty, 'source')}).</li>
      <li><b>Registration fee</b>: 2% of the value since 31 August 2025, up from 1% (${L(SRC.regfee, 'source')}).</li>
      <li><b>Guidance value</b>: duty is on the higher of the price and the government's guidance value. Look up the value for the address on ${L(SRC.kaveri, 'Kaveri 2.0')}; the state said in November 2026 that it is revising them (${L(SRC.guidance, 'report')}).</li>
      <li><b>GST</b>: 5% on a home under construction, 1% if it counts as affordable, none on a ready home with an occupancy certificate or on a resale (${L(SRC.gst, 'source')}).</li>
      <li><b>TDS</b>: if the price or the stamp duty value is ₹50 lakh or more, the buyer deducts 1% from the payment to the seller and deposits it. Since 1 April 2026 this is section 393(1) of the Income-tax Act 2025, paid with Form 141 (it replaced Form 26QB) (${L(SRC.tds, 'source')}).</li>
    </ul>
  </section>

  <section id="g-metro">
    <h3>Metro and rail that is coming</h3>
    <ul class="ticks">
      <li><b>Pink line, underground</b> (Dairy Circle to Nagawara, 12 stations): trial runs began on 5 December 2026; opening targeted for May 2027 (${L(SRC.pink, 'source')}).</li>
      <li><b>Blue line, Outer Ring Road</b> (Central Silk Board to KR Puram, 13 stations): trial runs began on 24 November 2026; opening targeted for mid-2027 (${L(SRC.blue, 'source')}).</li>
      <li><b>Blue line to the airport</b> (KR Puram, Hebbal, Yelahanka, airport): the full corridor is expected by March 2028 (${L(SRC.blue2, 'source')}).</li>
      <li><b>Suburban rail</b>: the Mallige line (Baiyappanahalli to Chikkabanavara) is targeted for December 2028 and the whole network for March 2030 (${L(SRC.bsrp, 'source')}).</li>
      <li>Targets have slipped many times. Under Filters, "Metro coming within" finds homes near these stations; on Areas, tap a station to see homes around it.</li>
    </ul>
  </section>

  <section id="g-links">
    <h3>Official sites</h3>
    <ul class="links">
      <li>${L(SRC.rera, 'K-RERA')}: registered projects, agents, complaints</li>
      <li>${L(SRC.kaveri, 'Kaveri 2.0')}: guidance value, registration appointments, encumbrance certificate</li>
      <li>${L(SRC.eaasthi, 'e-Aasthi')}: e-Khata inside GBA</li>
      <li>${L(SRC.eswathu, 'E-Swathu')}: panchayat property records</li>
    </ul>
    <p class="fine">This guide is general information, not legal or tax advice. For a purchase, have a property lawyer check the title and approvals.</p>
  </section>`;
}

// Keep the two calculators live. prefill: { price, uc } from a project's card.
export function wireGuide(prefill) {
  const $ = (id) => document.getElementById(id);
  const words = (v) => (v > 0 ? formatINR(v) : '');
  if (prefill?.price) {
    $('c-price').value = Math.round(prefill.price);
    $('c-kind').value = prefill.uc ? 'uc' : 'resale';
    $('e-amt').value = Math.round(prefill.price * 0.8 / 1e5) * 1e5;
  }
  const cost = () => {
    const price = +$('c-price').value || 0, guidance = +$('c-guid').value || 0, kind = $('c-kind').value;
    const r = costBreakdown({ price, guidance, newFlat: kind !== 'resale', gst: kind === 'uc' ? 0.05 : kind === 'uca' ? 0.01 : 0 });
    $('c-price-w').textContent = words(price);
    const row = (k, v, note = '') => `<tr><th scope="row">${k}${note ? `<span class="fine">${note}</span>` : ''}</th><td>${v > 0 ? formatINR(v) : '₹0'}</td></tr>`;
    $('c-out').innerHTML = [
      row('Price', price),
      r.gst ? row('GST', r.gst, kind === 'uca' ? '1% of the price' : '5% of the price') : '',
      row('Stamp duty', r.duty, `${(r.dutyRate * 100).toFixed(0)}% of ${formatINR(r.value)}${guidance > price ? ' (guidance value)' : ''}`),
      row('Cess and surcharge', r.cess + r.surcharge, '10% and 2% of the duty'),
      row('Registration fee', r.registration, '2%'),
      `<tr class="sum"><th scope="row">You pay in all<span class="fine">${((r.extra / (price || 1)) * 100).toFixed(1)}% on top of the price</span></th><td>${formatINR(r.total)}</td></tr>`,
      r.tds ? `<tr><th scope="row">TDS you deduct<span class="fine">1%, from the payment to the seller (not extra)</span></th><td>${formatINR(r.tds)}</td></tr>` : '',
    ].join('');
  };
  const loan = () => {
    const amt = +$('e-amt').value || 0, rate = +$('e-rate').value || 0, yrs = +$('e-yrs').value || 0;
    $('e-amt-w').textContent = words(amt);
    const m = emi(amt, rate, yrs);
    $('e-out').innerHTML = m ? `<b>₹${Math.round(m).toLocaleString('en-IN')}</b> a month<span class="fine">Interest over ${yrs} years: ${formatINR(m * yrs * 12 - amt)}. Total paid: ${formatINR(m * yrs * 12)}.</span>` : '<span class="fine">Enter a loan amount, rate and years.</span>';
  };
  for (const id of ['c-price', 'c-guid', 'c-kind']) $(id).addEventListener('input', cost);
  for (const id of ['e-amt', 'e-rate', 'e-yrs']) $(id).addEventListener('input', loan);
  cost();
  loan();
}
