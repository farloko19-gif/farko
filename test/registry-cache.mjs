/* The registry answer is kept and reused instead of re-asked, every report says whether its
   answer was fetched now or reused and when it was fetched, and a rate limit is never stored.
   Known-answer test with a stubbed cache and a stubbed transport, read out of the shipped
   source. */
import { blockFrom } from './parts-helper.mjs';

const found = blockFrom('gleif');
if (!found) { console.error('FAIL: no part carries the gleif markers'); process.exit(1); }
const body = found.body.replace('gleifSleep(retry === 1 ? 500 : 1200)', 'gleifSleep(0)');
/* similarity() and subsLeft() live in other parts; the test supplies equivalents so the cache
   path is what is being measured */
const similarity = (a, b) => {
  const A = String(a || '').toLowerCase(); const B = String(b || '').toLowerCase();
  if (!A || !B) return 0;
  return A === B ? 1 : (A.includes(B) || B.includes(A) ? 0.8 : 0.2);
};
const subsLeft = () => 30;
/* qkey() lives in parts/01.js and keys the registry cache so the submitted text never appears in a
   cache key. The test supplies the same function, copied from there, so the cache path is what is
   measured rather than a missing name. */
const qkey = (s) => {
  const str = String(s == null ? '' : s).toLowerCase();
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0; h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + c * (i + 7)) >>> 0; h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
};
const api = new Function('similarity', 'subsLeft', 'qkey', body + '\nreturn { gleifLookup, gleifQuery, registryCacheKey, registryFetchedLabel };')(similarity, subsLeft, qkey);

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* the edge cache, as the runtime has it: match by URL, put a Response */
function fakeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      if (!store.has(key)) return undefined;
      return new Response(store.get(key), { headers: { 'content-type': 'application/json' } });
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, await res.text());
    },
  };
}

const record = (name) => ({
  ok: true,
  status: 200,
  data: { data: [{ id: 'LEI-' + name.replace(/\W/g, ''), attributes: { entity: { legalName: { name }, legalAddress: { city: 'Bonn', country: 'DE' }, registeredAs: 'HRB 1234' }, registration: { status: 'ISSUED', initialRegistrationDate: '1995-01-01' } } }] },
});

let calls = 0;
function stub(sequence) {
  let i = 0;
  calls = 0;
  globalThis.getJSON = async () => {
    const r = sequence[Math.min(i, sequence.length - 1)];
    i += 1; calls += 1;
    if (typeof r === 'function') return r();
    if (r && r.throws) throw r.throws;
    return r;
  };
}

/* A: an answer is kept, and the report can tell it was fetched now */
globalThis.caches = { default: fakeCache() };
stub([record('DEUTSCHE TELEKOM AG')]);
let res = await api.gleifLookup('DEUTSCHE TELEKOM', ['DEUTSCHE TELEKOM AG'], 'DE');
check('a live answer is marked as fetched in this run', res.status === 'ok' && res.cached === false, { status: res.status, cached: res.cached });
check('a live answer is stored', res.cache && res.cache.stored === true, res.cache);
check('a live answer carries the time it was fetched', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/.test(res.cache.fetchedAtLabel || ''), res.cache && res.cache.fetchedAtLabel);
check('a live answer is one request', calls === 1, calls);

/* B: the same question is answered from the cache, and says so */
res = await api.gleifLookup('DEUTSCHE TELEKOM', ['DEUTSCHE TELEKOM AG'], 'DE');
check('the second run reuses the kept answer', res.status === 'ok' && res.cached === true, { status: res.status, cached: res.cached });
check('reusing costs no request', calls === 1, calls);
check('the reuse says when the registry answered', /السجل رد في \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC والتشغيل ده استخدم الإجابة دي تاني/.test(res.note || ''), res.note);
check('a reused answer is not presented as a fresh one', !/this run\b(?! reused)/.test(String(res.note || '').replace('this run reused that answer', '')), res.note);
check('a reused answer reports no attempt, because none was made', Array.isArray(res.attempts) && res.attempts.length === 0, res.attempts);
check('the items survive the round trip', (res.items || []).length === 1 && res.items[0].name === 'DEUTSCHE TELEKOM AG', res.items && res.items[0] && res.items[0].name);

