/* ==========================================================================
   FARKO — Arabic-first public-source due diligence for any place or company
   Free sources only, no API keys, no paid data:
     OpenStreetMap (Nominatim + Overpass) · Wikidata · Wikipedia
     RDAP (rdap.org) · Certificate Transparency (Cert Spotter)
     Google News RSS · the entity own website
   Nothing here invents a fact: every line carries a source URL and a date.
   ========================================================================== */

const VERSION = '4.2.0';
/* The build identity is written by tools/build-worker.mjs as a hash of the sources that make
   up the worker. It is in the edge cache key, so a deploy that changes any scoring or
   resolution rule cannot be served a report computed under the old one. A manual version
   constant was not enough: VERSION stayed at 4.2.0 across a deploy that changed the scoring,
   and readers got the previous answer from a warm cache. */
const BUILD_ID = 'dev';
/* One honest name for every request this tool makes. It says what it is and where to complain,
   which is what a provider needs in order to throttle us politely or ask us to stop. It is not a
   browser string: pretending to be Chrome is how a source ends up allowing us where it would
   refuse a bot, and that is the provider's decision, not ours. */
const UA = 'FARKO/1.0 (public-source due-diligence tool; +https://shadowmap-bod.pages.dev)';
const CLIENT_UA = UA;

/* Every one of these is a ceiling, not a target: a source that has not answered by
   then prints as "did not answer" and the report moves on. A bank will not sit
   through a 23-second page, so the slow end of each range is deliberately short. */
const TIMEOUTS = { nominatim: 6000, overpass: 9000, rdap: 4000, ct: 4000, news: 6000, site: 4000, wiki: 5000 };

/* ---------------------------------------------------------------- utilities */

/* KNOWN LIMIT, not yet fixed: the subrequest counter below is module state, so it is shared by
   every report the same isolate is serving at that moment, and resetSubrequests() zeroes it for
   all of them. The design already treats it as one counter per report, and the live evidence
   supports that reading (16 concurrent reports all resolved identity correctly). But a harness
   that shares one module instance between concurrent reports reproduces the two symptoms that
   were seen on the live build: the corporate stage printed as "مؤجل" in 6 of 6 reports, and
   the entity flipping to a map record at confidence 25. The corporate slice is now reserved at
   fire time, which protects it either way; the counter itself is still not per request, so under
   real concurrency a report's own "used" figure is not necessarily its own. The fix is a budget
   object threaded through the call sites, not a change to this comment. */

/* one counter for every outbound request the engine makes: the free tier caps them,
   so the report says how many it used instead of failing without an explanation */
let SUBS_REQ = 0;
function subrequestsUsed() { return SUBS_REQ; }
let SEARCH_CALLS = 0;
function resetSubrequests() { SUBS_REQ = 0; SEARCH_CALLS = 0; BUDGET_HIT = false; BUDGET_BLOCKED = false; SUBS_RESERVED = 0; }
/* a report asks the web for at most two phrasings. Each ask is four engines, and
   four asks was sixteen subrequests of search before a registry had been read. */
const SEARCH_CALL_LIMIT = 2;
function searchCallAllowed() { if (SEARCH_CALLS >= SEARCH_CALL_LIMIT) return false; SEARCH_CALLS += 1; return true; }
/* one report may ask this many public sources. Past it, the rest of the connectors
   print as not run, with the reason, instead of pushing the whole page over the
   worker's resource ceiling and returning nothing at all. */
/* Cloudflare allows 50 subrequests per invocation on this plan. The budget sits
   below it so the report degrades source by source instead of the whole page dying
   with "Too many subrequests by single Worker invocation". */
/* 30, not 38: measured on the live deployment on 2026-12-19, a report that stayed inside 38
   still hit the platform's own "Too many subrequests by single Worker invocation" ceiling,
   because a followed redirect is one fetch() call here and several subrequests at the edge, and
   the username check keeps its own fetches outside this counter. The budget now leaves room for
   both, and a source that does not run is printed as not run. */
