/* --------------------------------------------- query types, search links, DNS */

function classifyQuery(raw) {
  const q = String(raw || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(q)) return 'email';
  if (/^\d{14}$/.test(q)) return 'national_id';
  if (/^\+?[\d][\d\s\-()]{6,}$/.test(q) && q.replace(/\D/g, '').length >= 7) return 'phone';
  if (socialProfile(q)) return 'social';
  if (registrationNumber(q)) return 'registration';
  if (/^[^\s]+\.[a-z]{2,}(\.[a-z]{2,})?$/i.test(q) && !q.includes('@')) return 'دومين';
  return 'name';
}

/* A social profile URL is an input in its own right: it names a platform and a handle, and
   reading it as a company name loses both. Recognising a profile URL is not the same as
   reading the profile: nothing behind a login is fetched, and the page says which engine
   actually answered. */
const SOCIAL_HOSTS = [
  { platform: 'linkedin', kind: 'صفحة شركة', re: /^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/([A-Za-z0-9\-_%.]{2,90})/i },
  { platform: 'linkedin', kind: 'بروفايل شخص', re: /^https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%.]{2,90})/i },
  { platform: 'instagram', kind: 'profile', re: /^https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9_.]{2,40})/i },
  { platform: 'facebook', kind: 'page', re: /^https?:\/\/(?:www\.|web\.|m\.)?facebook\.com\/([A-Za-z0-9.\-_]{2,80})/i },
  { platform: 'tiktok', kind: 'profile', re: /^https?:\/\/(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]{2,40})/i },
  { platform: 'x', kind: 'profile', re: /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{2,20})/i },
  { platform: 'youtube', kind: 'channel', re: /^https?:\/\/(?:www\.)?youtube\.com\/(?:@|c\/|channel\/)([A-Za-z0-9.\-_]{2,60})/i },
  { platform: 'github', kind: 'account', re: /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9.\-]{1,39})\/?$/i },
];

function socialProfile(raw) {
  const q = String(raw || '').trim();
  if (!/^https?:\/\//i.test(q)) return null;
  for (const h of SOCIAL_HOSTS) {
    const m = h.re.exec(q);
    if (!m) continue;
    const handle = String(m[1] || '').replace(/\/+$/, '');
    if (!handle || /^(explore|search|about|help|login|signup|watch|feed|share)$/i.test(handle)) return null;
    return { platform: h.platform, kind: h.kind, handle, url: q.slice(0, 300) };
  }
  return null;
}

/* A registration number names a company in a register. Recognising one is cheap; looking it
   up needs a registry that accepts numbers, and this deployment has none without a key, so
   the report says exactly that rather than running a name search and calling it a match. */
const REGISTRATION_FORMS = [
  { scheme: 'سجل الشركات البريطاني (Companies House)', re: /^(?:[A-Z]{2}\d{6}|\d{8})$/i },
  { scheme: 'السجل التجاري الألماني (Handelsregister)', re: /^(HR[AB])\s?\d{2,7}$/i },
  { scheme: 'SIREN/SIRET الفرنسي', re: /^\d{9}(\d{5})?$/ },
  { scheme: 'EU VAT', re: /^[A-Z]{2}[0-9A-Z]{8,12}$/ },
  { scheme: 'US EIN', re: /^\d{2}-\d{7}$/ },
];

function registrationNumber(raw) {
  const q = String(raw || '').trim();
  if (q.length < 6 || q.length > 20) return null;
  for (const f of REGISTRATION_FORMS) {
    if (f.re.test(q)) return { scheme: f.scheme, value: q.toUpperCase() };
  }
  return null;
}

const PLATFORM_SEARCH = [
  { id: 'linkedin-company', label: 'LinkedIn، شركات', build: (q) => 'https://www.linkedin.com/search/results/companies/?keywords=' + encodeURIComponent(q) },
  { id: 'linkedin-people', label: 'LinkedIn، أشخاص', build: (q) => 'https://www.linkedin.com/search/results/people/?keywords=' + encodeURIComponent(q) },
  { id: 'facebook', label: 'Facebook', build: (q) => 'https://www.facebook.com/search/top?q=' + encodeURIComponent(q) },
  { id: 'instagram', label: 'Instagram', build: (q) => 'https://www.instagram.com/explore/search/keyword/?q=' + encodeURIComponent(q) },
  { id: 'tiktok', label: 'TikTok', build: (q) => 'https://www.tiktok.com/search?q=' + encodeURIComponent(q) },
  { id: 'x', label: 'X (Twitter)', build: (q) => 'https://x.com/search?q=' + encodeURIComponent(q) },
  { id: 'github', label: 'GitHub', build: (q) => 'https://github.com/search?q=' + encodeURIComponent(q) + '&type=users' },
  { id: 'bluesky', label: 'Bluesky', build: (q) => 'https://bsky.app/search?q=' + encodeURIComponent(q) },
  { id: 'google', label: 'بحث Google', build: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q) },
];

