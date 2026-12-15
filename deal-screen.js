// Deal screen markup. No maths: numbers come from finance.js.
// Draft legal sentences are not rendered here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeDeal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TABS = [
    ['value', 'Value'],
    ['costs', 'Costs'],
    ['returns', 'Returns'],
    ['payment', 'Payment'],
    ['compare', 'Compare'],
  ];
  function esc(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function money(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function field(id, label, value, hint) {
    const shown = value == null ? '' : String(value);
    return '<label class="field" for="' + id + '"><span>' + esc(label) + '</span><input id="' + id + '" inputmode="decimal" value="' + esc(shown) + '">' + (hint ? '<span class="small muted" id="' + id + '-hint">' + esc(hint) + '</span>' : '') + '</label>';
  }
  function resultHtml(result, preset) {
    const pi = result && result.pi;
    const headline = pi ? money(result.monthlyTotal != null ? result.monthlyTotal : pi.payment) : '—';
    const sentence = !pi
      ? ('Still needed before a payment can be shown: ' + ((result && result.missingForPayment) || ['an interest rate']).join(', ') + '.')
      : (result.monthlyTotal != null
        ? 'Estimate. This monthly number adds the housing lines you entered to principal and interest.'
        : 'Estimate. This is principal and interest only. ' + result.missingHousing.join(', ') + ' are not included until you enter them.');
    const cash = result.cashToClose == null
      ? '—'
      : money(result.cashToClose);
    const cashNote = result.cashToClose == null
      ? 'Enter every closing line, including 0, before a total is shown. Still missing: ' + (result.missingCash || []).join(', ') + '.'
      : 'Estimate. Cash you need at closing from the lines you entered.';
    const limit = result.aboveBaseline
      ? 'This loan is above $' + result.baselineLimit.toLocaleString('en-US') + ', the 2026 baseline conforming limit for a one-unit home in most counties (FHFA, 25 November 2025). High-cost counties are higher. This is not a lookup of this county.'
      : '';
    const eighty = result.alreadyAt80
      ? 'The loan already starts at or below 80% of the price.'
      : (result.balanceHits80Month
        ? 'The balance reaches 80% of the price in month ' + result.balanceHits80Month + (result.extraMonthly ? ', including the extra principal you entered' : '') + '. That is a planning figure from your inputs, not a lender cancellation date.'
        : '');
    return '<div class="card" id="dealOut"><p class="small muted">Estimate</p><p class="deal-hero num" id="dealHeadline">' + headline + '</p><p>' + esc(sentence) + '</p>'
      + (pi ? '<div class="kv"><div><span>Principal and interest</span>' + money(pi.payment) + '</div><div><span>Total interest</span>' + money(pi.totalInterest) + '</div><div><span>Loan amount</span>' + money(result.loan) + '</div><div><span>Down payment</span>' + money(result.down) + '</div></div>' : '')
      + '<h3 style="margin-top:1rem">Cash you need at closing</h3><p class="deal-hero num" style="font-size:clamp(1.6rem,6vw,2.4rem)">' + cash + '</p><p class="small">' + esc(cashNote) + '</p>'
      + (limit ? '<p class="small">' + esc(limit) + '</p>' : '')
      + (eighty ? '<p class="small">' + esc(eighty) + '</p>' : '')
      + ((result.rejected && result.rejected.length) ? '<p class="small">These amounts cannot be negative, so they are not used: ' + esc(result.rejected.join(', ')) + '.</p>' : '')
      + (preset ? '<p class="small muted">Preset: ' + esc(preset.label) + '. ' + esc(preset.source) + ' Reviewed ' + esc(preset.reviewed) + '. <a href="' + esc(preset.sourceUrl) + '" target="_blank" rel="noopener">Source</a></p>' : '')
      + '</div>';
  }
  function paymentForm(deal, result, presets) {
    const preset = (presets || []).find(p => p.id === deal.preset) || null;
    const buttons = (presets || []).map(p => '<button type="button" class="btn ghost sm' + (deal.preset === p.id ? ' on' : '') + '" data-preset="' + esc(p.id) + '">' + esc(p.label) + '</button>').join('');
    const usedAssessed = deal.assessedTotal > 0 && deal.priceSource && String(deal.priceSource).indexOf('assessor') >= 0 && deal.price === deal.assessedTotal;
    const assessed = !(deal.assessedTotal > 0)
      ? 'No assessed total on this parcel.'
      : (usedAssessed
        ? 'The purchase price is the assessed total you copied (' + money(deal.assessedTotal) + ').'
        : 'Assessor record shows ' + money(deal.assessedTotal) + '. That is not used as the purchase price.');
    const priceHint = deal.priceSource ? 'From: ' + deal.priceSource : 'You type the purchase price. A listing ask is filled in when the parcel has one.';
    return '<div class="deal-tabs" role="tablist">' + TABS.map(([id, label]) => '<button type="button" class="btn ghost sm' + (id === 'payment' ? ' on' : '') + '" data-dealtab="' + id + '">' + label + '</button>').join('') + '</div>'
      + '<div id="dealPanel">'
      + resultHtml(result, preset)
      + '<div class="card" style="margin-top:1rem"><h3>What moves the payment</h3><div class="deal-presets" style="display:flex;gap:.4rem;flex-wrap:wrap;margin:.4rem 0 .8rem">' + buttons + '</div>'
      + '<div class="deal-grid">'
      + field('deal-price', 'Purchase price', deal.price, priceHint)
      + field('deal-down', 'Down payment %', deal.downPercent, 'From the preset until you change it.')
      + field('deal-rate', 'Interest rate %', deal.annualRatePercent, 'You type this. Landscape does not store a market rate.')
      + field('deal-years', 'Years', deal.years, 'From the preset until you change it.')
      + '</div><p class="small muted" id="dealAssessedNote" style="margin-top:.6rem">' + esc(assessed) + '</p>'
      + '<p class="small"><button type="button" class="btn ghost sm" id="dealUseAssessed">Use the assessed total as the price</button></p>'
      + '<details class="deal-more" style="margin-top:.8rem"><summary>Show all assumptions</summary><div class="deal-grid" style="margin-top:.7rem">'
      + field('deal-tax', 'Property tax per year', deal.taxAnnual, 'Source unavailable on this record. Enter the yearly tax, or 0.')
      + field('deal-ins', 'Home insurance per month', deal.insuranceMonthly, 'You type this.')
      + field('deal-mi', 'Mortgage insurance per month', deal.mortgageInsuranceMonthly, 'You type this. A preset does not fill in a premium.')
      + field('deal-hoa', 'Association fees per month', deal.hoaMonthly, 'You type this.')
      + field('deal-flood', 'Flood insurance per month', deal.floodMonthly, 'You type this.')
      + field('deal-close', 'Closing costs', deal.closingCosts, 'You type this.')
      + field('deal-prepay', 'Prepaid items', deal.prepaids, 'You type this.')
      + field('deal-reserve', 'Reserves the lender holds', deal.reserves, 'You type this.')
      + field('deal-credit', 'Seller credits', deal.sellerCredits, 'You type this. Subtracted from cash at closing.')
      + field('deal-points', 'Points', deal.points, 'Each point is 1% of the loan amount. Enter 0 if you are not paying points.')
      + field('deal-extra', 'Extra principal per month', deal.extraMonthly, 'Optional. Blank means no extra payment.')
      + '</div></details></div></div>';
  }
  function otherTab(name) {
    return '<div class="deal-tabs" role="tablist">' + TABS.map(([id, label]) => '<button type="button" class="btn ghost sm' + (id === name ? ' on' : '') + '" data-dealtab="' + id + '">' + label + '</button>').join('') + '</div>'
      + '<div class="card"><h3>' + esc(TABS.find(([id]) => id === name)[1]) + '</h3><p>Not in this version. No numbers are filled in.</p></div>';
  }
  function syncDeal(deal, parcel) {
    const next = Object.assign({}, deal);
    next.assessedTotal = parcel && parcel.assessed_total || 0;
    const ask = parcel && parcel.listed && parcel.ask > 0 ? parcel.ask : null;
    if (next.priceSource === 'Listing ask') {
      if (ask != null) next.price = ask;
      else { next.price = null; next.priceSource = ''; }
    } else if (!next.priceSource && next.price == null && ask != null) {
      next.price = ask;
      next.priceSource = 'Listing ask';
    }
    return next;
  }
  return { TABS, paymentForm, otherTab, esc, syncDeal };
});
