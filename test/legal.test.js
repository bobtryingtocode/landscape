// Public privacy and terms pages for the Google OAuth consent screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('privacy and terms are public, accurate, and routed without sign-in', () => {
  const privacy = read('privacy.html');
  const terms = read('terms.html');
  for (const html of [privacy, terms]) {
    assert.doesNotMatch(html, /signInWithOAuth|ls_session|supabase\.auth/);
    assert.match(html, /December 15, 2026/);
    assert.match(html, /https:\/\/github\.com\/bobtryingtocode/);
  }
  assert.match(privacy, /openid/);
  assert.match(privacy, /<strong>email<\/strong>/);
  assert.match(privacy, /<strong>profile<\/strong>/);
  assert.match(privacy, /name, email address, and profile picture/);
  assert.match(privacy, /Limited Use/);
  assert.match(privacy, /Google API Services User Data Policy/);
  assert.match(privacy, /do not sell/i);
  assert.match(privacy, /Supabase/);
  assert.match(privacy, /Vercel/);
  assert.match(privacy, /profile picture into the Landscape account tables/);
  assert.match(terms, /href="\/privacy\.html"/);
  assert.doesNotMatch(privacy + terms, /href="\/(?:privacy|terms)"(?!\.html)/);

  const vercel = JSON.parse(read('vercel.json'));
  const routes = Object.fromEntries(vercel.rewrites.map(r => [r.source, r.destination]));
  assert.equal(routes['/privacy'], '/privacy.html');
  assert.equal(routes['/terms'], '/terms.html');
  assert.equal(routes['/privacy/'], '/privacy.html');
  assert.equal(routes['/terms/'], '/terms.html');

  const sw = read('sw.js');
  assert.match(sw, /privacy\|terms/);
  assert.equal(/^\/(privacy|terms)(\.html)?\/?$/.test('/privacy'), true);
  assert.equal(/^\/(privacy|terms)(\.html)?\/?$/.test('/terms.html'), true);
  assert.equal(/^\/(privacy|terms)(\.html)?\/?$/.test('/index.html'), false);

  const index = read('index.html');
  assert.match(index, /href="\/privacy\.html"/);
  assert.match(index, /href="\/terms\.html"/);
  assert.doesNotMatch(index, /href="\/privacy"(?!\.html)|href="\/terms"(?!\.html)/);
  assert.match(index, /class="site-foot"/);
});
