/* ==========================================================================
   FARKO — Arabic-first public-source due diligence for any place or company
   Free sources only, no API keys, no paid data:
     OpenStreetMap (Nominatim + Overpass) · Wikidata · Wikipedia
     RDAP (rdap.org) · Certificate Transparency (Cert Spotter)
     Google News RSS · the entity's own website
   Nothing here invents a fact: every line carries a source URL and a date.
   ========================================================================== */

const VERSION = '1.0.0';
const UA = 'Shadowmap/1.0 (public-source due-diligence tool; +https://shadowmap.pages.dev)';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

const TIMEOUTS = { nominatim: 9000, overpass: 14000, rdap: 9000, ct: 9000, news: 9000, site: 12000, wiki: 8000 };

/* ---------------------------------------------------------------- utilities */

async function timed(url, opts = {}, ms = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    return res;
  } finally {
    clearTimeout(t);
  }
}

async function getText(url, opts = {}, ms = 9000) {
  const headers = { 'user-agent': UA, accept: '*/*', ...(opts.headers || {}) };
  const res = await timed(url, { ...opts, headers }, ms);
  const text = await res.text();
  return { ok: res.ok, status: res.status, url: res.url || url, text, headers: res.headers };
}

async function getJSON(url, opts = {}, ms = 9000) {
  const r = await getText(url, { ...opts, headers: { accept: 'application/json', ...(opts.headers || {}) } }, ms);
  if (!r.ok) return { ok: false, status: r.status, url: r.url, data: null };
  try {
    return { ok: true, status: r.status, url: r.url, data: JSON.parse(r.text) };
  } catch (e) {
    return { ok: false, status: r.status, url: r.url, data: null, error: 'bad-json' };
  }
}

