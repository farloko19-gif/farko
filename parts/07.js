
/* ------------------------------------------------ structured public registries */

/* GLEIF LEI — free public API, no key. Confirms a legal entity exists and its jurisdiction. */
const EVIDENCE_STOP = new Set(['the','a','an','and','or','of','in','on','for','to','with','at','by','from','as','is','are','was','were','be','been','its','it','this','that','after','before','over','new','says','said','will','has','have','had','not','but','than','then','into','out','up','down','more','most','less','least','about','amid','ahead','due','set','amid']);
function evidenceKey(title) {
  return String(title || '').toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !EVIDENCE_STOP.has(w))
    .slice(0, 8);
}
const EVIDENCE_AGGREGATORS = /^(news\.google\.com|news\.yahoo\.com|www\.msn\.com|msn\.com|flipboard\.com|news\.bing\.com)$/i;
/* The origin of an item is the publisher that put it out, not the address the reader
   happened to arrive through. A Google News link is a redirect: every item in a feed carries
   the same host, so grouping by host would make one publisher look like every publisher and
   destroy the very count this section exists to give. The feed publishes the outlet in its
   own <source> element, and that is what is used. Where neither the outlet nor a real host is
   known, the origin is reported as not established rather than guessed. */
function evidenceOrigin(item) {
  const src = String((item && item.source) || '').trim();
  if (src && !/^google news$/i.test(src)) return { key: 'pub:' + src.toLowerCase(), label: src };
  let host = null;
  try { host = new URL((item && item.url) || '').hostname.replace(/^www\./, ''); } catch (e) { host = null; }
  if (host && !EVIDENCE_AGGREGATORS.test(host)) return { key: 'host:' + host.toLowerCase(), label: host };
  return null;
}
function evidenceSummary(items) {
  const list = (items || []).filter((x) => x && (x.title || x.url));
  const groups = [];
  for (const item of list) {
    const toks = evidenceKey(item.title || item.url);
    const set = new Set(toks);
    let placed = false;
    for (const g of groups) {
      let shared = 0;
      for (const t of set) if (g.tokens.has(t)) shared += 1;
      const union = g.tokens.size + set.size - shared;
      const jaccard = union ? shared / union : 0;
      /* same story, different wording. two conditions, because either alone gets it wrong:
         a proportion, so a short headline is not merged into a long one; and a floor on the
         absolute number of shared words, so two unrelated stories that both mention the
         company name do not collapse into one origin. */
      if (jaccard >= 0.45 && shared >= 3) {
        g.items.push(item);
        toks.forEach((t) => g.tokens.add(t));
        placed = true;
        break;
      }
    }
    if (!placed) groups.push({ tokens: set, items: [item] });
  }
  const out = groups.map((g) => {
    const sorted = g.items.slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const origins = sorted.map(evidenceOrigin).filter(Boolean);
    const first = origins[0] || null;
    const distinct = [...new Set(origins.map((o) => o.key))];
    return {
      origin: first ? first.label : null,
      originUrl: (sorted.find((i) => evidenceOrigin(i)) || {}).url || null,
      originDate: String((sorted.find((i) => evidenceOrigin(i)) || {}).date || '').slice(0, 10) || null,
      originTitle: (sorted.find((i) => evidenceOrigin(i)) || {}).title || null,
      count: g.items.length,
      distinctOriginsInGroup: distinct.length,
      publishers: [...new Set(origins.map((o) => o.label))],
      urls: g.items.map((i) => i.url).filter(Boolean).slice(0, 8),
    };
  });
  out.sort((a, b) => b.count - a.count);
  const items_n = list.length;
  const established = out.filter((g) => g.origin).length;
  const unattributed = out.filter((g) => !g.origin).reduce((n, g) => n + g.count, 0);
  return {
    items: items_n,
    origins: established,
    unattributed,
    groups: out,
    note: items_n === 0
      ? 'مفيش عناصر منشورة اتجمعت، فمفيش حاجة تتوزن'
      : items_n + ' عنصر في ' + out.length + ' مجموعة قصة؛ ' + established + ' مجموعة منهم بمصدر أصلي مسمّى'
        + (unattributed ? '؛ و' + unattributed + ' عنصر معرفناش نوصل لمصدرهم الأصلي، فمش محسوبين دليل مستقل' : '')
        + '. والنسخ المعاد نشره بتتحسب مرة واحدة، عند المصدر الأصلي، لأنها مش دليل مستقل.',
  };
}

