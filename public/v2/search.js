/* FARKO · Unified Search.
   Reads the input, states what it thinks it is, runs the engines that apply, and names
   the ones it did not run. No engine is simulated: a section with nothing behind it is
   listed in "Not run", never rendered as an empty result that reads like a clean one. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function chip(cls, label) { return '<span class="state ' + cls + '"><span class="dot"></span>' + esc(label) + '</span>'; }
  function n(x) { return Number(x || 0).toLocaleString('en-US'); }
  function row(cls, label, what, why, link, href) {
    return '<div class="row"><div>' + chip(cls, label) + '</div>'
      + '<div class="what">' + what + (why ? '<span class="why">' + why + '</span>' : '') + '</div>'
      + '<div class="link">' + (href ? '<a href="' + esc(href) + '">' + esc(link) + '</a>' : '') + '</div></div>';
  }
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' })
      .then(function (r) { return r.json(); });
  }
  function getJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /* What the input is read as. The shape decides first, and where a shape is genuinely
     ambiguous the reading is stated and the other reading is one click away. Nothing here
     silently turns one question into a different report. */
  function classify(raw) {
    var q = String(raw || '').trim();
    var lower = q.toLowerCase();

    /* an address with an @ in it and no spaces is an email, unless it is a handle */
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(q)) {
      return { type: 'email', why: 'it has the shape of an email address: a local part, an @, and a domain with a dot' };
    }
    if (/^@[a-z0-9._-]{2,}$/i.test(q)) {
      return { type: 'handle', why: 'it starts with @, which is how a handle is written' };
    }
    if (/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(\/.*)?$/i.test(q) || /^\d{1,3}(\.\d{1,3}){3}$/.test(q)) {
      return { type: 'domain', why: 'it has the shape of a domain: labels separated by dots and a final suffix' };
    }

    /* digits, and the two readings that a bare run of digits can have */
    var digits = q.replace(/[\s().\-]/g, '');
    if (/^\+?\d{3,}$/.test(digits)) {
      var bare = digits.replace(/^\+/, '');
      if (/^\+/.test(digits)) {
        return { type: 'phone', why: 'it is digits with a leading +, which is how an international number is written' };
      }
      if (bare.length === 14 && /^[23]/.test(bare)) {
        return {
          type: 'id',
          why: 'it is 14 digits starting with 2 or 3, the shape of an Egyptian national ID',
          alts: [{ type: 'phone', label: 'Read it as a phone number instead' }]
        };
      }
      if (bare.length >= 7 && bare.length <= 15) {
        return {
          type: 'phone',
          why: 'it is ' + bare.length + ' digits, the length of a phone number',
          alts: bare.length === 14 ? [{ type: 'id', label: 'Read it as a national ID instead' }] : []
        };
      }
      return { type: 'phone', why: 'it is digits, and nothing else in the input points to another reading' };
    }

    if (/\s/.test(q)) {
      return { type: 'name', why: 'it has spaces in it, so it is read as a name: a company, a person or a place' };
    }

    /* one bare word is the real ambiguity: a company called telekom and a handle called
       telekom are both plausible, and the two produce completely different reports. */
    return {
      type: 'name',
      why: 'a single word with no spaces is read as a name, because a company or a place is the more common thing typed here. A username with the same spelling is one click away, and it is a different report.',
      alts: [{ type: 'handle', label: 'Run it as a username instead' }]
    };
  }

  /* An Egyptian national ID carries its own facts in the number: a century digit, a date,
     a governorate code, a sequence whose last digit gives the sex, and a fourteenth digit whose
     algorithm is not published and is therefore not validated. The
     page decodes those locally. It is not sent anywhere and it is never reversed to a
     person: no lookup exists here and none is claimed. */
  var GOV = {
    '01': 'Cairo', '02': 'Alexandria', '03': 'Port Said', '04': 'Suez', '11': 'Damietta',
    '12': 'Dakahlia', '13': 'Sharqia', '14': 'Qalyubia', '15': 'Kafr El-Sheikh', '16': 'Gharbia',
    '17': 'Monufia', '18': 'Beheira', '19': 'Ismailia', '21': 'Giza', '22': 'Beni Suef',
    '23': 'Fayoum', '24': 'Minya', '25': 'Asyut', '26': 'Sohag', '27': 'Qena', '28': 'Aswan',
    '29': 'Luxor', '31': 'Red Sea', '32': 'New Valley', '33': 'Matrouh', '34': 'North Sinai',
    '35': 'South Sinai', '88': 'issued abroad', '99': 'not assigned'
  };
  function decodeId(digits) {
    var d = String(digits || '').replace(/\D/g, '');
    var problems = [];
    if (d.length !== 14) problems.push('an Egyptian national ID is 14 digits and this is ' + d.length);
    var century = d[0] === '2' ? 1900 : d[0] === '3' ? 2000 : null;
    if (!century) problems.push('the first digit must be 2 (born 1900-1999) or 3 (born 2000-2099), and this is ' + (d[0] || 'nothing'));
    var mm = parseInt(d.slice(3, 5), 10), dd = parseInt(d.slice(5, 7), 10);
    var year = century ? century + parseInt(d.slice(1, 3), 10) : null;
    var date = null;
    if (year) {
      var dt = new Date(Date.UTC(year, mm - 1, dd));
      var real = dt.getUTCFullYear() === year && dt.getUTCMonth() === mm - 1 && dt.getUTCDate() === dd;
      if (!real) problems.push('the birth date inside the number is not a real calendar date (' + d.slice(1, 7) + ')');
      else if (dt.getTime() > Date.now()) problems.push('the birth date inside the number is in the future (' + year + '-' + d.slice(3, 5) + '-' + d.slice(5, 7) + ')');
      else date = String(year) + '-' + d.slice(3, 5) + '-' + d.slice(5, 7);
    }
    var govCode = d.slice(7, 9);
    var gov = GOV[govCode];
    if (!gov) problems.push('the governorate code ' + govCode + ' is not in the published set');
    var sex = /^\d$/.test(d[12]) ? ((parseInt(d[12], 10) % 2) ? 'male' : 'female') : null;
    return { ok: problems.length === 0, problems: problems, date: date, gov: gov || ('code ' + govCode), sex: sex, century: century };
  }

  var LABEL = {
    email: 'an email address', phone: 'a phone number', domain: 'a domain or address',
    name: 'a name, a company or a place', handle: 'a username handle', id: 'a national ID'
  };

  function counts(fields) {
    var c = { found: 0, computed: 0, 'not-found': 0, unavailable: 0 };
    (fields || []).forEach(function (f) { if (c[f.status] === undefined) c[f.status] = 0; c[f.status]++; });
    return c;
  }
  function summary(c) {
    return n(c.found) + ' found · ' + n(c.computed) + ' computed · ' + n(c['not-found']) + ' not found · ' + n(c.unavailable) + ' unavailable';
  }

  /* the engines, each as {id,label,when,run,link} */
  function enginesFor(type, q) {
    var out = [];
    out.push({
      id: 'name', label: 'Name screen', when: type === 'name' || type === 'handle',
      skip: 'the input is not a name or a handle, so there is nothing for the name screen to match',
      link: '/v2/name?q=' + encodeURIComponent(q),
      run: function () {
        return post('/api/name', { name: q }).then(function (d) {
          var c = counts(d.fields);
          var hits = (d.sanctions || []).length;
          return {
            cls: hits ? 'blocked' : 'found',
            label: hits ? 'Possible match' : 'Answered',
            what: '<b style="font-weight:600">Name screen</b>: ' + summary(c),
            why: hits ? hits + ' possible sanctions candidate(s) — candidates to check, not identifications' : 'the sanctions index and the transliteration were read; absence here is not a clearance'
          };
        });
      }
    });
    out.push({
      id: 'email', label: 'Email', when: type === 'email',
      skip: 'the input is not an email address, so no mailbox domain was read',
      link: '/v2/email?q=' + encodeURIComponent(q),
      run: function () {
        return post('/api/email', { email: q }).then(function (d) {
          var c = counts(d.fields);
          var mx = (d.fields || []).filter(function (f) { return f.key === 'MX'; })[0];
          return {
            cls: 'found', label: 'Answered',
            what: '<b style="font-weight:600">Email</b>: ' + summary(c),
            why: mx && mx.value ? 'mail exchangers: ' + esc(String(mx.value).split(', ').slice(0, 2).join(', ')) : 'no mail exchanger was published for the domain'
          };
        });
      }
    });
    out.push({
      id: 'phone', label: 'Phone', when: type === 'phone',
      skip: 'the input is not a phone number, so no numbering plan was read',
      link: '/v2/phone?q=' + encodeURIComponent(q),
      run: function () {
        return post('/api/phone', { phone: q, region: 'EG' }).then(function (d) {
          var c = counts(d.fields);
          var country = (d.fields || []).filter(function (f) { return /country|region/i.test(f.key); })[0];
          return {
            cls: 'found', label: 'Answered',
            what: '<b style="font-weight:600">Phone</b>: ' + summary(c),
            why: country && country.value ? 'resolved to ' + esc(country.value) : 'the metadata did not name a country, and the page will not guess one'
          };
        });
      }
    });
    out.push({
      id: 'report', label: 'Entity report', when: type === 'domain' || type === 'name',
      skip: 'the entity report needs a domain or a name, and this input is neither',
      link: type === 'domain' ? '/v2/graph?q=' + encodeURIComponent(q) : '/',
      run: function () {
        return post('/api/report', { q: q }).then(function (d) {
          var conn = (d.connectors || []);
          var answered = conn.filter(function (c) { return c && c.status === 'answered'; });
          var facts = 0;
          answered.forEach(function (c) { facts += (c.facts || []).length; });
          var ent = d.entity || {};
          return {
            cls: answered.length ? 'found' : 'answered',
            label: answered.length ? 'Answered' : 'Nothing',
            what: '<b style="font-weight:600">Entity report</b>: ' + n(answered.length) + ' of ' + n(conn.length) + ' sources answered, ' + n(facts) + ' facts',
            why: (ent.name ? esc(ent.name) : 'no entity was named') + ' · every fact carries its source and read date on the full page'
          };
        });
      }
    });
    out.push({
      id: 'username', label: 'Username sweep', when: false,
      skip: 'the handle sweep reads 481 sites and takes minutes, so it runs on its own page rather than inside a search',
      link: '/v2/username'
    });
    return out;
  }

  var ran = [];
  var runToken = 0;
  function renderRan() { $('ranRows').innerHTML = ran.join(''); }

  function start(q, type) {
    /* every run gets a token. a promise from an earlier reading that resolves late is
       dropped instead of writing its row into a page that is now about something else. */
    runToken += 1;
    var token = runToken;
    ran = [];
    $('ranPanel').hidden = false;
    $('skipPanel').hidden = false;
    $('skipRows').innerHTML = '';
    $('ranMeta').textContent = 'running';
    /* the reading block below already states the type and the reason; a second line saying
       the same thing is noise, so the hint keeps only its static explanation. */
    $('detect').hidden = true;

    if (type === 'id') {
      /* no engine is asked about a national ID. the number is decoded here, in the browser,
         and the page says what the number itself carries and whether it validates. */
      var idr = decodeId(q);
      var rows = '';
      if (!idr.ok) {
        rows += row('blocked', 'Not a valid ID', '<b style="font-weight:600">This does not read as a valid national ID number</b>',
          idr.problems.join('; ') + '. Checked against the published structure only.');
      } else {
        rows += row('found', 'Decoded locally', '<b style="font-weight:600">What the number itself carries</b>',
          'read from the digits in this browser. nothing was sent to any source, and nothing was looked up.');
        rows += row('answered', 'Birth date', '<b style="font-weight:600">' + esc(idr.date) + '</b>',
          'century digit ' + (idr.century === 1900 ? '2 (1900-1999)' : '3 (2000-2099)') + ', from digits 2 to 7');
        rows += row('answered', 'Governorate code', '<b style="font-weight:600">' + esc(idr.gov) + '</b>', 'from digits 8 and 9 of the number');
        rows += row('answered', 'Sex', '<b style="font-weight:600">' + esc(idr.sex) + '</b>', 'from the thirteenth digit, which is odd for male and even for female');
      }
      /* the fourteenth digit is a check digit and no official algorithm for it has been
         published. saying nothing would let a reader assume it was checked, so the page says
         that it was not. */
      rows += row('unchecked', 'Not validated', '<b style="font-weight:600">The fourteenth digit is not checked</b>',
        'no official algorithm for the Egyptian check digit has been published, and the widely copied weighting is reported to fail on numbers issued after 2000. this page therefore does not pronounce a verdict on it.');
      rows += row('unchecked', 'Not looked up', '<b style="font-weight:600">Any record of a person</b>',
        'there is no reverse lookup from this number to a name, an address or an account, and this page does not attempt one');
      $('ranRows').innerHTML = rows;
      $('ranMeta').textContent = 'decoded locally · nothing sent';
      $('skipPanel').hidden = false;
      $('skipRows').innerHTML = row('unchecked', 'Not run', '<b style="font-weight:600">Every network source</b>',
        'a national ID is not a domain, a company or a handle, so no source is asked about it and none is reported as answering');
      return;
    }

    var list = enginesFor(type, q);
    var running = 0;
    var skipped = [];

    list.forEach(function (e) {
      if (!e.when) {
        skipped.push(row('unchecked', 'Not run', '<b style="font-weight:600">' + esc(e.label) + '</b><span class="why">' + esc(e.skip) + '</span>', '', 'Open', e.link));
        return;
      }
      running++;
      var idx = ran.push(row('unchecked', 'Running', '<b style="font-weight:600">' + esc(e.label) + '</b><span class="why">asked, waiting for the answer</span>', '', 'Open', e.link)) - 1;
      renderRan();
      e.run().then(function (r) {
        if (token !== runToken) return;
        ran[idx] = row(r.cls, r.label, r.what, r.why, 'Open', e.link);
      }).catch(function (err) {
        if (token !== runToken) return;
        ran[idx] = row('unavailable', 'Failed', '<b style="font-weight:600">' + esc(e.label) + '</b>',
          'the endpoint did not answer (' + esc(err && err.message ? err.message : 'unknown error') + '); nothing is claimed for it', 'Open', e.link);
      }).then(function () {
        if (token !== runToken) return;
        renderRan();
        running--;
        if (token !== runToken) return;
        if (running === 0) $('ranMeta').textContent = 'done · ' + new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
      });
    });

    $('skipRows').innerHTML = skipped.join('') + row('unchecked', 'Not built',
      '<b style="font-weight:600">IP address, threat intelligence, global intelligence</b>',
      'no engine returns data for these, so no result is shown for them at all', null, null);

    probe(q);
  }

  function probe(q) {
    $('engPanel').hidden = false;
    $('engMeta').textContent = 'probing';
    $('engRows').innerHTML = row('unchecked', 'Probing', '<b style="font-weight:600">Web search engines</b>', 'each engine is asked the same query and its own answer is reported', null, null);
    getJSON('/api/probe/engines?q=' + encodeURIComponent(q)).then(function (d) {
      var out = (d.engines || []).map(function (e) {
        var ok = e.status === 'answered';
        var cls = ok ? (e.hits > 0 ? 'found' : 'answered') : (e.status === 'refused' ? 'blocked' : 'unavailable');
        var label = ok ? (e.hits > 0 ? e.hits + ' hits' : 'No hits') : (e.status === 'refused' ? 'Refused' : 'Unavailable');
        var why = [e.http ? 'HTTP ' + e.http : null, e.ms ? e.ms + ' ms' : null, e.external ? e.external + ' external link(s)' : null, e.note || null]
          .filter(Boolean).join(' · ');
        return row(cls, label, '<b style="font-weight:600">' + esc(e.name || e.id) + '</b>', why, 'Open', e.url);
      });
      $('engRows').innerHTML = out.join('') || row('unavailable', 'Nothing', 'No engine answered', '', null, null);
      var answered = (d.engines || []).filter(function (e) { return e.status === 'answered'; }).length;
      $('engMeta').textContent = answered + ' of ' + (d.engines || []).length + ' engines answered';
    }).catch(function () {
      $('engRows').innerHTML = row('unavailable', 'Failed', '<b style="font-weight:600">Web search engines</b>', 'the probe did not answer; no engine is reported as working', null, null);
      $('engMeta').textContent = 'probe failed';
    });
  }

  /* the reading is shown, not implied. when the shape fits two readings, both are named and
     the other one is a button: a person who typed a company and got a username scan must be
     able to see that is what happened and undo it without retyping. */
  var lastQ = '';
  var lastCls = null;
  function showReading(q, cls, chosenAlt) {
    var el = $('reading');
    el.hidden = false;
    var alts = (cls.alts || []).map(function (a) {
      return '<button type="button" class="btn alt" data-type="' + esc(a.type) + '">' + esc(a.label) + '</button>';
    }).join('');
    el.innerHTML = '<div class="rd"><span class="state ' + (chosenAlt ? 'answered' : 'found') + '"><span class="dot"></span>'
      + (chosenAlt ? 'Read as ' : 'Read as ') + esc(LABEL[cls.type]) + '</span>'
      + '<span class="why">' + esc(cls.why) + '</span></div>'
      + (alts ? '<div class="alts">' + alts + '</div>' : '');
    Array.prototype.forEach.call(el.querySelectorAll('button[data-type]'), function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-type');
        var alt = { type: t, why: 'you chose this reading. the input also fits ' + LABEL[cls.type] + ', which is a different report; nothing is run as both.' };
        showReading(q, alt, true);
        start(q, t);
      });
    });
  }

  $('f').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var q = $('q').value.trim();
    if (!q) return;
    lastQ = q;
    lastCls = classify(q);
    showReading(q, lastCls, false);
    start(q, lastCls.type);
  });

  var pre = new URLSearchParams(location.search).get('q');
  if (pre) { $('q').value = pre; }
})();
