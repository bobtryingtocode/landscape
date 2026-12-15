// New-build cost screen. The national table is the NAHB 2024 survey.
// It is not copied into this parcel's budget unless the user chooses that figure.
// Draft legal sentences are not rendered here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeBuild = api;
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
  function surveyHtml(table, parcel) {
    const ref = table || {};
    const stages = (ref.stages || []).map(stage => {
      const items = (stage.items || []).map(item => '<tr><td class="small">' + esc(item.label) + '</td><td class="num small">' + money(item.amount) + '</td></tr>').join('');
      return '<tr><td>' + esc(stage.label) + '</td><td class="num">' + money(stage.amount) + '</td></tr>' + items;
    }).join('');
    const sale = (ref.saleLines || []).map(line => '<tr><td>' + esc(line.label) + '</td><td class="num">' + money(line.amount) + '</td></tr>').join('');
    const sqft = parcel && parcel.sqft > 0
      ? 'Living area on this record: ' + Number(parcel.sqft).toLocaleString('en-US') + ' sq ft. '
      : 'No living area on this record. ';
    return '<div class="card"><p class="small muted">Estimate</p>'
      + '<p class="num cost-hero" id="buildNational">' + money(ref.constructionTotal) + '</p>'
      + '<p>National average construction cost for a new single-family home in 2024. Not this parcel. ' + esc(ref.perSqftNote) + ' in that survey, for the average house of ' + Number(ref.averageSqft).toLocaleString('en-US') + ' sq ft. Landscape does not multiply that rate by this parcel.</p>'
      + '<p class="small">' + esc(sqft) + 'The survey average lot is ' + Number(ref.averageLotSqft).toLocaleString('en-US') + ' sq ft, from ' + ref.builders + ' builders. ' + esc(ref.source) + ' Reviewed ' + esc(ref.reviewed) + '. Rounding means the parts may not add to the totals.</p>'
      + '<div class="tblwrap"><table><tr><th>Construction stage</th><th>National average</th></tr>' + stages
      + '<tr><td>Total construction cost</td><td class="num">' + money(ref.constructionTotal) + '</td></tr></table></div>'
      + '<h3 style="margin-top:1rem">Also in that survey, not construction cost</h3>'
      + '<div class="tblwrap"><table><tr><th>Sale-price item</th><th>National average</th></tr>' + sale
      + '<tr><td>Total sales price</td><td class="num">' + money(ref.salePrice) + '</td></tr></table></div>'
      + (ref.sourceUrl ? '<p class="small"><a href="' + esc(ref.sourceUrl) + '" target="_blank" rel="noopener">Source</a></p>' : '')
      + '</div>';
  }
  function yoursHtml(sheet, result) {
    const s = sheet || {};
    const total = result && result.total != null ? money(result.total) : '—';
    const sentence = result && result.total != null
      ? result.note + (s.budgetSource ? ' From: ' + s.budgetSource + '.' : '')
      : ((result && result.note) || 'No build cost for this parcel.') + ' The national average above is not used until you choose it or type your own number.';
    return '<div class="card" id="buildOut" style="margin-top:1rem"><h3>This parcel</h3>'
      + '<p class="num cost-hero" id="buildYours">' + total + '</p>'
      + '<p id="buildSentence">' + esc(sentence) + '</p></div>';
  }
  function formHtml(sheet) {
    const s = sheet || {};
    const lines = (s.lines || []).map((line, i) => {
      return '<div class="row" style="margin-top:.5rem">'
        + '<div class="field"><label for="build-label-' + i + '">Extra cost</label><input id="build-label-' + i + '" value="' + esc(shown(line.label)) + '" placeholder="Something the survey does not name"></div>'
        + '<div class="field"><label for="build-amount-' + i + '">Amount</label><input id="build-amount-' + i + '" inputmode="decimal" value="' + esc(shown(line.amount)) + '" placeholder="Leave blank if unknown"></div>'
        + '</div><p><button type="button" class="btn ghost sm" data-build-remove="' + i + '">Remove</button></p>';
    }).join('');
    return '<div class="card" style="margin-top:1rem"><h3>Your numbers</h3>'
      + '<div class="field"><label for="build-budget">Your construction budget</label><input id="build-budget" inputmode="decimal" value="' + esc(shown(s.budget)) + '"><span class="small muted" id="buildBudgetHint">' + esc(s.budgetSource ? 'From: ' + s.budgetSource : 'Blank until you type a number or choose the national average.') + '</span></div>'
      + '<p style="margin-top:.6rem"><button type="button" class="btn ghost sm" id="buildUseNational">Use the $428,215 national average</button></p>'
      + lines
      + '<p style="margin-top:.7rem"><button type="button" class="btn sm" id="buildAdd">Add a cost the survey does not name</button></p></div>';
  }
  function page(parcel, sheet, result, table) {
    const p = parcel || {};
    const demo = p.demo ? '<p class="small">This parcel is sample data. The survey figures are the published national averages.</p>' : '';
    return '<div class="noprint" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.8rem"><button type="button" class="btn ghost sm" data-go="detail">← Parcel</button></div>'
      + '<h2>' + esc(p.address || 'Build') + '</h2>'
      + demo
      + surveyHtml(table, p)
      + yoursHtml(sheet, result)
      + formHtml(sheet);
  }
  return { esc, page, yoursHtml };
});
