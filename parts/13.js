
/* ==================================== VERSION AND CVE CHECK (PASSIVE ONLY)
   What the site itself says it runs, compared with public CVE records. No scan,
   no probe, no request beyond reading the page the site already serves. */
const NVD_URL = 'https://services.nvd.nist.gov/rest/json/cves/2.0';

function versionFromServer(v) {
  const s = String(v || '');
  const m = s.match(/^([A-Za-z][A-Za-z0-9_.-]*)\/([0-9][0-9A-Za-z._-]*)/);
  if (m) return { product: m[1].toLowerCase(), version: m[2] };
  const w = s.match(/^([A-Za-z][A-Za-z0-9_.-]*)/);
  if (w) return { product: w[1].toLowerCase(), version: null };
  return null;
}

function severityOf(cve) {
  const m = cve.metrics || {};
  const pick = (m.cvssMetricV31 || m.cvssMetricV30 || m.cvssMetricV2 || [])[0];
  if (pick && pick.cvssData) return { score: pick.cvssData.baseScore, label: pick.cvssData.baseSeverity || (pick.cvssData.baseScore >= 9 ? 'CRITICAL' : pick.cvssData.baseScore >= 7 ? 'HIGH' : pick.cvssData.baseScore >= 4 ? 'MEDIUM' : 'LOW') };
  return { score: null, label: 'مش مذكور في السجل' };
}


/* version comparison and CPE range matching: a version inside a published range
   is a hit even when the description never spells the version out. */
function vTok(v) {
  const out = [];
  const s = String(v || '').toLowerCase().replace(/^v/, '');
  const m = s.match(/([0-9]+|[a-z]+)/g) || [];
  for (const t of m) out.push(/^[0-9]+$/.test(t) ? parseInt(t, 10) : t);
  return out;
}

function vcmp(a, b) {
  const x = vTok(a), y = vTok(b);
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i += 1) {
    const p = x[i], q = y[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (typeof p === 'number' && typeof q === 'number') { if (p !== q) return p < q ? -1 : 1; continue; }
    const ps = String(p), qs = String(q);
    const pn = parseInt(ps, 10), qn = parseInt(qs, 10);
    if (!isNaN(pn) && !isNaN(qn) && pn !== qn) return pn < qn ? -1 : 1;
    if (ps !== qs) return ps < qs ? -1 : 1;
  }
  return 0;
}

