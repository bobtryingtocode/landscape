// Landscape API — runs on Vercel at /api/landscape.
// Free path (no login):  NH assessor cards from Vision/VGSI, public listing pages parsed for address + price.
// Paid path (login):     nationwide parcel + owner records from county assessor feeds via Apify, metered in credits (1 credit = 1 parcel record).
// Accounts, credits and search jobs live in Postgres (Supabase or Neon); sign-in is a 6-digit emailed code.
// Owner data is public record, used for purchase inquiries only.
const crypto = require('crypto');
const L = require('./_lib');
const rate = require('./rate-limit');
const parcelsApi = require('./providers/parcels');
const layersApi = require('./providers/public-layers');
const dns = require('dns');

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' };
const streetCache = new Map();
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const money = s => { if (s === null || s === undefined || s === '') return null; const n = parseFloat(String(s).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; };
const norm = a => String(a || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------- Vision / VGSI assessor cards (free, NH and other Vision towns) ----------------
const slug = (town, st = 'nh') => town.toLowerCase().replace(/[^a-z]/g, '') + st.toLowerCase();
const span = (h, id) => { const m = h.match(new RegExp('id="MainContent_' + id + '"[^>]*>(.*?)</span>', 's')); return m ? strip(m[1]) : null; };
function table(h, id) {
  const m = h.match(new RegExp('id="MainContent_' + id + '".*?</table>', 's')); if (!m) return [];
  return [...m[0].matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(r => [...r[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map(c => strip(c[1])));
}
async function fetchStreet(town, st, street) {
  const key = slug(town, st) + '|' + street.toUpperCase();
  const c = streetCache.get(key); if (c && Date.now() - c.at < 6 * 3600e3) return c.html;
  const r = await fetch(`https://gis.vgsi.com/${slug(town, st)}/Streets.aspx?Name=${encodeURIComponent(street.toUpperCase())}`, { headers: UA });
  if (!r.ok) throw new Error(`Assessor site returned ${r.status} for ${town}. This town may not use Vision (VGSI) — use "Find candidates nationwide".`);
  const html = await r.text(); streetCache.set(key, { at: Date.now(), html }); return html;
}
const parseStreet = html => [...html.matchAll(/<a href=['"]Parcel\.aspx\?pid=(\d+)['"]>([^<]*)</g)].map(m => ({ pid: m[1], address: strip(m[2]) }));
function howAcquired(owner, lastPrice) {
  const o = String(owner || '').toUpperCase();
  if (/ESTATE|HEIRS|ADMINISTRATOR|EXECUTOR/.test(o)) return 'inherit';
  if (/TRUST|TRUSTEE|REV TR|\bTR\b/.test(o)) return 'trust';
  if (/LLC|INC\b|CORP|\bLP\b|LTD|PROPERTIES|HOLDINGS|REALTY/.test(o)) return 'llc';
  if (lastPrice === 0) return 'family';
  if (lastPrice > 0) return 'purchase';
  return '';
}
async function parcel(town, st, pid) {
  const r = await fetch(`https://gis.vgsi.com/${slug(town, st)}/Parcel.aspx?pid=${pid}`, { headers: UA });
  if (!r.ok) throw new Error(`Assessor card ${pid} returned ${r.status}`);
  const h = await r.text();
  const sales = table(h, 'grdSales').slice(1).map(c => ({ owner: c[0], price: money(c[1]), book_page: c[3], instrument: c[4], date: c[5] })).filter(s => s.date && !s.date.startsWith('01/01/1900'));
  const values = table(h, 'grdHistoryValuesAsmt').slice(1).map(c => ({ year: c[0], improvements: money(c[1]), land: money(c[2]), total: money(c[3]) }));
  const owner = span(h, 'lblOwner') || span(h, 'lblGenOwner') || '';
  // Walk back through the sale history while the owner surname stays the same, so a trust transfer or
  // re-recorded deed doesn't hide how long the family has actually held the land.
  const key = x => (x || '').toUpperCase().replace(/[^A-Z ]/g, ' ').trim().split(/\s+/)[0] || '';
  let last = sales[0];
  for (const s of sales) { if (key(s.owner) && key(s.owner) === key(owner)) last = s; else break; }
  const bld = h.match(/id="MainContent_ctl\d+_lblBldArea"[^>]*>(.*?)<\/span>/s), yb = h.match(/id="MainContent_ctl\d+_lblYearBuilt"[^>]*>(.*?)<\/span>/s);
  const cns = Object.fromEntries(table(h, 'ctl\\d+_grdCns').slice(1).map(c => [c[0], c[1]]));
  return {
    pid, address: span(h, 'lblLocation'), mblu: span(h, 'lblMblu'), owner, co_owner: span(h, 'lblCoOwner'), owner_mail: span(h, 'lblAddr1'),
    assessed_total: money(span(h, 'lblGenAssessment')), assessed_land: money(span(h, 'lblLndAsmt')), acres: money(span(h, 'lblLndSize')),
    zone: span(h, 'lblZone'), use_code: span(h, 'lblUseCode'), use_desc: span(h, 'lblUseCodeDescription'),
    bld_area: bld ? money(strip(bld[1])) : null, year_built: yb ? money(strip(yb[1])) : null, beds: money(cns['Bedrooms']), baths: money(cns['Full Baths']), style: cns['Style'] || null, heat: cns['Heat Fuel'] || null,
    year_acquired: last && last.date ? parseInt(last.date.slice(-4)) : null, price_paid: last ? last.price : null, how_acquired: howAcquired(owner, last ? last.price : null),
    sales, values, source: `https://gis.vgsi.com/${slug(town, st)}/Parcel.aspx?pid=${pid}`
  };
}
function splitAddr(a) { const m = a.trim().toUpperCase().match(/^(\d+[A-Z]?)\s+(.+)$/); return m ? { num: m[1], street: m[2] } : { num: '', street: a.trim().toUpperCase() }; }

// Reads a public page the user pastes and pulls address + asking price pairs from schema.org.
// Zillow, Realtor.com, Redfin, and the other large listing portals are refused: their terms do not allow this.
function parseListings(html, pageUrl) {
  const out = [], seen = new Set();
  const add = l => { if (!l.address) return; const k = norm(l.address); if (seen.has(k)) return; seen.add(k); out.push(l); };
  const addrOf = o => {
    const a = o.address || (o.offers && o.offers.address) || (o.item && o.item.address) || null;
    if (!a) return null;
    if (typeof a === 'string') return { address: a, town: '', state: '', zip: '' };
    return { address: a.streetAddress || '', town: a.addressLocality || '', state: a.addressRegion || '', zip: a.postalCode || '' };
  };
  const priceOf = o => {
    const cand = [o.price, o.offers && o.offers.price, o.offers && o.offers.lowPrice, o.item && o.item.offers && o.item.offers.price, o.item && o.item.price];
    for (const c of cand) { const n = money(c); if (n) return n; }
    return null;
  };
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(walk);
    const a = addrOf(o), p = priceOf(o);
    if (a && a.address && p) {
      let acres = null; const lot = o.lotSize || (o.item && o.item.lotSize) || o.floorSize;
      if (lot && typeof lot === 'object') { const v = money(lot.value), u = String(lot.unitText || lot.unitCode || '').toLowerCase(); if (v) acres = /acre/.test(u) ? v : /ft|sqft|sq/.test(u) ? v / 43560 : null; }
      add({ ...a, ask: p, acres, url: o.url || (o.item && o.item.url) || o['@id'] || pageUrl, name: o.name || '' });
    }
    Object.values(o).forEach(walk);
  };
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch (_) { /* malformed block; keep going */ }
  }
  if (!out.length) {
    // Text fallback: "123 Some Road ... $250,000" within a short window.
    const text = strip(html);
    const re = /(\d{1,6}[A-Za-z]?\s+[A-Z][A-Za-z0-9'.\- ]{2,40}?\s(?:Rd|Road|St|Street|Ave|Avenue|Ln|Lane|Dr|Drive|Way|Hwy|Highway|Rt|Route|Trl|Trail|Ct|Court|Cir|Circle|Pl|Place|Blvd|Ter|Terrace|Path|Pike|Tpke|Turnpike))\b[^$]{0,160}\$([\d,]{4,})/g;
    for (const m of text.matchAll(re)) { const ask = money(m[2]); if (ask && ask >= 1000) add({ address: m[1].trim(), town: '', state: '', zip: '', ask, acres: null, url: pageUrl }); }
    const re2 = /\$([\d,]{4,})[^$]{0,160}?(\d{1,6}[A-Za-z]?\s+[A-Z][A-Za-z0-9'.\- ]{2,40}?\s(?:Rd|Road|St|Street|Ave|Avenue|Ln|Lane|Dr|Drive|Way|Hwy|Highway|Rt|Route|Trl|Trail|Ct|Court|Cir|Circle|Pl|Place|Blvd|Ter|Terrace|Path|Pike|Tpke|Turnpike))\b/g;
    for (const m of text.matchAll(re2)) { const ask = money(m[1]); if (ask && ask >= 1000) add({ address: m[2].trim(), town: '', state: '', zip: '', ask, acres: null, url: pageUrl }); }
  }
  return out;
}
async function publicJson(url, opts = {}) {
  const signal = opts && opts.signal;
  const lookup = (host, options) => {
    const pending = dns.promises.lookup(host, Object.assign({ all: true }, options || {}));
    if (!signal) return pending;
    return new Promise((resolve, reject) => {
      const fail = () => reject(Object.assign(new Error('source unavailable'), { name: 'AbortError' }));
      if (signal.aborted) return fail();
      const onAbort = () => fail();
      signal.addEventListener('abort', onAbort, { once: true });
      pending.then(value => { signal.removeEventListener('abort', onAbort); resolve(value); }, err => { signal.removeEventListener('abort', onAbort); reject(err); });
    });
  };
  const u = await L.assertPublicHttpUrl(url, lookup);
  if (signal && signal.aborted) throw Object.assign(new Error('source unavailable'), { name: 'AbortError' });
  const r = await L.pinnedGet(u, u.pin, { headers: { Accept: 'application/json' }, timeoutMs: 12000, signal });
  const text = Buffer.from(await r.arrayBuffer()).toString('utf8');
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = null; }
  return { ok: r.status >= 200 && r.status < 300 && !!body, status: r.status, json: async () => body };
}
async function listings(url) {
  if (layersApi.blockedListingHost(url)) {
    const e = new Error('That site’s terms do not allow Landscape to read its listings. A licensed listing feed is a separate decision. Paste a page from a site that publishes its own listings.');
    e.status = 400;
    throw e;
  }
  const page = await L.fetchPublicPage(url, { rejectUrl: layersApi.blockedListingHost });
  if (layersApi.blockedListingHost(page.finalUrl)) {
    const e = new Error('That site’s terms do not allow Landscape to read its listings. A licensed listing feed is a separate decision. Paste a page from a site that publishes its own listings.');
    e.status = 400;
    throw e;
  }
  const found = parseListings(page.html, page.finalUrl || url);
  if (!found.length) throw new Error('No listings with an address and price were found on that page. Try the page that lists results (not a map view).');
  return found;
}

// ---------------- Nationwide parcel + owner search via Apify (paid, metered) ----------------
// Records come from county assessor / state tax-roll feeds read by the Apify actor
// scrapebench/us-county-property-records-export (area exports, $0.02 a row) and, for single-address
// lookups outside its coverage, shelvick/county-property-records ($0.05 a record, 2,100+ counties).
// Runs take 1–2 minutes, so a search is started, then polled: start → poll → poll … → records.
const EXPORT_ACTOR = 'scrapebench~us-county-property-records-export';
const LOOKUP_ACTOR = 'shelvick~county-property-records';
const EXPORT_COST = 0.02, LOOKUP_COST = 0.05;
const USE_WORDS = {
  vacant: { preset: 'vacant_land' },
  farm_forest: { propertyUse: ['agricultur', 'farm', 'forest', 'timber', 'pasture', 'grazing', 'rural'] },
  single_family: { propertyUse: ['single family', 'single-family', 'sfr', 'one family', 'residential'] },
  residential: { propertyUse: ['residential', 'single family', 'condo', 'multi', 'duplex', 'townho'] },
  commercial: { propertyUse: ['commercial', 'retail', 'office', 'industrial', 'warehouse'] },
  any: {},
};
function exportInput(q, count, countOnly) {
  const st = String(q.state || '').trim().toUpperCase(); if (!/^[A-Z]{2}$/.test(st)) throw new Error('Enter a two-letter state (for example FL or MA).');
  const where = String(q.zip || '').trim() || (q.city ? `${String(q.city).trim()}, ${st}` : q.county ? `${String(q.county).trim().replace(/\s+county$/i, '')}, ${st}` : st);
  const use = USE_WORDS[q.land_use || 'vacant'] || {};
  const inp = { areas: [where], maxResultsPerArea: count, includeHistory: true, countOnly: !!countOnly, ownerTypes: ['individual', 'trust', 'company'] };
  if (use.preset) inp.preset = use.preset;
  if (use.propertyUse) inp.propertyUse = use.propertyUse;
  if (q.absentee_only) inp.absentee = ['out_of_state', 'out_of_city'];
  if (q.owner_type && q.owner_type !== 'any') inp.ownerTypes = [q.owner_type];
  const minv = parseInt(q.min_value) || 0, maxv = parseInt(q.max_value) || 0;
  if (minv) inp.minValue = minv; if (maxv) inp.maxValue = maxv;
  if (q.held_since) inp.soldBefore = q.held_since;
  return inp;
}
function mapExportRow(d) {
  if (!d || d.notice_type || d.status === 'notice' || !d.parcel_id) return null;
  const acres = d.lot_acres != null ? Number(d.lot_acres) : (d.lot_sqft ? Number(d.lot_sqft) / 43560 : null);
  const sale = d.last_sale_date || (d.sale_history && d.sale_history[0] && d.sale_history[0].date) || null;
  const saleYear = sale ? parseInt(String(sale).slice(0, 4)) : null;
  const salePrice = d.last_sale_price != null ? money(d.last_sale_price) : (d.sale_history && d.sale_history[0] ? money(d.sale_history[0].price) : null);
  const useDesc = d.property_class_desc || d.property_class || '';
  const vacant = /vacant|land|lot|acre|agricult|farm|forest|timber|pasture/i.test(useDesc) || (!d.year_built && !d.building_sqft && (d.improvement_value === 0 || d.improvement_value == null));
  const absentee = typeof d.absentee_owner === 'boolean' ? d.absentee_owner : /out_of/.test(d.absentee_tier || '');
  return {
    address: d.situs_address || '', town: d.situs_city || '', state: d.state || '', zip: d.situs_zip || '', county: d.county || '',
    owner: [d.owner_name, d.owner_name_2].filter(Boolean).join(' & '), owner_type: d.owner_type || '',
    owner_mail: [d.mailing_address, d.mailing_city, d.mailing_state, d.mailing_zip].filter(Boolean).join(', '), absentee, absentee_tier: d.absentee_tier || '',
    acres: acres ? Math.round(acres * 100) / 100 : null, assessed_total: money(d.market_value) ?? money(d.assessed_value), assessed_land: money(d.land_value), assessed_improvements: money(d.improvement_value),
    land_use: useDesc, use_code: d.property_class || '', is_home: !vacant, year_built: money(d.year_built), sqft: money(d.building_sqft), beds: money(d.bedrooms),
    year_acquired: saleYear && saleYear > 1800 ? saleYear : null, price_paid: salePrice,
    how_acquired: d.owner_type === 'trust' ? 'trust' : d.owner_type === 'company' ? 'llc' : howAcquired(d.owner_name, salePrice),
    lat: d.latitude, lon: d.longitude, parcel_number: d.parcel_id || '', source: d.source_url || '', source_name: d.source || 'County roll', pulled_at: new Date().toISOString().slice(0, 10),
    sales: (d.sale_history || []).map(s => ({ date: s.date, price: s.price, instrument: s.document })),
    notes: (d.field_notes || []).map(n => n.reason).filter(Boolean).slice(0, 3).join(' '),
  };
}
function mapLookupRow(d) {
  if (!d || d.status !== 'completed' || !d.parcel_id) return null;
  const c = d.characteristics || {};
  const salePrice = money(d.last_sale_price), saleYear = d.last_sale_date ? parseInt(String(d.last_sale_date).slice(0, 4)) : null;
  return {
    address: d.situs_address || '', town: c.city || '', state: d.state || '', county: d.county || '',
    owner: d.owner_name || '', owner_mail: d.mailing_address || '', absentee: !!d.absentee_owner,
    acres: c.lot_acres ?? (c.lot_sqft ? c.lot_sqft / 43560 : null), assessed_total: money(d.market_value) ?? money(d.assessed_value), assessed_land: money(d.land_value), assessed_improvements: money(d.improvement_value),
    land_use: c.property_class_desc || c.property_class || '', year_built: money(c.year_built), sqft: money(c.building_sqft), beds: money(c.bedrooms),
    year_acquired: saleYear && saleYear > 1800 ? saleYear : null, price_paid: salePrice, how_acquired: howAcquired(d.owner_name, salePrice),
    parcel_number: d.parcel_id, source: d.source_url || '', sales: (d.sale_history || []),
  };
}
const coverageCache = { at: 0, rows: null };
async function coverage() {
  if (coverageCache.rows && Date.now() - coverageCache.at < 24 * 3600e3) return coverageCache.rows;
  const items = await L.apifyRunSync(EXPORT_ACTOR, { listCoverage: true }, { timeout: 90, maxTotalChargeUsd: 0.05 });
  const rows = items.filter(r => r.state).map(r => ({ state: r.state, counties: r.counties, source: r.source, completeness: r.completeness, has_owner: (r.fields_available || []).includes('owner_name'), has_mail: (r.fields_available || []).includes('mailing_address'), has_acres: (r.fields_available || []).some(f => /lot_/.test(f)) }));
  coverageCache.at = Date.now(); coverageCache.rows = rows; return rows;
}
// ---------------- Accounts, credits, billing ----------------
async function requireUser(req) {
  const u = await L.userFromReq(req);
  if (!u) { const e = new Error('Sign in to use nationwide records and credits.'); e.status = 401; throw e; }
  return u;
}
async function spend(user, count, ref) {
  if (L.isOwner(user.email)) return { credits: 999999 };
  const row = await L.rpc('spend_credits', { p_user: user.id, p_amount: count, p_reason: 'nationwide_search', p_ref: ref || '' });
  if (!row || row.ok === false) { const e = new Error(`Not enough credits — this needs ${count} and you have ${row ? row.credits : 0}. Buy a one-time search or pick an edition below.`); e.status = 402; throw e; }
  return row;
}
async function refund(user, count, ref) {
  if (L.isOwner(user.email) || !count) return;
  await L.rpc('add_credits', { p_user: user.id, p_amount: count, p_reason: 'refund_short_results', p_ref: ref || '' });
}
// A search left running past the actor timeout gives the reserved credits back. The refund is
// written before the row is treated as closed, and a failed refund stays retryable.
const STUCK_MS = 15 * 60 * 1000;
function doneBody(job, credits) {
  return { status: 'done', parcels: job.result || [], charged: job.records, requested: job.reserved, notice: job.notice || null, ...(credits == null ? {} : { credits }) };
}
async function hasRefund(user, ref) {
  const prior = await L.q`select 1 as x from credit_ledger where user_id = ${user.id} and ref = ${ref} and reason like 'refund%' limit 1`;
  return prior.length > 0;
}
async function retryRefund(user, job) {
  if (!job || job.status !== 'failed' || L.isOwner(user.email) || !job.reserved) return;
  if (await hasRefund(user, job.ref)) return;
  await refund(user, job.reserved, job.ref);
}
async function retryShortRefund(user, job) {
  if (!job || job.status !== 'done' || L.isOwner(user.email)) return;
  const reserved = Number(job.reserved) || 0;
  const charged = Number(job.records) || 0;
  if (charged >= reserved) return;
  if (await hasRefund(user, job.ref)) return;
  await refund(user, reserved - charged, job.ref);
}
async function failStuck(user, job, opts = {}) {
  const owner = L.isOwner(user.email);
  const prior = owner ? true : await hasRefund(user, job.ref);
  const notice = owner
    ? 'This search did not finish in time.'
    : (prior
      ? 'This search was interrupted. Unused credits that were already returned stay returned.'
      : (opts.force
        ? `This search finished but the records could not be read. Your ${job.reserved} reserved credits were returned.`
        : `This search did not finish in time. Your ${job.reserved} reserved credits were returned.`));
  // A fresh "settling" row is being saved by another request. Only an abandoned one, or a read
  // that just failed, may be closed here. Closing a fresh one after a partial refund would
  // keep the rest of the charge, because a second refund for the same search is refused.
  const claimed = opts.force
    ? await L.q`update searches set status = 'failed', notice = ${notice}, updated_at = now() where id = ${job.id} and user_id = ${user.id} and status in ('running', 'settling') returning id`
    : await L.q`update searches set status = 'failed', notice = ${notice}, updated_at = now() where id = ${job.id} and user_id = ${user.id} and (status = 'running' or (status = 'settling' and coalesce(updated_at, created_at) < now() - interval '15 minutes')) returning id`;
  if (!claimed.length) return { claimed: false, notice: null };
  if (!owner && !prior) await refund(user, job.reserved, job.ref);
  return { claimed: true, notice };
}
async function finishSucceeded(user, job, run) {
  const claimed = await L.q`update searches set status = 'settling', updated_at = now() where id = ${job.id} and user_id = ${user.id} and status in ('running', 'settling') returning id`;
  if (!claimed.length) return null;
  const items = await L.apifyItems(job.dataset_id || run.defaultDatasetId);
  const parcels = items.map(mapExportRow).filter(Boolean);
  const noticeItem = items.find(i => i.notice_type && i.notice);
  const charged = Math.min(job.reserved, parcels.length);
  const prior = job.params && job.params.fallback_notice;
  const noticeText = [prior, noticeItem ? noticeItem.notice : (parcels.length ? null : 'No parcels matched those filters in that area.')].filter(Boolean).join(' ');
  const usageId = job.params && job.params.usage_id;
  if (usageId) await L.settleUsage(usageId, parcels.length * L.COST.export_row + L.COST.run_overhead, parcels.length).catch(() => {});
  // Save first. Unused credits are returned only after the result is stored, so a
  // concurrent failure can still return the whole reserve instead of the unused part.
  const wrote = await L.q`update searches set status = 'done', records = ${charged}, result = ${JSON.stringify(parcels)}::jsonb, notice = ${noticeText}, updated_at = now() where id = ${job.id} and status = 'settling' returning id`;
  if (!wrote.length) return null;
  if (charged < job.reserved && !L.isOwner(user.email) && !(await hasRefund(user, job.ref))) await refund(user, job.reserved - charged, job.ref);
  const prof = await L.getProfile(user);
  return { status: 'done', parcels, charged, requested: job.reserved, notice: noticeText, credits: L.isOwner(user.email) ? 999999 : prof.credits };
}
async function dropPlaceholderUsage(usageId) {
  if (!usageId) return;
  await L.q`delete from usage_events where id = ${usageId} and records = 0 and cost_usd = 0 and kind in ('search', 'lookup')`;
}
async function releaseStuckSearches(user) {
  // A search with no county-roll run is the synchronous request. api/*.js may run
  // for 60 seconds (vercel.json), so it is not dead until 90 seconds have passed.
  const rows = await L.q`select * from searches where user_id = ${user.id} and (
    (status = 'running' and run_id is null and created_at < now() - interval '90 seconds')
    or (status = 'running' and created_at < now() - interval '15 minutes')
    or (status = 'settling' and coalesce(updated_at, created_at) < now() - interval '15 minutes')
  )`;
  let n = 0;
  for (const job of rows) {
    let run = null;
    if (job.run_id) { try { run = await L.apifyRun(job.run_id); } catch (_) { run = null; } }
    if (run && run.status === 'SUCCEEDED') {
      try {
        if (await finishSucceeded(user, job, run)) continue;
      } catch (_) {
        if ((await failStuck(user, job, { force: true })).claimed) n++;
        continue;
      }
    }
    if ((await failStuck(user, job)).claimed) {
      if (!job.run_id) await dropPlaceholderUsage(job.params && job.params.usage_id).catch(() => {});
      n++;
    }
  }
  return n;
}
async function limitPublic(req, action) {
  const ip = rate.clientIp(req);
  const seen = rate.peek(ip, action);
  if (!seen.ok) return seen;
  if (L.dbInfo().configured) {
    try {
      const db = await rate.allowDb(L.q, ip, action);
      if (!db.ok) return db;
    } catch (_) { /* the shared count is down; the memory cap still applies */ }
  }
  return rate.allow(ip, action);
}
function tooMany(res, action, hit) {
  const retry = Math.max(1, hit.retry || 60);
  const name = { street: 'street list', parcel: 'assessor card', lookup: 'address lookup', listings: 'listings page', layers: 'public map layer' }[action] || action;
  res.setHeader('Retry-After', String(retry));
  res.status(429).json({ error: `Too many ${name} requests from this network. Try again in about ${retry} seconds.` });
}
const baseUrl = origin => (L.env('APP_URL') || origin || '').replace(/\/$/, '');
async function checkout(user, sku, origin, native) {
  const plan = L.PLANS[sku]; if (!plan) throw Object.assign(new Error('Unknown plan.'), { status: 400 });
  if (L.isOwner(user.email)) throw Object.assign(new Error('Owner accounts already have unlimited credits — sign in with a different email to test a purchase.'), { status: 400 });
  let prof = await L.refreshSubscription(await L.getProfile(user));
  // Already subscribed: switching editions changes the existing subscription instead of starting a second one.
  if (plan.kind === 'plan' && prof.stripe_subscription_id) return changePlan(user, prof, sku);
  const price = await L.ensurePrice(sku);
  const base = baseUrl(origin), tail = native ? '&native=1' : '';
  // Tie the Checkout (and its Stripe Customer) to both Landscape user_id and Supabase auth.users id when present.
  const meta = { user_id: user.id, sku, credits: String(plan.credits) };
  if (prof.auth_user_id) meta.auth_user_id = String(prof.auth_user_id);
  const body = {
    mode: plan.kind === 'plan' ? 'subscription' : 'payment',
    success_url: `${base}/?paid=${sku}&session_id={CHECKOUT_SESSION_ID}${tail}`, cancel_url: `${base}/?canceled=1${tail}`,
    client_reference_id: user.id, metadata: meta,
    line_items: { 0: { quantity: 1, price } },
    allow_promotion_codes: 'true',
  };
  if (plan.kind === 'plan') body.subscription_data = { metadata: Object.assign({}, meta) };
  else { body.payment_intent_data = { metadata: Object.assign({}, meta) }; }
  const withCustomer = c => Object.assign({}, body, { customer: c });
  let s;
  try {
    const customer = await L.ensureStripeCustomer(prof, user);
    s = await L.stripe('checkout/sessions', withCustomer(customer));
  } catch (e) {
    // A customer id saved under the other Stripe mode (test vs live) does not exist here: start fresh.
    if (!(prof.stripe_customer_id && e.stripe && e.stripe.code === 'resource_missing')) throw e;
    await L.q`update profiles set stripe_customer_id = null where user_id = ${user.id}`;
    prof = await L.getProfile(user);
    const customer = await L.ensureStripeCustomer(prof, user);
    s = await L.stripe('checkout/sessions', withCustomer(customer));
  }
  await L.rememberCheckout(user.id, s.id).catch(() => {});
  return { url: s.url };
}
// Upgrade: charged now for the new edition less a credit for the unused part of the current month, a fresh month starts and the new allowance is filled at once.
// Downgrade: the lower price starts at the next renewal; this month's credits stay.
async function changePlan(user, prof, sku) {
  const target = L.PLANS[sku];
  const sub = await L.stripe(`subscriptions/${prof.stripe_subscription_id}`, null, 'GET');
  const per = L.subPeriod(sub), current = L.skuOfPrice(per.price) || prof.plan;
  if (['canceled', 'unpaid', 'incomplete_expired'].includes(sub.status)) { await L.syncSubscription(user.id, sub); throw Object.assign(new Error('Your last subscription has ended — choose the edition again to start a new one.'), { status: 409 }); }
  if (current === sku && !sub.cancel_at_period_end) throw Object.assign(new Error(`You are already on the ${target.label}.`), { status: 400 });
  if (sub.status !== 'active' && sub.status !== 'trialing') throw Object.assign(new Error('Your last payment did not go through. Open "Manage billing" to update your card, then change edition.'), { status: 402 });
  const price = await L.ensurePrice(sku);
  const up = (target.rank || 0) > ((L.PLANS[current] && L.PLANS[current].rank) || 0);
  const subMeta = { user_id: user.id, sku }; if (prof.auth_user_id) subMeta.auth_user_id = String(prof.auth_user_id);
  const body = { items: { 0: { id: per.item, price } }, metadata: subMeta, cancel_at_period_end: 'false' };
  if (current === sku) { delete body.items; }                       // same edition, just undo a pending cancellation
  else if (up) Object.assign(body, { proration_behavior: 'always_invoice', billing_cycle_anchor: 'now', payment_behavior: 'error_if_incomplete' });
  else body.proration_behavior = 'none';
  let updated;
  try { updated = await L.stripe(`subscriptions/${sub.id}`, body); }
  catch (e) { if (e.stripe && (e.stripe.type === 'card_error' || e.stripeStatus === 402)) throw Object.assign(new Error('Your card was declined for the upgrade. Open "Manage billing" to update it, then try again.'), { status: 402 }); throw e; }
  await L.syncSubscription(user.id, updated);
  const me = L.publicProfile(await L.getProfile(user), user);
  const message = current === sku ? `Your ${target.label} will keep renewing.` : up ? `You are now on the ${target.label} — ${target.credits} credits are ready.` : `Switched to the ${target.label}. You keep this month's credits; the new price starts at your next renewal.`;
  return { changed: true, message, me };
}
// Back from Stripe Checkout: confirm the payment straight away rather than waiting on the webhook.
async function checkoutConfirm(user, sessionId) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(String(sessionId || ''))) throw Object.assign(new Error('That payment reference is not valid.'), { status: 400 });
  const out = await L.fulfillSession(await L.stripe(`checkout/sessions/${sessionId}`, null, 'GET'), user.id);
  return { ok: out.ok, pending: !out.ok, me: L.publicProfile(await L.getProfile(user), user) };
}
async function portal(user, origin) {
  const prof = await L.getProfile(user);
  if (!prof.stripe_customer_id) throw Object.assign(new Error('No payments on file yet.'), { status: 400 });
  const args = { customer: prof.stripe_customer_id, return_url: baseUrl(origin) + '/' };
  try { return { url: (await L.stripe('billing_portal/sessions', args)).url }; }
  catch (e) {
    // Stripe needs its customer portal settings saved once; if nobody has done that in the dashboard, save sensible ones here.
    if (!/configuration/i.test(e.message)) throw e;
    const key = `stripe_portal:${L.stripeMode()}`;
    let cfg = (await L.q`select value from meta where key = ${key}`)[0];
    if (!cfg) {
      const made = await L.stripe('billing_portal/configurations', { business_profile: { headline: 'Landscape — manage your subscription' }, features: { invoice_history: { enabled: 'true' }, payment_method_update: { enabled: 'true' }, subscription_cancel: { enabled: 'true', mode: 'at_period_end' } } });
      await L.q`insert into meta (key, value) values (${key}, ${made.id}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
      cfg = { value: made.id };
    }
    return { url: (await L.stripe('billing_portal/sessions', Object.assign({ configuration: cfg.value }, args))).url };
  }
}

const AI_SYSTEM = `You are Landscape's deal assistant for land and home buyers and their agents in the United States.
You help interpret public property records, sell-likelihood signals, and creative offer structures.
Rules:
- Stay factual about numbers the user supplies. Do not invent comps, sale prices, owner intent, or legal conclusions.
- Owner names and mailing addresses are public record and are for purchase inquiries only — never suggest spam marketing lists.
- Prefer plain, direct language a buyer would mail or say on a call.
- If data is thin, say what is missing and what to verify with the town, title, or attorney.
- You are not a lawyer, realtor, or tax advisor; flag when counsel is needed.`;

function parcelContext(b, { forLetter = false } = {}) {
  const p = b.parcel || {};
  const scores = b.scores || {};
  const of = Array.isArray(b.offers) ? b.offers : [];
  const ctx = {
    mode: b.mode === 'agent' ? 'agent' : 'buyer',
    parcel: {
      address: p.address, town: p.town, listed: !!p.listed, ask: p.ask, acres: p.acres, sqft: p.sqft, beds: p.beds,
      assessed_land: p.assessed_land, assessed_total: p.assessed_total, zoning: p.zoning, wetlands: p.wetlands,
      utilities: p.utilities, road: p.road, conservation: p.conservation, dom: p.dom, owner: p.owner,
      owner_mail: p.owner_mail, year_acquired: p.year_acquired, price_paid: p.price_paid, how_acquired: p.how_acquired,
      tax: p.tax, notes: p.notes, land_use: p.land_use,
    },
    scores: {
      deal: scores.deal, sell: scores.sell, combo: scores.combo, deal_why: scores.deal_why || [], sell_why: scores.sell_why || [],
      flags: scores.flags || [], market: scores.market || null, price: scores.price || null,
    },
    offers: of.slice(0, 8).map(o => ({ title: o.t || o.title, why: o.why, terms: o.terms })),
  };
  // Letter polish needs the sender block already present in the draft; only pass contact fields then.
  if (forLetter) {
    ctx.settings = {
      name: (b.settings && b.settings.name) || '',
      brok: (b.settings && b.settings.brok) || '',
      phone: (b.settings && b.settings.phone) || '',
      email: (b.settings && b.settings.email) || '',
      addr: (b.settings && b.settings.addr) || '',
      client: (b.settings && b.settings.client) || '',
    };
    ctx.draft_letter = b.draft_letter || null;
  }
  return ctx;
}

async function aiBrief(user, b) {
  await L.guardAi(user);
  const ctx = parcelContext(b, { forLetter: false });
  const out = await L.claudeComplete({
    system: AI_SYSTEM,
    maxTokens: 1600,
    user: `Write a concise deal brief for this parcel. Use short sections with these exact headings:
## Snapshot
## Why they might sell
## Best approach
## Risks to verify
## First move

Ground every recommendation in the JSON below. Prefer one primary offer structure and mention one backup.
JSON:
${JSON.stringify(ctx)}`,
  });
  await L.recordUsage(user, 'ai', L.COST.ai_call, 1).catch(() => null);
  return { text: out.text, model: out.model };
}

async function aiLetter(user, b) {
  await L.guardAi(user);
  const ctx = parcelContext(b, { forLetter: true });
  if (!ctx.draft_letter) throw Object.assign(new Error('draft_letter is required'), { status: 400 });
  const out = await L.claudeComplete({
    system: AI_SYSTEM,
    maxTokens: 1200,
    user: `Polish this off-market outreach letter. Keep it one page, warm, and direct. Preserve the sender's name, contact lines, and the property address. Do not invent a purchase price unless the draft already states one. Do not add marketing-list language. Return only the finished letter body as plain text (no markdown fences).
JSON context:
${JSON.stringify(ctx)}

Draft letter:
${ctx.draft_letter}`,
  });
  await L.recordUsage(user, 'ai', L.COST.ai_call, 1).catch(() => null);
  return { text: out.text, model: out.model };
}

async function aiProposal(user, b) {
  await L.guardAi(user, 'proposal');
  const ctx = parcelContext(b, { forLetter: !!b.draft_letter });
  if (b.draft_letter) ctx.draft_letter = b.draft_letter;
  const out = await L.claudeComplete({
    system: AI_SYSTEM,
    maxTokens: 2000,
    user: `Write a one-page offer proposal a buyer or agent can paste into a PDF or email. Use these exact headings:
## Property
## Market & numbers (only use figures from the JSON; say "unknown" when missing)
## Why they may sell
## Recommended offer structure
## Backup structure
## Risks & diligence
## Suggested outreach (short paragraph; optional letter polish if a draft is present)

Do not invent comps, prices, or owner intent. Prefer the strongest offer from the JSON offers list as primary.
JSON:
${JSON.stringify(ctx)}`,
  });
  await L.recordUsage(user, 'ai', L.COST.ai_call, 1).catch(() => null);
  return { text: out.text, model: out.model };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization'); res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const town = (b.town || '').trim(), st = (b.state || 'NH').trim() || 'NH';
    const origin = req.headers.origin || (req.headers.host ? `https://${req.headers.host}` : '');
    switch (b.action) {
      // ---- free: assessor cards ----
      case 'street': {
        const hit = await limitPublic(req, 'street'); if (!hit.ok) return tooMany(res, 'street', hit);
        if (!town) return res.status(400).json({ error: 'town is required' });
        return res.json({ parcels: parseStreet(await fetchStreet(town, st, b.street)) });
      }
      case 'parcel': {
        const hit = await limitPublic(req, 'parcel'); if (!hit.ok) return tooMany(res, 'parcel', hit);
        if (!town) return res.status(400).json({ error: 'town is required' });
        return res.json(await parcel(town, st, String(b.pid)));
      }
      case 'lookup': {
        const hit = await limitPublic(req, 'lookup'); if (!hit.ok) return tooMany(res, 'lookup', hit);
        if (!town) return res.status(400).json({ error: 'town is required' });
        const { num, street } = splitAddr(b.address || ''); const list = parseStreet(await fetchStreet(town, st, street)); const want = (num + ' ' + street).trim();
        const hitAddr = list.find(p => p.address.toUpperCase() === want) || list.find(p => p.address.toUpperCase().startsWith(num + ' ') && p.address.toUpperCase().includes(street));
        if (!hitAddr) return res.status(404).json({ error: 'No assessor card found for ' + want, candidates: list.slice(0, 20) });
        return res.json(await parcel(town, st, hitAddr.pid));
      }
      // ---- free: listings from any public listings page ----
      case 'listings': {
        const hit = await limitPublic(req, 'listings'); if (!hit.ok) return tooMany(res, 'listings', hit);
        return res.json({ listings: await listings(b.url) });
      }
      case 'place_layers': {
        const hit = await limitPublic(req, 'layers'); if (!hit.ok) return tooMany(res, 'layers', hit);
        if (!layersApi.layersEnabled()) return res.json({ available: false, notice: 'Public map layers are turned off.', layers: [] });
        const out = await layersApi.placeContext({
          address: b.address, lon: b.lon, lat: b.lat, state: b.state, county: b.county, city: b.city || b.town,
        }, { fetchImpl: publicJson });
        return res.json(out);
      }
      // ---- account ----
      case 'auth_config': return res.json(await L.getSupabaseAuthConfig());
      case 'login_start': return res.json(await L.startLogin(b.email));
      case 'login_verify': { const { token, profile } = await L.verifyLogin(b.email, b.code); return res.json({ token, me: L.publicProfile(profile, { email: profile.email }) }); }
      case 'login_oauth': { const { token, profile } = await L.loginWithSupabase(b.access_token); return res.json({ token, me: L.publicProfile(profile, { email: profile.email }) }); }
      case 'logout': await L.logout(req); return res.json({ ok: true });
      case 'me': { const u = await requireUser(req); return res.json(L.publicProfile(await L.refreshSubscription(await L.claimCheckouts(await L.getProfile(u))), u)); }
      case 'plans': return res.json(L.pricing());
      case 'checkout': { const u = await requireUser(req); return res.json(await checkout(u, b.sku, origin, !!b.native)); }
      case 'checkout_confirm': { const u = await requireUser(req); return res.json(await checkoutConfirm(u, b.session_id)); }
      case 'portal': { const u = await requireUser(req); return res.json(await portal(u, origin)); }
      // ---- nationwide: coverage + free preview ----
      case 'coverage': { const en = L.nationwideEnabled(); if (!en.ok) return res.status(503).json({ error: 'Nationwide search is not available right now.' }); const fresh = !(coverageCache.rows && Date.now() - coverageCache.at < 24 * 3600e3); const rows = await coverage(); if (fresh) await L.recordUsage(null, 'coverage', L.COST.run_overhead).catch(() => {}); return res.json({ coverage: rows, env: L.vercelEnv() }); }
      case 'usage': { const u = await requireUser(req); if (!L.isOwner(u.email)) return res.status(403).json({ error: 'Owner only.' }); return res.json(await L.usageSummary()); }
      case 'search_jobs': {
        const u = await requireUser(req);
        const released = await releaseStuckSearches(u);
        const jobs = await L.q`select id, status, reserved, records, notice, ref, created_at from searches where user_id = ${u.id} order by id desc limit 8`;
        for (const job of jobs) {
          if (job.status === 'failed') await retryRefund(u, job);
          else if (job.status === 'done') await retryShortRefund(u, job);
        }
        const prof = await L.getProfile(u);
        return res.json({
          released,
          credits: L.isOwner(u.email) ? 999999 : prof.credits,
          jobs: jobs.map(j => ({ id: Number(j.id), status: j.status, reserved: j.reserved, records: j.records, notice: j.notice, created_at: j.created_at })),
        });
      }
      case 'preview': {
        const u = await requireUser(req);
        if (!L.env('APIFY_TOKEN')) return res.status(503).json({ error: 'Preview counts use county rolls, and those are not connected right now.' });
        await L.guard(u, 'preview', L.COST.run_overhead);
        await L.recordUsage(u, 'preview', L.COST.run_overhead);
        const items = await L.apifyRunSync(EXPORT_ACTOR, exportInput(b, 1, true), { timeout: 120, maxTotalChargeUsd: 0.05 });
        const notice = items.find(i => i.notice_type || i.notice); const cnt = items.find(i => i.count != null || i.matching != null || i.estimated_rows != null || i.total != null);
        const n = cnt ? (cnt.count ?? cnt.matching ?? cnt.estimated_rows ?? cnt.total) : null;
        return res.json({ count: n, basis: cnt && (cnt.count_basis || cnt.basis) || null, notice: notice ? notice.notice : null, notice_type: notice ? notice.notice_type : null, raw: items.slice(0, 3) });
      }
      // ---- paid: nationwide search, 1 credit per parcel record returned. start → poll ----
      case 'search_start': {
        const u = await requireUser(req);
        const count = Math.max(1, Math.min(100, parseInt(b.count) || 20));
        await releaseStuckSearches(u);
        const apifyOn = !!L.env('APIFY_TOKEN');
        const worst = count * L.COST.export_row + L.COST.run_overhead;
        await L.guard(u, 'search', 0);
        const ref = `job/${u.id}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        await spend(u, count, ref);
        let jobId = null;
        let usageId = null;
        let closed = false;
        try {
          const started = await L.beginNationwideSearch(u, count, ref);
          jobId = started.searchId;
          usageId = started.usageId;
          let via = null;
          if (L.env('REGRID_API_KEY')) {
            const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
            const spent = await L.regridSpend(month);
            via = await parcelsApi.searchArea(b, count, {
              token: L.env('REGRID_API_KEY'), cache: parcelsApi.dbCache(L.q), monthSpend: spent.usd,
              claim: (n) => L.claimRegridRecords(u, n), settle: (id, records, cost) => L.settleUsage(id, cost, records),
            });
          }
          if (via && via.ok) {
            const charged = Math.min(count, via.parcels.length);
            const notice = via.notice || (via.parcels.length ? null : 'No parcels matched those filters.');
            const wrote = await L.q`update searches set status = 'done', records = ${charged}, result = ${JSON.stringify(via.parcels)}::jsonb, notice = ${notice}, updated_at = now() where id = ${jobId} and user_id = ${u.id} and status = 'running' returning id`;
            if (!wrote.length) throw Object.assign(new Error('That search was already closed.'), { status: 409 });
            closed = true;
            if (charged < count && !L.isOwner(u.email)) await refund(u, count - charged, ref);
            if (via.usageId) await L.q`update usage_events set job_id = ${jobId} where id = ${via.usageId}`.catch(() => {});
            else await L.recordUsage(u, 'regrid', via.cost || 0, via.fetched || 0).catch(() => null);
            return res.json({ job: jobId, status: 'done', source: 'regrid' });
          }
          if (!apifyOn) {
            const why = (via && via.notice) || 'Regrid did not return records.';
            throw Object.assign(new Error(why + ' County rolls are not connected right now. Your credits were returned.'), { status: 503 });
          }
          await L.guard(u, 'search', worst, { hold: true });
          const input = exportInput(b, count, false);
          const run = await L.apifyStart(EXPORT_ACTOR, input, { timeout: 600, maxTotalChargeUsd: Math.round((count * EXPORT_COST + 0.1) * 100) / 100 });
          const fallback = via && via.reason && via.reason !== 'unset' ? (via.notice || 'County rolls were used instead.') : null;
          const params = { state: b.state, county: b.county, city: b.city, zip: b.zip, land_use: b.land_use, absentee_only: !!b.absentee_only, owner_type: b.owner_type, min_value: b.min_value, max_value: b.max_value, fallback: via && via.reason || null, fallback_notice: fallback, usage_id: usageId };
          const wrote = await L.q`update searches set kind = 'export', run_id = ${run.id}, dataset_id = ${run.defaultDatasetId}, notice = ${fallback}, params = ${JSON.stringify(params)}::jsonb, updated_at = now() where id = ${jobId} and user_id = ${u.id} and status = 'running' returning id`;
          if (!wrote.length) throw Object.assign(new Error('That search was already closed.'), { status: 409 });
          closed = true;
          await L.settleUsage(usageId, worst, count).catch(() => {});
          return res.json({ job: jobId, status: 'running', notice: fallback, source: fallback ? 'county' : null });
        } catch (e) {
          if (jobId && !closed) await L.q`update searches set status = 'failed', notice = ${String(e && e.message || 'This search did not finish.')}, updated_at = now() where id = ${jobId} and user_id = ${u.id} and status = 'running'`.catch(() => {});
          if (!closed) {
            await dropPlaceholderUsage(usageId).catch(() => {});
            await refund(u, count, ref).catch(() => {});
          }
          throw e;
        }
      }
      case 'search_poll': {
        const u = await requireUser(req);
        const rows = await L.q`select * from searches where id = ${parseInt(b.job) || 0} and user_id = ${u.id}`; let job = rows && rows[0];
        if (!job) return res.status(404).json({ error: 'Search not found.' });
        if (job.status === 'done') { await retryShortRefund(u, job); return res.json({ status: 'done', parcels: job.result || [], charged: job.records, requested: job.reserved, notice: job.notice || null }); }
        if (job.status === 'failed') { await retryRefund(u, job); return res.status(502).json({ error: job.notice || 'That search failed and your credits were returned.' }); }
        // Another request is writing the result. A claim older than 10 minutes is treated as abandoned.
        if (job.status === 'settling' && job.updated_at && Date.now() - new Date(job.updated_at).getTime() < 10 * 60 * 1000) return res.json({ status: 'running' });
        let run;
        try { run = await L.apifyRun(job.run_id); }
        catch (e) {
          if (Date.now() - new Date(job.created_at).getTime() > STUCK_MS) {
            const out = await failStuck(u, job);
            if (!out.claimed) {
              const again = (await L.q`select * from searches where id = ${job.id} and user_id = ${u.id}`)[0];
              if (again && again.status === 'done') return res.json(doneBody(again));
              if (again && again.status === 'failed') { await retryRefund(u, again); return res.status(502).json({ error: again.notice || 'That search failed and your credits were returned.' }); }
              return res.json({ status: 'running' });
            }
            return res.status(502).json({ error: out.notice });
          }
          throw e;
        }
        if (['READY', 'RUNNING'].includes(run.status)) {
          if (Date.now() - new Date(job.created_at).getTime() > STUCK_MS) {
            const out = await failStuck(u, job);
            if (!out.claimed) {
              const again = (await L.q`select * from searches where id = ${job.id} and user_id = ${u.id}`)[0];
              if (again && again.status === 'done') return res.json(doneBody(again));
              if (again && again.status === 'failed') { await retryRefund(u, again); return res.status(502).json({ error: again.notice || 'That search failed and your credits were returned.' }); }
              return res.json({ status: 'running', started: run.startedAt });
            }
            return res.status(502).json({ error: out.notice });
          }
          return res.json({ status: 'running', started: run.startedAt });
        }
        if (run.status !== 'SUCCEEDED') {
          const notice = `The records source did not finish (${run.status}). Your ${job.reserved} credits were returned.`;
          const claimed = await L.q`update searches set status = 'failed', records = 0, notice = ${notice}, updated_at = now() where id = ${job.id} and user_id = ${u.id} and status = 'running' returning id`;
          if (claimed.length) {
            if (!L.isOwner(u.email) && !(await hasRefund(u, job.ref))) await refund(u, job.reserved, job.ref);
          } else {
            const again = (await L.q`select * from searches where id = ${job.id} and user_id = ${u.id}`)[0];
            if (again && again.status === 'done') return res.json(doneBody(again));
            if (again && again.status === 'failed') { await retryRefund(u, again); return res.status(502).json({ error: again.notice || notice }); }
            if (again && again.status === 'settling') {
              const age = Date.now() - new Date(again.updated_at || again.created_at).getTime();
              if (age > STUCK_MS) {
                const out = await failStuck(u, again);
                if (out.claimed) return res.status(502).json({ error: out.notice });
              }
              return res.json({ status: 'running' });
            }
          }
          const usageId = job.params && job.params.usage_id;
          if (usageId) await L.settleUsage(usageId, L.COST.run_overhead, 0).catch(() => {});
          return res.status(502).json({ error: notice });
        }
        const finished = await finishSucceeded(u, job, run);
        if (finished) return res.json(finished);
        const again = (await L.q`select * from searches where id = ${job.id} and user_id = ${u.id}`)[0];
        if (again && again.status === 'done') return res.json(doneBody(again, L.isOwner(u.email) ? 999999 : (await L.getProfile(u)).credits));
        if (again && again.status === 'failed') { await retryRefund(u, again); return res.status(502).json({ error: again.notice || 'That search failed and your credits were returned.' }); }
        return res.json({ status: 'running' });
      }
      // ---- paid: one address anywhere in the U.S. (1 credit if found) ----
      case 'lookup_us': {
        const u = await requireUser(req);
        const addr = String(b.address || '').trim(); if (!addr) return res.status(400).json({ error: 'address is required' });
        const apifyOn = !!L.env('APIFY_TOKEN');
        await L.guard(u, 'lookup', 0);
        const ref = `lookup/${u.id}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        await spend(u, 1, ref);
        let kept = false;
        let usageId = null;
        try {
          const started = await L.beginLookup(u);
          usageId = started.usageId;
          if (L.env('REGRID_API_KEY')) {
            const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
            const spent = await L.regridSpend(month);
            const hit = await parcelsApi.lookupAddress(addr, {
              token: L.env('REGRID_API_KEY'), cache: parcelsApi.dbCache(L.q), monthSpend: spent.usd,
              claim: (n) => L.claimRegridRecords(u, n), settle: (id, records, cost) => L.settleUsage(id, cost, records),
            });
            if (hit.ok && hit.parcel) {
              if (!hit.usageId) await L.recordUsage(u, 'regrid', hit.cost || 0, hit.fetched || 0).catch(() => {});
              kept = true;
              return res.json(hit.parcel);
            }
            if (!apifyOn) {
              const why = hit.notice || 'Regrid did not return that address.';
              throw Object.assign(new Error(why + ' County rolls are not connected right now. Your credit was returned.'), { status: 503 });
            }
          }
          if (!apifyOn) throw Object.assign(new Error('County rolls are not connected right now. Your credit was returned.'), { status: 503 });
          await L.guard(u, 'lookup', L.COST.lookup_row + L.COST.run_overhead, { hold: true });
          await L.settleUsage(usageId, L.COST.lookup_row + L.COST.run_overhead, 1);
          let items;
          try { items = await L.apifyRunSync(LOOKUP_ACTOR, { addresses: [addr], includeHistory: true, maxRecords: 1 }, { timeout: 120, maxTotalChargeUsd: 0.1 }); }
          catch (e) { if (usageId) await L.settleUsage(usageId, L.COST.run_overhead, 0).catch(() => {}); throw e; }
          const rec = items.map(mapLookupRow).filter(Boolean)[0];
          if (!rec) { if (usageId) await L.settleUsage(usageId, L.COST.run_overhead, 0).catch(() => {}); const miss = items[0] || {}; throw Object.assign(new Error(miss.error || (miss.status === 'not_covered' ? 'That county is not covered yet. Your credit was returned.' : 'No record found for that address. Your credit was returned.')), { status: 404 }); }
          rec.source_name = rec.source_name || 'County roll';
          rec.pulled_at = rec.pulled_at || new Date().toISOString().slice(0, 10);
          kept = true;
          return res.json(rec);
        } catch (e) {
          if (!kept) {
            await dropPlaceholderUsage(usageId).catch(() => {});
            await refund(u, 1, ref).catch(() => {});
          }
          throw e;
        }
      }
      // ---- Claude assist (Anthropic): deal brief + letter polish; sign-in + daily AI cap ----
      case 'ai_brief': { const u = await requireUser(req); return res.json(await aiBrief(u, b)); }
      case 'ai_letter': { const u = await requireUser(req); return res.json(await aiLetter(u, b)); }
      case 'ai_proposal': { const u = await requireUser(req); return res.json(await aiProposal(u, b)); }
      default: return res.status(400).json({ error: 'unknown action' });
    }
  } catch (e) { return res.status(e.status || 500).json({ error: String(e && e.message || e) }); }
};
module.exports.parseListings = parseListings;
module.exports.mapExportRow = mapExportRow;
module.exports.exportInput = exportInput;
