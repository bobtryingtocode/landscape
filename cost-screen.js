// Repair-cost screen. Numbers the user types are added in finance.js.
// The published new-home table is shown as a citation. It is not copied into the total.
// Draft legal sentences are not rendered here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeCost = api;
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
  function resultHtml(result) {
    const total = result && result.total != null ? money(result.total) : '—';
    const sentence = result && result.total != null
      ? result.note
      : (result && result.rows && result.rows.length
        ? (result.note + (result.missing && result.missing.length ? ' Still missing: ' + result.missing.join(', ') + '.' : ''))
        : 'No repair costs. Source unavailable. Type the repairs you know. Landscape does not fill in a price.');
    return '<div class="card" id="costOut"><p class="small muted">Estimate</p><p class="num cost-hero" id="costTotal">' + total + '</p><p>' + esc(sentence) + '</p></div>';
  }
  function linesHtml(sheet) {
    const lines = (sheet && sheet.lines) || [];
    const rows = lines.map((line, i) => {
      return '<div class="card" style="margin-top:.6rem"><div class="row">'
        + '<div class="field"><label for="cost-label-' + i + '">Repair</label><input id="cost-label-' + i + '" value="' + esc(shown(line.label)) + '" placeholder="Roof, septic, kitchen"></div>'
        + '<div class="field"><label for="cost-amount-' + i + '">Amount</label><input id="cost-amount-' + i + '" inputmode="decimal" value="' + esc(shown(line.amount)) + '" placeholder="Leave blank if unknown"></div>'
        + '</div><p style="margin:.4rem 0 0"><button type="button" class="btn ghost sm" data-cost-remove="' + i + '">Remove</button></p></div>';
    }).join('');
    return '<div class="card" style="margin-top:1rem"><h3>Repairs you type</h3>'
      + '<p class="small muted">Each amount is yours. Enter 0 if a line costs nothing. A blank line stays out of the total.</p>'
      + rows
      + '<p style="margin-top:.7rem"><button type="button" class="btn sm" id="costAdd">Add a repair</button></p></div>';
  }
  function referenceHtml(table) {
    const ref = table || {};
    const rows = (ref.lines || []).map(line => '<tr><td>' + esc(line.label) + '</td><td class="num">' + money(line.amount) + '</td></tr>').join('');
    return '<details class="card" style="margin-top:1rem"><summary>National average for building a new home, not a repair quote</summary>'
      + '<p class="small" style="margin-top:.7rem">Estimate. ' + esc(ref.source) + ' Reviewed ' + esc(ref.reviewed) + '.</p>'
      + '<p class="small">These figures are not added to your total. There is no public repair price for this parcel, so that line stays blank until you type it.</p>'
      + '<div class="tblwrap"><table><tr><th>New-home stage</th><th>National average</th></tr>' + rows
      + '<tr><td>Total construction cost</td><td class="num">' + money(ref.total) + '</td></tr></table></div>'
      + (ref.sourceUrl ? '<p class="small"><a href="' + esc(ref.sourceUrl) + '" target="_blank" rel="noopener">Source</a></p>' : '')
      + '</details>';
  }
  function page(parcel, sheet, result, table) {
    const p = parcel || {};
    const demo = p.demo ? '<p class="small">This parcel is sample data. It has no repair quote.</p>' : '';
    return '<div class="noprint" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.8rem"><button type="button" class="btn ghost sm" data-go="detail">← Parcel</button></div>'
      + '<h2>' + esc(p.address || 'Costs') + '</h2>'
      + resultHtml(result)
      + '<div class="card" style="margin-top:1rem"><h3>Already on this parcel</h3>'
      + demo
      + '<p>No repair figure on this parcel. County rolls and Regrid do not include a repair estimate here.</p></div>'
      + linesHtml(sheet)
      + referenceHtml(table);
  }
  return { esc, page, resultHtml };
});
