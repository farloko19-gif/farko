/* ------------------------------------------------------------ the report */

const LIMITATIONS = [
  'إحنا مش بنقول مين جوه المكان دلوقتي. المصادر العامة مش شايلة الحاجة دي، وأي أداة بتقول غير كده بتخمّن.',
  'مفيش بيانات مدفوعة: لا Google Places، ولا تقييمات Google، ولا واجهات بحث Meta أو TikTok.',
  '.eg و.com.eg مابينشروش سجل RDAP، فتاريخ تسجيلهم مش متاح من السجل؛ بنستخدم تاريخ الشهادات كبديل جزئي.',
  'الحسابات اللي بتظهر هي اللي الكيان بيعلنها بنفسه أو اللي فيه دليل صريح عليها، مش استنتاج من اسم شبهه.',
  'أي خانة ملهاش مصدر عام بتطلع N/A ومابتتملاش بتخمين.',
  'البحث في الويب بيمشي على واجهة بحث محدودة الحصة (Tavily، Serper) بحصة شهرية، مش على محرك بحث عام مباشر: بتلاقي صفحات مفهرسة شايلة الاسم، وممكن ماتلاقيش حاجة لاسم مش منشور أو مكتوب بطريقة تانية. لما يحصل كده بنقولها ومابنخمّنش.',
  'LinkedIn وFacebook وInstagram بيمنعو القراءة الآلية، فبنعرض اللي نتايج البحث المنشورة بتقوله عن الصفحات دي (العنوان، المقتطف، اللينك)، مش الصفحة نفسها.',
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

/* Does a page title carry this name as words? A substring test accepted "striped.com" for
   "Stripe", which put a wrong domain on the most load-bearing row of the page. Named so the
   rule can be tested directly: test/domain-guess.mjs reads this function out of the built
   worker and asserts both directions. */
function titleCarriesName(title, name) {
  const titleWords = new Set(norm(title).split(' ').filter(Boolean));
  const nameWords = norm(name).split(' ').filter((w) => w.length > 2);
  return nameWords.length > 0 && nameWords.every((w) => titleWords.has(w));
}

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
    if (similarity(title, name) >= 0.5 || titleCarriesName(title, name)) {
      return { url: candidate, finalUrl: r.finalUrl, title, html: r.html, status: r.status };
    }
  }
  return null;
}


/* a عنوان الموقع is usually a marketing line, not a name. take the shortest form
   that a source actually supports, and never keep the sales pitch. */
