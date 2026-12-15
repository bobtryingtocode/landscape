// Worked examples for the deal maths. Inputs are fixtures, not records of real properties.
const test = require('node:test');
const assert = require('node:assert/strict');
const finance = require('../finance');

test('a $300,000 loan at 6.5% for 30 years is $1,896.20 a month', () => {
  const out = finance.monthlyPrincipalAndInterest(300000, 6.5, 30);
  assert.equal(out.payment, 1896.2);
  assert.equal(out.totalInterest, 382632);
  assert.equal(out.months, 360);
});

test('cap rate, cash-on-cash, and debt coverage match the worked examples', () => {
  assert.equal(finance.capRate(18000, 240000).percent, 7.5);
  assert.equal(finance.cashOnCash(6000, 60000).percent, 10);
  assert.equal(finance.debtCoverageRatio(18000, 14400).ratio, 1.25);
});

test('a flip and the 70% rule match the worked examples', () => {
  const flip = finance.flipProfit({ arv: 400000, purchase: 250000, repairs: 60000, buyingAndHolding: 15000, sellingCostRate: 0.06 });
  assert.equal(flip.sellingCosts, 24000);
  assert.equal(flip.profit, 51000);
  assert.equal(finance.maxOfferByRule(400000, 60000).offer, 220000);
});

test('a size adjustment adds $50 for each extra square foot', () => {
  const out = finance.adjustComp({ soldPrice: 350000, compSqft: 1800, subjectSqft: 2000, perSqft: 50 });
  assert.equal(out.sizeAdjustment, 10000);
  assert.equal(out.adjusted, 360000);
});

test('zero interest charges no interest, and a cash purchase has no payment', () => {
  const free = finance.monthlyPrincipalAndInterest(360000, 0, 30);
  assert.equal(free.payment, 1000);
  assert.equal(free.totalInterest, 0);
  assert.equal(free.totalPaid, 360000);
  const cash = finance.monthlyPrincipalAndInterest(0, 6.5, 30);
  assert.equal(cash.payment, 0);
  assert.equal(cash.totalInterest, 0);
});

test('zero rent is a zero net, not a made-up income', () => {
  const noi = finance.netOperatingIncome({ rentAnnual: 0, vacancyRate: 0.05, operatingExpenses: 0 });
  assert.equal(noi.amount, 0);
  assert.equal(finance.capRate(0, 240000).percent, 0);
  assert.equal(finance.netOperatingIncome({ rentAnnual: 18000 }), null);
  assert.equal(finance.netOperatingIncome({ rentAnnual: 18000, vacancyRate: 0.05 }), null);
});

test('a missing size says what is missing, and a supplied rate is not blamed', () => {
  const noRate = finance.adjustComp({ soldPrice: 350000, compSqft: 1800, subjectSqft: 2000 });
  assert.equal(noRate.adjusted, 350000);
  assert.match(noRate.formula, /size rate/);
  const noSize = finance.adjustComp({ soldPrice: 350000, perSqft: 50, compSqft: 1800 });
  assert.equal(noSize.adjusted, 350000);
  assert.match(noSize.formula, /square feet/);
  assert.doesNotMatch(noSize.formula, /size rate was not supplied/);
});

test('one comp is the whole range, and no comps leave the value blank', () => {
  const one = finance.valueFromComps([360000]);
  assert.equal(one.count, 1);
  assert.equal(one.low, 360000);
  assert.equal(one.likely, 360000);
  assert.equal(one.high, 360000);
  const none = finance.valueFromComps([]);
  assert.equal(none.count, 0);
  assert.equal(none.likely, null);
  assert.match(none.note, /Source unavailable/);
});

test('a missing input is null, never a silent zero or NaN', () => {
  assert.equal(finance.monthlyPrincipalAndInterest(null, 6.5, 30), null);
  assert.equal(finance.capRate(18000, 0), null);
  assert.equal(finance.cashOnCash(6000, 0), null);
  assert.equal(finance.debtCoverageRatio(18000, 0), null);
  assert.equal(finance.flipProfit({ arv: 400000 }), null);
  assert.equal(finance.adjustComp({}), null);
  const text = JSON.stringify(finance.monthlyPrincipalAndInterest(100000, 5, 15));
  assert.equal(text.includes('NaN'), false);
});

