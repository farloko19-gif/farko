
/* ==================================================================== sources
   The free source registry, and the keyless sanctions check that uses it.
   Every entry carries the same four things the report needs: the category, the
   live state we measured, the rate limit the operator publishes, and the terms
   line. A source that needs a key says so and carries its signup URL. */

const FARK_SOURCES = [
  { id: 'icij-offshore', label: 'ICIJ Offshore Leaks Database (شركات بس)', cat: 'registry', url: 'https://offshoreleaks.icij.org/pages/database', live: 'live', http: 200, bytes: 27456981, limit: 'تنزيل مجمّع، من غير مفتاح؛ الأداة بتيجي بفهرس للشركات بس مقسوم بالحرف الأول', terms: 'قاعدة البيانات ODbL، والمحتوى CC BY-SA؛ ولازم ذكر ICIJ في كل نتيجة', key: false, note: 'شركات بس، وده قرار: الاسم والاختصاص ومعرّف العقدة والمجموعة والسنة. مفيش مسؤولين ولا عناوين ولا علاقات.' },
  { id: 'ofac-sdn', label: 'قايمة OFAC SDN (الخزانة الأمريكية)', cat: 'sanctions', url: 'https://www.treasury.gov/ofac/downloads/sdn.csv', live: 'live', http: 200, bytes: 5868001, limit: 'مفيش حد منشور؛ ملف مجمّع، بيتحدّث يومياً', terms: 'عمل حكومي أمريكي، ملك عام', key: false, note: 'الملف المجمّع بينزل من شبكة عادية بس ماردّش على حافة العامل في التشغيل ده، ففحص التقرير بيقول إنه ماتشغّلش بدل ما يخمّن' },
  { id: 'ofac-cons', label: 'قايمة OFAC المجمعة (غير SDN)', cat: 'sanctions', url: 'https://www.treasury.gov/ofac/downloads/consolidated/cons_prim.csv', live: 'live', http: 200, bytes: 268568, limit: 'مفيش حد منشور؛ ملف مجمّع', terms: 'عمل حكومي أمريكي، ملك عام', key: false },
  { id: 'un-cons', label: 'قايمة مجلس الأمن المجمعة', cat: 'sanctions', url: 'https://scsanctions.un.org/resources/xml/en/consolidated.xml', live: 'live', http: 200, bytes: 2186460, limit: 'مفيش حد منشور؛ XML مجمّع', terms: 'مستند عام للأمم المتحدة', key: false },
  { id: 'eu-fsd', label: 'قايمة العقوبات المالية الأوروبية المجمعة', cat: 'sanctions', url: 'https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=token-2017', live: 'refused', http: 307, bytes: 0, limit: 'مفيش حد منشور', terms: 'قرار إعادة استخدام أوروبي 2011/833/EU', key: false, note: 'نقطة الملف العام بترد 307 ومش بتقدم الـCSV لجهاز من غير جلسة' },
  { id: 'opensanctions', label: 'OpenSanctions (عقوبات وأشخاص سياسيين مجمّعين)', cat: 'sanctions', url: 'https://api.opensanctions.org/search/default', live: 'live', http: 200, bytes: 0, limit: 'باقة مجانية بمفتاح: حصة رصيد شهرية صغيرة', terms: 'البيانات CC-BY-NC؛ وشروط الواجهة على موقعهم', key: true, signup: 'https://www.opensanctions.org/api/', note: 'المفتاح معانا وسؤال حي أكد إنه شغال؛ تغطية الأشخاص السياسيين بتيجي من هنا، وفهرس OFAC والأمم المتحدة اللي من غير مفتاح بيغطي القوايم نفسها' },
  { id: 'gleif', label: 'سجل GLEIF للـLEI', cat: 'registry', url: 'https://api.gleif.org/api/v1/lei-records', live: 'live', http: 200, bytes: 2931, limit: 'من غير مفتاح؛ خليك مؤدب، كام طلب في الثانية', terms: 'CC0 1.0', key: false },
  { id: 'sec-edgar', label: 'إفصاحات SEC EDGAR', cat: 'registry', url: 'https://data.sec.gov/submissions/', live: 'live', http: 200, bytes: 163517, limit: '10 طلبات في الثانية؛ ولازم User-Agent', terms: 'ملك عام أمريكي', key: false },
  { id: 'opencorporates', label: 'OpenCorporates', cat: 'registry', url: 'https://api.opencorporates.com/v0.4/companies/search', live: 'no-free-tier', http: 401, bytes: 0, limit: 'مفيش باقة API مجانية خلاص: صفحة المفتاح بقت بتودي للأسعار، وأرخص خطة API بـ2,250 جنيه إسترليني في السنة', terms: 'شروط API مدفوعة؛ وممنوع إعادة البيع', key: true, note: 'الأداة مش لازم تعتمد على المصدر ده: الوصلة بتفضل، والتقرير بيقول إن الفحص محتاج خطة مدفوعة، ومفيش حاجة مبنية عليه' },
  { id: 'companieshouse', label: 'سجل الشركات البريطاني (Companies House)', cat: 'registry', url: 'https://api.company-information.service.gov.uk/search/companies', live: 'closed', http: 401, bytes: 0, limit: 'مقفول علينا: التسجيل بقى محتاج GOV.UK One Login برقم موبايل بريطاني', terms: 'البيانات برخصة الحكومة المفتوحة v3', key: true, note: 'صفحة البحث العامة سايبينها لينك لفحص يدوي؛ ومفيش اعتماد آلي عليها' },
  { id: 'rdap', label: 'RDAP (سجلات الدومين في السجل)', cat: 'infrastructure', url: 'https://rdap.verisign.com/com/v1/domain/', live: 'live', http: 200, bytes: 2822, limit: 'من غير مفتاح؛ كل سجل وليه حد طلباته', terms: 'بروفايل RDAP بتاع ICANN، بيانات سجل عامة', key: false },
  { id: 'rdap-pir', label: 'RDAP (النطاقات الأعلى التانية)', cat: 'infrastructure', url: 'https://rdap.publicinterestregistry.org/rdap/domain/', live: 'live', http: 200, bytes: 7261, limit: 'من غير مفتاح؛ كل سجل وليه حد طلباته', terms: 'بروفايل RDAP بتاع ICANN', key: false },
  { id: 'doh', label: 'DNS عبر HTTPS (Cloudflare)', cat: 'infrastructure', url: 'https://cloudflare-dns.com/dns-query', live: 'live', http: 200, bytes: 249, limit: 'من غير مفتاح؛ محتاج ترويسة accept للـJSON', terms: 'محلل عام، من غير مفتاح', key: false },
  { id: 'crtsh', label: 'شفافية الشهادات عند crt.sh', cat: 'infrastructure', url: 'https://crt.sh/?output=json', live: 'flaky', http: 502, bytes: 0, limit: 'من غير مفتاح؛ النسخة العامة بتبقى مضغوطة كتير', terms: 'خدمة عامة مجانية', key: false, note: 'رد 502 مرتين ورا بعض وقت الفحص؛ بنعتبره متقطع، مش مصدر مالاقاش حاجة' },
  { id: 'hackertarget', label: 'HackerTarget (بحث المضيفين)', cat: 'infrastructure', url: 'https://api.hackertarget.com/hostsearch/', live: 'live', http: 200, bytes: 57, limit: 'باقة مجانية: 50 استعلام في اليوم لكل IP', terms: 'باقة مجانية للاستخدام غير التجاري', key: false },
  { id: 'ripestat', label: 'RIPEstat (ASN والتوجيه)', cat: 'infrastructure', url: 'https://stat.ripe.net/data/prefix-overview/data.json', live: 'live', http: 200, bytes: 986, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'شروط RIPE NCC، مجاني للبحث', key: false },
  { id: 'peeringdb', label: 'PeeringDB', cat: 'infrastructure', url: 'https://www.peeringdb.com/api/net', live: 'live', http: 200, bytes: 1768, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'البيانات CC-BY 4.0', key: false },
  { id: 'shodan-idb', label: 'Shodan InternetDB', cat: 'infrastructure', url: 'https://internetdb.shodan.io/', live: 'live', http: 200, bytes: 133, limit: 'من غير مفتاح؛ سؤال واحد لكل عنوان', terms: 'مجاني، من غير مفتاح، حسب موقعهم', key: false },
  { id: 'nvd', label: 'NVD (فهرس CVE بتاع NIST)', cat: 'vulnerability', url: 'https://services.nvd.nist.gov/rest/json/cves/2.0', live: 'live', http: 200, bytes: 87139, limit: 'من غير مفتاح: 5 طلبات كل 30 ثانية؛ وبمفتاح: 50 كل 30 ثانية', terms: 'عمل حكومي أمريكي، ملك عام', key: false },
  { id: 'cisa-kev', label: 'CISA (الثغرات المستغلة المعروفة)', cat: 'vulnerability', url: 'https://www.cisa.gov/sites/default/files/csv/known_exploited_vulnerabilities.csv', live: 'live', http: 200, bytes: 1209550, limit: 'مفيش حد منشور؛ ملف مجمّع', terms: 'عمل حكومي أمريكي، ملك عام', key: false },
  { id: 'epss', label: 'EPSS (توقع الاستغلال من FIRST)', cat: 'vulnerability', url: 'https://api.first.org/data/v1/epss', live: 'live', http: 200, bytes: 203, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'شروط FIRST، مجاني', key: false },
  { id: 'osv', label: 'OSV.dev (ثغرات المصادر المفتوحة)', cat: 'vulnerability', url: 'https://api.osv.dev/v1/query', live: 'live', http: 200, bytes: 5684, limit: 'من غير مفتاح؛ POST لحزمة واحدة في كل نداء', terms: 'Apache-2.0 / CC-BY', key: false },
  { id: 'circl', label: 'بحث CVE عند CIRCL', cat: 'vulnerability', url: 'https://cve.circl.lu/api/cve/', live: 'live', http: 200, bytes: 19062, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'مجاني، CIRCL', key: false },
  { id: 'urlhaus', label: 'abuse.ch URLhaus', cat: 'vulnerability', url: 'https://urlhaus-api.abuse.ch/v1/', live: 'unavailable', http: 401, bytes: 0, limit: 'مقفول علينا: تسجيل الدخول ورا Turnstile مش بيشتغل هنا، ولينك الإيميل مابيوصلش', terms: 'سياسة الاستخدام العادل بتاعة abuse.ch', key: true, note: 'الوصلة سايبينها من غير مفتاح، فالمصدر بيشتغل يوم ما مفتاح يتصدر' },
  { id: 'threatfox', label: 'abuse.ch ThreatFox', cat: 'vulnerability', url: 'https://threatfox-api.abuse.ch/api/v1/', live: 'unavailable', http: 401, bytes: 0, limit: 'مقفول علينا: تسجيل الدخول ورا Turnstile مش بيشتغل هنا، ولينك الإيميل مابيوصلش', terms: 'سياسة الاستخدام العادل بتاعة abuse.ch', key: true, note: 'الوصلة سايبينها من غير مفتاح، فالمصدر بيشتغل يوم ما مفتاح يتصدر' },
  { id: 'malwarebazaar', label: 'abuse.ch MalwareBazaar', cat: 'vulnerability', url: 'https://mb-api.abuse.ch/api/v1/', live: 'unavailable', http: 401, bytes: 0, limit: 'مقفول علينا: تسجيل الدخول ورا Turnstile مش بيشتغل هنا، ولينك الإيميل مابيوصلش', terms: 'سياسة الاستخدام العادل بتاعة abuse.ch', key: true, note: 'الوصلة سايبينها من غير مفتاح، فالمصدر بيشتغل يوم ما مفتاح يتصدر' },
  { id: 'wayback', label: 'فهرس CDX بتاع Wayback Machine', cat: 'archive', url: 'http://web.archive.org/cdx/search/cdx', live: 'live', http: 200, bytes: 196, limit: 'من غير مفتاح؛ استخدمه برفق، بيحدد الطلبات بقسوة', terms: 'أرشيف عام مجاني', key: false },
  { id: 'urlscan', label: 'بحث urlscan.io', cat: 'archive', url: 'https://urlscan.io/api/v1/search/', live: 'live', http: 200, bytes: 184369, limit: 'من غير مفتاح: 100 بحث في اليوم، والنتايج عامة', terms: 'باقة مجانية، فحوصات عامة', key: false },
  { id: 'gdelt', label: 'فهرس أخبار GDELT', cat: 'archive', url: 'https://api.gdeltproject.org/api/v2/doc/doc', live: 'live', http: 200, bytes: 488, limit: 'من غير مفتاح؛ بيحدد الطلبات المتقطعة بـ429', terms: 'مجاني، بشروط GDELT', key: false },
  { id: 'commoncrawl', label: 'فهرس Common Crawl', cat: 'archive', url: 'https://index.commoncrawl.org/', live: 'refused', http: 0, bytes: 0, limit: 'من غير مفتاح؛ مضيف الفهرس ماردّش على الشبكة دي', terms: 'شروط Common Crawl، مجاني', key: false, note: 'مفيش رد من الشبكة دي على http ولا https وقت الفحص' },
  { id: 'npm', label: 'سجل npm', cat: 'package', url: 'https://registry.npmjs.org/', live: 'live', http: 200, bytes: 823570, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'بيانات وصفية عامة للسجل', key: false },
  { id: 'pypi', label: 'واجهة PyPI للـJSON', cat: 'package', url: 'https://pypi.org/pypi/', live: 'live', http: 200, bytes: 192973, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'بيانات وصفية عامة للسجل', key: false },
  { id: 'depsdev', label: 'deps.dev', cat: 'package', url: 'https://api.deps.dev/v3alpha/', live: 'live', http: 200, bytes: 66083, limit: 'من غير مفتاح؛ استخدام عادل', terms: 'بيانات وصفية عامة، Google', key: false },
  { id: 'github', label: 'GitHub API العام', cat: 'package', url: 'https://api.github.com/', live: 'live', http: 200, bytes: 6595, limit: 'من غير مفتاح: 60 طلب في الساعة لكل IP', terms: 'مستودعات عامة بس', key: false },
  { id: 'overpass', label: 'OpenStreetMap Overpass', cat: 'geo', url: 'https://overpass.private.coffee/api/interpreter', live: 'flaky', http: 200, bytes: 634, limit: 'من غير مفتاح؛ بنستخدم مرآتين عامتين، واحدة بديلة', terms: 'ODbL 1.0، ولازم ذكر المصدر', key: false, note: 'النقطة الأساسية الوقت خلص عليها من الشبكة دي؛ والمرايا ردّت' },
  { id: 'nominatim', label: 'خدمة تحديد المواقع Nominatim', cat: 'geo', url: 'https://nominatim.openstreetmap.org/search', live: 'live', http: 200, bytes: 415, limit: 'من غير مفتاح؛ طلب واحد في الثانية، ولازم User-Agent', terms: 'ODbL 1.0، ولازم ذكر المصدر', key: false },
  { id: 'wikidata', label: 'واجهة Wikidata وSPARQL', cat: 'geo', url: 'https://query.wikidata.org/sparql', live: 'live', http: 200, bytes: 191, limit: 'من غير مفتاح؛ لازم User-Agent، وSPARQL محدد الطلبات', terms: 'CC0 1.0', key: false },
];

