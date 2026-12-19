
/* ================================================================ corporate
   The registered structure behind a company: the LEI record and the parent
   chain GLEIF publishes. Only what the registry itself states is drawn, and a
   missing parent is reported as not published, never as no parent. */

/* Name to LEI. The report used to have no way of getting here at all: it only read an LEI
   it already had, so every company came back "no LEI found" even when GLEIF held hundreds
   of matching records. This searches GLEIF's own index and only accepts an exact legal
   name match; anything else is returned as candidates for a human, never as the entity. */
async function gleifFindLei(name, budget, country, reservation) {
  if (!(budget > 0)) return { status: 'deferred', reason: 'مفيش ميزانية طلبات فاضلة لبحث الاسم في GLEIF' };
  const clean = String(name || '').replace(/[",]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return { status: 'not-applicable', reason: 'مفيش اسم صالح ندور بيه في GLEIF' };
  /* the same country filter the first GLEIF pass uses: both registry paths must narrow the
     same way, or one answers for a different jurisdiction than the reader asked for. */
  const ctry = /^[A-Z]{2}$/.test(String(country || '')) ? String(country) : null;
  const url = 'https://api.gleif.org/api/v1/lei-records?filter%5Bentity.legalName%5D=' + encodeURIComponent(clean)
    + (ctry ? '&filter%5Bentity.legalAddress.country%5D=' + ctry : '') + '&page%5Bsize%5D=5';
  try {
    /* reserved: this stage's requests were taken out of the report's pool when the registry was
       fired, so it may spend up to the ceiling itself and no other source may spend its share */
    const r = await timed(url, { headers: { accept: 'application/vnd.api+json', 'user-agent': CLIENT_UA } }, 8000, reservation || true);
    if (!r.ok) return { status: 'failed', reason: 'GLEIF رد HTTP ' + r.status + ' على بحث الاسم', url };
    const body = await r.json();
    const items = (body.data || []).map((d) => {
      const a = (d && d.attributes) || {};
      const ent = a.entity || {};
      return {
        lei: d.id,
        name: (ent.legalName && (ent.legalName.name || ent.legalName)) || null,
        jurisdiction: ent.jurisdiction || null,
        status: ent.status || null,
      };
    }).filter((x) => x.lei);
    /* the same rule the resolution uses: a registry name may carry its legal form and nothing
       else. without this the corporate section said "no exact legal-name match" for a record
       the entity panel had just resolved as an exact match, which is the two steps disagreeing
       about the same company in one report. */
    const LEGAL_FORM = new Set(['ag', 'sa', 'sas', 'sarl', 'gmbh', 'ltd', 'limited', 'inc', 'llc', 'plc', 'bv', 'nv', 'spa', 'srl', 'ooo', 'pjsc', 'jsc', 'co', 'company', 'kg', 'ug', 'oy', 'ab', 'as', 'asa', 'pvt', 'pte', 'sdn', 'bhd']);
    const core = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !LEGAL_FORM.has(w));
    const sameLegalName = (a, b) => {
      const A = core(a), B = core(b);
      if (!A.length || !B.length) return false;
      if (A.join(' ') === B.join(' ')) return true;
      return B.length > A.length && A.every((w) => B.includes(w)) && B.every((w) => A.includes(w) || LEGAL_FORM.has(w));
    };
    const exact = items.filter((x) => x.name && sameLegalName(clean, x.name));
    return { status: 'ok', url, total: (body.meta && body.meta.pagination && body.meta.pagination.total) || items.length, items, exact };
  } catch (e) {
    return { status: 'failed', reason: 'بحث الاسم في GLEIF ماردّش', url };
  }
}

/* The corporate stage runs late in a report, after the sources that matter more have
   spent most of the invocation's outbound-request allowance. It therefore gets an
   explicit budget and degrades line by line inside it, instead of pushing the whole
   report over the ceiling and returning a 500. */

/* SEC EDGAR, free and keyless: the company search gives a CIK, and the submissions JSON gives
   that issuer's recent filings. Two requests, and every row carries the filing's own URL and
   date. An entity without a CIK is not "no filings exist": it is "this register does not hold
   this entity", which is what the caller reports. */
async function secFilings(name) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return { status: 'skipped', reason: 'مفيش اسم ندور بيه في EDGAR' };
  const UA = 'FARKO due diligence fark@shadowmap-bod.pages.dev';
  /* no form filter: a foreign private issuer files 20-F and a fund files N-CSR, so filtering
     to 10-K would report "this register holds no issuer" for a company that files plenty. */
  const search = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company=' + encodeURIComponent(clean) + '&type=&dateb=&owner=include&count=40';
  let html = '';
  try {
    const r = await timed(search, { headers: { 'user-agent': UA, accept: 'text/html' } }, 14000);
    if (!r.ok) return { status: 'refused', reason: 'بحث الشركة في EDGAR رد HTTP ' + r.status, url: search };
    html = await r.text();
  } catch (e) {
    return { status: 'failed', reason: 'بحث الشركة في EDGAR ماردّش', url: search };
  }
  /* rows look like: <a href="...CIK=0000320193...">APPLE INC</a> — take the first whose name
     carries the query as words, never simply the first row on the page. */
  /* the search returns a table: the link text is the CIK and the company name sits in a
     later cell of the same row. parse row by row rather than by link text, which is how the
     first version read "0000853665" as a company name and rejected every real result. */
  const rows = [];
  for (const tr of html.split(/<tr[^>]*>/i).slice(1)) {
    const c = /CIK=(\d{10})/.exec(tr);
    if (!c) continue;
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
      .map((x) => x[1].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim());
    const name = cells.find((t) => t && !/^\d{10}$/.test(t) && !/^\d{4}-\d{2}-\d{2}$/.test(t) && !/^(include|exclude)$/i.test(t)) || '';
    if (name) rows.push({ cik: c[1], name });
    if (rows.length >= 40) break;
  }
  const key = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const qWords = key(clean).filter((w) => w.length > 2);
  /* pick the closest name, not the first: with no form filter the first row for "Apple" was
     "Apple Allan Victor", an individual filer, and his filings would have been presented as
     the company's. an entity carries a legal suffix, a person does not, and a closer name has
     fewer extra words. */
  const SUFFIX = ['inc', 'incorporated', 'corp', 'corporation', 'ltd', 'limited', 'llc', 'plc', 'ag', 'sa', 'nv', 'bv', 'gmbh', 'co', 'company', 'group', 'holdings', 'trust', 'fund'];
  let match = null, bestScore = -1;
  for (const row of rows) {
    const rw = key(row.name);
    if (!(qWords.length > 0 && qWords.every((w) => rw.includes(w)))) continue;
    const extra = rw.filter((w) => !qWords.includes(w)).length;
    const hasSuffix = rw.some((w) => SUFFIX.includes(w)) ? 2 : 0;
    const score = hasSuffix - extra;
    if (score > bestScore) { bestScore = score; match = row; }
  }
  if (!match) {
    return { status: 'not-found', reason: 'السجل ده مافيهوش مُصدر اسمه يطابق "' + clean + '"؛ ده غياب في EDGAR، مش دليل إن الشركة مابتفصحش عن حاجة', url: search, candidates: rows.slice(0, 3).map((r) => r.name), diag: { bytes: html.length, rows: rows.length, http: 200 } };
  }
  const subUrl = 'https://data.sec.gov/submissions/CIK' + match.cik + '.json';
  try {
    const s2 = await timed(subUrl, { headers: { 'user-agent': UA, accept: 'application/json' } }, 9000);
    if (!s2.ok) return { status: 'refused', reason: 'سجل إفصاحات EDGAR رد HTTP ' + s2.status, url: subUrl, cik: match.cik };
    const d = await s2.json();
    const recent = (d.filings && d.filings.recent) || {};
    const items = [];
    for (let i = 0; i < Math.min(8, (recent.form || []).length); i++) {
      const acc = String(recent.accessionNumber[i] || '').replace(/-/g, '');
      items.push({
        form: recent.form[i] || null,
        filed: recent.filingDate[i] || null,
        reportDate: recent.reportDate[i] || null,
        url: 'https://www.sec.gov/Archives/edgar/data/' + match.cik + '/' + acc + '-index.htm',
      });
    }
    return { status: items.length ? 'ok' : 'not-found', reason: items.length ? null : 'سجل المُصدر مابيسردش إفصاحات حديثة', name: d.name || match.name, cik: match.cik, url: subUrl, items };
  } catch (e) {
    return { status: 'failed', reason: 'سجل إفصاحات EDGAR ماردّش', url: subUrl, cik: match.cik };
  }
}

