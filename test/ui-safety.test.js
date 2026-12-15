// Guards on the single-page app. These read the source so a regression in the
// inline script fails without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

test('customer questions go to one support address, and the sending address stays Resend', () => {
  const lib = fs.readFileSync(path.join(__dirname, '..', 'api', '_lib.js'), 'utf8');
  assert.match(html, /mailto:rwish@datarevvy.com/);
  assert.match(html, /id="supportMail"/);
  assert.match(html, /id="landSupportMail"/);
  assert.match(html, /body\.landing-on #supportLine\{display:none!important\}/);
  assert.match(html, /\.liquid-questions\{[^}]*background:#1E3D2E/);
  assert.match(html, /\.liquid-questions a\{color:#fff/);
  assert.match(lib, /const SUPPORT_EMAIL = 'rwish@datarevvy.com'/);
  assert.match(lib, /reply_to: supportEmail\(\)/);
  assert.match(lib, /Landscape <onboarding@resend\.dev>/);
});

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
  assert.match(sw, /landscape-v4/);
  assert.match(sw, /scoring\.js/);
  assert.match(sw, /finance\.js/);
});

test('nationwide search shows the cost before it runs and scores come from the shared module', () => {
  assert.match(html, /id="nationCost"/);
  assert.match(html, /id="nationJobs"/);
  assert.match(html, /Find stays off until the balance covers/);
  assert.match(html, /One credit is one owner record that comes back/);
  assert.match(html, /Estimated data cost is unavailable until the app can reach the server/);
  assert.match(html, /LandscapeScore\.dealScore/);
  assert.match(html, /LandscapeScore\.sellScore/);
  assert.match(html, /src="scoring\.js"/);
  const scoring = fs.readFileSync(path.join(__dirname, '..', 'scoring.js'), 'utf8');
  assert.doesNotMatch(scoring, /life-stage/i);
  assert.match(scoring, /long hold on the public record/);
});