test('a payment stays blank until the rate is typed, and missing tax is not treated as zero', () => {
  const finance = require('../finance');
  const blank = finance.dealPayment({ price: 300000, downPercent: 0, years: 30, annualRatePercent: null, taxAnnual: null, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0 });
  assert.equal(blank.pi, null);
  assert.equal(blank.monthlyTotal, null);
  assert.ok(blank.missingHousing.includes('property tax'));
  const full = finance.dealPayment({
    price: 300000, downPercent: 0, years: 30, annualRatePercent: 6.5,
    taxAnnual: 0, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0,
    closingCosts: 0, prepaids: 0, reserves: 0, sellerCredits: 0, points: 0,
  });
  assert.equal(full.loan, 300000);
  assert.equal(full.pi.payment, 1896.2);
  assert.equal(full.monthlyTotal, 1896.2);
  assert.equal(full.cashToClose, 0);
  const partial = finance.dealPayment({
    price: 400000, downPercent: 20, years: 30, annualRatePercent: 6.5,
    taxAnnual: 0, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0,
    closingCosts: null, prepaids: 0, reserves: 0, sellerCredits: 0, points: 0,
  });
  assert.equal(partial.down, 80000);
  assert.equal(partial.loan, 320000);
  assert.equal(partial.cashToClose, null);
  assert.ok(partial.missingCash.includes('closing costs'));
  assert.equal(partial.aboveBaseline, false);
  assert.equal(partial.alreadyAt80, true);
  assert.equal(partial.balanceHits80Month, null);
  assert.equal(finance.entered('$'), null);
  assert.equal(finance.entered('%'), null);
  assert.equal(finance.entered('0'), 0);
  const zeroRate = finance.dealPayment({ price: 100000, downPercent: 20, years: 30, annualRatePercent: 0, taxAnnual: 0, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0, closingCosts: 0, prepaids: 0, reserves: 0, sellerCredits: 0, points: 0 });
  assert.equal(zeroRate.alreadyAt80, true);
  const badRate = finance.dealPayment({ price: 100000, downPercent: 20, years: 30, annualRatePercent: -1 });
  assert.equal(badRate.pi, null);
  assert.ok(badRate.missingForPayment.includes('an interest rate of zero or more'));
  const shortTerm = finance.dealPayment({ price: 100000, downPercent: 20, years: 0.01, annualRatePercent: 6.5 });
  assert.equal(shortTerm.pi, null);
  assert.ok(shortTerm.missingForPayment.some(item => item.indexOf('at least one month') >= 0));
  const typed = finance.dealPayment({ price: '$735,000', downPercent: '20%', years: 30, annualRatePercent: '6.5%', taxAnnual: 0, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0, closingCosts: 0, prepaids: 0, reserves: 0, sellerCredits: 0, points: 0 });
  assert.equal(typed.price, 735000);
  assert.equal(typed.down, 147000);
  assert.equal(typed.pi.payment, 3716.56);
  const jumbo = finance.dealPayment({ price: 1000000, downPercent: 0, years: 30, annualRatePercent: 6.5, taxAnnual: 0, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0, closingCosts: 0, prepaids: 0, reserves: 0, sellerCredits: 0, points: 0 });
  assert.equal(jumbo.aboveBaseline, true);
  assert.equal(jumbo.baselineLimit, 832750);
  const pointsOnly = finance.dealPayment({ points: 1, closingCosts: 0, prepaids: 0, reserves: 0, sellerCredits: 0, downPayment: 0 });
  assert.equal(pointsOnly.cashToClose, null);
  assert.equal(pointsOnly.missingCash.includes('points'), false);
  assert.ok(pointsOnly.missingCash.includes('a loan amount to price the points'));
  const overflow = finance.dealPayment({ price: 300000, downPercent: 20, years: 100, annualRatePercent: 100000, taxAnnual: 0, insuranceMonthly: 0, mortgageInsuranceMonthly: 0, hoaMonthly: 0, floodMonthly: 0 });
  assert.equal(overflow.pi, null);
  assert.ok(overflow.missingForPayment.some(item => item.indexOf('calculated') >= 0));
  const negativeDown = finance.dealPayment({ price: 100000, downPayment: -50000, years: 30, annualRatePercent: 6.5 });
  assert.equal(negativeDown.pi, null);
  assert.equal(negativeDown.loan, null);
  assert.ok(negativeDown.rejected.includes('down payment'));
  const kept = finance.syncSavedLoan({ yearlyLoanPayment: 22754.4, loanSource: 'Payment you entered' }, 22754.4);
  assert.equal(kept.yearlyLoanPayment, 22754.4);
  const cleared = finance.syncSavedLoan({ yearlyLoanPayment: 22754.4, loanSource: 'Payment you entered' }, null);
  assert.equal(cleared.yearlyLoanPayment, null);
  assert.equal(cleared.loanSource, '');
  const typedLoan = finance.syncSavedLoan({ yearlyLoanPayment: 100, loanSource: 'You' }, null);
  assert.equal(typedLoan.yearlyLoanPayment, 100);
  assert.equal(typedLoan.loanSource, 'You');
});

test('loan presets set a down payment and a term, and never an interest rate', () => {
  const finance = require('../finance');
  const ids = finance.LOAN_PRESETS.map(p => p.id);
  assert.deepEqual(ids, ['conventional', 'fha', 'va', 'usda', 'jumbo']);
  for (const preset of finance.LOAN_PRESETS) {
    assert.equal(Object.prototype.hasOwnProperty.call(preset, 'annualRatePercent'), false);
    assert.ok(preset.sourceUrl.startsWith('https://'));
    assert.equal(preset.reviewed, '2026-12-15');
  }
  assert.equal(finance.LOAN_PRESETS.find(p => p.id === 'fha').downPercent, 3.5);
  assert.equal(finance.LOAN_PRESETS.find(p => p.id === 'va').downPercent, 0);
});

test('the maths module does not mention a protected characteristic', () => {
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'finance.js'), 'utf8');
  const prose = src.replace(/https?:\/\/\S+/g, '');
  assert.doesNotMatch(prose, /\b(race|ethnicity|religion|disability)\b|\bfamily status\b|\bempty nester/i);
});
