// Shared helpers for the Landscape API: Postgres on Supabase or Neon (accounts, credits, sessions), email codes, Stripe, Apify, plans.
const crypto = require('crypto');
const dns = require('dns');
const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

// ---------- Pricing: one table drives checkout, the pricing screen, limits and feature gates ----------
// One-time searches are credit packs (1 credit = 1 owner record returned) that never expire.
// Editions are monthly subscriptions: the credits refill on each renewal and do not roll over.
// Bundled credits are a proposal the owner still needs to confirm. Change only this line.
const BUNDLED_CREDITS = { agent: 100, broker: 240, investor: 400 };
// Where customers write with a question. Override with SUPPORT_EMAIL. This is the reply-to
// address, not the sending From address (that stays MAIL_FROM so Resend can verify the domain).
const SUPPORT_EMAIL = 'rwish@datarevvy.com';
const supportEmail = () => (env('SUPPORT_EMAIL') || SUPPORT_EMAIL).trim() || SUPPORT_EMAIL;
const PLANS = {
  search20:  { kind: 'pack', name: 'Landscape — one-time search, 20 parcels',  label: 'Single search',  amount: 500,  credits: 20 },
  search40:  { kind: 'pack', name: 'Landscape — one-time search, 40 parcels',  label: 'Double search',  amount: 1000, credits: 40 },
  agent:     { kind: 'plan', name: 'Landscape Agent Edition',    label: 'Agent Edition',    amount: 2000, credits: BUNDLED_CREDITS.agent, rank: 1 },
  broker:    { kind: 'plan', name: 'Landscape Broker Edition',   label: 'Broker Edition',   amount: 4000, credits: BUNDLED_CREDITS.broker, rank: 2 },
  investor:  { kind: 'plan', name: 'Landscape Investor Edition', label: 'Investor Edition', amount: 6000, credits: BUNDLED_CREDITS.investor, rank: 3 },
};
// Test-mode Stripe Price ids. Live mode never creates or charges a price.
const PRICE_ENV = {
  search20: 'STRIPE_PRICE_SEARCH20',
  search40: 'STRIPE_PRICE_SEARCH40',
  agent: 'STRIPE_PRICE_AGENT',
  broker: 'STRIPE_PRICE_BROKER',
  investor: 'STRIPE_PRICE_INVESTOR',
};
// What each account level may do. Daily counts reset at midnight UTC. Credits still cap total volume; these stop bursts
// and keep the Claude bill bounded (a Claude assist costs roughly $0.015, so the caps below are at most ~$9 / $18 / $27 a month).
const LIMITS = {
  free:     { searches_per_day: 3,  previews_per_hour: 6,  lookups_per_day: 10,  ai_per_day: 3,   proposal: false },
  agent:    { searches_per_day: 10, previews_per_hour: 10, lookups_per_day: 30,  ai_per_day: 20,  proposal: false },
  broker:   { searches_per_day: 25, previews_per_hour: 15, lookups_per_day: 75,  ai_per_day: 40,  proposal: true },
  investor: { searches_per_day: 50, previews_per_hour: 20, lookups_per_day: 150, ai_per_day: 60,  proposal: true },
  owner:    { searches_per_day: 60, previews_per_hour: 30, lookups_per_day: 200, ai_per_day: 400, proposal: true },
};
const planOf = user => isOwner(user.email) ? 'owner' : (LIMITS[user.plan] ? user.plan : 'free');
const limitsOf = user => LIMITS[planOf(user)];
// The pricing screen reads this, so the page never has a price the server would not charge.
function pricing() {
  const row = ([sku, p]) => ({ sku, kind: p.kind, name: p.name, label: p.label, price: p.amount / 100, credits: p.credits, per_record: Math.round(p.amount / p.credits) / 100, ...(p.kind === 'plan' ? { rank: p.rank, limits: LIMITS[sku] } : {}) });
  const all = Object.entries(PLANS).map(row);
  const regridOn = !!env('REGRID_API_KEY');
  const regridRow = Number(env('REGRID_USD_PER_RECORD') || 0);
  const recordCap = (() => { const n = Number(env('REGRID_RECORD_LIMIT') || 2000); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 2000; })();
  const regridLabel = regridOn
    ? `Regrid sandbox is on for a limited set of counties, up to ${recordCap} records. A county outside that sandbox, or a used-up or expired trial, uses county rolls.`
    : 'Regrid is unavailable until REGRID_API_KEY is set. County rolls are used instead.';
  return { plans: all, searches: all.filter(p => p.kind === 'pack'), editions: all.filter(p => p.kind === 'plan'), free: { limits: LIMITS.free }, support_email: supportEmail(), credit_rule: 'One credit is one owner record that comes back. A record that does not come back is not charged.', data_cost: { export_row: COST.export_row, run_overhead: COST.run_overhead, regrid_row: Number.isFinite(regridRow) && regridRow >= 0 ? regridRow : 0, provider: regridOn ? 'regrid' : 'county' }, regrid: { available: regridOn, record_limit: recordCap, label: regridLabel } };
}
// Estimated cost of each call to the records source, in dollars (what the budget counts).
// ai_call is a rough Anthropic token estimate for owner usage panels — not an Apify charge.
const COST = { export_row: 0.02, lookup_row: 0.05, run_overhead: 0.005, ai_call: 0.015 };
const SCHEMA_VERSION = 19;

const env = k => (process.env[k] || '').trim();
const need = k => { const v = env(k); if (!v) throw new Error(`${k} is not set. Add it in Vercel → Project → Settings → Environment Variables, then redeploy.`); return v; };
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

