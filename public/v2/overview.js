/* FARKO · Intelligence Overview.
   Reads only files and endpoints the platform already serves, and prints what they say.
   A read that fails is shown as a failed read, never replaced by a remembered number. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(x) { return Number(x).toLocaleString('en-US'); }
  function chip(cls, label) { return '<span class="state ' + cls + '"><span class="dot"></span>' + esc(label) + '</span>'; }
  function row(cls, label, what, why, link, href) {
    return '<div class="row"><div>' + chip(cls, label) + '</div>'
      + '<div class="what">' + what + (why ? '<span class="why">' + why + '</span>' : '') + '</div>'
      + '<div class="link">' + (href ? '<a href="' + esc(href) + '">' + esc(link) + '</a>' : '') + '</div></div>';
  }
  function getJSON(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function daysAgo(dateStr) {
    /* calendar days, not elapsed hours: a list copied today is 0 days old at 20:00 UTC,
       and saying "1 day" the same afternoon reads as a stale list. */
    var then = Date.parse(dateStr + 'T00:00:00Z');
    if (isNaN(then)) return null;
    var now = new Date();
    var todayUTC = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return Math.round((todayUTC - then) / 86400000);
  }
  function hoursAgo(iso) {
    var then = new Date(iso).getTime();
    if (isNaN(then)) return null;
    return Math.round((Date.now() - then) / 3600000);
  }
  function kb(bytes) { return Math.round(bytes / 1024 / 1024 * 10) / 10 + ' MB'; }

  /* ---------- what is loaded ---------- */
  var rows = [];
  function push(html) { rows.push(html); $('stateRows').innerHTML = rows.join(''); }

  var pending = 0;
  function settle() {
    pending--;
    if (pending === 0) $('stateMeta').textContent = 'read at ' + new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  }
  function expect() { pending++; return settle; }

  var done;

  /* sanctions index: the file the screening reads */
  done = expect();
  getJSON('/sanctions/state.json').then(function (s) {
    var age = daysAgo(s.generated);
    var stale = age !== null && age > 30;
    push(row(stale ? 'blocked' : 'found', stale ? 'Stale' : 'Loaded',
      '<b style="font-weight:600">Sanctions screen</b>: ' + n(s.entries) + ' entries, ' + n(s.un) + ' of them UN',
      'list copy ' + esc(s.generated) + (age === null ? '' : ' · ' + age + ' day(s) old') + ' · ' + esc((s.lists || []).join(' + ')) +
      (stale ? ' · past 30 days the screen says it did not run on a current list' : ''),
      'Name', '/v2/name'));
  }).catch(function (e) {
    push(row('unavailable', 'Unreadable', '<b style="font-weight:600">Sanctions screen</b>: the state file did not load',
      'nothing is claimed about the list; the screening itself reads the index directly', 'Name', '/v2/name'));
  }).then(done);

  /* offshore index */
  done = expect();
  getJSON('/icij-state.json').then(function (s) {
    push(row('found', 'Loaded',
      '<b style="font-weight:600">Offshore index</b>: ' + n(s.entries) + ' entities in ' + n(s.shards) + ' shards (' + kb(s.bytes) + ')',
      'ICIJ Offshore Leaks · built ' + esc(s.generated) + ' · one shard is fetched per lookup',
      'Corporate', '/'));
  }).catch(function () {
    push(row('unavailable', 'Unreadable', '<b style="font-weight:600">Offshore index</b>: the summary did not load',
      'the shards may still be served; this page will not guess their size', 'Corporate', '/'));
  }).then(done);

  /* monitor feed */
  done = expect();
  getJSON('/monitor/feed.json').then(function (f) {
    var hrs = hoursAgo(f.generated);
    var stale = hrs !== null && hrs > 12;
    var layers = {};
    (f.items || []).forEach(function (i) { if (i.layer) layers[i.layer] = true; });
    var countries = {};
    (f.items || []).forEach(function (i) { if (i.country) countries[i.country] = true; });
    push(row(stale ? 'blocked' : 'found', stale ? 'Stale' : 'Loaded',
      '<b style="font-weight:600">Monitoring feed</b>: ' + n((f.items || []).length) + ' items across ' + n(Object.keys(layers).length) + ' layers',
      'GDELT · generated ' + esc(String(f.generated).replace('T', ' ').slice(0, 16)) + ' UTC' +
      (hrs === null ? '' : ' · ' + hrs + ' hour(s) old') + ' · ' + n(Object.keys(countries).length) + ' reporting countries' +
      (stale ? ' · the monitor says stale rather than quiet past 12 hours' : ''),
      'Monitoring', '/v2/monitor'));
  }).catch(function () {
    push(row('unavailable', 'Unreadable', '<b style="font-weight:600">Monitoring feed</b>: the feed did not load',
      'the monitor page will say the feed is unavailable rather than show an empty world', 'Monitoring', '/v2/monitor'));
  }).then(done);

  /* sources */
  done = expect();
  getJSON('/sources.json').then(function (d) {
    var list = d.sources || [];
    var live = 0, keyed = 0, down = 0;
    list.forEach(function (s) {
      if (s.key) keyed++;
      else if (s.live === 'live' || s.live === 'ok') live++;
      else down++;
    });
    push(row(down ? 'answered' : 'found', 'Probed',
      '<b style="font-weight:600">Sources</b>: ' + n(live) + ' answering, ' + n(keyed) + ' need a key, ' + n(down) + ' not answering',
      'probe list generated ' + esc(d.generated || 'unknown') + ' · ' + n(list.length) + ' sources in total',
      'Data Sources', '/sources'));
  }).catch(function () {
    push(row('unavailable', 'Unreadable', '<b style="font-weight:600">Sources</b>: the probe list did not load', '', 'Data Sources', '/sources'));
  }).then(done);

  /* self-check */
  done = expect();
  getJSON('/api/selfcheck').then(function (s) {
    var ok = s.failed === 0;
    push(row(ok ? 'found' : 'blocked', ok ? 'Passing' : 'Failing',
      '<b style="font-weight:600">Self-check</b>: ' + n(s.passed) + ' of ' + n(s.total) + ' tests pass',
      ok ? 'name matching, transliteration and the screening rules, checked on this deployment' : n(s.failed) + ' test(s) failed',
      'API', '/api/selfcheck'));
  }).catch(function () {
    push(row('unavailable', 'Unreadable', '<b style="font-weight:600">Self-check</b>: did not answer', '', 'API', '/api/selfcheck'));
  }).then(done);

  /* ---------- what each section runs on ---------- */
  var engines = [
    ['Username', 'Sherlock and Maigret site lists, run in the worker in batches. A hit requires the handle to appear as readable text on the page, so a site that answers everything counts as answered, not found.', '/v2/username'],
    ['Name', 'The sanctions index (OFAC SDN + UN consolidated) with Arabic transliteration marked as inferred, and a similarity score rather than a silent miss.', '/v2/name'],
    ['Email', 'The domain\'s own DNS: MX, SPF and DMARC over DNS-over-HTTPS, plus RDAP registration and a Gravatar existence bit. The mailbox is never touched.', '/v2/email'],
    ['Phone', 'libphonenumber metadata for 245 regions, refusing to name a country where the metadata cannot.', '/v2/phone'],
    ['Domain & report', 'Nominatim, Wikidata, Wikipedia, RDAP, Cert Spotter, Google News RSS and the entity\'s own site, each fact carrying its source URL and read date.', '/'],
    ['Corporate', 'The ICIJ Offshore Leaks index, served as shards; a person hit shows the bare name and the ICIJ node link, never an identification.', '/'],
    ['Investigation Graph', 'The same report drawn as nodes and edges: every edge names the source that established it and the date it was read. A shared name is not an edge.', '/v2/graph'],
    ['Monitoring', 'The GDELT document API, one layer at a time, with syndicated headlines grouped and the outlet count stated.', '/v2/monitor'],
    ['Data Sources', 'A generated probe of every source, so a source that refuses or needs a key is listed as such.', '/sources'],
    ['Command Line', 'The same endpoints this interface calls, documented for a terminal.', '/cli']
  ];
  $('engineRows').innerHTML = engines.map(function (e) {
    return row('answered', 'Engine', '<b style="font-weight:600">' + esc(e[0]) + '</b><span class="why">' + esc(e[1]) + '</span>', '', 'Open', e[2]);
  }).join('');

  /* ---------- not offered ---------- */
  $('absentRows').innerHTML = [
    ['IP address', 'no engine is wired for a standalone address lookup, so there is no page for it. Address facts appear only inside a report, where a source stated them.'],
    ['Threat Intelligence', 'no reputation feed is connected, and inventing a score from a search engine would be a guess wearing a number.'],
    ['Global Intelligence', 'no global dataset is connected beyond the monitoring feed, which has its own page.']
  ].map(function (a) {
    return row('unchecked', 'Not built', '<b style="font-weight:600">' + esc(a[0]) + '</b><span class="why">' + esc(a[1]) + '</span>', '', null, null);
  }).join('');
})();