/* == gleif:begin ==
   GLEIF asks politely for a few requests per second. A 429 from it means "slow down", not
   "unreachable", and those are different facts: the report used to print the second one for
   the first, so a rate-limited run read as a registry that holds no record. Now the same name
   is retried after a backoff, the next candidate is still tried if the limit holds, and if
   the limit is what stopped the run the page says exactly that.

   And the answer is kept, so the same question is not asked over and over. One query answered
   twice could come back as two different entities: the second run met a rate limit, fell back
   to a map record, and the front door showed a phone shop where the registry holds DEUTSCHE
   TELEKOM AG. The answer for a name and country is stored at the edge for six hours and reused
   inside that window, and every report that reuses one says when it was fetched, so a stable
   identity is also an aged one the page admits to. Only an answer is stored: a rate limit, a
   throw or a failure is never kept, because one bad minute would otherwise become the answer
   for the rest of the day. */
function gleifSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const REGISTRY_CACHE_TTL_SECONDS = 6 * 60 * 60;

/* the key is the question: same name, same country. case and spacing are not a different
   question, and a different country is */
function registryCacheKey(name, country) {
  const n = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const c = /^[A-Z]{2}$/.test(String(country || '')) ? String(country).toUpperCase() : 'any';
  return 'https://fark.internal/registry/gleif?k=' + qkey(n) + '&country=' + c;
}

/* when a kept answer was fetched, written the way this report writes its other dates */
function registryFetchedLabel(iso) {
  const t = Date.parse(String(iso || ''));
  if (!t) return null;
  const d = new Date(t);
  const p2 = (n) => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate())
    + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ' UTC';
}

async function registryCacheRead(name, country) {
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (!cache) return null;
  try {
    const hit = await cache.match(new Request(registryCacheKey(name, country)));
    if (!hit) return null;
    const saved = await hit.json();
    if (!saved || !Array.isArray(saved.items)) return null;
    return saved;
  } catch (e) {
    /* a miss is the normal case, and a cache that will not answer is not a failed report */
    return null;
  }
}

async function registryCacheWrite(name, country, payload) {
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (!cache) return false;
  try {
    await cache.put(
      new Request(registryCacheKey(name, country)),
      new Response(JSON.stringify(payload), {
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + REGISTRY_CACHE_TTL_SECONDS },
      })
    );
    return true;
  } catch (e) {
    /* storing is a bonus, never a requirement */
    return false;
  }
}

