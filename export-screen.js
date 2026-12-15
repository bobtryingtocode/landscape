// Deal export. It prints numbers already stored. It does not look any up.
// Draft legal sentences are not rendered here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function esc(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function money(n) {
    if (n == null || !Number.isFinite(Number(n))) return null;
    return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function lines(parcel, valueRange, returnsResult) {
    const p = parcel || {};
    const out = ['Landscape export', p.address || 'Parcel'];
    if (p.town) out.push(p.town);
    if (p.demo) out.push('Sample data. The roll numbers on this parcel are made up.');
    const assessedTotal = Number(p.assessed_total);
    const assessedLand = Number(p.assessed_land);
    out.push(assessedTotal > 0
      ? 'Assessed total: ' + money(assessedTotal) + '. From the record stored on this parcel. Not a sale.'
      : 'No assessed total on this parcel.');
    if (assessedLand > 0 && assessedLand !== assessedTotal) out.push('Assessed land: ' + money(assessedLand) + '. This is the land portion only. It is not the assessed total, and it is not a sale.');
    if (p.price_paid != null && p.price_paid !== '' && Number(p.price_paid) > 0) {
      out.push('This parcel\'s own deed: ' + money(Number(p.price_paid)) + (p.year_acquired ? ' (' + p.year_acquired + ').' : '.') + ' Not a comp.');
    } else out.push('No sale price on this parcel.');
    if (!valueRange || !valueRange.count) out.push('Value: No comps. Source unavailable.');
    else out.push('Value estimate from sales you typed: low ' + money(valueRange.low) + ', likely ' + money(valueRange.likely) + ', high ' + money(valueRange.high) + '. ' + valueRange.count + (valueRange.count === 1 ? ' sale.' : ' sales.'));
    const r = returnsResult;
    if (!r || (r.rent == null && r.vacancyPercent == null && r.expenses == null)) {
      out.push('Returns: yearly rent, vacancy, or operating expenses were not entered.');
    } else if (!r.noi) {
      const why = [];
      if (r.rent != null && r.rent < 0) why.push('rent cannot be negative');
      if (r.expenses != null && r.expenses < 0) why.push('operating expenses cannot be negative');
      if (r.vacancyPercent != null && (r.vacancyPercent < 0 || r.vacancyPercent > 100)) why.push('vacancy has to be from 0 to 100');
      if (r.missingIncome && r.missingIncome.length) why.push('still needed: ' + r.missingIncome.join(', '));
      out.push('Returns: net operating income was not calculated. ' + (why.length ? why.join('. ') + '.' : 'The amounts entered cannot be used.'));
    } else {
      out.push('Net operating income: ' + money(r.noi.amount) + '. Estimate from the rent, vacancy, and expenses you typed.');
      if (r.cap) out.push('Cap rate: ' + r.cap.percent + '%.');
      else if (r.price == null) out.push('Cap rate: no price was entered.');
      else if (r.price <= 0) out.push('Cap rate: the price entered is not above zero, so there is no cap rate.');
      else out.push('Cap rate: not available from these amounts.');
      if (r.coc) out.push('Cash-on-cash: ' + r.coc.percent + '%.');
      else if (r.cashIn == null) out.push('Cash-on-cash: the cash you put in was not entered.');
      else if (r.cashIn <= 0) out.push('Cash-on-cash: the cash you put in is not above zero, so there is no cash-on-cash return.');
      else if (r.yearlyLoan == null) out.push('Cash-on-cash: a yearly loan payment was not entered.');
      else if (r.yearlyLoan < 0) out.push('Cash-on-cash: the yearly loan payment cannot be negative.');
      else out.push('Cash-on-cash: not available from these amounts.');
      if (r.coverage) out.push('Debt coverage: ' + r.coverage.ratio + '.');
      else if (r.yearlyLoan == null) out.push('Debt coverage: a yearly loan payment was not entered.');
      else if (r.yearlyLoan <= 0) out.push('Debt coverage: the yearly loan payment is not above zero, so there is no debt coverage.');
      else out.push('Debt coverage: not available from these amounts.');
    }
    out.push('A missing number is left blank. Landscape did not invent it.');
    return out;
  }
  function text(parcel, valueRange, returnsResult) {
    return lines(parcel, valueRange, returnsResult).join('\n');
  }
  function page(parcel, valueRange, returnsResult) {
    const body = lines(parcel, valueRange, returnsResult).map(line => '<p>' + esc(line) + '</p>').join('');
    return '<div class="noprint" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.8rem"><button type="button" class="btn ghost sm" data-go="detail">← Parcel</button></div>'
      + '<h2>Export</h2>'
      + '<div class="card" id="exportOut">' + body
      + '<p class="noprint" style="margin-top:.8rem"><button type="button" class="btn sm" id="exportDownload">Download this text</button></p></div>';
  }
  return { esc, lines, text, page };
});