// ---------- Postgres: Supabase (or any Postgres) over TCP, Neon over HTTP ----------
// Vercel's Supabase integration sets POSTGRES_URL (transaction pooler) and POSTGRES_URL_NON_POOLING;
// Neon's sets DATABASE_URL. SUPABASE_DB_URL, if set, wins over everything (handy when both are connected).
let _sql = null, _schemaReady = null, _db = null;
function dbUrl() {
  for (const k of ['SUPABASE_DB_URL', 'POSTGRES_URL', 'DATABASE_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED']) if (env(k)) return { key: k, url: env(k) };
  return null;
}
function dbInfo() {
  // Safe to show: which database is in use and how the connection is protected. Never the URL itself.
  const d = dbUrl(); if (!d) return { configured: false };
  let host = ''; try { host = new URL(d.url.replace(/^postgres(ql)?:/, 'http:')).hostname; } catch (_) {}
  const provider = /supabase\.(co|com)$/.test(host) ? 'Supabase' : /neon\.tech$/.test(host) ? 'Neon' : 'Postgres';
  const local = /^(localhost|127\.0\.0\.1|)$/.test(host);
  const ca = env('DB_SSL_CA');
  return { configured: true, provider, host, via: d.key, driver: provider === 'Neon' ? 'neon-http' : 'pg', tls: local ? 'off (local)' : provider === 'Neon' ? 'encrypted, certificate verified (HTTPS)' : ca ? 'encrypted, certificate verified' : 'encrypted, certificate not verified (add DB_SSL_CA to verify)', pooled: /pooler\.supabase|-pooler\./.test(host) || /:6543\b/.test(d.url) };
}
function pgClient(url) {
  const { Pool } = require('pg'); const tls = require('tls');
  const info = dbInfo();
  // Decide TLS ourselves rather than trusting sslmode in the URL (drivers read it differently).
  let u = url; try { const p = new URL(url.replace(/^postgres(ql)?:/, 'http:')); if (p.searchParams.has('sslmode')) { p.searchParams.delete('sslmode'); u = url.split('?')[0] + (p.search || ''); } } catch (_) {}
  const ca = env('DB_SSL_CA').replace(/\\n/g, '\n');
  const ssl = /local/.test(info.tls) ? false : ca ? { rejectUnauthorized: true, ca: [ca, ...tls.rootCertificates] } : { rejectUnauthorized: false };
  const pool = new Pool({ connectionString: u, ssl, max: 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 12000 });
  pool.on('error', () => {});
  // Same shape the Neon driver offers: a tagged template returning rows, plus .query(text, params).
  const tag = async (strings, ...vals) => {
    if (!Array.isArray(strings)) throw new Error('sql must be used as a tagged template');
    const text = strings.reduce((a, s, i) => a + s + (i < vals.length ? `$${i + 1}` : ''), '');
    return (await pool.query(text, vals)).rows;
  };
  tag.query = async (text, params) => (await pool.query(text, params || [])).rows;
  return tag;
}
function sql() {
  if (_sql) return _sql;
  const d = dbUrl();
  if (!d) throw new Error('No database yet. In Vercel → Integrations, connect Supabase to this project (it sets POSTGRES_URL) — or Storage → Neon — then redeploy.');
  _db = dbInfo();
  _sql = _db.driver === 'neon-http' ? neon(d.url) : pgClient(d.url);
  return _sql;
}
// The schema file is idempotent; apply it once per warm instance so a fresh database just works.
function resetSchemaForTests() { _schemaReady = null; }
async function ensureSchema() {
  if (_schemaReady) return _schemaReady;
  _schemaReady = (async () => {
    const q = sql();
    const have = await q`select to_regclass('public.meta') as t`;
    if (have[0] && have[0].t) {
      const v = await q`select value from meta where key = 'schema_version'`;
      if (v[0] && Number(v[0].value) >= SCHEMA_VERSION) return;
    }
    const file = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    // Split on statement ends that are not inside a function body ($$ ... $$).
    const stmts = []; let buf = '', inBody = false;
    for (const line of file.split('\n')) {
      if (/^\s*--/.test(line) && !inBody) continue;
      buf += line + '\n';
      const dollars = (line.match(/\$\$/g) || []).length; if (dollars % 2 === 1) inBody = !inBody;
      if (!inBody && /;\s*$/.test(line)) { stmts.push(buf.trim()); buf = ''; }
    }
    for (const s of stmts) if (s) await q.query(s);
    await q`insert into meta (key, value) values ('schema_version', ${String(SCHEMA_VERSION)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  })().catch(e => { _schemaReady = null; throw e; });
  return _schemaReady;
}
// Tagged-template query with schema guarantee: const rows = await L.q`select ...`
async function q(strings, ...values) { await ensureSchema(); return sql()(strings, ...values); }
async function rpc(fn, args) {
  await ensureSchema();
  const rows = await sql().query(`select * from ${fn}($1, $2, $3, $4)`, [args.p_user, args.p_amount, args.p_reason, args.p_ref || '']);
  return rows[0];
}

// ---------- Accounts & sessions ----------
const normEmail = e => String(e || '').trim().toLowerCase();
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const isOwner = email => env('OWNER_EMAILS').toLowerCase().split(/[,\s]+/).filter(Boolean).includes(normEmail(email));

async function userFromProfileRow(row) {
  let plan = row.plan;
  // The paid month has run out: check with Stripe before this request is given the edition's limits, features or
  // monthly credits, so an ended subscription loses them on every action, not only when the account screen is opened.
  if (row.lapsed) { const prof = await refreshSubscription(await getProfile({ id: row.user_id })).catch(() => null); if (prof) plan = prof.plan; }
  return { id: row.user_id, email: row.email, plan };
}

async function userFromReq(req) {
  // Returns {id, email, plan}; plan feeds the per-plan limits.
  // Accepts either a Landscape session token (from email code or login_oauth exchange) or a live Supabase Auth
  // access token / JWT — so checkout and the billing portal can authenticate with the user's Supabase session.
  const h = req.headers.authorization || req.headers.Authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token || token.length < 20) return null;
  const rows = await q`select s.user_id, p.email, p.plan, (p.stripe_subscription_id is not null and p.renews_at < now() and (p.synced_at is null or p.synced_at < now() - interval '1 minute')) as lapsed from sessions s join profiles p on p.user_id = s.user_id where s.token_hash = ${sha256(token)} and s.expires_at > now()`;
  if (rows.length) {
    q`update sessions set last_seen = now() where token_hash = ${sha256(token)}`.catch(() => {});
    return userFromProfileRow(rows[0]);
  }
  // No Landscape session: treat the Bearer token as a Supabase Auth access token when Auth is configured.
  try {
    const body = await fetchSupabaseUser(token);
    if (!body) return null;
    if (!(body.email_confirmed_at || body.confirmed_at)) return null;
    const prof = await linkProfileFromSupabaseUser(body);
    const lapsed = !!(prof.stripe_subscription_id && prof.renews_at && new Date(prof.renews_at) < new Date() && (!prof.synced_at || (Date.now() - new Date(prof.synced_at).getTime()) > 60e3));
    return userFromProfileRow({ user_id: prof.user_id, email: prof.email, plan: prof.plan, lapsed });
  } catch (_) {
    return null;
  }
}
async function getProfile(user) {
  const rows = await q`select * from profiles where user_id = ${user.id}`;
  return rows[0];
}
async function getOrCreateProfileByEmail(email) {
  // Credits a new account starts with count as bought: they are not wiped by a later plan renewal.
  const free = Number(env('FREE_CREDITS') || 0);
  const rows = await q`insert into profiles (email, credits, purchased) values (${email}, ${free}, ${free}) on conflict (email) do update set updated_at = now() returning *`;
  return rows[0];
}
function publicProfile(p, user) {
  const owner = isOwner(user.email), plan = PLANS[p.plan] && PLANS[p.plan].kind === 'plan' ? p.plan : 'free';
  return { email: p.email, plan, plan_label: plan === 'free' ? 'Free' : PLANS[plan].label, credits: owner ? 999999 : p.credits, purchased: p.purchased || 0,
    renews_at: p.renews_at, cancel_at: p.cancel_at || null, payment_due: !!p.stripe_subscription_id && !!p.sub_status && !['active', 'trialing', 'awaiting_payment'].includes(p.sub_status),
    has_subscription: !!p.stripe_subscription_id, has_customer: !!p.stripe_customer_id, owner, limits: LIMITS[owner ? 'owner' : plan] };
}

async function createSessionForProfile(prof) {
  const token = crypto.randomBytes(32).toString('base64url');
  await q`insert into sessions (token_hash, user_id, expires_at) values (${sha256(token)}, ${prof.user_id}, now() + interval '90 days')`;
  return token;
}

function supabaseAuthConfig() {
  // Publishable/anon key only — never read or return service_role / secret keys here (they would reach the browser via auth_config).
  const url = env('SUPABASE_URL').replace(/\/$/, '');
  const anonKey = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY');
  const providers = (env('SUPABASE_AUTH_PROVIDERS') || 'google,github,apple')
    .split(/[,\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
  const configured = !!(url && anonKey);
  return { enabled: configured, configured, url: configured ? url : null, anonKey: configured ? anonKey : null, providers: configured ? providers : [] };
}

// Probe Auth /settings so we only advertise providers actually enabled in the Supabase project
// (env SUPABASE_AUTH_PROVIDERS alone is not enough — dashboard toggles must be on with client secrets).
async function getSupabaseAuthConfig() {
  const base = supabaseAuthConfig();
  if (!base.configured) {
    return {
      enabled: false,
      configured: false,
      url: null,
      anonKey: null,
      providers: [],
      live_providers: [],
      why: 'SUPABASE_URL and SUPABASE_ANON_KEY (or SUPABASE_PUBLISHABLE_KEY) not set.',
    };
  }
  let live = [];
  let settingsError = null;
  try {
    const r = await fetch(`${base.url}/auth/v1/settings`, { headers: { apikey: base.anonKey, Authorization: `Bearer ${base.anonKey}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) settingsError = (j && (j.msg || j.error_description || j.error)) || `Auth settings ${r.status}`;
    else {
      const ext = (j && j.external) || {};
      live = base.providers.filter(p => !!ext[p]);
    }
  } catch (e) {
    settingsError = String((e && e.message) || e).slice(0, 160);
  }
  const enabled = live.length > 0;
  return {
    enabled,
    configured: true,
    url: base.url,
    anonKey: base.anonKey,
    providers: enabled ? live : [],
    wanted_providers: base.providers,
    live_providers: live,
    why: enabled
      ? undefined
      : (settingsError
        ? `Could not read Auth settings: ${settingsError}`
        : `No OAuth providers enabled in Supabase Auth. In project ${(() => { try { return new URL(base.url).hostname.split('.')[0]; } catch (_) { return ''; } })()}, open Authentication → Sign In / Providers, enable Google (and/or GitHub, Apple) with each provider’s client id/secret, set Site URL + Redirect URLs to your app origin, and ensure each console allows https://…supabase.co/auth/v1/callback.`),
  };
}

