const test = require('node:test');
const assert = require('node:assert/strict');

for (const k of ['SUPABASE_DB_URL', 'POSTGRES_URL', 'DATABASE_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED']) delete process.env[k];

const rate = require('../api/rate-limit');
const api = require('../api/landscape');

function call(body, ip) {
  return new Promise(resolve => {
    const res = {
      headers: {}, code: 200,
      setHeader(k, v) { this.headers[k] = v; },
      status(c) { this.code = c; return this; },
      json(j) { resolve({ status: this.code, body: j, headers: this.headers }); },
      end() { resolve({ status: this.code, body: null, headers: this.headers }); },
    };
    api({ method: 'POST', headers: { origin: 'https://app.test', 'x-real-ip': ip }, body }, res);
  });
}

test('a network can read listing pages until the cap, then it is told to wait', async () => {
  rate.reset();
  const ip = '198.51.100.8';
  for (let i = 0; i < rate.MAX.listings; i++) {
    const r = await call({ action: 'listings', url: 'http://169.254.169.254/latest/' }, ip);
    assert.equal(r.status, 400, 'attempt ' + i);
  }
  const blocked = await call({ action: 'listings', url: 'https://example.com/listings' }, ip);
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /Too many/);
  assert.ok(Number(blocked.headers['Retry-After']) >= 1);
});

test('a town of assessor cards fits in the lookup limit', () => {
  assert.ok(rate.MAX.lookup >= 150);
  assert.equal(rate.MAX.lookup, rate.MAX.parcel);
});

test('looking at the memory cap does not use up a request', () => {
  rate.reset();
  const now = 1_700_000_000_000;
  for (let i = 0; i < 5; i++) assert.equal(rate.peek('203.0.113.20', 'listings', now).ok, true);
  assert.equal(rate.allow('203.0.113.20', 'listings', now).remaining, rate.MAX.listings - 1);
});

test('one action does not use up another, and the address comes from x-real-ip', () => {
  rate.reset();
  const now = 1_700_000_000_000;
  for (let i = 0; i < rate.MAX.street; i++) assert.equal(rate.allow('203.0.113.9', 'street', now).ok, true);
  assert.equal(rate.allow('203.0.113.9', 'street', now).ok, false);
  assert.equal(rate.allow('203.0.113.9', 'parcel', now).ok, true);
  assert.equal(rate.allow('203.0.113.10', 'street', now).ok, true);
  const req = { headers: { 'x-real-ip': '203.0.113.50', 'x-forwarded-for': '1.1.1.1' } };
  assert.equal(rate.clientIp(req), '203.0.113.50');
});
