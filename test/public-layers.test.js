const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const layers = require('../api/providers/public-layers');

function fake(map) {
  return async url => {
    const hit = Object.keys(map).find(key => String(url).includes(key));
    if (!hit) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => map[hit] };
  };
}

test('public layers turn off without calling a source', async () => {
  let calls = 0;
  const out = await layers.placeContext({ address: '1 Main St', state: 'NH', county: 'Example' }, {
    env: { GIS_LAYERS: 'false' },
    fetchImpl: async () => { calls += 1; return { ok: true, json: async () => ({}) }; },
  });
  assert.equal(calls, 0);
  assert.equal(out.available, false);
  assert.match(out.notice, /turned off/);
});

test('a source that does not answer is labeled unavailable and no value is invented', async () => {
  const out = await layers.placeContext({ lon: -71.5, lat: 43.2, state: 'NH', county: 'Example' }, {
    env: {},
    fetchImpl: fake({
      'hazards.fema.gov': { features: [] },
      'epqs.nationalmap.gov': { value: -1000000, units: 'Feet' },
      'sharing/rest/search': { results: [] },
    }),
  });
  const byName = Object.fromEntries(out.layers.map(layer => [layer.name, layer]));
  assert.equal(byName['FEMA flood zone'].status, 'unavailable');
  assert.equal(byName['USGS elevation'].status, 'unavailable');
  assert.equal(byName['USGS elevation'].fields.elevation_feet, undefined);
  assert.equal(byName['Open parcel service'].status, 'unavailable');
  assert.match(byName['Open parcel service'].notice, /Source unavailable/);
});

test('flood, elevation, and parcel fields are copied only when the source sent them', async () => {
  const seen = [];
  const fetchImpl = async url => {
    seen.push(String(url));
    return fake({
      'geocoding.geo.census.gov': { result: { addressMatches: [{ matchedAddress: '1 Main St, Example, NH', coordinates: { x: -71.5, y: 43.2 } }] } },
      'hazards.fema.gov': { features: [{ attributes: { FLD_ZONE: 'AE', ZONE_SUBTY: 'FLOODWAY', SFHA_TF: 'T' } }] },
      'epqs.nationalmap.gov': { value: 412.2, units: 'Feet' },
      'sharing/rest/search': { results: [{ title: 'Example County Parcels', url: 'https://services.arcgis.com/abc/arcgis/rest/services/Parcels/FeatureServer' }] },
      'FeatureServer/0/query': { features: [{ attributes: { OWNER: 'Ada Owner', PARCEL_ID: '12-3', ASSESSED_TOTAL: '150000', RACE: 'not shown', AGE: '40' } }] },
    })(url);
  };
  const out = await layers.placeContext({ address: '1 Main St, Example, NH', state: 'NH', county: 'Example' }, { env: {}, fetchImpl });
  const flood = out.layers.find(layer => layer.name === 'FEMA flood zone');
  const elevation = out.layers.find(layer => layer.name === 'USGS elevation');
  const parcel = out.layers.find(layer => layer.name === 'Open parcel service');
  assert.equal(flood.fields.flood_zone, 'AE');
  assert.equal(flood.source, 'FEMA National Flood Hazard Layer');
  assert.equal(elevation.fields.elevation_feet, 412);
  assert.equal(parcel.fields.owner, 'Ada Owner');
  assert.equal(parcel.fields.parcel_id, '12-3');
  assert.equal(parcel.fields.assessed_total, 150000);
  assert.equal(parcel.fields.RACE, undefined);
  assert.equal(JSON.stringify(parcel.fields).includes('not shown'), false);
  assert.equal(JSON.stringify(parcel.fields).includes('40'), false);
  assert.ok(seen.some(url => url.includes('returnGeometry=false')));
  assert.equal(layers.serviceUrl({ url: 'http://services.arcgis.com/x/FeatureServer' }), '');
});

test('listing portals whose terms forbid reading them are refused', () => {
  assert.equal(layers.blockedListingHost('https://www.zillow.com/homedetails/1'), true);
  assert.equal(layers.blockedListingHost('https://www.realtor.com/realestateandhomes-detail/1'), true);
  assert.equal(layers.blockedListingHost('https://www.redfin.com/NH/1'), true);
  assert.equal(layers.blockedListingHost('https://www.trulia.com/p/1'), true);
  assert.equal(layers.blockedListingHost('https://www.homes.com/property/1'), true);
  assert.equal(layers.blockedListingHost('https://example.com/listings'), false);
});