async function fetchSupabaseUser(accessToken) {
  // Verify the access token with Supabase Auth. Returns the Auth user JSON, or null if Auth is not configured.
  // Throws with .status 401 when the token is rejected.
  const cfg = supabaseAuthConfig();
  if (!cfg.configured) return null;
  const token = String(accessToken || '').trim();
  if (!token || token.length < 20) throw Object.assign(new Error('Missing Supabase access token.'), { status: 400 });
  const r = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: cfg.anonKey },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = body && (body.msg || body.error_description || body.error) || `Supabase Auth rejected the session (${r.status})`;
    throw Object.assign(new Error(String(msg)), { status: 401 });
  }
  return body;
}

async function linkProfileFromSupabaseUser(body) {
  // Map a verified Supabase Auth user onto a Landscape profile (auth.users.id → profiles.auth_user_id).
  // Identity comes from Auth's verified user record — never authorize from user_metadata (user-editable).
  const email = normEmail(body.email);
  if (!validEmail(email)) throw Object.assign(new Error('That OAuth account has no email we can use. Allow email access for the provider in Supabase Auth.'), { status: 400 });
  // Only a provider-verified address may claim an account: that is what makes matching an existing email safe.
  if (!(body.email_confirmed_at || body.confirmed_at)) throw Object.assign(new Error('That account has no verified email address, so it cannot be used to sign in here.'), { status: 403 });
  const authUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(body.id || ''))
    ? String(body.id).toLowerCase()
    : null;
  let prof = await getOrCreateProfileByEmail(email);
  if (authUserId) {
    // Prefer linking by auth.users id when another profile already owns this OAuth subject.
    const byAuth = await q`select * from profiles where auth_user_id = ${authUserId}::uuid limit 1`;
    if (byAuth[0] && byAuth[0].user_id !== prof.user_id) {
      prof = byAuth[0];
      if (normEmail(prof.email) !== email) {
        await q`update profiles set email = ${email}, updated_at = now() where user_id = ${prof.user_id}`;
        const refreshedEmail = await q`select * from profiles where user_id = ${prof.user_id}`;
        if (refreshedEmail[0]) prof = refreshedEmail[0];
      }
    } else {
      await q`update profiles set auth_user_id = ${authUserId}::uuid, updated_at = now() where user_id = ${prof.user_id}`;
      const refreshed = await q`select * from profiles where user_id = ${prof.user_id}`;
      if (refreshed[0]) prof = refreshed[0];
    }
  }
  return prof;
}

async function loginWithSupabase(accessToken) {
  const cfg = await getSupabaseAuthConfig();
  if (!cfg.configured) throw Object.assign(new Error('Supabase Auth is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY (or SUPABASE_PUBLISHABLE_KEY) in Vercel, enable OAuth providers in Supabase Auth, then redeploy.'), { status: 503 });
  if (!cfg.enabled) throw Object.assign(new Error(cfg.why || 'No OAuth providers are enabled in Supabase Auth yet.'), { status: 503 });
  const body = await fetchSupabaseUser(accessToken);
  if (!body) throw Object.assign(new Error('Supabase Auth is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY (or SUPABASE_PUBLISHABLE_KEY) in Vercel, then redeploy.'), { status: 503 });
  const prof = await linkProfileFromSupabaseUser(body);
  const sessionToken = await createSessionForProfile(prof);
  // app_metadata.provider is server-set; used for display only — not for authorization.
  return { token: sessionToken, profile: prof, provider: (body.app_metadata && body.app_metadata.provider) || 'oauth' };
}

// Create (or reuse) the Stripe Customer for this Landscape profile, stamping both Landscape and Supabase ids in metadata.
async function ensureStripeCustomer(prof, user) {
  if (prof.stripe_customer_id) return prof.stripe_customer_id;
  const metadata = { landscape_user_id: String(user.id) };
  if (prof.auth_user_id) metadata.auth_user_id = String(prof.auth_user_id);
  const made = await stripe('customers', { email: user.email, metadata });
  await q`update profiles set stripe_customer_id = ${made.id}, updated_at = now() where user_id = ${user.id}`;
  return made.id;
}

// Sign-in code: 6 digits, 10 minutes, 5 tries, at most 5 codes per address per hour.
async function startLogin(email) {
  email = normEmail(email);
  if (!validEmail(email)) throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  const recent = await q`select count(*)::int as n from login_codes where email = ${email} and created_at > now() - interval '1 hour'`;
  if (recent[0].n >= 5) throw Object.assign(new Error('Too many codes requested for this address. Try again in an hour.'), { status: 429 });
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await q`update login_codes set used_at = now() where email = ${email} and used_at is null`;
  await q`insert into login_codes (email, code_hash, expires_at) values (${email}, ${sha256(email + ':' + code)}, now() + interval '10 minutes')`;
  const sent = await sendCode(email, code);
  // With no mail provider configured yet, the owner can still get in: the code comes back in the response.
  if (!sent && !isOwner(email)) throw Object.assign(new Error('Sign-in emails are not switched on yet. The site owner needs to add RESEND_API_KEY in Vercel.'), { status: 503 });
  return { sent, dev_code: !sent ? code : undefined };
}
async function verifyLogin(email, code) {
  email = normEmail(email); code = String(code || '').replace(/\D/g, '');
  if (!validEmail(email) || code.length !== 6) throw Object.assign(new Error('Enter the 6-digit code from the email.'), { status: 400 });
  const rows = await q`select id, code_hash, attempts from login_codes where email = ${email} and used_at is null and expires_at > now() order by created_at desc limit 1`;
  const row = rows[0];
  if (!row) throw Object.assign(new Error('That code expired. Request a new one.'), { status: 400 });
  if (row.attempts >= 5) { await q`update login_codes set used_at = now() where id = ${row.id}`; throw Object.assign(new Error('Too many tries. Request a new code.'), { status: 429 }); }
  if (row.code_hash !== sha256(email + ':' + code)) { await q`update login_codes set attempts = attempts + 1 where id = ${row.id}`; throw Object.assign(new Error('That code is not right. Check the email and try again.'), { status: 400 }); }
  await q`update login_codes set used_at = now() where id = ${row.id}`;
  const prof = await getOrCreateProfileByEmail(email);
  const token = await createSessionForProfile(prof);
  return { token, profile: prof };
}
async function logout(req) {
  const h = req.headers.authorization || ''; const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (token) await q`delete from sessions where token_hash = ${sha256(token)}`;
}

