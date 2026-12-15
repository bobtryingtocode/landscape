const test = require('node:test');
const assert = require('node:assert/strict');
const regrid = require('../api/providers/regrid');
const parcels = require('../api/providers/parcels');

function memoryCache() {
  const rows = new Map();
  return {
    async get(id) { return rows.get(id) || null; },
    async put(row) { rows.set(row.parcel_id, row); },
  };
}

const feature = {
  type: 'Feature',
  properties: {
    ll_uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    fields: {
      owner: 'RECORD OWNER', saddno: '1', saddstr: 'MAIN', saddsttyp: 'ST',
      scity: 'AUSTIN', state2: 'TX', parcelnumb: 'P9', parval: 10, usedesc: 'VACANT',
      ll_last_refresh: '2025-01-02',
    },
  },
};

test('Regrid stays off when no key is configured, and a capped account does not call the network', async () => {
  const calls = [];
  const fetchImpl = async () => { calls.push(1); return { status: 200, json: async () => ({}) }; };
  delete process.env.REGRID_API_KEY;
  delete process.env.REGRID_MONTHLY_BUDGET_USD;
  assert.equal(regrid.regridConfigured(), false);
  assert.match(regrid.statusLabel(), /unavailable/);
  const off = await parcels.searchArea({ state: 'TX', city: 'Austin' }, 5, { token: '', fetchImpl, cache: memoryCache(), monthSpend: 0 });
  assert.equal(off.fallback, true);
  assert.equal(off.reason, 'unset');
  process.env.REGRID_MONTHLY_BUDGET_USD = '1';
  process.env.REGRID_USD_PER_RECORD = '0.50';
  const capped = await parcels.searchArea({ state: 'TX', city: 'Austin' }, 5, { token: 'k', fetchImpl, cache: memoryCache(), monthSpend: 0.8 });
  assert.equal(capped.reason, 'cap');
  assert.equal(calls.length, 0);
  delete process.env.REGRID_MONTHLY_BUDGET_USD;
  delete process.env.REGRID_USD_PER_RECORD;
});

test('a repeated Regrid filter reads the stored parcels and does not call Regrid again', async () => {
  process.env.REGRID_MONTHLY_BUDGET_USD = '10';
  process.env.REGRID_USD_PER_RECORD = '0.02';
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    assert.equal(String(url).includes('token=secret-token'), true);
    assert.equal(String(url).includes('return_geometry=false'), true);
    return { status: 200, json: async () => ({ parcels: { features: [feature] } }) };
  };
  const cache = memoryCache();
  const q = { state: 'TX', city: 'Austin', land_use: 'vacant' };
  const first = await parcels.searchArea(q, 5, { token: 'secret-token', fetchImpl, cache, monthSpend: 0 });
  assert.equal(first.ok, true);
  assert.equal(first.parcels[0].source_name, 'Regrid');
  assert.equal(first.parcels[0].provenance.assessed_total.source, 'Regrid');
  assert.equal(first.parcels[0].provenance.assessed_total.pulled_at, first.parcels[0].pulled_at);
  assert.equal(first.fetched, 1);
  assert.equal(first.cost, 0.02);
  const second = await parcels.searchArea(q, 5, { token: 'secret-token', fetchImpl, cache, monthSpend: 0 });
  assert.equal(second.cached, true);
  assert.equal(second.cost, 0);
  assert.equal(calls, 1);
  delete process.env.REGRID_MONTHLY_BUDGET_USD;
  delete process.env.REGRID_USD_PER_RECORD;
});

test('a county outside the sandbox is remembered and is not asked again', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { status: 403, json: async () => ({ error: 'county not covered by this token' }) };
  };
  const cache = memoryCache();
  const q = { state: 'NH', city: 'Keene' };
  const first = await parcels.searchArea(q, 5, { token: 'secret-token', fetchImpl, cache, recordsUsed: 0, recordLimit: 2000 });
  assert.equal(first.reason, 'coverage');
  assert.match(first.notice, /not covered by the Regrid sandbox/);
  assert.equal(first.parcels, undefined);
  const second = await parcels.searchArea(q, 5, { token: 'secret-token', fetchImpl, cache, recordsUsed: 0, recordLimit: 2000 });
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});

test('an expired trial and a full record cap fall back before another paid call', async () => {
  const expired = await parcels.searchArea({ state: 'TX' }, 1, {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 401, json: async () => ({ message: 'token expired' }) }),
    cache: memoryCache(),
    recordLimit: 2000,
  });
  assert.equal(expired.reason, 'expired');
  assert.match(expired.notice, /expired/);
  assert.doesNotMatch(expired.notice, /secret-token/);
  let calls = 0;
  const full = await parcels.searchArea({ state: 'TX', city: 'Austin' }, 20, {
    token: 'secret-token',
    fetchImpl: async () => { calls += 1; return { status: 200, json: async () => ({ parcels: { features: [] } }) }; },
    cache: memoryCache(),
    recordsUsed: 2000,
    recordLimit: 2000,
  });
  assert.equal(full.reason, 'quota');
  assert.match(full.notice, /record limit/);
  assert.equal(calls, 0);
});

test('a search asks only for the records still left in the trial', async () => {
  let asked = '';
  const fetchImpl = async (url) => {
    asked = String(url);
    return { status: 200, json: async () => ({ parcels: { features: [feature] } }) };
  };
  const out = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'vacant' }, 20, {
    token: 'secret-token', fetchImpl, cache: memoryCache(), recordsUsed: 1995, recordLimit: 2000,
  });
  assert.equal(out.ok, true);
  assert.match(asked, /limit=5/);
  assert.doesNotMatch(out.notice || '', /secret-token/);
  assert.match(out.notice, /5/);
});

test('a Regrid error is a fallback, not a made-up parcel', async () => {
  process.env.REGRID_MONTHLY_BUDGET_USD = '10';
  process.env.REGRID_USD_PER_RECORD = '0.02';
  const fetchImpl = async () => ({ status: 403, json: async () => ({ error: 'trial county' }) });
  const out = await parcels.searchArea({ state: 'TX' }, 5, { token: 'k', fetchImpl, cache: memoryCache(), monthSpend: 0 });
  assert.equal(out.fallback, true);
  assert.equal(out.reason, 'coverage');
  assert.equal(out.parcels, undefined);
  delete process.env.REGRID_MONTHLY_BUDGET_USD;
  delete process.env.REGRID_USD_PER_RECORD;
});
