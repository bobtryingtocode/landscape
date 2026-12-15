// Value screen markup. Numbers come from finance.js. This file does not fetch a sale.
// Draft legal sentences are not rendered here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeValue = api;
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
  function isRegrid(parcel) {
    return !!(parcel && (parcel.source === 'regrid' || parcel.source_name === 'Regrid'));
  }
  function rollCite(parcel) {
    if (parcel && parcel.demo) return 'Sample data. These roll numbers are made up.';
    if (isRegrid(parcel)) {
      const asOf = parcel.source_as_of ? ' Record date ' + parcel.source_as_of + '.' : '';
      const pulled = parcel.pulled_at ? ' Pulled ' + String(parcel.pulled_at).slice(0, 10) + '.' : '';
      return 'Regrid county roll.' + asOf + pulled + ' Parcel data © Regrid. This is an assessed figure, not a sale.';
    }
    if (parcel && parcel.source_url) return 'Town or county card stored on this parcel. This is an assessed figure, not a sale.';
    if (parcel && parcel.notes && /County roll/.test(parcel.notes)) return 'County roll stored on this parcel. This is an assessed figure, not a sale.';
    return 'Number stored on this parcel. This screen did not look up a new roll.';
  }
  function ownSales(parcel) {
    const rows = [];
    const p = parcel || {};
    if (p.price_paid != null && p.price_paid !== '' && Number.isFinite(Number(p.price_paid))) {
      rows.push({ price: Number(p.price_paid), when: p.year_acquired ? String(p.year_acquired) : '' });
    }
    for (const s of p.sales || []) {
      const price = Number(s && s.price);
      if (!Number.isFinite(price)) continue;
      const when = s && s.date ? String(s.date) : '';
      const year = when ? (when.match(/(19|20)\d{2}/) || [''])[0] : '';
      if (rows.some(r => r.price === price && (r.when === when || r.when === year))) continue;
      rows.push({ price, when });
    }
    return rows;
  }
  function rateNotes(parcel, rates) {
    const r = rates || {};
    const p = parcel || {};
    const lines = [];
    if (Number(r.townPerSqft) > 0) lines.push('Search has ' + money(Number(r.townPerSqft)) + ' per square foot saved. That is a rate, not a sale, so it is not in this range.');
    if (Number(r.townPerAcre) > 0) lines.push('Search has ' + money(Number(r.townPerAcre)) + ' per acre saved. That is a rate, not a sale, so it is not in this range.');
    if (Number(p.comp_ppsf) > 0) lines.push('This parcel has ' + money(Number(p.comp_ppsf)) + ' per square foot stored on it. That is a rate, not a sale, so it is not in this range.');
    if (Number(p.comp_ppa) > 0) lines.push('This parcel has ' + money(Number(p.comp_ppa)) + ' per acre stored on it. That is a rate, not a sale, so it is not in this range.');
    return lines;
  }
  function resultHtml(result) {
    const range = (result && result.range) || { low: null, likely: null, high: null, count: 0, note: 'No comps. Source unavailable.' };
    const figure = n => (n == null ? '—' : money(n));
    const sentence = range.count
      ? 'Estimate. ' + range.note
      : 'No comps. Source unavailable. Type a sale you already have. Landscape does not look up sold listings.';
    const rows = ((result && result.rows) || []).filter(r => r.included).map(r => {
      const name = esc(r.label || 'Sale you typed');
      const extra = [r.soldDate ? esc(r.soldDate) : '', r.miles != null ? esc(r.miles) + ' mi' : ''].filter(Boolean).join(' · ');
      const adj = r.sizeAdjustment == null
        ? esc(r.formula)
        : 'Size adjustment ' + money(r.sizeAdjustment) + '. Sold price ' + money(r.soldPrice) + '.';
      return '<div><span>' + name + (extra ? ' · ' + extra : '') + '</span><b class="num">' + money(r.adjusted) + '</b><span class="small muted">' + adj + '</span></div>';
    }).join('');
    return '<div class="card" id="valueOut"><p class="small muted">Estimate</p>'
      + '<div class="value-range"><div><span>Low</span><b class="num value-hero" id="valueLow">' + figure(range.low) + '</b></div>'
      + '<div><span>Likely</span><b class="num value-hero" id="valueLikely">' + figure(range.likely) + '</b></div>'
      + '<div><span>High</span><b class="num value-hero" id="valueHigh">' + figure(range.high) + '</b></div></div>'
      + '<p>' + esc(sentence) + '</p>'
      + (rows ? '<div class="kv" style="margin-top:.6rem">' + rows + '</div>' : '')
      + '<p class="small muted">Date and distance are notes you type. They do not change the adjusted price.</p></div>';
  }
  function recordsHtml(parcel, rates) {
    const p = parcel || {};
    const assessed = p.assessed_total > 0
      ? 'Assessed total ' + money(p.assessed_total) + '. ' + rollCite(p)
      : 'No assessed total on this parcel.';
    const sales = ownSales(p);
    const saleText = sales.length
      ? sales.map(s => money(s.price) + (s.when ? ' (' + esc(s.when) + ')' : '') + '. This sale is on this parcel. It is not a comp.').join(' ')
      : 'No sale price on this parcel.';
    const sqft = p.sqft > 0
      ? 'Living area on the record: ' + Number(p.sqft).toLocaleString('en-US') + ' sq ft.'
      : 'No living area on this record, so a size adjustment cannot be applied.';
    const regrid = isRegrid(p)
      ? ''
      : 'No Regrid record on this parcel. This screen does not call Regrid.';
    const ratesHtml = rateNotes(p, rates).map(line => '<p class="small">' + esc(line) + '</p>').join('');
    const demo = p.demo ? '<p class="small">This parcel is sample data. The roll numbers and the deed price are made up.</p>' : '';
    return '<div class="card" style="margin-top:1rem"><h3>Already on this parcel</h3>'
      + demo
      + '<p>' + esc(assessed) + '</p>'
      + (p.assessed_land > 0 ? '<p class="small">' + esc('Assessed land ' + money(p.assessed_land) + '.') + '</p>' : '')
      + (p.assessed_improvements > 0 ? '<p class="small">' + esc('Assessed building ' + money(p.assessed_improvements) + '.') + '</p>' : '')
      + '<p>' + saleText + '</p>'
      + '<p class="small">' + esc(sqft) + '</p>'
      + (regrid ? '<p class="small">' + esc(regrid) + '</p>' : '')
      + ratesHtml
      + '</div>';
  }
  function compsHtml(sheet) {
    const comps = (sheet && sheet.comps) || [];
    const rows = comps.map((c, i) => {
      return '<div class="card" style="margin-top:.6rem"><div class="row">'
        + '<div class="field"><label for="val-label-' + i + '">Label</label><input id="val-label-' + i + '" value="' + esc(shown(c.label)) + '" placeholder="Address or note"></div>'
        + '<div class="field"><label for="val-price-' + i + '">Sold price</label><input id="val-price-' + i + '" inputmode="decimal" value="' + esc(shown(c.soldPrice)) + '" placeholder="350000"></div>'
        + '</div><div class="row">'
        + '<div class="field"><label for="val-sqft-' + i + '">Square feet</label><input id="val-sqft-' + i + '" inputmode="decimal" value="' + esc(shown(c.sqft)) + '"></div>'
        + '<div class="field"><label for="val-date-' + i + '">Sale date</label><input id="val-date-' + i + '" value="' + esc(shown(c.soldDate)) + '" placeholder="2024-06"></div>'
        + '</div><div class="row">'
        + '<div class="field"><label for="val-miles-' + i + '">Distance (miles)</label><input id="val-miles-' + i + '" inputmode="decimal" value="' + esc(shown(c.miles)) + '"></div>'
        + '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn ghost sm" data-val-remove="' + i + '">Remove</button></div>'
        + '</div></div>';
    }).join('');
    return '<div class="card" style="margin-top:1rem"><h3>Sales you type</h3>'
      + '<p class="small muted">Each row is a sale you already know. Landscape does not fill one in.</p>'
      + '<div class="field"><label for="val-rate">Dollars per square foot to adjust size</label><input id="val-rate" inputmode="decimal" value="' + esc(shown(sheet && sheet.perSqft)) + '"><span class="small muted">Leave this blank to keep each sold price as-is.</span></div>'
      + rows
      + '<p style="margin-top:.7rem"><button type="button" class="btn sm" id="valAdd">Add a sale</button></p></div>';
  }
  function page(parcel, sheet, result, rates) {
    const p = parcel || {};
    return '<div class="noprint" style="display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:.8rem"><button type="button" class="btn ghost sm" data-go="detail">← Parcel</button></div>'
      + '<h2>' + esc(p.address || 'Value') + '</h2>'
      + resultHtml(result)
      + recordsHtml(p, rates)
      + compsHtml(sheet);
  }
  return { esc, page, resultHtml, recordsHtml, ownSales, rateNotes };
});
