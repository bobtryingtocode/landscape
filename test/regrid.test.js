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

test('a normal parcel is not treated as a sandbox failure because of words in the record', async () => {
  const noisy = JSON.parse(JSON.stringify(feature));
  noisy.properties.ll_uuid = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  noisy.properties.fields.owner = 'QUOTA EXPIRED OUTSIDE THE TRIAL';
  const fetchImpl = async () => ({ status: 200, json: async () => ({ parcels: { features: [noisy] } }) });
  const out = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'vacant' }, 5, { token: 'secret-token', fetchImpl, cache: memoryCache() });
  assert.equal(out.ok, true);
  assert.equal(out.parcels.length, 1);
  assert.equal(out.parcels[0].owner, 'QUOTA EXPIRED OUTSIDE THE TRIAL');
});

test('a home record keeps the fields the sell score reads, and a filter drops what was not asked for', async () => {
  const home = {
    type: 'Feature',
    properties: {
      ll_uuid: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      fields: {
        owner: 'ACME HOLDINGS LLC', owntype: 'Company', mail_city: 'BOSTON', mail_state2: 'MA',
        scity: 'AUSTIN', state2: 'TX', usedesc: 'SINGLE FAMILY', yearbuilt: 1990, sqft: 1800,
        parcelnumb: 'H1', parval: 300000,
      },
    },
  };
  const fetchImpl = async () => ({ status: 200, json: async () => ({ parcels: { features: [home, feature] } }) });
  const cache = memoryCache();
  const homes = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'single_family', owner_type: 'company', absentee_only: true }, 5, { token: 'secret-token', fetchImpl, cache });
  assert.equal(homes.ok, true);
  assert.equal(homes.parcels.length, 1);
  assert.equal(homes.parcels[0].is_home, true);
  assert.equal(homes.parcels[0].how_acquired, 'llc');
  assert.equal(homes.parcels[0].owner_type, 'company');
  assert.equal(homes.parcels[0].absentee, true);
  const vacant = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'vacant' }, 5, { token: 'secret-token', fetchImpl, cache: memoryCache() });
  assert.equal(vacant.parcels.length, 1);
  assert.equal(vacant.parcels[0].is_home, false);
  assert.equal(vacant.parcels[0].address.includes('MAIN'), true);
});

test('a temporary Regrid error is not remembered, and a bad token is not called coverage', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { status: 500, json: async () => ({ error: 'upstream' }) }; };
  const cache = memoryCache();
  const first = await parcels.searchArea({ state: 'TX', city: 'Austin' }, 5, { token: 'secret-token', fetchImpl, cache });
  const second = await parcels.searchArea({ state: 'TX', city: 'Austin' }, 5, { token: 'secret-token', fetchImpl, cache });
  assert.equal(first.reason, 'error');
  assert.equal(second.reason, 'error');
  assert.equal(calls, 2);
  const bad = await parcels.searchArea({ state: 'NH', city: 'Keene' }, 5, {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 403, json: async () => ({ error: 'invalid token' }) }),
    cache: memoryCache(),
  });
  assert.equal(bad.reason, 'error');
});

test('a failed pull gives the reserved trial records back', async () => {
  const settled = [];
  const out = await parcels.searchArea({ state: 'TX', city: 'Austin' }, 4, {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 500, json: async () => ({ error: 'upstream' }) }),
    cache: memoryCache(),
    claim: async (n) => ({ id: 9, allowed: n }),
    settle: async (id, records, cost) => { settled.push({ id, records, cost }); },
  });
  assert.equal(out.reason, 'error');
  assert.deepEqual(settled, [{ id: 9, records: 0, cost: 0 }]);
});

test('a vacant search asks Regrid for vacant land before the record limit', async () => {
  const url = decodeURIComponent(regrid.buildQuery({ state: 'TX', city: 'Austin', land_use: 'vacant', owner_type: 'individual' }, 20));
  assert.match(url, /fields\[lbcs_activity\]\[in\]=/);
  assert.match(url, /9500/);
  assert.doesNotMatch(url, /lbcs_ownership/);
  assert.match(url, /limit=20/);
});