test('the parcel page tells the reader when a public layer is missing', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const api = fs.readFileSync(path.join(__dirname, '..', 'api', 'landscape.js'), 'utf8');
  assert.match(html, /id="publicLayers"/);
  assert.match(html, /Source unavailable/);
  assert.match(html, /Zillow, Realtor.com, and Redfin are not read/);
  assert.match(html, /S\.search&&S\.search\.state/);
  assert.match(html, /blockedListingPage\(b\.url\)/);
  assert.match(html, /listingPageRefused\(h,rec\.url\|\|b\.url\)/);
  assert.match(html, /body\.action!=='place_layers'/);
  assert.match(api, /case 'place_layers'/);
  assert.match(api, /blockedListingHost/);
  assert.match(api, /signal/);
});

test('an ArcGIS error object is a failed source, not an empty map', async () => {
  const out = await layers.placeContext({ lon: -71.5, lat: 43.2, state: 'NH', county: 'Example' }, {
    env: {},
    fetchImpl: fake({
      'hazards.fema.gov': { error: { code: 400, message: 'Failed' } },
      'epqs.nationalmap.gov': { value: 100 },
      'sharing/rest/search': { error: { code: 500, message: 'down' } },
    }),
  });
  const flood = out.layers.find(layer => layer.name === 'FEMA flood zone');
  const parcel = out.layers.find(layer => layer.name === 'Open parcel service');
  assert.equal(flood.status, 'unavailable');
  assert.doesNotMatch(flood.notice, /No mapped flood zone/);
  assert.equal(parcel.status, 'unavailable');
  assert.doesNotMatch(parcel.notice, /No open parcel service was found/);
});

test('a blank coordinate is not treated as zero, and a Guam point is kept', async () => {
  const seen = [];
  const fetchImpl = async url => {
    seen.push(String(url));
    return fake({
      'geocoding.geo.census.gov': { result: { addressMatches: [{ matchedAddress: '1 Marine Corps Dr, Hagatna, GU', coordinates: { x: 144.75, y: 13.47 } }] } },
      'hazards.fema.gov': { features: [{ attributes: { FLD_ZONE: 'X' } }] },
      'epqs.nationalmap.gov': { value: 20 },
      'sharing/rest/search': { results: [] },
    })(url);
  };
  const out = await layers.placeContext({ address: '1 Marine Corps Dr, Hagatna, GU', lon: null, lat: '', state: 'GU', county: 'Guam' }, { env: {}, fetchImpl });
  assert.equal(out.layers.find(layer => layer.name === 'FEMA flood zone').fields.flood_zone, 'X');
  assert.ok(seen.some(url => url.includes('144.75')));
  assert.equal(seen.some(url => /geometry=0(?:%2C|,)0/.test(url)), false);
  assert.equal(layers.usablePoint(144.75, 13.47), true);
  assert.equal(layers.usablePoint(0, 0), false);
  assert.ok(Number.isNaN(layers.readCoord(null)));
});

test('a rejected point is not sent on when geocoding fails', async () => {
  const seen = [];
  const fetchImpl = async url => {
    seen.push(String(url));
    return { ok: true, status: 200, json: async () => ({ result: { addressMatches: [] } }) };
  };
  const out = await layers.placeContext({ address: 'nowhere', lon: 0, lat: 0, state: 'NH', county: 'Example' }, { env: {}, fetchImpl });
  assert.equal(out.layers.find(layer => layer.name === 'FEMA flood zone').status, 'unavailable');
  assert.equal(seen.some(url => url.includes('hazards.fema.gov')), false);
  assert.equal(seen.some(url => url.includes('epqs.nationalmap.gov')), false);
  assert.equal(seen.some(url => url.includes('arcgis.com')), false);
});

test('a redirect onto a listing portal is refused before that page is read', async () => {
  const L = require('../api/_lib');
  const seen = [];
  await assert.rejects(() => L.fetchPublicPage('https://example.com/list', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    rejectUrl: layers.blockedListingHost,
    fetchImpl: async url => {
      seen.push(String(url));
      return { status: 302, headers: { get: () => 'https://www.zillow.com/homedetails/1' }, body: { cancel: async () => {} } };
    },
  }), /terms do not allow/);
  assert.equal(seen.some(url => url.includes('zillow.com')), false);
});