function cpeParts(criteria) {
  const p = String(criteria || '').split(':');
  if (/^cpe:2\.3:/.test(criteria)) return { vendor: p[3], product: p[4], version: p[5] };
  if (/^cpe:\//.test(criteria)) return { vendor: p[2], product: p[3], version: p[4] };
  return { vendor: null, product: null, version: null };
}

function matchOne(cpeMatch, product, version) {
  if (!cpeMatch || cpeMatch.vulnerable === false) return { seen: false, hit: false, ranged: false };
  const cp = cpeParts(cpeMatch.criteria);
  if (!cp.product || cp.product === '*' || cp.product === '-') return { seen: false, hit: false, ranged: false };
  if (cp.product !== product) return { seen: false, hit: false, ranged: false };
  const ranged = Boolean(cpeMatch.versionStartIncluding || cpeMatch.versionStartExcluding || cpeMatch.versionEndIncluding || cpeMatch.versionEndExcluding || (cp.version && cp.version !== '*' && cp.version !== '-'));
  if (cp.version && cp.version !== '*' && cp.version !== '-') {
    return { seen: true, hit: vcmp(version, cp.version) === 0, ranged: true };
  }
  if (!ranged) return { seen: true, hit: false, ranged: false };
  if (cpeMatch.versionStartIncluding && vcmp(version, cpeMatch.versionStartIncluding) < 0) return { seen: true, hit: false, ranged: true };
  if (cpeMatch.versionStartExcluding && vcmp(version, cpeMatch.versionStartExcluding) <= 0) return { seen: true, hit: false, ranged: true };
  if (cpeMatch.versionEndIncluding && vcmp(version, cpeMatch.versionEndIncluding) > 0) return { seen: true, hit: false, ranged: true };
  if (cpeMatch.versionEndExcluding && vcmp(version, cpeMatch.versionEndExcluding) >= 0) return { seen: true, hit: false, ranged: true };
  return { seen: true, hit: true, ranged: true };
}

function evaluateCve(cve, product, version) {
  let seen = false, hit = false, ranged = false;
  for (const conf of (cve.configurations || [])) {
    for (const node of (conf.nodes || [])) {
      for (const cm of (node.cpeMatch || [])) {
        const r = matchOne(cm, product, version);
        if (r.seen) seen = true;
        if (r.hit) hit = true;
        if (r.ranged) ranged = true;
      }
    }
  }
  return { seen, hit, ranged };
}

async function nvdKeyword(q) {
  const url = NVD_URL + '?keywordSearch=' + encodeURIComponent(q) + '&resultsPerPage=5';
  const res = await timed(url, { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, 9000);
  if (!res.ok) return { ok: false, status: res.status, url, items: [] };
  let d = null;
  try { d = JSON.parse(await res.text()); } catch (e) { return { ok: false, status: res.status, url, items: [] }; }
  const items = (d.vulnerabilities || []).slice(0, 5).map((v) => {
    const c = v.cve || {};
    const sev = severityOf(c);
    return {
      id: c.id,
      published: String(c.published || '').slice(0, 10),
      severity: sev.label,
      score: sev.score,
      summary: String(((c.descriptions || []).find((x) => x.lang === 'en') || {}).value || '').slice(0, 180),
      url: 'https://nvd.nist.gov/vuln/detail/' + c.id,
    };
  });
  return { ok: true, status: res.status, url, total: (d.totalResults || 0), items };
}


async function nvdProduct(product) {
  const url = NVD_URL + '?keywordSearch=' + encodeURIComponent(product) + '&resultsPerPage=200';
  const res = await timed(url, { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, 12000);
  if (!res.ok) return { ok: false, status: res.status, url, total: 0, vulns: [] };
  let d = null;
  try { d = JSON.parse(await res.text()); } catch (e) { return { ok: false, status: res.status, url, total: 0, vulns: [] }; }
  return { ok: true, status: res.status, url, total: d.totalResults || 0, vulns: d.vulnerabilities || [] };
}

function briefCve(cve) {
  const sev = severityOf(cve);
  return {
    id: cve.id,
    published: String(cve.published || '').slice(0, 10),
    severity: sev.label,
    score: sev.score,
    summary: String(((cve.descriptions || []).find((x) => x.lang === 'en') || {}).value || '').slice(0, 180),
    url: 'https://nvd.nist.gov/vuln/detail/' + cve.id,
  };
}

async function versionPosture(report, env) {
  const today = new Date().toISOString().slice(0, 10);
  const siteUrl = (report.site && report.site.url) || (report.identity && report.identity.website && report.identity.website.value) || null;
  const out = {
    readAt: today,
    headers: [],
    products: [],
    matches: [],
    method: 'مقارنة بسجلات عامة بس: ترويسات استجابة الموقع نفسه وبصمة البرمجيات اللي بينشرها Shodan، مقارنة بفهرس NVD العام. النسخة بتتطابق مع نطاقات CPE في كل سجل، مش مع صياغته، فالنسخة اللي جوه نطاق منشور بتتحسب حتى لو الوصف ماذكرهاش. مفيش فحص، ومفيش مسبار، ومفيش طلب أبعد من قراءة الصفحة اللي الموقع بيقدمها. ده مش اختبار اختراق ومش شهادة سلامة.',
    verdict: null,
  };
  if (!siteUrl) {
    out.verdict = 'مفيش موقع يتقرا، فمفيش نسخة اتقارنت. ومفيش حاجة بتتستنتج عن البرمجيات.';
    return out;
  }
  let res = null;
  try {
    res = await timed(siteUrl, { headers: { 'user-agent': CLIENT_UA, accept: 'text/html' } }, 9000);
  } catch (e) {
    out.verdict = 'الموقع ماردش دلوقتي، فمفيش ترويسة اتقرت. ومفيش حاجة بتتستنتج عن البرمجيات.';
    return out;
  }
  const h = res.headers;
  for (const name of ['server', 'x-powered-by', 'x-aspnet-version', 'x-generator', 'via']) {
    const v = h.get(name);
    if (!v) continue;
    out.headers.push({ name, value: String(v).slice(0, 120), source: siteUrl, date: today });
    const pv = versionFromServer(v);
    if (pv && pv.product) out.products.push({ product: pv.product, version: pv.version, from: 'header ' + name, source: siteUrl, date: today });
  }
  const sh = (report.connectors || []).find((c) => c.id === 'shodan-idb');
  if (sh && sh.status === 'answered') {
    const cpeFact = (sh.facts || []).find((f) => f.key === 'cpes');
    if (cpeFact) {
      for (const cpe of String(cpeFact.value).split(/,\s*/).filter(Boolean).slice(0, 4)) {
        const parts = cpe.split(':');
        let product = null, version = null;
        if (/^cpe:2\.3:/.test(cpe)) {
          product = parts[4] || null;
          version = parts[5] && parts[5] !== '*' ? parts[5] : null;
        } else if (/^cpe:\//.test(cpe)) {
          product = parts[3] || null;
          version = parts[4] && parts[4] !== '*' ? parts[4] : null;
        }
        if (product) out.products.push({ product: product.toLowerCase(), version, from: 'CPE منشور من Shodan', source: sh.url || 'https://internetdb.shodan.io/', date: today });
      }
    }
  }
  const seen = new Set();
  out.products = out.products.filter((p) => { const k = p.product + '|' + p.version; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!out.products.length) {
    out.verdict = 'النسخة مش معلنة: الموقع مابيذكرش نسخة برمجيات في ترويساته ومفيش بصمة اتنشرت، فمفيش حاجة تتطابق. وده مش تصريح بالسلامة.';
    return out;
  }
  const withVersion = out.products.filter((p) => p.version);
  const withoutVersion = out.products.filter((p) => !p.version);
  for (const p of withVersion.slice(0, 3)) {
    try {
      const r = await nvdProduct(p.product);
      if (!r.ok) {
        out.matches.push({ product: p.product, version: p.version, status: r.status === 403 || r.status === 429 ? 'rate-limited' : 'refused', note: 'فهرس NVD رد HTTP ' + r.status + '، فمفيش حاجة اتطابقت في التشغيل ده', url: r.url, source: 'NVD', date: today });
        continue;
      }
      const hits = [];
      const unparsed = [];
      let seenProduct = 0;
      for (const v of r.vulns) {
        const cve = v.cve || {};
        const ev = evaluateCve(cve, p.product, p.version);
        if (ev.seen) seenProduct += 1;
        if (ev.hit) hits.push(briefCve(cve));
        else if (ev.seen && !ev.ranged) unparsed.push(cve.id);
      }
      out.matches.push({
        product: p.product,
        version: p.version,
        status: hits.length ? 'matched' : 'no-hit',
        items: hits.slice(0, 8),
        hitCount: hits.length,
        unparsedCount: unparsed.length,
        unparsedIds: unparsed.slice(0, 8),
        considered: r.vulns.length,
        catalogueTotal: r.total,
        seenProduct,
        note: hits.length
          ? hits.length + ' سجل منشور بيغطي النسخة دي بنطاق CPE أو نسخة مطابقة. اتقيّم ' + r.vulns.length + ' of ' + r.total + ' سجل من الفهرس رجع للمنتج ده.'
          : 'مفيش سجل منشور بيغطي النسخة دي. اتقيّم ' + r.vulns.length + ' of ' + r.total + ' سجل من الفهرس رجع للمنتج ده. ' + (unparsed.length ? unparsed.length + ' سجل بيسمّي المنتج ده بس من غير نطاق مقروء آلياً، فبيتعرض على إنه مش قابل للمطابقة، مش إنه نضيف.' : 'كل سجل سمّى المنتج ده كان معاه نطاق نقدر نقيّمه.'),
        url: r.url,
        source: 'NVD',
        date: today,
      });
    } catch (e) {
      out.matches.push({ product: p.product, version: p.version, status: 'refused', note: 'معرفناش نوصل للفهرس العام', url: NVD_URL, source: 'NVD', date: today });
    }
  }
  out.osvNote = 'OSV.dev ماتسألش: بيفهرس منظومات حزم اللغات (npm وPyPI وGo وغيرها)، مش منتجات سيرفرات، فالسؤال عن اسم سيرفر لوحده هيطلع مطابقات مش منطبقة. وهو موصول كمصدر لبحث الحزم بس.';
  const matched = out.matches.filter((m) => m.status === 'matched').length;
  const unparsedTotal = out.matches.reduce((n, m) => n + (m.unparsedCount || 0), 0);
  if (!withVersion.length) {
    out.verdict = 'النسخة مش معلنة: ' + withoutVersion.map((p) => p.product).join(', ') + ' مذكور، بس مفيش نسخة منشورة، فمفيش حاجة تتطابق مع الفهرس العام. وده مش تصريح بالسلامة.';
    return out;
  }
  out.verdict = matched
    ? 'الفهرس العام عنده ' + matched + ' منتج بسجلات بتغطي النسخة دي. اللي معروض منشور، بدرجة خطورة وتاريخ: سبب تسأل المشغّل، مش دليل على إمكانية الاستغلال.'
    : 'مفيش سجل منشور بيغطي النسخة اللي الموقع بيعلنها' + (unparsedTotal ? '. ' + unparsedTotal + ' سجل بيسمّي المنتج بس من غير نطاق مقروء آلياً، فبيتعرضوا على إنهم مش قابلين للمطابقة بدل ما يتشالوا. القايمة ناقصة، مش فاضية.' : '. وده مش كلام إن البرمجيات آمنة.');
  return out;
}
