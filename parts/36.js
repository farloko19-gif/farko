/* ============================================================ public scans of a domain
   urlscan.io indexes scans that volunteers and researchers run against a site. One free call, no
   key: the search endpoint, newest first, with the total count beside the page of results.
   What it adds to the report, in one line: a public, timestamped record of what this site served
   to a visitor, and how far back that record goes. What it cannot prove: a scan is one moment,
   not the site's history, and no scan is not proof the site did not exist.

   The number this connector used to print was wrong: "أقدم فحص مفهرس" was the oldest of the five
   results it happened to fetch, which on any site with more than five scans is not the oldest
   scan at all. The endpoint has no sort parameter (sort=asc answers 403), and reaching the true
   oldest means one request per page of results. So the sample is made as large as the API allows
   (100), the sample size and the total are printed beside the date, and the label only claims
   "أقدم فحص مفهرس" when the sample actually covers every scan. */

/* == scans:begin == */
const SCAN_LIMITS = [
  'الفحص بيلتقط لحظة واحدة من الموقع، مش تاريخه: وجود فحص مش دليل إن الموقع شغال دلوقتي.',
  'مفيش فحص مش دليل إن الموقع مكنش موجود: الفحوصات دي عامة ومتطوعين اللي بيعملوها، ومش كل موقع بيتفحص.',
  'العنوان اللي شافه الفاحص هو عنوان السيرفر وقت الفحص، وممكن يكون شبكة توصيل مش السيرفر الأصلي.',
];

/* The section a reader sees. Every date carries the size of the sample it came from, and the
   oldest date is only called the oldest scan when the sample covered the whole set. */
function scansSection(sc, domain, domainBasis) {
  const data = (sc && sc.data) || {};
  const status = String((sc && sc.status) || 'not-run');
  const asked = ['not-run', 'not-asked-budget', 'not-applicable'].indexOf(status) === -1;
  const why = (sc && sc.note) || null;
  const out = {};
  const domField = domainBasisField(domain, domainBasis);
  if (domField) out.domain = domField;
  if (typeof data.total === 'number') {
    out.total = { status: 'computed', value: String(data.total), reason: 'عدد الفحوصات العامة المفهرسة للدومين في urlscan.io، ومش عدد فحوصات الدومين في الدنيا' };
  }
  if (data.newest) {
    out.newest = { status: 'found', value: data.newest, reason: 'أحدث فحص في العينة' + (data.newestUrl ? ' · ' + data.newestUrl : '') };
  }
  if (data.oldest) {
    out.oldest = data.oldestIsTrue
      ? { status: 'found', value: data.oldest, reason: 'أقدم فحص مفهرس: العينة غطت كل الفحوصات (' + data.sampleSize + ' من ' + data.total + ')' }
      : { status: 'computed', value: data.oldest, reason: 'أقدم فحص في العينة اللي اتقرت (' + data.sampleSize + ' من ' + data.total + ')، ومش أقدم فحص للدومين. الوصول للأقدم محتاج طلب لكل صفحة نتايج، والواجهة مابترجعش الفحوصات من الأقدم.' };
  }
  if (!asked) {
    out.total = { status: 'not-run-yet', value: 'urlscan ماتسألش', reason: why };
  } else if (status === 'answered-empty') {
    out.total = { status: 'not-found', value: 'مفيش فحص عام مفهرس', reason: why };
  } else if (status === 'refused' || status === 'timed-out') {
    out.total = { status: 'unavailable', value: 'ماتقريش', reason: why };
  }
  if (data.ips && data.ips.length) {
    out.ips = data.ips.slice(0, 3).map((ip) => ({ status: 'found', value: ip, reason: 'عنوان شافه الفاحص' }));
  }
  out.limits = SCAN_LIMITS;
  return out;
}

const scansConnector = {
  id: 'urlscan',
  label: 'urlscan.io (فحوصات عامة)',
  kind: 'archive',
  why: 'الموقع قدّم إيه لفاحص، وإمتى',
  url: (q, ctx) => 'https://urlscan.io/api/v1/search/?q=domain:' + encodeURIComponent((ctx && ctx.domain) || q) + '&size=100',
  async run(q, ctx) {
    const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
    if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده، فمفيش فحص يتقرا' };
    const url = 'https://urlscan.io/api/v1/search/?q=domain:' + encodeURIComponent(domain) + '&size=100';
    let r = null;
    try { r = await timed(url, { headers: { accept: 'application/json' } }, 8000, (ctx && ctx.reserved) || false); }
    catch (e) { return { status: 'timed-out', note: 'urlscan ماردّش في الوقت' }; }
    if (r.status === 429) return { status: 'refused', note: 'urlscan حدد الطلبات في التشغيل ده' };
    if (!r.ok) return { status: 'refused', note: 'urlscan رد ' + httpStatusWords(r.status) };
    let d = null;
    try { d = await r.json(); } catch (e) { return { status: 'refused', note: 'urlscan رد بحاجة مش JSON' }; }
    const res = (d && d.results) || [];
    if (!res.length) return { status: 'answered-empty', url, note: 'مفيش فحص عام مفهرس للدومين ده في urlscan' };
    const total = Number.isFinite(Number(d.total)) ? Number(d.total) : res.length;
    const times = res.map((x) => (x && x.task && x.task.time) || null).filter(Boolean).sort();
    const newest = times.length ? times[times.length - 1] : null;
    const oldest = times.length ? times[0] : null;
    const ips = [];
    for (const x of res) {
      const ip = x && x.page && x.page.ip;
      if (ip && ips.indexOf(ip) === -1) ips.push(ip);
    }
    const newestScan = res.find((x) => x && x.task && x.task.time === newest) || null;
    const data = {
      domain, total, sampleSize: res.length,
      newest: newest ? String(newest).slice(0, 10) : null,
      /* the link a reader can open is the scan result, not the page that was scanned */
      newestUrl: newestScan && newestScan._id ? 'https://urlscan.io/result/' + String(newestScan._id) + '/' : null,
      oldest: oldest ? String(oldest).slice(0, 10) : null,
      oldestIsTrue: total <= res.length,
      ips: ips.slice(0, 6),
    };
    const facts = [cf('scans', 'فحوصات عامة مفهرسة', String(total))];
    if (data.newest) facts.push(cf('scan_newest', 'أحدث فحص في العينة', data.newest));
    if (data.oldest) {
      facts.push(cf('scan_oldest', data.oldestIsTrue ? 'أقدم فحص مفهرس' : 'أقدم فحص في العينة',
        data.oldest + ' (' + res.length + ' من ' + total + ')'));
    }
    for (const ip of data.ips.slice(0, 3)) facts.push(cf('ip', 'العنوان اللي شافه الفاحص', ip));
    return { status: 'answered', http: r.status, url, hits: res.length, facts, data };
  },
};

/* It sits right behind the archive: the two answer the same question from different angles, and
   the budget is spent first-come. */
const SCANS_AT = (() => {
  const i = CONNECTORS.findIndex((c) => c.id === 'wayback');
  return i >= 0 ? i + 1 : 0;
})();
CONNECTORS.splice(SCANS_AT, 0, scansConnector);
/* == scans:end == */