/* the report reads this, not gleifQuery: a kept answer is answered before anything is asked */
async function gleifLookup(name, altNames, country, reservation) {
  const saved = await registryCacheRead(name, country);
  if (saved) {
    const at = saved.fetchedAt || null;
    const when = registryFetchedLabel(at) || 'تشغيل أسبق';
    return {
      status: 'ok',
      items: saved.items || [],
      ms: null,
      /* nothing was asked in this run, so there is no attempt to report: an empty list here is
         the truth, not a source that answered nothing */
      attempts: [],
      limitedCandidates: 0,
      cached: true,
      fetchedAt: at,
      cache: { reused: true, fetchedAt: at, fetchedAtLabel: registryFetchedLabel(at), ttlSeconds: REGISTRY_CACHE_TTL_SECONDS },
      note: 'السجل رد في ' + when + ' والتشغيل ده استخدم الإجابة دي تاني',
      sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
    };
  }
  const fresh = await gleifQuery(name, altNames, country, reservation);
  if (!fresh || fresh.status !== 'ok') {
    return {
      ...(fresh || { status: 'failed', items: [] }),
      cached: false,
      cache: {
        reused: false,
        stored: false,
        ttlSeconds: REGISTRY_CACHE_TTL_SECONDS,
        note: 'بيتحفظ بس اللي فيه إجابة: التشغيل ده جاب ' + ((fresh && fresh.status) || 'مفيش إجابة')
          + '، وده مش بيتحفظ، فالتشغيل الجاي بيسأل السجل تاني',
      },
    };
  }
  const at = new Date().toISOString();
  const stored = await registryCacheWrite(name, country, { items: fresh.items || [], fetchedAt: at, askedName: name, country: country || null });
  return {
    ...fresh,
    cached: false,
    fetchedAt: at,
    cache: {
      reused: false,
      stored,
      fetchedAt: at,
      fetchedAtLabel: registryFetchedLabel(at),
      ttlSeconds: REGISTRY_CACHE_TTL_SECONDS,
      note: stored
        ? 'الإجابة دي اتجابت في ' + registryFetchedLabel(at) + ' واتحفظت لحد '
          + (REGISTRY_CACHE_TTL_SECONDS / 3600) + ' ساعة، فالتشغيل الجاي لنفس السؤال بيعيد استخدامها بدل ما يسأل تاني'
        : 'الإجابة دي معرفناش نحفظها على الحافة، فالتشغيل الجاي بيسأل السجل تاني',
    },
  };
}