function platformLinks(query) {
  return PLATFORM_SEARCH.map((p) => ({
    id: p.id,
    label: p.label,
    url: p.build(query),
    note: 'لينك بحث تفتحه بنفسك في المنصة. إحنا مش بنقرا صفحة أي حد.',
  }));
}

/* DNS over HTTPS — free, no key, works server-side. */
async function doh(name, type) {
  const url = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type;
  try {
    const r = await getJSON(url, { headers: { accept: 'application/dns-json' } }, 8000);
    if (!r.ok || !r.data || !r.data.Answer) return { ok: true, answers: [], sourceUrl: url };
    return {
      ok: true,
      sourceUrl: url,
      answers: r.data.Answer.map((a) => String(a.data)).slice(0, 10),
    };
  } catch (e) {
    return { ok: false, answers: [], sourceUrl: url, error: String(e) };
  }
}

/* Bluesky public API — actor search by name. Name-only evidence, strength 1. */
async function blueskyActors(name) {
  const url = 'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActors?limit=10&q=' + encodeURIComponent(name);
  try {
    const r = await getJSON(url, {}, 9000);
    if (!r.ok || !r.data || !Array.isArray(r.data.actors)) return { ok: false, items: [], sourceUrl: url };
    const items = r.data.actors
      .filter((a) => a && a.handle)
      .map((a) => ({
        handle: a.handle,
        displayName: a.displayName || '',
        description: (a.description || '').slice(0, 160),
        url: 'https://bsky.app/profile/' + a.handle,
        score: Math.max(similarity(a.displayName || '', name), similarity(a.handle.replace(/[._-]/g, ' '), name)),
      }))
      .filter((a) => a.score >= 0.5)
      .slice(0, 5);
    return { ok: true, items, sourceUrl: url };
  } catch (e) {
    return { ok: false, items: [], sourceUrl: url, error: String(e) };
  }
}

