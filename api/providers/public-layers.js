'use strict';

// Free public map layers. Nothing here is a listing feed, and nothing is invented.
// A layer that does not answer, or that has no value at the point, is marked source unavailable.
// GIS_LAYERS=false turns the whole set off.

const CENSUS = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const FEMA_LAYER = 'https://hazards.fema.gov/gis/nfhl/rest/services/public/NFHL/MapServer/28/query';
const USGS = 'https://epqs.nationalmap.gov/v1/json';
const ARCGIS_SEARCH = 'https://www.arcgis.com/sharing/rest/search';

const BLOCKED_LISTING_HOSTS = ['zillow.com', 'realtor.com', 'redfin.com', 'trulia.com', 'homes.com'];

function layersEnabled(env) {
  const src = env || process.env;
  const v = src.GIS_LAYERS;
  if (v == null || String(v).trim() === '') return true;
  return !/^(0|false|off|no)$/i.test(String(v).trim());
}

function blockedListingHost(raw) {
  let host = '';
  try { host = new URL(String(raw || '')).hostname.toLowerCase().replace(/\.$/, ''); }
  catch (_) { return false; }
  return BLOCKED_LISTING_HOSTS.some(h => host === h || host.endsWith('.' + h));
}

function readCoord(v) {
  if (v == null || String(v).trim() === '') return NaN;
  return Number(v);
}
function usablePoint(lon, lat) {
  return Number.isFinite(lon) && Number.isFinite(lat) && lat >= -20 && lat <= 72 && lon >= -180 && lon <= 180 && !(lat === 0 && lon === 0);
}
function unavailable(name, notice) {
  return { name, status: 'unavailable', notice: notice || 'Source unavailable', fields: {} };
}

function text(v, max) {
  const s = v == null ? '' : String(v).replace(/\s+/g, ' ').trim();
  if (!s || /^null$/i.test(s)) return '';
  return s.slice(0, max || 200);
}

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[$,]/g, ''));
  return Number.isFinite(n) ? n : null;
}

async function getJson(url, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!r || !r.ok) {
      const err = new Error('source unavailable');
      err.status = r && r.status;
      throw err;
    }
    const body = await r.json();
    if (!body || typeof body !== 'object') throw new Error('source unavailable');
    if (body.error && typeof body.error === 'object') throw new Error('source unavailable');
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function pointOf(body) {
  const match = body && body.result && body.result.addressMatches && body.result.addressMatches[0];
  if (!match || !match.coordinates) return null;
  const lon = Number(match.coordinates.x);
  const lat = Number(match.coordinates.y);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  // Includes territories east of the antimeridian (Guam, the Northern Marianas, the western Aleutians) and American Samoa.
  if (lat < -20 || lat > 72 || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) return null;
  return { lon, lat, matched: text(match.matchedAddress, 240) };
}

async function censusGeocode(address, fetchImpl) {
  const q = text(address, 240);
  const source = 'US Census Bureau geocoder';
  if (!q) return { status: 'unavailable', notice: 'Source unavailable', point: null, source, source_url: CENSUS };
  const url = `${CENSUS}?address=${encodeURIComponent(q)}&benchmark=Public_AR_Current&format=json`;
  try {
    const point = pointOf(await getJson(url, fetchImpl));
    if (!point) return { status: 'unavailable', notice: 'Source unavailable', point: null, source, source_url: CENSUS, pulled_at: new Date().toISOString() };
    return { status: 'ok', notice: '', point, source, source_url: CENSUS, pulled_at: new Date().toISOString() };
  } catch (_) {
    return { status: 'unavailable', notice: 'Source unavailable', point: null, source, source_url: CENSUS, pulled_at: new Date().toISOString() };
  }
}

function floodFields(body) {
  const attrs = body && body.features && body.features[0] && body.features[0].attributes;
  if (!attrs) return null;
  const zone = text(attrs.FLD_ZONE || attrs.fld_zone, 20);
  if (!zone) return null;
  return {
    flood_zone: zone,
    flood_subtype: text(attrs.ZONE_SUBTY || attrs.zone_subty, 80),
    special_flood_hazard: text(attrs.SFHA_TF || attrs.sfha_tf, 8),
  };
}

