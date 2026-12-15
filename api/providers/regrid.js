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
  if (reason === 'filters') return 'Regrid did not return enough parcels for those filters. County rolls were used instead.';
  return null;
}

function errorText(body) {
  if (!body) return '';
  if (typeof body === 'string') return body;
  const bits = [body.error, body.message, body.detail, body.title];
  if (body.error && typeof body.error === 'object') bits.push(body.error.message, body.error.code);
  return bits.filter(v => v != null && typeof v !== 'object').join(' ');
}

// Classify only the error message, never parcel text. A 200 that contains words
// like "trial" or "quota" in an owner name is still a successful pull.
function fallbackReason(status, body) {
  const code = Number(status) || 0;
  if (code < 400 && featuresOf(body).length) return null;
  const text = errorText(body).toLowerCase();
  if (/expir/.test(text)) return 'expired';
  if (code === 402 || /quota|record limit|usage limit|payment required/.test(text)) return 'quota';
  if (code === 429) return 'error';
  if (code < 400) return 'coverage';
  if (code === 404 || /not covered|not available|no access|unsupported|sandbox|trial/.test(text)) return 'coverage';
  if (code >= 400) return 'error';
  return null;
}

function trialTag(token) {
  return require('crypto').createHash('sha256').update(String(token || '')).digest('hex').slice(0, 12);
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

// Activity codes from Regrid's Land Use Code Keys. One field, so the record limit
// applies to matching parcels. Regrid allows at most four fields on a query.
const ACTIVITY = {
  vacant: [1900, 2900, 3900, 4900, 7900, 8900, 9500, 9510],
  farm_forest: [8100, 8200, 8300, 8400, 8900],
  single_family: [1000, 1100],
  residential: [1000, 1100, 1200, 1300],
  commercial: [2000, 2100, 2200, 2300, 3000, 3100, 3120],
};
const OWNERSHIP = { individual: [1100], trust: [1200], company: [1500] };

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
  const use = ACTIVITY[q.land_use];
  if (use) params.set('fields[lbcs_activity][in]', JSON.stringify(use));
  const who = q.owner_type && q.owner_type !== 'any' ? OWNERSHIP[q.owner_type] : null;
  if (who) params.set('fields[lbcs_ownership][in]', JSON.stringify(who));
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

// Same recorded-name rules as the assessor cards. Nothing here is guessed from age or family status.
function ownerFacts(owner, price, rawType, ownershipCode) {
  const raw = String(rawType || '').toLowerCase();
  const o = String(owner || '').toUpperCase();
  const code = Number(ownershipCode);
  let how = '';
  if (/ESTATE|HEIRS|ADMINISTRATOR|EXECUTOR/.test(o)) how = 'inherit';
  else if (code === 1200 || /trust/.test(raw) || /TRUST|TRUSTEE|REV TR|\bTR\b/.test(o)) how = 'trust';
  else if (code === 1500 || /compan|corp|llc|business|organ/.test(raw) || /LLC|INC\b|CORP|\bLP\b|LTD|PROPERTIES|HOLDINGS|REALTY/.test(o)) how = 'llc';
  else if (price === 0) how = 'family';
  else if (price > 0) how = 'purchase';
  let owner_type = '';
  if (code === 1200 || /trust/.test(raw) || how === 'trust') owner_type = 'trust';
  else if (code === 1500 || /compan|corp|llc|business|organ/.test(raw) || how === 'llc') owner_type = 'company';
  else if (code === 1100 || code === 1000 || /indiv|person/.test(raw) || how === 'inherit' || how === 'family' || how === 'purchase' || o.trim()) owner_type = 'individual';
  return { owner_type, how_acquired: how };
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
  const useDesc = [f.usedesc, f.usecode, f.lbcs_activity_desc, f.lbcs_function_desc, f.lbcs_structure_desc, f.lbcs_site_desc].filter(Boolean).join(' ');
  const facts = ownerFacts(f.owner, num(f.saleprice), f.owntype || f.owner_type, f.lbcs_ownership);
  const mailState = String(f.mail_state2 || '').toUpperCase();
  const siteState = String(f.state2 || '').toUpperCase();
  const mailCity = String(f.mail_city || '').toUpperCase();
  const siteCity = String(f.scity || '').toUpperCase();
  let absentee = null;
  if (mailState && siteState && mailState !== siteState) absentee = true;
  else if (mailCity && siteCity && mailCity !== siteCity) absentee = true;
  else if (mailState && siteState && mailCity && siteCity && mailState === siteState && mailCity === siteCity) absentee = false;
  const built = num(f.yearbuilt);
  const sqft = num(f.sqft || f.ll_bldg_footprint_sqft);
  const isHome = !!(built || sqft) && !/vacant/i.test(useDesc);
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
    year_built: built,
    sqft,
    is_home: isHome,
    absentee,
    owner_type: facts.owner_type,
    how_acquired: facts.how_acquired,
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
  BASE, regridConfigured, unitCost, monthlyBudget, recordLimit, statusLabel, fallbackNotice, fallbackReason, trialTag,
  addressKey, queryKey, buildQuery, buildAddress, featuresOf, coverageMiss, mapFeature, request,
};