function shortCredibleName(title, query) {
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  /* cut at the first separator: a dash, a pipe, a colon, a dot-leader */
  let head = raw.split(/\s+[|–—·•-]\s+|[|–—·•:]/)[0].trim();
  /* drop a leading marketing phrase when something is left after it */
  const marketing = /^(the\s+)?(leading|official|premier|best|largest|biggest|number\s*one|no\.?\s*1|trusted|top)\b[^.]{0,60}?\b(provider|platform|company|site|website|destination|place|brand|store|shop)\b(\s+(of|for|in)\b[^,]*)?[,\s-]*/i;
  const stripped = head.replace(marketing, '').trim();
  if (stripped && stripped.length >= 2) head = stripped;
  head = head.replace(/[\s,;:.\-–—|]+$/, '').trim();
  /* a domain query: if the title starts with the brand, the brand is the name */
  const domainQ = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(String(query || ''));
  if (domainQ) {
    const brand = String(query).replace(/^www\./i, '').split('.')[0];
    if (brand && brand.length >= 3 && head.toLowerCase().indexOf(brand.toLowerCase()) === 0) {
      const cut = head.slice(0, brand.length);
      if (/^[A-Za-z0-9 &'.-]+$/.test(cut)) head = cut;
    }
  }
  return head.slice(0, 70);
}

/* The confidence label is a claim about the answer, so it has to be recomputed whenever the
   entity changes underneath it: resolution can replace a map record with a registry record
   after the score was already summed, and a stale cap (or a stale absence of one) would be
   a claim about a record the page is no longer showing. */
function capConfidenceByEntity(conf, entityName, query) {
  if (!conf) return conf;
  const key = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
  let qTokens = key(query).split(' ').filter((t) => t.length > 2 && !['the', 'and', 'for', 'ltd', 'llc', 'gmbh', 'inc'].includes(t));
  /* A domain ending is not part of a name. "telekom.com" was compared token by token against the
     entity "Telekom", "com" counted as a missing name token, and the score was capped for having a
     TLD: the tokenizer reading a host as a name somebody typed wrong. When the typed value is a
     host, its ending is not a name token, so it is not compared and cannot be "missing". */
  const __hostLike = /^[^\s/]+\.[a-z]{2,}(\.[a-z]{2,})?$/i.test(String(query || '').trim());
  const __TLDS = new Set(['com', 'net', 'org', 'info', 'biz', 'de', 'eg', 'uk', 'io', 'co', 'ai', 'app', 'dev', 'cloud', 'tech', 'shop', 'store', 'online', 'site', 'gov', 'edu', 'me', 'tv', 'xyz', 'sa', 'ae', 'fr', 'it', 'es', 'nl', 'tr']);
  if (__hostLike) qTokens = qTokens.filter((t) => !__TLDS.has(t));
  const eWords = new Set(key(entityName).split(' ').filter(Boolean));
  const missing = qTokens.filter((t) => !eWords.has(t));
  const hit = qTokens.length - missing.length;
  const firstMissing = missing.length > 0 && missing.indexOf(qTokens[0]) !== -1;
  conf.nameMatch = { queryTokens: qTokens.length, matched: hit, ratio: qTokens.length ? Math.round((hit / qTokens.length) * 100) / 100 : 1, mismatched: missing.length > 0 };
  /* Drop a previous mismatch reason before deciding whether to add one. The filter tested an
     English prefix while the sentence it is meant to drop is written in Arabic, so a cap that no
     longer applied stayed in the list: "Deutsche Telekom" printed confidence 80 with «الدرجة
     متقفلة عند 25» beside it. Both forms are dropped now, so the reason cannot outlive the cap it
     describes. */
  conf.reasons = (conf.reasons || []).filter((r) => !/^the closest record found is/.test(String(r)) && !/^أقرب سجل اتلقى هو/.test(String(r)));
  let score = conf.baseScore == null ? conf.score : conf.baseScore;
  conf.baseScore = score;
  if (missing.length) {
    const cap = firstMissing ? 25 : 45;
    score = Math.min(score, cap);
    conf.reasons.push('أقرب سجل اتلقى هو "' + (entityName || 'nothing') + '"، وناقصه ' + missing.map((m) => '"' + m + '"').join(', ') + ' من السؤال "' + query + '": الدرجة متقفلة عند ' + cap + '، والسبب ده لوحده.');
  }
  conf.score = score;
  conf.label = score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';
  return conf;
}

/* Which of the confidence weights اتحققوا on this run, said in words beside the number. The
   same arithmetic read the other way: a reader takes a lower number as a weaker verdict on the
   company, when what it measures is a thinner run. Rebuilt whenever the weights change. */
function noteUnearnedWeights(conf) {
  if (!conf || !Array.isArray(conf.weights)) return conf;
  if (!conf.methodBase) conf.methodBase = String(conf.method || '');
  const earned = conf.weights.filter((w) => w.earned);
  const missed = conf.weights.filter((w) => !w.earned);
  conf.notEarned = { count: missed.length, of: conf.weights.length, names: missed.map((w) => w.label) };
  conf.method = conf.methodBase + (missed.length
    ? ' ' + missed.length + ' of ' + conf.weights.length + ' وزن ماتحققوش في التشغيل ده ('
      + missed.map((w) => w.label).join(', ') + '); '
      + (earned.length ? earned.map((w) => w.label).join(', ') + ' اتحققوا' : 'مفيش وزن اتحقق')
      + '. والرقم الأقل هنا معناه إن مصادر أقل ردّت، مش إن الحكم على الشركة أضعف.'
    : ' كل الأوزان اتحققت في التشغيل ده.');
  return conf;
}

async function buildReport(rawQuery, rawCity, env, opts) {
  const options = opts || {};
  /* A phase may stop the report early. 'core' settles who the entity is and what the registry
     and the corporate record say, then returns before the enrichment stages. It calls the same
     two functions the full report calls, so the two requests cannot describe different records:
     the only thing that differs is where they stop. */
  const coreOnly = options.phase === 'core';
  /* 'enrich' is the second request: it runs the same pipeline as a full report but takes the
     registry and corporate answers from the core instead of asking again, so its allowance is
     spent on the sources the core did not read. A seed that is missing or malformed is ignored
     and the request behaves like a full report: a wrong seed can cost a subrequest, never an
     answer. */
  const enrichSeed = options.phase === 'enrich' && options.seed && typeof options.seed === 'object'
    && options.seed.gleif && typeof options.seed.gleif === 'object' ? options.seed : null;
  const __t0 = Date.now();
  /* The sanctions index is NOT read here any more. Reading and preparing it up front cost
     about 90 ms of CPU on every report, cold, before a single source was asked — the largest
     single computation in the invocation and the reason a domain query crossed the Workers CPU
     limit on every attempt. The screen now runs as its own request (/api/sanctions), with its
     own allowance, after the report is drawn. The report says it has not run yet. */

  const __marks = {};
  /* subrequests are the scarce resource: each mark records how many had been spent
     by that stage, so a budget that runs out can be traced to the stage that spent it */
  const __subs = {};
  const __mark = (k) => { __marks[k] = Date.now() - __t0; __subs[k] = subrequestsUsed(); };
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
      build: BUILD_ID,
      sources: [
        'OpenStreetMap / Nominatim',
        'Wikidata',
        'Wikipedia',
        'rdap.org',
        'Cert Spotter (Certificate Transparency)',
        'Google News RSS',
        'موقع الكيان الرسمي',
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
    confidence: { score: 0, label: 'low', reasons: [] },
  };

  if (!query) {
    gaps.push('مفيش سؤال اتكتب');
    report.meta.durationMs = Date.now() - started;
    return report;
  }

  const qtype = classifyQuery(query);
  /* a recognised input is stated back: a profile URL is a platform and a handle, not a
     company name, and a رقم التسجيل is a key into a register this deployment
     cannot open without a paid key. both are recorded rather than silently reinterpreted. */
  const social = qtype === 'social' ? socialProfile(query) : null;
  const regno = qtype === 'registration' ? registrationNumber(query) : null;
  if (social || regno) {
    report.meta.inputs = report.meta.inputs || {};
    if (social) report.meta.inputs.social = social;
    if (regno) report.meta.inputs.registration = regno;
  }
  if (regno) {
    gaps.push('اتعرف رقم تسجيل (' + regno.scheme + ' ' + regno.value + '), بس مفيش سجل النسخة دي تقدر توصله بيدور بالأرقام: OpenCorporates وCompanies House الاتنين محتاجين مفتاح API مش معاها، فمفيش سجل بيتنسب له');
  }
  if (social) {
    gaps.push('المدخل ' + social.platform + ' ' + social.kind + ' URL؛ والبروفايل اللي وراه ماتقراش (مفيش حاجة ورا تسجيل دخول بتتجاب)، والتقرير تحت بيخص الهاندل "' + social.handle + '"');
  }
  const queryTerm = social ? social.handle : query;
  const emailDomain = qtype === 'email' ? query.split('@')[1].toLowerCase() : null;
  const phoneDigits = qtype === 'phone' ? query.replace(/\D/g, '') : null;
  const domainHint = qtype === 'domain' ? query : emailDomain;
  const searchTerm = domainHint ? String(domainHint).replace(/^www\./, '') : queryTerm;
  /* a typed domain is not a place name: search the map for the brand token, or
     the map record is lost for every domain query and the score silently drops */
  const domainQuery = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(query);
  const brandToken = domainQuery ? query.replace(/^www\./i, '').split('.')[0] : null;
  const mapTerm = brandToken && brandToken.length >= 3 ? brandToken : searchTerm;
  /* a رقم التسجيل is not a place name either: searching the map for it finds a
     village whose name happens to contain the letters, which is how "HRB 123456" came back
     as a Slovak settlement. */
  const skipOsm = qtype === 'email' || qtype === 'phone' || qtype === 'national_id' || qtype === 'registration';
  const minimal = qtype === 'email' || qtype === 'phone';

  if (qtype === 'national_id') {
    const id = nationalIdStructure(query);
    report.queryType = 'national_id';
    report.nationalId = id;
    /* the payload carries the masked form only: the raw number never leaves this function */
    report.meta.query = id.digitsMasked;
    report.entity = { name: 'الرقم القومي المصري', query: id.digitsMasked, type: null, category: null, address: null, city: null, country: 'Egypt', lat: null, lon: null, osmUrl: null, osmTags: {}, matchScore: 0 };
    report.verification = id.state;
    report.checks = id.checks;
    report.officialVerification = id.officialVerification;
    report.notBuilt = notBuiltHere();
    const sig = id.checks.map((c) => ({
      type: c.status === 'pass' ? 'good' : c.status === 'fail' ? 'bad' : 'note',
      text: c.label + ': ' + c.detail,
    }));
    sig.push({ type: 'note', text: id.state.reason });
    report.verdict = {
      level: id.state.state === 'STRUCTURALLY_VALID' ? 'ok' : id.state.state === 'MISMATCH_DETECTED' ? 'caution' : 'unknown',
      headline: id.state.state === 'STRUCTURALLY_VALID'
        ? 'التركيب سليم، والدليل مش كفاية لأي حكم على الهوية.'
        : id.state.state === 'MISMATCH_DETECTED'
          ? 'الرقم فيه تعارض في تركيبه، والفحوصات اللي فشلت مكتوبة تحت.'
          : 'التركيب عدّى في اللي اتفحص، وفيه فحص مالوش حكم، فالنتيجة إن الدليل مش كفاية.',
      signals: sig,
      state: id.state.state,
      stateLabel: id.state.label,
    };
    report.identity = {};
    report.domain = { status: 'unavailable', reason: 'الرقم القومي مش دومين ومابيتدورش عليه في أي مكان.' };
    report.site = {};
    report.reputation = { news: [], reviews: { status: 'unavailable', reason: 'إحنا مابندورش على الرقم في أي مكان' } };
    report.confidence = {
      score: null,
      label: null,
      reasons: ['مفيش درجة ثقة هنا: مفيش مصدر خارجي اتقرا، والدرجة من غير مصادر هاتبقى رقم من غير أساس.'],
      weights: [],
      method: 'مفيش حساب درجة للرقم القومي: الحالة بتتقال بالكلمات الستة، وكل فحص ليه حكمه.',
    };
    report.sourceDiagnostics = {
      rows: [],
      sentence: 'مفيش مصدر خارجي في الفحص ده: كل اللي اتعمل هو قراءة تركيب الرقم، فمفيش وقت مصادر يتعرض.',
      measured: 0,
      answered: 0,
      contributed: 0,
    };
    report.limitations = id.limits;
    report.meta.durationMs = Date.now() - started;
    return report;
  }

  if (qtype === 'email') {
    const em = await idvEmailReport(query, env, null);
    report.queryType = 'email';
    report.email = em;
    report.meta.query = em.address;
    report.entity = { name: 'بريد إلكتروني', query: em.address, type: null, category: null, address: null, city: null, country: null, lat: null, lon: null, osmUrl: null, osmTags: {}, matchScore: 0 };
    report.verification = em.state;
    report.checks = em.checks;
    report.officialVerification = officialVerification('email');
    report.notBuilt = notBuiltHere();
    const sig = em.checks.map((c) => ({
      type: c.status === 'pass' ? 'good' : c.status === 'fail' ? 'bad' : 'note',
      text: c.label + ': ' + c.detail,
    }));
    sig.push({ type: 'note', text: em.state.reason });
    for (const h of (em.honest || [])) sig.push({ type: 'note', text: h });
    report.verdict = {
      level: em.state.state === 'STRUCTURALLY_VALID' ? 'ok' : em.state.state === 'MISMATCH_DETECTED' ? 'caution' : 'unknown',
      headline: em.state.state === 'STRUCTURALLY_VALID'
        ? 'الشكل والدومين سليمين، وده مش إثبات إن الصندوق موجود.'
        : em.state.state === 'MISMATCH_DETECTED'
          ? 'فيه فحص فشل على الدومين، ومكتوب تحت أي واحد.'
          : 'فيه فحص مالوش إجابة، فمفيش تأكيد زيادة.',
      signals: sig,
      state: em.state.state,
      stateLabel: em.state.label,
    };
    report.identity = {};
    report.domain = { status: 'unavailable', reason: 'ده عنوان بريد، والدومين بيتفحص من خلال سجلات DNS بتاعته تحت.' };
    report.site = {};
    report.reputation = { news: [], reviews: { status: 'unavailable', reason: 'إحنا مابندورش على العنوان في أي مكان' } };
    report.confidence = {
      score: null, label: null,
      reasons: ['مفيش درجة ثقة هنا: الفحص كله DNS عام، والدرجة من غير مصادر هاتبقى رقم من غير أساس.'],
      weights: [],
      method: 'مفيش حساب درجة للبريد: كل فحص ليه حكمه، والحالة بتتقال بالكلمات الستة.',
    };
    const dnsMs = [em.dns && em.dns.mx && em.dns.mx.ms, em.dns && em.dns.spf && em.dns.spf.ms, em.dns && em.dns.dmarc && em.dns.dmarc.ms].filter((x) => typeof x === 'number' && x > 0);
    report.sourceDiagnostics = {
      rows: [
        { name: 'MX', status: em.dns ? em.dns.mx.status : 'not-run', contributed: Boolean(em.dns && em.dns.mx.hosts && em.dns.mx.hosts.length), note: em.dns && em.dns.mx.hosts && em.dns.mx.hosts.length ? em.dns.mx.hosts.slice(0, 2).join('، ') : null, ms: (em.dns && em.dns.mx.ms) || null, msLabel: (em.dns && em.dns.mx.ms) ? em.dns.mx.ms + ' مللي ثانية' : 'مفيش قياس' },
        { name: 'SPF (TXT)', status: em.dns ? em.dns.spf.status : 'not-run', contributed: Boolean(em.dns && em.dns.spf.present), note: em.dns && em.dns.spf.record ? em.dns.spf.record.slice(0, 60) : null, ms: (em.dns && em.dns.spf.ms) || null, msLabel: (em.dns && em.dns.spf.ms) ? em.dns.spf.ms + ' مللي ثانية' : 'مفيش قياس' },
        { name: 'DMARC (TXT)', status: em.dns ? em.dns.dmarc.status : 'not-run', contributed: Boolean(em.dns && em.dns.dmarc.present), note: em.dns && em.dns.dmarc.policy ? 'p=' + em.dns.dmarc.policy : null, ms: (em.dns && em.dns.dmarc.ms) || null, msLabel: (em.dns && em.dns.dmarc.ms) ? em.dns.dmarc.ms + ' مللي ثانية' : 'مفيش قياس' },
      ],
      sentence: dnsMs.length ? 'الوقت المقاس لكل استعلام DNS معروض جنبه.' : 'مفيش استعلام DNS اتقاس في التشغيل ده.',
      measured: dnsMs.length,
      answered: em.dns ? 1 : 0,
      contributed: em.dns ? 1 : 0,
    };
    report.limitations = em.limits;
    report.meta.durationMs = Date.now() - started;
    return report;
  }

  if (qtype === 'phone') {
    const ph = phoneStructure(query);
    report.queryType = 'phone';
    report.phone = ph;
    report.meta.query = ph.shown;
    report.entity = { name: 'رقم تليفون مصري', query: ph.shown, type: null, category: null, address: null, city: ph.area ? ph.area.name : null, country: 'Egypt', lat: null, lon: null, osmUrl: null, osmTags: {}, matchScore: 0 };
    report.verification = ph.state;
    report.checks = ph.checks;
    report.officialVerification = ph.officialVerification;
    report.notBuilt = notBuiltHere();
    const sig = ph.checks.map((c) => ({
      type: c.status === 'pass' ? 'good' : c.status === 'fail' ? 'bad' : 'note',
      text: c.label + ': ' + c.detail,
    }));
    sig.push({ type: 'note', text: ph.state.reason });
    report.verdict = {
      level: ph.state.state === 'STRUCTURALLY_VALID' ? 'ok' : ph.state.state === 'MISMATCH_DETECTED' ? 'caution' : 'unknown',
      headline: ph.state.state === 'STRUCTURALLY_VALID'
        ? 'شكل الرقم معروف، وده وصف للرقم مش إثبات إنه شغال ولا بيخص مين.'
        : ph.state.state === 'MISMATCH_DETECTED'
          ? 'الرقم مش مطابق لشكل أي رقم مصري معروف.'
          : 'الشكل عدّى، وفيه فحص مالوش إجابة، فمفيش تأكيد زيادة.',
      signals: sig,
      state: ph.state.state,
      stateLabel: ph.state.label,
    };
    report.identity = {};
    report.domain = { status: 'unavailable', reason: 'رقم التليفون مش دومين.' };
    report.site = {};
    report.reputation = { news: [], reviews: { status: 'unavailable', reason: 'إحنا مابندورش على الرقم في أي مكان' } };
    report.confidence = {
      score: null,
      label: null,
      reasons: ['مفيش درجة ثقة هنا: مفيش مصدر خارجي اتقرا، والدرجة من غير مصادر هاتبقى رقم من غير أساس.'],
      weights: [],
      method: 'مفيش حساب درجة لرقم التليفون: الحالة بتتقال بالكلمات الستة، وكل فحص ليه حكمه.',
    };
    report.sourceDiagnostics = {
      rows: [],
      sentence: 'مفيش مصدر خارجي في الفحص ده: كل اللي اتعمل هو قراءة شكل الرقم والبادئة، فمفيش وقت مصادر يتعرض.',
      measured: 0,
      answered: 0,
      contributed: 0,
    };
    report.limitations = ph.limits;
    report.meta.durationMs = Date.now() - started;
    return report;
  }


  /* 1. place identity from OpenStreetMap */
  let countryCode = null;
  let viewbox = null;
  if (city && !skipOsm) {
    const cr = await nominatimSearch(city, { limit: 3, featuretype: 'city' });
    const first = (cr.items || [])[0];
    countryCode = (first && first.address && first.address.country_code) || null;
    if (countryCode) countryCode = countryCode.toLowerCase();
    if (first && first.boundingbox && first.boundingbox.length === 4) {
      const [s, n, w, e] = first.boundingbox.map(Number);
      viewbox = [w, n, e, s].join(',');
    }
  }

  let osm = { items: [], sourceUrl: null };
  const seenOsm = new Set();
  const collect = (r) => {
    osm.sourceUrl = osm.sourceUrl || r.sourceUrl;
    for (const item of r.items || []) {
      const k = (item.osm_type || '') + '/' + (item.osm_id || '');
      if (seenOsm.has(k)) continue;
      seenOsm.add(k);
      osm.items.push(item);
    }
  };
  if (!skipOsm) {
    /* one call carries the city viewbox and the country filter together; a second,
       unfiltered call is the fallback only when the first found almost nothing.
       three calls in series cost every report a second and a half for no gain. */
    const first = await nominatimSearch(mapTerm, {
      limit: 10,
      viewbox: city && viewbox ? viewbox : undefined,
      countrycodes: countryCode || undefined,
    });
    collect(first);
    if (osm.items.length < 2) {
      collect(await nominatimSearch(city ? `${mapTerm} ${city}` : mapTerm, { limit: 10 }));
    }
  }

  /* which country did the reader mean? a city we know answers it directly; otherwise
     the search country code does */
  const EGYPT_CITIES = new Set(['cairo', 'giza', 'alexandria', 'port said', 'suez', 'luxor', 'aswan', 'mansoura', 'tanta', 'sharm el sheikh', 'hurghada']);
  const wantedCc = (() => {
    const cn = city ? norm(city) : '';
    if (cn && EGYPT_CITIES.has(cn)) return 'eg';
    if (countryCode) return String(countryCode).toLowerCase();
    return null;
  })();

  let best = null;
  let bestScore = 0;
  const scored = [];
  const NOT_A_BUSINESS = new Set(['highway', 'place', 'boundary', 'waterway', 'railway', 'natural', 'landuse', 'admin']);
  for (const item of osm.items || []) {
    if (NOT_A_BUSINESS.has(item.category)) continue;
    const nameSim = Math.max(0, ...osmNames(item).map((n) => similarity(n, mapTerm)));
    if (nameSim < 0.4) continue;
    let score = nameSim;
    /* A record whose own name is exactly what was typed is the one the reader means;
       a branch whose display name carries extra words ("Jumia- Adams Arcade Pick-up
       station") is a place that happens to share the name, and it used to tie with the
       real thing. Exactness earns a bonus, and every extra word in the display name
       costs a little, so the ranking prefers the entity over its branches. */
    const recName = norm(item.name || '');
    if (recName && recName === norm(mapTerm)) score += 0.25;
    const dispWords = String((item.display_name || item.name || '').split(',')[0]).split(/\s+/).filter(Boolean).length;
    const queryWords = String(mapTerm || '').split(/\s+/).filter(Boolean).length;
    if (dispWords > queryWords) score -= Math.min(0.3, 0.06 * (dispWords - queryWords));
    const itemCity = osmCity(item);
    if (city) {
      if (itemCity && (norm(itemCity).includes(norm(city)) || norm(city).includes(norm(itemCity)))) score += 0.35;
      else if (item.address && norm(item.address.country || '').length && norm(item.address.country).includes('مصر')) score += 0.05;
    }
    /* a record in another country cannot win on name similarity alone: the country
       the reader asked for is a hard filter, not a tiebreaker */
    const itemCc = (item.address && item.address.country_code ? String(item.address.country_code).toLowerCase() : null);
    if (wantedCc && itemCc && itemCc !== wantedCc) score -= 0.6;
    const tags = item.extratags || {};
    if (tags.website || tags['contact:website']) score += 0.15;
    if (tags['brand:wikidata'] || tags.wikidata) score += 0.1;
    if (tags['contact:instagram'] || tags['contact:facebook'] || tags['contact:tiktok']) score += 0.1;
    scored.push({ item, score, nameSim });
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  scored.sort((a, b) => b.score - a.score);
  /* an explicit pick from the reader wins over the ranking */
  if (options.pick) {
    const chosen = scored.find((c) => osmLink(c.item) === options.pick);
    if (chosen) {
      best = chosen.item;
      bestScore = chosen.score;
    }
  }
  /* A record is only treated as the entity when it clears both bars: the name has to
     be the name the reader typed (similarity 0.8 — a transliteration still passes, a
     different company does not), and the score has to be a real match rather than the
     least-bad neighbour in the list. Below either bar the report says there is no
     confident map record for this name and carries on with the sources that do not
     need one: the domain, the site, sanctions, the offshore index, the registry. */
  const CONFIDENT = { nameSim: 0.8, score: 0.9 };
  const bestSim = best ? Math.max(0, ...osmNames(best).map((n) => similarity(n, mapTerm))) : 0;
  const osmMatch = best && bestScore >= CONFIDENT.score && bestSim >= CONFIDENT.nameSim ? best : null;
  /* the same name on several records in the candidate list is a chain of branches, not
     one company: the record is kept, but the report says what it is looking at */
  const clusterName = osmMatch ? norm(osmMatch.name || '') : null;
  const clusterCount = clusterName ? scored.filter((c) => norm(c.item.name || '') === clusterName).length : 0;
  const branchCluster = clusterCount >= 3;
  const rivals = scored
    .filter((c) => osmMatch && osmLink(c.item) !== osmLink(osmMatch))
    .slice(0, 3)
    .map((c) => ({
      name: c.item.name || (c.item.display_name || '').split(',')[0],
      city: osmCity(c.item) || null,
      address: osmAddress(c.item) || null,
      category: [c.item.category, c.item.type].filter(Boolean).join(' / ') || null,
      score: Math.round(c.score * 100) / 100,
      osmUrl: osmLink(c.item),
    }));
  /* two records within a tenth of a point are the same answer twice: that is a
     question for the reader, not a ranking to be invented */
  /* two records within a sixth of a point are the same answer twice: a question for
     the reader, not a ranking to be invented */
  const closeRival = rivals.length && bestScore - rivals[0].score <= 0.16 ? rivals[0] : null;
  __mark('osm');

  const CITY_ALIASES = {
    cairo: ['cairo', 'القاهرة', 'قاهرة', 'مدينة القاهرة الجديدة', 'new cairo'],
    giza: ['giza', 'الجيزة', 'جيزة'],
    alexandria: ['alexandria', 'الإسكندرية', 'اسكندرية'],
    'port said': ['port said', 'بورسعيد'],
    suez: ['suez', 'السويس'],
    luxor: ['luxor', 'الأقصر'],
    aswan: ['aswan', 'أسوان'],
    mansoura: ['mansoura', 'المنصورة'],
    tanta: ['tanta', 'طنطا'],
    'sharm el sheikh': ['sharm el sheikh', 'شرم الشيخ'],
    hurghada: ['hurghada', 'الغردقة'],
  };
  const cityNorm = city ? norm(city) : null;
  const cityForms = (() => {
    if (!cityNorm) return [];
    const extra = CITY_ALIASES[cityNorm] || [];
    return [cityNorm, ...extra.map((x) => norm(x))].filter(Boolean);
  })();
  const cityOf = (it) => (it ? osmCity(it) : null);
  const inCity = (it) => {
    if (!cityForms.length || !it) return false;
    const hay = norm([cityOf(it) || '', osmAddress(it) || ''].join(' '));
    if (cityForms.some((f) => hay.includes(f))) return true;
    /* a city spelled in another script (Seattle / سياتيل) cannot be compared as text:
       if the record is in the country the reader asked for, that is not a mismatch */
    const cc = it.address && it.address.country_code ? String(it.address.country_code).toLowerCase() : null;
    return Boolean(wantedCc && cc && cc === wantedCc);
  };
  const cityMismatch = Boolean(cityNorm && osmMatch && !inCity(osmMatch));
  if (cityMismatch) {
    gaps.push('مفيش سجل خريطة في ' + city + ' طابق الاسم ده. اللي ظاهر في ' + (cityOf(osmMatch) || 'مدينة تانية') + '؛ راجع المطابقة قبل ما تعتمد عليه.');
  }
  report.candidates = {
    diag: { best: Math.round(bestScore*100)/100, nameSim: (scored.find((c) => osmMatch && osmLink(c.item) === osmLink(osmMatch)) || {}).nameSim ? Math.round((scored.find((c) => osmLink(c.item) === osmLink(osmMatch)).nameSim)*100)/100 : null, margin: rivals.length ? Math.round((bestScore - rivals[0].score)*100)/100 : null, candidates: scored.length },
    chosen: osmMatch ? { name: osmMatch.name, city: cityOf(osmMatch) || null, osmUrl: osmLink(osmMatch), score: Math.round(bestScore * 100) / 100 } : null,
    rivals,
    cityMismatch,
    /* a record whose display name carries words the reader never typed is a branch or
       a similarly named place, not the entity itself. The report says so instead of
       presenting it as the answer. */
    ambiguous: Boolean(closeRival || cityMismatch || branchCluster),
    branchCluster,
    note: closeRival
      ? 'this name matches more than one record closely. the one shown was ranked first on country, city, category and whether it carries a website. if it is the wrong one, pick another below.'
      : null,
  };

  /* Identity first. The registry is the answer and everything else is colour on top of it, so
     it is asked before news, certificates, the site and the directories: a budget race must
     never be won by an enrichment source. The promise is awaited where the resolution needs it. */
  let __registryEarly = null;
  let __registryStart = null;
  let __corpEarly = null;
  let __corpReserve = 0;
  let __corpReservation = null;
  let __registryReservation = null;
  /* classifyQuery answers the Arabic word for a domain, so a domain query is 'دومين' here and not
     'domain'. The registry was fired early for names and for nobody else: on a domain query this
     block was skipped and the lookup fell through to the late call at the end of the report, by
     which time the site stages had spent the whole ceiling. That is why a domain report had no
     registry answer and no corporate structure while a name report had both. */
  if (!enrichSeed && (qtype === 'name' || qtype === 'domain' || qtype === 'دومين')) {
    const __rk = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const __qWords = __rk(query).split(' ').filter((t) => t.length > 2);
    const __eWords = __rk(report.entity && report.entity.name).split(' ').filter(Boolean);
    const __agrees = __qWords.length > 0 && __qWords.every((t) => __eWords.includes(t));
    /* a domain is not a company name: the registry and the corporate structure want the label,
       not "telekom.com". The report says the query was a domain; the lookup uses the label. */
    const __asName = (v) => String(v || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').replace(/\.(com|net|org|info|biz|de|eg|uk|io|co|ai|app|dev|cloud|tech|shop|store|online|site)$/i, '');
    const __lookup = __agrees ? (report.entity.nameEn || report.entity.name || query) : (qtype === 'domain' ? __asName(query) : query);
    const __alts = __agrees
      ? [...new Set([report.entity.nameEn, report.entity.name, query, (report.wikidata && report.wikidata.labels && report.wikidata.labels.en) || null].filter(Boolean))].filter((n) => n !== __lookup)
      : [];
    __registryStart = subrequestsUsed();
    /* The registry is the single most valuable signal in the report, and on a domain query it used
       to lose the race: the domain and site stages spent the whole ceiling before its first request
       went out, so the lookup came back not-run and the corporate stage had no LEI to read. Its
       requests are therefore held before anything else can spend them, the same way the corporate
       stage holds its own, and the hold goes back as soon as the registry answers. */
    __registryReservation = floorHandle();
    __registryEarly = Promise.all([gleifLookup(__lookup, __alts, opts && opts.country, __registryReservation), Promise.resolve(sanctionsDeferred())]);
    /* The corporate stage is chained on the registry, but chaining fixed only its ORDER, not its
       share: its allowance was computed at the moment the registry answered, and under load the
       registry answers late (a 429, then a backoff, then a retry) while the rest of the report
       keeps spending. That is how two of sixteen concurrent reports printed the corporate stage
       as "deferred" with identity correct. Its five requests are therefore taken out of the pool
       HERE, at the moment the registry is fired: subsLeft() subtracts them, so every source that
       checks the budget sees them as gone, and timed() will not let an unreserved call spend
       into them either. */
    /* what was already held when this stage reserved, so its own release cannot take somebody
       else's reservation with it */
    /* the handle, not the number: the release below takes back what this stage still holds, and it
       runs on every path, including the one where the registry promise itself rejects */
    __corpReservation = reserveSubs(5);
    __corpReserve = __corpReservation.taken;
    /* the corporate structure is part of the answer, not colour on it, and on a domain query it
       used to lose the whole budget to domain sources, several of which then timed out. It is
       chained on the registry so it can use the LEI, and it is fired here, before the optional
       sources, so a 6000 ms timeout on an enrichment source cannot outrank it. */
    __corpEarly = __registryEarly
      .then(([__g]) => {
        const __lei = __g && __g.items && __g.items[0] && __g.items[0].lei;
        return corporateRelations(__lei || null, __lookup, __corpReservation, __alts[0] || null, opts && opts.country)
          .catch(() => ({ status: 'failed', reason: 'الهيكل المسجّل ماتقراش في التشغيل ده' }));
      })
      /* Whatever the stage did not spend goes back to the report, so the reservation costs the
         optional sources nothing once the structure has been read. The release hangs on the chain
         and not on the callback: when the registry promise rejects, the callback never runs, and a
         release written inside it never runs either, which is how five requests stayed held for the
         rest of a report whose registry failed. It takes back this stage's own handle, so it can no
         longer free a hold that belongs to another stage. */
      .finally(() => { releaseReservation(__corpReservation); });
  }

  /* Fellegi-Sunter over the same candidate list: each field's agreement is weighted by how
     much more often it agrees between records that really are the same entity than between
     records that are not. The result is a probability with the fields that drove it shown.
     It does not override the ranking above; it is a second read of the same candidates, and
     when the two disagree the report says so rather than picking one silently. */
  try {
    if (!mapTerm) {
      report.candidates.fellegiSunter = { algorithm: 'fellegi-sunter@1', skipped: 'السؤال ده مافيهوش اسم يتحدد، فمفيش مقارنة مرشحين اتعملت' };
    } else {
      const fsFields = ['name', 'country', 'address'];
      const fsQuery = { name: mapTerm, country: wantedCc ? String(wantedCc).toUpperCase() : null, address: city || null };
      const fsCands = scored.slice(0, 5).map((c) => ({
        name: c.item.name || (c.item.display_name || '').split(',')[0],
        country: (c.item.address && c.item.address.country_code) ? String(c.item.address.country_code).toUpperCase() : null,
        address: [osmCity(c.item), osmAddress(c.item)].filter(Boolean).join(', ') || null,
        osmUrl: osmLink(c.item),
      }));
      const fieldsAvailable = (fsQuery.country || fsQuery.address) ? 'الاسم والمكان' : 'الاسم بس';
      const ranked = rankCandidates(fsQuery, fsCands, { fields: fsFields, mergeAt: 0.9, showAt: 0.5, minMargin: 0.25 });
      const agreed = (ranked.outcome === 'identified') === Boolean(osmMatch);
      report.candidates.fellegiSunter = {
        algorithm: 'fellegi-sunter@1',
        query: fsQuery,
        outcome: ranked.outcome,
        reason: ranked.reason,
        margin: ranked.margin,
        minMargin: ranked.minMargin,
        prior: ranked.scored.length ? ranked.scored[0].prior : null,
        thresholds: { mergeAt: 0.9, showAt: 0.5 },
        /* the m and u values the weights came from, printed so the number can be audited */
        fieldParams: fsFields.map((f) => ({ field: f, m: FS_FIELDS[f].m, u: FS_FIELDS[f].u })),
        candidates: ranked.scored.slice(0, 5).map((s) => ({
          name: s.candidate.name,
          country: s.candidate.country,
          address: s.candidate.address,
          osmUrl: s.candidate.osmUrl,
          probability: s.probability,
          bits: s.bits,
          decision: s.decision,
          contributions: s.contributions,
          missing: s.missing,
        })),
        agreesWithRanking: agreed,
        fieldsAvailable: fieldsAvailable,
        disagreement: agreed ? null : (fieldsAvailable === 'الاسم بس'
          ? 'المقارنة مامعهاش غير الاسم، لأن مفيش مدينة ولا بلد اتقالوا، فمش قادرة تفصل بين سجلات بتشترك في الاسم؛ الترتيب اللي فوق استخدم البلد والفئة ووجود موقع للسجل، وهو ده اللي قايم عليه'
          : (ranked.outcome === 'ambiguous' && ranked.margin === 0
            ? String(ranked.scored.filter((x) => x.probability === ranked.scored[0].probability).length) + ' مرشح بدرجة متطابقة بالظبط على الخانات المتاحة، فالمقارنة دي مش قادرة تختار واحد. اللي ظاهر فوق هو اللي ترتيب الخريطة حطه الأول، ومش بيتقدم على إنه شركة متحددة الهوية.'
            : 'المقارنة خانة خانة والترتيب مش بيوصلوا لنفس الإجابة، فمفيش واحد فيهم بيتقدم على إنه الكيان')),
      };
      /* two independent methods that disagree are a reason to lower confidence, never a
         reason to keep the higher number */
      if (!agreed && fieldsAvailable !== 'الاسم بس' && report.confidence) {
        report.confidence.score = Math.min(report.confidence.score, 40);
        report.confidence.label = report.confidence.score >= 40 ? 'low' : report.confidence.label;
        report.confidence.reasons = (report.confidence.reasons || []).concat(['المقارنة خانة خانة (fellegi-sunter@1) وترتيب الخريطة مش متفقين على الكيان ده']);
      }
    }
  } catch (e) {
    report.candidates.fellegiSunter = { error: String(e && e.message ? e.message : e), note: 'مقارنة المرشحين ماتشغّلتش، ومفيش احتمال بيتعرض لها' };
  }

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
      osmName: osmMatch.name || (osmMatch.namedetails && osmMatch.namedetails['name:en']) || null,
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

  /* the identity block is what the reader sees first. when the page asks for that
     phase only, the report stops here: the record is settled, the sources have not
     been read yet, and nothing pretends otherwise. */
  if (options && options.phase === 'identity') {
    report.partial = 'identity';
    /* The one decision-relevant fact that is cheap enough to have at this point: the
       sanctions screen. It is the first thing the request read, it matches names,
       aliases and addresses, and it is the same screen the finished report shows — so
       painting it here cannot contradict what arrives later. The verdict is NOT
       painted here: it depends on sources that have not been read yet, and a verdict
       that changes at ten seconds is worse than no verdict at one. */
    const san = sanctionsDeferred();
    report.sanctions = {
      status: san.status,
      hits: null,
      matchedOn: [],
      listDate: null,
      reason: san.reason,
    };
    report.meta.durationMs = Date.now() - started;
    return report;
  }

  /* 2. Wikidata / Wikipedia */
  let wdEntity = null;
  const brandQid = tags['brand:wikidata'] || tags.wikidata || null;
  if (brandQid) {
    wdEntity = await wikidataEntity(brandQid);
  }
  if (!wdEntity && !minimal) {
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
    const inceptionClaim = claimTime(wdEntity, 'P571');
    const inception = inceptionClaim ? inceptionClaim.iso : null;
    const image = claimValues(wdEntity, 'P18')[0] || null;
    const socials = [];
    const map = [
      ['P2002', 'x', 'X (Twitter)'],
      ['P2003', 'instagram', 'Instagram'],
      ['P2013', 'facebook', 'Facebook'],
      ['P2397', 'youtube', 'YouTube'],
      ['P7085', 'tiktok', 'TikTok'],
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
      inception: inceptionClaim ? inceptionClaim.text : null,
      image,
      socials,
    };
    if (website) {
      report.identity.websiteFromWikidata = found(website, ev(LABEL.wiki, 'Wikidata', report.wikidata.url, 2, null));
    }
    if (inceptionClaim) {
      report.identity.claimedSince = found(inceptionClaim.text, ev(LABEL.wiki, 'Wikidata (P571)', report.wikidata.url, 2, null));
      report.identity.claimedSinceIso = inceptionClaim.iso;
    }
  }
  if (wiki) report.wikipedia = wiki;

  __mark('wikidata');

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
  /* A typed domain is the subject of this report. Entity resolution still runs, because naming the
     company behind the domain is the value, but it may not replace the domain: the domain sections
     and the site fetch below are about what the reader typed. What the entity declares as its own
     site is kept separately, so the page can show both and neither as a substitute. */
  const __typedDomain = /^[^\s]+\.[a-z]{2,}(\.[a-z]{2,})?$/i.test(String(query || '').trim())
    ? String(query).trim().toLowerCase().replace(/^www\./, '') : null;
  /* a deep locale path from a single store record is not the entity's site: for a
     Cairo query a Tampa store page reads as wrong. keep the host, drop the path,
     and say what happened. */
  let websiteTrimmed = null;
  if (website) {
    try {
      const wu = new URL(website);
      const segs = wu.pathname.split('/').filter(Boolean);
      const foreignPath = /\/(us|en-us|uk|de|fr|jp|cn)\//i.test(wu.pathname) || segs.length >= 2;
      if (city && foreignPath) {
        websiteTrimmed = { from: website, to: wu.origin + '/' };
        website = wu.origin + '/';
      }
    } catch (e) {}
  }
  let websiteEvidence = website
    ? (tags.website || tags['contact:website']
        ? ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null)
        : report.identity.websiteFromWikidata
        ? report.identity.websiteFromWikidata.evidence
        : ev('اللي كتبته', 'search', null, 1, today()))
    : null;
  let discovered = null;
  if (!website) {
    discovered = await discoverDomain(searchTerm);
    if (discovered) {
      website = discovered.url;
      websiteEvidence = ev('تطابق الاسم في عنوان الموقع (مش معلن رسمياً)', 'فحص مباشر للدومين', discovered.url, 1, today());
      gaps.push('مفيش موقع رسمي معلن؛ طابقنا الدومين بالاسم وعنوان الصفحة طابق. أكده مع الكيان نفسه.');
    }
  }

  /* the site the entity declares for itself, before any pinning: this is what the identity panel
     shows, and what the disagreement line compares the typed domain against */
  const __declaredSite = website;
  const __declaredHost = __declaredSite ? hostOf(__declaredSite) : null;
  if (__typedDomain && (!website || hostOf(website) !== __typedDomain)) {
    website = 'https://' + __typedDomain + '/';
    websiteEvidence = ev('اللي كتبته', 'السؤال نفسه', 'https://' + __typedDomain + '/', 3, today());
  }

  const declaredSocials = [];
  const socialTagMap = [
    ['contact:instagram', 'instagram', 'Instagram'],
    ['contact:facebook', 'facebook', 'Facebook'],
    ['contact:tiktok', 'tiktok', 'TikTok'],
    ['contact:twitter', 'x', 'X (Twitter)'],
    ['contact:youtube', 'youtube', 'YouTube'],
    ['contact:linkedin', 'linkedin', 'LinkedIn'],
    ['contact:whatsapp', 'whatsapp', 'WhatsApp'],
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
      : unavailable('مفيش موقع رسمي معلن في بيانات الخرائط ولا Wikidata'),
    phone: tags.phone || tags['contact:phone']
      ? found(tags.phone || tags['contact:phone'], ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('مفيش تليفون منشور في بيانات الخرائط'),
    openingHours: tags.opening_hours
      ? found(tags.opening_hours, ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('مفيش ساعات عمل منشورة في بيانات الخرائط'),
    address: report.entity.address
      ? found(report.entity.address, ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('مفيش عنوان في بيانات الخرائط'),
    osmUrl: report.entity.osmUrl
      ? found(report.entity.osmUrl, ev(LABEL.osm, 'OpenStreetMap', report.entity.osmUrl, 3, null))
      : unavailable('مش موجود في OpenStreetMap'),
  };

  /* the core stops here: the record is settled and the registry has answered, and the
     enrichment stages have not run yet. A reader gets the identity, the registry record and the
     corporate structure in one request; the page asks for the rest in a second one, which has
     its own subrequest allowance. Nothing is marked as read that has not been read. */
  if (coreOnly) {
    const __reg = await registryStage([], false);
    await corporateStage();
    __mark('core');
    report.partial = 'core';
    /* the stages that have not run are not "sources that were skipped": they have not been
       reached yet, and the page says so instead of printing an empty not-run list */
    report.enrichmentPending = true;
    /* the source list is what the report actually read, not the list a full report reads: the
       domain, the site, the certificates and the news are read in the second request */
    report.meta.sources = (report.meta.sources || []).filter((x) => /OpenStreetMap|Wikidata|Wikipedia/.test(String(x)));
    /* the handoff: the second request reuses this instead of asking the registry and the
       corporate structure again. It is the raw answer, not the assembled section, so the
       assembly still happens exactly once, in the same code, in the second request. */
    report.registrySeed = { gleif: (__reg && __reg.gleif) || null, corporate: report.corporate || null };
    report.meta.durationMs = Date.now() - started;
    report.meta.diagnostics = { ms: __marks, subrequests: subrequestsUsed(), subs: __subs };
    return report;
  }

  /* A name query has no domain until the entity resolves, and the two archive sources only mean
     something for a domain. Two requests are held for them now, before any source asks, so the
     post-resolution pass is not starved by whoever gets there first. If nothing resolves, they go
     straight back to the pool. */
  const __domainPassReservation = qtype === 'name' ? reserveSubs(2) : null;
  /* 4. domain intelligence */
  const domain = website ? hostOf(website) : null;
  if (domain) {
    const [rdap, ct] = await Promise.all([rdapLookup(domain, floorHandle()), certHistory(domain)]);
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
      d.rdap = { status: 'unavailable', reason: rdap.status === 404 ? 'النطاق الأعلى ده مابينشرش سجل RDAP (شائع في .eg و.com.eg)' : 'معرفناش نوصل لسجل الدومين', sourceUrl: rdap.sourceUrl };
      d.ageNote = 'مفيش سجل تسجيل، فعمر الدومين مش ممكن يتقارن بالعمر اللي بيقوله.';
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
          ? 'أقدم شهادة مسجلة للدومين ده في سجلات الشهادات العامة.'
          : 'أقدم شهادة في آخر 100، والدومين أقدم من كده بالتأكيد.',
        evidence: ev(LABEL.ct, 'Cert Spotter', ct.sourceUrl, 2, today()),
      };
      if (!d.age) {
        const days = daysBetween(new Date(ct.firstIssued), new Date());
        d.age = { days, years: yearsFromDays(days), since: fmtDate(ct.firstIssued), atLeast: !complete };
        d.ageBasis = 'ct';
      }
    } else {
      d.ct = { status: 'unavailable', reason: 'مفيش سجل شهادة اتلقى للدومين ده' };
    }
    const claimed = report.identity.claimedSinceIso ? new Date(report.identity.claimedSinceIso) : null;
    if (d.age && d.ageBasis === 'rdap' && claimed && !isNaN(claimed.getTime())) {
      const claimedYears = yearsFromDays(daysBetween(claimed, new Date()));
      d.claimed = { since: fmtDate(claimed), years: claimedYears, source: report.identity.claimedSince.evidence };
      if (claimedYears > 3 && d.age.years + 1 < claimedYears) {
        d.mismatch = {
          flag: true,
          text: `النطاق عمره ${d.age.years} سنة، لكن الجهة تقدّم نفسها كقائمة منذ ${claimedYears} سنة (${d.claimed.since}). فرق يستحق السؤال قبل الدفع.`,
        };
      } else {
        d.mismatch = { flag: false, text: 'عمر الدومين مش بيناقض العمر اللي بيقوله' };
      }
    }
    report.domain = d;
  } else {
    report.domain = { domain: null, status: 'unavailable', reason: 'مفيش موقع معروف للكيان ده، فمفيش دومين يتحلل.' };
    gaps.push('مفيش موقع معروف، فمش الدومين ولا الشهادات اتحللوا.');
  }

  /* the post-resolution pass: the two archive sources run for the domain the entity resolved to,
     on the requests held for them at the start. One call each. If there is no domain, the two
     requests go back to the pool immediately rather than being spent on nothing. */
  let __lateDomainConn = null;
  let __domainBasis = null;
  if (domain) {
    /* the basis, from the data rather than from a query label: if the domain is the one the
       reader typed, it is theirs; if the name matcher found it, it is a guess; otherwise a public
       source declares it. classifyQuery answers the Arabic word for a domain, so comparing the
       query to the resolved host is the reliable test. */
    const __qAsDomain = /^[^\s]+\.[a-z]{2,}(\.[a-z]{2,})?$/i.test(String(query || '').trim())
      ? String(query).trim().toLowerCase().replace(/^www\./, '') : null;
    __domainBasis = (__qAsDomain && __qAsDomain === String(domain).toLowerCase())
      ? 'typed'
      : (discovered ? 'guessed' : 'declared');
  }
  if (__domainPassReservation) {
    if (!domain) {
      releaseReservation(__domainPassReservation);
    } else {
      try {
        __lateDomainConn = await runConnectors(query, { domain, only: ['wayback', 'urlscan'], reserved: __domainPassReservation, oneCall: true }, env).catch(() => []);
      } finally {
        /* what the pass did not spend goes back here, on every path: the two requests are held for
           two sources, and a pass that spent one and then failed used to keep the other for the
           rest of the report, where it read as budget that nobody could spend */
        releaseReservation(__domainPassReservation);
      }
    }
  }

  __mark('domain');

  /* 5. the site itself */
  /* The connectors do not need the entity's own site, and the site fetch is the
     slowest single step of a cold run. They are started here and awaited in the
     core stage below, so a slow site and a slow public source overlap instead of
     adding up. Each connector keeps its own hard timeout; one that misses it
     prints as "did not answer" and the report carries on without it. */
  const __earlyDom = (report.domain && report.domain.name) || (/\.[a-z]{2,}$/i.test(query) ? query : null);
  const __earlyCtx = (async () => {
    let ip = null;
    let asn = null;
    if (__earlyDom) {
      try {
        const r = await timed('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(__earlyDom) + '&type=A', { headers: { accept: 'application/dns-json' } }, 2500);
        if (r.ok) { const d = await r.json(); ip = ((d.Answer || []).find((a) => a.type === 1) || {}).data || null; }
      } catch (e) { ip = null; }
      if (ip) {
        try {
          const r2 = await timed('https://stat.ripe.net/data/prefix-overview/data.json?resource=' + encodeURIComponent(ip), { headers: { accept: 'application/json' } }, 2500);
          if (r2.ok) { const d2 = await r2.json(); const a = (d2.data && d2.data.asns && d2.data.asns[0]) || null; asn = a ? String(a.asn) : null; }
        } catch (e) { asn = null; }
      }
    }
    return {
      domain: __earlyDom,
      ip,
      asn,
      address: (report.entity && report.entity.address) || null,
      products: [],
      cves: [],
      lat: report.entity && report.entity.lat,
      lon: report.entity && report.entity.lon,
      only: options.connectors || null,
    };
  })();
  /* skipExtras only means the extra-sources pass is skipped; the connectors always
     run, which is why this does not test it */
  const __earlyConn = __earlyCtx.then((c) => runConnectors(query, c, env).catch(() => []));
  /* the lookalike check needs the domain and nothing else, and it is a batch of DNS
     lookups: it starts here too rather than waiting for the site to finish */
  const __earlyImp = (async () => {
    const d = (report.domain && report.domain.domain) || __earlyDom;
    if (!d) return null;
    return impersonationCheck(String(d).replace(/^https?:\/\//, '').replace(/\/.*$/, '')).catch(() => ({ status: 'failed', reason: 'فحص النطاقات المشابهة ماتشغّلش', checked: [], live: [] }));
  })();
  const site = { live: null, url: website, fetchedAt: new Date().toISOString(), title: null, https: null, parked: false, images: [], socials: [], pages: [] };
  if (website && !minimal) {
    let home =
      discovered && discovered.url === website
        ? { ok: true, status: discovered.status || 200, finalUrl: discovered.finalUrl || website, html: discovered.html }
        : await fetchPage(website, undefined, floorHandle());
    if (!home.ok && !discovered) {
      try {
        const u = new URL(website);
        if (u.pathname !== '/' && u.pathname !== '') {
          const rootUrl = u.origin + '/';
          const rootRes = await fetchPage(rootUrl, 3000);
          if (rootRes.ok && rootRes.html) {
            home = rootRes;
            site.rootFallback = rootUrl;
            gaps.push('الصفحة اللي في بيانات الخرائط مش شغالة، فاتعرض جذر الموقع بدالها: ' + rootUrl);
          }
        }
      } catch (e) {}
    }
    __mark('sitehome');
    site.pages.push({ url: website, status: home.status || null });
    if (home.error || !home.html) {
      site.live = false;
      site.error = home.error || 'معرفناش نحمّل الصفحة';
      gaps.push('الموقع المنشور ماردش وقت الفحص؛ ممكن يكون واقع أو الدومين مش موصول.');
    } else {
      /* a budget answer is this worker declining to ask, never the site answering */
      if (budgetAnswer(home)) {
        site.live = null;
        site.status = null;
        site.blocked = null;
        site.error = 'متسألش: التقرير وصل لسقف طلباته قبل ما يتفحص الموقع ده';
        gaps.push('الموقع المنشور ماتفحصش: التقرير وصل لسقف طلباته الأول. ودي مش نتيجة عن الموقع.');
      }
      const BLOCKED = new Set([401, 403, 406, 429, 503]);
      site.status = home.status;
      site.live = home.status < 400;
      site.blocked = BLOCKED.has(home.status);
      if (site.blocked) {
        gaps.push('الموقع بيمنع الفحص الآلي (HTTP ' + home.status + ')، الموقع موجود بس محتواه مش مقروء لينا.');
      } else if (home.status >= 400) {
        gaps.push('الصفحة المنشورة بترجّع HTTP ' + home.status + '. يعني ممكن يكون اللينك قديم أو الصفحة اتشالت.');
      }
      /* one trimmed copy of the page is reused by every extractor: the same regexes
         over the full document several times is what pushes the worker past its CPU
         budget on the free plan. */
      const hHtml = home.html && home.html.length > 90000 ? home.html.slice(0, 90000) : home.html;
      site.finalUrl = home.finalUrl;
      site.https = home.finalUrl.startsWith('https://');
      site.title = titleOf(hHtml);
      /* a bot-challenge page is not the entity's title: showing "Just a moment..."
         would look like the entity is called that */
      if (site.title && /^(just a moment|attention required|access denied|checking your browser|one more step)/i.test(String(site.title).trim())) {
        gaps.push('الموقع رد بفحص بوت بدل صفحته، فالعنوان والمحتوى ماتقروش.');
        site.title = null;
      }
      site.server = home.headers && home.headers.get ? home.headers.get('server') : null;
      const bodyLower = (site.title + ' ' + stripTags(hHtml).slice(0, 4000)).toLowerCase();
      site.parked = PARKED_HINTS.some((h) => bodyLower.includes(h));
      if (site.parked) gaps.push('الموقع شكله دومين متوقف للبيع، مش موقع شركة شغال.');
      if (!site.https) gaps.push('الموقع مش شغال على HTTPS، أو بيحوّل لـHTTP.');
      /* a multi-megabyte home page cannot afford every extractor inside the free
         tier's CPU budget: contacts, title and socials still run, the heavier
         passes are skipped and the gap says so */
      const bigPage = Boolean(home.html && home.html.length > 250000);
      if (bigPage) gaps.push('الصفحة الرئيسية للموقع كبيرة جداً، فعدّينا مراحل الأشخاص واللي بيقدمه والأسعار.');
      site.images = bigPage ? [] : extractImages(hHtml, home.finalUrl, 6);
      site.socials = extractSocials(hHtml, home.finalUrl, 'الموقع الرسمي: ' + hostOf(home.finalUrl));
      /* a very large home page already costs most of the CPU budget: read only it */
      const skipSubpages = Boolean(home.html && home.html.length > 300000);
      if (skipSubpages) gaps.push('الصفحة الرئيسية للموقع كبيرة جداً، فقريناها لوحدها وعدّينا صفحاتها الفرعية.');
      /* a site that just refused the home page will refuse its subpages too: asking
         again costs seconds and returns nothing, so the report says so and moves on */
      /* one subpage, not two: every extra page is a subrequest out of a budget of 45, and
     the contact and about pages are what carry the facts a report needs */
      const subpages = (skipSubpages || site.blocked) ? [] : internalLinks(hHtml, home.finalUrl, 1);
      const pageData = [];
      /* the subpages are read together, not one after another: two sequential
         fetches at nine seconds each is most of a cold run on a slow site */
      __mark('sitebefore');
      const subResults = await Promise.allSettled(subpages.map((p) => fetchPage(p, 2500)));
      __mark('sitesubs');
      for (const s of subResults) {
        const r = s.status === 'fulfilled' ? s.value : null;
        if (!r) continue;
        const urlOf = r.finalUrl || null;
        if (urlOf) site.pages.push({ url: urlOf, status: r.status || null });
        if (r.ok && r.html) pageData.push({ url: urlOf, html: r.html });
      }
      site.subpages = pageData.map((p) => p.url);

      const contactEmails = [];
      const contactPhones = [];
      const seenContacts = new Set();
      extractContacts(hHtml, home.finalUrl, contactEmails, contactPhones, seenContacts);

      const people = [];
      const seenPeople = new Set();
      for (const p of pageData) extractContacts(p.html, p.url, contactEmails, contactPhones, seenContacts);

      if (!contactEmails.length && !contactPhones.length && !site.blocked) {
        try {
          const origin = new URL(home.finalUrl).origin;
          for (const path of ['/contact']) {
            const r = await fetchPage(origin + path, 5000);
            if (r.ok && r.html) {
              extractContacts(r.html, r.finalUrl, contactEmails, contactPhones, seenContacts);
              if (contactEmails.length || contactPhones.length) break;
            }
          }
        } catch (e) {}
      }
      report.contactsRaw = { emails: contactEmails, phones: contactPhones };

      for (const p of (bigPage ? [] : [{ url: home.finalUrl, html: hHtml }, ...pageData])) {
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
      for (const p of (bigPage ? [] : [{ url: home.finalUrl, html: hHtml }, ...pageData])) {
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
      for (const p of (bigPage ? [] : [{ url: home.finalUrl, html: hHtml }, ...pageData])) {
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
  if (websiteTrimmed) {
    gaps.push('سجل الخريطة للكيان ده بيشاور على صفحة واحدة (' + websiteTrimmed.from + ')، فصف الموقع بيعرض جذر الموقع بداله. والصفحة دي ممكن تكون لبلد تانية.');
  }
  report.site = site;
  __mark('site');

  /* What the typed domain is to the entity, said in one line: the same site, a site the company
     owns but does not declare as home, a domain that does not name the company, a redirect, or
     "cannot tell". The typed domain stays the subject either way; the declared site is carried
     beside it, never instead of it. */
  let __domainPin = null;
  if (__typedDomain) {
    __domainPin = domainRelation(
      __typedDomain,
      __declaredHost,
      site && site.finalUrl,
      ((report.entity && (report.entity.nameEn || report.entity.name)) || '') + ' ' + ((report.entity && report.entity.name) || ''),
      (site && site.title) || null,
    );
    __domainPin.typed = __typedDomain;
    __domainPin.declared = __declaredHost || null;
    if (__domainPin.line) {
      report.domain.pin = { status: 'computed', value: __typedDomain, reason: __domainPin.line };
    }
    if (__declaredHost && registrableDomain(__declaredHost) !== registrableDomain(__typedDomain)) {
      report.identity.declaredSite = found(__declaredSite, ev('منشور في بيانات الخرائط أو Wikidata', 'مصدر عام', report.entity.osmUrl || (report.wikidata && report.wikidata.url) || null, 3, null));
    }
  }

  // when the user typed a domain and the map data has no match, use the site own title as the name
  if (!osmMatch && site.title) {
    const cleaned = shortCredibleName(site.title, query);
    const junkTitle = /just a moment|attention required|access denied|checking your browser|are you a robot|cloudflare|ddos|please wait/i.test(cleaned || '');
    if (site.blocked || junkTitle) {
      /* a challenge or block page title is not the entity name */
    } else if (cleaned && cleaned.length >= 3 && !/^(home|welcome|index)$/i.test(cleaned)) {
      report.entity.name = cleaned;
      report.entity.nameSource = 'عنوان الموقع الرسمي';
    }
  }

  /* a domain query shows both names: the Latin brand a bank knows and the name
     the registry carries, in one title */
  try {
    const e = report.entity || {};
    const domQ = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(query);
    const brand = domQ ? query.replace(/^www\./i, '').split('.')[0] : null;
    const latin = e.nameEn || (brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : null);
    if (e.name && /[\u0600-\u06FF]/.test(e.name) && latin && !/[\u0600-\u06FF]/.test(latin)) {
      e.displayName = latin + ' · ' + e.name;
    } else if (e.name) {
      e.displayName = e.name;
    }
  } catch (err) { /* the title falls back to the name */ }
  try {
    if (report.entity && report.entity.name && query) {
      const domQ2 = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(query);
      const term = domQ2 ? query.replace(/^www\./i, '').split('.')[0] : query;
      /* a registry name often carries extra words: score against the best token
         of the name as well as the whole of it, and print which one won */
      const full = nameMatch(term, report.entity.name);
      const toks = String(report.entity.name).split(/\s+/).filter((t) => t.length >= 2);
      let bestTok = null;
      for (const t of toks) {
        const m = nameMatch(term, t);
        if (!bestTok || m.score > bestTok.score) { bestTok = m; bestTok.token = t; }
      }
      report.nameCheck = (bestTok && bestTok.score > full.score) ? bestTok : full;
      report.nameCheck.term = term;
      report.nameCheck.basis = (bestTok && bestTok.score > full.score) ? 'أفضل رمز مطابق في اسم السجل' : 'اسم السجل كله';
    }
  } catch (err) { /* the check is a printed extra, never a blocker */ }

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
  ((report.wikidata && report.wikidata.socials) || []).forEach((s) => {
    if (city && s.evidence) s.evidence.label = 'هاندل Wikidata للكيان العالمي، مش متأكد إنه ' + city + ' profile';
    addSocial(s);
  });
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
          licence: info.licence || 'الرخصة مش مذكورة',
          author: info.author,
          evidence: ev(LABEL.commons, 'Wikimedia Commons', info.page || tags.image, 3, today()),
        });
      }
    } else {
      addPhoto({
        url: normalizeWebsite(tags.image),
        page: report.entity.osmUrl,
        licence: 'حقوق الصورة لصاحبها (المصدر: بيانات الخرائط)',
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
        licence: info.licence || 'الرخصة مش مذكورة',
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
  if (minimal) report.reputation = { news: [], reviews: { status: 'unavailable', reason: 'البريد والتليفون مابيتدوروش في الأخبار' } };
  const news = minimal ? { items: [] } : await newsSearch(`"${newsTerm}"${city ? ' ' + city : ''}`);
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
        'مفيش واجهة مجانية للتقييمات المنشورة (Google وTripAdvisor وTrustpilot مدفوعة أو بتمنع القراءة الآلية)، فعمرنا ما بنخترع تقييم.',
    },
  };
  if (!minimal && !report.reputation.news.length) {
    gaps.push('مفيش أخبار منشورة قريب بالاسم ده وفي المدينة دي.');
  }
  /* how much independent evidence stands behind the عنصر منشورs */
  report.evidence = evidenceSummary(relevantNews);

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
  if (!report.branches.length) gaps.push('مفيش فروع تانية بنفس الاسم في بيانات الخرائط.');

  /* 10. confidence */
  let score = 0;
  const reasons = [];
  if (osmMatch) {
    score += 40;
    reasons.push('اتلقى في OpenStreetMap بدرجة تطابق ' + report.entity.matchScore);
  }
  if (website) {
    score += 20;
    reasons.push('الموقع الرسمي المعلن: ' + hostOf(website));
  }
  if (report.domain && report.domain.rdap && report.domain.rdap.registered) {
    score += 15;
    reasons.push('سجل الدومين متاح من السجل');
  }
  if (report.socials.length) {
    score += 10;
    reasons.push(report.socials.length + ' حساب عام بدليل');
  }
  if (site.live) {
    score += 10;
    reasons.push('الموقع بيرد دلوقتي');
  }
  if (report.reputation.news.length) score += 5;
  score = Math.min(100, score);

  /* The score above measures how well the record is supported. It says nothing about
     whether the record is the thing that was asked for, and printing "high" over a
     record that is not the query is a claim about correctness the page cannot make.
     So the score is capped by how closely the resolved name matches the query, and the
     mismatch is stated in words rather than left to a colour. */
  report.confidence = capConfidenceByEntity({
    score,
    reasons,
    /* the number is only honest if its arithmetic travels with it */
    method: 'مجموع أوزان ثابتة، مش احتمال: سجل الخريطة 40، الموقع الرسمي المعلن 20، سجل الدومين 15، الحسابات العامة 10، الموقع بيرد دلوقتي 10، الأخبار المنشورة 5. المصدر اللي ماتشغّلش مابيضيفش حاجة وعمره مايتحسب في صالحك.',
    weights: [
      { id: 'map', label: 'سجل الخريطة', weight: 40, earned: osmMatch ? 40 : 0 },
      { id: 'site', label: 'الموقع المعلن', weight: 20,
        /* the weight is "the entity declares a site", not "a site exists": a domain the reader
           typed is not the company declaring anything, and counting it would hand every typed
           domain 20 points for free */
        earned: (__declaredSite && !(__domainPin && __domainPin.relation === 'other')) ? 20 : 0,
        /* the weight is only evidence for the match when the site is the company's: a typed domain
           whose page does not name the company is evidence against it, not for it */
        note: (__domainPin && __domainPin.relation === 'other')
          ? 'الدومين اللي انت كتبته مش بيسجل اسم الكيان، والصفحة اللي عليه مش دليل معاه'
          : null },
      { id: 'registry', label: 'سجل الدومين', weight: 15, earned: report.domain && report.domain.rdap && report.domain.rdap.registered ? 15 : 0 },
      { id: 'accounts', label: 'حسابات عامة', weight: 10, earned: report.socials.length ? 10 : 0 },
      { id: 'live', label: 'الموقع بيرد', weight: 10, earned: site.live ? 10 : 0 },
      { id: 'news', label: 'أخبار منشورة', weight: 5, earned: report.reputation.news.length ? 5 : 0 },
    ],
  }, (report.entity && report.entity.name) || null, query);

  /* The same arithmetic, read the other way. A reader takes a lower number as a weaker verdict on
     the company, when what it measures is a thinner run: the entity and the LEI do not move while
     the registry answer is held, but the number does, because which sources answered changes. So
     the sentence that already says a source that could not run adds nothing now says how many
     weights were not earned on this run and names them. */
  noteUnearnedWeights(report.confidence);

  /* مصادر عامة إضافية: each one independent, each one sourced, none paid */
  __mark('core');
  /* the domain, its address and its network were resolved before the site fetch, and
     the connectors have been running since then: this only waits for work already
     in flight */
  const cctx = await __earlyCtx;
  /* Optional enrichment runs only if there is budget left for it. The report is required to
     complete: a source that was not reached is a line saying so, never a page that returns
     nothing. Eight subrequests is the reserve kept for the stages after this one. */
  const EXTRAS_RESERVE = 8;
  if (!options.skipExtras && subsLeft() < EXTRAS_RESERVE) {
    report.extraSources = [];
    report.extrasDeferred = true;
    report.budgetSkipped = (report.budgetSkipped || []).concat([{
      stage: 'مصادر عامة إضافية',
      reason: 'التقرير وصل لميزانية مصادره الأول: ' + subsLeft() + ' of ' + SUBS_BUDGET + ' طلب كان فاضل لما المرحلة دي جت، و' + EXTRAS_RESERVE + ' محجوزين للمراحل اللي بعدها',
    }]);
  } else if (!options.skipExtras) {
    const [extrasRes, connRes] = await Promise.all([
      extraSources(report, env).catch(() => []),
      __earlyConn,
    ]);
    report.extraSources = extrasRes;
    report.connectors = connRes;
    try {
      const sh = (connRes || []).find((c) => c.id === 'shodan-idb');
      const prods = ((sh && sh.facts) || []).filter((f) => /cpe|product/.test(String(f.key))).map((f) => String(f.value));
      const cv = [];
      for (const s2 of ((report.securityPosture && report.securityPosture.cves) || []).slice(0, 8)) if (s2 && s2.id) cv.push(s2.id);
      const dep = [];
      if (prods.length) dep.push('cisa-kev');
      if (cv.length) dep.push('epss');
      if (dep.length) {
        const depCtx = { ...cctx, products: prods, cves: cv, only: dep };
        const more = await runConnectors(query, depCtx, env).catch(() => []);
        report.connectors = (report.connectors || []).filter((c) => dep.indexOf(c.id) === -1).concat(more.filter((c) => dep.indexOf(c.id) !== -1));
      }
    } catch (e) {}
  } else {
    report.extraSources = [];
    report.extrasDeferred = true;
    report.connectors = await __earlyConn;
  }
  /* the pass ran before the connector list was assembled, so its two entries replace the
     not-applicable ones the first pass produced */
  if (__lateDomainConn && __lateDomainConn.length) {
    const __lateIds = ['wayback', 'urlscan'];
    report.connectors = (report.connectors || []).filter((c) => __lateIds.indexOf(c.id) === -1)
      .concat(__lateDomainConn.filter((c) => __lateIds.indexOf(c.id) !== -1));
  }
  /* the public archive gets its own section: it answers a question a reader actually asks
     ("how far back does this site go, and is it still being kept?") and no other section
     carried it. Built from the connector result, so a source that was not asked says so. */
  try {
    const __wb = (report.connectors || []).find((c) => c.id === 'wayback') || null;
    const __dom = (report.domain && report.domain.domain) || null;
    /* No section when the source does not apply to this query at all: on a name report the
       connectors run before the website is resolved, so printing "no domain in the question"
       beside a page that shows a domain would be the page contradicting itself. */
    report.archive = (__dom && __wb && __wb.status !== 'not-applicable')
      ? archiveSection(__wb, __dom, __domainBasis)
      : null;
  } catch (e) { report.archive = null; }
  /* the public scans get their own section for the same reason, and their dates carry the size
     of the sample they came from */
  try {
    const __us = (report.connectors || []).find((c) => c.id === 'urlscan') || null;
    const __dom2 = (report.domain && report.domain.domain) || null;
    report.scans = (__dom2 && __us && __us.status !== 'not-applicable')
      ? scansSection(__us, __dom2, __domainBasis)
      : null;
  } catch (e) { report.scans = null; }
  report.contradictions = (report.contradictions || []).concat(connectorContradictions(report.connectors, report));
  async function corporateStage(preCorporate) {
  const _leiItem = (report.registries && report.registries.gleif && (report.registries.gleif.items || [])[0]) || null;
  /* corporate runs before the registry stage, so it cannot see the resolution result yet.
     It applies the same agreement rule itself: if the map record is not the query, the
     registry is asked about the query and nothing else. Without this the two steps search
     different names for the same investigation ("Telekom Shop" and "Deutsche Telekom"),
     which is both a disagreement and a wasted subrequest. */
  const _agreeKey = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').split(/\s+/).filter(Boolean);
  const _qWordsC = _agreeKey(query).filter((t) => t.length > 2);
  const _eWordsC = _agreeKey(report.entity && report.entity.name);
  const _agreesC = _qWordsC.length > 0 && _qWordsC.every((t) => _eWordsC.includes(t));
  const _corpName = _agreesC ? ((report.entity && (report.entity.nameEn || report.entity.name)) || query) : query;
  const _corpAlt = _agreesC ? ((report.meta && report.meta.query) || null) : null;
  if (!report.corporate && preCorporate && preCorporate.status) {
    /* the core read the structure already: reuse it rather than spending the requests again */
    report.corporate = preCorporate;
  } else if (!report.corporate) {
    report.corporate = __corpEarly
      ? await __corpEarly
      : (_leiItem && _leiItem.lei
        ? await corporateRelations(_leiItem.lei, _corpName, Math.max(0, subsLeft() - 6), _corpAlt, opts && opts.country).catch(() => ({ status: 'failed', reason: 'هيكل السجل ماتقراش' }))
        : await corporateRelations(null, _corpName, Math.max(0, subsLeft() - 6), _corpAlt, opts && opts.country).catch(() => ({ status: 'failed', reason: 'بحث الاسم في GLEIF ماردّش' })));
  }
  }
  await corporateStage(enrichSeed && enrichSeed.corporate);
  const _impDomain = (report.domain && report.domain.domain) || (report.identity && report.identity.website && report.identity.website.value) || null;
  if (_impDomain && !report.impersonation) {
    const early = await __earlyImp;
    report.impersonation = early || await impersonationCheck(String(_impDomain).replace(/^https?:\/\//, '').replace(/\/.*$/, '')).catch(() => ({ status: 'failed', reason: 'فحص النطاقات المشابهة ماتشغّلش', checked: [], live: [] }));
  }
  /* what the collected items actually support: each factor is printed with the number it used,
     and copies of one story add nothing because they are not independent */
  try {
    report.evidenceScore = scoreEvidence((report.evidence && report.evidence.groups) || [], {
      today: today(),
      entityDomain: (report.domain && report.domain.domain) || (report.identity && report.identity.website && report.identity.website.value) || null,
    });
  } catch (e) {
    report.evidenceScore = { algorithm: 'evidence-score@1', claimSupport: null, groups: [], note: 'حساب الأدلة ماتشغّلش، فمفيش رقم دعم بيتعرض', error: String(e && e.message ? e.message : e) };
  }
  /* one real series on this page: عنصر منشورs per month. The engine refuses below its
     stated minimum instead of finding an anomaly in three points. */
  try {
    const months = {};
    for (const it of (relevantNews || [])) {
      const d = String((it && it.date) || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(d)) months[d] = (months[d] || 0) + 1;
    }
    const keys = Object.keys(months).sort();
    const series = keys.map((k) => months[k]);
    report.anomaly = {
      series: { label: 'العناصر المنشورة في الشهر', points: series.length, values: series, months: keys },
      result: anomalyReport(series, { threshold: 3.5, minSegment: 3 }),
    };
  } catch (e) {
    report.anomaly = { error: String(e && e.message ? e.message : e), note: 'محرك الشذوذ ماتشغّلش، فمفيش درجة بتتعرض' };
  }
  /* the timeline orders what carries a date and measures the gaps. Two events close together
     are reported as close together, with the window printed, and the page states that no cause
     is inferred from it. */
  try {
    const tEvents = [];
    const g0 = report.registries && report.registries.gleif && (report.registries.gleif.items || [])[0];
    if (g0 && g0.initialRegistration) tEvents.push({ label: 'أول تسجيل في السجل', date: g0.initialRegistration });
    if (report.domain && report.domain.age && report.domain.age.since) tEvents.push({ label: 'أول رؤية للدومين', date: report.domain.age.since });
    for (const it of (relevantNews || []).slice(0, 12)) if (it && it.date) tEvents.push({ label: String(it.title || 'عنصر منشور').slice(0, 70), date: it.date });
    report.timeline = temporalReport(tEvents, { windowDays: 30 });
  } catch (e) {
    report.timeline = { error: String(e && e.message ? e.message : e), note: 'الخط الزمني ماتشغّلش، فمفيش حاجة اترتبت' };
  }
  /* wording similarity between what was asked and what the report shows. Kept beside the
     resolution rows but labelled as a different question: it compares words, and words are not
     identity. No embeddings and no model, because a model is either a bundle we do not need or
     an endpoint we do not pay for. */
  try {
    const shownName = (report.entity && (report.entity.nameEn || report.entity.name)) || null;
    if (mapTerm && shownName) {
      const sim = similarityReport(mapTerm, shownName);
      const guard = identityGuard({
        registryMatch: { exact: Boolean(report.entity && report.entity.resolution && report.entity.resolution.status === 'resolved') },
      }, sim);
      report.similarity = {
        query: mapTerm,
        compared: shownName,
        basis: 'كلمات: تشابه جيبي للرموز، وتقاطع جاكارد، والاحتواء. مفيش تضمينات، ومفيش نموذج، ومفيش تكلفة.',
        cannot: 'مابيفرقش بين ترجمة وشركة مختلفة، ومابيشوفش المعنى المكتوب بكلمات تانية',
        ...sim,
        identity: guard,
      };
    } else {
      report.similarity = { algorithm: 'similarity@1', best: null, note: 'مفيش زوج أسماء يتقارن في السؤال ده، فمفيش رقم تشابه بيتعرض' };
    }
  } catch (e) {
    report.similarity = { error: String(e && e.message ? e.message : e), note: 'محرك التشابه ماتشغّلش، فمفيش درجة بتتعرض' };
  }
  /* what each item added, in order, and the ones that added nothing are listed as such */
  try {
    const scoredGroups = (report.evidenceScore && report.evidenceScore.groups) || [];
    report.informationGain = sequentialGain(scoredGroups.map((g) => ({ origin: g.origin, support: g.support })));
  } catch (e) {
    report.informationGain = { algorithm: 'information-gain@1', rows: [], note: 'حساب فايدة المعلومة ماتشغّلش، فمفيش كلام عن اللي كل عنصر ضافه', error: String(e && e.message ? e.message : e) };
  }
  report.graph = buildGraph(report);
  /* the computational layer: contracts for the records, and the graph engines over the
     investigation graph. everything here is computed per request; there is no durable store
     on this account, so nothing survives between visits and the page says so. */
  try {
    const gnodes = (report.graph && report.graph.nodes) || [];
    const gedges = (report.graph && report.graph.edges) || [];
    report.computation = {
      contracts: {
        entity: makeEntity({ id: 'entity', name: (report.entity && report.entity.name) || null, kind: (report.entity && report.entity.type) || null,
          jurisdiction: (report.entity && report.entity.country) || null,
          provenance: prov((report.entity && report.entity.osmUrl) ? 'OpenStreetMap' : 'no source', (report.entity && report.entity.osmUrl) || null, today()) }),
        evidence: (report.evidence && report.evidence.groups || []).slice(0, 5).map((g, i) => makeEvidence({
          id: 'evidence:' + i, claim: 'a عنصر منشور', value: g.origin, origin: g.origin,
          independent: (g.count || 1) === 1, group: g.count || 1, source: g.origin, url: g.originUrl, date: g.originDate || today() })),
      },
      graph: graphMetrics(gnodes.map((n) => n.id), gedges.map((e) => ({ from: e.from, to: e.to, directed: false }))),
      persistence: 'مفيش: الحساب ده بلا قاعدة بيانات، فكل رقم هنا بيتحسب للطلب ده ومابيتحفظش بين الزيارات',
    };
    const problems = [];
    problems.push(...validateContract(report.computation.contracts.entity));
    report.computation.contractProblems = problems;
  } catch (e) {
    report.computation = { error: String(e && e.message ? e.message : e), note: 'طبقة الحساب ماتشغّلتش على التقرير ده، ومفيش رقم بيتعرض لها' };
  }
  try { report.securityPosture = await versionPosture(report, env); } catch (e) { report.securityPosture = null; }
  /* how much of the world التقرير ده actually touched, in one line */
  try {
    const conns = report.connectors || [];
    const extras = report.extraSources || [];
    const asked = conns.length + extras.length;
    const answered = conns.filter((c) => c.status === 'answered' || c.status === 'answered-empty').length
      + extras.filter((x) => x.status === 'found' || x.status === 'none').length;
    const skipped = conns.filter((c) => ['needs-key', 'no-open-api', 'not-applicable', 'not-run'].indexOf(c.status) !== -1).length
      + extras.filter((x) => x.status === 'unavailable').length;
    const failed = conns.filter((c) => ['refused', 'timed-out', 'rate-limited'].indexOf(c.status) !== -1).length
      + extras.filter((x) => x.status === 'failed').length;
    report.coverage = {
      asked,
      answered,
      skipped,
      failed,
      line: 'asked ' + asked + ' مصدر عام: ' + answered + ' answered, ' + skipped
        + ' اتخطّوا (مفتاح مش معانا، أو مفيش واجهة مفتوحة، أو مش منطبقين على السؤال ده)، '
        + failed + ' رفضوا أو الوقت خلص. قايمة المصادر تحت بتسمّي كل واحد فيهم.',
    };
  } catch (e) { report.coverage = null; }

  /* map gate: a pin needs a source that names this entity at that address */
  if (typeof report.entity.lat === 'number' && typeof report.entity.lon === 'number') {
    const mtags = report.entity.osmTags || {};
    const osmName = report.entity.osmName || mtags['name:en'] || mtags.name || mtags['name:ar'] || null;
    const a = tokens(osmName || '');
    const b = tokens((report.entity.name || '') + ' ' + (report.entity.nameEn || ''));
    const overlap = a.filter((w) => b.indexOf(w) !== -1).length;
    const allowed = !!(report.entity.osmUrl && osmName && overlap > 0);
    report.map = {
      lat: report.entity.lat,
      lon: report.entity.lon,
      allowed,
      name: osmName,
      address: (report.identity.address && report.identity.address.value) || report.entity.address || null,
      source: 'OpenStreetMap',
      url: report.entity.osmUrl || null,
      website: mtags.website || mtags['contact:website'] || null,
      reason: allowed
        ? 'مصدر بيذكر الكيان ده على العنوان ده'
        : 'الإحداثيات دي جاية من بحث بالاسم بس: مفيش مصدر بيذكر الكيان ده على العنوان ده، فمفيش حاجة مثبتة على الخريطة',
    };
  }

  /* 10b. query-type extras, public name search, platform links */
  report.queryType = qtype;
  const linkTerm = qtype === 'name' ? report.entity.name || query : query;
  report.searchLinks = platformLinks(linkTerm);

  if (qtype === 'name') {
    const [bsky, gh] = await Promise.all([blueskyActors(query), githubUsers(query)]);
    report.nameMatches = {
      bluesky: (bsky.items || []).map((a) => ({
        handle: a.handle,
        displayName: a.displayName,
        description: a.description,
        url: a.url,
        evidence: ev('تطابق اسم على منصة عامة (الهوية مش متثبتة)', 'Bluesky API', bsky.sourceUrl, 1, today()),
      })),
      github: (gh.items || []).map((u) => ({
        login: u.login,
        type: u.type,
        url: u.url,
        evidence: ev('تطابق اسم على منصة عامة (الهوية مش متثبتة)', 'GitHub API', gh.sourceUrl, 1, today()),
      })),
      note: 'الحسابات دي بتطابق الاسم بس؛ إحنا مش بنأكد إنها الكيان وعمرنا ما بنعرض بيانات أشخاص.',
    };
  }

  if (qtype === 'email') {
    const mx = await doh(emailDomain, 'MX');
    const a = await doh(emailDomain, 'A');
    report.emailInfo = {
      address: query,
      domain: emailDomain,
      mx: mx.answers.length
        ? found(mx.answers.join(' · '), ev('سجل البريد (DNS MX)', 'Cloudflare DNS', mx.sourceUrl, 2, today()))
        : unavailable('مفيش سجل MX للدومين ده، يعني مابيستقبلش بريد'),
      a: a.answers.length ? found(a.answers.join(' · '), ev('سجل العنوان (DNS A)', 'Cloudflare DNS', a.sourceUrl, 2, today())) : unavailable('مفيش سجل A للدومين ده'),
      /* a Gravatar is a public profile image keyed by the md5 of the address. its
         existence says one thing only: someone registered that address with Gravatar.
         It does not confirm the address is live, and it does not name an owner. */
      avatar: await (async () => {
        const hash = md5Hex(query.trim().toLowerCase());
        const url = 'https://www.gravatar.com/avatar/' + hash + '?d=404';
        try {
          const r = await timed(url, { headers: { 'user-agent': CLIENT_UA, accept: 'image/*' } }, 4000);
          if (r.status === 200) return found('فيه صورة Gravatar للعنوان ده', ev('صورة بروفايل Gravatar', 'Gravatar', url, 1, today()));
          if (r.status === 404) return unavailable('مفيش صورة Gravatar للعنوان ده');
          return unavailable('Gravatar رد HTTP ' + r.status + '، فمفيش حاجة اتقرت');
        } catch (e) { return unavailable('Gravatar ماردّش في 4 ثواني'); }
      })(),
      note: 'مش نقدر نأكد إن العنوان موجود ولا مين صاحبه: ده محتاج رسالة تتبعت أو خدمة مدفوعة. إحنا بنعرض بس اللي الدومين بيقوله عن نفسه، وصورة Gravatar معناها بس إن حد سجّل العنوان هناك.',
    };
  }

  if (qtype === 'phone') {
    const codes = { '20': 'Egypt', '966': 'السعودية', '971': 'الإمارات', '965': 'Kuwait', '974': 'Qatar', '973': 'Bahrain', '968': 'Oman', '962': 'Jordan', '961': 'Lebanon', '212': 'Morocco', '216': 'Tunisia', '213': 'Algeria', '1': 'USA/Canada', '44': 'بريطانيا', '90': 'Turkey' };
    let code = null;
    for (const k of Object.keys(codes).sort((x, y) => y.length - x.length)) {
      if (phoneDigits.startsWith(k)) { code = k; break; }
    }
    let e164 = '+' + phoneDigits;
    let countryName = code ? codes[code] : null;
    if (/^0\d{10}$/.test(phoneDigits)) {
      e164 = '+20' + phoneDigits.slice(1);
      countryName = 'Egypt';
    }
    report.phoneInfo = {
      input: query,
      e164,
      country: countryName,
      whatsapp: 'https://wa.me/' + phoneDigits.replace(/^0/, '20'),
      note: 'مفيش واجهة عامة مجانية بتقول مين صاحب الرقم. إحنا بنعرض الصيغة والبلد ولينك واتساب، وعمرنا ما بنخمّن صاحبه.',
    };
  }

  let provider;
  if (qtype === 'phone') {
    const digits = String(phoneDigits || '');
    const local = digits.startsWith('20') ? '0' + digits.slice(2) : digits;
    const variants = [...new Set([digits, local, '+' + digits, local.replace(/^0/, '20')])].filter(Boolean);
    provider = { status: 'unavailable', items: [] };
    for (const v of variants) {
      for (const q of [v, `"${v}"`]) {
        const r = await webSearch(q, env);
        if (r.status === 'ok' && r.items.length) {
          provider = r;
          break;
        }
        provider = r.status === 'ok' ? r : provider;
      }
      if (provider.items && provider.items.length) break;
    }
  } else if (qtype === 'email') {
    provider = await webSearch(`"${query}"`, env);
  } else {
    provider = await webSearch(`${report.entity.name || query}${city ? ' ' + city : ''}`, env);
  }

  /* contact details published in search snippets, plus one extra query for them */
  const contactEmails = (report.contactsRaw && report.contactsRaw.emails) || [];
  const contactPhones = (report.contactsRaw && report.contactsRaw.phones) || [];
  const seenContacts = new Set();
  for (const c of contactEmails) seenContacts.add('email:' + c.value.toLowerCase());
  for (const c of contactPhones) seenContacts.add('phone:' + c.value.toLowerCase());

  /* attribution rule: a phone or email is kept only when its page is the entity own
     site, or when that page itself names the entity next to the contact. a number on
     an unrelated third-party page is dropped, never shown with a caveat. */
  const entityNameTokens = new Set(
    [...tokens(report.entity.name || ''), ...tokens(report.entity.nameEn || ''), ...tokens(report.entity.nameAr || ''), ...tokens(query)]
      .filter((w) => w && w.length >= 3)
  );
  const namesEntity = (text) => {
    for (const w of new Set(tokens(String(text || '')))) if (entityNameTokens.has(w)) return true;
    return false;
  };
  /* third-party pages are not read for contacts at all: a snippet cannot prove that a
     number belongs to this entity, and a number on someone else's page is not evidence
     about this one. contacts come from the entity own site only. */
  const addContacts = () => {};
  if (qtype !== 'phone' && qtype !== 'email') {
    for (const r of provider.items || []) {
      addContacts((r.title || '') + ' ' + (r.snippet || ''), r.url);
    }
  }
  /* no extra contact queries and no third-party page reads: contacts come from the
     entity own site only, so there is nothing to fetch here. this keeps the worker
     inside its CPU budget. */
  const officialHost = report.site && report.site.finalUrl ? hostOf(report.site.finalUrl) : null;
  const isOwnSite = (c) => !!(officialHost && c.source && hostOf(c.source) === officialHost);
  const attributable = (c) => isOwnSite(c);
  const contactEvidence = (c) => {
    const how = c.via === 'tel-link' ? 'لينك tel على الموقع الرسمي'
      : c.via === 'context' ? 'مذكور كجهة اتصال على الموقع الرسمي'
      : 'منشور على الموقع الرسمي';
    return ev(how, hostOf(c.source) || 'source', c.source, 2, c.date);
  };

  report.contacts = {
    emails: contactEmails.filter(attributable).slice(0, 5).map((c) => ({ value: c.value, evidence: contactEvidence(c), via: c.via || 'text', context: c.context || null })),
    phones: contactPhones.filter(attributable).slice(0, 5).map((c) => ({ value: c.value, evidence: contactEvidence(c), via: c.via || 'text', context: c.context || null })),
    dropped: contactEmails.concat(contactPhones).filter((c) => !attributable(c)).length,
    note: 'جهات الاتصال بتيجي من موقع الكيان نفسه بس. أي رقم أو عنوان بيتلاقى في صفحة طرف تالت بيتشال، لأن الصفحة دي مش بتثبت إنه بتاع الكيان. ومفيش جهة اتصال بتتستنتج من اسم أو نمط.',
  };
  const webTokens = new Set([
    ...tokens(report.entity.name || ''),
    ...tokens(report.entity.nameEn || ''),
    ...tokens(report.entity.nameAr || ''),
    ...tokens(query),
  ]);
  const digitsOf = (x) => String(x || '').replace(/\D/g, '');
  const filteredWeb = (provider.items || []).filter((r) => {
    const text = (r.title || '') + ' ' + (r.snippet || '') + ' ' + (r.url || '');
    if (qtype === 'phone') return phoneDigits ? digitsOf(text).includes(phoneDigits) || digitsOf(text).includes(phoneDigits.replace(/^0/, '20')) : true;
    if (qtype === 'email') return text.toLowerCase().includes(String(query).toLowerCase()) || text.toLowerCase().includes(String(query).split('@')[1] || '\u0000');
    const words = new Set(tokens(text));
    for (const w of words) if (webTokens.has(w)) return true;
    return false;
  });
  /* published documents: files the search index already carries for this name.
     filetype constraints only, nothing from leak or dark-web collections. */
  try {
    const docExt = /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|odt|ods|csv)(?:[?#]|$)/i;
    const docs = [];
    const seenDocs = new Set();
    const pushDoc = (r) => {
      if (!r || !docExt.test(r.url || '')) return;
      const u = r.url;
      if (seenDocs.has(u)) return;
      seenDocs.add(u);
      docs.push({ url: u, title: (r.title || u).slice(0, 160), host: hostOf(u), snippet: (r.snippet || '').slice(0, 180), date: r.published_date || null });
    };
    (provider.items || []).forEach(pushDoc);
    const nm = report.entity.name || query;
    if (qtype !== 'phone' && qtype !== 'email' && docs.length < 4) {
      /* one filetype query only: the second one costs a search credit and a parse
         for a handful of extra rows, and it is what pushes a big entity past the
         free tier's CPU budget */
      const fq = '"' + nm + '" (filetype:pdf OR filetype:doc OR filetype:docx OR filetype:xlsx OR filetype:pptx)';
      const r = await webSearch(fq, env);
      (r.items || []).forEach(pushDoc);
    }
    report.documents = {
      found: docs.length,
      shown: Math.min(docs.length, 10),
      items: docs.slice(0, 10).map((d) => ({
        ...d,
        evidence: ev('ملف منشور اتلقى بالبحث العام', d.host, d.url, 1, d.date || today()),
      })),
      note: docs.length
        ? 'ملفات منشورة بتذكر الاسم ده، اتلقت بالبحث العام بفلاتر نوع الملف. مش بالضرورة تكون مستندات الكيان نفسه، فشوف الاستضافة قبل ما تعتمد على واحد. ومفيش أي تسريب أو اختراق أو مجموعة دارك ويب بيتستخدم أو بيتحط.'
        : 'مفيش ملف PDF أو Office أو نص منشور ظهر بالاسم ده في البحث العام. ده معناه إن الفهرس مش شايل واحد، مش إن مفيش ملف موجود.',
    };
  } catch (e) {}

  if (qtype === 'email') {
    report.breach = {
      status: 'unavailable',
      url: 'https://haveibeenpwned.com/account/' + encodeURIComponent(query),
      note: 'فحص التسريبات بيشتغل على Have I Been Pwned نفسها، مش جوه التقرير ده: واجهتهم مدفوعة. اللينك بيفتح نتيجتك الحقيقية هناك. وعمرنا ما بنقول إن عنوان نضيف.',
    };
  }

  report.webSearch = {
    status: provider.status,
    reason: provider.reason || null,
    /* which engines were asked, and what each said: an engine that refused or timed
       out is printed on the report, never left to look like a source that found nothing */
    engines: provider.engines || null,
    ms: provider.ms || null,
    note: provider.note || null,
    items: filteredWeb.map((r) => ({
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      engine: r.engine || null,
      evidence: ev(r.engine ? 'نتيجة من ' + r.engine : 'نتيجة بحث ويب', r.engine || 'مزود البحث', r.url, 1, today()),
    })),
  };

  /* the registry and corporate stages are one function each so a phase can run them
     before the enrichment stages without moving a line of what they compute */
  async function registryStage(searchItems, searchRan, preGleif) {
  /* 10a. structured registries */
  let gleif = { status: 'skipped', items: [] };
  let sanctions = { status: 'skipped', reason: 'مش منطبق على نوع السؤال ده', items: [] };
  if (qtype === 'name' || qtype === 'دومين') {
    /* Resolution before collection. A map record whose name is not the query is not an
       entity: it is a nearby place that scored well. The registry is asked about the query
       itself in that case, and only an exact registry name may then stand as the entity.
       This is the "Deutsche Telekom" case: the map returned a phone shop in Bochum, the
       registry has DEUTSCHE TELEKOM AG, and the two steps used to search different names. */
    const resolveKey = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const qWords = resolveKey(query).split(' ').filter((t) => t.length > 2);
    const eWords = resolveKey(report.entity && report.entity.name).split(' ').filter(Boolean);
    const entityAgrees = qWords.length > 0 && qWords.every((t) => eWords.includes(t));
    const lookupName = entityAgrees ? (report.entity.nameEn || report.entity.name || query) : query;
    const altNames = entityAgrees
      ? [...new Set([report.entity.nameEn, report.entity.name, query, (report.wikidata && report.wikidata.labels && report.wikidata.labels.en) || null].filter(Boolean))].filter((n) => n !== lookupName)
      : [];
    const __subsBefore = subrequestsUsed();
    if (preGleif && preGleif.status) {
      /* the core already asked: the answer travels with the request, so this stage assembles
         the same sections from the same answer and spends nothing on the registry again */
      gleif = preGleif;
      sanctions = sanctionsDeferred();
    } else {
      [gleif, sanctions] = __registryEarly
        ? await __registryEarly
        : await Promise.all([gleifLookup(lookupName, altNames, opts && opts.country), Promise.resolve(sanctionsDeferred())]);
    }
    report.registryBudget = {
      firedAt: __registryStart,
      askedAt: __subsBefore,
      spentOnRegistry: subrequestsUsed() - __subsBefore,
      limit: SUBS_BUDGET,
      answerFromCache: gleif.cached === true,
      answerFetchedAt: (gleif.cache && gleif.cache.fetchedAtLabel) || null,
      reservedForCorporate: __corpReserve,
      note: 'السجل بيتسأل قبل مصادر الإثراء، فمش ممكن يخسر سباق الميزانية'
        + (gleif.cached ? '؛ والتشغيل ده استخدم إجابة محفوظة، فمصرفش طلب على السجل' : ''),
    };
  }
  /* an exact registry name outranks a map record that is not the query: the entity becomes
     the legal entity, the map record is set aside with its reason, and the report says which
     of the two it is showing. */
  if ((qtype === 'name' || qtype === 'دومين') && gleif && gleif.status === 'ok') {
    const resolveKey2 = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
    /* a registry name carries its legal form: "DEUTSCHE TELEKOM AG" is the exact record for
       the query "Deutsche Telekom". the form is dropped before comparing, and only the form
       is allowed to differ, so "Telekom Shop" never becomes an exact match by accident. */
    const LEGAL_FORM = new Set(['ag', 'sa', 'sas', 'sarl', 'gmbh', 'ltd', 'limited', 'inc', 'llc', 'plc', 'bv', 'nv', 'spa', 'srl', 'ooo', 'pjsc', 'jsc', 'co', 'شركة', 'kg', 'ug', 'oy', 'ab', 'as', 'asa', 'pvt', 'pte', 'sdn', 'bhd']);
    const words = (x) => resolveKey2(x).split(' ').filter(Boolean);
    const sameName = (a, b) => {
      const A = words(a), B = words(b);
      const core = (arr) => arr.filter((w) => !LEGAL_FORM.has(w));
      const ca = core(A), cb = core(B);
      if (ca.join(' ') === cb.join(' ')) return true;
      /* the record may add the legal form and nothing else */
      return cb.length > ca.length && ca.every((w) => cb.includes(w)) && cb.every((w) => ca.includes(w) || LEGAL_FORM.has(w));
    };
    const qk = resolveKey2(query);
    /* a domain is compared by its label, not by its hostname: "telekom.com" never equals
       "DEUTSCHE TELEKOM AG", but "telekom" can be an exact record and then the registry, not the
       map record, is the entity. the same rule the name path uses. */
    const labelOf = (v) => String(v || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').replace(/\.(com|net|org|info|biz|de|eg|uk|io|co|ai|app|dev|cloud|tech|shop|store|online|site)$/i, '');
    const exact = (gleif.items || []).find((g) => g.name && (sameName(query, g.name) || sameName(labelOf(query), g.name)));
    const eName = (report.entity && report.entity.name) || null;
    const eWords2 = resolveKey2(eName).split(' ').filter(Boolean);
    const qWords2 = qk.split(' ').filter((t) => t.length > 2);
    const agrees = qWords2.length > 0 && qWords2.every((t) => eWords2.includes(t));
    /* An exact registry record is the legal entity, whether or not the other sources agree with
       it. It used to be promoted only when the record being replaced did NOT carry the query's
       own name, and that made one query return two answers on consecutive runs: "Deutsche
       Telekom" at 60 when a source spelled the name the same way, DEUTSCHE TELEKOM AG at 80 when
       it did not, for the same registry answer. Both looked confident. The rule is unchanged and
       still conservative: an exact name match, the same word rule as everywhere else, a legal
       form may differ and nothing else may. */
    if (exact) {
      /* nothing of the map record survives the swap except its existence in the gap line:
         keeping its type, category, address or coordinates under a registry name would
         describe a shop in Bochum as if it were Deutsche Telekom AG. */
      report.entity = Object.assign({}, report.entity, {
        name: exact.name,
        legalName: exact.name,
        country: exact.country || null,
        city: exact.city || null,
        /* GLEIF publishes the legal form as an ELF code ("6QQB"), not a name. a bare code in
           a field a reader expects to read is the same defect as "0 host": it is recorded as
           a code, labelled as a code, and not presented as a type. */
        type: null,
        legalFormCode: exact.legalForm || null,
        category: 'كيان قانوني (سجل رسمي)',
        address: exact.address || null,
        lat: null,
        lon: null,
        osmUrl: null,
        osmTags: {},
        mapRecordSetAside: eName ? { name: eName, address: (report.entity && report.entity.address) || null, url: (report.entity && report.entity.osmUrl) || null } : null,
        resolution: {
          basis: 'مطابقة الاسم في السجل',
          matchedOn: query,
          replaced: eName,
          source: exact.url,
          lei: exact.lei || null,
          /* two different situations, two different sentences: a record that is a different
             company, and a record that carries the same name without being a legal entity */
          why: agrees
            ? 'السجل عنده سجل مطابق بالاسم ده، فالكيان القانوني هو سجل السجل؛ و"' + (eName || 'none') + '" شايل نفس الاسم بس مش كيان قانوني'
            : 'سجل الخريطة "' + (eName || 'none') + '" مش مطابق للسؤال "' + query + '"؛ والسجل عنده سجل مطابق بالاسم ده',
        },
      });
      gaps.push(agrees
        ? 'اللي ظاهر هو سجل السجل العام "' + exact.name + '" (' + exact.url + ')، وده الكيان القانوني بالاسم ده. والسجل "' + (eName || 'none') + '" من مصادر تانية شايل نفس الاسم، وسايبينه تحت كتفصيل مساند، مش كهوية.'
        : 'سجل الخريطة "' + (eName || 'none') + '" اتحط جانباً لأنه مش الشركة اللي سألت عنها. واللي ظاهر هو سجل السجل العام "' + exact.name + '" (' + exact.url + ').');
      /* the entity changed after the score was summed: the label and the reasons must
         describe the record the page is actually showing, not the one it replaced. the map
         weight is swapped for a registry weight, because the identity now rests on an exact
         registry record rather than on a map match. */
      if (report.confidence) {
        report.confidence.reasons = (report.confidence.reasons || []).filter((r) => !/OpenStreetMap|map record/i.test(String(r)));
        report.confidence.reasons.unshift('السجل عنده سجل مطابق بالاسم ده: ' + exact.name + (exact.lei ? ' (LEI ' + exact.lei + ')' : ''));
        report.confidence.weights = (report.confidence.weights || []).map((w) => (w.id === 'map'
          ? { id: 'registry', label: 'مطابقة الاسم في السجل', weight: 40, earned: 40, note: agrees ? 'سجل السجل هو الكيان القانوني بالاسم ده' : 'سجل الخريطة اتحط جانباً لأنه مش الشركة اللي سألت عنها' }
          : w));
        /* The headline is the sum of the weights printed beside it, recomputed here rather than
           left at the value summed before the swap: a page whose breakdown adds up to 100 while
           the number says 60 invites a reader to check the arithmetic and find a contradiction.
           An exact registry match with every source answering reads 100, and that is the
           strongest evidence the report can carry. The name-match cap is then applied again,
           because that cap is a statement about the record and the query, not about the sources. */
        report.confidence.score = Math.min(100, report.confidence.weights.reduce((n, w) => n + (w.earned || 0), 0));
        report.confidence.baseScore = report.confidence.score;
        capConfidenceByEntity(report.confidence, exact.name, query);
        noteUnearnedWeights(report.confidence);
      }
      capConfidenceByEntity(report.confidence, exact.name, query);

      /* The identity block was filled before this swap, so it still carries the map record
         under the words "Official Name". Two official names for one entity is the same defect
         one layer down. The registry name replaces it, and the map-derived rows are kept but
         labelled as what they are: the record that was set aside, and why. */
      if (report.identity) {
        report.identity.officialName = exact.name;
        const setAsideName = eName || null;
        /* a record that carries the same name is not a wrong company: its website and phone
           still belong to the organisation it describes, so they are not labelled as set aside.
           only a record that is a different company has its fields marked that way. */
        for (const k of (agrees ? [] : ['website', 'phone', 'openingHours', 'address', 'osmUrl'])) {
          const f = report.identity[k];
          if (f && f.evidence && /OpenStreetMap/i.test(String(f.evidence.source || f.evidence.label || ''))) {
            report.identity[k] = Object.assign({}, f, {
              status: 'answered',
              note: 'القيمة دي بتاعة سجل الخريطة "' + (setAsideName || 'مش معروف') + '" اللي اتحط جانباً لأنه مش الشركة اللي سألت عنها؛ ومش قيمة سجل السجل نفسه',
              setAside: true,
            });
          }
        }
        report.identity.mapRecordSetAside = {
          value: (setAsideName || 'none') + (report.entity.mapRecordSetAside && report.entity.mapRecordSetAside.address ? ' — ' + report.entity.mapRecordSetAside.address : ''),
          status: 'answered',
          note: 'سجل الخريطة اللي تحديد الهوية بدله. سايبينه عشان سبب التبديل يبان، مش اتمسح',
          evidence: ev(LABEL.osm, 'OpenStreetMap', (report.entity.mapRecordSetAside && report.entity.mapRecordSetAside.url) || null, 1, null),
        };
      }
    }
  }

  /* Determinism: if the registry was needed and did not settle the question, the map record is
     NOT presented as the company. Otherwise the same query resolves to the map record or to a
     registry record depending on whether GLEIF happened to answer, which is what produced two
     different entities for one query on the live site. The report says the resolution is
     incomplete, names the source, and marks what it shows as secondary. */
  if ((qtype === 'name' || qtype === 'دومين') && !(report.entity && report.entity.resolution)) {
    const key = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
    const qWords = key(query).filter((w) => w.length > 2);
    const eWords = key(report.entity && report.entity.name);
    const agrees = qWords.length > 0 && qWords.every((w) => eWords.includes(w));
    /* the registry result is in scope as `gleif`; report.registries is not built yet here */
    const g = (typeof gleif !== 'undefined' && gleif) || { status: 'unknown' };
    if (!agrees) {
      /* three different facts, three different sentences: the registry answered and holds no
         record, the registry rate-limited the run, or السجل ماردّش at all */
      const took = g.ms ? ' في ' + g.ms + ' مللي ثانية' : '';
      const why = g.status === 'ok'
        ? (g.cached && g.fetchedAt
            ? 'السجل رد في ' + registryFetchedLabel(g.fetchedAt) + ' والتشغيل ده استخدم الإجابة دي تاني؛ ومفيهوش سجل بالاسم ده بالظبط'
            : 'السجل رد' + took + ' ومفيهوش سجل بالاسم ده بالظبط')
        : g.status === 'rate-limited'
          ? 'السجل حدّد الطلبات في التشغيل ده، فماردّش خالص على الاسم ده' + (g.reason ? ': ' + g.reason : '')
          : g.status === 'failed'
            ? 'السجل ماردّش' + (g.reason ? ': ' + g.reason : '') + (g.ms ? ' (استسلم بعد ' + g.ms + ' ms)' : '')
            : g.status === 'skipped'
              ? 'السجل ماتسألش في التشغيل ده'
              : 'نتيجة السجل في التشغيل ده مش معروفة';
      report.resolution = {
        status: 'incomplete',
        source: 'GLEIF (Legal Entity Identifier)',
        sourceStatus: g.status || 'unknown',
        /* the closing clause must not claim the registry has yet to answer on a run where it
           just did. only a run that did not get an answer can be told it might differ next time. */
        reason: why + '. اللي ظاهر هو سجل الخريطة، مش شركة متحددة الهوية'
          + (g.status === 'ok' ? '.' : '، ونفس السؤال ممكن يتحدد بشكل مختلف في تشغيل بيرد فيه السجل.'),
        mapRecord: (report.entity && report.entity.name) || null,
      };
      report.entity = Object.assign({}, report.entity, {
        provisional: true,
        provisionalReason: 'ده سجل خريطة؛ ومفيش سجل رسمي أكد إنه الشركة اللي سألت عنها',
      });
      if (report.confidence) {
        report.confidence.reasons = (report.confidence.reasons || []).concat(['تحديد الهوية مش مكتمل: ' + why]);
        report.confidence.score = Math.min(report.confidence.score, 25);
        report.confidence.label = 'low';
      }
      gaps.push('معرفناش نكمّل تحديد الهوية: ' + why + '. اللي ظاهر هو سجل الخريطة "' + ((report.entity && report.entity.name) || 'none') + '"، معلَّم إنه مؤقت، ومش بنقول إنه الشركة اللي سألت عنها.');
    }
  }

  let egypt = [];
  if (qtype === 'name' || qtype === 'دومين') egypt = await egyptSources(env);

  report.registries = {
    gleif: {
      status: gleif.status,
      reason: gleif.reason || null,
      /* the registry's own measured time travels with its section: without it the source row
         had no number while every other source had one */
      ms: typeof gleif.ms === 'number' ? gleif.ms : null,
      /* whether this answer was fetched in this run or reused from the edge cache, and when it
         was fetched. a stable identity is an aged one, and nothing downstream can tell a kept
         answer from a live one without these two fields */
      cache: gleif.cache || null,
      answerFrom: gleif.cached ? 'إجابة محفوظة' : 'التشغيل ده',
      answerFetchedAt: (gleif.cache && gleif.cache.fetchedAtLabel) || null,
      /* every name asked, in order, with the HTTP status it got: a rate limit is visible here
         rather than collapsed into "did not answer" */
      attempts: gleif.attempts || [],
      limitedCandidates: gleif.limitedCandidates || 0,
      note: gleif.note || null,
      items: (gleif.items || []).map((g) => ({
        ...g,
        evidence: ev('سجل كيان قانوني (GLEIF LEI)', 'GLEIF', g.url, 3, today()),
      })),
    },
    sanctions: {
      status: sanctions.status,
      reason: sanctions.reason || null,
      items: (sanctions.items || []).map((x) => ({
        ...x,
        evidence: ev('قايمة عقوبات / شخص سياسي', x.list || 'OpenSanctions', x.url, 3, today()),
      })),
    },
    directories: directoryHits(searchItems || []).map((d) => ({
      ...d,
      evidence: ev('دليل أعمال منشور', d.host, d.url, 1, today()),
    })),
    egypt: egypt.map((x) => ({ ...x, evidence: ev(x.status === 'unreachable' ? 'المصدر ماردّش' : 'مصدر رسمي، فحص يدوي', 'ITDA', x.url, 2, today()) })),
  };

  /* a kept registry answer is a limit of the report, so it is stated with the other limits and
     not left to a reader to infer from a timestamp */
  if (qtype === 'name' || qtype === 'دومين') {
    report.limitations = (report.limitations || []).concat([
      'إجابة السجل بتتحفظ على الحافة لحد ' + (REGISTRY_CACHE_TTL_SECONDS / 3600)
        + ' ساعة وبتتستخدم تاني جوه المدة دي. كل تقرير بيقول إجابة السجل بتاعته اتجابت دلوقتي ولا كانت محفوظة، واتجابت إمتى: الكيان ممكن يتسجل أو يتغيّر اسمه أو يتشال جوه المدة دي والتقرير لسه بيعرض الإجابة الأقدم.',
    ]);
  }


  /* the two claims التقرير ده can actually weigh, built from the same evidence with the same
     weights: that the record shown is the entity asked for, and that it is a namesake. Both are
     always shown. When the evidence cannot separate them the page says so instead of printing
     the first one with a footnote. */
  try {
    const shownName = (report.entity && (report.entity.nameEn || report.entity.name)) || null;
    const gItems = (report.registries && report.registries.gleif && report.registries.gleif.items) || [];
    /* the same rule the resolution uses: legal forms may differ, nothing else */
    const LEGAL = new Set(['ag', 'sa', 'sas', 'sarl', 'gmbh', 'ltd', 'limited', 'inc', 'llc', 'plc', 'bv', 'nv', 'spa', 'srl', 'ooo', 'pjsc', 'jsc', 'co', 'شركة', 'kg', 'ug', 'oy', 'ab', 'as', 'asa', 'pvt', 'pte', 'sdn', 'bhd']);
    const coreWords = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').split(/\s+/).filter((w) => w && !LEGAL.has(w));
    const sameCore = (a, b) => {
      const A = coreWords(a).sort().join(' ');
      const B = coreWords(b).sort().join(' ');
      return Boolean(A) && A === B;
    };
    const exactRegistry = gItems.find((g) => g.name && sameCore(query, g.name)) || null;
    const mapSupporting = [];
    const mapContradicting = [];
    if (report.candidates && report.candidates.chosen) {
      mapSupporting.push({ origin: 'سجل الخريطة: ' + (report.candidates.chosen.osmUrl || 'openstreetmap'), weight: 0.4 });
    }
    if (exactRegistry) mapContradicting.push({ origin: 'GLEIF: ' + exactRegistry.name, weight: 1.0 });
    const rivalCount = (report.candidates && Array.isArray(report.candidates.rivals)) ? report.candidates.rivals.length : 0;
    const sameNameCount = (report.candidates && report.candidates.fellegiSunter && report.candidates.fellegiSunter.candidates)
      ? report.candidates.fellegiSunter.candidates.filter((c) => c.probability === (report.candidates.fellegiSunter.candidates[0] || {}).probability).length
      : 0;
    const namesakeSupporting = [];
    if (sameNameCount > 1) namesakeSupporting.push({ origin: sameNameCount + ' سجل بدرجة متطابقة على الخانات المتاحة', weight: 0.5 });
    if (rivalCount) namesakeSupporting.push({ origin: rivalCount + ' سجل مرشح تاني في بيانات الخرائط', weight: 0.4 });
    const primary = {
      statement: 'السجل اللي ظاهر هو الشركة اللي سألت عنها',
      falsifier: 'سجل رسمي باسم قانوني مختلف، أو كذا سجل بيطابقوا الاسم بالقدر نفسه',
      basis: exactRegistry ? 'سجل مطابق في السجل الرسمي بالاسم ده' : 'اسم سجل الخريطة بيطابق السؤال؛ ومفيش سجل رسمي بيأكده',
      supporting: exactRegistry ? [{ origin: 'GLEIF: ' + exactRegistry.name, weight: 1.0 }] : mapSupporting,
      contradicting: sameNameCount > 1 ? [{ origin: sameNameCount + ' سجلات بنفس الدرجة', weight: 0.5 }] : [],
      untested: 1,
    };
    const counter = {
      statement: 'السجل اللي ظاهر مجرد اسم مشابه، مش الشركة اللي سألت عنها',
      falsifier: 'سجل رسمي مطابق بالاسم ده ومعاه عنوان مطابق',
      basis: 'نفس مطابقة الاسم، مقروءة بالعكس: سجلات تانية شايلة الاسم ده كمان',
      supporting: namesakeSupporting.length ? namesakeSupporting : mapSupporting,
      contradicting: exactRegistry ? [{ origin: 'GLEIF: ' + exactRegistry.name, weight: 1.0 }] : [],
      untested: 1,
    };
    report.hypotheses = { basis: primary.basis, pair: compareHypotheses(primary, counter) };
  } catch (e) {
    report.hypotheses = { error: String(e && e.message ? e.message : e), note: 'محرك الادعاءات ماتشغّلش، فمفيش ادعاء اتوزن' };
  }
  /* filings from the one free register that publishes them machine-readably: SEC EDGAR.
     a company without a CIK is reported as "السجل ده مش شايله", never as
     "no filings exist". */
  /* EDGAR filings are NOT wired in this build. secFilings() parses correctly when run on its
     own (Apple -> CIK 0000320193, 8 recent filings), but inside the worker every call comes
     back empty, so wiring it would print "السجل ده مافيهوش مُصدر" for a company that
     files quarterly. A wrong absence is worse than a missing feature: the section reports the
     gap until the fetch path is fixed. */
  /* EDGAR filings are NOT wired in this build. The company-search path parses correctly but
     the register's list is alphabetical, so "APPLE INC" sits past the first forty rows of
     names beginning "Apple" and the lookup reports no issuer for a company that files
     quarterly. The working route is the full-text search API (efts.sec.gov), which returns
     accessions from which the CIK is the first ten digits; that is the next change. Until
     then the section reports the gap rather than a wrong absence. */
  report.filings = { status: 'skipped', reason: 'سجل الإفصاحات لسه مش موصول بالنسخة دي: البحث الأبجدي بالشركة مش بيوصل لمُصدر كبير، وطريق البحث في النصوص الكاملة هو التغيير الجاي' };

  /* واجهات سجلات من طرف تالت: coverage on top of GLEIF, labelled as what they are */
  if (qtype === 'name' || qtype === 'دومين') {
    try {
      report.thirdParty = await thirdPartyRegistries((report.entity && report.entity.name) || query, (opts && opts.country) || '');
    } catch (e) {
      report.thirdParty = [{ source: 'واجهات سجلات من طرف تالت', status: 'asked-no-answer', reason: 'النداءات مكمّلتش' }];
    }
    /* two sources disagreeing about the same company is a finding, not a tie to break */
    const tp = report.thirdParty || [];
    /* only a real disagreement counts: a source that simply does not publish the number has
       not disagreed with one that does. the numbers are compared on their digits and letters,
       because one register prefixes the city ("Bonn HRB 6794") and another does not. */
    const normId = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[A-Z]+(?=HRB|HRA|HR)/, '');
    const ids = tp.filter((x) => x.status === 'answered' && (x.items || []).length)
      .map((x) => ({ source: x.source, id: (x.items[0] || {}).registryId }))
      .filter((x) => x.id);
    const distinct = new Set(ids.map((x) => normId(x.id)));
    /* the strongest corroboration this product can show: two independent sources naming the
       same رقم التسجيل for the same company. it is surfaced as its own statement
       rather than left to a reader to notice two rows that happen to match. */
    if (ids.length > 1 && distinct.size === 1) {
      report.corroboration = [{
        claim: 'رقم التسجيل',
        value: ids[0].id,
        status: 'corroborated',
        sources: ids.map((x) => ({ name: x.source, id: x.id })),
        note: ids.length + ' مصدر مستقل بيدّي نفس رقم التسجيل للشركة دي: ' + ids.map((x) => x.source + ' (' + x.id + ')').join(', ') + '. والمصادر دي واجهات طرف تالت فوق بيانات السجل الرسمي، مش السجلات نفسها.',
      }];
    }
    if (ids.length > 1 && distinct.size > 1) {
      report.thirdPartyConflict = {
        status: 'conflicting',
        note: 'المصادر مختلفة على رقم التسجيل للشركة دي؛ الاتنين معروضين بمصادرهم بدل ما واحد يتختار',
        values: ids,
      };
    }
  }

  /* What each registry publishes, and whether this deployment can read it. A section that
     quietly shows fewer fields reads like a gap in our work; naming the source and the reason
     makes the same absence a fact about the sources. */
  {
    const g = report.registries && report.registries.gleif ? report.registries.gleif : { status: 'skipped', items: [] };
    const first = (g.items || [])[0] || null;
    const rows = [];
    rows.push({
      source: 'GLEIF (Legal Entity Identifier)',
      publishes: 'الاسم القانوني، رقم السجل، سجل التسجيل، تاريخ أول تسجيل، حالة التسجيل، الشكل القانوني، العنوان المسجل، الشركة الأم والأم النهائية',
      readable: g.status === 'ok' ? 'اتقرا' : g.status === 'rate-limited' ? 'حدّد الطلبات في التشغيل ده' : 'unavailable',
      detail: g.status === 'ok'
        ? (first ? 'matched "' + first.name + '"' + (first.registeredAs ? '، مسجل برقم ' + first.registeredAs : '') : 'مفيش سجل بالاسم ده')
          + (g.note ? ' · ' + g.note : '')
        : g.status === 'rate-limited'
          ? (g.reason || 'the registry حدّد الطلبات في التشغيل ده, so it did not answer')
          : (g.reason || 'السجل ماردّش'),
      url: 'https://api.gleif.org/api/v1/lei-records',
    });
    {
      const f = report.filings || { status: 'skipped', reason: 'ماتشغّلش لنوع السؤال ده' };
      const latest = (f.items || [])[0] || null;
      rows.push({
        source: 'SEC EDGAR (الولايات المتحدة)',
        publishes: 'الإفصاحات للمُصدرين المسجلين في SEC، ومنها التقارير السنوية والربع سنوية',
        readable: f.status === 'ok' ? 'اتقرا' : f.status === 'not-found' ? 'مفيش سجل' : 'مش متاح',
        detail: f.status === 'ok'
          ? ((f.name || 'issuer') + ' (CIK ' + f.cik + ') · ' + (f.items || []).length + ' إفصاح حديث' + (latest ? ', latest ' + latest.form + ' filed ' + latest.filed : ''))
          : (f.reason || 'السجل ماردّش'),
        url: f.url || 'https://www.sec.gov/edgar/searchedgar/companysearch',
      });
    }
    for (const tp of (report.thirdParty || [])) {
      const first = (tp.items || [])[0] || null;
      rows.push({
        source: tp.source,
        publishes: tp.kind || 'واجهة طرف تالت فوق بيانات السجل الرسمي',
        readable: tp.status === 'answered' ? 'اتقرا' : tp.status === 'asked-no-answer' ? 'اتسأل، ومفيش رد' : 'مفيش سجل',
        detail: tp.status === 'answered'
          ? ((tp.count != null ? tp.count : (tp.items || []).length) + ' سجل' + (first ? ', first "' + first.name + '"' + (first.registryId ? ' · ' + first.registryId : '') : '') + (tp.register ? ' · سجل ' + tp.register : ''))
          : (tp.reason || 'الواجهة ردت بحاجة فاضية'),
        url: tp.url || null,
        thirdParty: true,
      });
    }
    rows.push({
      source: 'سجل الشركات البريطاني (Companies House)',
      publishes: 'رقم الشركة، تاريخ التأسيس، المسؤولون، أصحاب النفوذ المؤثر، تاريخ الإفصاحات',
      readable: 'unavailable',
      detail: 'محتاج مفتاح API النسخة دي مش معاها، فمفيش حاجة بتتنسب ليه',
      url: 'https://developer.company-information.service.gov.uk/',
    });
    rows.push({
      source: 'OpenCorporates',
      publishes: 'سجلات الشركات في ولايات قضائية كتير',
      readable: 'unavailable',
      detail: 'محتاج مفتاح API النسخة دي مش معاها',
      url: 'https://opencorporates.com/',
    });
    rows.push({
      source: 'السجلات التجارية الوطنية (DE Handelsregister، FR RNE، NL KVK وغيرها)',
      publishes: 'المسؤولون والمساهمون والإفصاحات، ولاية قضائية بولاية',
      readable: 'unavailable',
      detail: 'مفيش واجهة مجانية تتقرا آلياً؛ صفحات الويب ورا كابتشا أو بتمنع القراءة الآلية، فمفيش اسم منهم بيتقدم على إنه سجل رسمي',
      url: null,
    });
    report.registryAccess = rows;
    if (first) {
      report.identity = report.identity || {};
      report.identity.registration = {
        value: [first.registeredAs, first.registeredAt || null].filter(Boolean).join(' · ') || 'مش منشور في السجل',
        status: first.registeredAs ? 'found' : 'not-found',
        reason: first.registeredAs ? null : 'the registry record does not publish a رقم التسجيل for this entity',
        evidence: ev('سجل كيان قانوني (GLEIF LEI)', 'GLEIF', first.url, 3, today()),
      };
      report.identity.firstRegistered = {
        value: first.initialRegistration ? String(first.initialRegistration).slice(0, 10) : 'مش منشور',
        status: first.initialRegistration ? 'found' : 'not-found',
        reason: first.initialRegistration ? null : 'سجل السجل مابينشرش تاريخ أول تسجيل',
        evidence: ev('سجل كيان قانوني (GLEIF LEI)', 'GLEIF', first.url, 3, today()),
      };
    }
  }
    return { gleif, sanctions };
  }
  await registryStage(provider.items, true, enrichSeed && enrichSeed.gleif);

  /* 11. verdict — what the signals add up to for someone about to pay */
  const signals = [];
  let level = 'unknown';
  if (report.entity.osmUrl) signals.push({ type: 'good', text: 'موجود في بيانات الخرائط المفتوحة بلينك ثابت.' });
  if (website) {
    if (site.live) signals.push({ type: 'good', text: 'الموقع المنشور بيرد دلوقتي (' + (site.status || 200) + ').' });
    else if (site.blocked) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'الموقع بيمنع الفحص الآلي، فمحتواه مش معروف لينا.' });
    else if (site.error) signals.push({ type: 'bad', text: 'الموقع المنشور ماردش خالص.' });
    else if (site.status >= 400) signals.push({ type: 'bad', text: 'الصفحة المنشورة بترجّع HTTP ' + site.status + '.' });
    if (site.parked) signals.push({ type: 'bad', text: 'الصفحة شكلها دومين متوقف للبيع.' });
    if (site.https === false) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'الموقع مش بيستخدم HTTPS.' });
  } else {
    signals.push({
      type: 'bad',
      text: 'مفيش موقع رسمي معلن: الكيان معروف بس من صفحات سوشيال وأدلة، أو مش موجود خالص. وده لوحده سبب تتأكد قبل ما تدفع.',
    });
  }
  if (report.domain && report.domain.age) {
    const y = report.domain.age.years;
    if (report.domain.ageBasis === 'rdap') {
      if (y < 1) signals.push({ type: 'bad', text: 'عمر الدومين أقل من سنة (' + Math.max(1, report.domain.age.days) + ' days).' });
      else if (y < 3) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'عمر الدومين ' + y + ' سنة بس.' });
      else signals.push({ type: 'good', text: 'الدومين متسجل من ' + report.domain.age.since + ' (' + y + ' سنة).' });
    } else {
      signals.push({
        type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.',
        text: 'النطاق الأعلى ده مابينشرش بيانات تسجيل، فعمر الدومين مش معروف. أقدم شهادة اتشافت: ' + report.domain.age.since + '، والدومين أقدم من كده بالتأكيد.',
      });
    }
  }
  if (report.domain && report.domain.mismatch && report.domain.mismatch.flag) {
    signals.push({ type: 'bad', text: report.domain.mismatch.text });
  }
  if (report.socials.length) signals.push({ type: 'good', text: report.socials.length + ' حساب عام بدليل، مش تخمين.' });
  if (report.registries) {
    const g = report.registries.gleif;
    if (g.status === 'ok' && g.items.length) signals.push({ type: 'good', text: 'كيان قانوني متسجل: سجل LEI في GLEIF (' + g.items[0].jurisdiction + ' · ' + g.items[0].status + ')' + (g.cache && g.cache.reused && g.cache.fetchedAtLabel ? ', من إجابة سجل اتجابت ' + g.cache.fetchedAtLabel : '') + '.' });
    else if (g.status === 'ok') signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'مفيش LEI مطابق في GLEIF، وشركات صغيرة كتير ملهاش، فالغياب لوحده مش دليل.' });
    else if (g.status === 'failed') signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'the GLEIF check مش قادر يشتغل المرة دي.' });
    const san = report.registries.sanctions;
    if (san.status === 'not-run-yet') signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'فحص العقوبات بيشتغل في طلب تاني ولسه ماردش؛ لحد ما يرد، مفيش حاجة هنا بتقول إن الاسم ده نضيف.' });
    else if (san.status === 'unavailable' || san.status === 'failed') signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'فحص العقوبات ماتشغّلش (' + (san.reason || '') + ')؛ ومتقرهاش على إنها نضيفة.' });
    else if (san.status === 'ok' && san.items.length) signals.push({ type: 'bad', text: 'found ' + san.items.length + ' مطابقة محتملة في قوايم العقوبات؛ راجع اللينكات قبل التعامل.' });
    else if (san.status === 'ok') signals.push({ type: 'good', text: 'مفيش مطابقة في القوايم اللي اتفحصت.' });
    const egManual = (report.registries.egypt || []).filter((x) => x.status === 'manual').length;
    if (egManual) signals.push({ type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.', text: 'السجل التجاري المصري والغرف التجارية فحوصات يدوية: الصفحات مش ممكن تتبعت آلياً. واللينكات في التقرير.' });
  }
  if (report.contacts && (report.contacts.emails.length || report.contacts.phones.length)) {
    const n = report.contacts.emails.length + report.contacts.phones.length;
    signals.push({ type: 'good', text: n + ' جهة اتصال منشورة بمصدرها.' });
  }
  if (report.webSearch && report.webSearch.items && report.webSearch.items.length) {
    const platforms = new Set();
    for (const it of report.webSearch.items) {
      const host = hostOf(it.url);
      if (/linkedin/.test(host)) platforms.add('LinkedIn');
      else if (/facebook/.test(host)) platforms.add('Facebook');
      else if (/instagram/.test(host)) platforms.add('Instagram');
      else if (/x\.com|twitter/.test(host)) platforms.add('X');
      else if (/tiktok/.test(host)) platforms.add('TikTok');
    }
    signals.push({
      type: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها «قراءتنا» هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.',
      text: 'البحث في الويب لقى ' + report.webSearch.items.length + ' نتيجة بالاسم ده' + (platforms.size ? ' on ' + [...platforms].join(', ') : '') + '. والنتيجة بتثبت وجود رقمي، مش ملكية الحساب؛ شوف اللينك بنفسك.',
    });
  }
  if (report.reputation.news.length) signals.push({ type: 'good', text: report.reputation.news.length + ' خبر منشور بالاسم ده.' });

  const bad = signals.filter((x) => x.type === 'bad').length;
  const good = signals.filter((x) => x.type === 'good').length;
  const nameMatches = report.nameMatches ? report.nameMatches.bluesky.length + report.nameMatches.github.length : 0;
  const webHits = report.webSearch && report.webSearch.items ? report.webSearch.items.length : 0;
  if (!osmMatch && !website && !report.socials.length && !report.reputation.news.length && !nameMatches && !webHits) {
    level = 'unknown';
  } else if (bad >= 2) {
    level = 'risk';
  } else if (bad === 1 || good <= 1 || (!website && webHits > 0)) {
    level = 'caution';
  } else {
    level = 'ok';
  }
  const headlines = {
    unknown: 'مفيش سجل عام بالاسم ده. وده مش معناه إنه مش موجود، معناه إن المصادر المفتوحة ماتعرفهوش. استخدم لينكات البحث اللي تحت تشوف بنفسك.',
    risk: 'أكتر من إشارة خطر؛ متدفعش قبل ما تتأكد من الكيان نفسه.',
    caution: 'فيه حاجة هنا تستاهل تتأكد منها قبل ما تدفع، ومش بالضرورة خطر.',
    ok: 'الإشارات العامة متفقة. ده مش ضمان، بس مفيش حاجة هنا بتناقض إن الكيان موجود.',
  };
  if (report.candidates && report.candidates.ambiguous) {
    /* the name fits more than one record: the report is about the selected one, and it
       says so before anything else, so nothing here can be read as a confirmed identity */
    level = level === 'risk' ? 'risk' : 'caution';
    const chosenName = (report.candidates.chosen && report.candidates.chosen.name) || report.entity.name || '';
    headlines.caution = 'الاسم بيطابق أكتر من سجل. كل اللي تحت بيخص "' + chosenName + '" بس، السجل المختار في [ 00 ] MATCH؛ لو اخترت غيره التقرير بيتبنى من جديد.';
  }
  report.verdict = { level, headline: headlines[level], signals };

  report.analysis = buildAnalysis(report);

  /* the country the reader supplied, kept on the report so the page can state it and a reader
     can see the registry search was narrowed rather than silently guessing. */
  report.meta.inputs = report.meta.inputs || {};
  report.meta.inputs.country = (opts && opts.country) || null;
  /* every source that did not run, named, derived from the surfaces themselves rather than
     maintained by hand: an empty list beside skipped sources is a defect a reader cannot see */
  /* the floor's remainder goes back before the budget is printed: what the three sources did not
     spend is the report's again */
  closeFloor();
  /* A source whose answer is already in the report cannot have a row that says it was never
     asked, and the skipped list below is built from those rows: the reader sees the record in the
     section and "not asked" in the table, and believes the table. Whatever the budget did
     afterwards, the row follows the answer. This runs before the list is built, not after it. */
  for (const __c of (report.connectors || [])) {
    if (__c.status !== 'not-asked-budget') continue;
    /* the domain section keeps the record itself, not an ok flag: the registration date or the
       source url is the evidence that RDAP answered */
    const __answeredElsewhere = (__c.id === 'rdap' && report.domain && report.domain.rdap && (report.domain.rdap.registered || report.domain.rdap.sourceUrl))
      || (__c.id === 'gleif' && report.registries && report.registries.gleif && report.registries.gleif.status === 'ok');
    if (__answeredElsewhere) {
      __c.status = 'answered';
      __c.note = 'المصدر ده اتسأل في مرحلة تانية من التقرير، وإجابته في القسم بتاعه؛ الصف هنا بيقول اتسأل، مش اتخطّى';
      try { __c.line = connectorLine(__c); } catch (e) {}
    }
  }
  const __skipped = [];
  for (const c of (report.connectors || [])) {
    /* On a name query with nothing resolved, these two have nothing to say, and a line saying
       "no domain in the question" on a page where the pass did look is the contradiction we
       already fixed once. Absent is the right answer here. */
    if (qtype === 'name' && (c.id === 'wayback' || c.id === 'urlscan') && c.status === 'not-applicable') continue;
    /* every source that did not answer, whatever the reason, with the reason beside it */
    if (c.status !== 'answered' && c.status !== 'answered-empty') {
      __skipped.push({ source: c.label || c.id, status: c.status, why: c.note || 'مفيش سبب مسجل' });
    }
  }
  for (const x of ((report.registries && report.registries.egypt) || [])) {
    if (x.status === 'not-asked-budget') __skipped.push({ source: x.name || x.id, why: x.note || 'not asked' });
  }
  const __g = report.registries && report.registries.gleif;
  if (__g && (__g.status === 'not-run' || __g.status === 'not-asked-budget')) __skipped.push({ source: 'GLEIF (Legal Entity Identifier)', why: __g.reason || 'not asked' });
  for (const x of (report.thirdParty || [])) {
    if (x.status === 'not-asked-budget') __skipped.push({ source: x.name || x.id, why: x.reason || 'not asked' });
  }
  report.meta.budget = {
    limit: SUBS_BUDGET,
    used: subrequestsUsed(),
    /* capacity left, not allowance left: a reservation still held at this point was not spent */
    left: Math.max(0, SUBS_BUDGET - subrequestsUsed()),
    reserved: subrequestsReserved(),
    skipped: __skipped,
    registry: report.registryBudget || null,
    /* the number is the report's own sources and nothing else: the username check is a second
       route in the same invocation with its own budget, and it was kept out of this counter on
       purpose, because one counter across three batches in flight charged other requests' fetches
       to that route. A number that reads as the whole cost while leaving a route out is true and
       still misleading, so the line says which requests it covers. */
    note: 'الطلبات هي الحاجة النادرة في التشغيل الواحد. المصادر المطلوبة بتشتغل الأول؛ والإثراء الاختياري بيشتغل بس لو فضل ميزانية، وأي حاجة اتخطّت بتقول كده بدل ما تختفي. الرقم ده بيعدّ طلبات التقرير نفسه بس: فحص أسماء المستخدمين بيمشي بميزانية لوحده، فطلباته مش داخلة في العدد ده.',
  };
  report.meta.durationMs = Date.now() - started;
  __mark('total');
  report.meta = report.meta || {};
  __subs.total = subrequestsUsed();
  report.meta.diagnostics = { ms: __marks, subrequests: subrequestsUsed(), subs: __subs };
  /* the per-source reading travels with every report, not only with the identity ones: which
     sources answered, which contributed evidence, and the measured time each one took. A source
     with no measurement carries null, never a zero. */
  try { report.sourceDiagnostics = sourceDiagnostics(report); } catch (e) { report.sourceDiagnostics = null; }
  return report;
}


