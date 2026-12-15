// Nationwide records: Regrid first. County rolls when Regrid is off, the trial
// record cap is used up, the county is outside the sandbox, or Regrid errors.
// A dollar cap applies only when REGRID_MONTHLY_BUDGET_USD is set. Tests pass fetchImpl and cache.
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
  if (!ids || !ids.length) return [];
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

const USE_RE = {
  vacant: /vacant|land|lot|acre|agric|farm|forest|timber|pasture/i,
  farm_forest: /agricultur|farm|forest|timber|pasture|grazing|rural/i,
  single_family: /single family|single-family|sfr|one family|residential/i,
  residential: /residential|single family|condo|multi|duplex|townho/i,
  commercial: /commercial|retail|office|industrial|warehouse/i,
};

function matches(p, q) {
  const minv = parseInt(q.min_value, 10) || 0;
  const maxv = parseInt(q.max_value, 10) || 0;
  if (minv && (p.assessed_total || 0) < minv) return false;
  if (maxv && (p.assessed_total || 0) > maxv) return false;
  const use = q.land_use || '';
  if (use && use !== 'any') {
    const text = p.land_use || '';
    const re = USE_RE[use];
    if (use === 'vacant') {
      const vacant = (re && re.test(text)) || ((p.assessed_improvements || 0) === 0 && !p.year_built && !p.sqft);
      if (!vacant) return false;
    } else if (!re || !re.test(text)) return false;
  }
  if (q.absentee_only && p.absentee !== true) return false;
  if (q.owner_type && q.owner_type !== 'any' && p.owner_type !== q.owner_type) return false;
  return true;
}

function toPublic(p) {
  return {
    address: p.address || '', town: p.town || '', state: p.state || '', zip: p.zip || '', county: p.county || '',
    owner: p.owner || '', owner_mail: p.owner_mail || '', owner_type: p.owner_type || '',
    absentee: typeof p.absentee === 'boolean' ? p.absentee : null, is_home: !!p.is_home, how_acquired: p.how_acquired || '',
    acres: p.acres, assessed_total: p.assessed_total, assessed_land: p.assessed_land, assessed_improvements: p.assessed_improvements,
    land_use: p.land_use || '', year_built: p.year_built, sqft: p.sqft, year_acquired: p.year_acquired, price_paid: p.price_paid,
    parcel_number: p.parcel_number || p.parcel_id || '',
    source: p.source_url || '', source_name: p.source_name || 'Regrid', pulled_at: p.pulled_at || null, source_as_of: p.source_as_of || null,
    provenance: p.provenance || {}, attribution: p.attribution || 'Parcel data © Regrid',
    lat: p.lat, lon: p.lon,
  };
}

function trialMissId(token) {
  return 'miss:regrid-trial:' + regrid.trialTag(token);
}

async function rememberMiss(cache, id, reason) {
  if (!cache || reason === 'error') return;
  await cache.put({ parcel_id: id, address_key: '', source: 'regrid', pulled_at: today(), reason });
}

async function takeSlot(claim, ask) {
  if (!claim) return { id: null, allowed: ask };
  const slot = await claim(ask);
  const allowed = slot && slot.allowed > 0 ? slot.allowed : 0;
  return { id: slot && slot.id || null, allowed };
}

async function release(settle, slot, records, cost) {
  if (!slot || !slot.id || !settle || slot.closed) return;
  await settle(slot.id, records, cost || 0);
  slot.closed = true;
}

function missKey(token, key) {
  return 'miss:' + regrid.trialTag(token) + ':' + key;
}

