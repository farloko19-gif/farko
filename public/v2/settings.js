(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var token = sessionStorage.getItem('sm_admin') || '';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function chip(tone, word) { return '<span class="state ' + tone + '"><span class="dot"></span>' + word + '</span>'; }
  function api(path, opts) {
    opts = opts || {};
    var headers = opts.headers || {};
    headers['x-admin-token'] = token;
    return fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body, cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); });
  }
  function gate(on) {
    $('gate').hidden = on;
    $('console').hidden = !on;
  }

  /* proofs */
  function renderProof(it) {
    var tone = it.status === 'active' ? 'found' : it.status === 'pending' ? 'unknown' : 'notfound';
    var word = it.status === 'active' ? 'Active' : it.status === 'pending' ? 'Pending' : 'Rejected';
    var bits = [];
    if (it.name) bits.push(esc(it.name));
    if (it.amount) bits.push('amount ' + esc(it.amount));
    bits.push(Math.round((it.size || 0) / 1024) + ' KB');
    if (it.createdAt) bits.push(new Date(it.createdAt).toISOString().slice(0, 16).replace('T', ' '));
    if (it.status === 'active' && it.until) bits.push('until ' + new Date(it.until).toISOString().slice(0, 10));
    var img = '/api/admin/image?id=' + encodeURIComponent(it.id);
    var actions = '<a href="' + esc(img) + '" target="_blank" rel="noopener noreferrer">open image</a>';
    if (it.status === 'pending') {
      actions += ' · <button class="btn" data-act="approve" data-id="' + esc(it.id) + '" style="padding:3px 9px;font-size:11px">accept · 30 days</button>' +
                 ' <button class="btn" data-act="reject" data-id="' + esc(it.id) + '" style="padding:3px 9px;font-size:11px">reject</button>';
    }
    return '<div class="row"><div>' + chip(tone, word) + '</div>' +
      '<div class="what">' + esc(it.email) + '<span class="why">' + bits.join(' · ') + '</span></div>' +
      '<div class="link">' + actions + '</div></div>';
  }
  function loadProofs() {
    return api('/api/admin/list').then(function (r) {
      if (!r.ok) {
        if (r.status === 401) { sessionStorage.removeItem('sm_admin'); token = ''; gate(false); $('gateMsg').textContent = 'That token was refused. Sign in again.'; return; }
        $('proofMeta').textContent = 'could not be read';
        return;
      }
      gate(true);
      var items = (r.data && r.data.items) || [];
      $('proofMeta').textContent = items.length + ' proof' + (items.length === 1 ? '' : 's');
      $('proofRows').innerHTML = items.length ? items.map(renderProof).join('')
        : '<div class="row"><div>' + chip('unchecked', 'Empty') + '</div><div class="what">no proof has been submitted yet</div><div class="link"></div></div>';
    });
  }

  /* grant / revoke */
  function grant(action) {
    var email = ($('grantEmail').value || '').trim();
    if (!email) { $('grantMsg').textContent = 'Enter an address first.'; return; }
    $('grantMsg').textContent = 'working…';
    api('/api/admin/grant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: email, action: action }) }).then(function (r) {
      if (!r.ok) { $('grantMsg').textContent = (r.data && (r.data.error || r.data.message)) || 'That did not work.'; return; }
      $('grantMsg').textContent = r.data.status === 'revoked' ? 'closed for ' + r.data.email : 'open for ' + r.data.email + ' · plan manual';
    });
  }

  /* watch run */
  function runWatches() {
    $('runMsg').textContent = 'running…';
    api('/api/watch/run', { method: 'POST' }).then(function (r) {
      if (!r.ok) { $('runMsg').textContent = (r.data && (r.data.message || r.data.error)) || 'That did not work.'; return; }
      var d = r.data || {};
      $('runMsg').textContent = 'checked ' + d.checked + ' of ' + d.watched + ' · ' + d.addressesWithChanges + ' address(es) changed · mailed ' + d.mailed + (d.dryRun ? ' (dry run)' : '');
    });
  }

  /* connectors */
  function loadConn() {
    $('connMeta').textContent = 'reading…';
    api('/api/admin/connectors').then(function (r) {
      if (!r.ok) { $('connMeta').textContent = 'could not be read'; return; }
      var list = (r.data && r.data.connectors) || [];
      $('connMeta').textContent = (r.data && r.data.count ? r.data.count : list.length) + ' source(s) counted';
      $('connRows').innerHTML = list.map(function (c) {
        var dead = c.refused + c.timeout > 0 && c.answered === 0;
        return '<div class="row"><div>' + chip(dead ? 'blocked' : c.answered > 0 ? 'found' : 'unchecked', dead ? 'Not answering' : c.answered > 0 ? 'Answered' : 'Not run') + '</div>' +
          '<div class="what"><b style="font-weight:600">' + esc(c.label) + '</b><span class="why">answered ' + c.answered + ' · empty ' + c.empty + ' · refused ' + c.refused + ' · timed out ' + c.timeout + ' · skipped ' + c.skipped +
          ' · last ' + esc(c.lastStatus || 'none') + ' ' + esc(String(c.lastAt || '').slice(0, 16).replace('T', ' ')) + (c.lastMs ? ' · ' + c.lastMs + ' ms' : '') + '</span></div><div class="link"></div></div>';
      }).join('') || '<div class="row"><div>' + chip('unchecked', 'No runs') + '</div><div class="what">no source has been counted yet</div><div class="link"></div></div>';
    });
  }

  /* outbox */
  function loadBox() {
    $('boxMeta').textContent = 'reading…';
    api('/api/admin/mailbox').then(function (r) {
      if (!r.ok) { $('boxMeta').textContent = 'could not be read'; return; }
      var items = (r.data && r.data.items) || [];
      $('boxMeta').textContent = items.length + ' message(s) · dry run ' + (r.data.dryRun ? 'on' : 'off');
      $('boxRows').innerHTML = items.map(function (m) {
        return '<div class="panel" style="margin-top:12px"><div class="head"><h2>' + esc(m.subject) + '</h2><span class="meta">to ' + esc(m.to) + ' · ' + esc(String(m.at || '').slice(0, 16).replace('T', ' ')) + '</span></div>' +
          '<div class="body"><pre style="margin:0;white-space:pre-wrap;font-family:var(--mono);font-size:12px;color:var(--silver-70)">' + esc(m.text) + '</pre></div></div>';
      }).join('') || '<p class="hint">Nothing in the outbox yet.</p>';
    });
  }

  /* events */
  $('gateForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('gateMsg').textContent = '';
    fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: $('pass').value }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (r) {
        if (!r.ok) { $('gateMsg').textContent = (r.data && r.data.message) || 'That token was refused.'; return; }
        token = r.data.token;
        sessionStorage.setItem('sm_admin', token);
        $('pass').value = '';
        loadProofs();
      });
  });
  $('grantForm').addEventListener('submit', function (ev) { ev.preventDefault(); grant('grant'); });
  $('revokeBtn').addEventListener('click', function () { grant('revoke'); });
  $('runWatches').addEventListener('click', runWatches);
  $('loadConn').addEventListener('click', loadConn);
  $('loadBox').addEventListener('click', loadBox);
  $('refresh').addEventListener('click', loadProofs);
  $('signOut').addEventListener('click', function () { sessionStorage.removeItem('sm_admin'); token = ''; gate(false); $('gateMsg').textContent = 'Signed out. The token is gone from this tab.'; });

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-act]');
    if (!btn) return;
    btn.disabled = true;
    var body = JSON.stringify({ id: btn.getAttribute('data-id'), days: 30 });
    api('/api/admin/' + btn.getAttribute('data-act'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: body }).then(function (r) {
      if (!r.ok) { btn.disabled = false; $('proofMeta').textContent = 'that action failed: ' + ((r.data && r.data.error) || 'unknown'); return; }
      loadProofs();
    });
  });

  if (token) loadProofs(); else gate(false);
})();