async function femaFlood(lon, lat, fetchImpl) {
  const name = 'FEMA flood zone';
  const source = 'FEMA National Flood Hazard Layer';
  const source_url = 'https://hazards.fema.gov/';
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return Object.assign(unavailable(name), { source, source_url });
  const url = `${FEMA_LAYER}?geometry=${encodeURIComponent(`${lon},${lat}`)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF&returnGeometry=false&f=json`;
  try {
    const fields = floodFields(await getJson(url, fetchImpl));
    const pulled_at = new Date().toISOString();
    if (!fields) return Object.assign(unavailable(name, 'No mapped flood zone at this point.'), { source, source_url, pulled_at });
    return { name, status: 'ok', notice: '', source, source_url, pulled_at, fields };
  } catch (_) {
    return Object.assign(unavailable(name), { source, source_url, pulled_at: new Date().toISOString() });
  }
}

function elevationFields(body) {
  const v = body && body.value != null ? Number(body.value) : NaN;
  if (!Number.isFinite(v) || v <= -1000000 || v > 30000) return null;
  return { elevation_feet: Math.round(v) };
}

async function usgsElevation(lon, lat, fetchImpl) {
  const name = 'USGS elevation';
  const source = 'USGS 3DEP Elevation Point Query Service';
  const source_url = 'https://epqs.nationalmap.gov/';
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return Object.assign(unavailable(name), { source, source_url });
  const url = `${USGS}?x=${encodeURIComponent(lon)}&y=${encodeURIComponent(lat)}&units=Feet&wkid=4326`;
  try {
    const fields = elevationFields(await getJson(url, fetchImpl));
    const pulled_at = new Date().toISOString();
    if (!fields) return Object.assign(unavailable(name), { source, source_url, pulled_at });
    return { name, status: 'ok', notice: '', source, source_url, pulled_at, fields };
  } catch (_) {
    return Object.assign(unavailable(name), { source, source_url, pulled_at: new Date().toISOString() });
  }
}

const SENSITIVE = /race|ethnic|relig|famil|disab|income|gender|sex\b|age\b|hispan|ancestr/i;

function attr(attrs, patterns) {
  const keys = Object.keys(attrs || {});
  for (const re of patterns) {
    const key = keys.find(k => re.test(k) && !SENSITIVE.test(k));
    if (!key) continue;
    const value = text(attrs[key], 200);
    if (value) return value;
  }
  return '';
}

function parcelFields(attrs) {
  const fields = {};
  const owner = attr(attrs, [/ownname/i, /owner_?name/i, /^owner$/i, /owner1/i]);
  const parcelId = attr(attrs, [/parcel.?id/i, /parcelnumb/i, /^pin$/i, /apn/i, /^pid$/i]);
  const landUse = attr(attrs, [/land.?use/i, /usedesc/i, /usecode/i, /propclass/i]);
  const assessed = num(attr(attrs, [/assessed.?total/i, /total.?assess/i, /^parval$/i, /cnty.?ass/i, /assd.?value/i]));
  const sale = num(attr(attrs, [/sale.?price/i, /last.?sale/i]));
  const saleDate = attr(attrs, [/sale.?date/i, /last.?sale.?dt/i]);
  if (owner) fields.owner = owner;
  if (parcelId) fields.parcel_id = parcelId;
  if (landUse) fields.land_use = landUse;
  if (assessed != null) fields.assessed_total = assessed;
  if (sale != null) fields.sale_price = sale;
  if (saleDate) fields.sale_date = saleDate;
  return fields;
}