function norm(s) {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC_WORDS = new Set([
  'hotel', 'hotels', 'فندق', 'company', 'شركه', 'شركة', 'store', 'متجر', 'restaurant', 'مطعم',
  'cafe', 'كافيه', 'coffee', 'shop', 'market', 'group', 'مجموعه', 'مجموعة', 'the', 'and', 'for',
  'llc', 'ltd', 'co', 'inc', 'egypt', 'مصر', 'cairo', 'القاهره', 'القاهرة', 'resort', 'منتجع',
]);

function tokens(s) {
  return norm(s)
    .split(' ')
    .filter((w) => w && !GENERIC_WORDS.has(w));
}

function similarity(a, b) {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const setB = new Set(tb);
  let inter = 0;
  for (const w of ta) if (setB.has(w)) inter++;
  const union = new Set([...ta, ...tb]).size;
  const jaccard = inter / union;
  const containment = inter / Math.min(ta.length, tb.length);
  return Math.max(jaccard, containment * 0.9);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function hostOf(url) {
  try {
    const u = new URL(url.startsWith('http') ? url : 'https://' + url);
    return u.hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

function cleanUrl(url, base) {
  try {
    const u = new URL(url, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString();
  } catch (e) {
    return null;
  }
}

function stripTags(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html, names) {
  for (const n of names) {
    const re = new RegExp(
      '<meta[^>]+(?:property|name)=["\']' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\'][^>]*>',
      'i'
    );
    const m = html.match(re);
    if (m) {
      const c = m[0].match(/content=["']([^"']*)["']/i);
      if (c && c[1].trim()) return c[1].trim();
    }
    const re2 = new RegExp(
      '<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' +
        n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
        '["\']',
      'i'
    );
    const m2 = html.match(re2);
    if (m2 && m2[1].trim()) return m2[1].trim();
  }
  return '';
}

function titleOf(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? stripTags(m[1]).slice(0, 200) : '';
}

function daysBetween(a, b) {
  return Math.round((b - a) / 86400000);
}

function fmtDate(d) {
  if (!d) return null;
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

function yearsFromDays(days) {
  return Math.round((days / 365.25) * 10) / 10;
}

/* ------------------------------------------------------------- evidence bits */

const LABEL = {
  osm: 'معلن في بيانات الخريطة (OpenStreetMap)',
  site: 'رابط من الموقع الرسمي',
  handle: 'تطابق تام في اسم المستخدم',
  nameCity: 'تطابق الاسم والمدينة',
  wiki: 'ويكيبيديا / ويكيداتا',
  rdap: 'سجل تسجيل النطاق (RDAP)',
  ct: 'سجلات شهادات التشفير (CT)',
  news: 'خبر منشور',
  commons: 'ويكيميديا كومنز',
  own: 'من الموقع الرسمي',
};

function ev(label, sourceName, url, strength, date) {
  return { label, source: sourceName, url: url || null, strength, date: date || today() };
}

function unavailable(reason) {
  return { value: null, status: 'unavailable', reason: reason || 'لم نجد مصدرًا عامًا يؤكده' };
}

function found(value, evidence, extra) {
  return { value, status: 'found', evidence, ...(extra || {}) };
}
/* ------------------------------------------------------------------ sources */

/* OpenStreetMap — Nominatim search. Policy: 1 request/second, identifying UA. */
let lastNominatim = 0;
async function nominatimGate() {
  const wait = Math.max(0, 1100 - (Date.now() - lastNominatim));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
}

async function nominatimSearch(query, opts = {}) {
  await nominatimGate();
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    extratags: '1',
    namedetails: '1',
    limit: String(opts.limit || 8),
    'accept-language': 'ar,en',
  });
  if (opts.countrycodes) params.set('countrycodes', opts.countrycodes);
  if (opts.featuretype) params.set('featuretype', opts.featuretype);
  const url = 'https://nominatim.openstreetmap.org/search?' + params.toString();
  try {
    const r = await getJSON(url, {}, TIMEOUTS.nominatim);
    if (!r.ok) return { ok: false, status: r.status, items: [], sourceUrl: url };
    return { ok: true, items: Array.isArray(r.data) ? r.data : [], sourceUrl: url };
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
  return parts.length ? parts.join('، ') : item.display_name || '';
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
async function rdapLookup(domain) {
  const url = 'https://rdap.org/domain/' + encodeURIComponent(domain);
  try {
    const res = await timed(url, { headers: { 'user-agent': UA, accept: 'application/rdap+json, application/json' } }, TIMEOUTS.rdap);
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
    const r = await getText(url, { headers: { 'user-agent': BROWSER_UA } }, TIMEOUTS.news);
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
/* ------------------------------------------------------- the entity's website */

const SOCIAL_PATTERNS = [
  { platform: 'instagram', label: 'إنستجرام', re: /https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9_.]{2,40})/gi },
  { platform: 'facebook', label: 'فيسبوك', re: /https?:\/\/(?:www\.|web\.|m\.)?facebook\.com\/([A-Za-z0-9_.\-]{2,60})/gi },
  { platform: 'tiktok', label: 'تيك توك', re: /https?:\/\/(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]{2,40})/gi },
  { platform: 'x', label: 'إكس (تويتر)', re: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/([A-Za-z0-9_]{2,20})/gi },
  { platform: 'youtube', label: 'يوتيوب', re: /https?:\/\/(?:www\.)?youtube\.com\/(?:c\/|channel\/|@)([A-Za-z0-9_.\-]{2,60})/gi },
  { platform: 'linkedin', label: 'لينكدإن', re: /https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/([A-Za-z0-9_.\-%]{2,80})/gi },
  { platform: 'whatsapp', label: 'واتساب', re: /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send\?phone=|chat\.whatsapp\.com\/)[^\s"'<>]*/gi },
];

const SOCIAL_RESERVED = new Set([
  'accounts', 'account', 'login', 'signin', 'signup', 'sharer', 'share', 'intent', 'home', 'explore',
  'p', 'reel', 'reels', 'stories', 'watch', 'results', 'search', 'hashtag', 'tr', 'plugins', 'profile.php',
  'pages', 'dialog', 'help', 'about', 'privacy', 'policies', 'terms', 'sharer.php', 'share.php', 'groups',
]);

function extractSocials(html, baseUrl, sourceName) {
  const out = [];
  const seen = new Set();
  for (const p of SOCIAL_PATTERNS) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(html)) !== null) {
      const raw = m[0].replace(/["'<>\\].*$/, '');
      let handle = p.platform === 'whatsapp' ? raw : (m[1] || '').toLowerCase();
      if (p.platform === 'whatsapp') {
        const digits = (raw.match(/(\d{7,15})/) || [])[1];
        if (!digits) continue;
        handle = '+' + digits;
      }
      if (!handle || SOCIAL_RESERVED.has(handle)) continue;
      const key = p.platform + ':' + handle;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        platform: p.platform,
        platformLabel: p.label,
        handle,
        url: cleanUrl(raw, baseUrl) || raw,
        evidence: ev(LABEL.site, sourceName, cleanUrl(raw, baseUrl) || baseUrl, 3, today()),
      });
    }
  }
  return out;
}

function extractImages(html, baseUrl, limit = 6) {
  const out = [];
  const seen = new Set();
  const push = (src, alt, kind) => {
    const abs = cleanUrl(src, baseUrl);
    if (!abs) return;
    if (/\.svg($|\?)/i.test(abs)) return;
    if (/sprite|icon|logo-|favicon|placeholder|1x1|pixel/i.test(abs)) return;
    if (seen.has(abs)) return;
    seen.add(abs);
    out.push({ url: abs, alt: (alt || '').slice(0, 120), kind });
  };
  const og = metaContent(html, ['og:image', 'twitter:image', 'twitter:image:src']);
  if (og) push(og, '', 'og');
  const imgRe = /<img\b[^>]*>/gi;
  let m;
  while ((m = imgRe.exec(html)) !== null && out.length < limit) {
    const tag = m[0];
    const src =
      (tag.match(/\bdata-src=["']([^"']+)["']/i) || [])[1] ||
      (tag.match(/\bsrcset=["']([^"'\s,]+)/i) || [])[1] ||
      (tag.match(/\bsrc=["']([^"']+)["']/i) || [])[1];
    const alt = (tag.match(/\balt=["']([^"']*)["']/i) || [])[1] || '';
    if (src && !/^data:/i.test(src)) push(src, alt, 'img');
  }
  return out.slice(0, limit);
}

const PARKED_HINTS = [
  'domain is for sale', 'buy this domain', 'this domain is available', 'domain parked',
  'this page is parked', 'sedoparking', 'domain for sale', 'النطاق معروض للبيع',
  'هذا النطاق للبيع', 'parked free', 'hugedomains', 'afternic', 'dan.com/buy-domain',
];

const ROLE_WORDS = [
  'المدير التنفيذي', 'الرئيس التنفيذي', 'المؤسس', 'الشريك المؤسس', 'المؤسسين', 'رئيس مجلس الإدارة',
  'المدير العام', 'مدير عام', 'المدير الإداري', 'الرئيس', 'نائب الرئيس', 'الشيف', 'الطاهي', 'المالك',
  'صاحب', 'owner', 'founder', 'co-founder', 'ceo', 'chief executive', 'managing director', 'general manager',
  'chairman', 'president', 'director', 'head chef', 'executive chef', 'chef', 'partner',
];

const NAME_STOP = new Set([
  'vice', 'president', 'the', 'and', 'every', 'guest', 'experience', 'our', 'team', 'read', 'more',
  'contact', 'about', 'home', 'page', 'click', 'here', 'we', 'are', 'is', 'of', 'for', 'with', 'by',
  'in', 'at', 'to', 'a', 'an', 'on', 'from', 'your', 'you', 'all', 'new', 'view', 'learn', 'see',
  'من', 'في', 'على', 'عن', 'إلى', 'هو', 'هي', 'مع', 'هذا', 'هذه', 'كل', 'ثم', 'أو', 'و', 'التي', 'الذي',
]);

function stripRoles(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  for (const r of ROLE_WORDS) {
    const esc = r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp('(^|\\s)' + esc + '(\\s|$)', 'giu'), ' ').replace(/\s+/g, ' ').trim();
  }
  return s;
}

function looksLikeName(s) {
  const t = String(s || '').trim();
  if (t.length < 5 || t.length > 42) return false;
  const words = t.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  if (/[0-9@#\/\\|•·:;،]/.test(t)) return false;
  if (!/^[\p{L}\p{M} .'\-]+$/u.test(t)) return false;
  for (const w of words) {
    if (w.length < 2) return false;
    if (NAME_STOP.has(w.toLowerCase())) return false;
  }
  return true;
}

function extractPeople(html, pageUrl) {
  const text = stripTags(html);
  const found = [];
  const seen = new Set();
  for (const role of ROLE_WORDS) {
    const esc = role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
      new RegExp(esc + "\\s*[:\\-–—]?\\s*([\\p{L}][\\p{L} .\\-']{3,40})", 'giu'),
      new RegExp("([\\p{L}][\\p{L} .\\-']{3,40})\\s*[:\\-–—]?\\s*" + esc, 'giu'),
    ];
    for (const re of patterns) {
      let m;
      let guard = 0;
      while ((m = re.exec(text)) !== null && guard++ < 20) {
        const candidate = stripRoles(m[1]);
        if (!looksLikeName(candidate)) continue;
        const key = norm(candidate);
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ name: candidate, role, page: pageUrl });
        if (found.length >= 8) return found;
      }
    }
  }
  return found;
}

const OFFER_STOP = /^(اتصل بنا|تواصل معنا|الرئيسية|من نحن|سياسة|الشروط|حقوق|جميع الحقوق|تسجيل|دخول|contact|home|about|login|sign up|privacy|terms|copyright|all rights)/i;

function extractOfferings(html, pageUrl) {
  const out = [];
  const seen = new Set();
  const add = (t) => {
    const s = String(t || '').replace(/\s+/g, ' ').trim();
    if (s.length < 6 || s.length > 110) return;
    if (OFFER_STOP.test(s)) return;
    if (/[<>{}]/.test(s)) return;
    const k = norm(s);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ text: s, page: pageUrl });
  };
  const headings = html.match(/<h[12][^>]*>([\s\S]{1,200}?)<\/h[12]>/gi) || [];
  for (const h of headings.slice(0, 24)) add(stripTags(h));
  const lis = html.match(/<li[^>]*>([\s\S]{1,240}?)<\/li>/gi) || [];
  for (const li of lis.slice(0, 40)) add(stripTags(li));
  const desc = metaContent(html, ['description', 'og:description']);
  if (desc) add(desc);
  return out.slice(0, 12);
}

function extractPrices(html, pageUrl) {
  const text = stripTags(html);
  const out = [];
  const seen = new Set();
  const re = /([\p{L}\p{N} .,'’\-]{0,40}?)(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?)\s*(ج\.?\s?م|جنيه|EGP|SAR|AED|USD|\$|€|ريال|درهم)/giu;
  let m;
  let guard = 0;
  while ((m = re.exec(text)) !== null && guard++ < 40) {
    const amount = m[2];
    const cur = m[3];
    const ctx = (m[1] || '').trim().slice(-40);
    const key = amount + cur;
    if (seen.has(key)) continue;
    if (!amount || Number(amount.replace(/[.,]/g, '')) === 0) continue;
    seen.add(key);
    out.push({ text: (ctx ? ctx + ' ' : '') + amount + ' ' + cur, page: pageUrl });
    if (out.length >= 6) break;
  }
  return out;
}

async function fetchPage(url, ms = TIMEOUTS.site) {
  try {
    const res = await timed(
      url,
      {
        headers: {
          'user-agent': BROWSER_UA,
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'ar,en;q=0.8',
        },
        redirect: 'follow',
      },
      ms
    );
    const buf = await res.arrayBuffer();
    const html = new TextDecoder('utf-8').decode(buf.slice(0, 900000));
    return { ok: res.ok, status: res.status, finalUrl: res.url || url, html, headers: res.headers };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e), finalUrl: url, html: '' };
  }
}

const CRAWL_HINT = /(about|about-us|team|company|services|products|rooms|facilities|offers|menu|contact|من-نحن|عن-الشركة|عن-المكان|خدمات|منتجات|غرف|فريق|تواصل)/i;

function internalLinks(html, baseUrl, limit = 3) {
  const base = new URL(baseUrl);
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const abs = cleanUrl(m[1], baseUrl);
    if (!abs) continue;
    let u;
    try {
      u = new URL(abs);
    } catch (e) {
      continue;
    }
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    if (!CRAWL_HINT.test(u.pathname)) continue;
    if (seen.has(abs)) continue;
    seen.add(abs);
    out.push(abs);
    if (out.length >= limit) break;
  }
  return out;
}
/* ------------------------------------------------------------ the report */

const LIMITATIONS = [
  'لا نعرض من هو موجود داخل المكان الآن. المصادر العامة لا تعطي ذلك، وأي أداة تدّعي عكسه تخمّن.',
  'لا نستخدم بيانات مدفوعة: لا Google Places، ولا تقييمات جوجل، ولا واجهات Meta أو TikTok البحثية.',
  'نطاقات .eg و.com.eg لا تنشر سجل RDAP، فتاريخ تسجيلها غير متاح من السجل الرسمي؛ نستخدم سجلات الشهادات كبديل جزئي.',
  'الحسابات التي نعرضها هي ما تعلنه الجهة نفسها أو ما يدعمه دليل صريح، لا استنتاج من اسم متشابه.',
  'أي حقل لا نجد له مصدرًا عامًا يظهر «غير متاح»، ولا نملؤه بالتخمين.',
];

function isPrivateHost(host) {
  if (!host) return true;
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (h.includes(':')) return true; // raw IPv6
  return false;
}

function normalizeWebsite(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (!u.hostname.includes('.')) return null;
    if (isPrivateHost(u.hostname)) return null;
    return u.toString();
  } catch (e) {
    return null;
  }
}

const DISCOVER_TLDS = ['.com.eg', '.com', '.net'];

async function discoverDomain(name) {
  const slug = norm(name).replace(/\s+/g, '');
  if (slug.length < 3 || slug.length > 40) return null;
  for (const tld of DISCOVER_TLDS) {
    const candidate = `https://${slug}${tld}`;
    if (isPrivateHost(slug + tld)) continue;
    const r = await fetchPage(candidate, 7000);
    if (!r.ok || !r.html) continue;
    const title = titleOf(r.html) + ' ' + metaContent(r.html, ['description', 'og:description']);
    const body = title + ' ' + stripTags(r.html).slice(0, 1200);
    if (PARKED_HINTS.some((h) => body.toLowerCase().includes(h))) continue;
    if (similarity(title, name) >= 0.5 || norm(title).includes(norm(name))) {
      return { url: candidate, finalUrl: r.finalUrl, title, html: r.html, status: r.status };
    }
  }
  return null;
}

async function buildReport(rawQuery, rawCity) {
  const started = Date.now();
  const query = String(rawQuery || '').trim().slice(0, 120);
  const city = String(rawCity || '').trim().slice(0, 80);
  const gaps = [];

  const report = {
    meta: {
      query,
      city,
      generatedAt: new Date().toISOString(),
      version: VERSION,
      sources: [
        'OpenStreetMap / Nominatim',
        'Wikidata',
        'Wikipedia',
        'rdap.org',
        'Cert Spotter (Certificate Transparency)',
        'Google News RSS',
        'الموقع الرسمي للجهة',
      ],
    },
    entity: null,
    identity: {},
    domain: {},
    site: {},
    offerings: [],
    people: [],
    photos: [],
    reputation: {},
    branches: [],
    gaps,
    limitations: LIMITATIONS,
    confidence: { score: 0, label: 'منخفضة', reasons: [] },
  };

  if (!query) {
    gaps.push('لم تُدخل اسمًا.');
    report.meta.durationMs = Date.now() - started;
    return report;
  }

  const domainHint = /^[^\s]+\.[a-z]{2,}(\.[a-z]{2,})?$/i.test(query) && !query.includes('@') ? query : null;
  const searchTerm = domainHint ? domainHint.replace(/^www\./, '') : query;

  /* 1. place identity from OpenStreetMap */
  let countryCode = null;
  if (city) {
    const cr = await nominatimSearch(city, { limit: 1, featuretype: 'city' });
    const first = (cr.items || [])[0];
    countryCode = (first && first.address && first.address.country_code) || null;
    if (countryCode) countryCode = countryCode.toLowerCase();
  }

  const queries = city ? [`${searchTerm} ${city}`, searchTerm] : [searchTerm];
  let osm = { items: [], sourceUrl: null };
  const seenOsm = new Set();
  for (const qq of queries) {
    const r = await nominatimSearch(qq, { limit: 10, countrycodes: countryCode || undefined });
    osm.sourceUrl = osm.sourceUrl || r.sourceUrl;
    for (const item of r.items || []) {
      const k = (item.osm_type || '') + '/' + (item.osm_id || '');
      if (seenOsm.has(k)) continue;
      seenOsm.add(k);
      osm.items.push(item);
    }
    if (osm.items.length >= 3) break;
  }

  let best = null;
  let bestScore = 0;
  const NOT_A_BUSINESS = new Set(['highway', 'place', 'boundary', 'waterway', 'railway', 'natural', 'landuse', 'admin']);
  for (const item of osm.items || []) {
    if (NOT_A_BUSINESS.has(item.category)) continue;
    const nameSim = Math.max(0, ...osmNames(item).map((n) => similarity(n, searchTerm)));
    if (nameSim < 0.4) continue;
    let score = nameSim;
    const itemCity = osmCity(item);
    if (city) {
      if (itemCity && (norm(itemCity).includes(norm(city)) || norm(city).includes(norm(itemCity)))) score += 0.35;
      else if (item.address && norm(item.address.country || '').length && norm(item.address.country).includes('مصر')) score += 0.05;
    }
    const tags = item.extratags || {};
    if (tags.website || tags['contact:website']) score += 0.15;
    if (tags['brand:wikidata'] || tags.wikidata) score += 0.1;
    if (tags['contact:instagram'] || tags['contact:facebook'] || tags['contact:tiktok']) score += 0.1;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  const osmMatch = best && bestScore >= 0.45 ? best : null;

  if (osmMatch) {
    const tags = osmMatch.extratags || {};
    const nd = osmMatch.namedetails || {};
    report.entity = {
      name: osmMatch.name || osmMatch.display_name.split(',')[0],
      nameEn: nd['name:en'] || (osmMatch.extratags || {})['name:en'] || null,
      nameAr: nd['name:ar'] || (osmMatch.extratags || {})['name:ar'] || null,
      query,
      type: osmMatch.type || null,
      category: [osmMatch.category, osmMatch.type].filter(Boolean).join(' / ') || null,
      address: osmAddress(osmMatch),
      city: osmCity(osmMatch) || city || null,
      country: (osmMatch.address && osmMatch.address.country) || null,
      lat: Number(osmMatch.lat),
      lon: Number(osmMatch.lon),
      osmUrl: osmLink(osmMatch),
      osmTags: tags,
      sourceUrl: osm.sourceUrl,
      matchScore: Math.round(bestScore * 100) / 100,
    };
  } else {
    report.entity = {
      name: query,
      query,
      type: null,
      category: null,
      address: null,
      city: city || null,
      country: null,
      lat: null,
      lon: null,
      osmUrl: null,
      osmTags: {},
      sourceUrl: osm.sourceUrl,
      matchScore: 0,
    };
    gaps.push(
      city
        ? `لم نجد «${query}» في بيانات خرائط OpenStreetMap داخل ${city}. التقرير مبني على الويب والمصادر العامة فقط.`
        : `لم نجد «${query}» في بيانات خرائط OpenStreetMap. التقرير مبني على الويب والمصادر العامة فقط.`
    );
  }
  const tags = report.entity.osmTags || {};

  /* 2. Wikidata / Wikipedia */
  let wdEntity = null;
  const brandQid = tags['brand:wikidata'] || tags.wikidata || null;
  if (brandQid) {
    wdEntity = await wikidataEntity(brandQid);
  }
  if (!wdEntity) {
    for (const lang of ['en', 'ar']) {
      const cands = await wikidataSearch(searchTerm, lang);
      let pick = null;
      let pickScore = 0;
      for (const c of cands) {
        const sim = similarity(c.label || '', searchTerm);
        let s = sim;
        if (c.description && /company|hotel|restaurant|retail|brand|chain|store|business|شركة|فندق|مطعم|متجر|علامة/i.test(c.description)) s += 0.15;
        if (s > pickScore) {
          pickScore = s;
          pick = c;
        }
      }
      if (pick && pickScore >= 0.6) {
        wdEntity = await wikidataEntity(pick.id);
        if (wdEntity) break;
      }
    }
  }

  let wiki = null;
  if (wdEntity) {
    const labels = wikidataLabels(wdEntity);
    const descs = wdEntity.descriptions || {};
    const website = claimValues(wdEntity, 'P856')[0] || null;
    const inception = claimValues(wdEntity, 'P571')[0] || null;
    const image = claimValues(wdEntity, 'P18')[0] || null;
    const socials = [];
    const map = [
      ['P2002', 'x', 'إكس (تويتر)'],
      ['P2003', 'instagram', 'إنستجرام'],
      ['P2013', 'facebook', 'فيسبوك'],
      ['P2397', 'youtube', 'يوتيوب'],
      ['P7085', 'tiktok', 'تيك توك'],
    ];
    for (const [prop, platform, label] of map) {
      const v = claimValues(wdEntity, prop)[0];
      if (!v) continue;
      const url =
        platform === 'instagram'
          ? `https://www.instagram.com/${v}/`
          : platform === 'facebook'
          ? `https://www.facebook.com/${v}`
          : platform === 'tiktok'
          ? `https://www.tiktok.com/@${v}`
          : platform === 'youtube'
          ? `https://www.youtube.com/channel/${v}`
          : `https://x.com/${v}`;
      socials.push({
        platform,
        platformLabel: label,
        handle: String(v).toLowerCase(),
        url,
        evidence: ev(
          LABEL.wiki,
          'Wikidata',
          `https://www.wikidata.org/wiki/${wdEntity.id}`,
          2,
          null
        ),
      });
    }
    const sitelinkAr = sitelink(wdEntity, 'arwiki');
    const sitelinkEn = sitelink(wdEntity, 'enwiki');
    if (sitelinkAr) wiki = await wikipediaSummary('ar', decodeURIComponent(sitelinkAr.split('/wiki/')[1]));
    if (!wiki && sitelinkEn) wiki = await wikipediaSummary('en', decodeURIComponent(sitelinkEn.split('/wiki/')[1]));
    report.wikidata = {
      id: wdEntity.id,
      url: `https://www.wikidata.org/wiki/${wdEntity.id}`,
      labels,
      description: (descs.ar && descs.ar.value) || (descs.en && descs.en.value) || null,
      website,
      inception: inception ? fmtDate(inception) : null,
      image,
      socials,
    };
    if (website) {
      report.identity.websiteFromWikidata = found(website, ev(LABEL.wiki, 'Wikidata', report.wikidata.url, 2, null));
    }
    if (inception) {
      report.identity.claimedSince = found(fmtDate(inception), ev(LABEL.wiki, 'Wikidata (P571)', report.wikidata.url, 2, null));
    }
  }
  if (wiki) report.wikipedia = wiki;

  /* 3. official website + declared socials from map data */
  const siteCandidates = [
    tags.website,
    tags['contact:website'],
    tags.url,
    report.identity.websiteFromWikidata && report.identity.websiteFromWikidata.value,
    domainHint ? 'https://' + domainHint : null,
  ]
    .map(normalizeWebsite)
    .filter(Boolean);
  let website = siteCandidates[0] || null;
  let websiteEvidence = website
    ? (tags.website || tags['contact:website']
        ? ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null)
        : report.identity.websiteFromWikidata
        ? report.identity.websiteFromWikidata.evidence
        : ev('إدخال المستخدم', 'البحث', null, 1, today()))
    : null;
  let discovered = null;
  if (!website) {
    discovered = await discoverDomain(searchTerm);
    if (discovered) {
      website = discovered.url;
      websiteEvidence = ev('تطابق الاسم في عنوان الموقع (غير معلن رسميًا)', 'فحص مباشر للنطاق', discovered.url, 1, today());
      gaps.push('لم نجد موقعًا رسميًا معلنًا، فجرّبنا مطابقة النطاق بالاسم ونجحت المطابقة في عنوان الصفحة — يُستحسن تأكيده من الجهة نفسها.');
    }
  }

  const declaredSocials = [];
  const socialTagMap = [
    ['contact:instagram', 'instagram', 'إنستجرام'],
    ['contact:facebook', 'facebook', 'فيسبوك'],
    ['contact:tiktok', 'tiktok', 'تيك توك'],
    ['contact:twitter', 'x', 'إكس (تويتر)'],
    ['contact:youtube', 'youtube', 'يوتيوب'],
    ['contact:linkedin', 'linkedin', 'لينكدإن'],
    ['contact:whatsapp', 'whatsapp', 'واتساب'],
  ];
  for (const [tag, platform, label] of socialTagMap) {
    const v = tags[tag];
    if (!v) continue;
    let url = v;
    if (platform === 'instagram') url = `https://www.instagram.com/${String(v).replace(/^@/, '')}/`;
    else if (platform === 'facebook') url = String(v).startsWith('http') ? v : `https://www.facebook.com/${v}`;
    else if (platform === 'tiktok') url = `https://www.tiktok.com/@${String(v).replace(/^@/, '')}`;
    else if (platform === 'x') url = `https://x.com/${String(v).replace(/^@/, '')}`;
    else if (platform === 'youtube') url = String(v).startsWith('http') ? v : `https://www.youtube.com/${v}`;
    else if (platform === 'linkedin') url = String(v).startsWith('http') ? v : `https://www.linkedin.com/company/${v}`;
    else if (platform === 'whatsapp') url = `https://wa.me/${String(v).replace(/[^0-9]/g, '')}`;
    declaredSocials.push({
      platform,
      platformLabel: label,
      handle: String(v).replace(/^@/, '').toLowerCase(),
      url,
      evidence: ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl || osm.sourceUrl, 3, null),
    });
  }

  report.identity = {
    ...report.identity,
    officialName: report.entity.name,
    website: website
      ? found(website, websiteEvidence)
      : unavailable('لم نجد موقعًا رسميًا معلنًا في بيانات الخريطة أو ويكيداتا'),
    phone: tags.phone || tags['contact:phone']
      ? found(tags.phone || tags['contact:phone'], ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('لا رقم هاتف معلن في بيانات الخريطة'),
    openingHours: tags.opening_hours
      ? found(tags.opening_hours, ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('لا ساعات عمل معلنة في بيانات الخريطة'),
    address: report.entity.address
      ? found(report.entity.address, ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('لا عنوان في بيانات الخريطة'),
    osmUrl: report.entity.osmUrl
      ? found(report.entity.osmUrl, ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('لم نجد المكان في OpenStreetMap'),
  };

  /* 4. domain intelligence */
  const domain = website ? hostOf(website) : null;
  if (domain) {
    const [rdap, ct] = await Promise.all([rdapLookup(domain), certHistory(domain)]);
    const d = { domain, rdap: null, ct: null, age: null, ageBasis: null };
    if (rdap.ok) {
      d.rdap = {
        registered: fmtDate(rdap.registered),
        expires: fmtDate(rdap.expires),
        changed: fmtDate(rdap.changed),
        registrar: rdap.registrar,
        status: rdap.status,
        nameservers: rdap.nameservers,
        evidence: ev(LABEL.rdap, 'rdap.org', rdap.sourceUrl, 3, today()),
      };
      if (rdap.registered) {
        const days = daysBetween(new Date(rdap.registered), new Date());
        d.age = { days, years: yearsFromDays(days), since: fmtDate(rdap.registered) };
        d.ageBasis = 'rdap';
      }
    } else {
      d.rdap = { status: 'unavailable', reason: rdap.status === 404 ? 'السجل الرسمي لهذا الامتداد لا ينشر RDAP' : 'تعذّر الوصول إلى سجل النطاق', sourceUrl: rdap.sourceUrl };
    }
    if (ct.ok && ct.firstIssued) {
      const complete = ct.count < 100;
      d.ct = {
        count: ct.count,
        firstIssued: fmtDate(ct.firstIssued),
        latestExpiry: fmtDate(ct.latestExpiry),
        issuer: ct.issuer,
        complete,
        note: complete
          ? 'أقدم شهادة مسجّلة لهذا النطاق في سجلات الشهادات العامة.'
          : 'أقدم شهادة ظهرت في أحدث ١٠٠ شهادة — النطاق أقدم من ذلك بلا شك.',
        evidence: ev(LABEL.ct, 'Cert Spotter', ct.sourceUrl, 2, today()),
      };
      if (!d.age) {
        const days = daysBetween(new Date(ct.firstIssued), new Date());
        d.age = { days, years: yearsFromDays(days), since: fmtDate(ct.firstIssued), atLeast: !complete };
        d.ageBasis = 'ct';
      }
    } else {
      d.ct = { status: 'unavailable', reason: 'لم نجد سجل شهادات لهذا النطاق' };
    }
    const claimed = report.identity.claimedSince ? new Date(report.identity.claimedSince.value) : null;
    if (d.age && claimed && !isNaN(claimed.getTime())) {
      const claimedYears = yearsFromDays(daysBetween(claimed, new Date()));
      d.claimed = { since: fmtDate(claimed), years: claimedYears, source: report.identity.claimedSince.evidence };
      if (d.age.years + 1 < claimedYears) {
        d.mismatch = {
          flag: true,
          text: `النطاق عمره ${d.age.years} سنة، لكن الجهة تقدّم نفسها كقائمة منذ ${claimedYears} سنة (${d.claimed.since}). فرق يستحق السؤال قبل الدفع.`,
        };
      } else {
        d.mismatch = { flag: false, text: 'عمر النطاق لا يناقض العمر المعلن.' };
      }
    }
    report.domain = d;
  } else {
    report.domain = { domain: null, status: 'unavailable', reason: 'لا موقع إلكتروني معروف لهذه الجهة، فلا نطاق نحلله.' };
    gaps.push('لا يوجد موقع إلكتروني معروف، فلم نستطع تحليل النطاق ولا الشهادات.');
  }

  /* 5. the site itself */
  const site = { live: null, url: website, fetchedAt: new Date().toISOString(), title: null, https: null, parked: false, images: [], socials: [], pages: [] };
  if (website) {
    const home =
      discovered && discovered.url === website
        ? { ok: true, status: discovered.status || 200, finalUrl: discovered.finalUrl || website, html: discovered.html }
        : await fetchPage(website);
    site.pages.push({ url: website, status: home.status || null });
    if (home.error || !home.html) {
      site.live = false;
      site.error = home.error || 'تعذّر تحميل الصفحة';
      gaps.push('الموقع المعلن لم يستجب عند الفحص، فقد يكون متوقفًا أو النطاق غير قابل للوصول.');
    } else {
      const BLOCKED = new Set([401, 403, 406, 429, 503]);
      site.status = home.status;
      site.live = home.status < 400;
      site.blocked = BLOCKED.has(home.status);
      if (site.blocked) {
        gaps.push('الموقع يمنع الفحص الآلي (HTTP ' + home.status + '): وجوده مؤكد، لكن محتواه غير مقروء لنا.');
      } else if (home.status >= 400) {
        gaps.push('الصفحة المعلنة ترجع خطأ HTTP ' + home.status + '، فقد يكون الرابط قديمًا أو الصفحة محذوفة.');
      }
      site.finalUrl = home.finalUrl;
      site.https = home.finalUrl.startsWith('https://');
      site.title = titleOf(home.html);
      site.server = home.headers && home.headers.get ? home.headers.get('server') : null;
      const bodyLower = (site.title + ' ' + stripTags(home.html).slice(0, 4000)).toLowerCase();
      site.parked = PARKED_HINTS.some((h) => bodyLower.includes(h));
      if (site.parked) gaps.push('صفحة الموقع تبدو نطاقًا معروضًا للبيع أو موقوفًا، لا موقع شركة يعمل.');
      if (!site.https) gaps.push('الموقع لا يعمل على HTTPS، أو يعيد التوجيه إلى HTTP.');
      site.images = extractImages(home.html, home.finalUrl, 6);
      site.socials = extractSocials(home.html, home.finalUrl, 'الموقع الرسمي: ' + hostOf(home.finalUrl));
      const subpages = internalLinks(home.html, home.finalUrl, 3);
      const pageData = [];
      for (const p of subpages) {
        const r = await fetchPage(p, 9000);
        site.pages.push({ url: p, status: r.status || null });
        if (r.ok && r.html) pageData.push({ url: r.finalUrl, html: r.html });
      }
      site.subpages = pageData.map((p) => p.url);

      const people = [];
      const seenPeople = new Set();
      for (const p of [{ url: home.finalUrl, html: home.html }, ...pageData]) {
        for (const person of extractPeople(p.html, p.url)) {
          const k = norm(person.name);
          if (seenPeople.has(k)) continue;
          seenPeople.add(k);
          people.push(person);
        }
      }
      const prunedPeople = [];
      for (const p of people) {
        const k = norm(p.name);
        const dup = prunedPeople.some((q) => {
          const qk = norm(q.name);
          return qk === k || qk.startsWith(k + ' ') || k.startsWith(qk + ' ');
        });
        if (!dup) prunedPeople.push(p);
      }
      report.people = prunedPeople.slice(0, 8).map((p) => ({
        name: p.name,
        role: p.role,
        page: p.page,
        evidence: ev('منشور على الموقع الرسمي', 'الموقع الرسمي', p.page, 3, today()),
      }));

      const offers = [];
      const seenOffers = new Set();
      for (const p of [{ url: home.finalUrl, html: home.html }, ...pageData]) {
        for (const o of extractOfferings(p.html, p.url)) {
          const k = norm(o.text);
          if (seenOffers.has(k)) continue;
          seenOffers.add(k);
          offers.push(o);
        }
      }
      report.offerings = offers.slice(0, 10).map((o) => ({
        text: o.text,
        page: o.page,
        evidence: ev('منشور على الموقع الرسمي', 'الموقع الرسمي', o.page, 3, today()),
      }));

      const prices = [];
      const seenPrices = new Set();
      for (const p of [{ url: home.finalUrl, html: home.html }, ...pageData]) {
        for (const pr of extractPrices(p.html, p.url)) {
          const k = norm(pr.text);
          if (seenPrices.has(k)) continue;
          seenPrices.add(k);
          prices.push(pr);
        }
      }
      report.prices = prices.slice(0, 6).map((p) => ({
        text: p.text,
        page: p.page,
        evidence: ev('سعر منشور على الموقع الرسمي', 'الموقع الرسمي', p.page, 3, today()),
      }));
    }
  }
  report.site = site;

  /* 6. merge socials: declared > site link > wikidata */
  const merged = [];
  const seenSocial = new Set();
  const addSocial = (s) => {
    const key = s.platform + ':' + String(s.handle).toLowerCase();
    if (seenSocial.has(key)) return;
    seenSocial.add(key);
    merged.push(s);
  };
  declaredSocials.forEach(addSocial);
  (site.socials || []).forEach(addSocial);
  ((report.wikidata && report.wikidata.socials) || []).forEach(addSocial);
  report.socials = merged;

  /* 7. photos with licence */
  const photos = [];
  const seenPhoto = new Set();
  const addPhoto = (p) => {
    if (!p || !p.url || seenPhoto.has(p.url)) return;
    seenPhoto.add(p.url);
    photos.push(p);
  };
  if (tags.image) {
    if (/wikimedia\.org|commons\./i.test(tags.image)) {
      const file = decodeURIComponent(tags.image.split('/').pop() || '');
      const info = await commonsFile(file);
      if (info) {
        addPhoto({
          url: info.url,
          page: info.page,
          licence: info.licence || 'رخصة غير مذكورة',
          author: info.author,
          evidence: ev(LABEL.commons, 'Wikimedia Commons', info.page || tags.image, 3, today()),
        });
      }
    } else {
      addPhoto({
        url: normalizeWebsite(tags.image),
        page: report.entity.osmUrl,
        licence: 'حقوق الصورة لصاحبها (مصدرها بيانات الخريطة)',
        evidence: ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 2, null),
      });
    }
  }
  if (report.wikidata && report.wikidata.image) {
    const info = await commonsFile(report.wikidata.image);
    if (info) {
      addPhoto({
        url: info.url,
        page: info.page,
        licence: info.licence || 'رخصة غير مذكورة',
        author: info.author,
        evidence: ev(LABEL.commons, 'Wikimedia Commons', info.page, 3, null),
      });
    }
  }
  for (const img of site.images || []) {
    addPhoto({
      url: img.url,
      page: site.finalUrl,
      licence: 'حقوق الصورة لصاحب الموقع الرسمي',
      evidence: ev(LABEL.own, 'الموقع الرسمي', site.finalUrl, 2, today()),
    });
  }
  report.photos = photos.slice(0, 6);

  /* 8. reputation: news only, never a synthesized rating */
  const newsTerm = report.entity.nameEn || report.entity.name;
  const news = await newsSearch(`"${newsTerm}"${city ? ' ' + city : ''}`);
  const nameTokens = new Set([
    ...tokens(report.entity.name || ''),
    ...tokens(report.entity.nameEn || ''),
    ...tokens(report.entity.nameAr || ''),
    ...tokens(query),
  ]);
  const relevantNews = (news.items || []).filter((n) => {
    for (const w of new Set(tokens(n.title || ''))) if (nameTokens.has(w)) return true;
    return false;
  });
  report.reputation = {
    news: relevantNews.slice(0, 6).map((n) => ({
      ...n,
      evidence: ev(LABEL.news, n.source, n.url, 2, n.date),
    })),
    reviews: {
      status: 'unavailable',
      reason:
        'لا توجد واجهة مجانية للتقييمات المنشورة (جوجل، تريب أدفايزر، ترست بيلوت كلها مدفوعة أو محجوبة للقراءة الآلية). لا نصنع تقييمًا من عندنا.',
    },
  };
  if (!report.reputation.news.length) {
    gaps.push('لم نجد أخبارًا منشورة حديثًا عن هذه الجهة بالاسم والمدينة.');
  }

  /* 9. branches: same brand elsewhere in map data */
  if (osmMatch && (tags['brand:wikidata'] || tags.brand || tokens(report.entity.name).length)) {
    const all = await nominatimSearch(searchTerm, { limit: 20 });
    const branchName = norm(report.entity.name);
    const seen = new Set([report.entity.osmUrl]);
    const branches = [];
    for (const item of all.items || []) {
      if (!item.name) continue;
      const same = tags['brand:wikidata']
        ? (item.extratags && item.extratags['brand:wikidata']) === tags['brand:wikidata']
        : norm(item.name) === branchName || similarity(item.name, report.entity.name) >= 0.85;
      if (!same) continue;
      const link = osmLink(item);
      if (!link || seen.has(link)) continue;
      seen.add(link);
      branches.push({
        name: item.name,
        address: osmAddress(item),
        lat: Number(item.lat),
        lon: Number(item.lon),
        osmUrl: link,
        evidence: ev(LABEL.osm, 'OpenStreetMap', link, 2, null),
      });
      if (branches.length >= 8) break;
    }
    report.branches = branches;
  }
  if (!report.branches.length) gaps.push('لم نجد فروعًا أخرى بنفس الاسم في بيانات الخريطة.');

  /* 10. confidence */
  let score = 0;
  const reasons = [];
  if (osmMatch) {
    score += 40;
    reasons.push('وُجد المكان في بيانات OpenStreetMap بدرجة تطابق ' + report.entity.matchScore);
  }
  if (website) {
    score += 20;
    reasons.push('موقع رسمي معلن: ' + hostOf(website));
  }
  if (report.domain && report.domain.rdap && report.domain.rdap.registered) {
    score += 15;
    reasons.push('سجل النطاق متاح من السجل الرسمي');
  }
  if (report.socials.length) {
    score += 10;
    reasons.push(report.socials.length + ' حساب عام بدليل');
  }
  if (site.live) {
    score += 10;
    reasons.push('الموقع يستجيب الآن');
  }
  if (report.reputation.news.length) score += 5;
  score = Math.min(100, score);
  report.confidence = {
    score,
    label: score >= 70 ? 'مرتفعة' : score >= 40 ? 'متوسطة' : 'منخفضة',
    reasons,
  };

  /* 11. verdict — what the signals add up to for someone about to pay */
  const signals = [];
  let level = 'unknown';
  if (report.entity.osmUrl) signals.push({ type: 'good', text: 'الجهة موجودة في بيانات الخريطة المفتوحة برابط دائم.' });
  if (website) {
    if (site.live) signals.push({ type: 'good', text: 'الموقع المعلن يستجيب الآن (' + (site.status || 200) + ').' });
    else if (site.blocked) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'الموقع يمنع الفحص الآلي، فلا نعرف محتواه.' });
    else if (site.error) signals.push({ type: 'bad', text: 'الموقع المعلن لم يستجب إطلاقًا.' });
    else if (site.status >= 400) signals.push({ type: 'bad', text: 'الصفحة المعلنة ترجع خطأ ' + site.status + '.' });
    if (site.parked) signals.push({ type: 'bad', text: 'الصفحة تبدو نطاقًا معروضًا للبيع.' });
    if (site.https === false) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'الموقع لا يستخدم HTTPS.' });
  } else {
    signals.push({ type: 'bad', text: 'لا موقع إلكتروني معروف لهذه الجهة.' });
  }
  if (report.domain && report.domain.age) {
    const y = report.domain.age.years;
    if (y < 1) signals.push({ type: 'bad', text: 'عمر النطاق أقل من سنة (' + Math.max(1, report.domain.age.days) + ' يومًا).' });
    else if (y < 3) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'عمر النطاق ' + y + ' سنة فقط.' });
    else signals.push({ type: 'good', text: 'النطاق مسجّل منذ ' + report.domain.age.since + ' (' + y + ' سنة).' });
  }
  if (report.domain && report.domain.mismatch && report.domain.mismatch.flag) {
    signals.push({ type: 'bad', text: report.domain.mismatch.text });
  }
  if (report.socials.length) signals.push({ type: 'good', text: report.socials.length + ' حساب عام بدليل، لا بتخمين.' });
  if (report.reputation.news.length) signals.push({ type: 'good', text: report.reputation.news.length + ' خبر منشور بالاسم.' });

  const bad = signals.filter((x) => x.type === 'bad').length;
  const good = signals.filter((x) => x.type === 'good').length;
  if (!osmMatch && !website && !report.socials.length) {
    level = 'unknown';
  } else if (bad >= 2) {
    level = 'risk';
  } else if (bad === 1 || good <= 1) {
    level = 'caution';
  } else {
    level = 'ok';
  }
  const headlines = {
    unknown: 'لم نجد ما يكفي للحكم على هذه الجهة من المصادر العامة.',
    risk: 'فيه أكثر من إشارة خطر — لا تدفع قبل أن تتحقق مباشرة من الجهة.',
    caution: 'فيه ما يستحق التحقق قبل الدفع، وليس بالضرورة خطرًا.',
    ok: 'الإشارات العامة متسقة. هذا لا يعني ضمانًا، لكن لا شيء هنا يناقض وجود الجهة.',
  };
  report.verdict = { level, headline: headlines[level], signals };

  report.meta.durationMs = Date.now() - started;
  return report;
}

