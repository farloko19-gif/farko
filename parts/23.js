/* ==================================================== Username intelligence
   Public profile pages that exist for a handle, and nothing more than that.

   The rule this module is built to: a profile page that answers is a page, not a
   person. There is no field anywhere in the payload that says two accounts belong to
   the same human, because a matching handle across sites proves nothing of the kind.
   The interface says "profile pages that exist for this handle" and the schema has no
   way to say anything stronger.

   How it works: the site list is Sherlock's (MIT), shipped as a static asset. A handle
   is checked against a slice of that list per request — the worker may make at most
   ~38 subrequests per invocation, so 481 sites is thirteen batches, driven by the
   page, painted as each batch lands. Sites that refuse, rate-limit or ask for a login
   are reported BLOCKED and never retried: no auth bypass, no captcha solving, no
   evasion. */

const USERNAME_RULE_VERSION = 3; /* bump whenever the found rule changes: old cached batches were produced by the old rule and must never be served */
const USERNAME_BATCH_MAX = 24;
const USERNAME_TIMEOUT = 4000;
const USERNAME_UA = UA;

/* Two lists, each site recording which one it came from, because the sources page has to
   be able to say where coverage comes from and because the two lists are not equivalent.
   Sherlock: 481 sites with a not-found marker or a 404 convention.
   Maigret: 1,198 of its 28,490 sites — the ones that publish their own positive-presence
   strings. The other 27,292 cannot be checked to our evidence bar, so they are not here. */
const USERNAME_LISTS = {
  sherlock: { url: 'https://shadowmap-bod.pages.dev/data/sherlock.json', label: 'Sherlock project (MIT)' },
  maigret: { url: 'https://shadowmap-bod.pages.dev/data/maigret.json', label: 'Maigret project (MIT), positive-marker sites only' },
};
const __usernameSites = {};
async function usernameSites(list) {
  const which = USERNAME_LISTS[list] ? list : 'sherlock';
  if (__usernameSites[which]) return __usernameSites[which];
  __usernameSites[which] = (async () => {
    const r = await timed(USERNAME_LISTS[which].url, { headers: { accept: 'application/json' } }, 8000);
    if (!r.ok) throw new Error('the site list answered HTTP ' + r.status);
    const data = await r.json();
    const names = Object.keys(data.sites || {});
    return names.map((n) => ({ name: n, src: which, ...data.sites[n] }));
  })().catch((e) => { delete __usernameSites[which]; throw e; });
  return __usernameSites[which];
}

/* one site, one answer, and only the four states. anything that is not a clear
   yes or a clear no is BLOCKED — never "possible". */
/* Sites the impossible-handle control proved are echo pages: they answer 200 and put the
   requested name in the HTML no matter who asks, so "the handle is on the page" means
   nothing there. Found only by running tools/test-username.mjs, never by guessing; the
   control has to stay at zero for this list to be correct, and it is re-run every build. */
/* Words that turn a name on a page into a denial. Wikipedia says it "does not have a user
   page with this exact name", Kik and kaskus print the name in their not-found sentence:
   the name is there, the account is not. */
const GENERIC_DENIALS = ['does not have', 'does not exist', "doesn't exist", 'no user', 'no such user', 'no such', 'not found', 'could not find', "couldn't find", 'no longer available', 'was not found', 'nicht gefunden', 'no global account', 'is not registered', 'not registered', 'no account with', 'no account for'];

const USERNAME_ECHO_SITES = new Set([
  'CSSBattle', 'Codolio', 'Duolingo', 'Hashnode', 'Needrom', 'Shelf', 'Spotify', 'YouNow',
  /* their "no such user" page prints the name you asked for, so the name is on the page
     whether or not the profile exists: Kik and kaskus both did this on every control run. */
  'Kik', 'kaskus',
]);

