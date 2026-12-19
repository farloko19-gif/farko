
/* ================================================== the rest of the catalogue
   One adapter per source, each with its own timeout, its own failure line and
   its own counter. A source that refused, closed its free tier or needs a key is
   printed as exactly that and never counts as one that searched and found nothing. */

CONNECTORS.push(
  {
    id: 'ripestat',
    label: 'RIPEstat (التوجيه)',
    kind: 'infrastructure',
    why: 'الشبكة اللي العنوان بتاعها',
    url: (q, ctx) => 'https://stat.ripe.net/data/prefix-overview/data.json?resource=' + encodeURIComponent((ctx && ctx.ip) || q),
    async run(q, ctx) {
      const target = (ctx && ctx.ip) || (/^\d+\.\d+\.\d+\.\d+$/.test(q) ? q : null);
      if (!target) return { status: 'not-applicable', note: 'مفيش عنوان في السؤال ده، فمفيش مسار ندور عليه' };
      const url = 'https://stat.ripe.net/data/prefix-overview/data.json?resource=' + encodeURIComponent(target);
      try {
        const r = await timed(url, { headers: { accept: 'application/json' } }, 7000);
        if (!r.ok) return { status: 'refused', note: 'RIPEstat answered HTTP ' + r.status };
        const d = await r.json();
        const d2 = (d && d.data) || {};
        const asns = d2.asns || [];
        const facts = [];
        if (d2.resource) facts.push(cf('ip', 'العنوان اللي اتسأل عنه', d2.resource));
        for (const a of asns.slice(0, 3)) {
          facts.push(cf('asn', 'نظام مستقل (AS)', 'AS' + a.asn + (a.holder ? ' · ' + a.holder : '')));
        }
        if (d2.prefix) facts.push(cf('prefix', 'announced prefix', d2.prefix));
        return { status: facts.length ? 'answered' : 'answered-empty', http: r.status, url, hits: facts.length, facts };
      } catch (e) { return { status: 'timed-out', note: 'RIPEstat did not answer within 7 s' }; }
    },
  },
  {
    id: 'peeringdb',
    label: 'PeeringDB',
    kind: 'infrastructure',
    why: 'الشبكة اللي ورا العنوان، زي ما المشغّل كاتبها',
    url: (q, ctx) => 'https://www.peeringdb.com/api/net?asn=' + encodeURIComponent(String((ctx && ctx.asn) || '').replace(/^AS/i, '')),
    async run(q, ctx) {
      const asn = String((ctx && ctx.asn) || '').replace(/^AS/i, '');
      if (!/^\d+$/.test(asn)) return { status: 'not-applicable', note: 'ماتحددش ASN للكيان ده، فمفيش سجل شبكة يتقرا' };
      const url = 'https://www.peeringdb.com/api/net?asn=' + asn;
      try {
        const r = await timed(url, { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, 7000);
        if (!r.ok) return { status: 'refused', note: 'PeeringDB answered HTTP ' + r.status };
        const d = await r.json();
        const n = (d && d.data && d.data[0]) || null;
        if (!n) return { status: 'answered-empty', note: 'PeeringDB holds no record for AS' + asn, url };
        const facts = [cf('asn', 'network', 'AS' + asn + ' · ' + (n.name || '')), cf('network', 'اسم الشبكة', String(n.name || ''))];
        if (n.org && n.org.name) facts.push(cf('network', 'operator', String(n.org.name)));
        if (n.info_traffic) facts.push(cf('network', 'traffic profile', String(n.info_traffic)));
        return { status: 'answered', http: r.status, url, hits: facts.length, facts };
      } catch (e) { return { status: 'timed-out', note: 'PeeringDB did not answer within 7 s' }; }
    },
  },
  {
    id: 'cisa-kev',
    label: 'CISA (الثغرات المستغلة المعروفة)',
    kind: 'vulnerability',
    why: 'السوفتوير اللي اتشاف هنا موجود في قايمة المستغلة؟',
    url: () => 'https://www.cisa.gov/sites/default/files/csv/known_exploited_vulnerabilities.csv',
    async run(q, ctx) {
      const products = (ctx && ctx.products) || [];
      if (!products.length) return { status: 'not-applicable', note: 'ماتشافش أي سوفتوير على الكيان ده، فمفيش حاجة نقارنها بقايمة المستغلة' };
      try {
        const r = await timed('https://www.cisa.gov/sites/default/files/csv/known_exploited_vulnerabilities.csv', { headers: { accept: 'text/csv', 'user-agent': CLIENT_UA } }, 9000);
        if (!r.ok) return { status: 'refused', note: 'the CISA list answered HTTP ' + r.status };
        const text = await r.text();
        const hits = [];
        for (const p of products.slice(0, 6)) {
          const needle = String(p).toLowerCase().split(':').pop().split('/').pop().replace(/[^a-z0-9 ]/g, ' ').trim().split(' ')[0];
          if (!needle || needle.length < 3) continue;
          const line = text.split('\n').find((l) => l.toLowerCase().indexOf(needle) !== -1);
          if (line) { const f = line.split(','); hits.push({ product: p, cve: f[0], vendor: f[1], name: f[3] }); }
        }
        return { status: hits.length ? 'answered' : 'answered-empty', url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog', hits: hits.length, facts: hits.slice(0, 3).map((h) => cf('kev', 'on the exploited list', h.cve + ' · ' + (h.vendor || '') + ' ' + (h.name || ''))), sample: hits };
      } catch (e) { return { status: 'timed-out', note: 'the CISA list did not answer within 9 s' }; }
    },
  },
  {
    id: 'epss',
    label: 'EPSS (FIRST)',
    kind: 'vulnerability',
    why: 'احتمال استغلال كل ثغرة قد إيه',
    url: () => 'https://api.first.org/data/v1/epss',
    async run(q, ctx) {
      const cves = (ctx && ctx.cves) || [];
      if (!cves.length) return { status: 'not-applicable', note: 'ماتحددش CVE للكيان ده، فمفيش درجة نجيبها' };
      const url = 'https://api.first.org/data/v1/epss?cve=' + encodeURIComponent(cves.slice(0, 8).join(','));
      try {
        const r = await timed(url, { headers: { accept: 'application/json' } }, 7000);
        if (!r.ok) return { status: 'refused', note: 'EPSS answered HTTP ' + r.status };
        const d = await r.json();
        const rows = (d && d.data) || [];
        return { status: rows.length ? 'answered' : 'answered-empty', url, hits: rows.length, facts: rows.slice(0, 4).map((x) => cf('epss', 'exploit probability', x.cve + ' · ' + Math.round(Number(x.epss) * 100) + '% · percentile ' + Math.round(Number(x.percentile) * 100))) };
      } catch (e) { return { status: 'timed-out', note: 'EPSS did not answer within 7 s' }; }
    },
  },
  {
    id: 'github',
    label: 'GitHub API العام',
    kind: 'package',
    why: 'المستودع العام اللي ورا حزمة أو براند',
    url: (q) => 'https://api.github.com/search/repositories?q=' + encodeURIComponent(q),
    async run(q) {
      const term = String(q).trim().split(/\s+/).slice(0, 3).join(' ');
      if (term.length < 3) return { status: 'not-applicable', note: 'the query is too short to search repositories' };
      const url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(term) + '&per_page=3';
      try {
        const r = await timed(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': CLIENT_UA } }, 7000);
        if (r.status === 403) return { status: 'refused', note: 'GitHub rate-limited this address (60 requests an hour without a key)' };
        if (!r.ok) return { status: 'refused', note: 'GitHub answered HTTP ' + r.status };
        const d = await r.json();
        const items = (d && d.items) || [];
        return { status: items.length ? 'answered' : 'answered-empty', url, hits: items.length, facts: items.slice(0, 3).map((x) => cf('repo', 'public repository', x.full_name + ' · ' + (x.stargazers_count || 0) + ' stars · updated ' + String(x.updated_at || '').slice(0, 10))) };
      } catch (e) { return { status: 'timed-out', note: 'GitHub did not answer within 7 s' }; }
    },
  },
  {
    id: 'nominatim',
    label: 'Nominatim (تحديد الموقع)',
    kind: 'geo',
    why: 'العنوان المنشور موجود فين فعلاً',
    url: (q) => 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q),
    async run(q, ctx) {
      const addr = (ctx && ctx.address) || null;
      if (!addr) return { status: 'not-applicable', note: 'no published address to geocode' };
      const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(addr);
      try {
        const r = await timed(url, { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, 7000);
        if (r.status === 429) return { status: 'refused', note: 'the geocoder rate-limited this run (one request a second)' };
        if (!r.ok) {
          /* Nominatim answers automated clients with 629 "Unknown Error", which is not an HTTP
             code: it is the geocoder refusing. The row says that, in words. */
          const nonStandard = Number(r.status) >= 600;
          return {
            status: 'refused',
            http: nonStandard ? null : r.status,
            note: nonStandard
              ? 'خدمة تحديد المواقع رفضت الطلب ده: ردت ' + httpStatusWords(r.status) + '. والعنوان ماتحددش موقعه.'
              : 'the geocoder answered ' + httpStatusWords(r.status),
          };
        }
        const d = await r.json();
        const first = (d && d[0]) || null;
        if (!first) return { status: 'answered-empty', note: 'خدمة تحديد الموقع مالاقتش مطابقة للعنوان المنشور', url };
        return { status: 'answered', url, hits: 1, facts: [cf('geo', 'geocoded address', first.display_name), cf('geo_point', 'coordinates', first.lat + ', ' + first.lon)] };
      } catch (e) { return { status: 'timed-out', note: 'the geocoder did not answer within 7 s' }; }
    },
  },
  {
    id: 'hackertarget',
    label: 'HackerTarget (بحث المضيفين)',
    kind: 'دومين',
    why: 'المضيفين اللي تاريخ الـ DNS العام لسه مسجلهم',
    url: (q, ctx) => 'https://api.hackertarget.com/hostsearch/?q=' + encodeURIComponent((ctx && ctx.domain) || q),
    async run(q, ctx) {
      const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
      if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده' };
      const url = 'https://api.hackertarget.com/hostsearch/?q=' + encodeURIComponent(domain);
      try {
        const r = await timed(url, { headers: { accept: 'text/plain', 'user-agent': CLIENT_UA } }, 7000);
        if (!r.ok) return { status: 'refused', note: 'HackerTarget answered HTTP ' + r.status };
        const text = (await r.text()).trim();
        if (/error|no records|API count exceeded/i.test(text)) return { status: 'refused', note: text.slice(0, 90) };
        const rows = text.split('\n').filter((l) => l.indexOf(',') !== -1);
        return { status: rows.length ? 'answered' : 'answered-empty', url, hits: rows.length, facts: rows.slice(0, 6).map((l) => { const [h, ip] = l.split(','); return cf('subdomain', 'استضافة في تاريخ DNS العام', h + (ip ? ' · ' + ip : '')); }) };
      } catch (e) { return { status: 'timed-out', note: 'HackerTarget did not answer within 7 s' }; }
    },
  },
);