// ---------- Email (Resend) ----------
async function sendCode(email, code) {
  const key = env('RESEND_API_KEY'); if (!key) return false;
  const from = env('MAIL_FROM') || 'Landscape <onboarding@resend.dev>';
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, reply_to: supportEmail(), to: [email], subject: `${code} is your Landscape sign-in code`,
      text: `Your Landscape sign-in code is ${code}. It works for 10 minutes.\n\nIf you didn't request it, you can ignore this email.`,
      html: `<div style="font-family:-apple-system,system-ui,sans-serif;max-width:420px;margin:auto;padding:24px"><p style="color:#555">Your Landscape sign-in code</p><p style="font-size:34px;letter-spacing:6px;font-weight:700;margin:8px 0 16px">${code}</p><p style="color:#555">It works for 10 minutes. If you didn't request it, ignore this email.</p></div>` }),
  });
  if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(`Could not send the email (${r.status}): ${t.slice(0, 160)}`); }
  return true;
}


// ---------- Guardrails: environment switch, dollar budgets, per-user limits ----------
const vercelEnv = () => env('VERCEL_ENV') || 'development';
const isProd = () => vercelEnv() === 'production';
function budgets() {
  // Production must opt in with a budget; preview/dev get a small default so testing can't run away either.
  const monthly = Number(env('APIFY_MONTHLY_BUDGET_USD') || (isProd() ? 0 : 10));
  const daily = Number(env('APIFY_DAILY_BUDGET_USD') || Math.max(1, monthly / 4));
  return { monthly, daily };
}
function regridBudget() {
  const n = Number(env('REGRID_MONTHLY_BUDGET_USD'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function regridRecordLimit() {
  const n = Number(env('REGRID_RECORD_LIMIT') || 2000);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 2000;
}
function nationwideEnabled() {
  const regrid = !!env('REGRID_API_KEY');
  const apify = !!env('APIFY_TOKEN');
  if (!regrid && !apify) return { ok: false, why: 'Neither REGRID_API_KEY nor APIFY_TOKEN is set for this environment.' };
  if (isProd() && env('NATIONWIDE_ENABLED') !== 'true') return { ok: false, why: 'Nationwide search is not switched on in production yet (set NATIONWIDE_ENABLED=true and a monthly budget).' };
  if (isProd() && !regrid && !(budgets().monthly > 0)) return { ok: false, why: 'Set APIFY_MONTHLY_BUDGET_USD before enabling nationwide search in production.' };
  if (isProd() && regrid && !(regridRecordLimit() > 0) && !apify) return { ok: false, why: 'Set REGRID_RECORD_LIMIT before enabling nationwide search in production.' };
  return { ok: true };
}
async function spend(kind, sinceSql) {
  const rows = await q`select coalesce(sum(cost_usd), 0)::float as usd, count(*)::int as n from usage_events where created_at >= ${sinceSql}::timestamptz and (${kind}::text is null or kind = ${kind})`;
  return rows[0];
}
// Apify dollar budgets must ignore Claude rows (kind = 'ai') so Anthropic estimates cannot exhaust records caps.
async function recordsSpend(sinceSql) {
  const rows = await q`select coalesce(sum(cost_usd), 0)::float as usd, count(*)::int as n from usage_events where created_at >= ${sinceSql}::timestamptz and kind <> 'ai' and kind <> 'regrid'`;
  return rows[0];
}
async function regridSpend(sinceSql) {
  const rows = await q`select coalesce(sum(cost_usd), 0)::float as usd, count(*)::int as n from usage_events where created_at >= ${sinceSql}::timestamptz and kind = 'regrid'`;
  return rows[0];
}
async function regridRecordsUsed() {
  const rows = await q`select coalesce(sum(records), 0)::int as n from usage_events where kind = 'regrid'`;
  return rows[0].n;
}
async function claimRegridRecords(user, want) {
  const limit = regridRecordLimit();
  const n = Math.max(0, Math.floor(Number(want) || 0));
  if (!n) return { id: null, allowed: 0 };
  await ensureSchema();
  const rows = await sql().query('select id, allowed from claim_regrid_records($1, $2, $3, $4)', [user ? user.id : null, n, limit, vercelEnv()]);
  if (!rows.length) return { id: null, allowed: 0 };
  return { id: rows[0].id, allowed: Number(rows[0].allowed) };
}
function limitError(kind, lim) {
  if (kind === 'running') return Object.assign(new Error('You already have a search running — wait for it to finish.'), { status: 429 });
  if (kind === 'lookup') return Object.assign(new Error(`Daily limit reached: ${lim.lookups_per_day} owner lookups a day on your plan.`), { status: 429 });
  return Object.assign(new Error(`Daily limit reached: ${lim.searches_per_day} searches a day on your plan. It resets at midnight UTC.`), { status: 429 });
}
async function beginNationwideSearch(user, reserved, ref) {
  const lim = limitsOf(user);
  await ensureSchema();
  const rows = await sql().query('select search_id, usage_id, blocked from begin_nationwide_search($1, $2, $3, $4, $5, $6)', [user.id, lim.searches_per_day, reserved, ref, vercelEnv(), startOfDay()]);
  const row = rows[0] || {};
  if (row.blocked === 'running') throw limitError('running');
  if (row.blocked || !row.search_id) throw limitError('search', lim);
  return { searchId: row.search_id, usageId: row.usage_id };
}
async function beginLookup(user) {
  const lim = limitsOf(user);
  await ensureSchema();
  const rows = await sql().query('select usage_id, blocked from begin_lookup($1, $2, $3, $4)', [user.id, lim.lookups_per_day, vercelEnv(), startOfDay()]);
  const row = rows[0] || {};
  if (row.blocked || !row.usage_id) throw limitError('lookup', lim);
  return { usageId: row.usage_id };
}
const startOfMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };
const startOfDay = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString(); };
async function usageSummary() {
  const [m, d, ai] = await Promise.all([recordsSpend(startOfMonth()), recordsSpend(startOfDay()), spend('ai', startOfMonth())]);
  const b = budgets();
  const running = await q`select count(*)::int as n from searches where status in ('running', 'settling') and created_at > now() - interval '1 hour'`;
  const byKind = await q`select kind, count(*)::int as n, coalesce(sum(cost_usd),0)::float as usd, coalesce(sum(records),0)::int as records from usage_events where created_at >= ${startOfMonth()}::timestamptz group by kind order by usd desc`;
  const topUsers = await q`select p.email, count(*)::int as n, coalesce(sum(u.cost_usd),0)::float as usd from usage_events u join profiles p on p.user_id = u.user_id where u.created_at >= ${startOfMonth()}::timestamptz and u.kind <> 'ai' group by p.email order by usd desc limit 10`;
  return { env: vercelEnv(), enabled: nationwideEnabled(), budget: b, month: { usd: m.usd, calls: m.n }, today: { usd: d.usd, calls: d.n }, ai_month: { usd: ai.usd, calls: ai.n }, running: running[0].n, by_kind: byKind, top_users: topUsers, limits: LIMITS, cost: COST };
}
// Throws a friendly error when a call must not go ahead. `estimate` is the worst-case dollars this call can cost.
async function guard(user, kind, estimate, opts) {
  const hold = opts && opts.hold;
  const en = nationwideEnabled();
  if (!en.ok) throw Object.assign(new Error(isOwner(user.email) ? en.why : 'Nationwide search is not available right now.'), { status: 503 });
  const b = budgets();
  const [m, d] = await Promise.all([recordsSpend(startOfMonth()), recordsSpend(startOfDay())]);
  if (b.monthly > 0 && m.usd + estimate > b.monthly) { await alertBudget('monthly', m.usd, b.monthly).catch(() => {}); throw Object.assign(new Error(isOwner(user.email) ? `Monthly data budget reached ($${m.usd.toFixed(2)} of $${b.monthly}). Raise APIFY_MONTHLY_BUDGET_USD to continue.` : `The records service has reached its monthly limit. Please try again after the 1st, or write to ${supportEmail()}.`), { status: 503 }); }
  if (b.daily > 0 && d.usd + estimate > b.daily) { await alertBudget('daily', d.usd, b.daily).catch(() => {}); throw Object.assign(new Error(isOwner(user.email) ? `Daily data budget reached ($${d.usd.toFixed(2)} of $${b.daily}).` : 'The records service has reached its daily limit. Please try again tomorrow.'), { status: 503 }); }
  const lim = limitsOf(user);
  if (!hold && kind === 'search') {
    const running = await q`select count(*)::int as n from searches where user_id = ${user.id} and status in ('running', 'settling') and created_at > now() - interval '30 minutes'`;
    if (running[0].n >= 1) throw Object.assign(new Error('You already have a search running — wait for it to finish.'), { status: 429 });
    const today = await q`select count(*)::int as n from usage_events where user_id = ${user.id} and kind = 'search' and created_at >= ${startOfDay()}::timestamptz`;
    if (today[0].n >= lim.searches_per_day) throw Object.assign(new Error(`Daily limit reached: ${lim.searches_per_day} searches a day on your plan. It resets at midnight UTC.`), { status: 429 });
  }
  if (kind === 'preview') {
    const hr = await q`select count(*)::int as n from usage_events where user_id = ${user.id} and kind = 'preview' and created_at > now() - interval '1 hour'`;
    if (hr[0].n >= lim.previews_per_hour) throw Object.assign(new Error(`Too many previews this hour (${lim.previews_per_hour} max on your plan).`), { status: 429 });
  }
  if (!hold && kind === 'lookup') {
    const today = await q`select count(*)::int as n from usage_events where user_id = ${user.id} and kind = 'lookup' and created_at >= ${startOfDay()}::timestamptz`;
    if (today[0].n >= lim.lookups_per_day) throw Object.assign(new Error(`Daily limit reached: ${lim.lookups_per_day} owner lookups a day on your plan.`), { status: 429 });
  }
  // Warn the owner once a day when 80% of the month is gone.
  if (b.monthly > 0 && m.usd + estimate > 0.8 * b.monthly) alertBudget('monthly-80', m.usd, b.monthly).catch(() => {});
}
// Claude assist is separate from Apify nationwide budgets — only rate-limits AI calls.
async function guardAi(user, feature) {
  if (!env('ANTHROPIC_API_KEY')) {
    throw Object.assign(new Error(isOwner(user.email)
      ? 'Claude is not connected yet. Add ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables, then redeploy.'
      : 'Claude assist is not available right now.'), { status: 503 });
  }
  const lim = limitsOf(user);
  if (feature === 'proposal' && !lim.proposal) {
    throw Object.assign(new Error('The full proposal pack is part of the Broker and Investor editions. Upgrade under Account & credits to use it.'), { status: 402 });
  }
  const today = await q`select count(*)::int as n from usage_events where user_id = ${user.id} and kind = 'ai' and created_at >= ${startOfDay()}::timestamptz`;
  if (today[0].n >= lim.ai_per_day) {
    throw Object.assign(new Error(`Daily Claude limit reached: ${lim.ai_per_day} assists a day on your plan. It resets at midnight UTC — a higher edition raises it.`), { status: 429 });
  }
}
async function claudeComplete({ system, user, maxTokens = 1400 }) {
  const key = env('ANTHROPIC_API_KEY');
  if (!key) throw Object.assign(new Error('ANTHROPIC_API_KEY is not set.'), { status: 503 });
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-4-5';
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || `Anthropic ${r.status}`;
    throw Object.assign(new Error(`Claude request failed: ${msg}`), { status: r.status === 429 ? 429 : 502 });
  }
  const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  if (!text) throw Object.assign(new Error('Claude returned an empty reply.'), { status: 502 });
  return { text, model: j.model || model, usage: j.usage || null };
}
async function recordUsage(user, kind, cost, records = 0, jobId = null) {
  const rows = await q`insert into usage_events (user_id, kind, job_id, records, cost_usd, env) values (${user ? user.id : null}, ${kind}, ${jobId}, ${records}, ${Number(cost.toFixed(4))}, ${vercelEnv()}) returning id`;
  return rows[0].id;
}
async function settleUsage(eventId, cost, records) {
  await q`update usage_events set cost_usd = ${Number(cost.toFixed(4))}, records = ${records} where id = ${eventId}`;
}
async function alertBudget(which, used, limit) {
  const owners = env('OWNER_EMAILS').split(/[,\s]+/).filter(Boolean); if (!owners.length || !env('RESEND_API_KEY')) return;
  const key = `alert:${which}:${new Date().toISOString().slice(0, 10)}`;
  const sent = await q`insert into meta (key, value) values (${key}, 'sent') on conflict (key) do nothing returning key`;
  if (!sent.length) return;
  await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM') || 'Landscape <onboarding@resend.dev>', reply_to: supportEmail(), to: owners, subject: `Landscape: ${which} data budget at $${used.toFixed(2)} of $${limit} (${vercelEnv()})`, text: `The records source (Apify) has used $${used.toFixed(2)} of the $${limit} ${which.replace('-80', '')} budget in ${vercelEnv()}. Searches stop when the budget is reached. Adjust APIFY_MONTHLY_BUDGET_USD / APIFY_DAILY_BUDGET_USD in Vercel if that is intended.` }) }).catch(() => {});
}

