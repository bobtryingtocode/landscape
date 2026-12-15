// Regrid parcel API (https://app.regrid.com/api/v2). The token stays on the server.
// Geometry is not requested: the license allows maps of boundaries, and this app
// shows owner and assessment fields to the signed-in account that ran the search.
const BASE = 'https://app.regrid.com/api/v2';

function regridConfigured() {
  return !!(process.env.REGRID_API_KEY || '').trim();
}

function unitCost() {
  const n = Number((process.env.REGRID_USD_PER_RECORD || '').trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function monthlyBudget() {
  const n = Number((process.env.REGRID_MONTHLY_BUDGET_USD || '').trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function recordLimit() {
  const raw = (process.env.REGRID_RECORD_LIMIT || '').trim();
  const n = raw === '' ? 2000 : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 2000;
}

function statusLabel() {
  if (!regridConfigured()) return 'Regrid is unavailable until REGRID_API_KEY is set. County rolls are used instead.';
  return `Regrid sandbox is on for a limited set of counties, up to ${recordLimit()} records. A county outside that sandbox, or a used-up or expired trial, uses county rolls.`;
}

function fallbackNotice(reason) {
  if (reason === 'coverage') return 'This county is not covered by the Regrid sandbox. County rolls were used instead.';
  if (reason === 'quota') return 'The Regrid trial record limit is reached. County rolls were used instead.';
  if (reason === 'expired') return 'The Regrid trial has expired. County rolls were used instead.';
  if (reason === 'cap') return 'The Regrid spend cap is reached. County rolls were used instead.';
  if (reason === 'error') return 'Regrid did not answer. County rolls were used instead.';
  return null;
}

function fallbackReason(status, body) {
  const text = JSON.stringify(body || '').toLowerCase();
  if (/expir/.test(text)) return 'expired';
  if (/quota|too many|rate limit|record limit|usage limit|payment required/.test(text) || status === 402 || status === 429) return 'quota';
  if (/not covered|not available|outside|sandbox|trial|forbidden|no access|unsupported/.test(text) || status === 401 || status === 403 || status === 404) return 'coverage';
  if (status >= 400) return 'error';
  if (body && (body.error || body.message) && !featuresOf(body).length) return 'coverage';
  return null;
}

function addressKey(address, town, state) {
  return [address, town, state].map(s => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join('|');
}

function queryKey(q, limit) {
  const body = {
    state: String(q.state || '').trim().toUpperCase(),
    county: String(q.county || '').trim().toLowerCase(),
    city: String(q.city || '').trim().toLowerCase(),
    zip: String(q.zip || '').trim(),
    land_use: q.land_use || '',
    absentee: !!q.absentee_only,
    owner_type: q.owner_type || '',
    min_value: q.min_value || '',
    max_value: q.max_value || '',
    limit,
  };
  return 'q:' + require('crypto').createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 32);
}

function buildQuery(q, limit) {
  const st = String(q.state || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(st)) {
    const err = new Error('Enter a two-letter state (for example FL or MA).');
    err.status = 400;
    throw err;
  }
  const params = new URLSearchParams();
  params.set('fields[state2][eq]', st);
  if (q.zip) params.set('fields[szip][eq]', String(q.zip).trim());
  else if (q.city) params.set('fields[scity][ilike]', String(q.city).trim());
  else if (q.county) params.set('fields[county][ilike]', String(q.county).trim().replace(/\s+county$/i, ''));
  params.set('limit', String(limit));
  params.set('return_geometry', 'false');
  params.set('return_count', 'true');
  return `${BASE}/parcels/query?${params.toString()}`;
}

function buildAddress(address) {
  const params = new URLSearchParams();
  params.set('query', address);
  params.set('limit', '1');
  params.set('return_geometry', 'false');
  return `${BASE}/parcels/address?${params.toString()}`;
}

function featuresOf(body) {
  if (!body) return [];
  if (body.parcels && body.parcels.features) return body.parcels.features;
  if (body.features) return body.features;
  return [];
}

function coverageMiss(status, body) {
  return !!fallbackReason(status, body);
}

function field(value, source, pulledAt) {
  return { value: value == null || value === '' ? null : value, source, pulled_at: pulledAt };
}

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function mapFeature(feature, pulledAt) {
  const props = (feature && feature.properties) || {};
  const f = props.fields || {};
  const id = props.ll_uuid || f.ll_uuid || f.parcelnumb || '';
  if (!id) return null;
  const street = [f.saddno, f.saddstr, f.saddsttyp].filter(Boolean).join(' ');
  const address = f.address || street || props.headline || '';
  const sourceAsOf = String(f.ll_last_refresh || f.ll_updated_at || '').slice(0, 10) || null;
  const when = pulledAt;
  const src = 'Regrid';
  const acres = num(f.ll_gisacre != null ? f.ll_gisacre : f.gisacre);
  const saleYear = f.saledate ? parseInt(String(f.saledate).slice(0, 4), 10) : null;
  const useDesc = f.usedesc || f.usecode || '';
  const parcel = {
    parcel_id: String(id),
    address,
    town: f.scity || '',
    state: f.state2 || '',
    zip: f.szip || '',
    county: f.county || '',
    owner: f.owner || '',
    owner_mail: [f.mailadd, f.mail_city, f.mail_state2, f.mail_zip].filter(Boolean).join(', '),
    acres: acres != null ? Math.round(acres * 100) / 100 : null,
    assessed_total: num(f.parval),
    assessed_land: num(f.landval),
    assessed_improvements: num(f.improvval),
    land_use: useDesc,
    year_built: num(f.yearbuilt),
    sqft: num(f.sqft || f.ll_bldg_footprint_sqft),
    year_acquired: saleYear > 1800 ? saleYear : null,
    price_paid: num(f.saleprice),
    lat: num(f.lat),
    lon: num(f.lon),
    parcel_number: f.parcelnumb || String(id),
    source: 'regrid',
    source_name: src,
    source_url: 'https://regrid.com',
    pulled_at: when,
    source_as_of: sourceAsOf,
    attribution: 'Parcel data © Regrid',
  };
  parcel.provenance = {};
  for (const key of ['address', 'town', 'state', 'zip', 'county', 'owner', 'owner_mail', 'acres', 'assessed_total', 'assessed_land', 'assessed_improvements', 'land_use', 'year_built', 'sqft', 'year_acquired', 'price_paid', 'parcel_number']) {
    parcel.provenance[key] = { source: src, pulled_at: when, source_as_of: sourceAsOf };
  }
  return parcel;
}

async function request(url, { token, fetchImpl, timeoutMs = 20000 }) {
  const u = new URL(url);
  u.searchParams.set('token', token);
  const fetchFn = fetchImpl || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(u.toString(), { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  } catch (e) {
    const err = new Error(e && e.name === 'AbortError' ? 'Regrid took too long.' : 'Regrid did not answer.');
    err.name = e && e.name === 'AbortError' ? 'AbortError' : 'Error';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  BASE, regridConfigured, unitCost, monthlyBudget, recordLimit, statusLabel, fallbackNotice, fallbackReason,
  addressKey, queryKey, buildQuery, buildAddress, featuresOf, coverageMiss, mapFeature, request,
};