/* GitHub public search — users and organisations matching the name. */
async function githubUsers(name) {
  const url = 'https://api.github.com/search/users?per_page=5&q=' + encodeURIComponent(name);
  try {
    const r = await getJSON(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': UA } }, 9000);
    if (!r.ok || !r.data || !Array.isArray(r.data.items)) return { ok: false, items: [], sourceUrl: url };
    const items = r.data.items
      .map((u) => ({
        login: u.login,
        type: u.type,
        url: u.html_url,
        score: similarity(u.login.replace(/[._-]/g, ' '), name),
      }))
      .filter((u) => u.score >= 0.6)
      .slice(0, 4);
    return { ok: true, items, sourceUrl: url };
  } catch (e) {
    return { ok: false, items: [], sourceUrl: url, error: String(e) };
  }
}

/* ---------------------------------------------- pluggable بحث الويب provider
   A free search API key is expected later (2,500 free queries, no card).
   Set SEARCH_API_KEY (and optionally SEARCH_API_URL) in the Pages project's
   environment variables; everything below works with the key absent.
   The parser accepts the common shapes: Tavily {results:[{title,url,content}]},
   Brave {web:{results:[{title,url,description}]}}, Serper {organic:[{title,link,snippet}]}. */

const SEARCH_DEFAULT_URL = 'https://api.tavily.com/search';

function searchConfig(env) {
  const key = env && (env.SEARCH_API_KEY || env.TAVILY_API_KEY || env.BRAVE_API_KEY || env.SERPER_API_KEY);
  const url = (env && env.SEARCH_API_URL) || SEARCH_DEFAULT_URL;
  return { key: key || null, url };
}

function parseSearchResults(data) {
  const out = [];
  const push = (title, link, snippet) => {
    if (!link || !title) return;
    out.push({ title: String(title).slice(0, 200), url: String(link), snippet: String(snippet || '').slice(0, 300) });
  };
  if (Array.isArray(data.results)) for (const r of data.results) push(r.title, r.url, r.content || r.snippet);
  if (data.web && Array.isArray(data.web.results)) for (const r of data.web.results) push(r.title, r.url, r.description);
  if (Array.isArray(data.organic)) for (const r of data.organic) push(r.title, r.link, r.snippet);
  return out.slice(0, 10);
}


/* ------------------------------------------------------- broad بحث الويب
   Every free engine that actually answers the worker, asked in parallel, merged
   by URL. Each hit remembers which engine returned it, and each engine reports
   whether it answered, refused or timed out: a silent engine is never allowed
   to look like a source that searched and found nothing. */
const BROAD_ENGINES = [
  ['brave', 'Brave', (q) => 'https://search.brave.com/search?q=' + encodeURIComponent(q)],
  ['marginalia', 'Marginalia', (q) => 'https://search.marginalia.nu/search?query=' + encodeURIComponent(q)],
  ['mojeek', 'Mojeek', (q) => 'https://www.mojeek.com/search?q=' + encodeURIComponent(q)],
];

/* Tavily's keyless mode needs no account and no key. It is asked alongside the
   HTML engines because it answers in under a second and returns extracted
   content, which is what a report can actually cite. */
async function tavilyKeyless(query) {
  const started = Date.now();
  try {
    const res = await timed('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tavily-access-mode': 'keyless', accept: 'application/json' },
      body: JSON.stringify({ query, max_results: 10 }),
    }, 8000);
    if (!res.ok) {
      return { id: 'tavily', name: 'Tavily (keyless)', status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, ms: Date.now() - started, items: [] };
    }
    let data = null;
    try { data = JSON.parse((await res.text()).slice(0, 300000)); } catch (e) { data = null; }
    const items = ((data && data.results) || []).map((r) => ({
      title: String(r.title || '').slice(0, 160),
      url: String(r.url || ''),
      snippet: String(r.content || '').replace(/\s+/g, ' ').slice(0, 300),
      engine: 'tavily',
    })).filter((r) => r.url && r.title);
    return { id: 'tavily', name: 'Tavily (keyless)', status: items.length ? 'answered' : 'answered-empty', http: res.status, ms: Date.now() - started, items };
  } catch (e) {
    const aborted = String(e && e.name) === 'AbortError' || /abort|timeout/i.test(String(e));
    return { id: 'tavily', name: 'Tavily (keyless)', status: aborted ? 'timed-out' : 'error', http: null, ms: Date.now() - started, items: [] };
  }
}


/* Serper is a fallback only: its credits are one-time and do not renew, so it
   is asked only after Tavily returned a quota or rate-limit answer on this run.
   Never on a routine query. The report prints which keyed engine answered. */