async function corporateRelations(lei, name, budgetIn, altName, country) {
  /* budgetIn is the reservation handle this stage was given. A bare number is still accepted, so a
     caller that has no reservation to hand over does not have to invent one; either way the number
     is what this stage may spend, and the handle is what its requests are charged to. */
  const __res = (budgetIn && typeof budgetIn === 'object') ? budgetIn : null;
  const cap = __res ? Math.max(0, __res.taken) : Math.max(0, Math.min(5, budgetIn == null ? 5 : budgetIn));
  let budget = cap;
  const spent = () => cap - budget;
  const take = (n) => { if (budget < n) return false; budget -= n; return true; };
  /* no LEI in hand: resolve one from the legal name, and accept only an exact match */
  if (!lei && name) {
    let found = await gleifFindLei(name, budget ? 1 : 0, country, __res).catch(() => null);
    if (budget) budget -= 1;
    /* the report resolves a query to an entity it can point at, and that entity is often a
       shop or a branch ("Telekom Shop") rather than the legal name the registry holds. when
       the entity name finds nothing at all, the query the person actually typed is tried
       once more, and the answer says which name produced the records. */
    let searchedAs = name;
    if (found && found.status === 'ok' && !found.items.length && altName && String(altName).toLowerCase() !== String(name).toLowerCase() && budget > 0) {
      const second = await gleifFindLei(altName, 1, country, __res).catch(() => null);
      budget -= 1;
      if (second && second.status === 'ok' && second.items.length) { found = second; searchedAs = altName; }
    }
    if (found) found.searchedAs = searchedAs;
    if (found && found.status === 'ok') {
      if (found.exact.length === 1) {
        lei = found.exact[0].lei;
      } else if (found.exact.length > 1) {
        /* several registries can carry the same legal name. picking one would be a guess
           about which company the query meant, so all of them are returned as candidates. */
        return {
          status: 'ambiguous',
          candidates: found.exact.slice(0, 6),
          total: found.total,
          note: found.exact.length + ' سجلات GLEIF شايلة الاسم القانوني ده بالظبط في ولايات قضائية مختلفة. ومفيش واحد اتختار هنا: الاختصاص هو اللي بيفرق بينهم، وده قرار لبني آدم.',
          url: found.url,
          searchedAs: found.searchedAs || name,
          subsUsed: spent(),
        };
      } else if (found.items.length) {
        return {
          status: 'candidates',
          candidates: found.items.slice(0, 5),
          total: found.total,
          note: 'GLEIF عنده ' + found.total + ' سجل بيطابق "' + (found.searchedAs || name) + '"، ومفيش فيهم مطابقة تامة للاسم القانوني. دول مرشحين للمراجعة، مش الكيان ده.',
          url: found.url,
          subsUsed: spent(),
        };
      } else {
        return { status: 'no-record', reason: 'GLEIF معندهوش سجل بالاسم "' + (found.searchedAs || name) + '"', url: found.url, searchedAs: found.searchedAs || name, subsUsed: spent() };
      }
    } else if (found && found.status === 'failed') {
      return { status: 'failed', reason: found.reason || 'بحث الاسم في GLEIF ماردّش', subsUsed: spent() };
    } else if (found && found.status === 'deferred') {
      return { status: 'deferred', reason: 'التقرير صرف حصة طلباته قبل مرحلة الهيكل، فمفيش سؤال للسجل اتعمل. ومفيش حاجة هنا نتيجة نضيفة.', subsUsed: spent() };
    }
  }
  if (!lei) return { status: 'not-applicable', reason: 'مفيش LEI للكيان ده، فمفيش هيكل مسجل يتقرا' };
  const base = 'https://api.gleif.org/api/v1/lei-records/' + encodeURIComponent(lei);
  const get = async (u) => {
    try {
      const r = await timed(u, { headers: { accept: 'application/vnd.api+json', 'user-agent': CLIENT_UA } }, 8000, __res || true);
      if (!r.ok) return { status: r.status === 404 ? 'none' : 'refused', http: r.status };
      return { status: 'ok', body: await r.json() };
    } catch (e) { return { status: 'failed' }; }
  };
  /* the record first; the parent chains only if the budget still allows them */
  const self = take(1) ? await get(base) : { status: 'deferred' };
  const direct = take(1) ? await get(base + '/direct-parent') : { status: 'deferred' };
  const ultimate = take(1) ? await get(base + '/ultimate-parent') : { status: 'deferred' };
  const nameOf = (b) => {
    const a = b && b.data && b.data.attributes;
    if (!a) return null;
    const ent = a.entity || {};
    return { name: (ent.legalName && (ent.legalName.name || ent.legalName)) || null, lei: (b.data && b.data.id) || null, status: ent.status || null, jurisdiction: ent.jurisdiction || null };
  };
  const me = self.status === 'ok' ? nameOf(self.body) : null;
  const dp = direct.status === 'ok' ? nameOf(direct.body) : null;
  const up = ultimate.status === 'ok' ? nameOf(ultimate.body) : null;
  return {
    status: self.status === 'ok' ? 'ok' : (self.status === 'none' ? 'no-record' : (self.status === 'deferred' ? 'deferred' : 'failed')),
    lei,
    entity: me,
    directParent: dp,
    ultimateParent: up,
    parentsReported: Boolean(dp || up),
    parentsDeferred: direct.status === 'deferred' || ultimate.status === 'deferred',
    subsUsed: spent(),
    note: (dp || up)
      ? 'علاقات الشركة الأم هي اللي GLEIF بينشرها للـLEI ده، بتاريخ القراءة.'
      : 'GLEIF مابينشرش علاقة شركة أم للـLEI ده. ده غياب في السجل، مش دليل إن الشركة ملهاش شركة أم.',
    url: base,
  };
}

