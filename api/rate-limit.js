// Per-network limits for the public assessor and listings actions.
// Memory applies on every instance. When Postgres is connected, the same limits
// are also counted there so a new instance does not reset the window.
const WINDOW_MS = 10 * 60 * 1000;
const MAX = { street: 30, parcel: 180, lookup: 40, listings: 15 };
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

function allow(ip, action, now = Date.now()) {
  const max = MAX[action];
  if (!max) return { ok: true };
  const key = String(ip || 'unknown') + '|' + action;
  const cutoff = now - WINDOW_MS;
  const hits = (buckets.get(key) || []).filter(t => t > cutoff);
  if (hits.length >= max) {
    const retry = Math.max(1, Math.ceil((hits[0] + WINDOW_MS - now) / 1000));
    return { ok: false, retry, limit: max };
  }
  hits.push(now);
  buckets.set(key, hits);
  return { ok: true, remaining: max - hits.length };
}

function reset() { buckets.clear(); }

// q is the tagged Postgres helper. Counts hits in the last 10 minutes for this ip and action.
async function allowDb(q, ip, action, now = Date.now()) {
  const max = MAX[action];
  if (!max) return { ok: true };
  const who = String(ip || 'unknown').slice(0, 80);
  const since = new Date(now - WINDOW_MS).toISOString();
  await q`delete from rate_hits where ip = ${who} and created_at < now() - interval '1 day'`;
  const rows = await q`select count(*)::int as n from rate_hits where ip = ${who} and action = ${action} and created_at > ${since}::timestamptz`;
  const n = rows[0] ? rows[0].n : 0;
  if (n >= max) {
    const oldest = await q`select created_at from rate_hits where ip = ${who} and action = ${action} and created_at > ${since}::timestamptz order by created_at asc limit 1`;
    const at = oldest[0] ? new Date(oldest[0].created_at).getTime() : now;
    const retry = Math.max(1, Math.ceil((at + WINDOW_MS - now) / 1000));
    return { ok: false, retry, limit: max };
  }
  await q`insert into rate_hits (ip, action) values (${who}, ${action})`;
  return { ok: true, remaining: max - n - 1 };
}

module.exports = { WINDOW_MS, MAX, clientIp, allow, allowDb, reset };
