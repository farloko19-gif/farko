
/* ============================================================ CONNECTORS
   One adapter per source, registered in this single table. Each has its own
   timeout, its own failure line and its own label on the report. A source that
   refused, timed out or needs a key we do not have is printed as exactly that:
   it is never allowed to look like a source that searched and found nothing. */
const CONNECTOR_TIMEOUT = 6000;

function cDate() { return new Date().toISOString().slice(0, 10); }

function cf(key, label, value) { return { key, label, value }; }

const CONNECTORS = [
  {
    id: 'overpass',
    label: 'خرائط OpenStreetMap / Overpass',
    kind: 'map',
    why: 'اللي الخريطة نفسها مسجلاه عن الكيان ده',
    url: (q) => 'https://overpass.private.coffee/api/interpreter',
    async run(q, ctx) {
      const safe = String(q).replace(/["\\]/g, '').slice(0, 60);
      const hasPoint = ctx && typeof ctx.lat === 'number' && typeof ctx.lon === 'number';
      if (!hasPoint) return { status: 'not-applicable', note: 'التقرير مامعهوش إحداثيات للكيان ده، فسؤال الخريطة ماتشغّلش' };
      const query = '[out:json][timeout:12];nwr(around:6000,' + ctx.lat + ',' + ctx.lon + ')["name"~"' + safe + '",i];out center 8;';
      const body = 'data=' + encodeURIComponent(query);
      const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': CLIENT_UA };
      let res = null;
      let lastNote = null;
      /* one mirror, not two: a retry on a second mirror costs a subrequest out of a
         budget of 38, and the report says الخريطة ماردّتش rather than spending it */
      for (const ep of ['https://overpass.private.coffee/api/interpreter']) {
        try {
          res = await timed(ep, { method: 'POST', headers, body }, CONNECTOR_TIMEOUT);
        } catch (e) {
          lastNote = /abort|timeout/i.test(String(e)) ? 'مفيش رد في ' + CONNECTOR_TIMEOUT + ' ms' : String(e).slice(0, 80);
          res = null;
          continue;
        }
        if (res.ok) {
          const text = await res.text();
          if (/^\s*</.test(text)) { lastNote = 'خدمة الخريطة رجّعت صفحة خطأ بدل نتيجة (خدمتها العامة بتبقى مضغوطة كتير)'; res = null; continue; }
          let data = null;
          try { data = JSON.parse(text); } catch (e) { lastNote = 'الخريطة ردت بحاجة مش نتيجة خريطة'; res = null; continue; }
          const els = (data && data.elements) || [];
          const named = els.filter((e) => e.tags && (e.tags.name || e.tags['name:en']));
          const facts = [];
          if (named.length) {
            const first = named[0];
            facts.push(cf('osm_name', 'الاسم على الخريطة', first.tags.name || first.tags['name:en']));
            const street = [first.tags['addr:street'], first.tags['addr:city'], first.tags['addr:country']].filter(Boolean).join(', ');
            if (street) facts.push(cf('address', 'العنوان على الخريطة', street));
            if (first.tags.website) facts.push(cf('website', 'الموقع على الخريطة', first.tags.website));
            if (first.tags.operator) facts.push(cf('operator', 'المشغّل على الخريطة', first.tags.operator));
            facts.push(cf('osm_records', 'سجلات على الخريطة داخل 6 كم بالاسم ده', String(named.length)));
          }
          return { status: named.length ? 'answered' : 'answered-empty', http: res.status, url: ep, hits: named.length, facts, sample: named.slice(0, 3).map((e) => ({ name: e.tags.name || e.tags['name:en'], type: e.tags.amenity || e.tags.office || e.tags.shop || e.tags.building || null })) };
        }
        if (budgetAnswer(res)) { lastNote = 'متسألش: التقرير وصل لسقف طلباته قبل ما يتسأل المصدر ده'; continue; }
        if (res.status === 429) { lastNote = 'خدمة الخريطة حدّدت الطلبات في التشغيل ده'; continue; }
        lastNote = 'خدمة الخريطة ردت HTTP ' + res.status;
      }
      return { status: /timed out|no answer/.test(String(lastNote)) ? 'timed-out' : 'refused', note: lastNote || 'الخريطة ماردّتش' };
    },
  },
  {
    id: 'shodan-idb',
    label: 'Shodan InternetDB',
    kind: 'infrastructure',
    why: 'اللي ظاهر للعامة على العنوان اللي ورا الدومين',
    url: (q, ctx) => 'https://internetdb.shodan.io/<resolved ip of ' + (ctx && ctx.domain ? ctx.domain : q) + '>',
    async run(q, ctx) {
      const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
      if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده، فمفيش عنوان ندور عليه' };
      let ip = null;
      try {
        const dns = await timed('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(domain) + '&type=A', { headers: { accept: 'application/dns-json' } }, 6000);
        if (dns.ok) { const d = JSON.parse(await dns.text()); ip = ((d.Answer || []).find((a) => a.type === 1) || {}).data || null; }
      } catch (e) { ip = null; }
      if (!ip) return { status: 'answered-empty', note: 'الدومين ماردّش على عنوان دلوقتي، فمفيش حاجة ندور عليها' };
      const res = await timed('https://internetdb.shodan.io/' + encodeURIComponent(ip), { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, CONNECTOR_TIMEOUT);
      if (res.status === 404) return { status: 'answered-empty', http: 404, url: 'https://internetdb.shodan.io/' + ip, note: 'Shodan معندهوش سجل لـ' + ip };
      if (budgetAnswer(res)) return { status: 'not-asked-budget', http: null, url: 'https://internetdb.shodan.io/' + ip, note: 'متسألش: التقرير وصل لسقف طلباته قبل ما يتسأل المصدر ده' };
      if (!res.ok) return { status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, url: 'https://internetdb.shodan.io/' + ip, note: 'السؤال رد HTTP ' + res.status };
      let d = null;
      try { d = JSON.parse(await res.text()); } catch (e) { return { status: 'refused', http: res.status, note: 'السؤال رد بحاجة مش سجل' }; }
      const ports = d.ports || [];
      const facts = [cf('ip', 'العنوان اللي ورا الدومين', ip)];
      if (ports.length) facts.push(cf('open_ports', 'بورتات ظاهرة مفتوحة', ports.slice(0, 20).join(', ')));
      if ((d.hostnames || []).length) facts.push(cf('hostnames', 'أسماء مضيفين ظاهرة', d.hostnames.slice(0, 6).join(', ')));
      if ((d.cpes || []).length) facts.push(cf('cpes', 'بصمات برمجيات', d.cpes.slice(0, 4).join(', ')));
      if ((d.vulns || []).length) facts.push(cf('vulns', 'معرّفات ثغرات معروفة على العنوان ده', d.vulns.slice(0, 12).join(', ')));
      if ((d.tags || []).length) facts.push(cf('tags', 'وسوم على العنوان ده', d.tags.join(', ')));
      return { status: 'answered', http: res.status, url: 'https://internetdb.shodan.io/' + ip, hits: ports.length, facts, sample: { ip, ports: ports.slice(0, 10), vulns: (d.vulns || []).slice(0, 5) } };
    },
  },
  {
    id: 'rdap',
    label: 'RDAP (تسجيل الدومين)',
    kind: 'registry',
    why: 'مين سجّل الدومين وإمتى',
    url: (q, ctx) => 'https://rdap.org/domain/' + encodeURIComponent((ctx && ctx.domain) || q),
    async run(q, ctx) {
      const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
      if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده' };
      const res = await timed('https://rdap.org/domain/' + encodeURIComponent(domain), { headers: { accept: 'application/rdap+json, application/json', 'user-agent': CLIENT_UA } }, CONNECTOR_TIMEOUT);
      if (res.status === 404) return { status: 'answered-empty', http: 404, note: 'مفيش سجل للدومين في السجل العام: ' + domain };
      if (!res.ok) return { status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, note: 'سؤال السجل رد HTTP ' + res.status };
      let d = null;
      try { d = JSON.parse(await res.text()); } catch (e) { return { status: 'refused', http: res.status, note: 'السجل رد بحاجة مش سجل' }; }
      const ev = (d.events || []);
      const pick = (t) => (ev.find((e) => e.eventAction === t) || {}).eventDate || null;
      const facts = [cf('domain', 'الاسم المسجل', d.ldhName || domain)];
      if (pick('registration')) facts.push(cf('registered', 'تاريخ التسجيل', String(pick('registration')).slice(0, 10)));
      if (pick('expiration')) facts.push(cf('expires', 'التسجيل بينتهي', String(pick('expiration')).slice(0, 10)));
      if ((d.status || []).length) facts.push(cf('domain_status', 'حالة السجل', d.status.join(', ')));
      return { status: 'answered', http: res.status, hits: facts.length, facts, sample: { name: d.ldhName, registered: pick('registration'), expires: pick('expiration') } };
    },
  },
  {
    id: 'wikidata',
    label: 'Wikidata',
    kind: 'identity',
    why: 'سجل منظم شايل الاسم ده بالظبط',
    url: (q) => 'https://www.wikidata.org/w/api.php?action=wbsearchentities&language=en&limit=5&format=json&search=' + encodeURIComponent(q),
    async run(q) {
      const res = await timed('https://www.wikidata.org/w/api.php?action=wbsearchentities&language=en&limit=5&format=json&search=' + encodeURIComponent(q), {
        headers: { accept: 'application/json', 'user-agent': 'FARKO/1.0 (public-source due diligence; +https://shadowmap-bod.pages.dev)' },
      }, CONNECTOR_TIMEOUT);
      if (!res.ok) return { status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, note: 'Wikidata ردت HTTP ' + res.status + (res.status === 403 ? ' (بترفض العملاء المجهولين اللي من غير User-Agent باسم)' : '') };
      let d = null;
      try { d = JSON.parse(await res.text()); } catch (e) { return { status: 'refused', http: res.status, note: 'Wikidata ردت بحاجة مش نتيجة' }; }
      const hits = (d.search || []).map((s) => ({ id: s.id, label: s.label, description: s.description || '', url: 'https://www.wikidata.org/wiki/' + s.id }));
      const facts = [];
      if (hits.length) {
        facts.push(cf('wikidata', 'سجلات شايلة الاسم ده', String(hits.length)));
        const first = hits[0];
        if (first.description) facts.push(cf('description', 'Wikidata بتوصف ' + first.id, first.description));
      }
      return { status: hits.length ? 'answered' : 'answered-empty', http: res.status, hits: hits.length, facts, sample: hits.slice(0, 3) };
    },
  },
  {
    id: 'sec-edgar',
    label: 'SEC EDGAR (بحث النصوص الكاملة)',
    kind: 'filings',
    why: 'هل فيه إفصاح أمريكي بيذكر الكيان ده',
    url: (q) => 'https://efts.sec.gov/LATEST/search-index?q=' + encodeURIComponent('"' + q + '"'),
    async run(q) {
      const res = await timed('https://efts.sec.gov/LATEST/search-index?q=' + encodeURIComponent('"' + q + '"'), {
        headers: { accept: 'application/json', 'user-agent': 'FARKO due diligence fark@shadowmap-bod.pages.dev' },
      }, CONNECTOR_TIMEOUT);
      if (!res.ok) return { status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, note: 'EDGAR رد HTTP ' + res.status };
      let d = null;
      try { d = JSON.parse(await res.text()); } catch (e) { return { status: 'refused', http: res.status, note: 'EDGAR رد بحاجة مش نتيجة' }; }
      const total = ((d.hits || {}).total || {}).value || 0;
      const facts = [];
      if (total) facts.push(cf('sec_filings', 'إفصاحات أمريكية بتذكر النص ده', String(total)));
      return { status: total ? 'answered' : 'answered-empty', http: res.status, hits: total, facts, sample: { total } };
    },
  },
  {
    id: 'pypi',
    label: 'PyPI',
    kind: 'code',
    why: 'هل الاسم ده حزمة بايثون منشورة',
    url: (q) => 'https://pypi.org/pypi/' + encodeURIComponent(String(q).toLowerCase().replace(/\s+/g, '-')) + '/json',
    async run(q) {
      const slug = String(q).toLowerCase().replace(/\s+/g, '-');
      const res = await timed('https://pypi.org/pypi/' + encodeURIComponent(slug) + '/json', { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, CONNECTOR_TIMEOUT);
      if (res.status === 404) return { status: 'answered-empty', http: 404, note: 'مفيش حزمة بالاسم ' + slug };
      if (!res.ok) return { status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, note: 'PyPI ردت HTTP ' + res.status };
      let d = null;
      try { d = JSON.parse(await res.text()); } catch (e) { return { status: 'refused', http: res.status, note: 'PyPI ردت بحاجة مش سجل' }; }
      const info = (d && d.info) || {};
      const facts = [cf('pypi', 'الحزمة على PyPI', slug)];
      if (info.author) facts.push(cf('pypi_author', 'خانة المؤلف في الحزمة', String(info.author).slice(0, 80)));
      if (info.home_page) facts.push(cf('pypi_home', 'الصفحة الرئيسية في الحزمة', String(info.home_page).slice(0, 120)));
      return { status: 'answered', http: res.status, hits: 1, facts, sample: { name: slug, version: info.version || null, author: info.author || null } };
    },
  },
  {
    id: 'npm',
    label: 'سجل npm',
    kind: 'code',
    why: 'هل الاسم ده حزمة npm منشورة',
    url: (q) => 'https://registry.npmjs.org/' + encodeURIComponent(String(q).toLowerCase().replace(/\s+/g, '-')),
    async run(q) {
      const slug = String(q).toLowerCase().replace(/\s+/g, '-');
      const res = await timed('https://registry.npmjs.org/' + encodeURIComponent(slug), { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, CONNECTOR_TIMEOUT);
      if (res.status === 404) return { status: 'answered-empty', http: 404, note: 'مفيش حزمة بالاسم ' + slug };
      if (!res.ok) return { status: res.status === 429 ? 'rate-limited' : 'refused', http: res.status, note: 'npm رد HTTP ' + res.status };
      let d = null;
      try { d = JSON.parse(await res.text()); } catch (e) { return { status: 'refused', http: res.status, note: 'npm رد بحاجة مش سجل' }; }
      const latest = (d['dist-tags'] || {}).latest || null;
      const facts = [cf('npm', 'الحزمة على npm', d.name || slug)];
      if (latest) facts.push(cf('npm_version', 'آخر نسخة منشورة', latest));
      const maint = (d.maintainers || []).map((m) => m.name).filter(Boolean);
      if (maint.length) facts.push(cf('npm_maintainers', 'المشرفين اللي npm بتنشرهم', maint.slice(0, 4).join(', ')));
      return { status: 'answered', http: res.status, hits: 1, facts, sample: { name: d.name, latest, maintainers: maint.slice(0, 3) } };
    },
  },
  {
    id: 'opencorporates',
    label: 'OpenCorporates',
    kind: 'registry',
    why: 'سجلات تسجيل الشركات في ولايات قضائية مختلفة',
    fixedStatus: 'no-free-tier',
    note: 'OpenCorporates مابقاش فيه باقة API مجانية: صفحة المفتاح بقت بتودي للأسعار، وأرخص خطة بـ2,250 جنيه إسترليني في السنة. ماتشغّلش، ومفيش حاجة هنا متوقفة عليه.',
    url: (q) => 'https://api.opencorporates.com/v0.4/companies/search?q=' + encodeURIComponent(q),
  },
  {
    id: 'companieshouse',
    label: 'سجل الشركات البريطاني (Companies House)',
    kind: 'registry',
    why: 'تسجيل الشركات في بريطانيا',
    fixedStatus: 'closed',
    note: 'التسجيل في Companies House بقى محتاج GOV.UK One Login برقم موبايل بريطاني، وده مش نقدر نكمله. ماتشغّلش. صفحة البحث العامة سايبينها لينك لو حبيت تشوف بنفسك.',
    url: (q) => 'https://api.company-information.service.gov.uk/search/companies?q=' + encodeURIComponent(q),
  },
];

function connectorLine(c) {
  const bits = [c.label, 'اتقرا في ' + (c.readAt || cDate())];
  if (c.status === 'answered') bits.push(c.hits + ' سجل');
  else if (c.status === 'answered-empty') bits.push('رد، مفيش سجل');
  else if (c.status === 'refused') bits.push('رفض — ' + (c.note || 'المصدر ماردّش'));
  else if (c.status === 'rate-limited') bits.push('حدّد الطلبات — المصدر رفض التشغيل ده، ومفيش حاجة اتقرت');
  else if (c.status === 'timed-out') bits.push('الوقت خلص بعد ' + (c.timeoutMs || CONNECTOR_TIMEOUT) + ' مللي ثانية، ومفيش حاجة اتقرت');
  else if (c.status === 'needs-key') bits.push('ماتشغّلش — محتاج مفتاح مش معانا');
  else if (c.status === 'no-free-tier') bits.push('ماتشغّلش — مفيش باقة مجانية');
  else if (c.status === 'closed') bits.push('ماتشغّلش — مقفول ورا تسجيل دخول مش نقدر نكمله');
  else if (c.status === 'unavailable') bits.push('ماتشغّلش — مش متاح لينا');
  else if (c.status === 'no-open-api') bits.push('ماتشغّلش — مفيش واجهة مفتوحة');
  else if (c.status === 'not-applicable') bits.push('ماتشغّلش — ' + (c.note || 'مش منطبق على السؤال ده'));
  else bits.push('ماتشغّلش — ' + (c.note || 'no result'));
  if (c.url) bits.push(c.url);
  return bits.join(' · ');
}

/* counters: one row per source in KV, so a source that quietly stopped
   answering shows up as a number instead of going unnoticed. */
async function bumpConnector(env, c) {
  if (!env || !env.SUBS || !env.SUBS.get) return;
  const key = 'conn:' + c.id;
  try {
    const raw = await env.SUBS.get(key);
    const rec = raw ? JSON.parse(raw) : { id: c.id, label: c.label, answered: 0, empty: 0, refused: 0, timeout: 0, skipped: 0, runs: 0 };
    rec.label = c.label;
    rec.runs += 1;
    if (c.status === 'answered') rec.answered += 1;
    else if (c.status === 'answered-empty') rec.empty += 1;
    else if (c.status === 'timed-out') rec.timeout += 1;
    else if (c.status === 'refused' || c.status === 'rate-limited') rec.refused += 1;
    else rec.skipped += 1;
    rec.lastAt = new Date().toISOString();
    rec.lastStatus = c.status;
    /* a duration exists only where a call happened: a source that was not asked keeps the
       previous value instead of being stamped with a zero that reads like a measurement */
    if (typeof c.ms === 'number') rec.lastMs = c.ms;
    await env.SUBS.put(key, JSON.stringify(rec));
  } catch (e) { /* a counter must never break a report */ }
}

async function runConnectors(q, ctx, env) {
  const only = (ctx && ctx.only) || null;
  const out = await Promise.all(CONNECTORS.map(async (c) => {
    const started = Date.now();
    const base = { id: c.id, label: c.label, kind: c.kind, why: c.why, readAt: cDate(), timeoutMs: CONNECTOR_TIMEOUT };
    let url = null;
    try { url = c.url ? c.url(q, ctx || {}) : null; } catch (e) { url = null; }
    if (only && only.indexOf(c.id) === -1) return { ...base, url, status: 'not-run', note: 'ماتطلبش في التشغيل ده' };
    if (c.fixedStatus) return { ...base, url, status: c.fixedStatus, note: c.note, ms: null, facts: [], line: connectorLine({ ...base, url, status: c.fixedStatus, note: c.note }) };
    /* a source that answered is kept at the edge for half an hour, so a report that
       was killed mid-build and retried re-uses it instead of asking again. Its own
       readAt travels with it: the line still shows the date it was read. */
    if (subsLeft() <= 0) {
      return { ...base, url, status: 'not-run', ms: null, facts: [], note: 'التقرير ده كان سأل ' + SUBS_BUDGET + ' مصدر عام قبله ووصل لسقف الطلبات، فالمصدر ده ماتسألش. ده مصدر ماتشغّلش، مش مصدر مالاقاش حاجة.', line: connectorLine({ ...base, url, status: 'not-run', note: 'متسألش: التقرير وصل لميزانية مصادره وهي ' + SUBS_BUDGET }) };
    }
    const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
    const ckey = cache && !only ? new Request('https://fark.internal/conn/' + c.id + '/' + qkey(q)) : null;
    if (cache && ckey) {
      try {
        const hit = await cache.match(ckey);
        if (hit) {
          const saved = await hit.json();
          if (saved && saved.status) return { ...saved, cached: true };
        }
      } catch (e) { /* a miss is the normal case */ }
    }
    try {
      /* whether any source had already been turned away by the budget before this one started:
         a connector that swallowed a budget error in its own catch can only be told apart from a
         provider refusal by that before/after */
      const blockedBefore = budgetRefused();
      const r = await c.run(q, ctx || {});
      const entry = { ...base, ...r, url: r.url || url, ms: Date.now() - started, facts: r.facts || [] };
      /* The connector that was in flight when the budget ran out is the one case its own catch
         cannot tell apart: it sees an error and reports a timeout. The budget flag turns it into
         what it actually was, and only for the source that was in flight at that moment. */
      if (!blockedBefore && budgetRefused() && !entry.http && (entry.status === 'timed-out' || entry.status === 'refused')) {
        entry.status = 'not-asked-budget';
        entry.http = null;
        entry.note = budgetWasHit()
          ? 'متسألش: وصلنا سقف الطلبات وإحنا بنسأل المصدر ده، فمفيش إجابة منه اتقرت'
          : 'متسألش: الطلبات الباقية كانت محجوزة لمرحلة تانية، فالمصدر ده ماتسألش. ده مصدر ماتشغّلش، مش مصدر رفض';
      }
      if (entry.status === 'timed-out' || /abort|timeout/i.test(String(entry.note || ''))) { entry.status = 'timed-out'; entry.note = 'مفيش رد في ' + CONNECTOR_TIMEOUT + ' ms'; }
      entry.line = connectorLine(entry);
      if (cache && ckey && (entry.status === 'answered' || entry.status === 'answered-empty')) {
        try { await cache.put(ckey, new Response(JSON.stringify(entry), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=1800' } })); } catch (e) {}
      }
      return entry;
    } catch (e) {
      if (isBudgetError(e)) {
        const entry = { ...base, url, status: 'not-asked-budget', http: null, ms: Date.now() - started, facts: [], note: BUDGET_NOTE };
        entry.line = connectorLine(entry);
        return entry;
      }
      const aborted = String(e && e.name) === 'AbortError' || /abort|timeout/i.test(String(e));
      const entry = { ...base, url, status: aborted ? 'timed-out' : 'refused', ms: Date.now() - started, facts: [], note: aborted ? 'مفيش رد في ' + CONNECTOR_TIMEOUT + ' ms' : String(e && e.message ? e.message : e).slice(0, 120) };
      entry.line = connectorLine(entry);
      return entry;
    }
  }));
  /* the counters are bookkeeping, not part of the answer: they were written one
     after another, 23 sequential key-value round trips on every report. They run
     together now, which costs one round trip of wall time instead of 23. */
  await Promise.all(out.map((c) => bumpConnector(env, c).catch(() => null)));
  return out;
}

/* two sources disagreeing is a contradiction, never a silent pick */
function connectorContradictions(list, report) {
  const byKey = new Map();
  for (const c of list || []) {
    for (const f of c.facts || []) {
      if (!f || !f.value) continue;
      const k = f.key;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push({ source: c.label, value: String(f.value), url: c.url, date: c.readAt });
    }
  }
  if (report && report.website) {
    if (!byKey.has('website')) byKey.set('website', []);
    byKey.get('website').push({ source: 'this report', value: String(report.website), url: report.website, date: cDate() });
  }
  const out = [];
  for (const [key, vals] of byKey) {
    const uniq = [...new Set(vals.map((v) => v.value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase()))];
    if (uniq.length > 1) out.push({ field: key, values: vals, note: 'مصدرين مختلفين في الخانة دي. الاتنين معروضين، ومفيش حاجة اتاختارت.' });
  }
  return out;
}
