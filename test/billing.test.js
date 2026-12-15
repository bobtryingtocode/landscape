// End-to-end checks for accounts, credits, pricing, Stripe and Google sign-in.
// Runs the real API handlers against a real Postgres (TEST_DATABASE_URL) with Stripe, Supabase Auth and
// Anthropic replaced by small in-memory stand-ins. Run: TEST_DATABASE_URL=postgres://... npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

const DB = process.env.TEST_DATABASE_URL;
if (!DB) { test('billing (skipped: set TEST_DATABASE_URL to run)', { skip: true }, () => {}); return; }

for (const k of ['POSTGRES_URL', 'DATABASE_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED']) delete process.env[k];
Object.assign(process.env, { SUPABASE_DB_URL: DB, STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_test', OWNER_EMAILS: 'owner@example.com', APP_URL: 'https://app.test', ANTHROPIC_API_KEY: 'sk-ant-fake', SUPABASE_URL: 'https://auth.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', FREE_CREDITS: '', APIFY_TOKEN: 'apify_test', STRIPE_PRICE_SEARCH20: 'price_test_search20', STRIPE_PRICE_SEARCH40: 'price_test_search40', STRIPE_PRICE_AGENT: 'price_test_agent', STRIPE_PRICE_BROKER: 'price_test_broker', STRIPE_PRICE_INVESTOR: 'price_test_investor' });

// ---------- stand-in for Stripe ----------
const S = { prices: [], sessions: {}, subs: {}, invoices: {}, customers: {}, calls: [], n: 0, failNext: null };
for (const [sku, id, amount, recurring] of [['search20','price_test_search20',500,null],['search40','price_test_search40',1000,null],['agent','price_test_agent',2000,{interval:'month'}],['broker','price_test_broker',4000,{interval:'month'}],['investor','price_test_investor',6000,{interval:'month'}]]) {
  S.prices.push({ id, lookup_key: null, unit_amount: amount, recurring, metadata: { sku } });
}
const invoice = status => { const i = { id: `in_test_${++S.n}`, status }; S.invoices[i.id] = i; return i.id; };
const id = p => `${p}_test_${++S.n}`;
function unform(body) {
  const out = {};
  for (const [k, v] of new URLSearchParams(body || '')) {
    const path = k.replace(/\]/g, '').split('['); let o = out;
    path.forEach((part, i) => { if (i === path.length - 1) o[part] = v; else o = o[part] = o[part] || {}; });
  }
  return out;
}
function stripeApi(method, path, q, body) {
  S.calls.push({ method, path, body });
  if (S.failNext) { const f = S.failNext; S.failNext = null; return [f.status, { error: f.error }]; }
  if (path === 'prices' && method === 'GET') return [200, { data: S.prices.filter(p => p.lookup_key === q.get('lookup_keys[0]')) }];
  if (path === 'prices' && method === 'POST') { const p = { id: id('price'), lookup_key: body.lookup_key, unit_amount: +body.unit_amount, recurring: body.recurring || null, metadata: body.metadata || {} }; S.prices.push(p); return [200, p]; }
  if (path === 'customers' && method === 'POST') {
    const c = { id: id('cus'), email: body.email, metadata: body.metadata || {} };
    S.customers[c.id] = c; return [200, c];
  }
  if (path === 'checkout/sessions' && method === 'POST') {
    if (body.customer && !/^cus_test_/.test(body.customer)) return [404, { error: { code: 'resource_missing', message: 'No such customer' } }];
    const s = { id: id('cs'), url: 'https://checkout.test/pay', mode: body.mode, status: 'open', payment_status: 'unpaid', created: Math.floor(Date.now() / 1000), metadata: body.metadata, client_reference_id: body.client_reference_id, customer: body.customer || null, subscription: null, _price: body.line_items[0].price, _sub_meta: body.subscription_data && body.subscription_data.metadata, _success: body.success_url };
    S.sessions[s.id] = s; return [200, s];
  }
  let m;
  if ((m = path.match(/^checkout\/sessions\/(.+)$/))) return S.sessions[m[1]] ? [200, S.sessions[m[1]]] : [404, { error: { code: 'resource_missing', message: 'No such session' } }];
  if ((m = path.match(/^invoices\/(.+)$/))) return S.invoices[m[1]] ? [200, S.invoices[m[1]]] : [404, { error: { code: 'resource_missing', message: 'No such invoice' } }];
  if ((m = path.match(/^subscriptions\/(.+)$/))) {
    const sub = S.subs[m[1]]; if (!sub) return [404, { error: { code: 'resource_missing', message: 'No such subscription' } }];
    if (method === 'POST') {
      if (body.items) sub.items.data[0].price = S.prices.find(p => p.id === body.items[0].price);
      if (body.metadata) sub.metadata = body.metadata;
      if (body.cancel_at_period_end) sub.cancel_at_period_end = body.cancel_at_period_end === 'true';
      if (body.billing_cycle_anchor === 'now') { const now = Math.floor(Date.now() / 1000) + (++S.n); sub.items.data[0].current_period_start = now; sub.items.data[0].current_period_end = now + 30 * 86400; sub.latest_invoice = invoice('paid'); }
    }
    return [200, sub];
  }
  if (path === 'billing_portal/sessions') return body.configuration || S.portalReady ? [200, { url: 'https://portal.test/x' }] : [400, { error: { message: 'No configuration provided and your test mode default configuration has not been created.' } }];
  if (path === 'billing_portal/configurations') return [200, { id: id('bpc') }];
  return [404, { error: { message: 'unknown ' + path } }];
}
// The customer pays on Stripe's page.
function pay(sessionId, { paid = true } = {}) {
  const s = S.sessions[sessionId]; s.status = 'complete'; s.payment_status = paid ? 'paid' : 'unpaid'; s.customer = s.customer || id('cus');
  if (s.mode === 'subscription') {
    const now = Math.floor(Date.now() / 1000);
    const sub = { id: id('sub'), status: 'active', customer: s.customer, latest_invoice: invoice('paid'), metadata: s._sub_meta, cancel_at_period_end: false, items: { data: [{ id: id('si'), price: S.prices.find(p => p.id === s._price), current_period_start: now, current_period_end: now + 30 * 86400 }] } };
    S.subs[sub.id] = sub; s.subscription = sub.id;
  }
  return s;
}
const AUTH = { users: {} };
const APIFY = { delayMs: 0, runs: {}, datasets: {} };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
global.fetch = async (url, opts = {}) => {
  const u = new URL(url); const method = opts.method || 'GET';
  if (u.hostname === 'api.stripe.com') { const [st, body] = stripeApi(method, u.pathname.replace('/v1/', ''), u.searchParams, unform(opts.body)); return json(st, body); }
  if (u.hostname === 'auth.test') {
    if (u.pathname === '/auth/v1/settings') return json(200, { external: { google: true, github: false, email: true } });
    if (u.pathname === '/auth/v1/user') { const who = AUTH.users[(opts.headers.Authorization || '').slice(7)]; return who ? json(200, who) : json(401, { msg: 'invalid JWT' }); }
    return json(204, {});
  }
  if (u.hostname === 'api.anthropic.com') return json(200, { model: 'claude-test', content: [{ type: 'text', text: '## Property\nok' }] });
  if (u.hostname === 'app.regrid.com') {
    APIFY.regridCalls = (APIFY.regridCalls || 0) + 1;
    if (String(url).includes('token=')) APIFY.regridSawToken = true;
    if (!APIFY.regrid) return json(503, { error: 'no coverage' });
    return json(200, APIFY.regrid);
  }
  if (u.hostname === 'api.apify.com') {
    if (APIFY.delayMs) await new Promise(r => setTimeout(r, APIFY.delayMs));
    const run = u.pathname.match(/\/actor-runs\/([^/?]+)/);
    if (run) return APIFY.runs[run[1]] ? json(200, { data: APIFY.runs[run[1]] }) : json(404, { error: { message: 'no run' } });
    const ds = u.pathname.match(/\/datasets\/([^/]+)\/items/);
    if (ds) return APIFY.datasets[ds[1]] ? json(200, APIFY.datasets[ds[1]]) : json(404, { error: { message: 'no dataset' } });
    return json(404, { error: { message: 'unknown apify ' + u.pathname } });
  }
  throw new Error('unexpected fetch ' + url);
};

const L = require('../api/_lib');
const api = require('../api/landscape');
const webhook = require('../api/stripe-webhook');

function call(body, token) {
  return new Promise(resolve => {
    const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(j) { resolve({ status: this.code, body: j }); }, end() { resolve({ status: this.code, body: null }); } };
    api({ method: 'POST', headers: Object.assign({ origin: 'https://app.test' }, token ? { authorization: 'Bearer ' + token } : {}), body }, res);
  });
}
function hook(event, { secret = 'whsec_test' } = {}) {
  const raw = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const req = Readable.from([raw]); req.method = 'POST'; req.headers = { 'stripe-signature': `t=${t},v1=${sig}` };
  return new Promise(resolve => { const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ status: this.code, body: j }); }, end() { resolve({ status: this.code }); } }; webhook(req, res); });
}
async function signIn(email) {
  const tok = 'supabase-access-token-' + email; AUTH.users[tok] = { id: crypto.randomUUID(), email, email_confirmed_at: new Date().toISOString() };
  const r = await call({ action: 'login_oauth', access_token: tok }); assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token;
}
const me = async token => (await call({ action: 'me' }, token)).body;
const evt = (type, object) => ({ id: id('evt'), type, data: { object } });