// Returns { ok, parcels, fetched, cost, notice } or { fallback, reason }.
async function searchArea(q, limit, opts) {
  const { token, fetchImpl, cache, monthSpend, recordsUsed = 0, recordLimit = regrid.recordLimit(), claim, settle } = opts || {};
  if (!token) return { fallback: true, reason: 'unset' };
  const key = regrid.queryKey(q, limit);
  if (cache) {
    const trial = await cache.get(trialMissId(token));
    if (trial && (trial.reason === 'quota' || trial.reason === 'expired')) return { fallback: true, reason: trial.reason, cached: true, notice: regrid.fallbackNotice(trial.reason) };
    const miss = await cache.get(missKey(token, key));
    if (miss && miss.reason && miss.reason !== 'error') return { fallback: true, reason: miss.reason, cached: true, notice: regrid.fallbackNotice(miss.reason) };
    const cachedIds = await cache.get(key);
    if (cachedIds && Array.isArray(cachedIds.ids)) {
      const rows = await loadCached(cache, cachedIds.ids);
      if (rows) {
        const notice = rows.length
          ? 'Regrid records already stored. Nothing was fetched again. Source: Regrid.'
          : 'Regrid records already stored. Nothing was fetched again. None matched those filters.';
        return { ok: true, parcels: rows.map(toPublic), fetched: 0, cost: 0, cached: true, notice };
      }
    }
  }
  let ask = limit;
  let remaining = limit;
  if (!claim) {
    remaining = Math.max(0, recordLimit - (recordsUsed || 0));
    if (remaining <= 0) return { fallback: true, reason: 'quota', notice: regrid.fallbackNotice('quota') };
    ask = Math.min(limit, remaining);
  }
  const budget = regrid.monthlyBudget();
  const costEach = regrid.unitCost();
  if (budget > 0 && (monthSpend || 0) + ask * costEach > budget) return { fallback: true, reason: 'cap', notice: regrid.fallbackNotice('cap') };
  const slot = await takeSlot(claim, ask);
  if (slot.allowed <= 0) return { fallback: true, reason: 'quota', notice: regrid.fallbackNotice('quota') };
  ask = slot.allowed;
  if (!claim) remaining = Math.max(remaining, ask);
  const filtered = !!((q.land_use && q.land_use !== 'any') || (q.owner_type && q.owner_type !== 'any') || q.absentee_only || q.min_value || q.max_value);
  try {
    let response;
    try {
      response = await regrid.request(regrid.buildQuery(q, ask), { token, fetchImpl });
    } catch (e) {
      await release(settle, slot, 0, 0);
      return { fallback: true, reason: 'error', notice: e && e.name === 'AbortError' ? 'Regrid took too long. County rolls were used instead.' : regrid.fallbackNotice('error') };
    }
    const why = regrid.fallbackReason(response.status, response.body);
    const features = regrid.featuresOf(response.body);
    if (why || !features.length) {
      const reason = why || (filtered ? 'filters' : 'coverage');
      await release(settle, slot, 0, 0);
      if (reason === 'quota' || reason === 'expired') await rememberMiss(cache, trialMissId(token), reason);
      else if (reason !== 'error') await rememberMiss(cache, missKey(token, key), reason);
      return { fallback: true, reason, notice: regrid.fallbackNotice(reason) };
    }
    const pulled = today();
    const fetchedRows = features.map(f => regrid.mapFeature(f, pulled)).filter(Boolean);
    const parcels = fetchedRows.filter(p => matches(p, q)).slice(0, limit);
    const fetched = fetchedRows.length;
    const cost = Math.round(fetched * costEach * 10000) / 10000;
    if (!fetchedRows.length) {
      await release(settle, slot, 0, 0);
      return { fallback: true, reason: 'coverage' };
    }
    // A full page with no local matches is not "nothing in this area." County
    // rolls can still apply the filters. Matches that did come back are kept.
    const dropped = parcels.length < fetchedRows.length;
    if (filtered && dropped && fetched >= ask && parcels.length === 0) {
      await release(settle, slot, fetched, cost);
      if (cache) await storeAll(cache, fetchedRows).catch(() => {});
      return { fallback: true, reason: 'filters', notice: regrid.fallbackNotice('filters') };
    }
    for (const p of fetchedRows) p.address_key = regrid.addressKey(p.address, p.town, p.state);
    await release(settle, slot, fetched, cost);
    if (cache) {
      await storeAll(cache, fetchedRows);
      await cache.put({ parcel_id: key, address_key: '', source: 'regrid', pulled_at: pulled, ids: parcels.map(p => p.parcel_id) });
    }
    const left = claim ? ask : remaining;
    const short = ask < limit ? `The Regrid trial has ${left} records left, so this search asked for ${ask}.` : null;
    const partial = filtered && dropped && fetched >= ask && parcels.length < limit
      ? `Regrid returned ${parcels.length} matching record${parcels.length === 1 ? '' : 's'} from that page.`
      : null;
    const notice = [partial, parcels.length ? short : 'Regrid returned parcels, and none matched those filters.'].filter(Boolean).join(' ') || null;
    return { ok: true, parcels: parcels.map(toPublic), fetched, cost, cached: false, notice, usageId: slot.id };
  } finally {
    if (!slot.closed) await release(settle, slot, 0, 0).catch(() => {});
  }
}

