/* ------------------------------------------------------------------ sources */

/* OpenStreetMap — Nominatim search. Policy: 1 request/second, identifying UA. */
/* The language the page asking for a report is written in. Place names come back in
   whatever language Nominatim is asked for, and asking for "ar,en" on an English page
   is how an English address panel ended up reading "Muindi Mbingu Street, CBD division,
   نيروبي, Nairobi County, كينيا". The caller sets this; the default is English. */
let REPORT_LANG = 'en';
function setReportLang(v) { REPORT_LANG = v === 'ar' ? 'ar' : 'en'; }
let lastNominatim = 0;
async function nominatimGate() {
  const wait = Math.max(0, 1100 - (Date.now() - lastNominatim));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
}

/* the same query is asked more than once in a report — once for the map record, once
   to find the entity's own site. The answer is kept per instance, keyed by the exact
   request, so the second ask costs nothing. Different questions (a city, an address)
   still get their own call: they are not the same question. */
const NOMINATIM_SEEN = new Map();

async function nominatimSearch(query, opts = {}) {
  const memoKey = JSON.stringify([query, opts.limit || 8, opts.viewbox || '', opts.countrycodes || '', opts.featuretype || '', REPORT_LANG]);
  const memo = NOMINATIM_SEEN.get(memoKey);
  if (memo) return memo;
  await nominatimGate();
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    extratags: '1',
    namedetails: '1',
    limit: String(opts.limit || 8),
    'accept-language': REPORT_LANG === 'ar' ? 'ar,en' : 'en',
  });
  if (opts.countrycodes) params.set('countrycodes', opts.countrycodes);
  if (opts.featuretype) params.set('featuretype', opts.featuretype);
  if (opts.viewbox) {
    params.set('viewbox', opts.viewbox);
    params.set('bounded', '1');
  }
  const url = 'https://nominatim.openstreetmap.org/search?' + params.toString();
  try {
    const r = await getJSON(url, {}, TIMEOUTS.nominatim);
    if (!r.ok) return { ok: false, status: r.status, items: [], sourceUrl: url };
    const out = { ok: true, items: Array.isArray(r.data) ? r.data : [], sourceUrl: url };
    if (NOMINATIM_SEEN.size > 200) NOMINATIM_SEEN.clear();
    NOMINATIM_SEEN.set(memoKey, out);
    return out;
  } catch (e) {
    return { ok: false, error: String(e), items: [], sourceUrl: url };
  }
}

function osmNames(item) {
  const out = new Set();
  const push = (v) => {
    if (v && typeof v === 'string') out.add(v);
  };
  push(item.name);
  const nd = item.namedetails || {};
  for (const k of Object.keys(nd)) push(nd[k]);
  const t = item.extratags || {};
  push(t.brand);
  push(t.operator);
  push(t.official_name);
  push(t.alt_name);
  push(t['name:en']);
  push(t['name:ar']);
  return [...out];
}

function osmAddress(item) {
  const a = item.address || {};
  const parts = [a.road, a.suburb, a.city || a.town || a.village, a.state, a.country].filter(Boolean);
  return parts.length ? parts.join(', ') : item.display_name || '';
}

function osmCity(item) {
  const a = item.address || {};
  return a.city || a.town || a.village || a.state || '';
}

function osmLink(item) {
  if (!item.osm_type || !item.osm_id) return null;
  const t = item.osm_type === 'node' ? 'node' : item.osm_type === 'way' ? 'way' : 'relation';
  return `https://www.openstreetmap.org/${t}/${item.osm_id}`;
}

/* Wikidata — entity search then claims. */
async function wikidataSearch(name, lang = 'en') {
  const url =
    'https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&limit=6&language=' +
    lang +
    '&uselang=' +
    lang +
    '&search=' +
    encodeURIComponent(name);
  const r = await getJSON(url, {}, TIMEOUTS.wiki);
  return r.ok && r.data && r.data.search ? r.data.search : [];
}

