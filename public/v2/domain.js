/* FARKO · Domain & report page.
   Renders whatever the report engine returns, and nothing it does not. Every field keeps
   its status: found, computed, not found, or unavailable with the reason the source gave.
   An empty section is omitted rather than filled with a placeholder. */

(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function short(u) { try { var x = new URL(u); return x.hostname + (x.pathname.length > 22 ? x.pathname.slice(0, 22) + '…' : x.pathname); } catch (e) { return String(u).slice(0, 40); } }

  /* Registry status codes are published values: they stay exactly as the registry prints them,
     and the meaning is added after the code, in brackets, for a reader who does not know them.
     Code first, gloss second, same row. */
  var EPP_GLOSS = {
    'client delete prohibited': 'النطاق مقفول ضد الحذف بطلب صاحبه',
    'client transfer prohibited': 'النطاق مقفول ضد النقل بطلب صاحبه',
    'client update prohibited': 'النطاق مقفول ضد التعديل بطلب صاحبه',
    'client renew prohibited': 'النطاق مقفول ضد التجديد بطلب صاحبه',
    'server delete prohibited': 'السجل نفسه قافل حذف النطاق',
    'server transfer prohibited': 'السجل نفسه قافل نقل النطاق',
    'server update prohibited': 'السجل نفسه قافل تعديل النطاق',
    'server renew prohibited': 'السجل نفسه قافل تجديد النطاق',
    'client hold': 'موقوف مؤقتاً بطلب صاحبه',
    'server hold': 'موقوف مؤقتاً من السجل',
    'pending delete': 'في انتظار الحذف',
    'pending transfer': 'في انتظار النقل',
    'pending renew': 'في انتظار التجديد',
    'auto renew period': 'في فترة التجديد التلقائي',
    'transfer period': 'في فترة النقل',
    'redemption period': 'في فترة استرجاع بعد الحذف',
    'inactive': 'مش شغال: مفيش سيرفرات أسماء',
    'active': 'نشط'
  };
  function glossStatus(s) {
    var t = String(s == null ? '' : s);
    for (var code in EPP_GLOSS) {
      if (!Object.prototype.hasOwnProperty.call(EPP_GLOSS, code)) continue;
      var re = new RegExp(code.replace(/ /g, '\\s+'), 'gi');
      if (re.test(t)) t = t.replace(re, function (m) { return m + ' (' + EPP_GLOSS[code] + ')'; });
    }
    return t;
  }

  var CHIP = {
    found: ['found', 'موجود'],
    computed: ['answered', 'محسوب'],
    'not-found': ['notfound', 'مش موجود'],
    unavailable: ['unknown', 'مش متاح'],
    blocked: ['blocked', 'محجوب'],
    ok: ['found', 'موجود'],
    live: ['found', 'شغّال'],
    'not-run-yet': ['unknown', 'لسه ما اشتغلش'],
    failed: ['blocked', 'فشل'],
    answered: ['answered', 'اتجاوب'],
    'asked-no-answer': ['unknown', 'اتسأل ومردّش'],
    manual: ['unknown', 'يدوي'],
    unreachable: ['blocked', 'مش واصل'],
    deferred: ['unknown', 'مأجّل'],
    incomplete: ['unknown', 'ناقص'],
    ambiguous: ['unknown', 'مش واضح'],
    submitted: ['manual', 'من اللي كتبته']
  };

  /* The label on every row is Arabic. These are the keys the report actually prints; anything
     not in here falls back to the English key, so a new field shows up untranslated rather than
     disappearing. */
  var AR = {
    status: 'الحالة', reason: 'السبب', value: 'القيمة', note: 'ملاحظة', items: 'العناصر', source: 'المصدر',
    sources: 'المصادر', publishes: 'بينشر إيه', readable: 'يتقري', detail: 'التفصيل', url: 'الرابط',
    name: 'الاسم', names: 'الأسماء', lei: 'LEI', jurisdiction: 'الاختصاص', legalForm: 'الشكل القانوني',
    legalFormCode: 'كود الشكل القانوني', registeredAs: 'مسجّل كـ', registeredAt: 'سجل في', address: 'العنوان',
    city: 'المدينة', country: 'البلد', email: 'بريد', phone: 'تليفون', website: 'الموقع',
    confidence: 'الثقة', score: 'الدرجة', label: 'التقييم', weight: 'الوزن', earned: 'اتحسب',
    method: 'الطريقة', gaps: 'الفجوات', limitations: 'حدود التقرير', evidence: 'الدليل', date: 'التاريخ',
    cache: 'الكاش', answerFrom: 'الإجابة جاية من', answerFetchedAt: 'الإجابة اتجابت في',
    fetchedAt: 'وقت الجلب', fetchedAtLabel: 'وقت الجلب', ttlSeconds: 'مدة الاحتفاظ (ثانية)',
    reused: 'معاد استخدامها', stored: 'متخزنة', attempts: 'المحاولات', limitedCandidates: 'أسماء محدودة',
    sanctions: 'العقوبات', egypt: 'مصر', directories: 'الأدلة', corporate: 'الهيكل', entity: 'الكيان',
    site: 'الموقع', domain: 'الدومين', people: 'الأشخاص', branches: 'الفروع', reputation: 'السمعة',
    photos: 'الصور', identity: 'الهوية', registries: 'السجلات', resolution: 'التحقق', verdict: 'الحكم',
    signals: 'الإشارات', total: 'الإجمالي', used: 'المستخدم', left: 'الباقي', skipped: 'المتخطّى',
    budget: 'الميزانية', registry: 'السجل', firedAt: 'وقت الإطلاق', askedAt: 'وقت السؤال',
    spentOnRegistry: 'المصروف على السجل', limit: 'الحد', answerFromCache: 'من الكاش',
    reservedForCorporate: 'محجوز للهيكل', reserved: 'محجوز', notEarned: 'اللي ماتحسبش',
    cacheHit: 'إصابة الكاش', inferred: 'مستنتج', computed: 'محسوب', setAside: 'اتحط جانبًا',
    matchScore: 'درجة المطابقة', provisional: 'مؤقت', provisionalReason: 'سبب أنه مؤقت',
    mapRecordSetAside: 'سجل الخريطة اللي اتحط جانبًا', basis: 'الأساس', matchedOn: 'اتطابق على',
    replaced: 'بدل', why: 'ليه', sourceStatus: 'حالة المصدر', mapRecord: 'سجل الخريطة',
    creditsLeft: 'الرصيد الباقي', listDate: 'تاريخ القائمة', queriedAt: 'وقت السؤال',
    matchedValue: 'القيمة المطابقة', program: 'البرنامج', schema: 'النوع', datasets: 'المجموعات',
    kind: 'النوع', thirdParty: 'طرف تالت', title: 'العنوان', snippet: 'المقتطف', engine: 'المحرك',
    form: 'النموذج', filed: 'اتقدّم', accessions: 'أرقام التسجيل', cik: 'CIK', count: 'العدد',
    origins: 'المصادر الأصلية', unattributed: 'من غير مصدر', groups: 'المجموعات', claimSupport: 'دعم الادعاء',
    independentOrigins: 'مصادر مستقلة', formula: 'المعادلة', classLabel: 'نوع المصدر', copies: 'نسخ',
    recency: 'الحداثة', recencyBasis: 'أساس الحداثة', support: 'الدعم', level: 'المستوى',
    nameMatch: 'مطابقة الاسم', queryTokens: 'كلمات السؤال', matched: 'المطابق', ratio: 'النسبة',
    mismatched: 'غير مطابق', query: 'السؤال', generatedAt: 'اتعمل في', durationMs: 'المدة (مللي ثانية)',
    build: 'نسخة البناء', inputs: 'المدخلات', diagnostics: 'التشخيص', phase: 'المرحلة', partial: 'جزئي',
    coverage: 'التغطية', connectors: 'المصادر', extraSources: 'مصادر إضافية', impersonation: 'الانتحال',
    contradictions: 'التناقضات', inferences: 'الاستنتاجات', cannot: 'مش قادر أحكم', wouldSettle: 'اللي يحسم',
    provides: 'بيوفر', missing: 'الناقص', freshness: 'الحداثة', domainAge: 'عمر الدومين',
    registrar: 'المسجّل', created: 'اتعمل', expires: 'ينتهي', updated: 'اتحدّث', nameservers: 'سيرفرات الأسماء',
    title_ar: 'العنوان', note_ar: 'ملاحظة',
    hits: 'الإصابات', age: 'العمر', claimed: 'اللي بيقوله', mismatch: 'التطابق', websiteFromWikidata: 'الموقع من Wikidata', claimedSince: 'بيقول إنه من',
    officialName: 'الاسم الرسمي', openingHours: 'ساعات العمل', osmUrl: 'سجل OpenStreetMap',
    subsUsed: 'طلبات اتصرفت', sourceUrl: 'رابط المصدر', rdap: 'RDAP', ageBasis: 'أساس العمر',
    days: 'أيام', years: 'سنين', since: 'من', strength: 'القوة', text: 'النص', error: 'الخطأ',
    reviews: 'التقييمات', registration: 'التسجيل', firstRegistered: 'أول تسجيل', live: 'شغّال',
    https: 'HTTPS', pages: 'الصفحات', finalUrl: 'آخر رابط', server: 'السيرفر', subpages: 'صفحات فرعية',
    initialRegistration: 'أول تسجيل', registrationStatus: 'حالة التسجيل', lastUpdate: 'آخر تحديث',
    reachable: 'بيتوصل له', what: 'بيعمل إيه', id: 'المعرّف', page: 'الصفحة', ct: 'الشهادات',
    'website from wikidata': 'الموقع من Wikidata', 'claimed since': 'بيقول إنه من',
    'official name': 'الاسم الرسمي', 'opening hours': 'ساعات العمل', 'osm url': 'سجل OpenStreetMap',
    'subs used': 'طلبات اتصرفت', 'source url': 'رابط المصدر', 'age basis': 'أساس العمر',
    'first registered': 'أول تسجيل', 'final url': 'آخر رابط', 'initial registration': 'أول تسجيل',
    'registration status': 'حالة التسجيل', 'last update': 'آخر تحديث',
    blocked: 'متعطّل', changed: 'اتغيّر', checked: 'اتفحص', directParent: 'الأب المباشر', engines: 'المحركات', facts: 'الحقائق', http: 'HTTP', images: 'الصور', indexDate: 'تاريخ الفهرسة', ips: 'عناوين IP', line: 'السطر', ms: 'المدة (مللي ثانية)', parentsDeferred: 'الكيانات الأعلى (مؤجلة)', parentsReported: 'الكيانات الأعلى (معلنة)', parked: 'موقوف', readAt: 'اتقرا في', registered: 'متسجل', sample: 'عينة', socials: 'الحسابات العامة', timeoutMs: 'مهلة الانتظار (مللي ثانية)', ultimateParent: 'الكيان الأعلى', ageNote: 'ملاحظة على العمر', firstCapture: 'أول حفظ في الأرشيف', lastCapture: 'أقرب نسخة محفوظة', snapshot: 'رابط النسخة المحفوظة', staleness: 'آخر حفظ في الأرشيف', basis: 'أساس التواريخ', limits: 'حدود الفحص', total: 'فحوصات عامة مفهرسة', pin: 'دومين السؤال', declaredSite: 'الموقع اللي الكيان بيعلنه', newest: 'أحدث فحص في العينة', oldest: 'أقدم فحص في العينة', ips: 'عناوين شافها الفاحص'
  };
  function chip(status) {
    var c = CHIP[status] || ['unknown', String(status || 'unknown')];
    return '<span class="state ' + c[0] + '"><span class="dot"></span>' + esc(c[1]) + '</span>';
  }

  var LABEL_AR = { high: 'عالية', medium: 'متوسطة', low: 'منخفضة' };

  function human(k) {
    if (Object.prototype.hasOwnProperty.call(AR, k)) return AR[k];
    return String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); });
  }

  /* A section is a field only if it carries a value, a reason with words in it, or evidence.
     `reason: null` used to be enough, which turned every registry object into a bare status chip
     and hid everything under it, including the sentence that says whether the registry answer was
     reused and when it was fetched. */
  function isField(v) {
    return v && typeof v === 'object' && !Array.isArray(v) && ('status' in v)
      && ('value' in v || (typeof v.reason === 'string' && v.reason !== '') || ('evidence' in v));
  }

  function fieldRow(key, f) {
    var val = f.value == null ? '' : (typeof f.value === 'object' ? JSON.stringify(f.value) : glossStatus(f.value));
    var ev = f.evidence && f.evidence.url ? '<a href="' + esc(f.evidence.url) + '" target="_blank" rel="noopener noreferrer">' + esc(short(f.evidence.url)) + '</a>' : '';
    var why = f.reason ? '<span class="why">' + esc(f.reason) + '</span>' : (f.evidence && f.evidence.label ? '<span class="why">' + esc(f.evidence.label) + (f.evidence.date ? ' · ' + esc(f.evidence.date) : '') + '</span>' : '');
    /* a row derived from a record that resolution set aside says so on the row itself, next to
       the value. a note elsewhere on the page is not enough: the phone number in particular can
       be dialled before the reader reaches any other line. */
    if (f.setAside) {
      why = '<span class="why" style="color:var(--silver-50)"> · <b style="font-weight:600;letter-spacing:.08em;font-size:10px">اتحط جانبًا</b> ' + esc(f.note || 'القيمة دي بتاعة سجل تحديد الهوية حطّه جانبًا') + '</span>';
    }
    return '<div class="row st-' + esc(f.status) + '"><div>' + chip(f.status) + '</div>'
      + '<div class="what">' + esc(human(key)) + ': <b style="font-weight:600">' + esc(val) + '</b>' + why + '</div>'
      + '<div class="link">' + ev + '</div></div>';
  }

  /* The chip says what the row is. A value echoed back from the input was not read from
     anywhere, so it does not get the "اتقرا" chip: that chip would claim a source that does not
     exist. Rows derived from the input's own structure (governorate, operator, domain) are
     readings and keep it. */
  function plainRow(key, value, state) {
    var val = value == null ? '' : (typeof value === 'object' ? JSON.stringify(value) : glossStatus(value));
    /* a number, a code, an address or an email inside an Arabic line is isolated: without this
       the leading + of a phone number lands at the right-hand end and the number reads wrong */
    var ltr = /^[+\d]|@|^https?:|^[A-Z]{2,}|[A-Za-z]{2,}\d/.test(String(val)) ? '<bdi dir="ltr">' + esc(val) + '</bdi>' : esc(val);
    var chipHtml = state ? chip(state) : '<span class="state answered"><span class="dot"></span>اتقرا</span>';
    return '<div class="row"><div>' + chipHtml + '</div>'
      + '<div class="what">' + esc(human(key)) + ': <b style="font-weight:600">' + ltr + '</b></div><div class="link"></div></div>';
  }

  function renderObject(obj, depth) {
    var out = '';
    var keys = Object.keys(obj || {});
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], v = obj[k];
      if (v == null || v === '') continue;
      if (/Iso$/.test(k)) continue;
      if (Array.isArray(v)) {
        if (!v.length) continue;
        for (var j = 0; j < v.length; j++) {
          var item = v[j];
          if (item && typeof item === 'object') {
            var bits = [];
            for (var ik in item) {
              if (item[ik] == null || item[ik] === '' || typeof item[ik] === 'object') continue;
              bits.push(human(ik) + ' ' + String(item[ik]));
            }
            if (bits.length) out += plainRow(k, bits.join(' · '));
          } else if (item != null && item !== '') {
            /* a limits line is a statement about the check, not a value read from a source: it
               gets the computed chip, never the "اتقرا" one */
            out += plainRow(k, item, k === 'limits' ? 'computed' : null);
          }
        }
      } else if (isField(v)) {
        out += fieldRow(k, v);
      } else if (typeof v === 'object') {
        if (depth > 2) continue;
        var inner = renderObject(v, depth + 1);
        if (inner) out += '<div class="row" style="border-bottom:none;padding-bottom:0"><div></div><div class="what" style="color:var(--silver-50);font-size:11px;letter-spacing:.08em;text-transform:uppercase">' + esc(human(k)) + '</div><div></div></div>' + inner;
      } else if (v !== false) {
        out += plainRow(k, v);
      }
    }
    return out;
  }

  function section(title, body) {
    return '<div class="panel" style="margin-top:14px"><div class="head"><h2>' + esc(title) + '</h2></div>'
      + '<div class="body"><div class="rows" style="border-top:none;margin-top:0">' + body + '</div></div></div>';
  }

  function list(title, items, cls) {
    if (!items || !items.length) return '';
    var html = '';
    for (var i = 0; i < items.length; i++) {
      html += '<div class="row"><div></div><div class="what' + (cls ? ' ' + cls : '') + '">' + esc(items[i]) + '</div><div></div></div>';
    }
    return section(title, html);
  }

  function render(d) {
    var ent = d.entity || {};
    /* the budget is a statement about this report, not a detail: a reader should be able to
       see what it spent and what it did not run */
    if (d.meta && d.meta.budget) d.budget = d.meta.budget;
    var durMs = d.meta && typeof d.meta.durationMs === 'number' ? d.meta.durationMs : null;
    var durText = durMs === null ? 'مفيش قياس' : durMs < 1 ? '<1' : String(durMs);
    /* A cell exists only when it has a value. An identifier has no confidence score, and an
       empty box reads as a computed result that came out blank. */
    var confLabel = LABEL_AR[(d.confidence && d.confidence.label)] || (d.confidence && d.confidence.label) || null;
    var totals = '<div class="tot"><div class="n"><bdi dir="ltr">' + esc(durText) + (durMs === null ? '' : ' ms') + '</bdi></div><div class="k">مدة البناء</div></div>'
      + '<div class="tot"><div class="n">' + esc(((d.meta && d.meta.sources) || []).length) + '</div><div class="k">مصادر اتقرت</div></div>'
      + (confLabel ? '<div class="tot muted"><div class="n">' + esc(confLabel) + '</div><div class="k">الثقة</div></div>' : '');
    $('totals').innerHTML = totals;

    var html = '';
    /* a confidence label is a claim about the answer, so a record that is not the query
       says so in words above everything else, rather than leaving a colour to carry it. */
    /* One banner, not two. Two warnings that mean the same thing train a reader to skip both.
       The resolution statement is the true one when it exists; the name mismatch is the
       fallback when it does not. Neither says anything about resolution being unbuilt, because
       it is built. */
    var nm = d.confidence && d.confidence.nameMatch;
    var unresolved = d.resolution && d.resolution.status === 'incomplete';
    if (unresolved) {
      html += '<div class="panel" style="margin-top:14px"><div class="body"><div class="alert"><strong>السجل ده مش شركة متحددة الهوية.</strong> '
        + esc((d.resolution.reason || 'المصدر اللي كان هيحدد الكيان مردّش') + ' اللي تحت هو سجل الخريطة "' + ((d.entity && d.entity.name) || 'مفيش') + '"، معلَّم إنه مؤقت، ومش بنقول إنه "' + ((d.meta && d.meta.query) || '') + '".') + '</div></div></div>';
    } else if (nm && nm.mismatched) {
      html += '<div class="panel" style="margin-top:14px"><div class="body"><div class="alert"><strong>ده غالباً مش الكيان اللي سألت عنه.</strong> '
        + esc('أقرب سجل اتلقى هو "' + ((d.entity && d.entity.name) || 'مفيش') + '"، والسؤال كان "' + ((d.meta && d.meta.query) || '') + '". الثقة متقفلة عند "' + ((d.confidence && d.confidence.label) || 'منخفضة') + '" عشان السبب ده، مهما كانت إجابة المصادر التانية.') + '</div></div></div>';
    }
    var s = d.sanctions;
    if (s && s.status === 'ok' && s.hits > 0) {
      html += '<div class="panel" style="margin-top:14px"><div class="body"><div class="alert"><strong>إصابة في قايمة العقوبات.</strong> '
        + esc(s.hits + ' مطابقة محتملة في قايمة عقوبات عامة، نسخة القايمة ' + (s.listDate || 'مش معروفة') + '. المطابقة مرشح لبني آدم يراجعه، مش تحديد هوية.') + '</div></div></div>';
    }

    var meta = [];
    var isIdentifier = d.queryType === 'national_id' || d.queryType === 'phone' || d.queryType === 'email';
    if (isIdentifier) {
      /* an identifier is not an entity: the block says what was submitted and what it is,
         instead of printing a placeholder name */
      var kind = d.queryType === 'national_id' ? 'رقم قومي مصري (14 رقم)' : d.queryType === 'phone' ? 'رقم تليفون' : 'عنوان بريد إلكتروني';
      var shownValue = (d.nationalId && d.nationalId.digitsMasked) || (d.phone && d.phone.shown) || (d.email && d.email.address) || (d.meta && d.meta.query) || '';
      meta.push(['اللي اتقدم', shownValue]);
      meta.push(['نوعه', kind]);
      if (d.nationalId && d.nationalId.governorate) meta.push(['المحافظة في الرقم', d.nationalId.governorate]);
      if (d.phone && d.phone.operator) meta.push(['الشبكة', d.phone.operator]);
      if (d.phone && d.phone.area) meta.push(['كود المنطقة', d.phone.area.code + ' — ' + d.phone.area.name]);
      if (d.email && d.email.syntax) meta.push(['الدومين', d.email.syntax.domain]);
      var ib = '';
      /* the first two rows restate what was typed; the rest are read from the number or address */
      for (var mi = 0; mi < meta.length; mi++) ib += plainRow(meta[mi][0], meta[mi][1], mi < 2 ? 'submitted' : null);
      html += section('اللي اتقدم', ib);
      meta = [];
    }
    if (ent.name) meta.push(['الاسم', ent.name]);
    if (ent.type) meta.push(['الشكل', ent.type]);
    if (ent.category) meta.push(['الفئة', ent.category]);
    if (ent.address) meta.push(['العنوان', ent.address]);
    if (ent.city) meta.push(['المدينة', ent.city]);
    if (ent.country) meta.push(['البلد', ent.country]);
    if (ent.osmUrl) meta.push(['سجل OpenStreetMap', ent.osmUrl]);
    /* the country the reader narrowed the registry search to, stated rather than implied */
    if (d.meta && d.meta.inputs && d.meta.inputs.country) meta.push(['بحث السجل محصور على', d.meta.inputs.country]);
    if (meta.length) {
      var b = '';
      for (var i = 0; i < meta.length; i++) b += plainRow(meta[i][0], meta[i][1]);
      html += section('الكيان', b);
    }

    /* Evidence dependency comes before the fact sections: a reader should know how much
       independent material stands behind the report before reading what it says. */
    if (d.computation && !d.computation.error) {
      var cp = '';
      var g = d.computation.graph || {};
      var pr = (g.pageRank && g.pageRank.values) || {};
      var top = Object.keys(pr).sort(function (a, b) { return pr[b] - pr[a]; }).slice(0, 3);
      cp += plainRow('الرسم', String(g.nodes || 0) + ' عقدة، ' + String(g.edges || 0) + ' وصلة');
      cp += plainRow('ترتيب الصفحة (pagerank@1)', top.length ? top.map(function (k) { return k + ' ' + Number(pr[k]).toFixed(4); }).join(' · ') : 'مفيش عقد');
      var bv = (g.betweenness && g.betweenness.values) || {};
      var btop = Object.keys(bv).sort(function (a, b) { return bv[b] - bv[a]; }).slice(0, 2);
      cp += plainRow('الوساطة (brandes-betweenness@1)', btop.length
        ? btop.map(function (k) { return k + ' ' + Number(bv[k]).toFixed(4); }).join(' · ') + ' (أعلى ' + Object.keys(bv).length + ' عقدة)'
        : 'مفيش عقد');
      cp += plainRow('المجتمعات (louvain@1)', String(Object.keys((g.communities && g.communities.communities) || {}).length) + ' مجتمع · معامل التقسيم ' + String((g.communities && g.communities.modularity) || 0));
      cp += plainRow('المكوّنات (components@1)', String((g.components && g.components.count) || 0));
      if (d.computation.contractProblems && d.computation.contractProblems.length) {
        cp += '<div class="row"><div><span class="state blocked"><span class="dot"></span>شرط</span></div>'
          + '<div class="what"><b style="font-weight:600">سجلات مش محققة الشرط</b><span class="why">'
          + esc(d.computation.contractProblems.join('; ')) + '</span></div><div class="link"></div></div>';
      } else {
        cp += plainRow('الشروط', 'entity@1 وevidence@1 متحققين: كل سجل بيسمّي مصدره وتاريخ قراءته');
      }
      var fs = d.candidates && d.candidates.fellegiSunter;
      if (fs && !fs.error && !fs.skipped && fs.candidates && fs.candidates.length) {
        var lead = fs.candidates[0];
        var stateCls = fs.outcome === 'identified' ? 'found' : (fs.outcome === 'ambiguous' ? 'blocked' : 'unavailable');
        var stateLabel = fs.outcome === 'identified' ? 'اتحدد' : (fs.outcome === 'ambiguous' ? 'ملتبس' : 'مفيش مطابقة');
        cp += '<div class="row"><div><span class="state ' + stateCls + '"><span class="dot"></span>' + stateLabel + '</span></div>'
          + '<div class="what"><b style="font-weight:600">' + esc(lead.name || 'مرشح') + ' · احتمال '
          + esc(Number(lead.probability).toFixed(4)) + '</b><span class="why">'
          + esc(fs.reason) + ' (fellegi-sunter@1، الاحتمال المبدئي ' + esc(String(fs.prior)) + '، '
          + esc(String(fs.candidates.length)) + ' مرشح اتقيّم، الهامش '
          + esc(Number(fs.margin).toFixed(4)) + ' مقابل المطلوب ' + esc(String(fs.minMargin)) + ')</span></div>'
          + '<div class="link">' + (lead.osmUrl ? '<a href="' + esc(lead.osmUrl) + '">السجل</a>' : '') + '</div></div>';
        cp += plainRow('اللي حسمها', (lead.contributions || []).map(function (c) {
          return c.field + (c.agree ? ' متفق ' : ' مختلف ') + (c.weight > 0 ? '+' : '') + c.weight.toFixed(2) + ' بتة';
        }).join(' · ') || 'مفيش خانة كانت ليها قيمة على الجانبين');
        cp += plainRow('الأوزان (m/u)', (fs.fieldParams || []).map(function (f) { return f.field + ' m=' + f.m + ' u=' + f.u; }).join(' · '));
        if (fs.disagreement) {
          var disLabel = fs.outcome === 'ambiguous' ? 'مش متأكد' : 'الطرق مختلفة';
          cp += '<div class="row"><div><span class="state blocked"><span class="dot"></span>' + disLabel + '</span></div>'
            + '<div class="what"><b style="font-weight:600">المقارنة خانة خانة مش بتأكد السجل اللي فوق</b><span class="why">'
            + esc(fs.disagreement) + '</span></div><div class="link"></div></div>';
        }
      } else if (fs && fs.skipped) {
        cp += plainRow('المرشحين (fellegi-sunter@1)', 'ماتشغّلش: ' + fs.skipped);
      } else if (fs && fs.error) {
        cp += plainRow('المرشحين (fellegi-sunter@1)', fs.note + ' (' + fs.error + ')');
      }
      var tl = d.timeline;
      if (tl && !tl.error) {
        var tlVerdict;
        if (!tl.order || !tl.order.dated.length) tlVerdict = 'مفيش أحداث بتاريخ: مفيش حاجة تترتب';
        else {
          tlVerdict = String(tl.order.dated.length) + ' حدث بتاريخ على مدى ' + String(tl.spanDays === null ? '؟' : tl.spanDays) + ' يوم';
          tlVerdict += (tl.proximity && tl.proximity.pairs && tl.proximity.pairs.length)
            ? '، ' + String(tl.proximity.pairs.length) + ' زوج داخل ' + String(tl.proximity.windowDays) + ' يوم'
            : '، مفيش اتنين داخل ' + String((tl.proximity && tl.proximity.windowDays) || 30) + ' يوم';
        }
        cp += plainRow('الخط الزمني (temporal@1)', tlVerdict);
        if (tl.proximity && tl.proximity.pairs && tl.proximity.pairs.length) {
          cp += plainRow('ملاحظة الخط الزمني', 'قريبين في الوقت بس: حدثين بنفس التاريخ أو في نفس الفترة مش علاقة، والتقرير ده مش بيستنتج منها سبب.');
        }
      } else if (tl && tl.error) {
        cp += plainRow('الخط الزمني (temporal@1)', 'ماتشغّلش: ' + tl.note);
      }
      var sim = d.similarity;
      if (sim && !sim.error && typeof sim.best === 'number') {
        cp += plainRow('الصياغة (similarity@1)', sim.band + ' · ' + Number(sim.best).toFixed(4) + ' · سؤال مختلف عن الهوية اللي فوق');
        cp += plainRow('ملاحظة الصياغة', 'محسوبة على الكلمات، مش على تضمينات: مفيش نموذج ومفيش تكلفة. مش بتقرر إن دول نفس الكيان: ' + (sim.cannot || 'مش شايفة المعنى المكتوب بكلمات تانية'));
        if (sim.identity) {
          cp += plainRow('الصياغة مقابل الهوية', sim.identity.established
            ? 'الهوية متثبتة من ' + sim.identity.basis + '، مش من الدرجة دي'
            : 'الهوية مش متثبتة: تشابه صياغة ' + Number(sim.best).toFixed(4) + ' مش إجابة على سؤال هل دول نفس الكيان');
        }
      } else if (sim && sim.error) {
        cp += plainRow('الصياغة (similarity@1)', 'ماتشغّلش: ' + sim.note);
      }
      var hy = d.hypotheses;
      if (hy && !hy.error && hy.pair && !hy.pair.refused) {
        var hOut = hy.pair.outcome;
        var hVerdict = hOut === 'cannot distinguish' ? 'مش قادر أفرق بين الادعاءين' : hOut === 'primary better supported' ? 'السجل اللي ظاهر مدعوم أكتر من اسم مشابه' : 'الاسم المشابه مدعوم أكتر من السجل اللي ظاهر';
        cp += plainRow('الادعاءات (hypothesis-pair@1)', hVerdict + ' · الأساس: ' + (hy.basis || 'مش مذكور'));
        cp += plainRow('الادعاء المقابل', (hy.pair.counter && hy.pair.counter.statement ? hy.pair.counter.statement : 'مش مذكور') + ' · مع ' + String((hy.pair.counter && hy.pair.counter.supporting && hy.pair.counter.supporting.weight) || 0) + '، ضد ' + String((hy.pair.counter && hy.pair.counter.contradicting && hy.pair.counter.contradicting.weight) || 0));
      } else if (hy && (hy.error || (hy.pair && hy.pair.refused))) {
        cp += plainRow('الادعاءات (hypothesis-pair@1)', 'ماتوزنش: ' + (hy.note || (hy.pair && hy.pair.note) || 'مفيش أساس'));
      }
      /* verdict first, arithmetic after: he reads these on a phone */
      var an = d.anomaly && d.anomaly.result;
      if (an && !(d.anomaly && d.anomaly.error)) {
        var anR = an.robust || {};
        var anVerdict = anR.anomalies && anR.anomalies.length
          ? String(anR.anomalies.length) + ' شهر بعيد عن الباقي'
          : (an.points < 8
            ? 'مش قادر أحكم: ' + String(an.points) + ' شهر، محتاج 8'
            : (/MAD is 0/.test(anR.note || '') ? 'مفيش تشتت نحكم عليه: كل شهر بنفس العدد' : 'مفيش شهر بعيد عن الباقي'));
        cp += plainRow('الشذوذ (anomaly@1)', anVerdict + ' · الحد ±' + String((an.robust && an.robust.threshold) || 3.5));
      } else if (d.anomaly && d.anomaly.error) {
        cp += plainRow('الشذوذ (anomaly@1)', 'ماتشغّلش: ' + d.anomaly.note);
      }
      cp += plainRow('التخزين', d.computation.persistence);
      html += section('الحساب', cp);
    } else if (d.computation && d.computation.error) {
      html += section('الحساب', plainRow('ماتشغّلش', d.computation.note + ' (' + d.computation.error + ')'));
    }

    if (d.evidence && d.evidence.items) {
      var ev = '';
      var split = d.evidence.origins < d.evidence.items;
      ev += '<div class="row"><div><span class="state ' + (split ? 'blocked' : 'found') + '"><span class="dot"></span>'
        + (split ? 'مصادر أصلية أقل من العناصر' : 'كل عنصر بمصدر واحد') + '</span></div>'
        + '<div class="what"><b style="font-weight:600">' + esc(String(d.evidence.items)) + ' عنصر منشور، '
        + esc(String(d.evidence.origins)) + ' مجموعة بمصدر أصلي مسمّى</b><span class="why">' + esc(d.evidence.note) + '</span></div>'
        + '<div class="link"></div></div>';
      (d.evidence.groups || []).forEach(function (g, i) {
        var pubs = (g.publishers || []);
        var others = pubs.filter(function (p) { return p !== g.origin; });
        ev += '<div class="row"><div><span class="state ' + (!g.origin ? 'unavailable' : (g.count > 1 ? 'blocked' : 'answered')) + '"><span class="dot"></span>'
          + (!g.origin ? 'مفيش مصدر أصلي' : (g.count > 1 ? 'قصة مشتركة' : 'واحد')) + '</span></div>'
          + '<div class="what"><b style="font-weight:600">' + esc(g.origin || 'معرفناش نحدد المصدر الأصلي') + '</b>'
          + (g.originDate ? ' · ' + esc(g.originDate) : '')
          + '<span class="why">' + (g.count > 1
            ? esc(String(g.count)) + ' عنصر شايل القصة دي' + (others.length ? '، ونشرها كمان ' + esc(others.join(', ')) : '') + '. محسوبة مرة واحدة، عند المصدر الأصلي.'
            : 'عنصر واحد' + (others.length ? '، شالها كمان ' + esc(others.join(', ')) : '، مفيش إعادة نشر اتلقت في التشغيل ده')) + '</span></div>'
          + '<div class="link">' + (g.originUrl ? '<a href="' + esc(g.originUrl) + '">المصدر الأصلي</a>' : '') + '</div></div>';
      });
      var es = d.evidenceScore;
      if (es && es.claimSupport !== null && es.claimSupport !== undefined) {
        ev += '<div class="row"><div><span class="state answered"><span class="dot"></span>دعم</span></div>'
          + '<div class="what"><b style="font-weight:600">' + esc(Number(es.claimSupport).toFixed(4)) + ' دعم من '
          + esc(String(es.independentOrigins)) + ' مصدر مستقل</b><span class="why">'
          + 'مش شريحة الثقة اللي فوق: دي بتقيّم مطابقة الكيان، ودي بتقيّم العناصر المنشورة. '
          + esc(es.note) + ' (' + esc(es.formula) + ')</span></div><div class="link">evidence-score@1</div></div>';
        (es.groups || []).forEach(function (s) {
          ev += '<div class="row"><div><span class="state unavailable"><span class="dot"></span>' + esc(s.classLabel) + '</span></div>'
            + '<div class="what"><b style="font-weight:600">' + esc(s.origin || 'المصدر الأصلي مش متحدد') + ' · دعم ' + esc(Number(s.support).toFixed(4)) + '</b>'
            + '<span class="why">الوزن ' + esc(String(s.classWeight)) + ' × الحداثة ' + esc(String(s.recency))
            + ' (' + esc(s.recencyBasis) + ')' + (s.copies > 1 ? ' · ' + esc(String(s.copies)) + ' نسخة اتحسبت مرة واحدة' : '') + '</span></div>'
            + '<div class="link"></div></div>';
        });
      } else if (es) {
        ev += '<div class="row"><div><span class="state unavailable"><span class="dot"></span>دعم</span></div>'
          + '<div class="what"><b style="font-weight:600">مفيش رقم دعم</b><span class="why">' + esc(es.note) + '</span></div><div class="link">evidence-score@1</div></div>';
      }
      html += section('الاعتماد بين المصادر', ev);
    }

    /* identity verification: the state, the checks one by one, what is not built, and the
       sources with their own measured times. Nothing here is summarised into a single word. */
    if (d.verification) {
      var vb = '';
      vb += plainRow('الحالة', d.verification.label);
      if (d.verification.reason) vb += plainRow('السبب', d.verification.reason);
      if (d.verification.source) vb += plainRow('المصدر', d.verification.source);
      if (d.verification.checkedAt) vb += plainRow('اتفحص في', d.verification.checkedAt);
      if (d.verification.limits) vb += plainRow('حدود الفحص', d.verification.limits);
      html += section('التحقق', vb);
      var cb = '';
      var checks = d.checks || [];
      for (var ci = 0; ci < checks.length; ci++) {
        var ch = checks[ci];
        var mark = ch.status === 'pass' ? 'عدّى' : ch.status === 'fail' ? 'فشل' : ch.status === 'warn' ? 'تحذير' : 'مالوش حكم';
        var cls2 = ch.status === 'pass' ? 'ok' : ch.status === 'fail' ? 'bad' : 'unknown';
        cb += '<div class="row"><div><span class="state ' + cls2 + '"><span class="dot"></span>' + mark + '</span></div><div class="what"><b>' + esc(ch.label) + '</b>: ' + esc(ch.detail) + (ch.source ? ' <span style="opacity:.6">· ' + esc(ch.source) + '</span>' : '') + '</div><div></div></div>';
      }
      if (d.nationalId && d.nationalId.checkDigit) {
        var cdg = d.nationalId.checkDigit;
        cb += '<div class="row"><div><span class="state unknown"><span class="dot"></span>مالوش حكم</span></div><div class="what"><b>' + esc(cdg.label) + '</b>: ' + esc(cdg.reason) + '</div><div></div></div>';
      }
      if (checks.length || (d.nationalId && d.nationalId.checkDigit)) html += section('الفحوصات، واحد واحد', cb);
      if (d.officialVerification) {
        html += section('التحقق الرسمي', plainRow('الحالة', d.officialVerification.label) + plainRow('السبب', d.officialVerification.reason || ''));
      }
      if (d.notBuilt && d.notBuilt.length) {
        var nb = '';
        for (var ni = 0; ni < d.notBuilt.length; ni++) nb += plainRow(d.notBuilt[ni].name, d.notBuilt[ni].why);
        html += section('حاجات مش مبنية في النسخة دي', nb);
      }
    }

    if (d.sourceDiagnostics && d.sourceDiagnostics.rows && d.sourceDiagnostics.rows.length) {
      var sd = '';
      for (var si = 0; si < d.sourceDiagnostics.rows.length; si++) {
        var rr = d.sourceDiagnostics.rows[si];
        sd += plainRow(rr.name, rr.status + (rr.contributed ? ' · ضاف دليل' : ' · ماضافش دليل') + ' · ' + rr.msLabel);
      }
      html += section('المصادر، مصدر مصدر', sd + plainRow('الخلاصة', d.sourceDiagnostics.sentence));
    }

    var order = [['identity', 'الهوية'], ['corporate', 'الهيكل المسجّل'], ['registries', 'السجلات'], ['corroboration', 'تأكيد متبادل'], ['budget', 'ميزانية المصادر'], ['registryAccess', 'السجلات، مصدر مصدر'], ['thirdParty', 'واجهات سجلات من طرف تالت (مش السجلات نفسها)'], ['filings', 'الإيداعات'], ['domain', 'الدومين'], ['archive', 'الأرشيف العام'], ['scans', 'الفحوصات العامة'], ['site', 'الموقع'], ['offerings', 'اللي بيقدمه'], ['people', 'الأشخاص'], ['photos', 'الصور'], ['reputation', 'السمعة'], ['branches', 'الفروع']];
    /* the Corporate page shows only its own sections; the report page shows all of them */
    var only = (document.querySelector('.wrap') && document.querySelector('.wrap').dataset.sections || '').split(',').filter(Boolean);
    if (only.length) order = order.filter(function (o) { return only.indexOf(o[0]) !== -1; });
    for (var k = 0; k < order.length; k++) {
      var sec = d[order[k][0]];
      if (!sec) continue;
      var body = Array.isArray(sec) ? renderObject({ items: sec }, 0) : renderObject(sec, 0);
      if (body) html += section(order[k][1], body);
    }

    html += list('الفجوات', d.gaps, '');
    html += list('حدود التقرير ده', d.limitations, '');

    if (d.meta && d.meta.sources && d.meta.sources.length) {
      var sb = '';
      for (var m = 0; m < d.meta.sources.length; m++) sb += plainRow('المصدر', d.meta.sources[m]);
      html += section('مصادر اتقرت للتقرير ده', sb);
    }

    $('sections').innerHTML = html;
    $('panelTitle').textContent = (ent.name || d.meta.query) + ' — تقرير';
    $('panelMeta').textContent = (d.meta.generatedAt || '').replace('T', ' ').slice(0, 19);
    $('panel').hidden = false;
    $('hardfail').hidden = true;
  }

  /* The sanctions screen arrives as its own request, after the report is drawn. It carries its
     own CPU allowance, so it can fail without taking the report with it: a failure paints the
     section as "could not run this time" and leaves every other section as it was. One retry,
     because a refusal here is usually the allowance of that one invocation. */
  function askSanctions(q) {
    function once(left) {
      return fetch('/api/sanctions', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: q }), cache: 'no-store',
      }).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      }).then(function (s) {
        if (!s || !s.status) throw new Error('no status');
        return s;
      }).catch(function (e) {
        if (left > 0) return new Promise(function (res) { setTimeout(res, 900); }).then(function () { return once(left - 1); });
        throw e;
      });
    }
    return once(1).catch(function () {
      return {
        status: 'failed',
        reason: 'فحص العقوبات مش قادر يشتغل المرة دي: السيرفر خلص حصة المعالجة بتاعته للطلب ده. باقي التقرير مش متأثر، ودي مش نتيجة نضيفة.',
        items: [],
      };
    });
  }

  function fillSanctions(d, q) {
    if (!(d.registries && d.registries.sanctions && d.registries.sanctions.status === 'not-run-yet')) return;
    askSanctions(q).then(function (s) {
      d.registries.sanctions = s;
      try { render(d); } catch (e) { /* the first render stands */ }
    });
  }

  $('f').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var q = $('q').value.trim();
    if (!q) return;
    $('panel').hidden = false;
    $('panelTitle').textContent = 'بقرا المصادر العامة…';
    $('panelMeta').textContent = '';
    $('totals').innerHTML = '';
    $('sections').innerHTML = '';
    $('hardfail').hidden = true;
    /* kept outside the try so the failure branches can still put the identity back on screen */
    var first = null;
    try {
      var payload = { q: q, city: $('city') ? $('city').value.trim() : '', country: $('country') ? $('country').value.trim() : '', pick: '' };
      /* Two stages. The first asks for the core: who the record is, what the registry says, and
         the corporate structure. It is painted the moment it lands, so a reader sees the record
         instead of a spinner, and its registry answer travels back with the second request so
         that request's allowance is spent on the sources rather than on asking the registry
         again. A second request that fails leaves the core on screen and says so. */
      try {
        var r0 = await fetch('/api/report', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({}, payload, { phase: 'core' })),
          cache: 'no-store'
        });
        if (r0.ok) first = await r0.json();
        if (first && first.error) first = null;
      } catch (e) { first = null; }
      if (first) {
        render(first);
        $('panelMeta').textContent = 'باقي المصادر بتتقرا…';
      }
      var r = await fetch('/api/report', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({}, payload, { phase: 'enrich', seed: (first && first.registrySeed) || null })),
        cache: 'no-store'
      });
      var d = await r.json();
      if (!r.ok || d.error) {
        if (first) {
          $('panelMeta').textContent = 'باقي المصادر مردّتش: ' + (d.message || ('HTTP ' + r.status)) + '. اللي فوق هو اللي اتقرا بالفعل.';
          return;
        }
        /* no empty report card: a failure shows the alert and nothing that looks like a
           report which came back with no findings */
        $('hardfail').hidden = false;
        $('hardfailText').textContent = d.message || ('خدمة التقرير ردت HTTP ' + r.status);
        $('panel').hidden = true;
        $('totals').innerHTML = '';
        $('sections').innerHTML = '';
        return;
      }
      render(d);
      fillSanctions(d, q);
    } catch (e) {
      /* the second request threw after the identity had already been painted: put the identity
         back and say the sources did not come back, rather than clearing a real answer */
      if (first) {
        try { render(first); } catch (e2) { /* the first render stands */ }
        $('panelMeta').textContent = 'باقي المصادر مردّتش: ' + (e && e.message ? e.message : 'خطأ مش معروف') + '. اللي فوق هو اللي اتقرا بالفعل.';
        return;
      }
      /* one case, one alert. the error branch above already clears the report; this branch
         did not, so a request that threw after a previous render left the old report on
         screen with its own banner and put "Nothing was returned." underneath it. */
      $('hardfail').hidden = false;
      $('hardfailText').textContent = 'خدمة التقرير مردّتش: ' + (e && e.message ? e.message : 'خطأ مش معروف');
      $('panel').hidden = true;
      $('totals').innerHTML = '';
      $('sections').innerHTML = '';
    }
  });
})();