async function serperSearch(query, key) {
  const started = Date.now();
  if (!key) return { id: 'serper', name: 'Serper (keyed, fallback)', status: 'not-configured', http: null, ms: null, items: [] };
  try {
    const res = await timed('https://google.serper.dev/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, accept: 'application/json' },
      body: JSON.stringify({ q: query, num: 10 }),
    }, 8000);
    if (!res.ok) return { id: 'serper', name: 'Serper (keyed, fallback)', status: res.status === 429 || res.status === 403 ? 'rate-limited' : 'refused', http: res.status, ms: Date.now() - started, items: [] };
    const data = JSON.parse((await res.text()).slice(0, 300000));
    const items = (data.organic || []).map((r) => ({ title: String(r.title || '').slice(0, 160), url: String(r.link || ''), snippet: String(r.snippet || '').slice(0, 300), engine: 'serper' })).filter((r) => r.url && r.title);
    return { id: 'serper', name: 'Serper (keyed, fallback)', status: items.length ? 'answered' : 'answered-empty', http: res.status, ms: Date.now() - started, items, keyed: true };
  } catch (e) {
    const aborted = String(e && e.name) === 'AbortError' || /abort|timeout/i.test(String(e));
    return { id: 'serper', name: 'Serper (keyed, fallback)', status: aborted ? 'timed-out' : 'error', http: null, ms: Date.now() - started, items: [] };
  }
}

const ENGINE_SKIP = /\b(brave\.com|marginalia\.nu|mojeek\.com|duckduckgo\.com|google\.com|startpage\.com|yandex\.[a-z.]+|bing\.com|searx\.[a-z.]+|schema\.org|w3\.org|creativecommons\.org)\b/i;

function parseEngineHtml(html, engineId) {
  const out = [];
  const text = String(html || '');
  const re = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]{0,300}?)<\/a>/gi;
  let m;
  while ((m = re.exec(text)) && out.length < 12) {
    let href = m[1];
    if (href.startsWith('//')) href = 'https:' + href;
    if (!/^https?:\/\//.test(href)) continue;
    if (ENGINE_SKIP.test(href)) continue;
    if (/\.(css|js|png|jpg|svg|ico|woff2?)(\?|$)/i.test(href)) continue;
    const title = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!title || title.length < 3) continue;
    out.push({ title: title.slice(0, 160), url: href, snippet: '', engine: engineId });
  }
  return out;
}

function urlKey(u) {
  try {
    const x = new URL(u);
    x.hash = '';
    for (const p of [...x.searchParams.keys()]) if (/^utm_|^ref$|^source$/.test(p)) x.searchParams.delete(p);
    return (x.host.replace(/^www\./, '') + x.pathname.replace(/\/$/, '') + (x.search || '')).toLowerCase();
  } catch (e) { return String(u).toLowerCase(); }
}