/* ---------------------------------------------------------------- third-party registry APIs
   These are not registers. They are commercial APIs that republish official register data, and
   every row built from them says so and carries the link to the official record where the API
   provides one. GLEIF stays primary; these add coverage. A source that does not answer is
   recorded as asked-and-silent, never as answered-nothing, and two of them disagreeing about
   the same company is reported as CONFLICTING with both sources rather than resolved here. */
/* Off by default. Ops measured these two hosts answering from a normal network with the
   worker's own User-Agent and failing from the edge on most attempts, and every attempt costs
   subrequests out of the report's budget. A source that cannot be reached from where the code
   runs is not a source: until edge egress to them is confirmed, they are not called, and the
   per-source table says so instead of spending the report's budget on a guess. */
const THIRD_PARTY_REGISTRIES_ENABLED = false;

async function thirdPartyRegistries(name, country) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  const cc = /^[A-Z]{2}$/.test(String(country || '')) ? String(country) : '';
  const out = [];
  if (!THIRD_PARTY_REGISTRIES_ENABLED) {
    return [{
      source: 'واجهات سجلات من طرف تالت',
      kind: 'واجهة طرف تالت فوق بيانات السجل الرسمي',
      status: 'not-asked',
      reason: 'ماتنادوش في النسخة دي. الحافة بتوصل للاتنين (wsystem 200 في 187 مللي ثانية، lemreveal 200 في 2.3 ثانية، مقيس بـ/api/diag/egress)، فالسبب اللي كان مكتوب هنا قبل كده، إن الحافة مش قادرة توصلهم، كان غلط. مقفولين مؤقتاً لحد ما نظبّط مهلة على ميزانية التقرير، لأن مصدر بياخد 2.3 ثانية وبيتسأل في آخر التقرير هو اللي عدّى التقرير سقف مصادره يوم 18 ديسمبر',
    }];
  }
  /* the report's budget is the scarce resource, not the wall clock: an optional source that
     runs when there is nothing left to spend takes the whole report down with it */
  if (subsLeft() < 8) {
    return [{ source: 'واجهات سجلات من طرف تالت', kind: 'واجهة طرف تالت فوق بيانات السجل الرسمي', status: 'asked-no-answer', reason: 'التقرير وصل لميزانية مصادره قبل ما يتسألوا' }];
  }
  if (clean.length < 2 || !cc) {
    return [{ source: 'واجهات سجلات من طرف تالت', status: 'skipped', reason: cc ? 'مفيش اسم ندور بيه' : 'مفيش بلد اتقال، والواجهات دي بتدور في بلد واحدة كل مرة' }];
  }
  const UA = 'FARKO due diligence fark@shadowmap-bod.pages.dev';

  /* wsystem.dev: national registers for FR, NO, FI, CZ, PL, EE, SK, BE, GLEIF fallback elsewhere */
  try {
    const u = 'https://api.wsystem.dev/company?q=' + encodeURIComponent(clean) + '&country=' + cc;
    const r = await timed(u, { headers: { 'user-agent': UA, accept: 'application/json' } }, 9000);
    if (!r.ok) {
      out.push({ source: 'wsystem.dev', kind: 'واجهة طرف تالت فوق السجلات الرسمية', status: 'asked-no-answer', reason: 'HTTP ' + r.status, url: u });
    } else {
      const d = await r.json();
      const items = (d.results || []).slice(0, 5).map((x) => ({
        name: x.name || null,
        registryId: x.registry_id || null,
        country: x.country || null,
        address: x.address || null,
        officers: Array.isArray(x.officers) ? x.officers.slice(0, 12) : null,
        officialUrl: x.source_url || x.official_url || null,
      })).filter((x) => x.name);
      out.push({ source: 'wsystem.dev', kind: 'واجهة طرف تالت فوق السجلات الرسمية', status: items.length ? 'answered' : 'answered-empty', count: (d.results || []).length, items, url: u, note: d.coverage || null });
    }
  } catch (e) {
    out.push({ source: 'wsystem.dev', kind: 'واجهة طرف تالت فوق السجلات الرسمية', status: 'asked-no-answer', reason: 'الواجهة ماردّشت' });
  }

  /* lemreveal: six official registers, no key */
  try {
    const u = 'https://lemreveal.com/api/public/v1/search?q=' + encodeURIComponent(clean) + '&country=' + cc;
    const r = await timed(u, { headers: { 'user-agent': UA, accept: 'application/json' } }, 9000);
    if (!r.ok) {
      out.push({ source: 'lemreveal.com', kind: 'واجهة طرف تالت فوق السجلات الرسمية', status: 'asked-no-answer', reason: 'HTTP ' + r.status, url: u });
    } else {
      const d = await r.json();
      const items = (d.results || []).slice(0, 5).map((x) => ({
        name: x.name || x.company_name || null,
        registryId: x.registrationNumber || x.registration_number || x.company_number || x.id || null,
        address: x.address || null,
        status: x.status || null,
        /* lemreveal says itself whether the copy is official: this one is a mirror, and the
           row must say so rather than implying a register was read */
        register: (x.source && x.source.register) || null,
        official: x.source ? x.source.official === true : null,
        officialUrl: (x.source && x.source.url) || x.source_url || null,
        retrievedAt: (x.source && x.source.retrievedAt) || null,
        officers: Array.isArray(x.officers) ? x.officers.slice(0, 12) : null,
      })).filter((x) => x.name);
      out.push({ source: 'lemreveal.com', kind: 'واجهة طرف تالت فوق السجلات الرسمية', status: items.length ? 'answered' : 'answered-empty', count: (d.count != null ? d.count : (d.results || []).length), register: (d.register && d.register.name) || null, items, url: u });
    }
  } catch (e) {
    out.push({ source: 'lemreveal.com', kind: 'واجهة طرف تالت فوق السجلات الرسمية', status: 'asked-no-answer', reason: 'الواجهة ماردّشت' });
  }
  return out;
}