async function gleifQuery(name, altNames, country, reservation) {
  const names = [name, ...(altNames || [])].filter(Boolean);
  const attempts = [];
  let limited = 0;
  let thrown = 0;
  let timedOut = 0;
  let firstError = null;
  /* the run's own clock, so a sentence about the registry can carry how long it took */
  let spent = 0;
  /* a ceiling on the requests this lookup may cost: the report already spends a large part of
     the invocation budget elsewhere, and a registry lookup that eats the last of it turns one
     source's failure into the whole report's failure */
  let budget = 4;
  for (const candidate of names) {
    if (budget <= 0) break;
    let t0 = Date.now();
    budget -= 1;
    let res = await gleifOnce(candidate, country, undefined, reservation);
    spent += Date.now() - t0;
    attempts.push({ name: candidate, status: res.status, http: res.http || null, reason: res.reason || null });
    /* A throw from the fetch is not an answer and not a missing record. Ask once more, with the
       same name, using the percent-encoded bracket form of the filter: if the runtime objects to
       the literal brackets, the second form is the same query written differently. */
    if ((res.status === 'threw') && budget > 0) {
      budget -= 1;
      t0 = Date.now();
      const retryRes = await gleifOnce(candidate, country, { encoded: true }, reservation);
      spent += Date.now() - t0;
      attempts.push({ name: candidate, status: retryRes.status, http: retryRes.http || null, reason: retryRes.reason || null, retry: 1, encoded: true });
      res = retryRes;
    }
    if (res.status === 'not-run') {
      /* the budget is spent: asking again would either be answered without the network or
         throw from the platform, so the whole lookup stops here and says why. But if an earlier
         attempt in this same lookup did get an answer out of the registry, that answer is what
         happened. The row must not say the registry was never asked when it refused: what did
         not run is the next name or the retry after the refusal. */
      const refused = attempts.filter((a) => a.http || a.status === 'rate-limited' || a.status === 'failed');
      if (refused.length) {
        const last = refused[refused.length - 1];
        return {
          status: last.status === 'rate-limited' ? 'rate-limited' : 'failed',
          items: [],
          ms: spent,
          attempts,
          limitedCandidates: limited,
          reason: (last.http ? 'السجل رد HTTP ' + last.http : 'السجل رد') + ' على أول سؤال، والسؤال اللي بعده ماتعملش: التقرير وصل لسقف طلباته',
          sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
        };
      }
      return {
        status: 'not-run',
        items: [],
        ms: spent,
        attempts,
        limitedCandidates: limited,
        reason: res.reason || 'التقرير وصل لسقف طلباته قبل ما يتسأل السجل',
        sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
      };
    }
    if (res.status === 'threw' || res.status === 'timed-out') {
      if (res.status === 'threw') thrown += 1; else timedOut += 1;
      if (!firstError && res.reason) firstError = res.reason;
      continue;
    }
    /* the same name, asked again after a pause: the name is the only thing that can answer
       the question, so a pause is worth more than a different spelling */
    let retry = 0;
    /* a lookup that holds its own requests does not need the pool to be free to ask again */
    while (res.status === 'rate-limited' && retry < 2 && budget > 0 && (subsLeft() > 2 || reservationLeft(reservation) > 0)) {
      retry += 1;
      await gleifSleep(retry === 1 ? 500 : 1200);
      t0 = Date.now();
      budget -= 1;
      res = await gleifOnce(candidate, country, undefined, reservation);
      spent += Date.now() - t0;
      attempts.push({ name: candidate, status: res.status, http: res.http || null, reason: res.reason || null, retry });
    }
    if (res.status === 'rate-limited') { limited += 1; continue; }
    if (res.status === 'ok' && res.items.length) {
      const limitedRequests = attempts.filter((a) => a.http === 429 || a.http === 503).length;
      return {
        ...res,
        ms: spent,
        attempts,
        limitedCandidates: limited,
        limitedRequests,
        note: limitedRequests
          ? 'السجل حدّد ' + limitedRequests + ' طلب في التشغيل ده قبل ما يرد'
          : null,
      };
    }
    /* one name the registry could not be reached for is not a reason to stop asking about
       the others; the run carries on and the attempts are kept */
  }
  const anyOk = attempts.some((a) => a.status === 'ok');
  if (limited && !anyOk && !thrown && !timedOut) {
    return {
      status: 'rate-limited',
      items: [],
      ms: spent,
      attempts,
      limitedCandidates: limited,
      limitedRequests: attempts.filter((a) => a.http === 429 || a.http === 503).length,
      reason: 'السجل حدّد الطلبات في التشغيل ده بعد ' + limited + ' اسم (' + attempts.filter((a) => a.http === 429).length + ' إجابة بـHTTP 429). ده حد على الطلبات، مش كلام إن السجل مافيهوش سجل.',
      sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
    };
  }
  if (!anyOk) {
    const failedHttp = attempts.filter((a) => a.status === 'failed' && a.http).map((a) => a.http);
    /* a request that threw is named as a throw, with the error the runtime produced: the page
       must not report a broken call as a registry that answered nothing */
    if (thrown || timedOut) {
      return {
        status: timedOut && !thrown ? 'timed-out' : 'threw',
        items: [],
        ms: spent,
        attempts,
        limitedCandidates: limited,
        error: firstError,
        reason: 'الطلب للسجل فشل جوه التشغيل ده، مش عند السجل'
          + (firstError ? ': ' + firstError : '')
          + ' (' + attempts.length + ' محاولة، ' + Math.round(spent) + ' مللي ثانية). وده مش كلام إن السجل مافيهوش سجل.',
        sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
      };
    }
    return {
      status: 'failed',
      items: [],
      ms: spent,
      attempts,
      limitedCandidates: limited,
      reason: failedHttp.length
        ? 'السجل رد HTTP ' + [...new Set(failedHttp)].join('/') + ' على كل اسم اتسأل، فالتشغيل ده مالوش إجابة من السجل'
        : 'معرفناش نوصل للسجل لأي اسم اتسأل في التشغيل ده',
      sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
    };
  }
  return {
    status: 'ok',
    items: [],
    ms: spent,
    attempts,
    limitedCandidates: limited,
    note: limited ? 'السجل حدّد ' + limited + ' اسم قبل ما يرد على الباقي' : null,
    sourceUrl: 'https://api.gleif.org/api/v1/lei-records',
  };
}

