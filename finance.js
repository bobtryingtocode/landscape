// Value maths. Pure functions: the same inputs always return the same numbers.
// Nothing here fetches data, and nothing here describes a person.
// A missing input comes back as null. A result is never built on a silent zero.
// Comps are whatever the caller passes. This file does not look up a sale.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeFinance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Draft wording for later screens. Not shown in the app, and not approved as legal text.
  const DRAFT_DISCLAIMERS = {
    value: 'Draft, not approved: This value is an estimate from the comps supplied here. It is not an appraisal.',
  };

  function roundMoney(n) {
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100) / 100;
  }

  function entered(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const n = Number(String(v).trim().replace(/[$,%\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  function adjustComp(input) {
    const d = input || {};
    if (!Number.isFinite(d.soldPrice)) return null;
    const perSqft = Number.isFinite(d.perSqft) ? d.perSqft : null;
    const compSqft = Number.isFinite(d.compSqft) ? d.compSqft : null;
    const subjectSqft = Number.isFinite(d.subjectSqft) ? d.subjectSqft : null;
    if (perSqft == null || compSqft == null || subjectSqft == null) {
      const missingBits = [];
      if (perSqft == null) missingBits.push('a size rate');
      if (compSqft == null || subjectSqft == null) missingBits.push('square feet');
      return { adjusted: roundMoney(d.soldPrice), sizeAdjustment: null, formula: 'No size adjustment. The sold price stands. Missing: ' + missingBits.join(' and ') + '.' };
    }
    const sizeAdjustment = roundMoney((subjectSqft - compSqft) * perSqft);
    return {
      adjusted: roundMoney(d.soldPrice + sizeAdjustment),
      sizeAdjustment,
      formula: 'Adjusted price = sold price + (subject square feet − comp square feet) × dollars per square foot.',
    };
  }

  function valueFromComps(adjustedPrices) {
    const prices = (adjustedPrices || []).filter(n => Number.isFinite(n));
    if (!prices.length) {
      return { low: null, likely: null, high: null, count: 0, note: 'No comps. Source unavailable.', formula: 'A value range needs at least one adjusted comp price.' };
    }
    const sorted = prices.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const likely = sorted.length % 2 ? sorted[mid] : roundMoney((sorted[mid - 1] + sorted[mid]) / 2);
    const note = sorted.length === 1 ? 'One comp. The range is that single adjusted price.' : sorted.length + ' comps. Low is the smallest adjusted price, high is the largest, likely is the middle.';
    return { low: sorted[0], likely, high: sorted[sorted.length - 1], count: sorted.length, note, formula: 'Low, likely, and high come only from the adjusted comp prices supplied.' };
  }

  function valueSheet(parcel, sheet) {
    const rawSqft = entered(parcel && parcel.sqft);
    const subjectSqft = rawSqft != null && rawSqft > 0 ? rawSqft : null;
    const perSqft = entered(sheet && sheet.perSqft);
    const rows = [];
    for (const c of (sheet && sheet.comps) || []) {
      const sold = entered(c && c.soldPrice);
      const compSqftRaw = entered(c && c.sqft);
      const compSqft = compSqftRaw != null && compSqftRaw > 0 ? compSqftRaw : null;
      if (sold == null) {
        rows.push({ included: false, label: (c && c.label) || '', soldPrice: null, adjusted: null, sizeAdjustment: null, formula: 'Sold price is missing, so this row is not in the range.', soldDate: (c && c.soldDate) || '', miles: entered(c && c.miles) });
        continue;
      }
      const adj = adjustComp({ soldPrice: sold, compSqft, subjectSqft, perSqft });
      rows.push({
        included: adj && adj.adjusted != null,
        label: (c && c.label) || '',
        soldPrice: sold,
        adjusted: adj && adj.adjusted,
        sizeAdjustment: adj && adj.sizeAdjustment,
        formula: adj ? adj.formula : '',
        soldDate: (c && c.soldDate) || '',
        miles: entered(c && c.miles),
      });
    }
    const range = valueFromComps(rows.filter(r => r.included).map(r => r.adjusted));
    return { rows, range, subjectSqft, perSqft };
  }

  return { DRAFT_DISCLAIMERS, roundMoney, entered, adjustComp, valueFromComps, valueSheet };
});
