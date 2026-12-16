// Guards on the single-page app. These read the source so a regression in the
// inline script fails without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

test('the owner connections report has its own element', () => {
  assert.equal([...html.matchAll(/id="connOut"/g)].length, 1);
  assert.match(html, /id="usageConn"/);
  assert.match(html, /#usageConn/);
});

test('parcel text that comes from records is escaped, and links stay http(s)', () => {
  assert.match(html, /esc\(p\.land_use/);
  assert.match(html, /safeHref\(p\.source_url\)/);
  assert.match(html, /safeHref\(p\.listing_url\)/);
  assert.doesNotMatch(html, /href="'\+esc\(p\.source_url\)/);
});

test('scores and the sample set do not infer life stage or family status', () => {
  assert.doesNotMatch(html, /life-stage/i);
  assert.doesNotMatch(html, /empty nester/i);
  assert.doesNotMatch(html, /Young Family/i);
  assert.doesNotMatch(html, /young family/i);
  assert.match(html, /Sample owner \(not a real person\)/);
  assert.doesNotMatch(html, /const t='Londonderry'/);
  assert.doesNotMatch(html, /S\.search\.town='Londonderry'/);
});

test('a blank state is not treated as New Hampshire', () => {
  assert.doesNotMatch(html, /\|\|'NH'/);
});

test('a New Hampshire map pull keeps the state on each parcel', () => {
  assert.match(html, /town:t,state:st,/);
  assert.match(html, /if\(!S\.search\.state\)S\.search\.state=st/);
  assert.match(html, /#l-state/);
});

test('the service worker cache name changes when the app shell changes', () => {
  assert.match(sw, /landscape-v6/);
  assert.match(sw, /finance\.js/);
  assert.match(sw, /value-screen\.js/);
  assert.match(sw, /return-screen\.js/);
  assert.match(sw, /compare-screen\.js/);
  assert.match(html, /id="dStage"/);
  assert.match(html, /function copyHeldList/);
  assert.match(html, /if\(!home&&p\.assessed_land\)return/);
  assert.doesNotMatch(html, /assessed_total:n\('#a-atotal'\)\|\|n\('#a-aland'\)/);
  assert.match(html, /LandscapeCompare\.money\(range\.likely\)/);
  assert.match(html, /function assessedCite/);
  assert.match(html, /Reference assessed land/);
  assert.match(html, /Assessed land/);
  assert.doesNotMatch(html, /s\.held=LandscapeCompare/);
  assert.doesNotMatch(html, /S\.held=LandscapeCompare/);
  assert.match(html, /id="dValue"/);
  assert.match(html, /id="dReturns"/);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
  assert.doesNotMatch(html, /not an appraisal/);
  assert.doesNotMatch(html, /not tax, legal, or investment advice/);
});