test('billing', async t => {
  // Start from an empty database, so the test also proves a brand-new one sets itself up.
  const { Pool } = require('pg'); const pool = new Pool({ connectionString: DB });
  await pool.query('drop table if exists parcel_cache, rate_hits, usage_events, searches, credit_ledger, sessions, login_codes, profiles, meta cascade'); await pool.end();
  let alice, bob;

  await t.test('a fresh database sets itself up, and the pricing table is what was asked for', async () => {
    const r = await call({ action: 'plans' });
    assert.deepEqual(r.body.editions.map(e => [e.sku, e.price, e.credits]), [['agent', 20, 100], ['broker', 40, 240], ['investor', 60, 400]]);
    assert.deepEqual(r.body.searches.map(e => [e.sku, e.price, e.credits]), [['search20', 5, 20], ['search40', 10, 40]]);
    assert.equal(r.body.credit_rule.includes('one owner record'), true);
    assert.equal(r.body.regrid.available, false);
    const v = await L.q`select value from meta where key = 'schema_version'`; assert.equal(v[0].value, '19');
    assert.equal(r.body.data_cost.export_row, 0.02);
    assert.equal(r.body.data_cost.run_overhead, 0.005);
  });

  await t.test('Google sign-in through Supabase opens a session and only offers providers that are switched on; an unverified or unknown token is refused', async () => {
    const cfg = await call({ action: 'auth_config' }); assert.deepEqual(cfg.body.providers, ['google']); assert.deepEqual(cfg.body.wanted_providers, ['google', 'github', 'apple']);
    alice = await signIn('Alice@Example.com'); bob = await signIn('bob@example.com');
    const a = await me(alice); assert.equal(a.email, 'alice@example.com'); assert.equal(a.plan, 'free'); assert.equal(a.credits, 0);
    AUTH.users['unverified-token-0123456789'] = { id: crypto.randomUUID(), email: 'eve@example.com', email_confirmed_at: null };
    assert.equal((await call({ action: 'login_oauth', access_token: 'unverified-token-0123456789' })).status, 403);
    assert.equal((await call({ action: 'login_oauth', access_token: 'never-issued-token-0123456789' })).status, 401);
    assert.equal((await call({ action: 'me' }, 'not-a-real-session-token-000000')).status, 401);
  });

  let packSession;
  await t.test('a one-time search adds its credits exactly once, however many times Stripe or the browser reports it', async () => {
    const c = await call({ action: 'checkout', sku: 'search20' }, alice); assert.equal(c.status, 200, JSON.stringify(c.body)); assert.equal(c.body.url, 'https://checkout.test/pay');
    packSession = Object.keys(S.sessions).pop();
    assert.match(S.sessions[packSession]._success, /session_id=\{CHECKOUT_SESSION_ID\}/);
    const early = await call({ action: 'checkout_confirm', session_id: packSession }, alice); assert.equal(early.body.ok, false); assert.equal((await me(alice)).credits, 0);
    pay(packSession);
    assert.equal((await call({ action: 'checkout_confirm', session_id: packSession }, alice)).body.me.credits, 20);
    await call({ action: 'checkout_confirm', session_id: packSession }, alice);
    assert.equal((await hook(evt('checkout.session.completed', S.sessions[packSession]))).status, 200);
    assert.equal((await hook(evt('checkout.session.completed', S.sessions[packSession]))).status, 200);
    const a = await me(alice); assert.equal(a.credits, 20); assert.equal(a.purchased, 20);
  });

  await t.test('nobody can claim someone else\'s payment, and a forged webhook is refused', async () => {
    assert.equal((await call({ action: 'checkout_confirm', session_id: packSession }, bob)).status, 403);
    assert.equal((await me(bob)).credits, 0);
    assert.equal((await call({ action: 'checkout_confirm', session_id: 'cs_../../x' }, bob)).status, 400);
    assert.equal((await hook(evt('checkout.session.completed', S.sessions[packSession]), { secret: 'whsec_wrong' })).status, 400);
  });

  await t.test('an unpaid (delayed) checkout gives nothing until the money arrives', async () => {
    await call({ action: 'checkout', sku: 'search40' }, bob); const sid = Object.keys(S.sessions).pop();
    pay(sid, { paid: false });
    await hook(evt('checkout.session.completed', S.sessions[sid])); assert.equal((await me(bob)).credits, 0);
    S.sessions[sid].payment_status = 'paid';
    await hook(evt('checkout.session.async_payment_succeeded', S.sessions[sid])); assert.equal((await me(bob)).credits, 40);
  });

  let sub;
  await t.test('starting the Agent Edition fills 100 credits on top of bought ones', async () => {
    await call({ action: 'checkout', sku: 'agent' }, alice); const sid = Object.keys(S.sessions).pop(); pay(sid); sub = S.subs[S.sessions[sid].subscription];
    await hook(evt('checkout.session.completed', S.sessions[sid]));
    await call({ action: 'checkout_confirm', session_id: sid }, alice);
    const a = await me(alice); assert.equal(a.plan, 'agent'); assert.equal(a.plan_label, 'Agent Edition'); assert.equal(a.credits, 120); assert.equal(a.purchased, 20); assert.equal(a.has_subscription, true);
    assert.equal(S.calls.filter(c => c.path === 'prices' && c.method === 'POST').length, 0);
    assert.equal(S.sessions[sid]._price, 'price_test_agent');
  });

  await t.test('spending uses the monthly allowance first; a refund puts bought credits back', async () => {
    const u = (await L.q`select user_id from profiles where email = 'alice@example.com'`)[0].user_id;
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 105, p_reason: 'nationwide_search', p_ref: 'job/x/1' })).ok, true);
    let a = await me(alice); assert.equal(a.credits, 15); assert.equal(a.purchased, 15);
    await L.rpc('add_credits', { p_user: u, p_amount: 8, p_reason: 'refund_short_results', p_ref: 'job/x/1' });
    a = await me(alice); assert.equal(a.credits, 23); assert.equal(a.purchased, 20);
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 999, p_reason: 'x', p_ref: 'job/x/2' })).ok, false);
    assert.equal((await me(alice)).credits, 23);
  });

  await t.test('a paid renewal refills the allowance once; bought credits survive it', async () => {
    const it = sub.items.data[0]; it.current_period_start += 30 * 86400; it.current_period_end += 30 * 86400;
    const inv = { id: id('in'), billing_reason: 'subscription_cycle', parent: { subscription_details: { subscription: sub.id } } };
    await hook(evt('invoice.paid', inv)); await hook(evt('invoice.paid', inv)); await hook(evt('customer.subscription.updated', sub));
    const a = await me(alice); assert.equal(a.credits, 120); assert.equal(a.purchased, 20);
  });

  await t.test('a missed webhook is caught the next time the customer opens the app', async () => {
    const u = (await L.q`select user_id from profiles where email = 'alice@example.com'`)[0].user_id;
    await L.rpc('spend_credits', { p_user: u, p_amount: 100, p_reason: 'nationwide_search', p_ref: 'job/x/3' });
    const it = sub.items.data[0]; it.current_period_start += 30 * 86400; it.current_period_end += 30 * 86400;
    await L.q`update profiles set renews_at = now() - interval '1 day' where user_id = ${u}`;
    const a = await me(alice); assert.equal(a.credits, 120); assert.ok(new Date(a.renews_at) > new Date());
  });

  await t.test('a failed renewal does not refill, and says so', async () => {
    const u = (await L.q`select user_id from profiles where email = 'alice@example.com'`)[0].user_id;
    await L.rpc('spend_credits', { p_user: u, p_amount: 100, p_reason: 'nationwide_search', p_ref: 'job/x/4' });
    const it = sub.items.data[0]; it.current_period_start += 30 * 86400; it.current_period_end += 30 * 86400; sub.status = 'past_due';
    await hook(evt('customer.subscription.updated', sub));
    let a = await me(alice); assert.equal(a.credits, 20); assert.equal(a.payment_due, true);
    assert.equal((await call({ action: 'checkout', sku: 'broker' }, alice)).status, 402);
    sub.status = 'active'; await hook(evt('invoice.paid', { id: id('in'), subscription: sub.id }));
    a = await me(alice); assert.equal(a.credits, 120); assert.equal(a.payment_due, false);
  });

  await t.test('upgrading changes the one subscription, starts a new month and fills the bigger allowance', async () => {
    const before = Object.keys(S.subs).length;
    const r = await call({ action: 'checkout', sku: 'investor' }, alice); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.changed, true);
    const upd = S.calls.filter(c => c.method === 'POST' && c.path === 'subscriptions/' + sub.id).pop().body;
    assert.equal(upd.billing_cycle_anchor, 'now'); assert.equal(upd.proration_behavior, 'always_invoice'); assert.equal(upd.payment_behavior, 'error_if_incomplete');
    assert.equal(Object.keys(S.subs).length, before);
    const a = await me(alice); assert.equal(a.plan, 'investor'); assert.equal(a.credits, 420);
    assert.equal((await call({ action: 'checkout', sku: 'investor' }, alice)).status, 400);
  });

  await t.test('a declined card on upgrade changes nothing', async () => {
    await call({ action: 'checkout', sku: 'agent' }, bob); const sid = Object.keys(S.sessions).pop(); pay(sid); await call({ action: 'checkout_confirm', session_id: sid }, bob);
    assert.equal((await me(bob)).credits, 140);
    const calls = S.calls.length; S.failNext = null;
    const orig = stripeFailOnUpdate(); const r = await call({ action: 'checkout', sku: 'broker' }, bob); orig();
    assert.equal(r.status, 402); const b = await me(bob); assert.equal(b.plan, 'agent'); assert.equal(b.credits, 140); assert.ok(S.calls.length > calls);
  });

  await t.test('switching down keeps this month\'s credits and bills the lower price from the next renewal', async () => {
    const r = await call({ action: 'checkout', sku: 'agent' }, alice); assert.equal(r.body.changed, true);
    const upd = S.calls.filter(c => c.method === 'POST' && c.path === 'subscriptions/' + sub.id).pop().body;
    assert.equal(upd.proration_behavior, 'none'); assert.equal(upd.billing_cycle_anchor, undefined);
    let a = await me(alice); assert.equal(a.plan, 'agent'); assert.equal(a.credits, 420);
    const it = sub.items.data[0]; it.current_period_start += 30 * 86400; it.current_period_end += 30 * 86400;
    await hook(evt('invoice.paid', { id: id('in'), subscription: sub.id }));
    a = await me(alice); assert.equal(a.credits, 120);
  });

  await t.test('the proposal pack is for Broker and Investor; briefs are capped per day', async () => {
    const body = { parcel: { address: '1 Main St', town: 'Keene' }, scores: {}, offers: [] };
    assert.equal((await call(Object.assign({ action: 'ai_proposal' }, body), alice)).status, 402);
    assert.equal((await call(Object.assign({ action: 'ai_brief' }, body), alice)).status, 200);
    await call({ action: 'checkout', sku: 'broker' }, alice);
    assert.equal((await call(Object.assign({ action: 'ai_proposal' }, body), alice)).status, 200);
    const carol = await signIn('carol@example.com');
    for (let i = 0; i < L.LIMITS.free.ai_per_day; i++) assert.equal((await call(Object.assign({ action: 'ai_brief' }, body), carol)).status, 200);
    assert.equal((await call(Object.assign({ action: 'ai_brief' }, body), carol)).status, 429);
  });

  await t.test('cancelling shows an end date, and when it ends the account is Free with bought credits intact', async () => {
    sub.cancel_at_period_end = true; await hook(evt('customer.subscription.updated', sub));
    let a = await me(alice); assert.ok(a.cancel_at); assert.equal(a.plan, 'broker');
    sub.status = 'canceled'; await hook(evt('customer.subscription.deleted', sub)); await hook(evt('customer.subscription.deleted', sub));
    a = await me(alice); assert.equal(a.plan, 'free'); assert.equal(a.has_subscription, false); assert.equal(a.credits, 20); assert.equal(a.purchased, 20);
    const again = await call({ action: 'checkout', sku: 'agent' }, alice); assert.equal(again.body.url, 'https://checkout.test/pay');
  });

  await t.test('manage-billing portal works even if the Stripe portal was never set up; a stale customer id starts clean', async () => {
    assert.equal((await call({ action: 'portal' }, alice)).body.url, 'https://portal.test/x');
    assert.equal((await L.q`select count(*)::int as n from meta where key = 'stripe_portal:test'`)[0].n, 1);
    await L.q`update profiles set stripe_customer_id = 'cus_from_live_mode' where email = 'carol@example.com'`;
    const carol = await signIn('carol@example.com');
    assert.equal((await call({ action: 'checkout', sku: 'search20' }, carol)).status, 200);
  });

  await t.test('checkout and portal accept a Supabase Auth access token (not only a Landscape session)', async () => {
    const email = 'jwt-billing@example.com';
    const sbTok = 'supabase-access-token-' + email;
    const authId = crypto.randomUUID().toLowerCase();
    AUTH.users[sbTok] = { id: authId, email, email_confirmed_at: new Date().toISOString() };
    // Bearer is the Supabase token itself — no Landscape session exchange.
    const c = await call({ action: 'checkout', sku: 'search20' }, sbTok);
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.url, 'https://checkout.test/pay');
    const sid = Object.keys(S.sessions).pop();
    assert.equal(S.sessions[sid].metadata.auth_user_id, authId);
    assert.equal(S.sessions[sid].metadata.user_id, (await L.q`select user_id::text as id from profiles where email = ${email}`)[0].id);
    const made = S.calls.filter(x => x.method === 'POST' && x.path === 'customers').pop();
    assert.equal(made.body.metadata.auth_user_id, authId);
    assert.equal(made.body.metadata.landscape_user_id, S.sessions[sid].metadata.user_id);
    pay(sid);
    assert.equal((await call({ action: 'checkout_confirm', session_id: sid }, sbTok)).status, 200);
    const p = await call({ action: 'portal' }, sbTok);
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.url, 'https://portal.test/x');
    const row = (await L.q`select auth_user_id::text as a, stripe_customer_id from profiles where email = ${email}`)[0];
    assert.equal(row.a, authId);
    assert.match(row.stripe_customer_id, /^cus_test_/);
  });

  await t.test('the owner is never charged', async () => {
    const owner = await signIn('owner@example.com');
    const o = await me(owner); assert.equal(o.owner, true); assert.equal(o.credits, 999999);
    assert.equal((await call({ action: 'checkout', sku: 'agent' }, owner)).status, 400);
  });

  await t.test('a payment is credited even when the browser never comes back and no webhook arrives', async () => {
    const carol = await signIn('frank@example.com');
    assert.equal((await call({ action: 'checkout', sku: 'search40' }, carol)).status, 200); const sid = Object.keys(S.sessions).pop(); pay(sid);
    await call({ action: 'checkout', sku: 'search20' }, carol); const abandoned = Object.keys(S.sessions).pop();
    let c = await me(carol); assert.equal(c.credits, 40);
    c = await me(carol); assert.equal(c.credits, 40);
    let left = (await L.q`select pending_checkouts from profiles where email = 'frank@example.com'`)[0].pending_checkouts; assert.deepEqual(left, [abandoned]);
    S.sessions[abandoned].status = 'expired'; await me(carol);
    left = (await L.q`select pending_checkouts from profiles where email = 'frank@example.com'`)[0].pending_checkouts; assert.deepEqual(left, []);
  });

  let dave, daveSub;
  await t.test('a renewal is not refilled until its bill has really been paid', async () => {
    dave = await signIn('dave@example.com');
    await call({ action: 'checkout', sku: 'agent' }, dave); const s = pay(Object.keys(S.sessions).pop());
    await call({ action: 'checkout_confirm', session_id: s.id }, dave); daveSub = S.subs[s.subscription];
    const u = (await L.q`select user_id from profiles where email = 'dave@example.com'`)[0].user_id;
    await L.rpc('spend_credits', { p_user: u, p_amount: 75, p_reason: 'nationwide_search', p_ref: 'job/d/1' });
    // Stripe has rolled into the new month and still says "active", but the renewal bill is not collected yet.
    const it = daveSub.items.data[0]; it.current_period_start += 30 * 86400; it.current_period_end += 30 * 86400; daveSub.latest_invoice = invoice('open');
    await hook(evt('customer.subscription.updated', daveSub));
    let d = await me(dave); assert.equal(d.credits, 25); assert.equal(d.payment_due, false); assert.equal(d.plan, 'agent');
    S.invoices[daveSub.latest_invoice].status = 'paid'; await hook(evt('invoice.paid', { id: daveSub.latest_invoice, subscription: daveSub.id }));
    d = await me(dave); assert.equal(d.credits, 100);
  });

  await t.test('if the database fails half-way through a renewal or a cancellation, the retry finishes it', async () => {
    const u = (await L.q`select user_id from profiles where email = 'dave@example.com'`)[0].user_id;
    await L.rpc('spend_credits', { p_user: u, p_amount: 50, p_reason: 'nationwide_search', p_ref: 'job/d/2' });
    const before = (await L.q`select renews_at from profiles where user_id = ${u}`)[0].renews_at;
    const it = daveSub.items.data[0]; it.current_period_start += 30 * 86400; it.current_period_end += 30 * 86400; daveSub.latest_invoice = invoice('paid');
    await L.q`alter function set_credits(uuid, integer, text, text) rename to set_credits_off`;
    assert.equal((await hook(evt('invoice.paid', { id: daveSub.latest_invoice, subscription: daveSub.id }))).status, 500);
    let row = (await L.q`select credits, renews_at from profiles where user_id = ${u}`)[0];
    assert.equal(row.credits, 50); assert.equal(String(row.renews_at), String(before));
    await L.q`alter function set_credits_off(uuid, integer, text, text) rename to set_credits`;
    assert.equal((await hook(evt('invoice.paid', { id: daveSub.latest_invoice, subscription: daveSub.id }))).status, 200);
    assert.equal((await me(dave)).credits, 100);
    daveSub.status = 'canceled';
    await L.q`alter function set_credits(uuid, integer, text, text) rename to set_credits_off`;
    assert.equal((await hook(evt('customer.subscription.deleted', daveSub))).status, 500);
    await L.q`alter function set_credits_off(uuid, integer, text, text) rename to set_credits`;
    assert.equal((await hook(evt('customer.subscription.deleted', daveSub))).status, 200);
    const d = await me(dave); assert.equal(d.plan, 'free'); assert.equal(d.credits, 0); assert.equal(d.has_subscription, false);
  });

  await t.test('a subscription bought under the old plan names keeps renewing with what was bought', async () => {
    const erin = await signIn('erin@example.com');
    const u = (await L.q`select user_id from profiles where email = 'erin@example.com'`)[0].user_id;
    const now = Math.floor(Date.now() / 1000);
    const old = { id: id('sub'), status: 'active', customer: id('cus'), latest_invoice: invoice('paid'), metadata: { user_id: u, sku: 'starter' }, cancel_at_period_end: false, items: { data: [{ id: id('si'), price: { id: 'price_old_starter', lookup_key: null, metadata: {} }, current_period_start: now, current_period_end: now + 30 * 86400 }] } };
    S.subs[old.id] = old;
    await hook(evt('invoice.paid', { id: old.latest_invoice, subscription: old.id }));
    const e = await me(erin); assert.equal(e.plan, 'agent'); assert.equal(e.credits, 100);
  });

  await t.test('an edition that has ended loses its features and monthly credits on the very next action, with no webhook and without opening the account screen', async () => {
    const gina = await signIn('gina@example.com');
    await call({ action: 'checkout', sku: 'broker' }, gina); const s = pay(Object.keys(S.sessions).pop());
    await call({ action: 'checkout_confirm', session_id: s.id }, gina);
    const body = { parcel: { address: '1 Main St', town: 'Keene' }, scores: {}, offers: [] };
    assert.equal((await call(Object.assign({ action: 'ai_proposal' }, body), gina)).status, 200);
    S.subs[s.subscription].status = 'canceled';
    await L.q`update profiles set renews_at = now() - interval '1 hour', synced_at = now() - interval '1 hour' where email = 'gina@example.com'`;
    assert.equal((await call(Object.assign({ action: 'ai_proposal' }, body), gina)).status, 402);
    const row = (await L.q`select plan, credits from profiles where email = 'gina@example.com'`)[0];
    assert.equal(row.plan, 'free'); assert.equal(row.credits, 0);
  });

  await t.test('two polls at the end of a search refund unused credits once', async () => {
    const pat = await signIn('pat@example.com');
    const u = (await L.q`select user_id from profiles where email = 'pat@example.com'`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_pat_pack' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/pat/1' })).ok, true);
    const job = await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref) values (${u}, 'export', 'run_pat', 'ds_pat', 'running', 20, 'job/pat/1') returning id`;
    APIFY.delayMs = 150;
    APIFY.runs.run_pat = { status: 'SUCCEEDED', defaultDatasetId: 'ds_pat' };
    APIFY.datasets.ds_pat = [
      { parcel_id: 'A1', situs_address: '1 Oak St', situs_city: 'Austin', state: 'TX', owner_name: 'Record A' },
      { parcel_id: 'A2', situs_address: '2 Oak St', situs_city: 'Austin', state: 'TX', owner_name: 'Record B' },
    ];
    const [a, b] = await Promise.all([
      call({ action: 'search_poll', job: job[0].id }, pat),
      call({ action: 'search_poll', job: job[0].id }, pat),
    ]);
    APIFY.delayMs = 0;
    assert.ok([a.status, b.status].every(s => s === 200), JSON.stringify([a.body, b.body]));
    // 20 reserved, 2 records returned, 18 refunded. A second refund would leave 36.
    assert.equal((await me(pat)).credits, 18);
    const again = await call({ action: 'search_poll', job: job[0].id }, pat);
    assert.equal(again.status, 200);
    assert.equal(again.body.status, 'done');
    assert.equal((await me(pat)).credits, 18);
    const refunds = await L.q`select count(*)::int as n from credit_ledger where user_id = ${u} and ref = 'job/pat/1' and reason like 'refund%'`;
    assert.equal(refunds[0].n, 1);
  });

  await t.test('duplicate refunds are folded back into the balance and the unique index is created', async () => {
    const email = 'dup-refund@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_dup_pack' });
    await L.q`drop index if exists credit_ledger_refund_once`;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values (${u}, 10, 'refund_short_results', 'job/dup/1', 0), (${u}, 10, 'refund_short_results', 'job/dup/1', 0)`;
    await L.q`update profiles set credits = 40 where user_id = ${u}`;
    await L.q`update meta set value = '7' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const rows = await L.q`select count(*)::int as n from credit_ledger where user_id = ${u} and ref = 'job/dup/1' and reason like 'refund%'`;
    assert.equal(rows[0].n, 1);
    const prof = (await L.q`select credits, purchased from profiles where user_id = ${u}`)[0];
    assert.equal(prof.credits, 30);
    assert.equal(prof.purchased, 30);
    const idx = await L.q`select 1 as x from pg_indexes where indexname = 'credit_ledger_refund_once'`;
    assert.equal(idx.length, 1);
    const ver = await L.q`select value from meta where key = 'schema_version'`;
    assert.equal(ver[0].value, '19');
  });

  await t.test('a subscriber duplicate refund does not keep the extra bought credits', async () => {
    const email = 'dup-sub@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`drop index if exists credit_ledger_refund_once`;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values
      (${u}, 20, 'pack:search20', 'cs_test_dup_sub', 0),
      (${u}, -10, 'nationwide_search', 'job/sub/1', 10),
      (${u}, 10, 'refund_short_results', 'job/sub/1', 0),
      (${u}, 10, 'refund_short_results', 'job/sub/1', 0)`;
    await L.q`update profiles set plan = 'agent', credits = 30, purchased = 30 where user_id = ${u}`;
    await L.q`update meta set value = '7' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const rows = await L.q`select count(*)::int as n from credit_ledger where user_id = ${u} and ref = 'job/sub/1' and reason like 'refund%'`;
    assert.equal(rows[0].n, 1);
    const prof = (await L.q`select credits, purchased, plan from profiles where user_id = ${u}`)[0];
    assert.equal(prof.plan, 'agent');
    assert.equal(prof.credits, 20);
    assert.equal(prof.purchased, 20);
  });

  await t.test('bought credits already spent are not taken away a second time', async () => {
    const email = 'dup-spent@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`drop index if exists credit_ledger_refund_once`;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values
      (${u}, 20, 'pack:search20', 'cs_test_dup_spent', 0),
      (${u}, -10, 'nationwide_search', 'job/spent/1', 10),
      (${u}, 10, 'refund_short_results', 'job/spent/1', 0),
      (${u}, 10, 'refund_short_results', 'job/spent/1', 0)`;
    await L.q`update profiles set plan = 'agent', credits = 30, purchased = 30 where user_id = ${u}`;
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 6, p_reason: 'nationwide_search', p_ref: 'job/spent/later' })).ok, true);
    await L.q`update meta set value = '7' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const prof = (await L.q`select credits, purchased from profiles where user_id = ${u}`)[0];
    // 20 real credits after one refund, then 6 spent, leaves 14. The extra 10 is not subtracted again.
    assert.equal(prof.credits, 14);
    assert.equal(prof.purchased, 14);
  });

  await t.test('a paid plan already cleaned of duplicate rows still loses the extra bought credits', async () => {
    const email = 'dup-schema9@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`drop index if exists credit_ledger_refund_once`;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values
      (${u}, 20, 'pack:search20', 'cs_test_dup_s9', 0),
      (${u}, -10, 'nationwide_search', 'job/s9/1', 10),
      (${u}, 10, 'refund_short_results', 'job/s9/1', 0)`;
    await L.q`update profiles set plan = 'agent', credits = 20, purchased = 30 where user_id = ${u}`;
    await L.q`create unique index if not exists credit_ledger_refund_once on credit_ledger (user_id, ref) where reason like 'refund%' and ref <> ''`;
    await L.q`update meta set value = '9' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const prof = (await L.q`select credits, purchased, plan from profiles where user_id = ${u}`)[0];
    assert.equal(prof.plan, 'agent');
    assert.equal(prof.credits, 20);
    assert.equal(prof.purchased, 20);
  });

  await t.test('a subscriber keeps starting credits that were never written to the ledger', async () => {
    const email = 'free-start@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values (${u}, 20, 'pack:search20', 'cs_test_free_start', 20)`;
    await L.q`update profiles set plan = 'agent', credits = 28, purchased = 28 where user_id = ${u}`;
    await L.q`update meta set value = '7' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const prof = (await L.q`select credits, purchased from profiles where user_id = ${u}`)[0];
    assert.equal(prof.credits, 28);
    assert.equal(prof.purchased, 28);
    const start = await L.q`select delta from credit_ledger where user_id = ${u} and reason = 'starting_credits'`;
    assert.equal(start.length, 1);
    assert.equal(Number(start[0].delta), 8);
  });

  await t.test('starting credits already dropped from a paid plan are put back', async () => {
    const email = 'free-start-low@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values (${u}, 20, 'pack:search20', 'cs_test_free_low', 20)`;
    await L.q`update profiles set plan = 'agent', credits = 28, purchased = 20 where user_id = ${u}`;
    await L.q`update meta set value = '11' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const prof = (await L.q`select credits, purchased from profiles where user_id = ${u}`)[0];
    assert.equal(prof.credits, 28);
    assert.equal(prof.purchased, 28);
  });

  await t.test('starting credits the customer already spent are not given back', async () => {
    const email = 'free-spent@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`insert into credit_ledger (user_id, delta, reason, ref, from_purchased) values
      (${u}, -10, 'nationwide_search', 'job/free-spent/1', 10),
      (${u}, 125, 'plan:agent', 'sub:free-spent', 0)`;
    await L.q`update profiles set plan = 'agent', credits = 125, purchased = 10 where user_id = ${u}`;
    await L.q`update meta set value = '12' where key = 'schema_version'`;
    L.resetSchemaForTests();
    await L.q`select 1`;
    const prof = (await L.q`select credits, purchased from profiles where user_id = ${u}`)[0];
    assert.equal(prof.credits, 125);
    assert.equal(prof.purchased, 0);
  });

  await t.test('a search that is still settling blocks another search', async () => {
    const email = 'settle-block@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.q`insert into searches (user_id, status, created_at) values (${u}, 'settling', now())`;
    await assert.rejects(() => L.guard({ id: u, email, plan: 'free' }, 'search', 0.01), /already have a search/);
    await L.q`delete from searches where user_id = ${u}`;
  });

  await t.test('a search that never finishes returns its reserved credits once', async () => {
    const sam = await signIn('sam-stuck@example.com');
    const u = (await L.q`select user_id from profiles where email = 'sam-stuck@example.com'`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_sam_stuck' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/sam/stuck' })).ok, true);
    await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref, created_at) values (${u}, 'export', 'run_sam', 'ds_sam', 'running', 20, 'job/sam/stuck', now() - interval '20 minutes')`;
    const fresh = await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref) values (${u}, 'export', 'run_sam_new', 'ds_sam_new', 'running', 5, 'job/sam/new') returning id`;
    const r = await call({ action: 'search_jobs' }, sam);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.released, 1);
    assert.equal(r.body.credits, 20);
    const stuck = r.body.jobs.find(j => j.notice && j.notice.includes('did not finish in time'));
    assert.ok(stuck);
    assert.equal(stuck.status, 'failed');
    const live = r.body.jobs.find(j => Number(j.id) === Number(fresh[0].id));
    assert.equal(live.status, 'running');
    const again = await call({ action: 'search_jobs' }, sam);
    assert.equal(again.body.released, 0);
    assert.equal(again.body.credits, 20);
  });

  await t.test('a finished search that was never opened is saved instead of refunded in full', async () => {
    const email = 'done-stuck@example.com';
    const token = await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_done_stuck' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/done/stuck' })).ok, true);
    await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref, created_at) values (${u}, 'export', 'run_done', 'ds_done', 'running', 20, 'job/done/stuck', now() - interval '20 minutes')`;
    APIFY.runs.run_done = { status: 'SUCCEEDED', defaultDatasetId: 'ds_done' };
    APIFY.datasets.ds_done = [
      { parcel_id: 'D1', situs_address: '9 Oak St', situs_city: 'Austin', state: 'TX', owner_name: 'Record A' },
      { parcel_id: 'D2', situs_address: '10 Oak St', situs_city: 'Austin', state: 'TX', owner_name: 'Record B' },
    ];
    const r = await call({ action: 'search_jobs' }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const saved = r.body.jobs.find(j => j.status === 'done');
    assert.ok(saved, JSON.stringify(r.body.jobs));
    assert.equal(saved.records, 2);
    assert.equal(r.body.credits, 18);
  });

  await t.test('an interrupted search does not refund credits that were already returned', async () => {
    const kim = await signIn('kim-stuck@example.com');
    const u = (await L.q`select user_id from profiles where email = 'kim-stuck@example.com'`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_kim_stuck' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/kim/stuck' })).ok, true);
    await L.rpc('add_credits', { p_user: u, p_amount: 5, p_reason: 'refund_short_results', p_ref: 'job/kim/stuck' });
    const job = await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref) values (${u}, 'export', 'run_kim', 'ds_kim', 'settling', 20, 'job/kim/stuck') returning id`;
    await L.q`update searches set updated_at = now() - interval '20 minutes' where id = ${job[0].id}`;
    const r = await call({ action: 'search_jobs' }, kim);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.credits, 5);
    assert.match(r.body.jobs[0].notice, /already returned/);
  });

  await t.test('a failure while the result is being saved returns the whole reserve', async () => {
    const token = await signIn('race-save@example.com');
    const u = (await L.q`select user_id from profiles where email = 'race-save@example.com'`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_race_save' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/race/1' })).ok, true);
    const job = await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref) values (${u}, 'export', 'run_race', 'ds_race', 'running', 20, 'job/race/1') returning id`;
    APIFY.runs.run_race = { status: 'SUCCEEDED', defaultDatasetId: 'ds_race' };
    APIFY.datasets.ds_race = [
      { parcel_id: 'R1', situs_address: '1 Race St', situs_city: 'Austin', state: 'TX', owner_name: 'Record A' },
      { parcel_id: 'R2', situs_address: '2 Race St', situs_city: 'Austin', state: 'TX', owner_name: 'Record B' },
    ];
    const real = global.fetch;
    global.fetch = async (url, opts) => {
      if (String(url).includes('/datasets/ds_race/')) {
        await L.q`update searches set status = 'failed', notice = 'raced' where ref = 'job/race/1' and status = 'settling'`;
      }
      return real(url, opts);
    };
    try {
      const r = await call({ action: 'search_poll', job: job[0].id }, token);
      assert.equal(r.status, 502, JSON.stringify(r.body));
    } finally { global.fetch = real; }
    assert.equal((await me(token)).credits, 20);
    const refunds = await L.q`select delta from credit_ledger where user_id = ${u} and ref = 'job/race/1' and reason like 'refund%'`;
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].delta, 20);
  });

  await t.test('a finished search whose records cannot be read returns the whole reserve', async () => {
    const token = await signIn('unreadable@example.com');
    const u = (await L.q`select user_id from profiles where email = 'unreadable@example.com'`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_unreadable' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/unread/1' })).ok, true);
    await L.q`insert into searches (user_id, kind, run_id, dataset_id, status, reserved, ref, created_at) values (${u}, 'export', 'run_unread', 'ds_unread', 'running', 20, 'job/unread/1', now() - interval '20 minutes')`;
    APIFY.runs.run_unread = { status: 'SUCCEEDED', defaultDatasetId: 'ds_unread' };
    const r = await call({ action: 'search_jobs' }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.credits, 20);
    const failed = r.body.jobs.find(j => j.status === 'failed');
    assert.ok(failed, JSON.stringify(r.body.jobs));
    assert.match(failed.notice, /could not be read/);
    const again = await call({ action: 'search_jobs' }, token);
    assert.equal(again.body.credits, 20);
  });

  await t.test('listing reads are also limited in the database, per network', async () => {
    const rate = require('../api/rate-limit');
    const ip = '203.0.113.77';
    for (let i = 0; i < rate.MAX.listings; i++) assert.equal((await rate.allowDb(L.q, ip, 'listings')).ok, true);
    const blocked = await rate.allowDb(L.q, ip, 'listings');
    assert.equal(blocked.ok, false);
    assert.ok(blocked.retry >= 1);
  });

  await t.test('a live Stripe key does not create or charge a price', async () => {
    const prev = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'sk_live_not_used';
    try {
      const r = await call({ action: 'checkout', sku: 'agent' }, alice);
      assert.equal(r.status, 503);
      assert.match(r.body.error, /live mode/);
      assert.equal(S.calls.filter(c => c.path === 'prices' && c.method === 'POST').length, 0);
    } finally { process.env.STRIPE_SECRET_KEY = prev; }
  });

  await t.test('a Regrid search is saved with its source and is not fetched again', async () => {
    const token = await signIn('regrid@example.com');
    const u = (await L.q`select user_id from profiles where email = 'regrid@example.com'`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 40, p_reason: 'pack:search40', p_ref: 'cs_test_regrid_pack' });
    process.env.REGRID_API_KEY = 'test-regrid-key';
    process.env.REGRID_USD_PER_RECORD = '0.03';
    process.env.REGRID_MONTHLY_BUDGET_USD = '5';
    APIFY.regridCalls = 0;
    APIFY.regridSawToken = false;
    APIFY.regrid = { parcels: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { ll_uuid: '11111111-1111-1111-1111-111111111111', fields: { owner: 'RECORD OWNER', saddno: '9', saddstr: 'OAK', saddsttyp: 'ST', scity: 'AUSTIN', state2: 'TX', szip: '78701', county: 'TRAVIS', parcelnumb: 'P1', parval: 120000, landval: 40000, improvval: 0, ll_gisacre: 2.5, usedesc: 'VACANT LAND', ll_last_refresh: '2024-06-01' } } }] } };
    try {
      const r = await call({ action: 'search_start', state: 'TX', city: 'Austin', count: 20, land_use: 'vacant' }, token);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.status, 'done');
      assert.equal(r.body.source, 'regrid');
      assert.equal(APIFY.regridCalls, 1);
      assert.equal(APIFY.regridSawToken, true);
      assert.equal((await me(token)).credits, 39);
      const job = (await L.q`select records, result from searches where user_id = ${u} and kind = 'regrid' order by id desc limit 1`)[0];
      assert.equal(job.records, 1);
      const row = job.result[0];
      assert.equal(row.source_name, 'Regrid');
      assert.equal(row.owner, 'RECORD OWNER');
      assert.equal(row.provenance.owner.source, 'Regrid');
      assert.ok(row.pulled_at);
      assert.equal(row.source_as_of, '2024-06-01');
      const again = await call({ action: 'search_start', state: 'TX', city: 'Austin', count: 20, land_use: 'vacant' }, token);
      assert.equal(again.status, 200, JSON.stringify(again.body));
      assert.equal(APIFY.regridCalls, 1);
      const costs = await L.q`select cost_usd::float as cost, records from usage_events where user_id = ${u} and kind = 'regrid' order by id`;
      assert.equal(costs.length, 2);
      assert.equal(costs[0].cost, 0.03);
      assert.equal(costs[0].records, 1);
      assert.equal(costs[1].cost, 0);
      assert.equal(costs[1].records, 0);
    } finally {
      delete process.env.REGRID_API_KEY;
      delete process.env.REGRID_USD_PER_RECORD;
      delete process.env.REGRID_MONTHLY_BUDGET_USD;
      APIFY.regrid = null;
    }
  });

  await t.test('a restricted live key is refused, and an old 100-pack checkout still grants its credits', async () => {
    const prev = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'rk_live_not_used';
    try {
      const blocked = await call({ action: 'checkout', sku: 'agent' }, alice);
      assert.equal(blocked.status, 503);
      assert.match(blocked.body.error, /live mode/);
    } finally { process.env.STRIPE_SECRET_KEY = prev; }
    const gone = await call({ action: 'checkout', sku: 'search100' }, alice);
    assert.equal(gone.status, 400);
    const email = 'oldpack@example.com';
    const token = await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    const before = (await me(token)).credits;
    const session = { id: 'cs_test_old100', status: 'complete', payment_status: 'paid', mode: 'payment', metadata: { user_id: u, sku: 'search100' }, client_reference_id: u };
    assert.equal((await L.fulfillSession(session, u)).ok, true);
    assert.equal((await me(token)).credits, before + 100);
    assert.equal((await L.fulfillSession(session, u)).ok, true);
    assert.equal((await me(token)).credits, before + 100);
  });

  await t.test('Regrid is not called when the account cannot search', async () => {
    const token = await signIn('broke@example.com');
    process.env.REGRID_API_KEY = 'test-regrid-key';
    APIFY.regridCalls = 0;
    try {
      const poor = await call({ action: 'search_start', state: 'TX', city: 'Austin', count: 20 }, token);
      assert.equal(poor.status, 402);
      assert.equal(APIFY.regridCalls, 0);
      const u = (await L.q`select user_id from profiles where email = 'broke@example.com'`)[0].user_id;
      await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_broke' });
      await L.q`insert into usage_events (user_id, kind, records, cost_usd) values (${u}, 'search', 0, 0), (${u}, 'search', 0, 0), (${u}, 'search', 0, 0)`;
      const capped = await call({ action: 'search_start', state: 'TX', city: 'Austin', count: 20 }, token);
      assert.equal(capped.status, 429);
      assert.equal(APIFY.regridCalls, 0);
    } finally { delete process.env.REGRID_API_KEY; }
  });

  await t.test('two overlapping Regrid searches cannot both pass the record cap', async () => {
    const token = await signIn('cap@example.com');
    const u = (await L.q`select user_id from profiles where email = 'cap@example.com'`)[0].user_id;
    const used = await L.regridRecordsUsed();
    process.env.REGRID_RECORD_LIMIT = String(used + 5);
    try {
      const [a, b] = await Promise.all([L.claimRegridRecords({ id: u }, 4), L.claimRegridRecords({ id: u }, 4)]);
      assert.equal(a.allowed + b.allowed, 5);
      if (a.id) await L.settleUsage(a.id, 0, 0);
      if (b.id) await L.settleUsage(b.id, 0, 0);
    } finally { delete process.env.REGRID_RECORD_LIMIT; }
    assert.ok(token);
  });

  await t.test('two searches at once cannot both pass the in-flight lock', async () => {
    const email = 'race@example.com';
    await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    const user = { id: u, email, plan: 'free' };
    const [a, b] = await Promise.allSettled([
      L.beginNationwideSearch(user, 1, 'job/race/a'),
      L.beginNationwideSearch(user, 1, 'job/race/b'),
    ]);
    const ok = [a, b].filter(x => x.status === 'fulfilled');
    const blocked = [a, b].filter(x => x.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].reason.status, 429);
    assert.match(blocked[0].reason.message, /already have a search running/);
    await L.q`update searches set status = 'failed' where user_id = ${u} and status = 'running'`;
  });

  await t.test('a search that dies before it can answer does not keep the daily slot', async () => {
    const email = 'died@example.com';
    const token = await signIn(email);
    const u = (await L.q`select user_id from profiles where email = ${email}`)[0].user_id;
    await L.rpc('add_credits', { p_user: u, p_amount: 20, p_reason: 'pack:search20', p_ref: 'cs_test_died' });
    assert.equal((await L.rpc('spend_credits', { p_user: u, p_amount: 20, p_reason: 'nationwide_search', p_ref: 'job/died/1' })).ok, true);
    const usage = await L.q`insert into usage_events (user_id, kind, records, cost_usd) values (${u}, 'search', 0, 0) returning id`;
    await L.q`insert into searches (user_id, kind, status, reserved, ref, params, created_at) values (${u}, 'regrid', 'running', 20, 'job/died/1', ${JSON.stringify({ usage_id: usage[0].id })}::jsonb, now() - interval '2 minutes')`;
    const r = await call({ action: 'search_jobs' }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.credits, 20);
    const failed = r.body.jobs.find(j => j.status === 'failed');
    assert.ok(failed, JSON.stringify(r.body.jobs));
    const left = await L.q`select count(*)::int as n from usage_events where id = ${usage[0].id}`;
    assert.equal(left[0].n, 0);
  });

  await t.test('the ledger adds up to every balance', async () => {
    const rows = await L.q`select p.email, p.credits, p.purchased, coalesce(sum(l.delta), 0)::int as ledger from profiles p left join credit_ledger l on l.user_id = p.user_id group by p.user_id`;
    for (const r of rows) { assert.equal(r.credits, r.ledger, r.email); assert.ok(r.purchased >= 0 && r.purchased <= r.credits, r.email); }
  });
});

// Make the next subscription update fail the way a declined card does.
function stripeFailOnUpdate() {
  const real = global.fetch;
  global.fetch = async (url, opts = {}) => (/\/v1\/subscriptions\//.test(url) && (opts.method || 'GET') === 'POST') ? json(402, { error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } }) : real(url, opts);
  return () => { global.fetch = real; };
}