test('an ordinary owner name is an individual, and a residential label counts as single-family', async () => {
  const person = JSON.parse(JSON.stringify(feature));
  person.properties.ll_uuid = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  person.properties.fields.owner = 'JANE RECORD';
  const found = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'vacant', owner_type: 'individual' }, 5, {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 200, json: async () => ({ parcels: { features: [person] } }) }),
    cache: memoryCache(),
  });
  assert.equal(found.ok, true);
  assert.equal(found.parcels.length, 1);
  assert.equal(found.parcels[0].owner_type, 'individual');
  const home = JSON.parse(JSON.stringify(feature));
  home.properties.ll_uuid = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  home.properties.fields.usedesc = 'Residential';
  home.properties.fields.yearbuilt = 1980;
  const houses = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'single_family' }, 5, {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 200, json: async () => ({ parcels: { features: [home] } }) }),
    cache: memoryCache(),
  });
  assert.equal(houses.parcels.length, 1);
});

test('a full page that does not match the filters is not stored as an empty result', async () => {
  let calls = 0;
  const home = JSON.parse(JSON.stringify(feature));
  home.properties.fields.usedesc = 'SINGLE FAMILY';
  home.properties.fields.yearbuilt = 1990;
  const fetchImpl = async () => {
    calls += 1;
    return { status: 200, json: async () => ({ parcels: { features: [home, { ...home, properties: { ...home.properties, ll_uuid: 'ffffffff-ffff-ffff-ffff-ffffffffffff' } }] } }) };
  };
  const cache = memoryCache();
  const q = { state: 'TX', city: 'Austin', land_use: 'vacant' };
  const first = await parcels.searchArea(q, 2, { token: 'secret-token', fetchImpl, cache });
  assert.equal(first.reason, 'filters');
  assert.match(first.notice, /County rolls were used instead/);
  const second = await parcels.searchArea(q, 2, { token: 'secret-token', fetchImpl, cache });
  assert.equal(second.reason, 'filters');
  assert.equal(calls, 2);
});

test('matching records from a mixed page are kept', async () => {
  const vacant = JSON.parse(JSON.stringify(feature));
  const home = JSON.parse(JSON.stringify(feature));
  home.properties.ll_uuid = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  home.properties.fields.usedesc = 'SINGLE FAMILY';
  home.properties.fields.yearbuilt = 1990;
  const out = await parcels.searchArea({ state: 'TX', city: 'Austin', land_use: 'vacant' }, 2, {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 200, json: async () => ({ parcels: { features: [vacant, home] } }) }),
    cache: memoryCache(),
  });
  assert.equal(out.ok, true);
  assert.equal(out.parcels.length, 1);
  assert.match(out.parcels[0].land_use, /VACANT/);
  assert.match(out.notice, /1 matching record/);
});

test('a lookup still counts the record when the cache write fails', async () => {
  const settled = [];
  const out = await parcels.lookupAddress('1 MAIN ST AUSTIN TX', {
    token: 'secret-token',
    fetchImpl: async () => ({ status: 200, json: async () => ({ parcels: { features: [feature] } }) }),
    cache: { async get() { return null; }, async put() { throw new Error('cache down'); } },
    claim: async () => ({ id: 4, allowed: 1 }),
    settle: async (id, records, cost) => { settled.push({ id, records, cost }); },
  });
  assert.equal(out.ok, true);
  assert.equal(out.parcel.owner, 'RECORD OWNER');
  assert.deepEqual(settled, [{ id: 4, records: 1, cost: 0 }]);
});

test('a query that fails before Regrid answers gives the reservation back', async () => {
  const settled = [];
  const out = await parcels.searchArea({ state: 'T', city: 'Austin', land_use: 'vacant' }, 4, {
    token: 'secret-token',
    fetchImpl: async () => { throw new Error('should not be called'); },
    cache: memoryCache(),
    claim: async (n) => ({ id: 3, allowed: n }),
    settle: async (id, records, cost) => { settled.push({ id, records, cost }); },
  });
  assert.equal(out.reason, 'error');
  assert.deepEqual(settled, [{ id: 3, records: 0, cost: 0 }]);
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
