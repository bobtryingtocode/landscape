const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const finance = require('../finance');
const exp = require('../export-screen');

test('an export leaves out numbers that were not entered', () => {
  const parcel = { address: 'Sample home, Hovey Rd', town: 'Sample town', demo: true, assessed_total: 590000, price_paid: 310000, year_acquired: 2001 };
  const text = exp.text(parcel, { count: 0 }, null);
  assert.match(text, /Assessed total: \$590,000\.00/);
  assert.match(text, /Not a sale/);
  assert.match(text, /own deed: \$310,000\.00 \(2001\)/);
  assert.match(text, /Not a comp/);
  assert.match(text, /Value: No comps\. Source unavailable/);
  assert.match(text, /were not entered/);
  assert.match(text, /did not invent it/);
  assert.doesNotMatch(text, /not an appraisal/);
  assert.doesNotMatch(text, /not tax, legal/);
});

test('an export includes a value and a return the user already typed', () => {
  const range = finance.valueFromComps([360000]);
  const ret = finance.dealReturns({ rentAnnual: 20000, vacancyPercent: 10, operatingExpenses: 0, price: 240000 });
  const text = exp.text({ address: 'Lot', assessed_total: 1, price_paid: null }, range, ret);
  assert.match(text, /likely \$360,000\.00/);
  assert.match(text, /Net operating income: \$18,000\.00/);
  assert.match(text, /Cap rate: 7\.5%/);
  const html = exp.page({ address: 'Lot' }, range, ret);
  assert.match(html, /id="exportDownload"/);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
});

test('a zero or a rejected amount is not described as missing', () => {
  const rejected = finance.dealReturns({ rentAnnual: -1, vacancyPercent: 10, operatingExpenses: 0, price: 0, yearlyLoanPayment: 0, cashInvested: 0 });
  const text = exp.text({ address: 'Lot', assessed_total: 1 }, { count: 0 }, rejected);
  assert.match(text, /rent cannot be negative/);
  assert.doesNotMatch(text, /were not entered/);
  const zeros = finance.dealReturns({ rentAnnual: 20000, vacancyPercent: 10, operatingExpenses: 0, price: 0, yearlyLoanPayment: 0, cashInvested: 0 });
  const zeroText = exp.text({ address: 'Lot' }, { count: 0 }, zeros);
  assert.match(zeroText, /price entered is not above zero/);
  assert.match(zeroText, /cash you put in is not above zero/);
  assert.match(zeroText, /loan payment is not above zero/);
  assert.doesNotMatch(zeroText, /was not entered/);
  assert.doesNotMatch(zeroText, /no price was available/);
});

test('land without a total, and a zero price, are not reported as a sale', () => {
  const text = exp.text({ address: 'Lot', assessed_total: 0, assessed_land: 88000, price_paid: 0 }, { count: 0 }, null);
  assert.match(text, /No assessed total/);
  assert.match(text, /Assessed land: \$88,000\.00/);
  assert.match(text, /land portion only/);
  assert.match(text, /No sale price/);
  assert.doesNotMatch(text, /Assessed total: \$88,000\.00/);
  assert.doesNotMatch(text, /deed: \$0/);
});

test('cash-on-cash names a missing loan payment', () => {
  const ret = finance.dealReturns({ rentAnnual: 20000, vacancyPercent: 10, operatingExpenses: 0, price: 240000, cashInvested: 60000 });
  const text = exp.text({ address: 'Lot', assessed_total: 1 }, { count: 0 }, ret);
  assert.match(text, /Cash-on-cash: a yearly loan payment was not entered/);
  assert.doesNotMatch(text, /not available from these amounts/);
});

test('the native bundle copies the export script', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(src, /export-screen\.js/);
});
