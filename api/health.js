// GET /api/health — does this deployment reach everything it needs? No secrets are ever returned.
// Anyone gets yes/no per connection; the signed-in owner also sees which Apify account the site is using.
const L = require('./_lib');

const short = e => String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 160);
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let owner = false;
  try { const u = await withTimeout(L.userFromReq(req), 8000); owner = !!(u && L.isOwner(u.email)); } catch (_) { owner = false; }

  const out = {
    ok: true,
    env: L.vercelEnv(),
    build: { commit: (L.env('VERCEL_GIT_COMMIT_SHA') || '').slice(0, 7), branch: L.env('VERCEL_GIT_COMMIT_REF'), repo: [L.env('VERCEL_GIT_REPO_OWNER'), L.env('VERCEL_GIT_REPO_SLUG')].filter(Boolean).join('/') },
    checked_at: new Date().toISOString(),
    connections: {},
  };

  // Database (Supabase or Neon) — a real query, plus which one and how the link is protected.
  const db = L.dbInfo();
  if (!db.configured) { out.ok = false; out.connections.database = { ok: false, why: 'No database connected. Vercel → Integrations → Supabase → connect this project (sets POSTGRES_URL), then redeploy.' }; }
  else {
    try { await withTimeout(L.q`select 1`, 10000); out.connections.database = { ok: true, provider: db.provider, note: `${db.provider}${db.pooled ? ' (pooled)' : ''} via ${db.via} — ${db.tls}`, host: owner ? db.host : undefined }; }
    catch (e) { out.ok = false; out.connections.database = { ok: false, provider: db.provider, why: `${db.provider} via ${db.via}: ${short(e)}` }; }
  }

  // Regrid is reported from configuration only. A live call would spend quota.
  if (!L.env('REGRID_API_KEY')) out.connections.regrid = { ok: false, why: 'REGRID_API_KEY is not set. Regrid is unavailable. County rolls are the fallback.' };
  else if (!(L.regridBudget() > 0)) out.connections.regrid = { ok: false, why: 'REGRID_API_KEY is set and REGRID_MONTHLY_BUDGET_USD is not, so live Regrid searches stay off.' };
  else out.connections.regrid = { ok: true, note: 'Key and monthly cap are set. This check did not call Regrid.' };

  // Apify — the records source. A real round-trip, not just "is the variable set".
  const token = L.env('APIFY_TOKEN');
  if (!token) out.connections.apify = { ok: false, why: 'APIFY_TOKEN is not set for this environment (Vercel → Settings → Environment Variables).' };
  else {
    try {
      const r = await withTimeout(fetch('https://api.apify.com/v2/users/me', { headers: { Authorization: `Bearer ${token}` } }), 8000);
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.data) {
        out.connections.apify = { ok: true };
        if (owner) Object.assign(out.connections.apify, { account: j.data.username, plan: j.data.plan && (j.data.plan.id || j.data.plan.name) || undefined });
      } else out.connections.apify = { ok: false, why: `Apify rejected the token (${r.status}). Paste a current token from Apify Console → Settings → API & Integrations.` };
    } catch (e) { out.connections.apify = { ok: false, why: 'Could not reach Apify: ' + short(e) }; }
  }
  if (!out.connections.apify.ok) out.ok = false;

  // Switches and optional services
  out.nationwide = L.nationwideEnabled();
  out.budget = L.budgets();
  out.connections.email = L.env('RESEND_API_KEY') ? { ok: true, from: owner ? (L.env('MAIL_FROM') || 'onboarding@resend.dev') : undefined } : { ok: false, why: 'RESEND_API_KEY not set — sign-in emails are off (owner code shows in the app instead).' };
  out.connections.stripe = L.env('STRIPE_SECRET_KEY') ? { ok: true, mode: L.stripeMode(), webhook: !!L.env('STRIPE_WEBHOOK_SECRET') } : { ok: false, why: 'STRIPE_SECRET_KEY not set — purchases are off.' };
  out.connections.anthropic = L.env('ANTHROPIC_API_KEY')
    ? { ok: true, model: owner ? (L.env('ANTHROPIC_MODEL') || 'claude-sonnet-4-5') : undefined }
    : { ok: false, why: 'ANTHROPIC_API_KEY not set — Claude deal briefs, letter polish, and proposals are off.' };

  const auth = await L.getSupabaseAuthConfig();
  out.connections.supabase_auth = auth.enabled
    ? { ok: true, providers: auth.providers, host: owner ? (() => { try { return new URL(auth.url).hostname; } catch (_) { return undefined; } })() : undefined }
    : { ok: false, why: auth.why || 'Supabase OAuth is not ready — email codes still work when Resend is set.' };
  // Env keys alone are not enough for overall health when Auth is the intended sign-in path; keep other connection failures driving out.ok.

  res.status(out.ok ? 200 : 503).json(out);
};