async function broadSearch(query, env) {
  const started = Date.now();
  /* a report asks the web up to four times with slightly different phrasings, and
     each ask used to fire four engines: sixteen subrequests of a forty-five budget
     on search alone, before any registry was read. The answers are kept for half an
     hour per query, and an ask that would take the budget below the reserve does
     not happen at all — it says so rather than spending what the registries need. */
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const ckey = cache ? new Request('https://fark.internal/search/' + qkey(query)) : null;
  if (cache && ckey) {
    try {
      const hit = await cache.match(ckey);
      if (hit) return await hit.json();
    } catch (e) { /* a miss is the normal case */ }
  }
  if (!searchCallAllowed()) {
    return { items: [], ms: null, engines: [{ id: 'skipped', name: 'بحث الويب', status: 'not-run', http: null, hits: 0, note: 'التقرير ده كان سأل الويب مرتين، وده الحد، فالصياغة دي ماتدورش عليها' }] };
  }
  if (subsLeft() < 14) {
    return { items: [], ms: null, engines: [{ id: 'skipped', name: 'بحث الويب', status: 'not-run', http: null, hits: 0, note: 'التقرير وصل لميزانية مصادره قبل ما البحث في الويب يشتغل' }] };
  }
  const runs = BROAD_ENGINES.map(async ([id, name, build]) => {
    try {
      const res = await timed(build(query), { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en-US,en;q=0.9,ar;q=0.8' } }, 5000);
      if (!res.ok) return { id, name, status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, items: [] };
      const html = (await res.text()).slice(0, 400000);
      const items = parseEngineHtml(html, id);
      return { id, name, status: items.length ? 'answered' : 'answered-empty', http: res.status, items };
    } catch (e) {
      const aborted = String(e && e.name) === 'AbortError' || /abort|timeout/i.test(String(e));
      return { id, name, status: aborted ? 'timed-out' : 'error', http: null, items: [] };
    }
  });
  const settled = await Promise.all([tavilyKeyless(query), ...runs]);
  /* keyed fallback, only when Tavily itself hit a quota or rate limit this run */
  const tav = settled[0];
  if (env && env.SERPER_API_KEY && tav && (tav.status === 'rate-limited' || (tav.http === 429 || tav.http === 432))) {
    try { settled.push(await serperSearch(query, env.SERPER_API_KEY)); } catch (e) { /* fallback only */ }
  }
  const byUrl = new Map();
  const engines = [];
  for (const r of settled) {
    engines.push({ id: r.id, name: r.name, status: r.status, http: r.http, hits: r.items.length, keyed: Boolean(r.keyed) });
    for (const it of r.items) {
      const k = urlKey(it.url);
      if (byUrl.has(k)) { byUrl.get(k).alsoFrom.push(r.name); continue; }
      byUrl.set(k, { ...it, alsoFrom: [] });
    }
  }
  const items = [...byUrl.values()].slice(0, 12);
  const out = { items, engines, ms: Date.now() - started };
  if (cache && ckey && engines.some((e) => e.status === 'answered')) {
    try { await cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=1800' } })); } catch (e) {}
  }
  return out;
}

async function webSearch(query, env) {
  const cfg = searchConfig(env);
  const broadAlways = await broadSearch(query, env);
  if (!cfg.key) {
    /* no key: the free engines that actually answer, already asked above */
    const broad = broadAlways;
    const answered = broad.engines.filter((e) => e.status === 'answered');
    return {
      status: broad.items.length ? 'ok' : 'unavailable',
      items: broad.items,
      engines: broad.engines,
      ms: broad.ms,
      reason: broad.items.length
        ? null
        : 'مفيش محرك مجاني رجّع نتيجة للسؤال ده: ' + broad.engines.map((e) => e.name + ' ' + e.status).join(', ') + '.',
      note: 'المحركات المجانية اتسألت بالتوازي: ' + broad.engines.map((e) => e.name + ' ' + e.status + (e.hits ? ' (' + e.hits + ')' : '')).join(' · '),
    };
  }
  try {
    const body = { query, max_results: 10 };
    const res = await timed(
      cfg.url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.key, 'x-api-key': cfg.key, 'user-agent': UA },
        body: JSON.stringify(body),
      },
      12000
    );
    if (!res.ok) {
      /* the keyed engine refused: the free engines already asked carry the run,
         and the engine line says exactly which keyed engine refused and why */
      const quota = res.status === 429 || res.status === 432 || res.status === 402 || res.status === 403;
      return {
        status: broadAlways.items.length ? 'ok' : 'error',
        items: broadAlways.items,
        engines: [{ id: 'tavily-keyed', name: 'Tavily (keyed)', status: quota ? 'rate-limited' : 'refused', http: res.status, hits: 0, keyed: true }, ...broadAlways.engines],
        ms: broadAlways.ms,
        reason: broadAlways.items.length ? null : 'the keyed search provider refused (HTTP ' + res.status + ') and no fallback engine returned a result.',
        note: 'keyed engine ' + (quota ? 'out of quota or rate-limited' : 'refused') + ' (HTTP ' + res.status + '), so this run rests on: ' + broadAlways.engines.map((e) => e.name + ' ' + e.status).join(' · '),
      };
    }
    const data = await res.json();
    const keyed = parseSearchResults(data).map((r) => ({ ...r, engine: 'tavily (keyed)' }));
    /* the keyed results lead, the free engines fill in behind them, and the engine
       report still names every engine that was asked */
    const seen = new Set(keyed.map((r) => urlKey(r.url)));
    const merged = [...keyed, ...broadAlways.items.filter((r) => !seen.has(urlKey(r.url)))].slice(0, 14);
    return {
      status: 'ok',
      items: merged,
      engines: [{ id: 'tavily-keyed', name: 'Tavily (keyed)', status: 'answered', http: 200, hits: keyed.length }, ...broadAlways.engines],
      ms: broadAlways.ms,
      note: 'engines: ' + broadAlways.engines.map((e) => e.name + ' ' + e.status).join(' · '),
    };
  } catch (e) {
    return { status: 'error', reason: 'could not reach the search provider: ' + String(e), items: [] };
  }
}

/* ------------------------------------------------- Egyptian national ID (14 digits)
   Scope: the number's own structure only. No lookup, no external source, no
   inference about the person beyond what the digits encode. */

const GOV_CODES = {
  '01': 'Cairo', '02': 'Alexandria', '03': 'Port Said', '04': 'Suez', '05': 'Damietta',
  '06': 'Dakahlia', '07': 'Sharqia', '08': 'Qalyubia', '09': 'Kafr El Sheikh', '10': 'Gharbia',
  '11': 'Monufia', '12': 'Beheira', '13': 'Ismailia', '14': 'Giza', '15': 'Beni Suef',
  '16': 'Fayoum', '17': 'Minya', '18': 'Asyut', '19': 'Sohag', '20': 'Qena',
  '21': 'Aswan', '22': 'Luxor', '23': 'Red Sea', '24': 'New Valley', '25': 'Matrouh',
  '26': 'North Sinai', '27': 'South Sinai', '28': 'Outside Egypt', '88': 'Outside Egypt',
};

function decodeNationalId(input) {
  const d = String(input || '').replace(/\D/g, '');
  const out = { input: String(input || ''), digits: d, length: d.length, valid: false, issues: [] };

  if (d.length !== 14) {
    out.issues.push('digit count ' + d.length + ' is not 14.');
    return out;
  }
  const centuryDigit = d[0];
  if (centuryDigit !== '2' && centuryDigit !== '3') {
    out.issues.push('the first digit must be 2 (born 1900-1999) or 3 (born 2000-2099).');
  }
  const yy = Number(d.slice(1, 3));
  const mm = Number(d.slice(3, 5));
  const dd = Number(d.slice(5, 7));
  const year = centuryDigit === '2' ? 1900 + yy : 2000 + yy;
  const dob = new Date(Date.UTC(year, mm - 1, dd));
  const dateOk = mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && dob.getUTCFullYear() === year && dob.getUTCMonth() === mm - 1 && dob.getUTCDate() === dd;
  if (!dateOk) out.issues.push('date of birth inside the number is invalid (' + d.slice(1, 7) + ').');
  else out.birthDate = dob.toISOString().slice(0, 10);

  const govCode = d.slice(7, 9);
  out.governorateCode = govCode;
  out.governorate = GOV_CODES[govCode] || null;
  if (!out.governorate) out.issues.push('governorate code «' + govCode + ') is not in the published list.');

  const serial13 = Number(d[12]);
  out.gender = Number.isNaN(serial13) ? null : serial13 % 2 === 1 ? 'male' : 'female';

  // widely used checksum: weighted sum of the first 13 digits, mod 11
  const weights = [2, 7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(d[i]) * weights[i];
  const expected = sum % 11;
  const actual = Number(d[13]);
  out.checksum = { expected, actual, match: expected === actual };
  if (expected !== actual) {
    out.issues.push('check digit does not match the common algorithm (expected ' + expected + ' and found ' + actual + ').');
  }

  out.valid = out.issues.length === 0;
  // the number is the caller's own personal data: decode it, then keep only a
  // recognisable stub. nothing downstream needs the raw digits.
  const maskDigits = (v) => {
    const t = String(v || '');
    return t.length < 8 ? '\u2022'.repeat(t.length) : t.slice(0, 6) + '\u2022'.repeat(t.length - 8) + t.slice(-2);
  };
  out.digits = maskDigits(d);
  out.input = maskDigits(d);
  if (out.birthDate) {
    const now = new Date();
    const b = new Date(out.birthDate);
    let age = now.getUTCFullYear() - b.getUTCFullYear();
    const m = now.getUTCMonth() - b.getUTCMonth();
    if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age--;
    out.age = age;
  }
  return out;
}