async function checkUsernameOnSite(site, handle) {
  if (site.r) {
    try { if (!new RegExp(site.r).test(handle)) return { name: site.name, url: null, state: 'invalid', note: 'this site does not allow that handle format' }; } catch (e) {}
  }
  const url = site.u.replace('{}', encodeURIComponent(handle));
  const started = Date.now();
  let res = null;
  try {
    /* this route does not share the report engine's subrequest counter. That counter is
       one number per isolate, and with three batches in flight it was counting other
       requests' fetches against this one, so sites were skipped as "not checked" while
       the budget was nowhere near spent. Here the batch size is the budget: 24 sites,
       24 fetches, well under the 50 the plan allows. */
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), USERNAME_TIMEOUT);
    try {
      res = await fetch(url, { headers: { 'user-agent': USERNAME_UA, accept: 'text/html,application/xhtml+xml' }, redirect: 'follow', signal: ctl.signal });
    } finally { clearTimeout(timer); }
  } catch (e) {
    return { name: site.name, url, state: 'blocked', ms: Date.now() - started, note: 'no answer within ' + USERNAME_TIMEOUT + ' ms' };
  }
  const ms = Date.now() - started;
  if (!res) return { name: site.name, url, state: 'blocked', ms, note: 'no answer' };
  if (res.status === 404 || res.status === 410) return { name: site.name, url, state: 'not-found', http: res.status, ms };
  if (res.status === 429) return { name: site.name, url, state: 'blocked', http: res.status, ms, note: 'the site rate-limited this check' };
  if (res.status === 401 || res.status === 403) return { name: site.name, url, state: 'blocked', http: res.status, ms, note: 'the site refuses automated reads (HTTP ' + res.status + ')' };
  if (res.status >= 500) return { name: site.name, url, state: 'blocked', http: res.status, ms, note: 'the site answered HTTP ' + res.status };
  if (!res.ok) return { name: site.name, url, state: 'blocked', http: res.status, ms };
  let text = '';
  /* 60,000 cut GitHub's profile header off: the first 60 KB of that page is scripts and
     navigation, so a real profile looked like a page without the handle on it. */
  try { text = (await res.text()).slice(0, 300000); } catch (e) { text = ''; }
  const markers = site.e || [];
  if (site.t === 'message' || markers.length) {
    const hit = markers.some((m) => m && text.indexOf(m) !== -1);
    if (hit) return { name: site.name, url, state: 'not-found', http: res.status, ms, note: 'the site answered with its own "no such profile" page' };
  }
  if (!text) return { name: site.name, url, state: 'unknown', http: res.status, ms, note: 'the site answered with an empty body, so there is nothing to check' };

  /* POSITIVE EVIDENCE, and this is the whole rule: a 200 is not a profile. The handle
     itself has to appear on the page. Without this, every site that answers 200 to
     anything — archive.org's JavaScript shell, 7cups' empty 202, a redirect landing —
     came back as "found", which is a plausible line that is not true. An impossible
     handle must return zero found results; there is a self-test for exactly that. */
  if (USERNAME_ECHO_SITES.has(site.name)) {
    return { name: site.name, url, state: 'unknown', http: res.status, ms, note: 'this site returns the same generic page for any name, so a 200 from it cannot confirm a profile' };
  }
  /* The handle has to show up as visible text, not merely somewhere in the bytes. A
     canonical link, a meta tag, an inline JSON blob or a search box echoes the requested
     name on pages that have no such profile — that is how an impossible handle was
     "found" on eight sites. Scripts and styles are dropped, tags are stripped, and what
     is left is what a person would actually read on the page. */
  const visible = text
    /* the head goes first: a page title is usually built from the name you asked for, so
       "global account information for zzqq7x9k2m" is a heading about the request, not
       evidence of an account. Meta tags carry the same echo. */
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    /* and any URL printed on the page, because "retrieved from .../special:centralauth/name"
       puts the name on the page without saying anything about it. */
    .replace(/https?:\/\/\S+/g, ' ')
    .toLowerCase();
  const needle = handle.toLowerCase();
  const encoded = encodeURIComponent(handle).toLowerCase();
  const forms = [needle];
  if (encoded !== needle) forms.push(encoded);
  let plainHit = false;
  let nearDenial = false;
  for (const form of forms) {
    let at = visible.indexOf(form);
    while (at !== -1) {
      const window = visible.slice(Math.max(0, at - 140), at + form.length + 140);
      if (GENERIC_DENIALS.some((d) => window.indexOf(d) !== -1)) nearDenial = true;
      else plainHit = true;
      at = visible.indexOf(form, at + form.length);
    }
  }
  if (plainHit) {
    /* a site that publishes its own positive markers must show one of them: the handle as
       text is the floor, the site's own marker is the ceiling, and both have to hold. */
    if (site.p && site.p.length && !site.p.some((m) => m && text.indexOf(m) !== -1)) {
      return { name: site.name, url, state: 'answered-no-handle', http: res.status, ms, note: "the page shows the handle but not this site's own profile markers" };
    }
    return { name: site.name, url, state: 'found', http: res.status, ms, note: 'the handle appears as text on the page' };
  }
  if (nearDenial) {
    return { name: site.name, url, state: 'not-found', http: res.status, ms, note: 'the page names the handle only in a "no such user" sentence' };
  }
  return { name: site.name, url, state: 'answered-no-handle', http: res.status, ms, note: 'the site answered, but this page does not show this handle' };
}

