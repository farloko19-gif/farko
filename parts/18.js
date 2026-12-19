
/* ==================================================================== monitor
   A world view of public events, built only from free sources: GDELT's document
   API for the headlines, grouped into five layers. No video, no paid feed, and
   every item keeps its source and its timestamp. */

const MONITOR_LAYERS = [
  { id: 'cyber', label: 'cyber incidents', q: '(cyberattack OR ransomware OR "data breach")' },
  { id: 'outage', label: 'outages', q: '(outage OR blackout OR "service down")' },
  { id: 'conflict', label: 'conflict events', q: '(conflict OR airstrike OR offensive)' },
  { id: 'disaster', label: 'natural disasters', q: '(earthquake OR flood OR wildfire OR hurricane)' },
  { id: 'infrastructure', label: 'infrastructure', q: '("undersea cable" OR pipeline OR "port closure" OR "airport shutdown")' },
];

/* centroids for the countries that actually show up in GDELT's sourcecountry
   field. Unknown codes are kept in the list but never plotted, which is honest:
   a missing dot is a missing coordinate, not a missing event. */
const CC = {
  US: [39.8, -98.6], GB: [54.0, -2.0], CA: [56.1, -106.3], AU: [-25.3, 133.8], DE: [51.2, 10.4],
  FR: [46.2, 2.2], IT: [41.9, 12.6], ES: [40.5, -3.7], NL: [52.1, 5.3], BE: [50.5, 4.5],
  CH: [46.8, 8.2], AT: [47.5, 14.6], SE: [60.1, 18.6], NO: [60.5, 8.5], DK: [56.3, 9.5],
  FI: [61.9, 25.7], PL: [51.9, 19.1], CZ: [49.8, 15.5], RO: [45.9, 24.9], GR: [39.1, 21.8],
  TR: [38.9, 35.2], RU: [61.5, 105.3], UA: [48.4, 31.2], BY: [53.7, 27.9], KZ: [48.0, 66.9],
  CN: [35.9, 104.2], JP: [36.2, 138.3], KR: [35.9, 127.8], IN: [20.6, 79.0], PK: [30.4, 69.3],
  BD: [23.7, 90.4], ID: [-0.8, 113.9], MY: [4.2, 101.9], SG: [1.35, 103.8], TH: [15.9, 100.9],
  VN: [14.1, 108.3], PH: [12.9, 121.8], TW: [23.7, 121.0], HK: [22.3, 114.2], AE: [23.4, 53.8],
  SA: [23.9, 45.1], QA: [25.3, 51.2], KW: [29.3, 47.5], BH: [26.1, 50.6], OM: [21.5, 55.9],
  JO: [30.6, 36.2], LB: [33.9, 35.9], IL: [31.0, 34.9], IQ: [33.2, 43.7], IR: [32.4, 53.7],
  SY: [34.8, 39.0], YE: [15.6, 48.5], EG: [26.8, 30.8], LY: [26.3, 17.2], TN: [33.9, 9.5],
  DZ: [28.0, 1.7], MA: [31.8, -7.1], SD: [15.5, 30.2], ET: [9.1, 40.5], KE: [-0.02, 37.9],
  NG: [9.1, 8.7], GH: [7.9, -1.0], ZA: [-30.6, 22.9], BR: [-14.2, -51.9], AR: [-38.4, -63.6],
  CL: [-35.7, -71.5], CO: [4.6, -74.3], PE: [-9.2, -75.0], MX: [23.6, -102.6], VE: [6.4, -66.6],
  CU: [21.5, -77.8], NZ: [-40.9, 174.9],
};


/* GDELT reports the reporting outlet's country by name, not by code, so the
   plot is keyed by name and falls back to the code table above. */
const PLACES = {
  'united states': [39.8, -98.6], 'united kingdom': [54.0, -2.0], 'canada': [56.1, -106.3],
  'australia': [-25.3, 133.8], 'germany': [51.2, 10.4], 'france': [46.2, 2.2], 'italy': [41.9, 12.6],
  'spain': [40.5, -3.7], 'netherlands': [52.1, 5.3], 'belgium': [50.5, 4.5], 'switzerland': [46.8, 8.2],
  'austria': [47.5, 14.6], 'sweden': [60.1, 18.6], 'norway': [60.5, 8.5], 'denmark': [56.3, 9.5],
  'finland': [61.9, 25.7], 'poland': [51.9, 19.1], 'czech republic': [49.8, 15.5], 'romania': [45.9, 24.9],
  'greece': [39.1, 21.8], 'turkey': [38.9, 35.2], 'russia': [61.5, 105.3], 'ukraine': [48.4, 31.2],
  'belarus': [53.7, 27.9], 'kazakhstan': [48.0, 66.9], 'china': [35.9, 104.2], 'japan': [36.2, 138.3],
  'south korea': [35.9, 127.8], 'india': [20.6, 79.0], 'pakistan': [30.4, 69.3], 'bangladesh': [23.7, 90.4],
  'indonesia': [-0.8, 113.9], 'malaysia': [4.2, 101.9], 'singapore': [1.35, 103.8], 'thailand': [15.9, 100.9],
  'vietnam': [14.1, 108.3], 'philippines': [12.9, 121.8], 'taiwan': [23.7, 121.0], 'hong kong': [22.3, 114.2],
  'united arab emirates': [23.4, 53.8], 'saudi arabia': [23.9, 45.1], 'qatar': [25.3, 51.2], 'kuwait': [29.3, 47.5],
  'bahrain': [26.1, 50.6], 'oman': [21.5, 55.9], 'jordan': [30.6, 36.2], 'lebanon': [33.9, 35.9],
  'israel': [31.0, 34.9], 'iraq': [33.2, 43.7], 'iran': [32.4, 53.7], 'syria': [34.8, 39.0], 'yemen': [15.6, 48.5],
  'egypt': [26.8, 30.8], 'libya': [26.3, 17.2], 'tunisia': [33.9, 9.5], 'algeria': [28.0, 1.7], 'morocco': [31.8, -7.1],
  'sudan': [15.5, 30.2], 'ethiopia': [9.1, 40.5], 'kenya': [-0.02, 37.9], 'nigeria': [9.1, 8.7], 'ghana': [7.9, -1.0],
  'south africa': [-30.6, 22.9], 'brazil': [-14.2, -51.9], 'argentina': [-38.4, -63.6], 'chile': [-35.7, -71.5],
  'colombia': [4.6, -74.3], 'peru': [-9.2, -75.0], 'mexico': [23.6, -102.6], 'venezuela': [6.4, -66.6],
  'cuba': [21.5, -77.8], 'jamaica': [18.1, -77.3], 'suriname': [3.9, -56.0], 'ireland': [53.4, -8.2],
  'new zealand': [-40.9, 174.9], 'portugal': [39.4, -8.2], 'hungary': [47.2, 19.5], 'bulgaria': [42.7, 25.5],
};