/* ------------------------------------------------------------- analysis
   Collection is not reasoning. This block does three things and no more:
   it puts contradictory values side by side with both sources, it marks every
   statement that is our reading rather than a source's, and it says what the
   evidence cannot settle and which record would settle it. Nothing is scored
   here; the confidence number prints its own method elsewhere. */
function buildAnalysis(report) {
  const contradictions = [];
  const inferences = [];
  const supports = [];
  const cannot = [];
  const wouldSettle = [];

  const id = report.identity || {};
  const site = report.site || {};
  const dom = report.domain || {};
  const reg = report.registries || {};
  const evLine = (e) => (e ? [e.source, e.date, e.url].filter(Boolean).join(' · ') : 'مفيش مصدر مسجل');

  /* --- contradictions: same field, two values, both kept --- */
  const nameOsm = (report.entity && report.entity.osmName) || null;
  const nameSite = (site.title || '').split(/[|–—·:]/)[0].trim() || null;
  if (nameOsm && nameSite && nameOsm.toLowerCase() !== nameSite.toLowerCase()) {
    contradictions.push({
      field: 'name',
      a: { value: nameOsm, source: 'سجل الخريطة', ref: report.entity.osmUrl || null },
      b: { value: nameSite, source: 'عنوان الموقع', ref: site.finalUrl || null },
      note: 'سجل الخريطة والموقع نفسه بيدّوا الاسم بشكل مختلف. ومفيش واحد فيهم اتصحح هنا.',
    });
  }
  const declaredSite = id.website && id.website.value ? id.website.value : null;
  const liveSite = site.finalUrl || null;
  try {
    const h1 = declaredSite ? new URL(declaredSite).host.replace(/^www\./, '') : null;
    const h2 = liveSite ? new URL(liveSite).host.replace(/^www\./, '') : null;
    if (h1 && h2 && h1 !== h2) {
      contradictions.push({
        field: 'website',
        a: { value: declaredSite, source: (id.website.evidence && id.website.evidence.source) || 'المصدر المعلن', ref: declaredSite },
        b: { value: liveSite, source: 'العنوان ده بيوصل فين فعلاً', ref: liveSite },
        note: 'العنوان المنشور بيوصل لاستضافة تانية. ده ممكن يكون تحويل لموقع المجموعة أو صفحة اتغيّر صاحبها.',
      });
    }
  } catch (e) {}

  const sanctionsHits = ((reg.sanctions && reg.sanctions.items) || []).length;
  if (sanctionsHits && report.verdict && report.verdict.level === 'ok') {
    contradictions.push({
      field: 'sanctions',
      a: { value: sanctionsHits + ' إصابة عقوبات أو شخص سياسي', source: 'OpenSanctions', ref: (reg.sanctions && reg.sanctions.url) || 'https://www.opensanctions.org/' },
      b: { value: 'باقي الأدلة متفقة', source: 'التقرير ده', ref: null },
      note: 'إصابة العقوبات مش بتتلغي بإشارات حلوة. اقرا الإصابة نفسها قبل أي حاجة.',
    });
  }
  if (dom.registered && dom.age && dom.age.since && dom.registered.value && String(dom.registered.value).slice(0, 10) !== String(dom.age.since).slice(0, 10)) {
    contradictions.push({
      field: 'عمر الدومين',
      a: { value: String(dom.registered.value), source: 'سجل التسجيل', ref: (dom.registered.evidence && dom.registered.evidence.url) || null },
      b: { value: 'أقدم من ' + dom.age.since + ' (أقدم شهادة اتشافت)', source: 'شفافية الشهادات', ref: (dom.age.evidence && dom.age.evidence.url) || null },
      note: 'سجل التسجيل وسجل الشهادات مختلفين في العمر. الأقدم فيهم هو القراءة الآمنة.',
    });
  }

  /* --- what the evidence supports, in plain statements with their source --- */
  if (declaredSite) supports.push({ text: 'الكيان بينشر ' + declaredSite + ' كعنوانه', basis: evLine(id.website.evidence) });
  if (site.live === true) supports.push({ text: 'العنوان ده بيرد دلوقتي (HTTP ' + (site.status || 200) + ')', basis: 'فحص مباشر · ' + today() });
  if (site.blocked) supports.push({ text: 'الموقع موجود بس بيرفض القراء الآليين، فمحتواه ماتقراش', basis: 'فحص مباشر · ' + today() });
  if (sanctionsHits) supports.push({ text: sanctionsHits + ' إصابة عقوبات أو شخص سياسي under this name', basis: 'OpenSanctions · ' + today() });
  else if (reg.sanctions && reg.sanctions.status === 'ok') supports.push({ text: 'مفيش إصابة عقوبات ولا شخص سياسي بالاسم ده في OpenSanctions', basis: 'OpenSanctions · ' + today() });
  if (dom.age && dom.age.since) supports.push({ text: 'الدومين عمره مش أقل من ' + dom.age.since, basis: 'شفافية الشهادات · ' + today() });

  /* --- inferences: ours, and labelled as ours --- */
  if (report.entity && report.entity.city && site.live === true) {
    inferences.push({ text: 'الموقع وسجل الخريطة بيوصفوا نفس المؤسسة', basis: 'الاسم والمدينة وعنوان الموقع متفقة', ours: true });
  }
  if (dom.age && dom.age.atLeast) {
    inferences.push({ text: 'الشركة عمرها مش أقل من اللي الدومين بيقوله', basis: 'عمر الدومين حد أدنى، مش تاريخ تأسيس', ours: true });
  }
  if ((report.contacts && (report.contacts.phones || []).length)) {
    inferences.push({ text: 'الرقم المنشور طريقة للوصول للمؤسسة', basis: 'ظاهر على موقع الكيان نفسه جنب كلام التواصل', ours: true });
  }

  /* --- what this cannot settle, and what would --- */
  for (const g of (report.gaps || []).slice(0, 3)) cannot.push(g);
  if (!(reg.gleif && reg.gleif.lei)) wouldSettle.push('سجل كيان قانوني برقم تسجيل (مستخرج من السجل التجاري أو LEI)');
  if (!(report.contacts && (report.contacts.phones || []).length)) wouldSettle.push('صفحة تواصل على موقع الكيان نفسه بتذكر الرقم');
  if (!(report.reputation && (report.reputation.news || []).length)) wouldSettle.push('خبر بتاريخ بيذكر الكيان والمدينة');
  if (report.ambiguous) wouldSettle.push('رقم تسجيل أو عنوان بالظبط، عشان يتحدد السجل ده أنهي واحد');

  return {
    contradictions,
    inferences,
    findings: { supports: supports.slice(0, 4), cannot: cannot.slice(0, 3), wouldSettle: wouldSettle.slice(0, 3) },
    note: 'التناقضات بتتعرض بالقيمتين وبالمصدرين مع بعض؛ مفيش حاجة بتتحسم في السكوت. أي حاجة مكتوب عليها "قراءتنا" هي استنتاج الأداة دي على المصادر، مش كلام بيقوله أي مصدر.',
  };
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

/* A single source aborting used to take the whole page down: the AbortError from one
   timed fetch escaped the report builder and the visitor got a 500 with nothing in it.
   The pages and the sources that already answered are kept at the edge, so a second
   attempt is cheap and usually finishes. */
async function buildWithRetry(q, city, env, opts) {
  try {
    return await buildReport(q, city, env, opts);
  } catch (e) {
    const aborted = /abort/i.test(String((e && e.message) || e));
    if (!aborted) throw e;
    /* A second attempt inside the same invocation draws on the same invocation's
       subrequests, and the ceiling is per invocation, not per attempt: retrying a
       report that had already used most of its budget is what produced "Too many
       subrequests" on a query that would otherwise have finished. So the retry only
       happens when the first attempt died early and there is room left for it; past
       that the caller gets a retryable error and the page's own retry runs it as a
       fresh invocation with a full budget and the edge cache already warm. */
    if (subrequestsUsed() > 10) {
      const err = new Error('build_interrupted');
      err.retryable = true;
      throw err;
    }
    return await buildReport(q, city, env, opts);
  }
}

/* The sanctions screen, on its own request and its own CPU allowance. It answers 200 whatever
   happens: the body carries the status, so the page can paint "مش قادر يشتغل المرة دي" without
   the call looking like the report failed. */
async function handleSanctions(request, env) {
  /* its own invocation, its own budget: the counter is module state and the previous request's
     spending must not be inherited here */
  resetSubrequests();
  let q = '';
  try {
    const body = await request.json();
    q = String((body && body.q) || '').trim().slice(0, 200);
  } catch (e) { q = ''; }
  if (!q) return json({ status: 'failed', reason: 'مفيش اسم اتبعت مع الطلب، فالفحص ماتشغّلش', items: [] }, 200);
  try {
    const s = await sanctionsCheck(q, env);
    return json({
      status: s.status,
      reason: s.reason || null,
      items: (s.items || []).slice(0, 8),
      listDate: s.listDate || null,
      sourceUrl: s.sourceUrl || 'https://sanctionssearch.ofac.treas.gov/',
      cached: s.cached === true,
    }, 200);
  } catch (e) {
    return json({ status: 'failed', reason: 'الفحص مش قادر يشتغل: ' + String(e && e.message ? e.message : e).slice(0, 120), items: [] }, 200);
  }
}

async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  let q = (url.searchParams.get('q') || '').trim();
  let city = (url.searchParams.get('city') || '').trim();
  let pick = (url.searchParams.get('pick') || '').trim().slice(0, 300);
  let phase = (url.searchParams.get('phase') || '').trim();
  /* an ISO 3166-1 alpha-2 code only: anything else is dropped rather than handed to a
     registry as though it were a country. */
  let country = (url.searchParams.get('country') || '').trim();
  /* the core's registry answer, handed back by the page for the enrichment request. It is
     only ever used as data: a seed that is not the shape this code expects is dropped. */
  let seed = null;
  if (url.searchParams.get('lang')) setReportLang(String(url.searchParams.get('lang')).trim().toLowerCase());
  /* a phone, an email address or a national ID is personal data: it belongs in a POST
     body, never in a URL, where it would land in browser history, referrer headers and
     every log on the way. a GET carrying one is refused rather than silently accepted. */
  if (request.method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch (e) { body = {}; }
    if (typeof body.q === 'string') q = body.q.trim();
    if (typeof body.city === 'string') city = body.city.trim();
    if (typeof body.pick === 'string') pick = body.pick.trim().slice(0, 300);
    if (typeof body.phase === 'string') phase = body.phase.trim();
    if (typeof body.country === 'string') country = body.country.trim();
    if (body.seed && typeof body.seed === 'object' && body.seed.gleif && typeof body.seed.gleif === 'object') seed = body.seed;
    if (typeof body.lang === 'string') setReportLang(body.lang.trim().toLowerCase());
  } else if (request.method !== 'GET') {
    return json({ error: 'method' }, 405);
  }
  country = /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : '';
  if (!q) return json({ error: 'missing_q', message: 'اكتب اسم شركة أو مكان الأول.' }, 400);
  /* Belt and braces with the page: a value that looks like a password or a login code is refused
     here too, because the page can be bypassed and older clients stay in the wild. The value is not
     stored, not echoed and not logged: the record says only that a non-query value was refused. */
  if (looksLikeSecret(q)) {
    return json({ error: 'not_a_query', message: 'القيمة دي شكلها كلمة سر أو كود دخول، فماتقبلتش وماتخزنتش. الخانة دي بتاخد اسم شركة أو دومين أو بريد إلكتروني أو رقم تليفون أو رقم قومي: اكتب واحد من دول وهنجيب التقرير.' }, 400);
  }
  const personal = q.includes('@') || /^[+\d\s()-]{7,}$/.test(q);
  if (personal && request.method !== 'POST') {
    return json({ error: 'personal_query_needs_post', message: 'رقم التليفون أو البريد أو الرقم القومي بيتبعت في جسم POST، مش في الرابط. حمّل الصفحة تاني وشغّلها من الفورم.' }, 400);
  }

  /* the subrequest counter is per report, not per instance: it used to accumulate
     across every report the isolate served, which made the diagnostics line read
     like a per-report number when it was not */
  resetSubrequests();
  /* the three sources the report cannot be honest without take their requests here, before any
     other source can spend the pool */
  openFloor(7);
  const ip = request.headers.get('cf-connecting-ip') || 'anon';
  if (rateLimited(ip)) {
    return json({ error: 'rate_limited', message: 'طلبات كتير. استنى دقيقة وجرّب تاني.' }, 429);
  }

  if (phase === 'identity') {
    /* the fast half: who the record is. never cached, never mistaken for a report */
    let ident;
    try {
      ident = await buildReport(q, city, env, { pick, phase: 'identity', country });
    } catch (e) {
      return json({ error: 'build_failed', message: 'سؤال الهوية فشل: ' + String(e && e.message ? e.message : e) }, 500);
    }
    return new Response(JSON.stringify(ident), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-fark-partial': 'identity' },
    });
  }

  if (phase === 'enrich') {
    /* the second half: the same pipeline as a full report, with the registry and corporate
       answers carried over from the core so this request's allowance goes to the sources the
       core did not read. Without a seed it degrades to a full report rather than failing. */
    let rest;
    try {
      rest = await buildReport(q, city, env, { pick, phase: 'enrich', country, seed });
    } catch (e) {
      return json({ error: 'build_failed', message: 'باقي المصادر مكمّلتش: ' + String(e && e.message ? e.message : e) }, 500);
    }
    return new Response(JSON.stringify(rest), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-fark-partial': 'enrich' },
    });
  }

  if (phase === 'core') {
    /* the settled half: identity, the registry record and the corporate structure, read before
       any enrichment stage and returned on their own so the page can paint them while the
       sources are still being read. never cached: a core is a stage, not a report. */
    let core;
    try {
      core = await buildReport(q, city, env, { pick, phase: 'core', country });
    } catch (e) {
      return json({ error: 'build_failed', message: 'الهوية والسجل مكمّلوش: ' + String(e && e.message ? e.message : e) }, 500);
    }
    return new Response(JSON.stringify(core), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-fark-partial': 'core' },
    });
  }

  const fresh = url.searchParams.get('fresh') === '1';  /* the country is part of the cache key: without it a report narrowed to one jurisdiction
     would be served for the same name in another. */
  /* BUILD_ID first: a cached report carries the scoring and resolution of the build that
     made it, so a deploy invalidates every entry by construction rather than by a TTL that
     somebody has to remember to shorten. */
  const key = new Request('https://fark.internal/cache/' + BUILD_ID + '/' + VERSION + '/' + qkey(q + '|' + city + '|' + country), { method: 'GET' });
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (personal) {
    /* nothing about a phone, an email or a national ID is cached: not in the edge cache,
       not in KV, and the response is marked no-store so no proxy keeps it either */
    let report;
    try {
      report = await buildWithRetry(q, city, env, { pick, skipExtras: true, country });
    } catch (e) {
      if (e && e.retryable) {
      /* a plain-text answer, not JSON: the page treats a non-JSON answer as a
         busy service and asks again, which runs this as a fresh invocation with a
         full subrequest budget and the pages already fetched sitting in the edge
         cache. that is the only place a retry can safely happen. */
      return new Response('التقرير اتقطع في النص وبيتعاد', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    }
    return json({ error: 'build_failed', message: 'معرفناش نكمّل التقرير: ' + String(e && e.message ? e.message : e) }, 500);
    }
    return new Response(JSON.stringify(report), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store, no-cache, must-revalidate', 'x-fark-personal': 'not-cached' },
    });
  }
  if (cache && !fresh) {
    const hit = await cache.match(key);
    if (hit) {
      const body = await hit.text();
      return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'x-fark-cache': 'hit', 'cache-control': 'public, max-age=600' } });
    }
  }

  let report;
  try {
    report = await buildWithRetry(q, city, env, { pick, skipExtras: true, country });
  } catch (e) {
    if (e && e.retryable) {
      /* a plain-text answer, not JSON: the page treats a non-JSON answer as a
         busy service and asks again, which runs this as a fresh invocation with a
         full subrequest budget and the pages already fetched sitting in the edge
         cache. that is the only place a retry can safely happen. */
      return new Response('التقرير اتقطع في النص وبيتعاد', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    }
    return json({ error: 'build_failed', message: 'معرفناش نكمّل التقرير: ' + String(e && e.message ? e.message : e) }, 500);
  }

  /* The submitted value is echoed only when it resolved to something the report can name: a domain,
     an email, a phone, or an entity the report identified. When nothing resolved, the answer says it
     found nothing and refers to the value without repeating it, because the echo is what turns a
     typed-by-mistake password into a leak: it puts the value back on the screen and into whatever
     reads the response. The same condition keeps it out of the cache, whose key carries the value. */
  const __norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const __resolvedTo = Boolean(
    (report.entity && report.entity.name && __norm(report.entity.name) !== __norm(q))
    || (report.registries && report.registries.gleif && report.registries.gleif.status === 'ok' && (report.registries.gleif.items || []).length)
    || (report.domain && report.domain.domain)
    || (report.identity && report.identity.kind && report.identity.kind !== 'name')
  );
  let body = JSON.stringify(report);
  if (!__resolvedTo && String(q || '').trim().length > 1) {
    const __shown = 'النص اللي اتكتب';
    body = body.split(JSON.stringify(String(q)).slice(1, -1)).join(__shown);
  }
  if (cache && __resolvedTo) {
    /* an unresolved value is not written anywhere: not to the cache, whose key would carry it,
       and not to any other store. If a passphrase gets through, it gets through and is dropped. */
    const put = cache.put(key, new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${CACHE_TTL}` } }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(put);
  }
  return new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-fark-cache': 'miss', 'cache-control': 'public, max-age=600' },
  });
}

/* One rule, used by the page and by this endpoint: what a due-diligence query can be, and what it
   cannot. A password is not a query, and the report must never carry one. */
const SECRET_SYMBOLS = /[!#$%^*=~`{}[\]|\\;"<>?]/;
function looksLikeSecret(v) {
  const s = String(v || '').trim();
  if (!s) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return false;
  /* a full URL is a query whatever it carries: a query string with ? and = is a link, not a secret */
  if (/^https?:\/\/\S+$/i.test(s)) return false;
  if (/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(s)) return false;
  const digits = s.replace(/[\s\-()+.]/g, '');
  if (/^\d+$/.test(digits) && digits.length >= 4 && digits.length <= 15) return false;
  if (SECRET_SYMBOLS.test(s)) return true;
  const words = s.split(/\s+/).filter(Boolean);
  /* eight, not four: five-word official names are ordinary in Arabic ("الهيئة العامة للرقابة
     المالية"), and refusing a real entity as a password fails the honest user. A passphrase of
     eight or more words in a company-lookup box is not a thing that happens. */
  if (words.length >= 8) return true;
  if (words.length === 1 && s.length >= 12 && /[a-z]/i.test(s) && /\d/.test(s) && s.indexOf('.') === -1) return true;
  return false;
}

function json(obj, status = 200, extraHeaders) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...(extraHeaders || {}) } });
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'geolocation=(), microphone=(), camera=()',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
};

