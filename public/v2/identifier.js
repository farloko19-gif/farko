/* FARKO · identifier pages: name, email, phone.
   One script, because the three endpoints answer the same shape: a list of fields, each
   with a status, an optional reason and optional evidence. The page never invents a
   field the API did not return. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  var STATE = {
    found:       { cls: 'found',    label: 'Found' },
    computed:    { cls: 'answered', label: 'Computed' },
    'not-found': { cls: 'notfound', label: 'Not found' },
    unavailable: { cls: 'unknown',  label: 'Unavailable' }
  };
  function chip(s) {
    var v = STATE[s] || STATE.unknown || { cls: 'unknown', label: s };
    return '<span class="state ' + v.cls + '"><span class="dot"></span>' + v.label + '</span>';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rows(fields) {
    var out = '';
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      var val = f.value == null ? '' : esc(f.value);
      var extra = f.reason ? '<span class="why">' + esc(f.reason) + '</span>' : '';
      var ev = f.evidence && f.evidence.url ? '<a href="' + esc(f.evidence.url) + '" target="_blank" rel="noopener noreferrer">' + esc(short(f.evidence.url)) + '</a>' : '';
      var basis = f.basis ? ' <em style="font-style:normal;color:var(--silver-35)">· ' + esc(f.basis) + '</em>' : '';
      out += '<div class="row st-' + esc(f.status) + '">'
        + '<div>' + chip(f.status) + '</div>'
        + '<div class="what">' + esc(f.key) + ': <b style="font-weight:600">' + val + '</b>' + basis + extra + '</div>'
        + '<div class="link">' + ev + '</div></div>';
    }
    return out;
  }
  function short(u) { try { var x = new URL(u); return x.hostname + (x.pathname.length > 24 ? x.pathname.slice(0, 24) + '…' : x.pathname); } catch (e) { return u; } }
  function fail(msg) {
    document.getElementById('panel').hidden = false;
    document.getElementById('hardfail').hidden = false;
    document.getElementById('hardfailText').textContent = msg;
  }
  async function post(url, body) {
    var r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
    return await r.json();
  }

  function paint(data) {
    $('panel').hidden = false;
    $('hardfail').hidden = true;
    $('rows').innerHTML = rows(data.fields || []);
    $('panelTitle').textContent = 'Result';
    $('panelMeta').textContent = (data.checkedAt || '').replace('T', ' ').slice(0, 19);
    if (data.sanctions && data.sanctions.length) {
      var out = '<div class="panel" style="margin-top:14px"><div class="head"><h2>Possible sanctions matches</h2><span class="meta">candidates to check, not identifications</span></div><div class="body"><div class="rows" style="border-top:none;margin-top:0">';
      for (var i = 0; i < data.sanctions.length; i++) {
        var m = data.sanctions[i];
        out += '<div class="row"><div><span class="state notfound"><span class="dot"></span>Candidate</span></div>'
          + '<div class="what">' + esc(m.name || '') + '<span class="why">' + esc([m.list, m.program, m.matchedOn && ('matched on ' + m.matchedOn)].filter(Boolean).join(' · ')) + '</span></div>'
          + '<div class="link">' + (m.url ? '<a href="' + esc(m.url) + '" target="_blank" rel="noopener noreferrer">' + esc(short(m.url)) + '</a>' : '') + '</div></div>';
      }
      out += '</div></div></div>';
      $('rows').insertAdjacentHTML('afterend', out);
    }
    if (data.privacy) {
      $('panelMeta').textContent += ' · not stored';
    }
  }

  /* a link from Unified Search lands here with ?q=: fill the field and run it, so the
     reader does not retype what they just searched. */
  var pre = new URLSearchParams(location.search).get('q');
  if (pre) {
    var field = $('name') || $('email') || $('phone');
    if (field) { field.value = pre; }
    if (typeof $('f').requestSubmit === 'function') { setTimeout(function () { $('f').requestSubmit(); }, 0); }
  }

  $('f').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var path = location.pathname.replace(/\/$/, '');
    try {
      if (path.indexOf('/v2/name') === 0) {
        var n = $('name').value.trim();
        if (n.length < 2) return fail('Enter a name of at least two characters.');
        paint(await post('/api/name', { name: n }));
      } else if (path.indexOf('/v2/email') === 0) {
        var e = $('email').value.trim();
        if (!e) return fail('Enter an email address.');
        paint(await post('/api/email', { email: e }));
      } else {
        var p = $('phone').value.trim();
        if (!p) return fail('Enter a phone number.');
        paint(await post('/api/phone', { phone: p, region: $('region') ? $('region').value : 'EG' }));
      }
    } catch (err) {
      fail('The service did not answer: ' + (err && err.message ? err.message : 'unknown error'));
    }
  });
})();