async function gleifOnce(name, country, opts, reservation) {
  const o = opts || {};
  /* a country the reader supplied narrows the registry's own name search to records with a
     legal address there. it is the registry's filter, not an inference made here, and the
     request URL carries it so the narrowing is visible in the evidence. */
  const ctry = /^[A-Z]{2}$/.test(String(country || '')) ? String(country) : null;
  /* the filter is written with literal brackets by default. the percent-encoded form is the
     same query written differently, and is used as the second attempt when the first throws:
     a runtime that objects to the literal characters is not a registry with no records. */
  const filterKey = o.encoded ? 'filter%5Bentity.legalName%5D' : 'filter[entity.legalName]';
  const countryKey = o.encoded ? 'filter%5Bentity.legalAddress.country%5D' : 'filter[entity.legalAddress.country]';
  const url = 'https://api.gleif.org/api/v1/lei-records?page[size]=5&' + filterKey + '=' + encodeURIComponent(name)
    + (ctry ? '&' + countryKey + '=' + ctry : '');
  try {
    /* a shorter timeout than the report's own budget: waiting ten seconds for one source when
       the invocation has seconds left turns a slow registry into a failed report */
    /* the report's own budget answers without touching the network: an empty body with 429 is
       that answer, not the registry rate-limiting us. It is never retried. */
    /* the registry holds requests of its own, so a pool spent by the site stages is not the same
       as no budget for the registry: the hold is the registry's turn */
    if (subsLeft() <= 1 && reservationLeft(reservation) <= 0) {
      return { status: 'not-run', http: null, reason: 'التقرير وصل لسقف طلباته قبل ما يتسأل المصدر ده، فالسجل ماتسألش خالص', items: [], sourceUrl: url };
    }
    const r = await getJSON(url, { headers: { accept: 'application/vnd.api+json' } }, 4000, reservation);
    if (r.status === 429 && r.error === 'bad-json') {
      return { status: 'not-run', http: null, reason: 'التقرير وصل لسقف طلباته قبل ما يتسأل المصدر ده، فالسجل ماتسألش خالص', items: [], sourceUrl: url };
    }
    if (r.status === 429) return { status: 'rate-limited', http: 429, reason: 'السجل حدّد الطلبات على الطلب ده', items: [], sourceUrl: url };
    if (r.status === 503) return { status: 'rate-limited', http: 503, reason: 'السجل طلب إن الطلب يتعاد بعدين', items: [], sourceUrl: url };
    if (!r.ok || !r.data || !Array.isArray(r.data.data)) {
      return { status: 'failed', http: r.status || null, reason: 'السجل رد HTTP ' + (r.status || 'مفيش') + (r.error ? ' (' + r.error + ')' : '') + ' ومفيش سجل اتقرا منه', items: [], sourceUrl: url };
    }
    const items = r.data.data
      .map((rec) => {
        const a = rec.attributes || {};
        const legal = (a.entity && a.entity.legalName && (a.entity.legalName.name || a.entity.legalName)) || '';
        const addr = (a.entity && a.entity.legalAddress) || {};
        const reg = a.registration || {};
        return {
          lei: rec.id,
          name: typeof legal === 'string' ? legal : legal.name || '',
          jurisdiction: (a.entity && a.entity.jurisdiction) || null,
          status: (a.registration && a.registration.status) || null,
          legalForm: (a.entity && a.entity.legalForm && (a.entity.legalForm.id || a.entity.legalForm)) || null,
          registeredAs: (a.entity && a.entity.registeredAs) || null,
          registeredAt: (a.entity && a.entity.registeredAt && (a.entity.registeredAt.id || a.entity.registeredAt)) || null,
          initialRegistration: reg.initialRegistrationDate || null,
          registrationStatus: reg.status || null,
          lastUpdate: reg.lastUpdateDate || null,
          address: [(addr.addressLines || []).filter(Boolean).join(', '), addr.city, addr.region, addr.country]
            .filter(Boolean).join(', ') || null,
          city: addr.city || null,
          country: addr.country || null,
          url: 'https://search.gleif.org/#/record/' + rec.id,
        };
      })
      .filter((x) => x.name && similarity(x.name, name) >= 0.45)
      .slice(0, 3);
    return { status: 'ok', items, sourceUrl: url };
  } catch (e) {
    const name_ = String((e && e.name) || '');
    const msg = String((e && e.message) || e);
    const isAbort = /abort|timeout/i.test(name_) || /abort|timed out|timeout/i.test(msg);
    return {
      status: isAbort ? 'timed-out' : 'threw',
      http: null,
      error: (name_ ? name_ + ': ' : '') + msg,
      reason: isAbort
        ? 'الطلب اتقطع بعد 4000 مللي ثانية جوه التشغيل ده (' + msg + ')'
        : 'الطلب رمى خطأ قبل ما يجيب إجابة: ' + (name_ ? name_ + ': ' : '') + msg,
      items: [],
      sourceUrl: url,
    };
  }
}
/* == gleif:end == */