function withSecurityHeaders(res) {
  try {
    const h = new Headers(res.headers);
    for (const k of Object.keys(SECURITY_HEADERS)) if (!h.has(k)) h.set(k, SECURITY_HEADERS[k]);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch (e) {
    return res;
  }
}

export default {
  async fetch(request, env, ctx) {
    const res = await handleRequest(request, env, ctx);
    return withSecurityHeaders(res);
  },
};

async function handleRequest(request, env, ctx) {
    const url = new URL(request.url);
    /* the package was renamed to farko. the old download paths stay alive as redirects:
       a page that prints a checksum next to a dead link reads as a broken product. */
    const PACKAGE_MOVED = {
      '/fark/latest.deb': '/farko/latest.deb',
      '/fark/latest.deb.sha256': '/farko/latest.deb.sha256',
    };
    if (PACKAGE_MOVED[url.pathname]) {
      return new Response(null, { status: 301, headers: { location: PACKAGE_MOVED[url.pathname] } });
    }
    /* the front door is the one-field page. everything else keeps its own URL: the old
       identifier pages, the lab, sources and the cli are unlinked from here, not removed. */
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return new Response(null, { status: 302, headers: { location: '/v2/one', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/api/lab') return jsonOut(labRun(), 200);
    if (url.pathname === '/api/sanctions') return handleSanctions(request, env);
    if (url.pathname === '/api/email') return handleEmail(request);
    if (url.pathname === '/api/phone') return handlePhone(request);
    if (url.pathname === '/api/name') return handleName(request, env);
    if (url.pathname === '/api/username') return handleUsername(request, env, ctx);
    if (url.pathname === '/api/report') {
      if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'method' }, 405);
      return handleApi(request, env, ctx);
    }
    if (url.pathname === '/api/watch') return handleWatch(request, env);
    if (url.pathname === '/api/share') {
      if (request.method === 'POST') return handleShareCreate(request, env);
      return handleShareGet(url, env);
    }
    if (url.pathname.startsWith('/r/') && url.pathname.length > 3) {
      /* one short link per shared report; the page itself is the normal reader */
      const assetUrl = new URL('/', url);
      return env && env.ASSETS ? env.ASSETS.fetch(new Request(assetUrl, request)) : fetch(new Request(assetUrl, request));
    }
    if (url.pathname === '/api/watch/run') return handleWatchRun(request, env);
    if (url.pathname === '/api/admin/grant') return handleAdminGrant(request, env);
    if (url.pathname === '/api/admin/mailbox') return handleAdminMailbox(request, env);
    if (url.pathname === '/api/extras') {
      /* the extra sources run in their own request: twelve public sources on top of a
         full report is what pushes a big entity past the free tier's CPU budget */
      const d = (url.searchParams.get('دومين') || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').slice(0, 120);
      const nm = (url.searchParams.get('name') || '').trim().slice(0, 120);
      const tg = (url.searchParams.get('tg') || '').trim().slice(0, 60);
      const socials = tg ? [{ platform: 'telegram', handle: tg }] : [];
      if (!d && !nm) return json({ error: 'missing_input', message: 'محتاجين دومين أو اسم.' }, 400);
      try {
        const items = await extraSources({ domain: { domain: d || null }, entity: { name: nm || d }, socials, meta: { query: nm || d } }, env);
        return json({ extraSources: items });
      } catch (e) {
        return json({ extraSources: [], error: 'extras_failed' }, 200);
      }
    }
    if (url.pathname === '/api/probe/engines') {
      const q = (url.searchParams.get('q') || 'jumia').slice(0, 60);
      const engines = await probeEngines(q);
      const extras = await probeExtras(q);
      return json({ ok: true, q, engines, extras });
    }
    if (url.pathname === '/api/domain/start') return domStart(request, env);
    if (url.pathname === '/api/domain/check') return domCheck(request, env);
    if (url.pathname === '/api/domain/report') return domReport(request, env);
    if (url.pathname === '/api/selfcheck') {
      try { return json(selfTest()); } catch (e) { return json({ error: 'selfcheck_failed', detail: String(e) }, 500); }
    }
    if (url.pathname === '/api/impersonation') {
      const d = (url.searchParams.get('دومين') || '').trim();
      if (!d) return json({ ok: false, error: 'محتاجين دومين' }, 400);
      const imp = await impersonationCheck(d).catch((e) => ({ status: 'failed', reason: String(e).slice(0, 80), checked: [], live: [] }));
      return json({ ok: true, domain: d, impersonation: imp });
    }
    if (url.pathname === '/api/monitor') {
      const feed = await monitorFeed(env).catch(() => null);
      if (!feed) return json({ ok: false, error: 'تغذية المتابعة ماتبنيتش' }, 502);
      return json({ ok: true, feed, centroids: PLACES, codes: CC });
    }
    if (url.pathname === '/api/connectors') {
      const q = (url.searchParams.get('q') || '').slice(0, 80).trim();
      if (!q) return json({ ok: false, error: 'no_query' }, 400);
      const only = (url.searchParams.get('only') || '').split(',').filter(Boolean);
      const list = await runConnectors(q, { domain: /\.[a-z]{2,}$/i.test(q) ? q : null, only: only.length ? only : null }, env);
      return json({ ok: true, q, connectors: list, contradictions: connectorContradictions(list, null) });
    }
    if (url.pathname === '/api/admin/connectors') {
      if (!env || !env.SUBS || !env.SUBS.list) return json({ ok: false, error: 'no_store' }, 503);
      const rows = [];
      const seen = await env.SUBS.list({ prefix: 'conn:' });
      for (const k of seen.keys || []) {
        const raw = await env.SUBS.get(k.name);
        if (raw) { try { rows.push(JSON.parse(raw)); } catch (e) {} }
      }
      rows.sort((a, b) => String(a.label).localeCompare(String(b.label)));
      return json({ ok: true, count: rows.length, connectors: rows });
    }
    if (url.pathname === '/api/probe/env') {
      const names = ['TAVILY_API_KEY', 'SERPER_API_KEY', 'BRAVE_API_KEY', 'SEARCH_API_KEY', 'ADMIN_PASSCODE', 'MAILJET_KEY', 'MAILJET_SECRET', 'PRICE_EGP', 'MAIL_DRY_RUN'];
      const set = {};
      for (const n of names) set[n] = Boolean(env && env[n]);
      return json({ ok: true, set });
    }
    if (url.pathname === '/api/probe/connectors') {
      const q = (url.searchParams.get('q') || 'fawry').slice(0, 60);
      return json({ ok: true, q, connectors: await probeConnectors(q) });
    }
    if (url.pathname === '/api/health') {
      return json({ ok: true, version: VERSION, time: new Date().toISOString() });
    }
    /* Egress probe, for measuring what this worker can actually reach from where it runs.
       Fixed hosts only, no parameters, so it cannot be used to fetch anything else. It exists
       because two registry APIs answer from a normal network and failed from the edge, and
       "works here" is not evidence about the edge. */
    if (url.pathname === '/api/diag/egress') {
      const targets = [
        ['wsystem', 'https://api.wsystem.dev/company?q=Deutsche%20Telekom&country=DE'],
        ['lemreveal', 'https://lemreveal.com/api/public/v1/search?q=Deutsche%20Telekom&country=DE'],
        ['gleif', 'https://api.gleif.org/api/v1/lei-records?page%5Bsize%5D=1'],
      ];
      const out = {};
      for (const [name, target] of targets) {
        const t0 = Date.now();
        try {
          const r = await timed(target, { headers: { 'user-agent': 'FARKO due diligence fark@shadowmap-bod.pages.dev', accept: 'application/json' } }, 8000);
          const body = await r.text().catch(() => '');
          out[name] = { status: r.status, ok: r.ok, ms: Date.now() - t0, bytes: body.length, head: body.slice(0, 120) };
        } catch (e) {
          out[name] = { error: String((e && e.message) || e).slice(0, 140), ms: Date.now() - t0 };
        }
      }
      return new Response(JSON.stringify({ build: BUILD_ID, at: new Date().toISOString(), egress: out }, null, 1), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    if (url.pathname === '/api/config') return handlePublicConfig(env);
    if (url.pathname === '/api/access') return handleAccess(url, env);
    if (url.pathname === '/api/subscribe') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return handleSubscribe(request, env);
    }
    if (url.pathname === '/api/admin/login') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return handleAdminLogin(request, env);
    }
    if (url.pathname === '/api/admin/list') return handleAdminList(request, env);
    if (url.pathname === '/api/admin/purge') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return handleAdminPurge(request, env);
    }
    if (url.pathname === '/api/admin/approve' || url.pathname === '/api/admin/reject') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return handleAdminDecision(request, env, url.pathname.endsWith('approve') ? 'approve' : 'reject');
    }
    if (url.pathname === '/api/admin/image') return handleAdminImage(request, env, url);
    if (url.pathname === '/api/verify/start') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return verifyStart(request, env);
    }
    if (url.pathname === '/api/verify/check') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      return verifyCheck(request, env);
    }
    if (url.pathname === '/api/email-signals') return emailSignals(request, env);
    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'not_found', message: 'مفيش نقطة كده.' }, 404);
    }
    if (env && env.ASSETS) {
      let res = await env.ASSETS.fetch(request);
      /* Pages serves /cli from cli.html at the edge, but an asset fetch inside the
         worker does not rewrite, so do it here before declaring a 404 */
      if (res.status === 404 && !/\.[a-z0-9]+$/i.test(url.pathname)) {
        try {
          const alt = await env.ASSETS.fetch(new Request(new URL(url.pathname.replace(/\/$/, '') + '.html', url).toString(), request));
          if (alt.ok) return alt;
        } catch (e) {}
      }
      if (res.status === 404) {
        try {
          const nf = await env.ASSETS.fetch(new Request(new URL('/404', url).toString(), request));
          if (nf.ok) {
            const h = new Headers(nf.headers);
            h.set('content-type', 'text/html; charset=utf-8');
            return new Response(nf.body, { status: 404, headers: h });
          }
        } catch (e) {
          return res;
        }
      }
      return res;
    }
    return new Response('Not found', { status: 404 });
  }