/* the keyless sanctions screen: read the local index the scheduled job builds,
   never the network. The index carries the date it was generated, and a copy
   older than MAX_AGE_DAYS is reported as a check that did not run, never as
   clean. */
const SANCTIONS_MAX_AGE_DAYS = 30;

/* The index is read and prepared ONCE per worker instance, not once per request.
   Preparing it means normalising every name, alias and address into a match key,
   which is the expensive part: 20,625 entries with their alternates is about
   50,000 strings through two regexes. Doing that per request is what put the
   worker over its CPU limit on name-shaped queries. The prepared form is held in
   one promise, and the promise is dropped if it fails so a later request retries.
   Nothing here is keyed by query: one copy serves every query in the instance. */
let __sanctionsPrepared = null;

function sanctionKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function sanctionsPrepared() {
  if (!__sanctionsPrepared) {
    __sanctionsPrepared = (async () => {
      const index = await loadSanctionsIndex();
      /* the index is built with its match keys already in it (k, ak, adk), so this
         pass is a copy, not 50,000 normalisations. The keys are written by the build
         script with exactly this function's rules; a file without them still works,
         it just pays the normalisation again. */
      const entries = (index.entries || []).map((e) => {
        const names = [e.n].concat(e.al || []);
        const keyed = Array.isArray(e.k);
        return {
          n: e.n,
          t: e.t,
          p: e.p,
          keys: keyed ? [e.k].concat(e.ak || []) : names.map(sanctionKey),
          vals: names,
          addrs: Array.isArray(e.adk) ? e.adk : (e.ad || []).map(sanctionKey),
          addrVals: e.ad || [],
        };
      });
      /* A word index, built once with the entries, so a screen looks up the entries that carry
         the query's words instead of walking all of them. The scan used to cost about 60 ms of
         CPU on every report — measured in a CPU profile of one report — which is most of what
         the whole invocation is allowed. The candidate set is a superset of what the old scan
         could match (every match needs at least one query word present), and the same rules run
         over it in index order, so the hits are identical. */
      const byWord = new Map();
      for (let i = 0; i < entries.length; i++) {
        const keys = entries[i].keys;
        for (let j = 0; j < keys.length; j++) {
          const k = keys[j];
          if (!k) continue;
          const parts = String(k).split(' ');
          for (let p2 = 0; p2 < parts.length; p2++) {
            const w = parts[p2];
            if (!w || w.length < 2) continue;
            const list = byWord.get(w);
            /* the entry's own keys are walked consecutively, so a repeated word is the last one
               pushed: no Set per entry, and no allocation for the common case */
            if (!list) byWord.set(w, [i]);
            else if (list[list.length - 1] !== i) list.push(i);
          }
        }
      }
      return { index, entries, byWord };
    })().catch((e) => { __sanctionsPrepared = null; throw e; });
  }
  return __sanctionsPrepared;
}