/* ------------------------------------------------------------- worker shell */

const RATE = new Map();
const CACHE_TTL = 60 * 60 * 6; // six hours: gentle on Nominatim, Overpass, Cert Spotter

function rateLimited(ip) {
  const now = Date.now();
  const win = 60 * 1000;
  const arr = (RATE.get(ip) || []).filter((t) => now - t < win);
  arr.push(now);
  RATE.set(ip, arr);
  if (RATE.size > 5000) RATE.clear();
  return arr.length > 15;
}

async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const city = (url.searchParams.get('city') || '').trim();
  if (!q) return json({ error: 'missing_q', message: 'اكتب اسم الشركة أو المكان أولًا.' }, 400);

  const ip = request.headers.get('cf-connecting-ip') || 'anon';
  if (rateLimited(ip)) {
    return json({ error: 'rate_limited', message: 'عدد كبير من الطلبات. انتظر دقيقة ثم أعد المحاولة.' }, 429);
  }

  const key = new Request('https://shadowmap.internal/cache/v1/' + encodeURIComponent((q + '|' + city).toLowerCase()), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (cache) {
    const hit = await cache.match(key);
    if (hit) {
      const body = await hit.text();
      return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'x-shadowmap-cache': 'hit', 'cache-control': 'public, max-age=600' } });
    }
  }

  let report;
  try {
    report = await buildReport(q, city);
  } catch (e) {
    return json({ error: 'build_failed', message: 'تعذّر إكمال التقرير: ' + String(e && e.message ? e.message : e) }, 500);
  }

  const body = JSON.stringify(report);
  if (cache) {
    const put = cache.put(key, new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${CACHE_TTL}` } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(put);
  }
  return new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-shadowmap-cache': 'miss', 'cache-control': 'public, max-age=600' },
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/report') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return handleApi(request, env, ctx);
    }
    if (url.pathname === '/api/health') {
      return json({ ok: true, version: VERSION, time: new Date().toISOString() });
    }
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  },
};
