// Google sign-in via Supabase Auth: callback URLs and the PKCE authorize redirect.
// Does not need a database or a real Google client. The live probe is optional
// (OAUTH_LIVE=1 plus SUPABASE_PUBLISHABLE_KEY or SUPABASE_ANON_KEY).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const oauth = require('../auth-oauth');

const PROJECT = 'https://glhdrtscwjnfwbzyquii.supabase.co';
const APP = 'https://landscape-henna.vercel.app';
const memoryStorage = () => {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    _dump: () => m,
  };
};

test('callback URLs stay on the allow-list for production, local dev, and the iPhone bridge', () => {
  assert.equal(oauth.callbackUrl({ origin: APP + '/' }), APP + '/?auth=callback');
  assert.equal(oauth.callbackUrl({ origin: 'http://localhost:3000', pathname: '/index.html' }), 'http://localhost:3000/?auth=callback');
  assert.equal(oauth.callbackUrl({ origin: 'http://127.0.0.1:3000' }), 'http://127.0.0.1:3000/?auth=callback');
  assert.equal(
    oauth.callbackUrl({ native: true, hostedOrigin: APP + '/' }),
    APP + '/api/auth-native-callback',
  );
  assert.throws(() => oauth.callbackUrl({ native: true, hostedOrigin: '' }), /LANDSCAPE_API/);
  assert.throws(() => oauth.callbackUrl({ origin: '' }), /hosted app/);
});

test('the return parser keeps the PKCE code and surfaces provider errors', () => {
  const ok = oauth.parseAuthReturn(APP + '/?auth=callback&code=auth-code-1');
  assert.equal(ok.code, 'auth-code-1');
  assert.equal(ok.access_token, '');
  const denied = oauth.parseAuthReturn(APP + '/?auth=callback&error=access_denied&error_description=User%20cancelled');
  assert.match(denied.error, /cancelled/i);
  assert.equal(denied.error_code, 'access_denied');
  const implicit = oauth.parseAuthReturn(APP + '/#access_token=tok&refresh_token=ref');
  assert.equal(implicit.access_token, 'tok');
  assert.equal(implicit.refresh_token, 'ref');
});

test('the owner hint names this project’s Google callback and the app redirect URLs', () => {
  const hint = oauth.googleSetupHint({ supabaseUrl: PROJECT, appUrl: APP });
  assert.match(hint, /https:\/\/glhdrtscwjnfwbzyquii\.supabase\.co\/auth\/v1\/callback/);
  assert.match(hint, /glhdrtscwjnfwbzyquii/);
  assert.match(hint, new RegExp(APP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/\\?auth=callback'));
  assert.match(hint, /http:\/\/localhost:3000\/\*\*/);
  assert.match(hint, /landscape:\/\/auth\/callback/);
  assert.match(hint, /never commit/i);
});

test('signInWithOAuth builds a PKCE redirect to this project’s authorize endpoint', async () => {
  const storage = memoryStorage();
  const client = createClient(PROJECT, 'sb_publishable_test_not_a_secret', {
    auth: {
      detectSessionInUrl: false,
      persistSession: true,
      flowType: 'pkce',
      storage,
      autoRefreshToken: false,
    },
  });
  const redirectTo = oauth.callbackUrl({ origin: APP });
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true },
  });
  assert.equal(error, null);
  const u = new URL(data.url);
  assert.equal(u.origin + u.pathname, PROJECT + '/auth/v1/authorize');
  assert.equal(u.searchParams.get('provider'), 'google');
  assert.equal(u.searchParams.get('redirect_to'), redirectTo);
  assert.equal(u.searchParams.get('code_challenge_method'), 's256');
  assert.match(u.searchParams.get('code_challenge') || '', /^[A-Za-z0-9_-]{20,}$/);
  const verifierKeys = [...storage._dump().keys()].filter(k => /code-verifier/.test(k));
  assert.equal(verifierKeys.length, 1, 'PKCE verifier must be stored for the callback exchange');
});

test('the page starts Google with that same PKCE client and exchanges the code on return', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /src="auth-oauth\.js"/);
  assert.match(html, /flowType:'pkce'/);
  assert.match(html, /detectSessionInUrl:false/);
  assert.match(html, /signInWithOAuth\(\{provider,options:\{redirectTo,skipBrowserRedirect:!!NATIVE\}\}\)/);
  assert.match(html, /exchangeCodeForSession\(parsed\.code\)/);
  assert.match(html, /action:'login_oauth'/);
  assert.match(html, /action:'logout'/);
  assert.doesNotMatch(html, /service_role|SUPABASE_SERVICE_ROLE|GOOGLE_CLIENT_SECRET/);
});

test('live authorize endpoint accepts the PKCE URL', { skip: !process.env.OAUTH_LIVE }, async () => {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  assert.ok(key, 'set SUPABASE_PUBLISHABLE_KEY or SUPABASE_ANON_KEY');
  const storage = memoryStorage();
  const client = createClient(PROJECT, key, {
    auth: { detectSessionInUrl: false, persistSession: true, flowType: 'pkce', storage, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: oauth.callbackUrl({ origin: APP }), skipBrowserRedirect: true },
  });
  assert.equal(error, null);
  const res = await fetch(data.url, { redirect: 'manual', headers: { apikey: key, Authorization: 'Bearer ' + key } });
  const body = await res.text();
  // Until the owner enables Google, Auth answers 400. A redirect to Google means the provider is on.
  const providerOff = res.status === 400 && /provider is not enabled|unsupported provider/i.test(body);
  const toGoogle = res.status >= 300 && res.status < 400 && /accounts\.google\.com|supabase\.co\/auth\/v1\/authorize/.test(res.headers.get('location') || '');
  assert.ok(providerOff || toGoogle, `unexpected authorize response ${res.status}: ${body.slice(0, 180)}`);
});