const SUBS_BUDGET = 30;
/* A stage that must not lose a race reserves its requests when it is FIRED, not when it runs.
   The corporate stage is chained on the registry, and that fixed its order but not its share:
   its allowance was computed at the moment the registry answered, and under load the registry
   answers late (a 429, then a backoff, then a retry), by which time the rest of the report had
   already spent the budget. Two of sixteen concurrent reports printed the corporate stage as
   deferred while identity was correct. A reservation is subtracted from what every other source
   can see, and timed() refuses an unreserved call that would spend into it, so the requests are
   still there when the stage that reserved them runs. */
let SUBS_RESERVED = 0;
function subsLeft() { return SUBS_BUDGET - SUBS_REQ - SUBS_RESERVED; }
function subrequestsReserved() { return SUBS_RESERVED; }
/* A reservation belongs to the stage that took it. It used to be a bare number, and the release
   was arithmetic on the shared pool: a stage giving back "what it had left" could give back
   somebody else's hold, and a stage whose chain rejected never gave anything back at all. The
   handle names its owner, so a release takes back exactly what that owner still holds, and a
   stage that never ran cannot be mistaken for one that spent its share. */
function reserveSubs(n) {
  const want = Math.max(0, Math.floor(Number(n) || 0));
  const granted = Math.max(0, Math.min(want, SUBS_BUDGET - SUBS_REQ - SUBS_RESERVED));
  SUBS_RESERVED += granted;
  return { taken: granted, left: granted };
}
function reservationLeft(h) {
  return h && typeof h === 'object' ? Math.max(0, Math.floor(Number(h.left) || 0)) : 0;
}
/* gives back only what this reservation still holds, and only once */
function releaseReservation(h) {
  if (!h || typeof h !== 'object') return SUBS_RESERVED;
  const back = reservationLeft(h);
  h.left = 0;
  SUBS_RESERVED = Math.max(0, SUBS_RESERVED - back);
  return SUBS_RESERVED;
}
/* The floor: the requests the report cannot be honest without. The registry, the domain's own
   registration record and the site itself take theirs before the pool is open to anyone else, so
   a source that races faster cannot spend the answer away. One handle, closed once, at the end. */
let SUBS_FLOOR = null;
function openFloor(n) {
  SUBS_FLOOR = reserveSubs(n);
  return SUBS_FLOOR;
}
function floorHandle() { return SUBS_FLOOR; }
function closeFloor() {
  const h = SUBS_FLOOR;
  SUBS_FLOOR = null;
  releaseReservation(h);
  return SUBS_RESERVED;
}
function releaseSubs(n) {
  SUBS_RESERVED = Math.max(0, SUBS_RESERVED - Math.max(0, Math.floor(Number(n) || 0)));
  return SUBS_RESERVED;
}

/* == subrequests:begin == */
/* Every request this tool makes leaves with a name on it. A provider that wants to throttle us,
   or ask us to stop, has to be able to see who we are; a request with no User-Agent is also one
   some services answer with 400, which reads on the page exactly like a source that had nothing
   to say. A caller that sets its own User-Agent keeps it. */
/* Cache keys never carry the submitted text. A key that holds the value is a store of the value:
   it is written by the runtime, it is readable by whoever can read the cache, and it survives the
   request that produced it. Two 32-bit FNV-1a passes over the string, hex, is a key, not a record. */
function qkey(s) {
  const str = String(s == null ? '' : s).toLowerCase();
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + c * (i + 7)) >>> 0; h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function withUserAgent(opts) {
  const o = opts || {};
  const headers = { ...(o.headers || {}) };
  const has = Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent');
  if (!has) headers['user-agent'] = UA;
  return { ...o, headers };
}

