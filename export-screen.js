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
    out.push(p.assessed_total > 0
      ? 'Assessed total: ' + money(p.assessed_total) + '. From the record stored on this parcel. Not a sale.'
      : 'No assessed total on this parcel.');
    if (p.price_paid != null && p.price_paid !== '' && Number.isFinite(Number(p.price_paid))) {
      out.push('This parcel\'s own deed: ' + money(Number(p.price_paid)) + (p.year_acquired ? ' (' + p.year_acquired + ').' : '.') + ' Not a comp.');
    } else out.push('No sale price on this parcel.');
    if (!valueRange || !valueRange.count) out.push('Value: No comps. Source unavailable.');
    else out.push('Value estimate from sales you typed: low ' + money(valueRange.low) + ', likely ' + money(valueRange.likely) + ', high ' + money(valueRange.high) + '. ' + valueRange.count + (valueRange.count === 1 ? ' sale.' : ' sales.'));
    const r = returnsResult;
    if (!r || !r.noi) out.push('Returns: yearly rent, vacancy, or operating expenses were not entered.');
    else {
      out.push('Net operating income: ' + money(r.noi.amount) + '. Estimate from the rent, vacancy, and expenses you typed.');
      out.push(r.cap ? 'Cap rate: ' + r.cap.percent + '%.' : 'Cap rate: no price was available.');
      out.push(r.coc ? 'Cash-on-cash: ' + r.coc.percent + '%.' : 'Cash-on-cash: the cash you put in, or the loan payment, was not entered.');
      out.push(r.coverage ? 'Debt coverage: ' + r.coverage.ratio + '.' : 'Debt coverage: a yearly loan payment was not entered.');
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
