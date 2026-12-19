/* FARKO · username page.
   Renders six states and never collapses two of them into one:
   found · answered-no-handle · unknown · blocked · not-found · not-checked.
   The colours are the design system's, and no state is dropped to fit the palette. */

(function () {
  'use strict';

  var BATCH = 24;
  var CONCURRENCY = 3;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var STATE = {
    'found': { cls: 'found', label: 'Found', what: 'the handle appears as text on this page' },
    'answered-no-handle': { cls: 'answered', label: 'Answered, no handle', what: 'the site answered, but this page does not show this handle' },
    'unknown': { cls: 'unknown', label: 'Unknown', what: 'no usable signal on this site' },
    'blocked': { cls: 'blocked', label: 'Blocked', what: 'could not read the page' },
    'not-found': { cls: 'notfound', label: 'Not found', what: 'no such profile' },
    'unchecked': { cls: 'unchecked', label: 'Not checked', what: 'not reached on this run' },
    'invalid': { cls: 'answered', label: 'Not applicable', what: 'this site does not accept a handle of that format, so it was never checked' }
  };

  var run = null;

  function chip(state) {
    var s = STATE[state] || STATE.unknown;
    return '<span class="state ' + s.cls + '"><span class="dot"></span>' + esc(s.label) + '</span>';
  }

  function paintTotals() {
    var c = run.counts;
    var order = [
      ['found', 'Found', 'positive'],
      ['answered-no-handle', 'Answered, no handle', 'muted'],
      ['not-found', 'Not found', 'muted'],
      ['unknown', 'Unknown', 'muted'],
      ['blocked', 'Blocked', 'muted'],
      ['unchecked', 'Not checked', 'muted'],
      ['invalid', 'Not applicable', 'muted']
    ];
    var html = '';
    for (var i = 0; i < order.length; i++) {
      var k = order[i][0];
      var n = c[k] || 0;
      html += '<div class="tot ' + order[i][2] + '"><div class="n">' + n + '</div><div class="k">' + esc(order[i][1]) + '</div></div>';
    }
    $('totals').innerHTML = html;
    var total = (c.found || 0) + (c['answered-no-handle'] || 0) + (c['not-found'] || 0) + (c.unknown || 0) + (c.blocked || 0) + (c.unchecked || 0) + (c.invalid || 0);
    /* "not checked" means the run never reached the site. a site that rejects the handle
       format was reached and answered, so it is counted separately and never folded in. */
    $('panelMeta').textContent = run.handle + ' · ' + total + ' sites · ' + new Date(run.started).toLocaleString();
  }

  function paintRows() {
    var rows = run.sites.slice().sort(function (a, b) {
      var rank = { 'found': 0, 'answered-no-handle': 1, 'unknown': 2, 'blocked': 3, 'not-found': 4, 'invalid': 5, 'unchecked': 6 };
      var d = (rank[a.state] == null ? 9 : rank[a.state]) - (rank[b.state] == null ? 9 : rank[b.state]);
      return d !== 0 ? d : String(a.name).localeCompare(String(b.name));
    });
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var s = STATE[r.state] || STATE.unknown;
      html += '<div class="row st-' + esc(r.state) + '">'
        + '<div>' + chip(r.state) + '</div>'
        + '<div class="what">' + esc(r.name) + '<span class="why">' + esc(r.note || s.what) + '</span></div>'
        + '<div class="link">' + (r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer">' + esc(shortUrl(r.url)) + '</a>' : '') + '</div>'
        + '</div>';
    }
    $('rows').innerHTML = html;
  }

  function shortUrl(u) {
    try { var x = new URL(u); return x.hostname + (x.pathname.length > 26 ? x.pathname.slice(0, 26) + '…' : x.pathname); }
    catch (e) { return u; }
  }

  function paintProgress() {
    var pct = Math.round((run.checked / Math.max(1, run.total)) * 100);
    $('fill').style.width = pct + '%';
    $('prognum').textContent = run.checked + ' / ' + run.total;
  }

  async function scan(handle, list) {
    run = { handle: handle, list: list, started: new Date().toISOString(), sites: [], counts: {}, checked: 0, total: 0 };
    $('panel').hidden = false;
    $('hardfail').hidden = true;
    $('panelTitle').textContent = 'Scanning ' + handle;
    $('rows').innerHTML = '';
    $('go').disabled = true;
    paintTotals();
    paintProgress();

    var queue = [0];
    var seen = { 0: true };
    var stop = false;

    async function take() {
      while (!stop) {
        var from = queue.shift();
        if (from == null) return;
        var data = null;
        try {
          var res = await fetch('/api/username', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ handle: handle, from: from, size: BATCH, list: list }),
            cache: 'no-store'
          });
          data = await res.json();
        } catch (e) { data = null; }

        if (!data || data.error) {
          stop = true;
          $('hardfail').hidden = false;
          $('hardfailText').textContent = (data && data.message) || 'the service did not answer. What was checked so far is above.';
          return;
        }
        run.total = data.batch.total;
        for (var i = 0; i < (data.sites || []).length; i++) run.sites.push(data.sites[i]);
        for (var k in data.counts) run.counts[k] = (run.counts[k] || 0) + data.counts[k];
        run.checked = 0;
        for (var j = 0; j < run.sites.length; j++) if (run.sites[j].state !== 'unchecked') run.checked++;
        if (data.batch.next != null && !seen[data.batch.next]) { seen[data.batch.next] = true; queue.push(data.batch.next); }
        paintTotals(); paintRows(); paintProgress();
      }
    }

    await Promise.all([take(), take(), take()]);
    window.__scanDone = true;
    $('go').disabled = false;
    $('panelTitle').textContent = 'Results for ' + handle;
    paintTotals(); paintRows(); paintProgress();
  }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  $('uform').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var h = $('handle').value.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(h)) {
      $('panel').hidden = false;
      $('hardfail').hidden = false;
      $('hardfailText').textContent = 'That is not a handle: 2 to 40 characters, letters, digits, dot, underscore or hyphen.';
      return;
    }
    scan(h, $('list').value);
  });

  /* a deep link that runs a scan: /v2/username?h=handle. it prefills the field and
     starts, so a link can point at a specific scan instead of a blank form. */
  (function deepLink() {
    var m = /[?&]h=([^&]+)/.exec(location.search);
    if (!m) return;
    var h = decodeURIComponent(m[1]).trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(h)) return;
    $('handle').value = h;
    scan(h, $('list').value);
  })();

  $('expJson').addEventListener('click', function () {
    if (!run) return;
    download('shadowmap-username-' + run.handle + '.json', JSON.stringify({
      handle: run.handle, list: run.list, startedAt: run.started, generatedAt: new Date().toISOString(),
      counts: run.counts, sites: run.sites,
      note: 'found means the handle appears as text on that page. it is not a site confirming an account, and not evidence that one person owns these pages.'
    }, null, 2), 'application/json');
  });

  $('expCsv').addEventListener('click', function () {
    if (!run) return;
    var lines = ['site,state,url,http,ms,note'];
    for (var i = 0; i < run.sites.length; i++) {
      var r = run.sites[i];
      lines.push([r.name, r.state, r.url || '', r.http || '', r.ms || '', (r.note || '')].map(function (v) {
        return '"' + String(v).replace(/"/g, '""') + '"';
      }).join(','));
    }
    download('shadowmap-username-' + run.handle + '.csv', lines.join('\n'), 'text/csv');
  });
})();
