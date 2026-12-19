/* The single field. It says which reading it took before anything runs, and offers the other
   reading in one click when the shape genuinely fits two. The report itself renders through
   domain.js, unchanged, so every section, every gap and the whole Not run panel survive here:
   the page is minimal, the answer is not. */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }

  /* Arabic, and written rather than translated: the reading line is the first sentence a reader
     meets, and a sentence that sounds like machine translation sets the tone for everything
     under it. Proper nouns keep their own script; these are not proper nouns. */
  var LABEL = {
    domain: 'دومين',
    email: 'بريد إلكتروني',
    phone: 'رقم تليفون',
    id: 'رقم قومي',
    name: 'شركة أو مكان أو شخص',
  };

  /* the same shapes the server distinguishes, decided here only to be able to say it out loud
     before the request goes; the report states its own reading when it answers */
  function classify(v) {
    var s = String(v || '').trim();
    if (!s) return null;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return { type: 'email', why: 'فيها @ ونقطة بعدها' };
    if (/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(s) && !/\s/.test(s)) return { type: 'domain', why: 'دي شكل دومين' };
    var digits = s.replace(/[\s\-()+]/g, '');
    if (/^\d+$/.test(digits)) {
      if (digits.length === 14) return { type: 'id', why: '١٤ رقم: شكل الرقم القومي المصري' };
      if (digits.length >= 8 && digits.length <= 15) {
        return { type: 'phone', why: 'أرقام بس، ' + digits.length + ' رقم: دي قراية رقم تليفون' };
      }
    }
    return { type: 'name', why: 'كلمات من غير دومين ولا رقم: اسم محتاج أتأكد منه' };
  }

  function say(cls) {
    var el = $('reading');
    if (!cls) { el.innerHTML = ''; return; }
    /* one reading, said plainly. The "see it as" switch went with the password reading it existed
       for: a public page that offers to treat what you typed as a password is a page inviting a
       stranger to paste one. */
    el.innerHTML = 'بقراها كـ <b>' + LABEL[cls.type] + '</b> — ' + cls.why + '.';
  }

  /* The answer must still say what it could not do. The report carries every source with its
     status and its reason; this lifts the ones that did not run to the top of the answer, where
     a reader meets them before the facts, instead of leaving them to be found further down. */
  var lastReport = null;
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  /* A report can be refused because the invocation ran out of its processing allowance, and that
     is a fact about one attempt, not about the query: the same request usually succeeds a moment
     later on a fresh invocation. So the page tries it twice more with a short backoff before it
     shows anything, and if it still fails it says what happened in his language instead of
     printing a status code. */
  var RETRYABLE = { 502: 1, 503: 1, 504: 1 };
  /* The page takes a company name, a domain, an email, a phone or a national ID. It never needs a
     password, and a warning is advice, not a guard: a value that looks like a secret is not sent at
     all. The rule is the same one the server applies, so a value refused here is refused there. */
  var SECRET_SYMBOLS = /[!#$%^*=~`{}[\]|\\;"<>?]/;
  function looksLikeSecret(v) {
    var s = String(v || '').trim();
    if (!s) return false;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return false;
    /* a full URL is a query whatever it carries: a query string with ? and = is a link, not a secret */
    if (/^https?:\/\/\S+$/i.test(s)) return false;
    if (/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(s)) return false;
    var digits = s.replace(/[\s\-()+.]/g, '');
    if (/^\d+$/.test(digits) && digits.length >= 4 && digits.length <= 15) return false;
    if (SECRET_SYMBOLS.test(s)) return true;
    var words = s.split(/\s+/).filter(Boolean);
    /* eight, not four: five-word official names are ordinary in Arabic, and refusing a real
       entity as a password fails the honest user */
    if (words.length >= 8) return true;
    if (words.length === 1 && s.length >= 12 && /[a-z]/i.test(s) && /\d/.test(s) && s.indexOf('.') === -1) return true;
    return false;
  }
  var SECRET_REFUSAL = 'القيمة دي شكلها كلمة سر أو كود دخول، فماتبعتتش خالص. الخانة دي بتاخد اسم شركة أو دومين أو بريد إلكتروني أو رقم تليفون أو رقم قومي: اكتب واحد من دول وهنجيب التقرير.';
  function refuseLocally() {
    var el = document.getElementById('reading');
    if (el) el.textContent = SECRET_REFUSAL;
    var w = document.getElementById('warn');
    if (w) w.classList.add('hit');
    return new Response(JSON.stringify({ error: 'not_a_query', message: SECRET_REFUSAL }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  var CPU_MESSAGE = 'التقرير مش اتبنى المرة دي: السيرفر خلص حصة المعالجة بتاعته للطلب ده. جرّب تاني بعد لحظة، وغالبًا هينجح.';
  function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  if (realFetch) {
    window.fetch = function (url, opts) {
      var isReport = String(url).indexOf('/api/report') !== -1;
      /* nothing that looks like a secret leaves the page, whatever called fetch */
      if (isReport && opts && typeof opts.body === 'string') {
        var sent = null;
        try { sent = JSON.parse(opts.body); } catch (e) { sent = null; }
        if (sent && looksLikeSecret(sent.q)) return Promise.resolve(refuseLocally());
      }
      var attempt = 0;
      function go() {
        return realFetch(url, opts).then(function (res) {
          if (isReport && RETRYABLE[res.status] && attempt < 2) {
            attempt += 1;
            return pause(attempt === 1 ? 700 : 1800).then(go);
          }
          if (isReport && RETRYABLE[res.status]) {
            /* two retries and still nothing: hand the page a sentence, not a status code */
            return new Response(JSON.stringify({ error: 'processing_allowance', message: CPU_MESSAGE }), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          return res;
        }, function (err) {
          if (isReport && attempt < 2) { attempt += 1; return pause(attempt === 1 ? 700 : 1800).then(go); }
          throw err;
        });
      }
      return go().then(function (res) {
        try {
          if (isReport) {
            res.clone().json().then(function (d) { lastReport = d; paintNotRun(); }).catch(function () {});
          }
        } catch (e) {}
        return res;
      });
    };
  }

  var NOT_RUN = { 'not-applicable': 1, 'needs-key': 1, 'no-free-tier': 1, 'not-run': 1, 'closed': 1, 'no-open-api': 1, 'refused': 1, 'timed-out': 1, 'rate-limited': 1, 'failed': 1, 'skipped': 1, 'threw': 1 };

  function nrRow(r) {
    return '<div class="nr-row"><span class="nr-st">' + stName(r.status) + '</span>'
      + '<div><b>' + (r.label || 'مصدر') + '</b><span class="nr-why">' + (r.note || 'مفيش سبب مسجّل') + '</span></div></div>';
  }

  /* reasons grouped, because a list where twelve rows say "does not apply to this query" is a list
     nobody reads, and the one row that matters is lost in it. Sources that were supposed to run
     and did not keep their own row and their own words. */
  var GROUPS = [
    { key: 'not-applicable', label: 'مالهاش علاقة بالتحقق ده', test: function (st) { return st === 'not-applicable'; } },
    { key: 'needs', label: 'محتاج مفتاح أو خطة مدفوعة', test: function (st) { return st === 'needs-key' || st === 'no-free-tier' || st === 'closed' || st === 'no-open-api'; } },
    { key: 'slow', label: 'مردّش في الوقت', test: function (st) { return st === 'timed-out'; } },
    { key: 'budget', label: 'متسألش: وصلنا سقف الطلبات', test: function (st) { return st === 'not-run' || st === 'not-asked-budget' || st === 'skipped'; } },
  ];
  /* the status a source reports, said in Arabic. The English codes stay in the data; this is only
     how they are printed. */
  var ST = {
    'not-applicable': 'مالهاش علاقة', 'needs-key': 'محتاج مفتاح', 'no-free-tier': 'مدفوع', 'closed': 'مقفول',
    'no-open-api': 'مفيش واجهة مفتوحة', 'refused': 'رفض', 'timed-out': 'مردّش', 'rate-limited': 'حدّد الطلبات',
    'failed': 'فشل', 'skipped': 'متخطّى', 'threw': 'وقع', 'not-run': 'متسألش', 'not-asked-budget': 'متسألش',
  };
  function stName(st) { return ST[st] || String(st || '').replace(/-/g, ' '); }

  function paintNotRun() {
    var host = $('sections');
    if (!host || !lastReport) return;
    var rows = [];
    var seen = {};
    function add(label, status, note, url) {
      var key = label + '|' + status;
      if (seen[key]) return;
      seen[key] = 1;
      rows.push({ label: label, status: status, note: note, url: url });
    }
    (lastReport.connectors || []).forEach(function (c) {
      if (!NOT_RUN[c.status]) return;
      add(c.label || c.id, c.status, c.note || '', c.url || null);
    });
    (lastReport.extraSources || []).forEach(function (c) {
      if (!NOT_RUN[c.status]) return;
      add(c.name || c.id, c.status, c.reason || '', c.url || null);
    });
    /* never repaint a block that is already there: repainting while it is open recomputed the
       count from a half-rendered list, which is how the same page showed 3, then 11, then 7 */
    var existing = document.getElementById('notrun');
    if (existing) return;
    var box = document.createElement('div');
    box.id = 'notrun';
    var html = '<div class="nr-head">مش داخل الإجابة دي</div>';
    if (!rows.length) {
      html += lastReport.enrichmentPending
        ? '<div class="nr-row"><span class="nr-st">لسه</span><div><b>باقي المصادر لسه ماتقراتش</b><span class="nr-why">المرحلة دي قرات الهوية والسجل والهيكل المسجّل. باقي المصادر بتتقرا في طلب تاني، فمفيش حكم عليها هنا.</span></div></div>'
        : '<div class="nr-row"><span class="nr-st">اشتغل</span><div><b>كل مصدر كان يقدر يشتغل اشتغل</b><span class="nr-why">مفيش حاجة اتخطّت ولا اترفضت في الرحلة دي.</span></div></div>';
    } else {
      /* 1. the sources that were supposed to run and did not: their own row, their own words */
      var individual = rows.filter(function (r) {
        return !GROUPS.some(function (g) { return g.test(r.status); });
      });
      individual.forEach(function (r) { html += nrRow(r); });
      /* 2. the rest, one line per reason class with a count, and the names inside it */
      var lines = [];
      GROUPS.forEach(function (g) {
        var hit = rows.filter(function (r) { return g.test(r.status); });
        if (!hit.length) return;
        var label = g.label;
        lines.push('<div class="nr-row"><span class="nr-st"><bdi dir="ltr">' + hit.length + ' ×</bdi></span><div><b>' + label + '</b>'
          + '<span class="nr-why">' + hit.map(function (r) { return r.label || 'مصدر'; }).join(' · ') + '</span></div></div>');
      });
      if (lines.length) html += lines.join('');
    }
    box.innerHTML = html;
    host.insertBefore(box, host.firstChild);
    /* a report is sixteen screens long on a phone: the way back to the field has to be at the end
       of it, and it must not be a pinned bar eating the top of a small screen */
    if (!document.getElementById('again')) {
      var again = document.createElement('div');
      again.id = 'again';
      again.innerHTML = '<button type="button" class="again-btn" id="againbtn">تحقق من حاجة تانية <span aria-hidden="true">↑</span></button>';
      host.appendChild(again);
      document.getElementById('againbtn').addEventListener('click', function () {
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
        input.focus({ preventScroll: true });
        input.select();
      });
    }
    var btn = document.getElementById('nrtoggle');
    var rest = document.getElementById('nrrest');
    if (btn && rest) {
      btn.addEventListener('click', function () {
        var open = btn.getAttribute('aria-expanded') === 'true';
        btn.setAttribute('aria-expanded', open ? 'false' : 'true');
        rest.hidden = open;
        var m = btn.textContent.match(/^(\+\d+ more source\(s\) did not run)/);
        btn.textContent = (open ? '+' + m[1].slice(1) : m[1]) + (open ? ' — اعرض كل سبب' : ' — اخفي');
      });
    }
    /* the report renderer replaces the contents of #sections when it finishes, which can wipe
       this block: put it back rather than depending on which of the two lands last */
    if (window.MutationObserver && !box._watched) {
      box._watched = true;
      var again = new MutationObserver(function () {
        if (!document.getElementById('notrun') && lastReport) paintNotRun();
      });
      again.observe(host, { childList: true });
    }
  }

  var input = $('q');
  if (!input) return;

  /* the empty state is centred; the moment there is an answer the field moves to the top and the
     report owns the page. The class is set from the DOM, so it also survives a re-render. */
  var mainEl = document.querySelector('.one');
  function syncLayout() {
    if (!mainEl) return;
    var panel = $('panel');
    var has = Boolean(panel && !panel.hidden && (panel.innerText || '').trim().length > 0);
    mainEl.classList.toggle('has-result', has);
  }
  var layoutTimer = null;
  function scheduleLayout() { clearTimeout(layoutTimer); layoutTimer = setTimeout(syncLayout, 60); }
  if (window.MutationObserver && mainEl) {
    new MutationObserver(scheduleLayout).observe(mainEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  syncLayout();
  input.addEventListener('input', function () { say(classify(input.value)); });
  input.addEventListener('change', function () { say(classify(input.value)); });
  /* a phone keyboard opens over the answer: scroll the answer into view once it arrives */
  var panel = $('panel');
  if (panel && window.MutationObserver) {
    var seen = false;
    new MutationObserver(function () {
      if (seen || panel.hidden) return;
      if (!(panel.innerText || '').trim()) return;
      seen = true;
      if (document.activeElement === input) input.blur();
      panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }).observe(panel, { childList: true, subtree: true, attributes: true });
  }
})();