/* OpenSanctions — sanctions and PEP screening. Needs a free API key; without one the
   check is reported as NOT RUN, never as clean. */
/* The screen is asked as its own request, after the report is drawn. It reads a 5.9 MB list and
   prepares a 20,643-entry index, which is the largest single computation in a report and is paid
   by every shape; on the free allowance that is what pushed a domain query over the CPU limit on
   every attempt. The report therefore carries this placeholder, which says in words that the
   check has not run YET — never that it found nothing, and never that the name is clean. */
function sanctionsDeferred() {
  return {
    status: 'not-run-yet',
    reason: 'فحص العقوبات بيشتغل كطلب تاني بعد ما التقرير ده يترسم: بيقرا قايمة 5.9 ميجابايت، وهي أكبر حساب واحد في التقرير، فبيتطلب لوحده بدل ما يحجز الإجابة كلها. ولحد ما يرد، مفيش حاجة هنا بتقول إن الاسم ده نضيف.',
    items: [],
    deferred: true,
  };
}

async function sanctionsCheck(name, env) {
  const key = env && (env.OPENSANCTIONS_API_KEY || env.SANCTIONS_API_KEY);
  const store = env && env.SUBS ? env.SUBS : null;
  const norm = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const cacheKey = 'os:' + norm;

  /* permanent cache per entity: a name is queried once and never again */
  if (store && norm) {
    try {
      const cached = await store.get(cacheKey);
      if (cached) {
        const c = JSON.parse(cached);
        return { ...c, cached: true };
      }
    } catch (e) {}
  }

  if (!key) {
    /* no key: the keyless OFAC screen still runs. It covers the US consolidated
       list only, and the report says exactly that. */
    const kl = await keylessSanctions(name, env).catch(() => null);
    if (kl && kl.status === 'ok') return kl;
    return {
      status: 'unavailable',
      reason: (kl && kl.reason) || 'الفحص ماشتغلش: مفيش قايمة عقوبات اتقريت في التشغيل ده. ودي مش نتيجة نضيفة.',
      items: [],
    };
  }

  /* the free plan carries a small credit budget; each live query costs one credit */
  const BUDGET = 50;
  let left = null;
  if (store) {
    const raw = await store.get('os:budget');
    left = raw === null || raw === undefined ? BUDGET : parseInt(raw, 10);
    if (!isFinite(left)) left = BUDGET;
    if (left <= 0) {
      return {
        status: 'unavailable',
        reason: 'الفحص ماشتغلش: حصة OpenSanctions المجانية خلصت. ودي مش نتيجة نضيفة؛ افتح اللينك اليدوي.',
        items: [],
        creditsLeft: 0,
      };
    }
  }

  const url = 'https://api.opensanctions.org/search/default?limit=5&q=' + encodeURIComponent(name);
  try {
    const r = await getJSON(url, { headers: { authorization: 'ApiKey ' + key } }, 10000);
    if (!r.ok || !r.data) return { status: 'failed', reason: 'الفحص ماشتغلش: الخدمة رفضت الطلب (HTTP ' + r.status + ').', items: [], creditsLeft: left };
    const items = (r.data.results || []).slice(0, 5).map((x) => ({
      name: x.caption || x.name,
      schema: x.schema,
      datasets: (x.datasets || []).slice(0, 3),
      url: 'https://www.opensanctions.org/entities/' + (x.id || '') + '/',
      score: x.score,
    }));
    const out = { status: 'ok', items, sourceUrl: url, queriedAt: new Date().toISOString() };
    if (store && norm) {
      await store.put(cacheKey, JSON.stringify(out));
      if (left !== null) await store.put('os:budget', String(Math.max(0, left - 1)));
    }
    return { ...out, creditsLeft: left === null ? null : Math.max(0, left - 1) };
  } catch (e) {
    return { status: 'failed', reason: 'الفحص ماشتغلش: معرفناش نوصل للخدمة.', items: [], creditsLeft: left };
  }
}

