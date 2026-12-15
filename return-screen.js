// Returns screen. Income figures are whatever the user types.
// A value, payment, or repair total is shown only when that deal already has one.
// Draft legal sentences are not rendered here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeReturn = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function esc(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function money(n) {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function shown(v) {
    return v == null || v === '' ? '' : String(v);
  }
  function pct(n) {
    return n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
  }
  function resultHtml(result) {
    const r = result || {};
    const noi = r.noi ? money(r.noi.amount) : '—';
    const cap = r.cap ? pct(r.cap.percent) : '—';
    const coc = r.coc ? pct(r.coc.percent) : '—';
    const coverage = r.coverage ? String(r.coverage.ratio) : '—';
    const income = r.noi
      ? 'Estimate. Net operating income is yearly rent minus vacancy minus the operating expenses you typed. The loan is not subtracted.'
      : 'No rent result yet. Still needed: ' + ((r.missingIncome && r.missingIncome.length) ? r.missingIncome.join(', ') : 'yearly rent, vacancy, and operating expenses') + '. Blank is not zero. Landscape does not look up rent.';
    const capNote = r.cap ? 'Estimate. ' + r.cap.formula : 'Cap rate stays blank until there is a net operating income and a price.';
    const cocNote = r.coc ? 'Estimate. ' + r.coc.formula : 'Cash-on-cash stays blank until there is a cash flow and the cash you put in.';
    const coverNote = r.coverage ? 'Estimate. ' + r.coverage.formula : 'Debt coverage stays blank until there is a net operating income and a yearly loan payment above zero.';
    return '<div class="card" id="returnOut"><p class="small muted">Estimate</p>'
      + '<div class="kv"><div><span>Net operating income</span><b class="num" id="returnNoi">' + noi + '</b></div>'
      + '<div><span>Cap rate</span><b class="num" id="returnCap">' + cap + '</b></div>'
      + '<div><span>Cash-on-cash</span><b class="num" id="returnCoc">' + coc + '</b></div>'
      + '<div><span>Debt coverage</span><b class="num" id="returnDcr">' + coverage + '</b></div></div>'
      + '<p>' + esc(income) + '</p>'
      + '<p class="small">' + esc(capNote) + '</p>'
      + '<p class="small">' + esc(cocNote) + '</p>'
      + '<p class="small">' + esc(coverNote) + '</p></div>';
  }
  function sourcesHtml(context) {
    const c = context || {};
    const value = c.valueLikely != null
      ? 'Value range you typed: likely ' + money(c.valueLikely) + ' from ' + c.valueCount + (c.valueCount === 1 ? ' sale.' : ' sales.')
      : 'No value range on this parcel yet.';
    const pay = c.yearlyLoan != null
      ? 'Payment you entered: ' + money(c.monthlyPayment) + ' a month, ' + money(c.yearlyLoan) + ' a year. That yearly amount is used below unless you type a different one.'
      : 'No payment is saved on this parcel.';
    const repairs = c.repairTotal != null
      ? 'Repairs you entered: ' + money(c.repairTotal) + '. That is not a yearly operating expense, so it is not subtracted here.'
      : (c.repairNegative
        ? 'A repair amount is negative, so there is no repair total. A repair amount cannot be negative.'
        : (c.repairIncomplete
          ? 'A repair list is saved, but a line is still blank, so there is no repair total.'
          : 'No repair total is saved on this parcel.'));
    return '<div class="card" style="margin-top:1rem"><h3>Already on this deal</h3><p>' + esc(value) + '</p><p>' + esc(pay) + '</p><p>' + esc(repairs) + '</p></div>';
  }
  function formHtml(sheet) {
    const s = sheet || {};
    const priceHint = s.priceSource ? 'From: ' + s.priceSource : 'You type the price. A value range is used only after you have typed sales.';
    const loanHint = s.loanSource ? 'From: ' + s.loanSource : 'You type this. A saved payment is used only when you have already entered one.';
    function field(id, label, value, hint, hintId) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" inputmode="decimal" value="' + esc(shown(value)) + '"><span class="small muted"' + (hintId ? ' id="' + hintId + '"' : '') + '>' + esc(hint) + '</span></div>';
    }
    return '<div class="card" style="margin-top:1rem"><h3>What you type</h3>'
      + '<div class="row">'
      + field('ret-rent', 'Yearly rent', s.rentAnnual, 'You type this. Landscape does not look up rent.')
      + field('ret-vacancy', 'Vacancy %', s.vacancyPercent, 'You type this. Blank is not zero.')
      + '</div><div class="row">'
      + field('ret-expenses', 'Operating expenses per year', s.operatingExpenses, 'Yearly costs of running the property. Not the loan, and not a one-time repair.')
      + field('ret-price', 'Price', s.price, priceHint, 'returnPriceHint')
      + '</div><div class="row">'
      + field('ret-loan', 'Yearly loan payment', s.yearlyLoanPayment, loanHint, 'returnLoanHint')
      + field('ret-cash', 'Cash you put in', s.cashInvested, 'You type this.')
      + '</div></div>';
  }
  function page(parcel, sheet, result, context) {
    const p = parcel || {};
    return '<div class="noprint" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.8rem"><button type="button" class="btn ghost sm" data-go="detail">← Parcel</button></div>'
      + '<h2>' + esc(p.address || 'Returns') + '</h2>'
      + resultHtml(result)
      + sourcesHtml(context)
      + formHtml(sheet);
  }
  return { esc, page, resultHtml };
});