async function wikidataEntity(id) {
  const url =
    'https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|descriptions|claims|sitelinks&languages=ar|en&sitefilter=arwiki|enwiki&ids=' +
    id;
  const r = await getJSON(url, {}, TIMEOUTS.wiki);
  if (!r.ok || !r.data || !r.data.entities || !r.data.entities[id]) return null;
  return r.data.entities[id];
}

function claimTime(entity, prop) {
  const c = entity && entity.claims && entity.claims[prop];
  if (!c || !c.length) return null;
  const snak = c[0].mainsnak;
  const dv = snak && snak.datavalue && snak.datavalue.value;
  if (!dv || !dv.time) return null;
  const precision = typeof dv.precision === 'number' ? dv.precision : 11;
  const iso = dv.time.replace(/^\+/, '');
  const year = Number(iso.slice(0, 4));
  if (!year || year < 1800 || year > 2100) return null;
  if (precision <= 9) return { text: String(year), iso: iso.slice(0, 4) + '-01-01', precision };
  if (precision === 10) return { text: iso.slice(0, 7), iso: iso.slice(0, 7) + '-01', precision };
  return { text: iso.slice(0, 10), iso: iso.slice(0, 10), precision };
}

function claimValues(entity, prop) {
  const c = entity && entity.claims && entity.claims[prop];
  if (!c) return [];
  return c
    .map((s) => {
      const dv = s.mainsnak && s.mainsnak.datavalue && s.mainsnak.datavalue.value;
      if (dv == null) return null;
      if (typeof dv === 'object' && dv['entity-type']) return dv.id;
      if (typeof dv === 'object' && dv.time) return dv.time;
      if (typeof dv === 'object' && dv.text) return dv.text;
      if (typeof dv === 'object' && dv.amount) return dv.amount;
      return dv;
    })
    .filter(Boolean);
}

function wikidataLabels(entity) {
  const out = {};
  for (const lang of ['ar', 'en']) {
    if (entity.labels && entity.labels[lang]) out[lang] = entity.labels[lang].value;
  }
  return out;
}

function sitelink(entity, site) {
  const s = entity.sitelinks && entity.sitelinks[site];
  if (!s) return null;
  return `https://${site.replace('wiki', '.wikipedia.org')}/wiki/` + encodeURIComponent(s.title.replace(/ /g, '_'));
}

/* Wikipedia — search then REST summary. */
async function wikipediaSummary(lang, title) {
  const url =
    `https://${lang}.wikipedia.org/api/rest_v1/page/summary/` + encodeURIComponent(title.replace(/ /g, '_'));
  const r = await getJSON(url, {}, TIMEOUTS.wiki);
  if (!r.ok || !r.data || !r.data.extract) return null;
  return {
    lang,
    title: r.data.title,
    extract: r.data.extract,
    url: (r.data.content_urls && r.data.content_urls.desktop && r.data.content_urls.desktop.page) || url,
  };
}

/* RDAP — registry record. Free, no key. Covers TLDs that publish RDAP (.com/.net/.org/...). */
async function rdapLookup(domain, reservation) {
  const url = 'https://rdap.org/domain/' + encodeURIComponent(domain);
  try {
    const res = await timed(url, { headers: { 'user-agent': UA, accept: 'application/rdap+json, application/json' } }, TIMEOUTS.rdap, reservation);
    if (!res.ok) {
      return { ok: false, status: res.status, sourceUrl: 'https://rdap.org/domain/' + domain };
    }
    const data = await res.json();
    const events = {};
    for (const e of data.events || []) {
      if (e && e.eventAction) events[e.eventAction] = e.eventDate;
    }
    let registrar = null;
    for (const ent of data.entities || []) {
      if ((ent.roles || []).includes('registrar')) {
        const v = ent.vcardArray && ent.vcardArray[1];
        if (Array.isArray(v)) {
          const fn = v.find((row) => row[0] === 'fn');
          if (fn) registrar = fn[3];
        }
      }
    }
    return {
      ok: true,
      sourceUrl: 'https://rdap.org/domain/' + domain,
      registered: events.registration || null,
      changed: events['last changed'] || events['last update of RDAP database'] || null,
      expires: events.expiration || null,
      status: data.status || [],
      registrar,
      nameservers: (data.nameservers || []).map((n) => n.ldhName).filter(Boolean),
    };
  } catch (e) {
    return { ok: false, error: String(e), sourceUrl: 'https://rdap.org/domain/' + domain };
  }
}

