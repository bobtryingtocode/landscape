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
    payment: 'Draft, not approved: The payment is for planning. It is not a loan offer or a commitment to lend.',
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

  function monthlyPrincipalAndInterest(principal, annualRatePercent, years) {
    if (!Number.isFinite(principal) || !Number.isFinite(annualRatePercent) || !Number.isFinite(years)) return null;
    if (principal < 0 || annualRatePercent < 0 || years <= 0) return null;
    const months = Math.round(years * 12);
    if (months <= 0) return null;
    const formula = 'Payment = loan × monthly rate × (1 + monthly rate) ^ months ÷ ((1 + monthly rate) ^ months − 1). At 0% interest the payment is the loan divided by the number of months.';
    if (principal === 0) return { payment: 0, totalInterest: 0, totalPaid: 0, months, formula };
    if (annualRatePercent === 0) {
      const payment = roundMoney(principal / months);
      return { payment, totalInterest: 0, totalPaid: roundMoney(principal), months, formula };
    }
    const r = (annualRatePercent / 100) / 12;
    const growth = Math.pow(1 + r, months);
    const raw = principal * (r * growth) / (growth - 1);
    if (!Number.isFinite(raw)) return null;
    const payment = roundMoney(raw);
    const totalPaid = roundMoney(payment * months);
    const totalInterest = roundMoney(totalPaid - principal);
    if (payment == null || totalPaid == null || totalInterest == null) return null;
    return { payment, totalInterest, totalPaid, months, formula };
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
    if (price == null || price < 0 || down == null || down < 0 || rate == null || rate < 0 || years == null || years <= 0) return null;
    const loan = roundMoney(Math.max(0, price - down));
    const pi = monthlyPrincipalAndInterest(loan, rate, years);
    if (!pi || pi.payment == null) return null;
    return { yearly: roundMoney(pi.payment * 12), monthly: pi.payment };
  }

  function syncSavedLoan(sheet, yearlyLoan) {
    const next = Object.assign({}, sheet || {});
    if (!next.loanSource || next.loanSource === 'Payment you entered') {
      if (yearlyLoan != null) {
        next.yearlyLoanPayment = yearlyLoan;
        next.loanSource = 'Payment you entered';
      } else if (next.loanSource === 'Payment you entered') {
        next.yearlyLoanPayment = null;
        next.loanSource = '';
      }
    }
    return next;
  }

  function savedRepairTotal(sheet) {
    const lines = sheet && sheet.lines;
    if (!lines || !lines.length) return { total: null, incomplete: false };
    let sum = 0;
    for (const line of lines) {
      const n = entered(line && line.amount);
      if (n == null || n < 0) return { total: null, incomplete: true };
      sum += n;
    }
    return { total: roundMoney(sum), incomplete: false };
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

  function flipProfit(input) {
    const d = input || {};
    const fields = ['arv', 'purchase', 'repairs', 'buyingAndHolding', 'sellingCostRate'];
    for (const key of fields) if (!Number.isFinite(d[key]) || d[key] < 0) return null;
    const sellingCosts = roundMoney(d.arv * d.sellingCostRate);
    const profit = roundMoney(d.arv - d.purchase - d.repairs - d.buyingAndHolding - sellingCosts);
    return { profit, sellingCosts, formula: 'Profit = after-repair value − purchase − repairs − buying and holding costs − selling costs. Selling costs are the after-repair value times the selling-cost rate.' };
  }

  function maxOfferByRule(arv, repairs, rule) {
    const share = rule == null ? 0.7 : rule;
    if (!Number.isFinite(arv) || !Number.isFinite(repairs) || !Number.isFinite(share)) return null;
    if (arv < 0 || repairs < 0 || share < 0) return null;
    return { offer: roundMoney(arv * share - repairs), rule: share, formula: 'Maximum offer = after-repair value × rule − repairs. The 70% rule uses 0.70.' };
  }

  const LOAN_PRESETS = [
    { id: 'conventional', label: 'Conventional', years: 30, downPercent: 20, source: 'Consumer Financial Protection Bureau: private mortgage insurance is usually required when the down payment is under 20%.', sourceUrl: 'https://www.consumerfinance.gov/ask-cfpb/what-is-private-mortgage-insurance-en-122/', reviewed: '2026-12-15' },
    { id: 'fha', label: 'FHA', years: 30, downPercent: 3.5, source: 'HUD and the Consumer Financial Protection Bureau: an FHA purchase can be as little as 3.5% down. Landscape does not look at a credit score, and it does not fill in a mortgage-insurance premium.', sourceUrl: 'https://www.consumerfinance.gov/owning-a-home/fha-loans/', reviewed: '2026-12-15' },
    { id: 'va', label: 'VA', years: 30, downPercent: 0, source: 'U.S. Department of Veterans Affairs: a VA purchase loan can be made with no down payment. Landscape does not decide who is eligible.', sourceUrl: 'https://www.va.gov/housing-assistance/home-loans/', reviewed: '2026-12-15' },
    { id: 'usda', label: 'USDA', years: 30, downPercent: 0, source: 'USDA Rural Development: the guaranteed home loan can be 100% financing in an eligible area. Confirm the area yourself. Landscape does not guess it.', sourceUrl: 'https://www.rd.usda.gov/programs-services/single-family-housing-programs/single-family-housing-guaranteed-loan-program', reviewed: '2026-12-15' },
    { id: 'jumbo', label: 'Above conforming limit', years: 30, downPercent: 20, source: 'FHFA, 25 November 2025: the 2026 baseline conforming limit for a one-unit home is $832,750 in most counties. High-cost counties are higher. This is the national baseline, not a county lookup.', sourceUrl: 'https://www.fhfa.gov/news/news-release/fhfa-announces-conforming-loan-limit-values-for-2026', reviewed: '2026-12-15' },
  ];
  const CONFORMING_BASELINE_2026 = 832750;

  function nonNegative(n) {
    if (n == null) return { value: null, negative: false };
    if (n < 0) return { value: null, negative: true };
    return { value: n, negative: false };
  }

  function dealPayment(input) {
    const d = input || {};
    const priceIn = nonNegative(entered(d.price));
    const rate = entered(d.annualRatePercent);
    const years = entered(d.years);
    const downPercentIn = nonNegative(entered(d.downPercent));
    const downIn = nonNegative(entered(d.downPayment));
    const price = priceIn.value;
    let down = downIn.value;
    if (down == null && !downIn.negative && price != null && downPercentIn.value != null) down = roundMoney(price * downPercentIn.value / 100);
    const loan = price != null && down != null ? roundMoney(Math.max(0, price - down)) : null;
    const piRaw = loan != null && rate != null && years != null && years > 0 ? monthlyPrincipalAndInterest(loan, rate, years) : null;
    const pi = piRaw && piRaw.payment != null ? piRaw : null;
    const housing = [
      ['property tax', nonNegative(entered(d.taxAnnual)), 'year'],
      ['home insurance', nonNegative(entered(d.insuranceMonthly)), 'month'],
      ['mortgage insurance', nonNegative(entered(d.mortgageInsuranceMonthly)), 'month'],
      ['association fees', nonNegative(entered(d.hoaMonthly)), 'month'],
      ['flood insurance', nonNegative(entered(d.floodMonthly)), 'month'],
    ];
    const rejected = [];
    if (priceIn.negative) rejected.push('purchase price');
    if (downIn.negative || downPercentIn.negative) rejected.push('down payment');
    const missingHousing = [];
    let housingMonthly = 0;
    for (const [name, item, unit] of housing) {
      if (item.negative) { rejected.push(name); missingHousing.push(name + ' of zero or more'); continue; }
      if (item.value == null) { missingHousing.push(name); continue; }
      housingMonthly += unit === 'year' ? item.value / 12 : item.value;
    }
    const monthlyTotal = pi && !missingHousing.length ? roundMoney(pi.payment + housingMonthly) : null;
    const cashNamed = [
      ['down payment', downIn.negative ? { value: null, negative: true } : { value: down, negative: false }],
      ['closing costs', nonNegative(entered(d.closingCosts))],
      ['prepaid items', nonNegative(entered(d.prepaids))],
      ['reserves', nonNegative(entered(d.reserves))],
      ['seller credits', nonNegative(entered(d.sellerCredits))],
    ];
    const cashParts = [];
    for (const [name, item] of cashNamed) {
      if (item.negative) { rejected.push(name); cashParts.push([name + ' of zero or more', null]); }
      else cashParts.push([name, item.value]);
    }
    const pointsIn = nonNegative(entered(d.points));
    let pointsCost = null;
    if (pointsIn.negative) {
      rejected.push('points');
      cashParts.push(['points of zero or more', null]);
    } else if (pointsIn.value == null) cashParts.push(['points', null]);
    else if (pointsIn.value === 0) { pointsCost = 0; cashParts.push(['points', 0]); }
    else if (loan == null) cashParts.push(['a loan amount to price the points', null]);
    else { pointsCost = roundMoney(loan * pointsIn.value / 100); cashParts.push(['points', pointsCost]); }
    const missingCash = cashParts.filter(([, n]) => n == null).map(([name]) => name);
    let cashToClose = null;
    if (!missingCash.length) cashToClose = roundMoney(cashParts.reduce((sum, [name, n]) => sum + (name === 'seller credits' ? -n : n), 0));
    const missingForPayment = [];
    if (priceIn.negative) missingForPayment.push('a purchase price of zero or more');
    else if (price == null) missingForPayment.push('a purchase price');
    if (downIn.negative || downPercentIn.negative) missingForPayment.push('a down payment of zero or more');
    else if (down == null) missingForPayment.push('a down payment');
    if (rate == null || rate < 0) missingForPayment.push('an interest rate of zero or more');
    const termMonths = years == null ? 0 : Math.round(years * 12);
    if (years == null || years <= 0 || termMonths <= 0) missingForPayment.push('a term of at least one month');
    if (pi == null && !missingForPayment.length) missingForPayment.push('a payment that can be calculated from these inputs');
    const extraIn = nonNegative(entered(d.extraMonthly));
    const extraMonthly = extraIn.value;
    if (extraIn.negative) rejected.push('extra principal');
    const seen = {};
    const uniqueRejected = rejected.filter(name => (seen[name] ? false : (seen[name] = true)));
    let balanceHits80Month = null;
    let alreadyAt80 = false;
    if (pi && price > 0 && loan > 0 && rate != null && rate >= 0) {
      const target = price * 0.8;
      if (loan <= target) alreadyAt80 = true;
      else {
        let bal = loan;
        const r = (rate / 100) / 12;
        const extra = extraMonthly || 0;
        for (let m = 1; m <= pi.months; m++) {
          const interest = bal * r;
          const due = pi.payment + extra;
          if (due <= interest) break;
          bal = bal - (due - interest);
          if (bal <= target) { balanceHits80Month = m; break; }
        }
      }
    }
    return {
      price, down, loan, pi, monthlyTotal, missingHousing, missingForPayment, cashToClose, missingCash, pointsCost, rejected: uniqueRejected,
      extraMonthly,
      aboveBaseline: loan != null && loan > CONFORMING_BASELINE_2026,
      baselineLimit: CONFORMING_BASELINE_2026,
      balanceHits80Month,
      alreadyAt80,
      formula: 'Principal and interest use the standard fixed-payment formula. The monthly total adds tax, insurance, mortgage insurance, association fees, and flood insurance only when each of those is entered. Cash at closing adds the down payment, closing costs, prepaids, reserves, and points, then subtracts seller credits.',
    };
  }

  return {
    DRAFT_DISCLAIMERS, roundMoney, entered, adjustComp, valueFromComps, valueSheet,
    monthlyPrincipalAndInterest, netOperatingIncome, capRate, cashOnCash, debtCoverageRatio,
    yearlyFromPaymentDeal, syncSavedLoan, savedRepairTotal, returnContext, dealReturns,
    flipProfit, maxOfferByRule, LOAN_PRESETS, CONFORMING_BASELINE_2026, dealPayment,
  };
});
