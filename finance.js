// Deal maths. Pure functions: the same inputs always return the same numbers.
// Nothing here fetches data, and nothing here describes a person.
// A missing input comes back as null. A result is never built on a silent zero.
// Interest rate, rent, and costs are whatever the caller passes. This file does not store today's rates.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeFinance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Draft wording for later screens. Not shown in the app, and not approved as legal text.
  const DRAFT_DISCLAIMERS = {
    value: 'Draft, not approved: This value is an estimate from the comps supplied here. It is not an appraisal.',
    costs: 'Draft, not approved: Repair and build figures are a planning range. Get a contractor quote before you rely on them.',
    returns: 'Draft, not approved: Returns are a planning estimate. They are not tax, legal, or investment advice.',
    payment: 'Draft, not approved: The payment is for planning. It is not a loan offer or a commitment to lend.',
  };

  function roundMoney(n) {
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100) / 100;
  }
  function missing() {
    return null;
  }

  function monthlyPrincipalAndInterest(principal, annualRatePercent, years) {
    if (!Number.isFinite(principal) || !Number.isFinite(annualRatePercent) || !Number.isFinite(years)) return missing();
    if (principal < 0 || annualRatePercent < 0 || years <= 0) return missing();
    const months = Math.round(years * 12);
    if (months <= 0) return missing();
    const formula = 'Payment = loan × monthly rate × (1 + monthly rate) ^ months ÷ ((1 + monthly rate) ^ months − 1). At 0% interest the payment is the loan divided by the number of months.';
    if (principal === 0) {
      return { payment: 0, totalInterest: 0, totalPaid: 0, months, formula };
    }
    if (annualRatePercent === 0) {
      const payment = roundMoney(principal / months);
      return { payment, totalInterest: 0, totalPaid: roundMoney(principal), months, formula };
    }
    const r = (annualRatePercent / 100) / 12;
    const growth = Math.pow(1 + r, months);
    const payment = roundMoney(principal * (r * growth) / (growth - 1));
    const totalPaid = roundMoney(payment * months);
    const totalInterest = roundMoney(totalPaid - principal);
    return { payment, totalInterest, totalPaid, months, formula };
  }

  function capRate(netOperatingIncome, price) {
    if (!Number.isFinite(netOperatingIncome) || !Number.isFinite(price) || price <= 0) return missing();
    const ratio = netOperatingIncome / price;
    return { ratio: roundMoney(ratio * 10000) / 10000, percent: roundMoney(ratio * 10000) / 100, formula: 'Cap rate = yearly net operating income ÷ price.' };
  }

  function cashOnCash(yearlyCashFlow, cashInvested) {
    if (!Number.isFinite(yearlyCashFlow) || !Number.isFinite(cashInvested) || cashInvested <= 0) return missing();
    const ratio = yearlyCashFlow / cashInvested;
    return { ratio: roundMoney(ratio * 10000) / 10000, percent: roundMoney(ratio * 10000) / 100, formula: 'Cash-on-cash return = yearly cash flow after loan payments ÷ cash invested.' };
  }

  function debtCoverageRatio(netOperatingIncome, yearlyLoanPayments) {
    if (!Number.isFinite(netOperatingIncome) || !Number.isFinite(yearlyLoanPayments) || yearlyLoanPayments <= 0) return missing();
    return { ratio: roundMoney((netOperatingIncome / yearlyLoanPayments) * 100) / 100, formula: 'Debt coverage = yearly net operating income ÷ yearly loan payments.' };
  }

  function flipProfit(input) {
    const d = input || {};
    const fields = ['arv', 'purchase', 'repairs', 'buyingAndHolding', 'sellingCostRate'];
    for (const key of fields) if (!Number.isFinite(d[key]) || d[key] < 0) return missing();
    const sellingCosts = roundMoney(d.arv * d.sellingCostRate);
    const profit = roundMoney(d.arv - d.purchase - d.repairs - d.buyingAndHolding - sellingCosts);
    return {
      profit,
      sellingCosts,
      formula: 'Profit = after-repair value − purchase − repairs − buying and holding costs − selling costs. Selling costs are the after-repair value times the selling-cost rate.',
    };
  }

  function maxOfferByRule(arv, repairs, rule) {
    const share = rule == null ? 0.7 : rule;
    if (!Number.isFinite(arv) || !Number.isFinite(repairs) || !Number.isFinite(share)) return missing();
    if (arv < 0 || repairs < 0 || share < 0) return missing();
    return {
      offer: roundMoney(arv * share - repairs),
      rule: share,
      formula: 'Maximum offer = after-repair value × rule − repairs. The 70% rule uses 0.70.',
    };
  }

  function adjustComp(input) {
    const d = input || {};
    if (!Number.isFinite(d.soldPrice)) return missing();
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

  function netOperatingIncome(input) {
    const d = input || {};
    if (!Number.isFinite(d.rentAnnual) || !Number.isFinite(d.vacancyRate) || !Number.isFinite(d.operatingExpenses)) return missing();
    if (d.vacancyRate < 0 || d.operatingExpenses < 0) return missing();
    const vacancyRate = d.vacancyRate;
    const operatingExpenses = d.operatingExpenses;
    const vacancyLoss = roundMoney(d.rentAnnual * vacancyRate);
    return {
      amount: roundMoney(d.rentAnnual - vacancyLoss - operatingExpenses),
      vacancyLoss,
      formula: 'Net operating income = yearly rent − vacancy − operating expenses. It does not subtract the loan.',
    };
  }

  return {
    DRAFT_DISCLAIMERS,
    roundMoney,
    monthlyPrincipalAndInterest,
    capRate,
    cashOnCash,
    debtCoverageRatio,
    flipProfit,
    maxOfferByRule,
    adjustComp,
    valueFromComps,
    netOperatingIncome,
  };
});