/* C: a different country is a different question */
stub([record('DEUTSCHE TELEKOM AG')]);
res = await api.gleifLookup('DEUTSCHE TELEKOM', [], 'FR');
check('the country is part of the key', calls === 1 && res.cached === false, { calls, cached: res.cached });

/* D: a rate limit is never stored */
stub([{ ok: false, status: 429, data: null }]);
res = await api.gleifLookup('SIEMENS', [], 'DE');
check('a rate limit is reported as a rate limit', res.status === 'rate-limited', res.status);
check('a rate limit is not stored', res.cache && res.cache.stored === false, res.cache);
check('a rate limit says it is not kept', /مش بيتحفظ/.test(res.cache.note || ''), res.cache && res.cache.note);
stub([record('SIEMENS AG')]);
const afterLimit = await api.gleifLookup('SIEMENS', [], 'DE');
check('after a rate limit the next run asks again', afterLimit.cached === false && calls === 1, { cached: afterLimit.cached, calls });

/* E: a throw is never stored */
stub([{ throws: Object.assign(new TypeError('fetch failed'), { name: 'TypeError' }) }]);
res = await api.gleifLookup('ALPHA', [], 'DE');
check('a throw is not stored', res.cached === false && res.cache.stored === false, res.cache);

/* F: a runtime without the cache API behaves exactly as before */
delete globalThis.caches;
stub([record('SIEMENS AG')]);
res = await api.gleifLookup('SIEMENS', [], 'DE');
check('no cache API still answers', res.status === 'ok' && res.cached === false, res.status);
check('no cache API says the answer could not be kept', res.cache && res.cache.stored === false && /معرفناش نحفظها/.test(res.cache.note || ''), res.cache);

/* G: a cache that throws is not a failed report */
globalThis.caches = { default: { async match() { throw new Error('cache down'); }, async put() { throw new Error('cache down'); } } };
stub([record('SIEMENS AG')]);
res = await api.gleifLookup('SIEMENS', [], 'DE');
check('a broken cache still answers from the registry', res.status === 'ok' && res.cached === false, res.status);
check('a broken cache is reported as not stored', res.cache && res.cache.stored === false, res.cache);

/* H: the key is the question, normalised only in case and spacing */
check('case and spacing are the same question', api.registryCacheKey('Deutsche  Telekom', 'DE') === api.registryCacheKey('deutsche telekom', 'DE'), [api.registryCacheKey('Deutsche  Telekom', 'DE'), api.registryCacheKey('deutsche telekom', 'DE')]);
/* a lowercase code is not a country filter anywhere else in this path either (the registry's own
   filter is only set for an uppercase code), so it must not become one in the key */
check('a lowercase code is not treated as a filter, as the query does not filter on it', api.registryCacheKey('x', 'de') === api.registryCacheKey('x', ''), [api.registryCacheKey('x', 'de'), api.registryCacheKey('x', '')]);
check('no country is its own key', api.registryCacheKey('x', '') !== api.registryCacheKey('x', 'DE'), api.registryCacheKey('x', ''));
check('the key is a URL the cache can hold', /^https:\/\/[^ ]+\?\S+$/.test(api.registryCacheKey('x y', 'DE')), api.registryCacheKey('x y', 'DE'));
/* the key used to carry the submitted name in clear. It now carries a digest, so the cache cannot
   become a store of what a reader typed; this asserts the property that matters, and the line above
   now checks the shape a cache needs rather than the name of one parameter. */
check('and the submitted text is not in the key', api.registryCacheKey('Deutsche Telekom', 'DE').toLowerCase().indexOf('telekom') === -1, api.registryCacheKey('Deutsche Telekom', 'DE'));

delete globalThis.caches;
console.log(failed ? '\nregistry-cache: ' + failed + ' FAILED' : '\nregistry-cache: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