async function timed(url, opts = {}, ms = 9000, reservation = false) {
  opts = withUserAgent(opts);
  /* a reserved call is the one its reservation was taken for: it may spend up to the ceiling
     itself, and it gives its own reservation back as it spends, so what is left for every other
     source stays exact. The reservation is the handle its owner was given; a handle with nothing
     left is spent, and a spent handle is a caller like any other, not a licence to exceed the
     ceiling. */
  const owned = Boolean(reservation && typeof reservation === 'object');
  const reserved = owned ? reservationLeft(reservation) > 0 : Boolean(reservation);
  const ceiling = reserved ? SUBS_BUDGET : SUBS_BUDGET - SUBS_RESERVED;
  if (SUBS_REQ >= ceiling) {
    /* Two different facts live here and the page needs both. BUDGET_HIT means the report spent
       its whole ceiling; a stage that reserved requests still has its slots, so that stays false
       when only the reserved line stopped the call. BUDGET_BLOCKED means "a source was turned
       away because of the budget", either way, which is what a connector's own catch cannot tell
       apart from a provider refusing it. */
    BUDGET_BLOCKED = true;
    if (SUBS_REQ >= SUBS_BUDGET) BUDGET_HIT = true;
    /* The invocation is at its limit. This is NOT an HTTP answer from a provider and must never
       be shaped like one: the moment it carried a status code, every connector that reads a 429
       printed a source that was never asked as one that answered and refused. */
    throw budgetError(SUBS_REQ >= SUBS_BUDGET ? BUDGET_NOTE : BUDGET_NOTE_RESERVED);
  }
  SUBS_REQ += 1;
  if (reserved) {
    SUBS_RESERVED = Math.max(0, SUBS_RESERVED - 1);
    if (owned) reservation.left = Math.max(0, reservationLeft(reservation) - 1);
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    return res;
  } catch (e) {
    /* The platform's own ceiling is the one that kills the page: it throws from whichever
       fetch is in flight, which is why a healthy registry came back as "could not be reached".
       Once it throws, nothing else may ask the network in this invocation, so the counter is
       taken to its limit and the caller gets the same budget answer as a spent budget. */
    const msg = String((e && e.message) || e);
    if (/too many subrequests|subrequest/i.test(msg)) {
      SUBS_REQ = SUBS_BUDGET;
      BUDGET_HIT = true;
      throw budgetError();
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}
const BUDGET_NOTE = 'ماتسألناهوش: وصلنا لسقف الطلبات، فالمصدر ده ماتسألش';
/* the other way a source is not asked, and it is not the same fact: the requests are still there,
   held for the registry structure, which is part of the answer rather than colour on it */
const BUDGET_NOTE_RESERVED = 'متسألش: الطلبات الفاضلة في التقرير ده محجوزة لهيكل السجل، لأنه جزء من الإجابة، فمصدر إثراء مش ممكن يصرفها';
let BUDGET_HIT = false;
function budgetWasHit() { return BUDGET_HIT; }
let BUDGET_BLOCKED = false;
/* true when any source was turned away by the budget, spent ceiling or held reservation */
function budgetRefused() { return BUDGET_BLOCKED; }
/* An error, not a Response. A Response can be read for a status code, and any surface that reads
   one will invent a provider answer out of it; an error cannot. */
function budgetError(note) {
  const e = new Error(note || BUDGET_NOTE);
  e.name = 'BudgetReached';
  e.budget = true;
  return e;
}
function isBudgetError(e) {
  return Boolean(e && (e.name === 'BudgetReached' || e.budget === true));
}
/* Anything that renders a source status must check this before it reads a status code, so a
   source that was never asked can never be printed as one that answered and refused. */
function budgetAnswer(res) {
  try {
    if (!res) return false;
    if (res.budget === true) return true;
    return Boolean(res.headers && res.headers.get('x-fark-budget'));
  } catch (e) { return false; }
}
/* A status code is a fact from the server, and some servers answer with codes that are not in the
   HTTP standard at all: Nominatim blocks automated clients with 629 "Unknown Error". */
function httpStatusWords(status) {
  const n = Number(status);
  if (!Number.isFinite(n) || n <= 0) return 'مفيش حالة HTTP صالحة';
  if (n >= 100 && n <= 599) return 'HTTP ' + n;
  if (n >= 600 && n <= 699) return 'HTTP ' + n + '، وهي حالة غير قياسية بعض السيرفرات بتستخدمها تمنع بيها العملاء الآليين بدل ما ترد';
  return 'حالة ' + n + '، ودي مش حالة HTTP خالص';
}
/* == subrequests:end == */

async function getText(url, opts = {}, ms = 9000, reservation) {
  const headers = { 'user-agent': UA, accept: '*/*', ...(opts.headers || {}) };
  let res;
  try {
    /* a caller that holds a reservation hands it down, so the request it makes is charged to its
       own hold instead of to whatever is left of the report's pool */
    res = await timed(url, { ...opts, headers }, ms, reservation);
  } catch (e) {
    /* the budget is reported as itself, with no status, so no caller can mistake it for a
       provider that answered */
    if (isBudgetError(e)) return { ok: false, budget: true, status: null, url, text: '', headers: null, budgetNote: BUDGET_NOTE };
    throw e;
  }
  const text = await res.text();
  return { ok: res.ok, status: res.status, url: res.url || url, text, headers: res.headers };
}

async function getJSON(url, opts = {}, ms = 9000, reservation) {
  const r = await getText(url, { ...opts, headers: { accept: 'application/json', ...(opts.headers || {}) } }, ms, reservation);
  if (r.budget) return { ok: false, budget: true, status: null, url: r.url, data: null, budgetNote: BUDGET_NOTE };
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
  'hotel', 'hotels', 'فندق', 'شركة', 'شركه', 'شركة', 'store', 'متجر', 'restaurant', 'مطعم',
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
  osm: 'معلن في بيانات الخرائط (OpenStreetMap)',
  site: 'لينك من الموقع الرسمي',
  handle: 'تطابق هاندل بالظبط',
  nameCity: 'اسم ومدينة مطابقين',
  wiki: 'Wikipedia / Wikidata',
  rdap: 'سجل الدومين في السجل (RDAP)',
  ct: 'شفافية الشهادات (CT)',
  news: 'أخبار منشورة',
  commons: 'Wikimedia Commons',
  own: 'من الموقع الرسمي',
};

function ev(label, sourceName, url, strength, date) {
  return { label, source: sourceName, url: url || null, strength, date: date || today() };
}

function unavailable(reason) {
  return { value: null, status: 'unavailable', reason: reason || 'مفيش مصدر عام اتلقى' };
}

function found(value, evidence, extra) {
  return { value, status: 'found', evidence, ...(extra || {}) };
}

/* MD5, because Gravatar keys an avatar by the lowercase md5 of the address and the
   Web Crypto API does not offer it. Small, self-contained, no dependency. */
function md5Hex(input) {
  const s = unescape(encodeURIComponent(String(input)));
  function add32(a, b) { return (a + b) & 0xFFFFFFFF; }
  function cmn(q, a, b, x, s2, t) { return add32((add32(add32(a, q), add32(x, t)) << s2) | (add32(add32(a, q), add32(x, t)) >>> (32 - s2)), b); }
  function ff(a, b, c, d, x, s2, t) { return cmn((b & c) | (~b & d), a, b, x, s2, t); }
  function gg(a, b, c, d, x, s2, t) { return cmn((b & d) | (c & ~d), a, b, x, s2, t); }
  function hh(a, b, c, d, x, s2, t) { return cmn(b ^ c ^ d, a, b, x, s2, t); }
  function ii(a, b, c, d, x, s2, t) { return cmn(c ^ (b | ~d), a, b, x, s2, t); }
  const x = [];
  const len = s.length;
  for (let i = 0; i < len; i++) x[i >> 2] = (x[i >> 2] || 0) | (s.charCodeAt(i) << ((i % 4) * 8));
  x[len >> 2] = (x[len >> 2] || 0) | (0x80 << ((len % 4) * 8));
  const bits = len * 8;
  const n = (((len + 8) >> 6) + 1) * 16;
  for (let i = 0; i < n; i++) x[i] = x[i] || 0;
  x[n - 2] = bits & 0xFFFFFFFF;
  x[n - 1] = Math.floor(bits / 4294967296);
  let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
  for (let i = 0; i < n; i += 16) {
    const oa = a, ob = b, oc = c, od = d;
    a = ff(a, b, c, d, x[i], 7, -680876936); d = ff(d, a, b, c, x[i + 1], 12, -389564586);
    c = ff(c, d, a, b, x[i + 2], 17, 606105819); b = ff(b, c, d, a, x[i + 3], 22, -1044525330);
    a = ff(a, b, c, d, x[i + 4], 7, -176418897); d = ff(d, a, b, c, x[i + 5], 12, 1200080426);
    c = ff(c, d, a, b, x[i + 6], 17, -1473231341); b = ff(b, c, d, a, x[i + 7], 22, -45705983);
    a = ff(a, b, c, d, x[i + 8], 7, 1770035416); d = ff(d, a, b, c, x[i + 9], 12, -1958414417);
    c = ff(c, d, a, b, x[i + 10], 17, -42063); b = ff(b, c, d, a, x[i + 11], 22, -1990404162);
    a = ff(a, b, c, d, x[i + 12], 7, 1804603682); d = ff(d, a, b, c, x[i + 13], 12, -40341101);
    c = ff(c, d, a, b, x[i + 14], 17, -1502002290); b = ff(b, c, d, a, x[i + 15], 22, 1236535329);
    a = gg(a, b, c, d, x[i + 1], 5, -165796510); d = gg(d, a, b, c, x[i + 6], 9, -1069501632);
    c = gg(c, d, a, b, x[i + 11], 14, 643717713); b = gg(b, c, d, a, x[i], 20, -373897302);
    a = gg(a, b, c, d, x[i + 5], 5, -701558691); d = gg(d, a, b, c, x[i + 10], 9, 38016083);
    c = gg(c, d, a, b, x[i + 15], 14, -660478335); b = gg(b, c, d, a, x[i + 4], 20, -405537848);
    a = gg(a, b, c, d, x[i + 9], 5, 568446438); d = gg(d, a, b, c, x[i + 14], 9, -1019803690);
    c = gg(c, d, a, b, x[i + 3], 14, -187363961); b = gg(b, c, d, a, x[i + 8], 20, 1163531501);
    a = gg(a, b, c, d, x[i + 13], 5, -1444681467); d = gg(d, a, b, c, x[i + 2], 9, -51403784);
    c = gg(c, d, a, b, x[i + 7], 14, 1735328473); b = gg(b, c, d, a, x[i + 12], 20, -1926607734);
    a = hh(a, b, c, d, x[i + 5], 4, -378558); d = hh(d, a, b, c, x[i + 8], 11, -2022574463);
    c = hh(c, d, a, b, x[i + 11], 16, 1839030562); b = hh(b, c, d, a, x[i + 14], 23, -35309556);
    a = hh(a, b, c, d, x[i + 1], 4, -1530992060); d = hh(d, a, b, c, x[i + 4], 11, 1272893353);
    c = hh(c, d, a, b, x[i + 7], 16, -155497632); b = hh(b, c, d, a, x[i + 10], 23, -1094730640);
    a = hh(a, b, c, d, x[i + 13], 4, 681279174); d = hh(d, a, b, c, x[i], 11, -358537222);
    c = hh(c, d, a, b, x[i + 3], 16, -722521979); b = hh(b, c, d, a, x[i + 6], 23, 76029189);
    a = hh(a, b, c, d, x[i + 9], 4, -640364487); d = hh(d, a, b, c, x[i + 12], 11, -421815835);
    c = hh(c, d, a, b, x[i + 15], 16, 530742520); b = hh(b, c, d, a, x[i + 2], 23, -995338651);
    a = ii(a, b, c, d, x[i], 6, -198630844); d = ii(d, a, b, c, x[i + 7], 10, 1126891415);
    c = ii(c, d, a, b, x[i + 14], 15, -1416354905); b = ii(b, c, d, a, x[i + 5], 21, -57434055);
    a = ii(a, b, c, d, x[i + 12], 6, 1700485571); d = ii(d, a, b, c, x[i + 3], 10, -1894986606);
    c = ii(c, d, a, b, x[i + 10], 15, -1051523); b = ii(b, c, d, a, x[i + 1], 21, -2054922799);
    a = ii(a, b, c, d, x[i + 8], 6, 1873313359); d = ii(d, a, b, c, x[i + 15], 10, -30611744);
    c = ii(c, d, a, b, x[i + 6], 15, -1560198380); b = ii(b, c, d, a, x[i + 13], 21, 1309151649);
    a = ii(a, b, c, d, x[i + 4], 6, -145523070); d = ii(d, a, b, c, x[i + 11], 10, -1120210379);
    c = ii(c, d, a, b, x[i + 2], 15, 718787259); b = ii(b, c, d, a, x[i + 9], 21, -343485551);
    a = add32(a, oa); b = add32(b, ob); c = add32(c, oc); d = add32(d, od);
  }
  const hex = (v) => {
    let out = '';
    for (let i = 0; i < 4; i++) out += ('0' + ((v >> (i * 8)) & 0xFF).toString(16)).slice(-2);
    return out;
  };
  return hex(a) + hex(b) + hex(c) + hex(d);
}
