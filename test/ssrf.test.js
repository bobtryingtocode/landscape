// Listing fetches must not be an open proxy. No database required.
const test = require('node:test');
const assert = require('node:assert/strict');

for (const k of ['SUPABASE_DB_URL', 'POSTGRES_URL', 'DATABASE_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED']) delete process.env[k];

const L = require('../api/_lib');
const api = require('../api/landscape');

function call(body) {
  return new Promise(resolve => {
    const res = {
      headers: {}, code: 200,
      setHeader() {},
      status(c) { this.code = c; return this; },
      json(j) { resolve({ status: this.code, body: j }); },
      end() { resolve({ status: this.code, body: null }); },
    };
    api({ method: 'POST', headers: { origin: 'https://app.test' }, body }, res);
  });
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('listing fetch rejects link-local, loopback, and non-http URLs', async () => {
  for (const url of [
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1/',
    'http://localhost/admin',
    'http://10.0.0.5/secret',
    'http://192.168.1.1/',
    'http://[::1]/',
    'file:///etc/passwd',
  ]) {
    await assert.rejects(() => L.fetchPublicPage(url, { lookup: publicLookup, fetchImpl: async () => { throw new Error('should not fetch ' + url); } }), /not a public|public http/i);
  }
});

test('listing fetch rejects a hostname that resolves to a private address', async () => {
  let fetched = 0;
  await assert.rejects(() => L.fetchPublicPage('https://evil.example/listings', {
    lookup: async () => [{ address: '10.1.2.3', family: 4 }],
    fetchImpl: async () => { fetched += 1; throw new Error('should not fetch'); },
  }), /not a public/i);
  assert.equal(fetched, 0);
});

test('listing fetch does not follow a redirect onto a private address', async () => {
  let calls = 0;
  await assert.rejects(() => L.fetchPublicPage('https://listings.example/page', {
    lookup: publicLookup,
    fetchImpl: async () => {
      calls += 1;
      return {
        status: 302,
        ok: false,
        headers: { get: k => (String(k).toLowerCase() === 'location' ? 'http://169.254.169.254/latest/' : null) },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    },
  }), /not a public/i);
  assert.equal(calls, 1);
});

test('the connection uses the address that was already checked', async () => {
  let pinned;
  const page = await L.fetchPublicPage('https://listings.example/page', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async (url, opts) => {
      pinned = opts.lookup;
      return { status: 200, ok: true, headers: { get: () => null }, arrayBuffer: async () => Buffer.from('<html>ok</html>') };
    },
  });
  assert.match(page.html, /ok/);
  const resolved = await new Promise((resolve, reject) => pinned('later-answer.example', { all: true }, (err, addrs) => err ? reject(err) : resolve(addrs)));
  assert.equal(resolved[0].address, '93.184.216.34');
});

test('a listings body that never ends is cut off', async () => {
  await assert.rejects(() => L.fetchPublicPage('https://listings.example/slow', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    timeoutMs: 40,
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      headers: { get: () => null },
      body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) },
    }),
  }), /too long/i);
});

test('an IP literal is not sent as a TLS server name, and IPv6 brackets are removed', () => {
  const v6 = L.listingConnect(new URL('https://[2001:db8::1]/page'));
  assert.equal(v6.hostname, '2001:db8::1');
  assert.equal(v6.servername, undefined);
  const v4 = L.listingConnect(new URL('https://93.184.216.34/page'));
  assert.equal(v4.hostname, '93.184.216.34');
  assert.equal(v4.servername, undefined);
  const name = L.listingConnect(new URL('https://listings.example/page'));
  assert.equal(name.hostname, 'listings.example');
  assert.equal(name.servername, 'listings.example');
});

test('the real request connects to the pinned address', async () => {
  const http = require('node:http');
  const server = http.createServer((req, res) => res.end('pinned-ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const page = await L.pinnedGet(new URL(`http://listings.example:${port}/page`), { address: '127.0.0.1', family: 4 }, { timeoutMs: 2000 });
    assert.equal(page.status, 200);
    assert.equal(Buffer.from(await page.arrayBuffer()).toString(), 'pinned-ok');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('the listings action refuses a metadata address instead of fetching it', async () => {
  const r = await call({ action: 'listings', url: 'http://169.254.169.254/latest/meta-data/' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /not a public|public http/i);
});
