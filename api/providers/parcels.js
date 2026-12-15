// Nationwide records: Regrid first, county rolls (Apify) when Regrid is off,
// over its spend cap, or returns no coverage. Tests pass fetchImpl and cache.
const regrid = require('./regrid');

const today = () => new Date().toISOString().slice(0, 10);

function dbCache(q) {
  return {
    async get(id) {
      const rows = await q`select payload from parcel_cache where parcel_id = ${id} limit 1`;
      return rows[0] ? rows[0].payload : null;
    },
    async put(parcel) {
      const payload = JSON.stringify(parcel);
      await q`insert into parcel_cache (parcel_id, address_key, source, pulled_at, source_as_of, payload)
        values (${parcel.parcel_id}, ${parcel.address_key || ''}, ${parcel.source || 'regrid'}, ${parcel.pulled_at}::date, ${parcel.source_as_of || null}, ${payload}::jsonb)
        on conflict (parcel_id) do update set address_key = excluded.address_key, pulled_at = excluded.pulled_at, source_as_of = excluded.source_as_of, payload = excluded.payload`;
    },
  };
}

async function loadCached(cache, ids) {
  const out = [];
  for (const id of ids) {
    const row = await cache.get(id);
    if (!row) return null;
    out.push(row);
  }
  return out;
}

async function storeAll(cache, parcels) {
  for (const p of parcels) await cache.put(p);
}

function matches(p, q) {
  const minv = parseInt(q.min_value, 10) || 0;
  const maxv = parseInt(q.max_value, 10) || 0;
  if (minv && (p.assessed_total || 0) < minv) return false;
  if (maxv && (p.assessed_total || 0) > maxv) return false;
  if (q.land_use === 'vacant') {
    const use = p.land_use || '';
    const vacant = /vacant|land|lot|acre|agric|farm|forest|timber|pasture/i.test(use) || ((p.assessed_improvements || 0) === 0 && !p.year_built);
    if (use && !vacant) return false;
  }
  return true;
}

function toPublic(p) {
  return {
    address: p.address || '', town: p.town || '', state: p.state || '', zip: p.zip || '', county: p.county || '',
    owner: p.owner || '', owner_mail: p.owner_mail || '',
    acres: p.acres, assessed_total: p.assessed_total, assessed_land: p.assessed_land, assessed_improvements: p.assessed_improvements,
    land_use: p.land_use || '', year_built: p.year_built, sqft: p.sqft, year_acquired: p.year_acquired, price_paid: p.price_paid,
    parcel_number: p.parcel_number || p.parcel_id || '',
    source: p.source_url || '', source_name: p.source_name || 'Regrid', pulled_at: p.pulled_at || null, source_as_of: p.source_as_of || null,
    provenance: p.provenance || {}, attribution: p.attribution || 'Parcel data © Regrid',
    lat: p.lat, lon: p.lon,
  };
}

// Returns { ok, parcels, fetched, cost, notice } or { fallback, reason }.
async function searchArea(q, limit, { token, fetchImpl, cache, monthSpend }) {
  if (!token) return { fallback: true, reason: 'unset' };
  const budget = regrid.monthlyBudget();
  const costEach = regrid.unitCost();
  const estimate = limit * costEach;
  if (!(budget > 0) || (monthSpend || 0) + estimate > budget) return { fallback: true, reason: 'cap' };
  const key = regrid.queryKey(q, limit);
  const cachedIds = cache ? await cache.get(key) : null;
  if (cachedIds && Array.isArray(cachedIds.ids)) {
    const rows = await loadCached(cache, cachedIds.ids);
    if (rows) return { ok: true, parcels: rows.map(toPublic), fetched: 0, cost: 0, cached: true, notice: 'Regrid records already stored. Nothing was fetched again.' };
  }
  let response;
  try {
    response = await regrid.request(regrid.buildQuery(q, limit), { token, fetchImpl });
  } catch (e) {
    return { fallback: true, reason: 'error', detail: e && e.name === 'AbortError' ? 'Regrid took too long.' : 'Regrid did not answer.' };
  }
  if (!response || response.status >= 400 || regrid.coverageMiss(response.status, response.body) || !regrid.featuresOf(response.body).length) {
    return { fallback: true, reason: 'coverage' };
  }
  const pulled = today();
  const fetchedRows = regrid.featuresOf(response.body).map(f => regrid.mapFeature(f, pulled)).filter(Boolean);
  const parcels = fetchedRows.filter(p => matches(p, q)).slice(0, limit);
  if (!fetchedRows.length) return { fallback: true, reason: 'coverage' };
  for (const p of fetchedRows) p.address_key = regrid.addressKey(p.address, p.town, p.state);
  if (cache) {
    await storeAll(cache, fetchedRows);
    if (parcels.length) await cache.put({ parcel_id: key, address_key: '', source: 'regrid', pulled_at: pulled, ids: parcels.map(p => p.parcel_id) });
  }
  const fetched = fetchedRows.length;
  const notice = parcels.length ? null : 'Regrid returned parcels, and none matched those filters.';
  return { ok: true, parcels: parcels.map(toPublic), fetched, cost: Math.round(fetched * costEach * 10000) / 10000, cached: false, notice };
}

async function lookupAddress(address, { token, fetchImpl, cache, monthSpend }) {
  if (!token) return { fallback: true, reason: 'unset' };
  const key = 'addr:' + regrid.addressKey(address, '', '');
  if (cache) {
    const hit = await cache.get(key);
    if (hit && hit.parcel) return { ok: true, parcel: toPublic(hit.parcel), fetched: 0, cost: 0, cached: true };
  }
  const budget = regrid.monthlyBudget();
  const costEach = regrid.unitCost();
  if (!(budget > 0) || (monthSpend || 0) + costEach > budget) return { fallback: true, reason: 'cap' };
  let response;
  try {
    response = await regrid.request(regrid.buildAddress(address), { token, fetchImpl });
  } catch (_) {
    return { fallback: true, reason: 'error' };
  }
  if (!response || response.status >= 400 || !regrid.featuresOf(response.body).length) return { fallback: true, reason: 'coverage' };
  const parcel = regrid.mapFeature(regrid.featuresOf(response.body)[0], today());
  if (!parcel) return { fallback: true, reason: 'coverage' };
  parcel.address_key = key;
  if (cache) {
    await cache.put(parcel);
    await cache.put({ parcel_id: key, source: 'regrid', pulled_at: parcel.pulled_at, payload: { parcel }, parcel });
  }
  return { ok: true, parcel: toPublic(parcel), fetched: 1, cost: costEach, cached: false };
}

module.exports = { searchArea, lookupAddress, dbCache, toPublic };