async function lookupAddress(address, opts) {
  const { token, fetchImpl, cache, monthSpend, recordsUsed = 0, recordLimit = regrid.recordLimit(), claim, settle } = opts || {};
  if (!token) return { fallback: true, reason: 'unset' };
  const key = 'addr:' + regrid.addressKey(address, '', '');
  if (cache) {
    const trial = await cache.get(trialMissId(token));
    if (trial && (trial.reason === 'quota' || trial.reason === 'expired')) return { fallback: true, reason: trial.reason, cached: true, notice: regrid.fallbackNotice(trial.reason) };
    const hit = await cache.get(key);
    if (hit && hit.parcel) return { ok: true, parcel: toPublic(hit.parcel), fetched: 0, cost: 0, cached: true };
    const tagged = await cache.get(missKey(token, key));
    if (tagged && tagged.reason && tagged.reason !== 'error') return { fallback: true, reason: tagged.reason, cached: true, notice: regrid.fallbackNotice(tagged.reason) };
  }
  if (!claim && (recordsUsed || 0) >= recordLimit) return { fallback: true, reason: 'quota', notice: regrid.fallbackNotice('quota') };
  const budget = regrid.monthlyBudget();
  const costEach = regrid.unitCost();
  if (budget > 0 && (monthSpend || 0) + costEach > budget) return { fallback: true, reason: 'cap', notice: regrid.fallbackNotice('cap') };
  const slot = await takeSlot(claim, 1);
  if (slot.allowed <= 0) return { fallback: true, reason: 'quota', notice: regrid.fallbackNotice('quota') };
  try {
    let response;
    try {
      response = await regrid.request(regrid.buildAddress(address), { token, fetchImpl });
    } catch (_) {
      await release(settle, slot, 0, 0);
      return { fallback: true, reason: 'error', notice: regrid.fallbackNotice('error') };
    }
    const why = regrid.fallbackReason(response.status, response.body);
    if (why || !regrid.featuresOf(response.body).length) {
      const reason = why || 'coverage';
      await release(settle, slot, 0, 0);
      if (reason === 'quota' || reason === 'expired') await rememberMiss(cache, trialMissId(token), reason);
      else if (reason !== 'error') await rememberMiss(cache, missKey(token, key), reason);
      return { fallback: true, reason, notice: regrid.fallbackNotice(reason) };
    }
    const parcel = regrid.mapFeature(regrid.featuresOf(response.body)[0], today());
    if (!parcel) {
      await release(settle, slot, 0, 0);
      return { fallback: true, reason: 'coverage' };
    }
    parcel.address_key = key;
    await release(settle, slot, 1, costEach);
    if (cache) {
      try {
        await cache.put(parcel);
        await cache.put({ parcel_id: key, source: 'regrid', pulled_at: parcel.pulled_at, payload: { parcel }, parcel });
      } catch (_) { /* the record was already counted */ }
    }
    return { ok: true, parcel: toPublic(parcel), fetched: 1, cost: costEach, cached: false, usageId: slot.id };
  } finally {
    if (!slot.closed) await release(settle, slot, 0, 0).catch(() => {});
  }
}

module.exports = { searchArea, lookupAddress, dbCache, toPublic };
