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
    returns: 'Draft, not approved: Returns are a planning estimate. They are not tax, legal, or investment advice.',
    costs: 'Draft, not approved: Repair and build figures are a planning range. Get a contractor quote before you rely on them.',
  };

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
    if (!rows.length) return { total: null, count: 0, missing: [], rows, note: 'No repair costs. Source unavailable.' };
    const missing = rows.filter(r => r.amount == null).map(r => r.label || 'an unnamed line');
    const negative = rows.some(r => r.amount != null && r.amount < 0);
    if (missing.length || negative) {
      return { total: null, count: rows.filter(r => r.amount != null && r.amount >= 0).length, missing, rows, note: negative ? 'A repair amount cannot be negative.' : 'Enter every repair line, including 0, before a total is shown.' };
    }
    return { total: roundMoney(rows.reduce((sum, r) => sum + r.amount, 0)), count: rows.length, missing: [], rows, note: 'Estimate. This total is the sum of the repair lines you entered.' };
  }

  function roundMoney(n) {
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100) / 100;
  }

  function entered(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let s = String(v).trim().replace(/[$%\s]/g, '');
    if (s === '' || s === '-' || s === '.' || s === '-.' || s === ',' || s === '-,') return null;
    const neg = s.startsWith('-');
    if (neg) s = s.slice(1);
    if (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}\.+$/.test(s)) s = s.replace(/\.+$/, '');
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    const trailingComma = /,+$/.test(s);
    if (trailingComma && lastDot >= 0 && lastComma > lastDot) {
      const body = s.replace(/,+$/, '');
      const dotParts = body.split('.');
      const groupedDots = dotParts.length > 1 && dotParts[0].length > 0 && dotParts.slice(1).every(part => /^\d{3}$/.test(part));
      s = groupedDots ? body.replace(/\./g, '') : body.replace(/,/g, '');
    } else if (lastComma >= 0 && lastDot >= 0) {
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma >= 0) {
      const parts = s.split(',');
      const grouped = parts.length > 1 && parts[0].length > 0 && parts.slice(1).every(part => /^\d{3}$/.test(part));
      if (grouped) s = parts.join('');
      else if (parts.length === 2 && /^\d{1,2}$/.test(parts[1])) s = parts[0] + '.' + parts[1];
      else s = s.replace(/,/g, '');
    }
    if (neg) s = '-' + s;
    if (s === '' || s === '-' || s === '.' || s === '-.') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function monthlyPrincipalAndInterest(principal, annualRatePercent, years) {
    if (!Number.isFinite(principal) || !Number.isFinite(annualRatePercent) || !Number.isFinite(years)) return null;
    if (principal < 0 || annualRatePercent < 0 || years <= 0) return null;
    const months = Math.round(years * 12);
    if (months <= 0) return null;
    if (principal === 0) return { payment: 0, months };
    if (annualRatePercent === 0) return { payment: roundMoney(principal / months), months };
    const r = (annualRatePercent / 100) / 12;
    const growth = Math.pow(1 + r, months);
    return { payment: roundMoney(principal * (r * growth) / (growth - 1)), months };
  }

  function netOperatingIncome(input) {
    const d = input || {};
    if (!Number.isFinite(d.rentAnnual) || !Number.isFinite(d.vacancyRate) || !Number.isFinite(d.operatingExpenses)) return null;
    if (d.rentAnnual < 0 || d.vacancyRate < 0 || d.vacancyRate > 1 || d.operatingExpenses < 0) return null;
    const vacancyLoss = roundMoney(d.rentAnnual * d.vacancyRate);
    return {
      amount: roundMoney(d.rentAnnual - vacancyLoss - d.operatingExpenses),
      vacancyLoss,
      formula: 'Net operating income = yearly rent − vacancy − operating expenses. It does not subtract the loan.',
    };
  }

  function capRate(netOperatingIncomeAmount, price) {
    if (!Number.isFinite(netOperatingIncomeAmount) || !Number.isFinite(price) || price <= 0) return null;
    const ratio = netOperatingIncomeAmount / price;
    return { ratio: roundMoney(ratio * 10000) / 10000, percent: roundMoney(ratio * 10000) / 100, formula: 'Cap rate = yearly net operating income ÷ price.' };
  }

  function cashOnCash(yearlyCashFlow, cashInvested) {
    if (!Number.isFinite(yearlyCashFlow) || !Number.isFinite(cashInvested) || cashInvested <= 0) return null;
    const ratio = yearlyCashFlow / cashInvested;
    return { ratio: roundMoney(ratio * 10000) / 10000, percent: roundMoney(ratio * 10000) / 100, formula: 'Cash-on-cash return = yearly cash flow after loan payments ÷ cash invested.' };
  }

  function debtCoverageRatio(netOperatingIncomeAmount, yearlyLoanPayments) {
    if (!Number.isFinite(netOperatingIncomeAmount) || !Number.isFinite(yearlyLoanPayments) || yearlyLoanPayments <= 0) return null;
    return { ratio: roundMoney((netOperatingIncomeAmount / yearlyLoanPayments) * 100) / 100, formula: 'Debt coverage = yearly net operating income ÷ yearly loan payments.' };
  }

  function yearlyFromPaymentDeal(deal) {
    if (!deal) return null;
    const price = entered(deal.price);
    const rate = entered(deal.annualRatePercent);
    const years = entered(deal.years);
    const downPercent = entered(deal.downPercent);
    let down = entered(deal.downPayment);
    if (down == null && price != null && downPercent != null) down = roundMoney(price * downPercent / 100);
    if (price == null || down == null || rate == null || rate < 0 || years == null || years <= 0) return null;
    const loan = roundMoney(Math.max(0, price - down));
    const pi = monthlyPrincipalAndInterest(loan, rate, years);
    if (!pi) return null;
    return { yearly: roundMoney(pi.payment * 12), monthly: pi.payment };
  }

  function savedRepairTotal(sheet) {
    const lines = sheet && sheet.lines;
    if (!lines || !lines.length) return { total: null, incomplete: false, negative: false, blank: false };
    let sum = 0;
    let blank = false;
    let negative = false;
    for (const line of lines) {
      const n = entered(line && line.amount);
      if (n == null) { blank = true; continue; }
      if (n < 0) { negative = true; continue; }
      sum += n;
    }
    if (blank || negative) return { total: null, incomplete: true, negative, blank };
    return { total: roundMoney(sum), incomplete: false, negative: false, blank: false };
  }

  function returnContext(parcel, stores) {
    const s = stores || {};
    const valued = s.values ? valueSheet(parcel, s.values) : null;
    const loan = yearlyFromPaymentDeal(s.deal);
    const repairs = savedRepairTotal(s.costs);
    return {
      valueLikely: valued && valued.range && valued.range.count ? valued.range.likely : null,
      valueCount: valued && valued.range ? valued.range.count : 0,
      yearlyLoan: loan ? loan.yearly : null,
      monthlyPayment: loan ? loan.monthly : null,
      repairTotal: repairs.total,
      repairIncomplete: repairs.incomplete,
      repairNegative: repairs.negative,
      repairBlank: repairs.blank,
    };
  }

  function dealReturns(input) {
    const d = input || {};
    const rent = entered(d.rentAnnual);
    const vacancyPercent = entered(d.vacancyPercent);
    const expenses = entered(d.operatingExpenses);
    const price = entered(d.price);
    const yearlyLoan = entered(d.yearlyLoanPayment);
    const cashIn = entered(d.cashInvested);
    const vacancyRate = vacancyPercent == null ? null : vacancyPercent / 100;
    const noi = netOperatingIncome({ rentAnnual: rent, vacancyRate, operatingExpenses: expenses });
    const cap = noi ? capRate(noi.amount, price) : null;
    const cashFlow = noi && yearlyLoan != null && yearlyLoan >= 0 ? roundMoney(noi.amount - yearlyLoan) : null;
    const coc = cashFlow != null ? cashOnCash(cashFlow, cashIn) : null;
    const coverage = noi ? debtCoverageRatio(noi.amount, yearlyLoan) : null;
    const missingIncome = [];
    if (rent == null) missingIncome.push('yearly rent');
    if (vacancyPercent == null) missingIncome.push('vacancy');
    if (expenses == null) missingIncome.push('operating expenses');
    return { rent, vacancyPercent, expenses, price, yearlyLoan, cashIn, noi, cap, cashFlow, coc, coverage, missingIncome };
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

  return {
    DRAFT_DISCLAIMERS, roundMoney, entered, adjustComp, valueFromComps, valueSheet,
    monthlyPrincipalAndInterest, netOperatingIncome, capRate, cashOnCash, debtCoverageRatio,
    yearlyFromPaymentDeal, savedRepairTotal, returnContext, dealReturns,
    NEW_HOME_COSTS, carryParcelStore, repairTotal,
  };
});