function serviceUrl(item) {
  const raw = item && (item.url || '');
  if (!/^https:\/\//i.test(raw)) return '';
  let u;
  try { u = new URL(raw); } catch (_) { return ''; }
  if (u.username || u.password) return '';
  if (!/\/(FeatureServer|MapServer)\/?$/i.test(u.pathname)) return '';
  return raw.replace(/\/$/, '');
}

async function discoverService(place, fetchImpl) {
  const q = text(place, 160);
  if (!q) return null;
  const query = `(${q}) AND (parcel OR "tax parcel" OR cadastral)`;
  const url = `${ARCGIS_SEARCH}?f=json&num=5&sortField=numViews&sortOrder=desc&q=${encodeURIComponent(query)}`;
  const body = await getJson(url, fetchImpl);
  const results = Array.isArray(body.results) ? body.results : [];
  for (const item of results) {
    const found = serviceUrl(item);
    if (!found) continue;
    return { url: found, title: text(item.title, 160) || 'Open parcel service' };
  }
  return null;
}

async function openParcel(input, lon, lat, fetchImpl) {
  const name = 'Open parcel service';
  const place = [input.county, input.city || input.town, input.state].map(v => text(v, 80)).filter(Boolean).join(' ');
  if (!place) return unavailable(name, 'Source unavailable. A county or city and a state are needed to look for an open parcel service.');
  try {
    const service = await discoverService(place, fetchImpl);
    if (!service) return Object.assign(unavailable(name, 'Source unavailable. No open parcel service was found for this place.'), { pulled_at: new Date().toISOString() });
    const layer = `${service.url}/0/query`;
    const geom = encodeURIComponent(JSON.stringify({ x: lon, y: lat, spatialReference: { wkid: 4326 } }));
    const url = `${layer}?geometry=${geom}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json&resultRecordCount=1`;
    const body = await getJson(url, fetchImpl);
    const attrs = body.features && body.features[0] && body.features[0].attributes;
    const pulled_at = new Date().toISOString();
    if (!attrs) return { name, status: 'unavailable', notice: 'Source unavailable. The open parcel service had no parcel at this point.', source: service.title, source_url: service.url, pulled_at, fields: {} };
    const fields = parcelFields(attrs);
    if (!Object.keys(fields).length) return { name, status: 'unavailable', notice: 'Source unavailable. The service answered, but it did not include owner, value, or parcel id fields we can show.', source: service.title, source_url: service.url, pulled_at, fields: {} };
    return { name, status: 'ok', notice: '', source: service.title, source_url: service.url, pulled_at, fields };
  } catch (_) {
    return Object.assign(unavailable(name), { pulled_at: new Date().toISOString() });
  }
}

async function placeContext(input, deps) {
  const src = input || {};
  const fetchImpl = deps && deps.fetchImpl;
  if (!fetchImpl) return { available: false, notice: 'Source unavailable', layers: [] };
  if (!layersEnabled(deps.env)) return { available: false, notice: 'Public map layers are turned off.', layers: [] };
  const layers = [];
  const lonIn = readCoord(src.lon);
  const latIn = readCoord(src.lat);
  let lon = lonIn;
  let lat = latIn;
  if (!usablePoint(lon, lat)) {
    const geo = await censusGeocode(src.address, fetchImpl);
    layers.push({
      name: 'Census location',
      status: geo.status,
      notice: geo.notice || '',
      source: geo.source,
      source_url: geo.source_url,
      pulled_at: geo.pulled_at,
      fields: geo.point ? { matched_address: geo.point.matched, longitude: geo.point.lon, latitude: geo.point.lat } : {},
    });
    if (geo.point) { lon = geo.point.lon; lat = geo.point.lat; }
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    layers.push(unavailable('FEMA flood zone'));
    layers.push(unavailable('USGS elevation'));
    layers.push(unavailable('Open parcel service', 'Source unavailable. A map point is required, and the Census geocoder did not return one.'));
    return { available: true, layers };
  }
  const [flood, elevation, parcel] = await Promise.all([
    femaFlood(lon, lat, fetchImpl),
    usgsElevation(lon, lat, fetchImpl),
    openParcel(src, lon, lat, fetchImpl),
  ]);
  layers.push(flood, elevation, parcel);
  return { available: true, layers };
}

module.exports = {
  layersEnabled, blockedListingHost, placeContext, parcelFields, serviceUrl, readCoord, usablePoint, CENSUS, FEMA_LAYER, USGS, ARCGIS_SEARCH,
};
