// Deal and sell-likelihood scores. Pure: same inputs always produce the same numbers.
// The page and the tests both use this file. It does not fetch data and it does not
// infer age, family status, or any other protected trait. A long hold is a long hold.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeScore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_WEIGHTS = { price: 25, build: 25, util: 20, access: 20, acres: 10 };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = n => (n == null || isNaN(n) ? '—' : '$' + Math.round(n).toLocaleString('en-US'));

  function marketValue(p, search) {
    const s = search || {};
    const home = (p.sqft || 0) > 0;
    if (p.comp_ppsf && home) return { v: p.comp_ppsf * p.sqft, basis: 'your comp $/sq ft' };
    if (p.comp_ppa && !home) return { v: p.comp_ppa * p.acres, basis: 'your comp $/acre' };
    if (home && s.ppsf) return { v: s.ppsf * p.sqft + (s.ppa ? s.ppa * Math.max(0, (p.acres || 0) - 1) * 0.4 : 0), basis: 'town $/sq ft comp' };
    if (!home && s.ppa && p.acres) return { v: s.ppa * p.acres, basis: 'town $/acre comp' };
    if (p.assessed_total) return { v: p.assessed_total * (s.ratio || 1), basis: 'assessed × ratio' };
    if (p.ask) return { v: p.ask, basis: 'ask (no comp)' };
    return { v: 0, basis: 'unknown' };
  }

  function targetPrice(p, search) {
    if (p.listed && p.ask) return p.ask;
    return marketValue(p, search).v || (p.assessed_total * ((search && search.ratio) || 1)) || 0;
  }

  function dealScore(p, search, weights) {
    const s = search || {};
    const w = Object.assign({}, DEFAULT_WEIGHTS, weights || {});
    const home = (p.sqft || 0) > 0;
    const mv = marketValue(p, s);
    const price = targetPrice(p, s);
    const sub = {};
    const flags = [];
    if (price && mv.v && mv.basis !== 'ask (no comp)') {
      const r = price / mv.v;
      sub.price = clamp(Math.round(r <= 0.8 ? 100 : r >= 1.35 ? 5 : 100 - (r - 0.8) * 173), 5, 100);
      if (r > 1.1) flags.push('Ask is ' + Math.round((r - 1) * 100) + '% above market estimate (' + mv.basis + ')');
      if (p.assessed_total && price < p.assessed_total) sub.price = clamp(sub.price + 8, 0, 100);
    } else {
      sub.price = 45;
      flags.push('No market comp — enter $/acre or $/sq ft on Search to rate price');
    }
    if (!home && mv.basis === 'assessed × ratio' && p.acres >= 1 && p.assessed_total / p.acres < 15000) {
      sub.price = 45;
      flags.push('Assessed at ' + fmt(p.assessed_total / p.acres) + '/acre — looks like current-use land, not market value. Enter a town $/acre comp on Search.');
    }
    if (s.budget && price > s.budget) {
      sub.price = Math.round(sub.price * 0.6);
      flags.push('Over your budget by ' + fmt(price - s.budget));
    }
    let b = 50;
    if (p.zoning === 'res') b = 90;
    else if (p.zoning === 'agres') b = 85;
    else if (p.zoning === 'rural') b = 75;
    else if (p.zoning === 'com') b = 30;
    else flags.push('Zoning unknown — verify with town');
    if (p.wetlands === 'none') b += 10;
    else if (p.wetlands === 'partial') { b -= 25; flags.push('Partial wetlands mapped — verify buildable envelope'); }
    else if (p.wetlands === 'major') { b -= 55; flags.push('Mostly wetland — likely unbuildable'); }
    else { b -= 10; flags.push('Wetlands unknown — check state GIS layer'); }
    if (p.conservation === 'easement') { b -= 60; flags.push('Conservation easement — building likely prohibited'); }
    else if (p.conservation === 'currentuse') { b -= 10; flags.push('Current use — land-use change tax (typically 10% of value) due on withdrawal'); }
    if (home) b = Math.max(b, 70);
    sub.build = clamp(b, 0, 100);
    const um = { public: 100, wellseptic: 85, wellunk: 50, none: 15 };
    sub.util = um[p.utilities] ?? 40;
    if (!p.utilities) flags.push('Utilities unknown — perc test / hookup unverified');
    if (p.utilities === 'wellunk' && !home) flags.push('Septic untested — make offer contingent on perc test');
    const rm = { paved: 100, gravel: 82, private: 60, easement: 35, landlocked: 5 };
    sub.access = rm[p.road] ?? 40;
    if (p.road === 'easement') flags.push('Easement-only access — title and maintenance risk');
    if (p.road === 'landlocked') flags.push('Landlocked — no legal access without an easement');
    if (!p.road) flags.push('Road access unknown');
    let a = 70;
    if (s.minac || s.maxac) {
      const lo = s.minac || 0, hi = s.maxac || 1e9;
      if (p.acres >= lo && p.acres <= hi) a = 100;
      else {
        const d = p.acres < lo ? (lo - p.acres) / Math.max(lo, 0.5) : (p.acres - hi) / Math.max(hi, 1);
        a = clamp(Math.round(100 - d * 120), 15, 100);
      }
    }
    if (home) {
      if (s.beds && p.beds < s.beds) { a -= 25; flags.push('Fewer bedrooms than you need'); }
      if (s.sqft && p.sqft < s.sqft) { a -= 20; flags.push('Smaller than your target size'); }
    }
    sub.acres = clamp(a, 0, 100);
    const m = s.musts || [];
    if (m.includes('paved') && p.road !== 'paved') flags.push('Must-have missed: paved public road');
    if (m.includes('nowet') && p.wetlands !== 'none') flags.push('Must-have missed: no wetlands');
    if (m.includes('util') && !['public', 'wellseptic'].includes(p.utilities)) flags.push('Must-have missed: utilities');
    if (m.includes('res') && !['res', 'agres'].includes(p.zoning)) flags.push('Must-have missed: residential zoning');
    if (m.includes('private') && (p.acres || 0) < 2) flags.push('Must-have missed: privacy (under 2 acres)');
    const tw = w.price + w.build + w.util + w.access + w.acres || 100;
    const total = Math.round((sub.price * w.price + sub.build * w.build + sub.util * w.util + sub.access * w.access + sub.acres * w.acres) / tw);
    return { total, sub, flags, mv, price };
  }

  function sellScore(p, search, opts) {
    const year = (opts && opts.year) || new Date().getFullYear();
    if (p.listed) return { total: 100, why: ['Already listed for sale'] };
    let s = 20;
    const why = [];
    const held = p.year_acquired ? year - p.year_acquired : null;
    const home = (p.sqft || 0) > 0;
    if (held != null) {
      if (held >= 30) { s += 25; why.push('Held ' + held + ' years — long hold on the public record'); }
      else if (held >= 15) { s += 15; why.push('Held ' + held + ' years'); }
      else if (held < 3) { s -= 15; why.push('Bought recently — usually not a seller'); }
    } else why.push('Acquisition year unknown');
    const absentee = typeof p.absentee === 'boolean' ? p.absentee : (p.owner_mail && p.town && !p.owner_mail.toLowerCase().includes(p.town.toLowerCase()));
    if (absentee) { s += 20; why.push('Absentee owner (mails to ' + p.owner_mail + ')'); }
    if (p.how_acquired === 'inherit') { s += 20; why.push('Inherited — heirs frequently sell'); }
    else if (p.how_acquired === 'trust') { s += 12; why.push('Held in a trust on the deed'); }
    else if (p.how_acquired === 'family') { s += 8; why.push('Family transfer'); }
    else if (p.how_acquired === 'llc') { s += 15; why.push('LLC/investor owner — sells when the price works'); }
    if (!home) { s += 12; why.push('Vacant land (no building on record) — no one has to move'); }
    else if (p.vacancy === 'vacant') { s += 14; why.push('Marked vacant — lower attachment, often investor or estate inventory'); }
    else if (p.vacancy === 'occupied') { s -= 6; why.push('Occupied home — seller must relocate or rent-back'); }
    else why.push('Occupancy unknown — confirm vacancy before assuming a quick close');
    if (p.conservation === 'currentuse') { s += 8; why.push('Current-use taxation — a sale or change of use can trigger a cash tax event'); }
    if (p.conservation === 'easement') { s -= 10; why.push('Conservation easement — tiny buyer pool; often not a conventional sale'); }
    if (!home && (p.utilities === 'none' || p.utilities === 'wellunk')) { s += 4; why.push('Unimproved utilities — typical holding/land-bank inventory'); }
    const mv = marketValue(p, search).v;
    if (p.price_paid != null && mv && p.price_paid < mv * 0.4) { s += 10; why.push('Low cost basis — large equity, installment sale is attractive'); }
    if (p.tax === 'late') { s += 15; why.push('Tax delinquency — motivated or distressed'); }
    if (p.acres >= 5 && !home) { s += 5; why.push('Large parcel — carrying cost and subdivision interest'); }
    return { total: clamp(Math.round(s), 0, 100), why };
  }

  function score(p, search, weights, opts) {
    const d = dealScore(p, search, weights);
    const sl = sellScore(p, search, opts);
    return { d, sl, combo: Math.round(d.total * 0.6 + sl.total * 0.4) };
  }

  return { DEFAULT_WEIGHTS, marketValue, targetPrice, dealScore, sellScore, score };
});