// ---------- Stripe (REST, form-encoded) ----------
function form(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) continue;
    if (typeof v === 'object') form(v, key, out); else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.join('&');
}
async function stripe(p, body, method) {
  // POST with a form body by default; pass method 'GET' to read (body then becomes the query string).
  const get = method === 'GET';
  const r = await fetch(`https://api.stripe.com/v1/${p}${get && body ? '?' + form(body) : ''}`, { method: get ? 'GET' : 'POST', headers: { Authorization: `Bearer ${need('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: get ? undefined : form(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Stripe: ${(j.error && j.error.message) || r.status}`), { stripe: j.error || {}, stripeStatus: r.status });
  return j;
}
const stripeMode = () => /_live_/.test(env('STRIPE_SECRET_KEY')) ? 'live' : 'test';
// Checkout uses a test-mode Price id from the environment. Nothing here creates a Stripe Price.
const LEGACY_LOOKUP = {
  landscape_search20_500: 'search20', landscape_search40_1000: 'search40',
  landscape_agent_2500: 'agent', landscape_broker_5000: 'broker', landscape_investor_7500: 'investor',
};
const skuOfPrice = price => {
  if (!price) return null;
  const id = typeof price === 'string' ? price : price.id;
  const fromEnv = Object.keys(PRICE_ENV).find(s => env(PRICE_ENV[s]) && env(PRICE_ENV[s]) === id);
  if (fromEnv) return fromEnv;
  const meta = price.metadata && price.metadata.sku;
  if (meta && PLANS[meta]) return meta;
  return LEGACY_LOOKUP[price.lookup_key] || null;
};
async function ensurePrice(sku) {
  const plan = PLANS[sku]; if (!plan) throw Object.assign(new Error('Unknown plan.'), { status: 400 });
  if (stripeMode() === 'live') throw Object.assign(new Error('Stripe is in live mode. Landscape will not create or charge a live price.'), { status: 503 });
  const id = env(PRICE_ENV[sku]);
  if (!id) throw Object.assign(new Error(`Test price for ${plan.label} is not set (${PRICE_ENV[sku]}). No Stripe price was created.`), { status: 503 });
  return id;
}
// Where a subscription's billing period sits moved between Stripe API versions; read either shape.
function subPeriod(sub) {
  const it = sub.items && sub.items.data && sub.items.data[0] || {};
  return { start: sub.current_period_start || it.current_period_start || null, end: sub.current_period_end || it.current_period_end || null, price: it.price || null, item: it.id || null };
}
const iso = secs => secs ? new Date(secs * 1000).toISOString() : null;
// The one place a subscription changes an account. Called from the webhook, from the return from checkout, after an
// in-app plan change, and lazily when a renewal date has passed — so the account is right even if a webhook is missed.
// Safe to run any number of times: the credit refill is keyed to the billing period and happens once per period.
// Purchases made under the names used before the editions: honour what was actually bought.
const LEGACY = { starter: 'agent', pro: 'broker', max: 'investor', pack20: 'search20', pack40: 'search40' };
// The $25 / 100 pack is not for sale. A checkout opened before it was removed still grants what it promised.
const RETIRED_PACKS = { search100: 100, pack100: 100 };
// Has the bill for the subscription's current period really been paid? Stripe starts the new period (and keeps the
// status "active") before it has collected the renewal, so the status alone is not proof of payment.
async function periodPaid(sub) {
  if (sub.status === 'trialing' || !sub.latest_invoice) return true;
  const inv = typeof sub.latest_invoice === 'string' ? await stripe(`invoices/${sub.latest_invoice}`, null, 'GET') : sub.latest_invoice;
  return inv.status === 'paid';
}
async function syncSubscription(userId, sub) {
  const per = subPeriod(sub);
  const meta = sub.metadata && sub.metadata.sku, byPrice = skuOfPrice(per.price);
  const sku = byPrice || (PLANS[meta] && PLANS[meta].kind === 'plan' ? meta : null) || (LEGACY[meta] && PLANS[LEGACY[meta]] ? LEGACY[meta] : null);
  const customer = typeof sub.customer === 'string' ? sub.customer : (sub.customer && sub.customer.id) || null;
  // Every step below can be repeated safely, and the credit change always comes before the account record moves on,
  // so if anything fails half-way the next webhook retry or app open finishes the job.
  if (['canceled', 'unpaid', 'incomplete_expired'].includes(sub.status)) {
    // Subscription over: back to Free. Monthly credits go; one-time-search credits the customer bought stay.
    const hit = await q`select user_id from profiles where user_id = ${userId} and stripe_subscription_id = ${sub.id}`;
    if (hit.length) {
      await rpc('set_credits', { p_user: userId, p_amount: 0, p_reason: 'plan_end', p_ref: `end:${sub.id}` });
      await q`update profiles set plan = 'free', stripe_subscription_id = null, renews_at = null, cancel_at = null, sub_status = null, synced_at = now(), updated_at = now() where user_id = ${userId} and stripe_subscription_id = ${sub.id}`;
    }
    return { plan: 'free', status: sub.status };
  }
  if (sub.status === 'incomplete' || !sku) return { plan: null, status: sub.status };
  const allowance = PLANS[sku].credits;
  // Refill only for a period that has actually been paid for (a failed renewal leaves the status past_due).
  let status = sub.status;
  if (['active', 'trialing'].includes(sub.status) && per.start) {
    const ref = `sub:${sub.id}:${per.start}`;
    const done = await q`select 1 as x from credit_ledger where user_id = ${userId} and ref = ${ref} limit 1`;
    if (!done.length) {
      if (await periodPaid(sub)) await rpc('set_credits', { p_user: userId, p_amount: allowance, p_reason: `plan:${sku}`, p_ref: ref });
      else status = 'awaiting_payment';
    }
  }
  const cancelAt = sub.cancel_at_period_end ? per.end : (sub.cancel_at || null);
  await q`update profiles set plan = ${sku}, stripe_subscription_id = ${sub.id}, stripe_customer_id = coalesce(${customer}, stripe_customer_id), renews_at = ${iso(per.end)}::timestamptz, cancel_at = ${iso(cancelAt)}::timestamptz, sub_status = ${status}, synced_at = now(), updated_at = now() where user_id = ${userId}`;
  return { plan: sku, status };
}
// A finished Checkout: add the credits for a one-time search, or start the edition. Idempotent on the session id.
async function fulfillSession(session, expectUserId) {
  const userId = (session.metadata && session.metadata.user_id) || session.client_reference_id;
  const raw = session.metadata && session.metadata.sku;
  if (session.mode === 'payment' && raw && RETIRED_PACKS[raw]) {
    if (!userId) return { ok: false, why: 'not a Landscape checkout' };
    if (expectUserId && userId !== expectUserId) throw Object.assign(new Error('That payment belongs to a different account.'), { status: 403 });
    if (session.status !== 'complete' || !['paid', 'no_payment_required'].includes(session.payment_status)) return { ok: false, why: 'payment not finished yet' };
    await rpc('add_credits', { p_user: userId, p_amount: RETIRED_PACKS[raw], p_reason: 'pack:search100', p_ref: session.id });
    await q`update profiles set pending_checkouts = array_remove(pending_checkouts, ${session.id}::text) where user_id = ${userId}`;
    return { ok: true, sku: 'search100' };
  }
  const sku = PLANS[raw] ? raw : (LEGACY[raw] && PLANS[LEGACY[raw]] ? LEGACY[raw] : null); const plan = PLANS[sku];
  if (!userId || !plan) return { ok: false, why: 'not a Landscape checkout' };
  if (expectUserId && userId !== expectUserId) throw Object.assign(new Error('That payment belongs to a different account.'), { status: 403 });
  if (session.status !== 'complete' || !['paid', 'no_payment_required'].includes(session.payment_status)) return { ok: false, why: 'payment not finished yet' };
  const customer = typeof session.customer === 'string' ? session.customer : (session.customer && session.customer.id) || null;
  if (customer) await q`update profiles set stripe_customer_id = ${customer}, updated_at = now() where user_id = ${userId}`;
  if (session.mode === 'payment') {
    await rpc('add_credits', { p_user: userId, p_amount: plan.credits, p_reason: `pack:${sku}`, p_ref: session.id });
  } else if (session.mode === 'subscription') {
    const subId = typeof session.subscription === 'string' ? session.subscription : (session.subscription && session.subscription.id);
    if (subId) await syncSubscription(userId, await stripe(`subscriptions/${subId}`, null, 'GET'));
  }
  await q`update profiles set pending_checkouts = array_remove(pending_checkouts, ${session.id}::text) where user_id = ${userId}`;
  return { ok: true, sku };
}
// Every checkout an account opens is remembered until it is settled, so a payment is still credited when the
// customer comes back in a different browser, in the phone app, or after a slow bank payment — webhook or not.
async function rememberCheckout(userId, sessionId) {
  await q`update profiles set pending_checkouts = array_append(pending_checkouts[greatest(coalesce(array_length(pending_checkouts, 1), 0) - 2, 1):], ${sessionId}::text) where user_id = ${userId}`;
}
async function claimCheckouts(prof) {
  const ids = (prof && prof.pending_checkouts) || [];
  if (!ids.length || !env('STRIPE_SECRET_KEY')) return prof;
  const drop = sid => q`update profiles set pending_checkouts = array_remove(pending_checkouts, ${sid}::text) where user_id = ${prof.user_id}`;
  await Promise.all(ids.map(async sid => {
    try {
      const s = await stripe(`checkout/sessions/${sid}`, null, 'GET');
      const out = await fulfillSession(s, prof.user_id);
      // Never paid: forget it once Stripe has expired it, or after two weeks for a bank payment that never arrived.
      if (!out.ok && (s.status === 'expired' || (s.created && Date.now() / 1000 - s.created > 14 * 86400))) await drop(sid);
    } catch (e) { if ((e.stripe && e.stripe.code === 'resource_missing') || e.status === 403) await drop(sid).catch(() => {}); }
  }));
  const rows = await q`select * from profiles where user_id = ${prof.user_id}`;
  return rows[0] || prof;
}
// If a renewal date has passed (or a payment was pending) and no webhook told us what happened, ask Stripe.
async function refreshSubscription(prof) {
  if (!prof || !prof.stripe_subscription_id || !env('STRIPE_SECRET_KEY')) return prof;
  const due = prof.renews_at && new Date(prof.renews_at).getTime() < Date.now();
  const wait = prof.sub_status === 'awaiting_payment' ? 300e3 : 3600e3;
  const pending = prof.sub_status && prof.sub_status !== 'active' && (!prof.synced_at || Date.now() - new Date(prof.synced_at).getTime() > wait);
  if (!due && !pending) return prof;
  try {
    await syncSubscription(prof.user_id, await stripe(`subscriptions/${prof.stripe_subscription_id}`, null, 'GET'));
    await q`update profiles set synced_at = now() where user_id = ${prof.user_id}`;
  } catch (e) {
    // A subscription from the other Stripe mode (test vs live) or one deleted in the dashboard no longer exists.
    if (e.stripe && e.stripe.code === 'resource_missing') await syncSubscription(prof.user_id, { id: prof.stripe_subscription_id, status: 'canceled' }).catch(() => {});
    else await q`update profiles set synced_at = now() where user_id = ${prof.user_id}`.catch(() => {});
  }
  const rows = await q`select * from profiles where user_id = ${prof.user_id}`;
  return rows[0] || prof;
}
function verifyStripeSignature(raw, header, secret) {
  const parts = Object.fromEntries((header || '').split(',').map(p => p.split('=').map(s => s.trim())));
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 600) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1)); } catch (_) { return false; }
}

