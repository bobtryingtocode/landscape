// Repair-cost maths. Pure functions: the same inputs always return the same numbers.
// Nothing here fetches a price, and nothing here describes a person.
// A missing input comes back as null. A blank field is never stored as zero.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeFinance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Draft wording for later screens. Not shown in the app, and not approved as legal text.
  const DRAFT_DISCLAIMERS = {
    costs: 'Draft, not approved: Repair and build figures are a planning range. Get a contractor quote before you rely on them.',
  };

  function roundMoney(n) {
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100) / 100;
  }

  function entered(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = String(v).trim().replace(/[$,%\s]/g, '');
    if (s === '' || s === '-' || s === '.' || s === '-.') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // National averages for building a new home. Not a repair quote, and not applied to a parcel.
  // NAHB, Cost of Constructing a Home, 2024 survey, published January 2025.
  // Usable responses from 41 builders. Average finished area 2,647 square feet.
  // Group totals are printed as published. NAHB notes that rounding means parts may not add to the total.
  const NEW_HOME_COSTS = {
    reviewed: '2026-12-15',
    year: 2024,
    averageSqft: 2647,
    builders: 41,
    total: 428215,
    source: 'National Association of Home Builders, Cost of Constructing a Home, 2024 survey, published January 2025. National averages for a new single-family home. Not a repair quote, and not adjusted to this parcel.',
    sourceUrl: 'https://www.nahb.org/-/media/NAHB/news-and-economics/docs/housing-economics-plus/special-studies/2025/special-study-cost-of-constructing-a-home-2024-january-2025.pdf',
    lines: [
      { id: 'site', label: 'Site work', amount: 32719 },
      { id: 'foundation', label: 'Foundations', amount: 44748 },
      { id: 'framing', label: 'Framing', amount: 70982 },
      { id: 'exterior', label: 'Exterior finishes', amount: 57510 },
      { id: 'systems', label: 'Major systems rough-ins', amount: 82319 },
      { id: 'interior', label: 'Interior finishes', amount: 103391 },
      { id: 'final', label: 'Final steps', amount: 27710 },
      { id: 'other', label: 'Other', amount: 8835 },
    ],
  };

  function carryParcelStore(store, oldParcels, newParcels) {
    const next = {};
    const savedDemo = {};
    const oldById = {};
    for (const p of oldParcels || []) oldById[p.id] = p;
    for (const id of Object.keys(store || {})) {
      const p = oldById[id];
      if (!p) continue;
      if (p.demo) savedDemo[(p.address || '') + '|' + (p.town || '')] = store[id];
      else next[id] = store[id];
    }
    for (const p of newParcels || []) {
      if (!p.demo) continue;
      const hit = savedDemo[(p.address || '') + '|' + (p.town || '')];
      if (hit) next[p.id] = hit;
    }
    return next;
  }

  function repairTotal(lines) {
    const rows = (lines || []).map(line => {
      const amount = entered(line && line.amount);
      return { label: (line && line.label) || '', amount };
    });
    if (!rows.length) {
      return { total: null, count: 0, missing: [], rows, note: 'No repair costs. Source unavailable.' };
    }
    const missing = rows.filter(r => r.amount == null).map(r => r.label || 'an unnamed line');
    const negative = rows.some(r => r.amount != null && r.amount < 0);
    if (missing.length || negative) {
      return { total: null, count: rows.filter(r => r.amount != null && r.amount >= 0).length, missing, rows, note: negative ? 'A repair amount cannot be negative.' : 'Enter every repair line, including 0, before a total is shown.' };
    }
    const total = roundMoney(rows.reduce((sum, r) => sum + r.amount, 0));
    return { total, count: rows.length, missing: [], rows, note: 'Estimate. This total is the sum of the repair lines you entered.' };
  }

  return { DRAFT_DISCLAIMERS, NEW_HOME_COSTS, roundMoney, entered, repairTotal, carryParcelStore };
});
