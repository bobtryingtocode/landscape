// Per-network limits for the public assessor and listings actions.
// Memory applies on every instance. When Postgres is connected, the same limits
// are also counted there so a new instance does not reset the window.
const WINDOW_MS = 10 * 60 * 1000;
// lookup matches parcel: New Hampshire owner refresh calls lookup once per card, and a focused pull can be about 150 cards.
const MAX = { street: 30, parcel: 180, lookup: 180, listings: 15, layers: 30 };
const buckets = new Map();

function clientIp(req) {
  const h = (req && req.headers) || {};
  const real = h['x-real-ip'];
  if (real) return String(real).split(',')[0].trim().slice(0, 80) || 'unknown';
  const fwd = h['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim().slice(0, 80) || 'unknown';
  const sock = req && req.socket && req.socket.remoteAddress;
  return sock ? String(sock).slice(0, 80) : 'unknown';
}

function bucket(ip, action, now) {
  const max = MAX[action];
  const key = String(ip || 'unknown') + '|' + action;
  const cutoff = now - WINDOW_MS;
  const hits = (buckets.get(key) || []).filter(t => t > cutoff);
  return { max, key, hits };
}
function peek(ip, action, now = Date.now()) {
  const { max, hits } = bucket(ip, action, now);
  if (!max) return { ok: true };
  if (hits.length >= max) {
    const retry = Math.max(1, Math.ceil((hits[0] + WINDOW_MS - now) / 1000));
    return { ok: false, retry, limit: max };
  }
  return { ok: true, remaining: max - hits.length };
}
function allow(ip, action, now = Date.now()) {
  const seen = peek(ip, action, now);
  if (!seen.ok || !MAX[action]) return seen;
  const { key, hits } = bucket(ip, action, now);
  hits.push(now);
  buckets.set(key, hits);
  return { ok: true, remaining: MAX[action] - hits.length };
}

function reset() { buckets.clear(); }

// One database statement holds a lock for this network and action, so two servers cannot both slip under the cap.
async function allowDb(q, ip, action) {
  const max = MAX[action];
  if (!max) return { ok: true };
  const who = String(ip || 'unknown').slice(0, 80);
  const rows = await q`select ok, retry from rate_hit(${who}, ${action}, ${max})`;
  const row = rows[0] || { ok: false, retry: 60 };
  return { ok: !!row.ok, retry: Number(row.retry) || 0, limit: max };
}

module.exports = { WINDOW_MS, MAX, clientIp, peek, allow, allowDb, reset };