// ---------- Apify (REST) ----------
async function apifyStart(actor, input, opts = {}) {
  const qs = new URLSearchParams({ token: need('APIFY_TOKEN') });
  if (opts.timeout) qs.set('timeout', String(opts.timeout));
  if (opts.maxTotalChargeUsd) qs.set('maxTotalChargeUsd', String(opts.maxTotalChargeUsd));
  if (opts.memory) qs.set('memory', String(opts.memory));
  const r = await fetch(`https://api.apify.com/v2/acts/${actor}/runs?${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Records source could not start (${r.status}): ${(j.error && j.error.message) || 'check APIFY_TOKEN'}`);
  return j.data;
}
async function apifyRun(runId) {
  const r = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${need('APIFY_TOKEN')}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Could not check the search (${r.status})`);
  return j.data;
}
async function apifyItems(datasetId, limit = 1000) {
  const r = await fetch(`https://api.apify.com/v2/datasets/${datasetId}/items?token=${need('APIFY_TOKEN')}&clean=true&format=json&limit=${limit}`);
  if (!r.ok) throw new Error(`Could not read the results (${r.status})`);
  return r.json();
}
async function apifyRunSync(actor, input, opts = {}) {
  const qs = new URLSearchParams({ token: need('APIFY_TOKEN'), timeout: String(opts.timeout || 60), clean: 'true', format: 'json' });
  if (opts.maxTotalChargeUsd) qs.set('maxTotalChargeUsd', String(opts.maxTotalChargeUsd));
  const r = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  if (r.status === 408) throw new Error('The records source took too long to answer. Try again in a minute.');
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`Records source error (${r.status}): ${(j && j.error && j.error.message) || 'check APIFY_TOKEN'}`);
  return Array.isArray(j) ? j : [];
}