async function handleUsername(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'method', message: 'the handle is sent in a POST body, never in a URL' }, 405);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: 'bad_body' }, 400); }
  const handle = String(body.handle || '').trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9._-]{2,40}$/.test(handle)) {
    return json({ error: 'bad_handle', message: 'a handle is 2 to 40 characters: letters, digits, dot, underscore or hyphen.' }, 400);
  }
  resetSubrequests();
  const from = Math.max(0, parseInt(body.from, 10) || 0);
  const size = Math.min(USERNAME_BATCH_MAX, Math.max(1, parseInt(body.size, 10) || USERNAME_BATCH_MAX));

  let sites;
  const list = USERNAME_LISTS[String(body.list || 'sherlock')] ? String(body.list || 'sherlock') : 'sherlock';
  try { sites = await usernameSites(list); } catch (e) {
    return json({ error: 'list_unavailable', message: 'the site list could not be read: ' + String(e && e.message ? e.message : e).slice(0, 90) }, 503);
  }

  const slice = sites.slice(from, from + size);
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const key = cache ? new Request('https://fark.internal/username/v' + USERNAME_RULE_VERSION + '/' + list + '/' + encodeURIComponent(handle.toLowerCase()) + '/' + from + '-' + size) : null;
  if (cache && key) {
    try { const hit = await cache.match(key); if (hit) return new Response(await hit.text(), { headers: { 'content-type': 'application/json; charset=utf-8', 'x-fark-cache': 'hit', 'cache-control': 'public, max-age=600' } }); } catch (e) {}
  }

  const results = [];
  for (const site of slice) {
    try { results.push(await checkUsernameOnSite(site, handle)); }
    catch (e) { results.push({ name: site.name, url: null, state: 'blocked', note: String(e && e.message ? e.message : e).slice(0, 80) }); }
  }

  const counts = { found: 0, 'answered-no-handle': 0, 'not-found': 0, blocked: 0, unchecked: 0, invalid: 0 };
  for (const r of results) counts[r.state] = (counts[r.state] || 0) + 1;
  const payload = {
    handle,
    checkedAt: new Date().toISOString(),
    batch: { from, size, total: sites.length, next: from + size < sites.length ? from + size : null },
    counts,
    sites: results,
    rule: USERNAME_RULE_VERSION,
    list: { id: list, label: USERNAME_LISTS[list].label },
    note: 'found means the handle appears as text on that site page. it is not a site confirming an account, and it is not evidence that one person owns these pages: a handle is not an identity, and this tool does not decide that it is.',
    list: { source: 'Sherlock project site list', licence: 'MIT', url: 'https://github.com/sherlock-project/sherlock' },
  };
  const out = JSON.stringify(payload);
  if (cache && key) {
    const put = cache.put(key, new Response(out, { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=600' } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(put);
  }
  return new Response(out, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=600' } });
}