async function loadSanctionsIndex() {
  const url = 'https://shadowmap-bod.pages.dev/sanctions/ofac.json';
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (cache) {
    const hit = await cache.match(url).catch(() => null);
    if (hit) { try { return await hit.json(); } catch (e) {} }
  }
  const r = await timed(url, { headers: { accept: 'application/json' } }, 8000);
  if (!r.ok) throw new Error('فهرس العقوبات المحلي رد HTTP ' + r.status);
  /* the bytes are read once and kept as they arrived: stringifying a 6 MB object back into the
     cache after parsing it is the same 6 MB written again, and it is pure CPU on the request
     that missed the cache */
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { throw new Error('فهرس العقوبات المحلي مش JSON صالح'); }
  if (cache && text) {
    try {
      await cache.put(url, new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' } }));
    } catch (e) {}
  }
  return data;
}

function ageDays(dateStr) {
  const t = Date.parse(dateStr + 'T00:00:00Z');
  if (!isFinite(t)) return Infinity;
  return Math.floor((Date.now() - t) / 86400000);
}

async function keylessSanctions(name, env) {
  const norm = String(name || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (norm.length < 3) return { status: 'unavailable', reason: 'مفيش اسم صالح يتفحص', items: [] };
  let prepared = null;
  try { prepared = await sanctionsPrepared(); } catch (e) {
    return { status: 'failed', reason: 'فهرس العقوبات المحلي ماتقراش (' + String(e.message || e).slice(0, 80) + '), فالفحص ماتشغّلش', items: [] };
  }
  const index = prepared.index;
  const days = ageDays(index.generated);
  if (days > SANCTIONS_MAX_AGE_DAYS) {
    return {
      status: 'unavailable',
      reason: 'فهرس العقوبات المحلي اتعمل من ' + days + ' يوم، وده أقدم من حد ' + SANCTIONS_MAX_AGE_DAYS + ' يوم. والفحص ماتشغّلش على قايمة قديمة، فدي مش نتيجة نضيفة.',
      items: [],
      listDate: index.generated,
    };
  }
  const STOP = ['the', 'and', 'for', 'llc', 'ltd', 'co', 'company', 'plus', 'group', 'holding', 'holdings', 'bank', 'plc', 'inc', 'sa', 'ag'];
  const words = norm.split(' ').filter((w) => w.length > 2 && STOP.indexOf(w) === -1);
  if (!words.length) return { status: 'unavailable', reason: 'الاسم عام أكتر من إنه يتفحص من غير تخمين', items: [] };
  const items = [];
  /* only the entries that carry one of the query's words: the word index was built with the
     entries, once per instance, so this is a lookup rather than a walk of the whole list */
  const candidates = [];
  {
    const seen = new Set();
    for (const w of words) {
      const list = prepared.byWord ? prepared.byWord.get(w) : null;
      if (!list) continue;
      for (const i of list) if (!seen.has(i)) { seen.add(i); candidates.push(i); }
    }
    candidates.sort((a, b) => a - b);
  }
  for (const __ci of candidates) {
    const e = prepared.entries[__ci];
    if (!e) continue;
    let hit = null;
    for (let i = 0; i < e.keys.length; i++) {
      const s = e.keys[i];
      if (!s) continue;
      if (s === norm) { hit = { kind: 'الاسم بالظبط', value: e.vals[i] || s }; break; }
      /* compared as words, not substrings. "ali" is inside "khalid", and a substring test on a
         sanctions list turns an ordinary name into a false hit on a sanctioned one, which is
         the worst kind of false positive this tool can produce. */
      const sWords = new Set(s.split(' ').filter(Boolean));
      if (words.length >= 2 && words.every((w) => sWords.has(w))) { hit = { kind: 'الاسم في القايمة', value: e.vals[i] || s }; break; }
    }
    if (!hit && e.addrs.length) {
      for (let j = 0; j < e.addrs.length; j++) {
        const s = e.addrs[j];
        if (!s) continue;
        const aWords = new Set(s.split(' ').filter(Boolean));
        if (words.length >= 2 && words.filter((w) => aWords.has(w)).length >= Math.min(3, words.length)) { hit = { kind: 'address', value: e.addrVals[j] || s }; break; }
      }
    }
    if (!hit) continue;
    items.push({
      name: e.n,
      list: (e.t && /UN/.test(e.t)) ? 'قايمة الأمم المتحدة المجمعة' : 'OFAC SDN',
      program: e.p || null,
      matchedOn: hit.kind,
      matchedValue: hit.value,
      url: 'https://sanctionssearch.ofac.treas.gov/',
    });
    if (items.length >= 8) break;
  }
  return {
    status: 'ok',
    items,
    listDate: index.generated,
    lists: index.lists || [],
    note: 'اتفحص على نسخة محلية من قايمة OFAC SDN وقايمة الأمم المتحدة المجمعة، اتعملت في ' + index.generated + '. الاسم والأسماء البديلة والعناوين المدرجة بتتطابق. والمطابقة خيط للمراجعة، مش نتيجة.',
  };
}
