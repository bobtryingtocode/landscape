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
