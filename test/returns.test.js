// Return fixtures. Rent is typed. Nothing here is a market rent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const finance = require('../finance');
const screen = require('../return-screen');

test('cap rate, cash-on-cash, and debt coverage match the worked examples', () => {
  assert.equal(finance.capRate(18000, 240000).percent, 7.5);
  assert.equal(finance.cashOnCash(6000, 60000).percent, 10);
  assert.equal(finance.debtCoverageRatio(18000, 14400).ratio, 1.25);
});

test('rent, vacancy, and expenses are all required, and zero is not invented', () => {
  assert.equal(finance.netOperatingIncome({ rentAnnual: 18000 }), null);
  assert.equal(finance.netOperatingIncome({ rentAnnual: 18000, vacancyRate: 0.05 }), null);
  const noi = finance.netOperatingIncome({ rentAnnual: 20000, vacancyRate: 0.1, operatingExpenses: 0 });
  assert.equal(noi.vacancyLoss, 2000);
  assert.equal(noi.amount, 18000);
  const blank = finance.dealReturns({});
  assert.equal(blank.noi, null);
  assert.deepEqual(blank.missingIncome, ['yearly rent', 'vacancy', 'operating expenses']);
  assert.equal(finance.entered('$'), null);
  assert.equal(finance.entered('0'), 0);
});

test('a typed rent uses a value the user already figured, and not a made-up rent', () => {
  const out = finance.dealReturns({
    rentAnnual: '20,000', vacancyPercent: '10', operatingExpenses: '0', price: 240000, yearlyLoanPayment: 14400, cashInvested: 60000,
  });
  assert.equal(out.noi.amount, 18000);
  assert.equal(out.cap.percent, 7.5);
  assert.equal(out.coverage.ratio, 1.25);
  assert.equal(out.cashFlow, 3600);
  assert.equal(out.coc.percent, 6);
  const ctx = finance.returnContext(
    { sqft: 2000 },
    { values: { perSqft: 50, comps: [{ soldPrice: 350000, sqft: 1800 }] } }
  );
  assert.equal(ctx.valueLikely, 360000);
  assert.equal(ctx.yearlyLoan, null);
  assert.equal(ctx.repairTotal, null);
  const paid = finance.yearlyFromPaymentDeal({ price: 300000, downPercent: 0, years: 30, annualRatePercent: 6.5 });
  assert.equal(paid.monthly, 1896.2);
  assert.equal(paid.yearly, 22754.4);
});

test('a negative repair is not described as a blank line', () => {
  const ctx = finance.returnContext({}, { costs: { lines: [{ label: 'Roof', amount: -1 }] } });
  assert.equal(ctx.repairTotal, null);
  assert.equal(ctx.repairNegative, true);
  const html = screen.page({ address: 'Lot' }, {}, { missingIncome: [] }, ctx);
  assert.match(html, /cannot be negative/);
  assert.doesNotMatch(html, /still blank/);
  const blank = finance.returnContext({}, { costs: { lines: [{ label: 'Roof', amount: null }] } });
  assert.equal(blank.repairBlank, true);
  assert.equal(blank.repairNegative, false);
});

test('the screen leaves rent blank and does not show the draft legal sentence', () => {
  const result = finance.dealReturns({});
  const html = screen.page({ address: 'Sample home, Hovey Rd' }, { rentAnnual: null, vacancyPercent: null }, result, {});
  assert.match(html, /id="returnNoi">—/);
  assert.match(html, /id="ret-rent"/);
  assert.match(html, /value=""/);
  assert.match(html, /does not look up rent/);
  assert.match(html, /No value range on this parcel yet/);
  assert.match(html, /No payment is saved/);
  assert.match(html, /No repair total is saved/);
  assert.doesNotMatch(html, /not tax, legal, or investment advice/);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
});

test('the return scripts do not mention a protected characteristic', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'return-screen.js'), 'utf8');
  assert.doesNotMatch(src, /race|ethnicity|religion|disability|family status|empty nester/i);
});

test('the native bundle copies the return script', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(src, /return-screen\.js/);
});