function placeOf(name) {
  if (!name) return null;
  const k = String(name).toLowerCase().trim();
  if (PLACES[k]) return PLACES[k];
  if (CC[String(name).toUpperCase()]) return CC[String(name).toUpperCase()];
  return null;
}

async function monitorFeed(env) {
  /* The feed is built off-edge by tools/build-monitor.mjs, because GDELT rate-limits
     shared edge addresses. The worker reads the stored copy and reports its age; a
     feed older than MONITOR_MAX_AGE_H makes every layer say so. */
  const MONITOR_MAX_AGE_H = 12;
  const url = 'https://shadowmap-bod.pages.dev/monitor/feed.json';
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  let feed = null;
  if (cache) {
    const hit = await cache.match(url).catch(() => null);
    if (hit) { try { feed = await hit.json(); } catch (e) {} }
  }
  if (!feed) {
    const r = await timed(url, { headers: { accept: 'application/json' } }, 8000);
    if (!r.ok) throw new Error('the stored monitor feed answered HTTP ' + r.status);
    feed = await r.json();
    if (cache) { try { await cache.put(url, new Response(JSON.stringify(feed), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=900' } })); } catch (e) {} }
  }
  const ageH = (Date.now() - Date.parse(feed.generated || 0)) / 3600000;
  const stale = !isFinite(ageH) || ageH > MONITOR_MAX_AGE_H;
  const items = (feed.items || []).slice();
  const out = { generated: feed.generated, source: feed.source || 'GDELT document API', items: [], layers: [], countries: {}, missing: [], stale, ageHours: isFinite(ageH) ? Math.round(ageH * 10) / 10 : null };
  out.items = stale ? [] : items;
  for (const L of MONITOR_LAYERS) {
    const n = out.items.filter((x) => x.layer === L.id).length;
    out.layers.push({ id: L.id, label: L.label, status: stale ? 'stale' : (n ? 'ok' : 'no-match'), note: stale ? 'the stored feed is ' + Math.round(ageH) + ' h old' : null, count: n });
  }
  if (stale) out.missing.push({ layer: 'all', status: 'stale', note: 'stored feed is ' + Math.round(ageH) + ' h old' });
  /* the builder records whether its last attempt answered, and when this source last did.
     A source that did not answer is named here, with both times, in the place its items
     would have been: a monitor that quietly loses a source reads as a quieter world. */
  let srcState = null;
  try {
    const sr = await timed('https://shadowmap-bod.pages.dev/monitor/state.json', { headers: { accept: 'application/json' } }, 8000);
    if (sr.ok) srcState = await sr.json();
  } catch (e) { srcState = null; }
  if (srcState && srcState.ok === false) {
    const at = (iso) => { const d = new Date(iso); return isNaN(d.getTime()) ? 'an unrecorded time' : d.toISOString().slice(11, 16) + ' UTC'; };
    out.missing.push({
      layer: 'source',
      status: 'not-answered',
      source: srcState.source || 'GDELT',
      lastAttemptAt: srcState.lastAttemptAt || null,
      lastAnsweredAt: srcState.lastAnsweredAt || null,
      line: (srcState.source || 'GDELT') + ' did not answer at ' + at(srcState.lastAttemptAt) + '. The items here are from ' + (srcState.lastAnsweredAt ? at(srcState.lastAnsweredAt) : 'before that') + (typeof srcState.lastItems === 'number' ? ' (' + srcState.lastItems + ' stories)' : '') + '. This hour is missing, not quiet.',
    });
  }
  for (const it of out.items) if (it.country) out.countries[it.country] = (out.countries[it.country] || 0) + 1;
  out.plotted = out.items.filter((x) => placeOf(x.country)).length;
  out.note = stale
    ? 'the stored feed is older than ' + MONITOR_MAX_AGE_H + ' hours, so nothing is plotted. an unrefreshed feed is not a quiet world.'
    : 'dots sit at the country centroid of the reporting outlet, not at the event site. a layer with no match this run says no match, not quiet.';
  return out;
}