const DIRECTORY_HOSTS = /(yellowpages|kompass|crunchbase|dnb\.com|chamber|dalil|waseet|companies|companylist|opencorporates|b2b|exporters|egprices|contactout|salezshark|zoominfo|bloomberg|reuters|wamda|magnitt)/i;

function directoryHits(items) {
  return (items || [])
    .filter((r) => DIRECTORY_HOSTS.test(hostOf(r.url)))
    .slice(0, 5)
    .map((r) => ({ title: r.title, url: r.url, host: hostOf(r.url), snippet: (r.snippet || '').slice(0, 180) }));
}

/* ---------------------------------------------- Egyptian official sources
   The ITDA inquiry pages are single-page apps (and the chamber search has a captcha),
   so they cannot be submitted from a server. We probe reachability and hand the user a
   one-tap link; we never render a result that did not happen. */

const EG_SOURCES = [
  {
    id: 'itda-registry',
    name: 'Unified Commercial Registry — ITDA',
    url: 'https://itda.gov.eg/en/registry-inquiry-en.html',
    what: 'استعلام مجاني برقم السجل أو الرقم الضريبي: هل الكيان موجود وهل سجله شغال ولا ملغي. التقرير التفصيلي مدفوع.',
  },
  {
    id: 'itda-gazette',
    name: 'Trade Names Gazette — ITDA',
    url: 'https://itda.gov.eg/en/jurnal-en.html',
    what: 'بحث بالاسم أو رقم السجل أو العنوان أو العلامة التجارية في الأسماء التجارية المنشورة.',
  },
  {
    id: 'coc',
    name: 'Chambers of Commerce search',
    url: 'https://itda.gov.eg/COC/Find',
    what: 'بحث بالاسم أو رقم السجل أو الرقم القومي. الصفحة محمية بكابتشا ومش ممكن تتبعت آلياً.',
  },
  {
    id: 'opensanctions-eg',
    name: 'OpenSanctions — Egypt',
    url: 'https://www.opensanctions.org/countries/eg/',
    what: 'قوايم العقوبات والأشخاص السياسيين والممنوعين المرتبطة بمصر.',
  },
];

async function egyptSources(env) {
  const out = [];
  for (const src of EG_SOURCES) {
    const item = { ...src, reachable: null, status: 'manual', note: null };
    try {
      const res = await timed(src.url, { headers: { 'user-agent': CLIENT_UA }, redirect: 'follow' }, 7000);
      item.reachable = res.ok;
      item.status = res.ok ? 'manual' : 'unreachable';
      if (!res.ok) item.note = 'المصدر ماردّش دلوقتي (HTTP ' + res.status + ').';
    } catch (e) {
      item.reachable = false;
      item.status = 'unreachable';
      item.note = 'مش ممكن نوصل للمصدر من السيرفر.';
    }
    if (src.id === 'opensanctions-eg') {
      const hasKey = Boolean(env && (env.OPENSANCTIONS_API_KEY || env.SANCTIONS_API_KEY));
      item.status = hasKey ? 'manual' : 'no-key';
      item.note = hasKey
        ? 'المفتاح موجود بس واجهة البحث مش بتتفلتر بالبلد؛ افتح اللينك وتفلتر مصر بنفسك.'
        : 'الفحص ماشتغلش: مفيش مفتاح OpenSanctions. افتح اللينك بنفسك.';
    }
    out.push(item);
  }
  return out;
}