// Listing pages are fetched server-side. Only public http(s) hosts are allowed, and every
// redirect is checked again so the endpoint cannot be aimed at cloud metadata or a private network.
function ipv4Blocked(ip) {
  const p = String(ip).split('.').map(n => Number(n));
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}
function isBlockedIp(ip) {
  if (net.isIP(ip) === 4) return ipv4Blocked(ip);
  if (net.isIP(ip) === 6) {
    const s = ip.toLowerCase();
    if (s === '::1' || s === '::') return true;
    if (s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb')) return true;
    if (s.startsWith('fc') || s.startsWith('fd')) return true;
    if (s.startsWith('2001:db8')) return true;
    if (s.startsWith('::ffff:')) {
      const rest = s.slice('::ffff:'.length);
      if (net.isIP(rest) === 4) return ipv4Blocked(rest);
      return true;
    }
    return false;
  }
  return true;
}
function blockedHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === 'metadata.google.internal' || h === 'metadata') return true;
  return false;
}
async function assertPublicHttpUrl(raw, lookup) {
  let u;
  try { u = new URL(raw); } catch (_) { throw Object.assign(new Error('Only a public http or https listings page can be read.'), { status: 400 }); }
  if (u.username || u.password) throw Object.assign(new Error('That address is not a public listings page.'), { status: 400 });
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Object.assign(new Error('Only a public http or https listings page can be read.'), { status: 400 });
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (blockedHostname(host)) throw Object.assign(new Error('That address is not a public listings page.'), { status: 400 });
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw Object.assign(new Error('That address is not a public listings page.'), { status: 400 });
    u.pin = { address: host, family: net.isIP(host) === 6 ? 6 : 4 };
    return u;
  }
  let rawAddrs;
  try { rawAddrs = await lookup(host, { all: true }); }
  catch (_) { throw Object.assign(new Error('Could not look up that listings page.'), { status: 400 }); }
  const list = Array.isArray(rawAddrs) ? rawAddrs : [rawAddrs];
  if (!list.length) throw Object.assign(new Error('Could not look up that listings page.'), { status: 400 });
  for (const a of list) {
    const ip = typeof a === 'string' ? a : a && a.address;
    if (!ip || isBlockedIp(ip)) throw Object.assign(new Error('That address is not a public listings page.'), { status: 400 });
  }
  u.pin = firstPublicAddress(list);
  return u;
}
const LISTING_PAGE_MAX = 2000000;
function pinnedLookup(address, family) {
  const fam = Number(family) === 6 ? 6 : 4;
  return function lookup(hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    if (options && options.all) callback(null, [{ address, family: fam }]);
    else callback(null, address, fam);
  };
}
function firstPublicAddress(list) {
  const a = Array.isArray(list) ? list[0] : list;
  const address = typeof a === 'string' ? a : a && a.address;
  const family = typeof a === 'string' ? net.isIP(address) : (a && a.family) || net.isIP(address);
  return { address, family: Number(family) === 6 ? 6 : 4 };
}
// Connect to the address we already checked. A later DNS answer cannot move the request onto a private network.
function listingConnect(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '');
  const ip = net.isIP(host);
  return { hostname: host, servername: ip ? undefined : host };
}
function pinnedGet(target, pin, { headers, timeoutMs = 12000, signal } = {}) {
  const u = typeof target === 'string' ? new URL(target) : target;
  const lib = u.protocol === 'https:' ? https : http;
  const connect = listingConnect(u);
  const tooLong = () => Object.assign(new Error('That listings page took too long to answer.'), { status: 504, name: 'AbortError' });
  const opts = {
    protocol: u.protocol,
    hostname: connect.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: `${u.pathname}${u.search}`,
    method: 'GET',
    headers: Object.assign({ Host: u.host }, headers || {}),
    lookup: pinnedLookup(pin.address, pin.family),
    timeout: timeoutMs,
  };
  if (connect.servername) opts.servername = connect.servername;
  return new Promise((resolve, reject) => {
    const req = lib.request(opts, res => {
      const chunks = [];
      let received = 0;
      let failed = false;
      res.on('data', chunk => {
        if (failed) return;
        received += chunk.length;
        if (received > LISTING_PAGE_MAX) {
          failed = true;
          req.destroy();
          reject(Object.assign(new Error('That page is too large to read.'), { status: 400 }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (failed) return;
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: { get: name => { const v = res.headers[String(name).toLowerCase()]; return Array.isArray(v) ? v[0] : (v || null); } },
          arrayBuffer: async () => buf,
        });
      });
      res.on('error', reject);
    });
    const fail = err => {
      if (signal && signal.aborted) reject(tooLong());
      else if (err && (err.name === 'AbortError' || err.code === 'ECONNRESET') && signal && signal.aborted) reject(tooLong());
      else reject(err);
    };
    req.on('error', fail);
    req.on('timeout', () => { req.destroy(); reject(tooLong()); });
    if (signal) {
      if (signal.aborted) { req.destroy(); reject(tooLong()); return; }
      signal.addEventListener('abort', () => { req.destroy(); reject(tooLong()); }, { once: true });
    }
    req.end();
  });
}
async function fetchPublicPage(raw, deps = {}) {
  const lookup = deps.lookup || ((host, opts) => dns.promises.lookup(host, Object.assign({ all: true }, opts)));
  const timeoutMs = deps.timeoutMs || 12000;
  const pageHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' };
  let current = raw;
  for (let hop = 0; hop < 4; hop++) {
    if (deps.rejectUrl && deps.rejectUrl(current)) throw Object.assign(new Error('That site’s terms do not allow Landscape to read its listings. A licensed listing feed is a separate decision. Paste a page from a site that publishes its own listings.'), { status: 400 });
    const u = await assertPublicHttpUrl(current, lookup);
    const pin = u.pin;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let r;
    try {
      if (deps.fetchImpl) {
        r = await deps.fetchImpl(u.toString(), { headers: pageHeaders, redirect: 'manual', signal: ctrl.signal, lookup: pinnedLookup(pin.address, pin.family) });
      } else {
        r = await pinnedGet(u, pin, { headers: pageHeaders, timeoutMs, signal: ctrl.signal });
      }
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers && typeof r.headers.get === 'function' ? r.headers.get('location') : '';
        if (r.body && typeof r.body.cancel === 'function') await r.body.cancel().catch(() => {});
        if (!loc) throw Object.assign(new Error('That page redirected without a destination.'), { status: 502 });
        current = new URL(loc, u).toString();
        continue;
      }
      if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`That site answered ${r.status}. Some listing sites block automated reads — try a different page or source.`), { status: 502 });
      const lenHdr = r.headers && typeof r.headers.get === 'function' ? r.headers.get('content-length') : '';
      if (Number(lenHdr) > LISTING_PAGE_MAX) throw Object.assign(new Error('That page is too large to read.'), { status: 400 });
      const buf = await readListingBody(r, ctrl.signal);
      return { html: new TextDecoder('utf-8').decode(buf), finalUrl: u.toString() };
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.status === 504)) throw Object.assign(new Error('That listings page took too long to answer.'), { status: 504, name: 'AbortError' });
      if (e && e.status) throw e;
      throw Object.assign(new Error('Could not read that listings page.'), { status: 502 });
    } finally { clearTimeout(timer); }
  }
  throw Object.assign(new Error('That page redirected too many times.'), { status: 400 });
}
async function readListingBody(r, signal) {
  const tooLong = () => Object.assign(new Error('That listings page took too long to answer.'), { status: 504, name: 'AbortError' });
  if (r.body && typeof r.body.getReader === 'function') {
    const reader = r.body.getReader();
    const chunks = [];
    let received = 0;
    const aborted = () => { try { reader.cancel(); } catch (_) {} };
    if (signal) {
      if (signal.aborted) throw tooLong();
      signal.addEventListener('abort', aborted, { once: true });
    }
    try {
      while (true) {
        const pending = reader.read();
        const step = signal
          ? await Promise.race([pending, new Promise((_, reject) => signal.addEventListener('abort', () => reject(tooLong()), { once: true }))])
          : await pending;
        if (step.done) break;
        received += step.value.byteLength;
        if (received > LISTING_PAGE_MAX) {
          try { await reader.cancel(); } catch (_) {}
          throw Object.assign(new Error('That page is too large to read.'), { status: 400 });
        }
        chunks.push(step.value);
      }
    } finally {
      if (signal) signal.removeEventListener('abort', aborted);
    }
    const buf = new Uint8Array(received);
    let off = 0;
    for (const chunk of chunks) { buf.set(chunk, off); off += chunk.byteLength; }
    return buf;
  }
  const buf = await r.arrayBuffer();
  if (buf.byteLength > LISTING_PAGE_MAX) throw Object.assign(new Error('That page is too large to read.'), { status: 400 });
  return buf;
}

module.exports = { PLANS, BUNDLED_CREDITS, SUPPORT_EMAIL, supportEmail, PRICE_ENV, LIMITS, pricing, planOf, limitsOf, getSupabaseAuthConfig, stripeMode, ensurePrice, ensureStripeCustomer, subPeriod, syncSubscription, fulfillSession, refreshSubscription, rememberCheckout, claimCheckouts, skuOfPrice, COST, env, need, dbInfo, vercelEnv, isProd, budgets, regridBudget, regridRecordLimit, nationwideEnabled, usageSummary, guard, recordUsage, settleUsage, regridSpend, regridRecordsUsed, claimRegridRecords, beginNationwideSearch, beginLookup, q, rpc, ensureSchema, resetSchemaForTests, userFromReq, isOwner, getProfile, publicProfile, startLogin, verifyLogin, logout, supabaseAuthConfig, loginWithSupabase, fetchSupabaseUser, linkProfileFromSupabaseUser, stripe, verifyStripeSignature, apifyStart, apifyRun, apifyItems, apifyRunSync, guardAi, claudeComplete, fetchPublicPage, assertPublicHttpUrl, pinnedGet, pinnedLookup, listingConnect };