/* Certificate Transparency — Cert Spotter free API (no key, rate-limited). */
async function certHistory(domain) {
  const url =
    'https://api.certspotter.com/v1/issuances?domain=' +
    encodeURIComponent(domain) +
    '&include_subdomains=true&expand=dns_names';
  try {
    const r = await getJSON(url, {}, TIMEOUTS.ct);
    if (!r.ok || !Array.isArray(r.data)) return { ok: false, status: r.status, sourceUrl: url };
    const rows = r.data.filter((x) => x && x.not_before);
    if (!rows.length) return { ok: true, sourceUrl: url, count: 0 };
    let first = rows[0];
    let last = rows[0];
    for (const row of rows) {
      if (new Date(row.not_before) < new Date(first.not_before)) first = row;
      if (new Date(row.not_after) > new Date(last.not_after)) last = row;
    }
    return {
      ok: true,
      sourceUrl: url,
      count: rows.length,
      firstIssued: first.not_before,
      latestExpiry: last.not_after,
      issuer: (first.issuer && first.issuer.name) || null,
    };
  } catch (e) {
    return { ok: false, error: String(e), sourceUrl: url };
  }
}

/* Google News RSS — free, no key, gives published news with source and date. */
async function newsSearch(query, hl = 'ar', gl = 'EG') {
  const url =
    'https://news.google.com/rss/search?q=' +
    encodeURIComponent(query) +
    `&hl=${hl}&gl=${gl}&ceid=${gl}:${hl}`;
  try {
    const r = await getText(url, { headers: { 'user-agent': CLIENT_UA } }, TIMEOUTS.news);
    if (!r.ok) return { ok: false, status: r.status, items: [], sourceUrl: url };
    const items = [];
    const blocks = r.text.split('<item>').slice(1);
    for (const b of blocks.slice(0, 12)) {
      const title = (b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
      const link = (b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
      const pub = (b.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
      const src = (b.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1] || '';
      if (!title || !link) continue;
      items.push({
        title: decodeEntities(stripTags(title)).slice(0, 220),
        url: link.trim(),
        source: decodeEntities(stripTags(src)).slice(0, 80) || 'Google News',
        date: fmtDate(new Date(pub)) || null,
      });
    }
    return { ok: true, items, sourceUrl: url };
  } catch (e) {
    return { ok: false, error: String(e), items: [], sourceUrl: url };
  }
}

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

/* Wikimedia Commons — file licence and author for a given File: title. */
async function commonsFile(title) {
  const t = title.startsWith('File:') ? title : 'File:' + title;
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=900&titles=' +
    encodeURIComponent(t);
  const r = await getJSON(url, {}, TIMEOUTS.wiki);
  if (!r.ok || !r.data || !r.data.query || !r.data.query.pages) return null;
  const page = Object.values(r.data.query.pages)[0];
  const ii = page && page.imageinfo && page.imageinfo[0];
  if (!ii) return null;
  const md = ii.extmetadata || {};
  const pick = (k) => (md[k] && md[k].value ? decodeEntities(stripTags(md[k].value)).slice(0, 120) : null);
  return {
    url: ii.thumburl || ii.url,
    page: ii.descriptionurl || null,
    licence: pick('LicenseShortName'),
    author: pick('Artist'),
  };
}
