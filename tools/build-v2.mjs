#!/usr/bin/env node
/* Builds the FARKO v2 pages from one shell, so the rail, the topbar and the footer
 * cannot drift between pages. Output is plain static HTML — no runtime nav script, no
 * framework, and every page works if its own script fails.
 *
 *   node tools/build-v2.mjs
 *
 * The Username page is hand-written (it carries the six-state table) and is left alone.
 */

import fs from 'node:fs';

const NAV = [
  ['OVERVIEW', [
    ['Intelligence Overview', '/v2/overview'],
    ['Unified Search', '/v2/search'],
  ]],
  ['IDENTIFIERS', [
    ['Username', '/v2/username'],
    ['Name', '/v2/name'],
    ['Email', '/v2/email'],
    ['Phone', '/v2/phone'],
    ['Domain & report', '/'],
  ]],
  ['INFRASTRUCTURE', [
    ['Corporate', '/'],
  ]],
  ['INTELLIGENCE', [
    ['Investigation Graph', '/v2/graph'],
  ]],
  ['OPERATIONS', [
    ['Monitoring', '/v2/monitor'],
    ['Data Sources', '/sources'],
    ['Command Line', '/cli'],
    ['Settings', '/v2/settings'],
  ]],
];

function rail(active) {
  let out = '';
  for (const [group, items] of NAV) {
    out += '      <span class="group">' + group + '</span>\n';
    for (const [label, href] of items) {
      if (!href) out += '      <span class="off">' + label + ' <em>soon</em></span>\n';
      else out += '      <a href="' + href + '"' + (label === active ? ' aria-current="page"' : '') + '>' + label + '</a>\n';
    }
  }
  return out;
}

function page({ slug, title, group, lede, body, script, foot, sections }) {
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>FARKO — ${title.toLowerCase()}</title>
<meta name="theme-color" content="#080D19" />
<link rel="stylesheet" href="/v2/styles.css?v=4" />
</head>
<body>
<div class="shell">
  <aside class="rail">
    <div class="brand">
      <span class="glyph">◈</span>
      <span>
        <span class="name">FARKO</span><br />
        <span class="tag">public-source intelligence</span>
      </span>
    </div>
    <nav class="nav">
${rail(title)}
    </nav>
  </aside>

  <div class="main">
    <div class="topbar">
      <div>
        <div class="crumb">${group}</div>
        <h1>${title}</h1>
      </div>
      <div class="env">free sources · no paid keys</div>
    </div>

    <div class="wrap" data-sections="${sections || ''}">
      <p class="lede">${lede}</p>
${body}
    </div>

    <div class="foot">
${foot}
    </div>
  </div>
</div>
${script ? '<script src="' + script + '"></script>' : ''}
</body>
</html>
`;
}

/* ---- shared field renderer, used by all three identifier pages ---- */
const FIELD_JS = `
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
`;

function form(slug, inputHtml, button) {
  return `      <form class="query" id="f" autocomplete="off">
${inputHtml}
        <button class="btn" type="submit">${button}</button>
      </form>

      <section class="panel" id="panel" hidden>
        <div class="head">
          <h2 id="panelTitle">Result</h2>
          <span class="meta" id="panelMeta"></span>
        </div>
        <div class="body"><div class="rows" id="rows" style="border-top:none;margin-top:0"></div></div>
      </section>

      <section class="panel" id="hardfail" hidden>
        <div class="body"><div class="alert"><strong>Nothing was returned.</strong> <span id="hardfailText"></span></div></div>
      </section>`;
}

const pages = [];

/* ---- name ---- */
pages.push({ slug: 'name', html: page({
  slug: 'name',
  title: 'Name',
  group: 'Identifiers',
  lede: 'Shows how a name is broken up, transliterated and matched, and what the public sanctions lists say about it as written. It does not search for a person: a name match is a candidate for a human to check, never an identification.',
  body: form('name',
    '        <input id="name" type="text" maxlength="120" placeholder="a person or company name" required />',
    'Analyse'),
  script: '/v2/identifier.js',
  foot: `      <p><b>Computed</b> lines are derived from the characters you typed and say so. <b>Official record</b> lines come from a named public list, with the list copy date. Nothing on this page decides that two names are the same person.</p>`,
}) });

/* ---- email ---- */
pages.push({ slug: 'email', html: page({
  slug: 'email',
  title: 'Email',
  group: 'Identifiers',
  lede: 'Reads what the address\'s domain publishes about itself — mail exchangers, SPF, DMARC, registration — and whether a Gravatar image is registered for the address. No mailbox is touched and no message is sent.',
  body: form('email',
    '        <input id="email" type="text" maxlength="254" placeholder="an email address" required />',
    'Check'),
  script: '/v2/identifier.js',
  foot: `      <p>The address is used for this answer and dropped: it is never written to a cache, a log or a stored key, and only the domain and the md5 Gravatar indexes by leave this page. None of this says an address exists or who owns it — that needs a message sent or a paid service.</p>`,
}) });

/* ---- phone ---- */
pages.push({ slug: 'phone', html: page({
  slug: 'phone',
  title: 'Phone',
  group: 'Identifiers',
  lede: 'Checks a number against libphonenumber\'s numbering-plan metadata: which country it belongs to, how it is written, and whether it is a valid number for that plan. It cannot say who owns it, and there is no field here that could.',
  body: `      <form class="query" id="f" autocomplete="off">
        <input id="phone" type="text" maxlength="40" placeholder="+44 7700 900123" required />
        <select id="region" aria-label="default region for a number without a country code">
          <option value="EG">Egypt</option>
          <option value="SA">Saudi Arabia</option>
          <option value="AE">United Arab Emirates</option>
          <option value="GB">United Kingdom</option>
          <option value="EG">Egypt</option>
          <option value="US">United States</option>
        </select>
        <button class="btn" type="submit">Check</button>
      </form>

      <section class="panel" id="panel" hidden>
        <div class="head">
          <h2 id="panelTitle">Result</h2>
          <span class="meta" id="panelMeta"></span>
        </div>
        <div class="body"><div class="rows" id="rows" style="border-top:none;margin-top:0"></div></div>
      </section>

      <section class="panel" id="hardfail" hidden>
        <div class="body"><div class="alert"><strong>Nothing was returned.</strong> <span id="hardfailText"></span></div></div>
      </section>`,
  script: '/v2/identifier.js',
  foot: `      <p>Numbering-plan metadata: libphonenumber (Apache-2.0), 245 regions, shipped with the site. When several countries share a calling code and their patterns all accept the digits — the +1 case — the country is reported as undetermined rather than guessed.</p>`,
}) });


/* ---- domain / report ---- */
pages.push({ slug: 'domain', html: page({
  slug: 'domain',
  title: 'Domain & report',
  group: 'Identifiers',
  lede: 'One query — a company, a place, a domain, an email, a phone or a national ID — assembled from public sources only. Every line carries its source and the date it was read, and anything a source would not answer is shown as unavailable with the reason rather than left out.',
  body: `      <form class="query" id="f" autocomplete="off">
        <input id="q" type="text" maxlength="200" placeholder="a company, a place, a domain, an email, a phone or a national ID" required />
        <input id="city" type="text" maxlength="80" placeholder="city (optional)" />
        <input id="country" type="text" maxlength="2" placeholder="country code (optional, e.g. DE)" autocomplete="off" aria-label="ISO country code" style="max-width:230px" />
        <button class="btn" type="submit">Run report</button>
      </form>
      <p class="hint">The report reads live sources and takes about ten seconds. Nothing is stored: the query is used for this answer and dropped.</p>

      <section class="panel" id="panel" hidden>
        <div class="head">
          <h2 id="panelTitle">Report</h2>
          <span class="meta" id="panelMeta"></span>
        </div>
        <div class="body">
          <div class="totals" id="totals" style="margin-bottom:14px"></div>
          <div id="sections"></div>
        </div>
      </section>

      <section class="panel" id="hardfail" hidden>
        <div class="body"><div class="alert"><strong>Nothing was returned.</strong> <span id="hardfailText"></span></div></div>
      </section>`,
  script: '/v2/domain.js',
  foot: `      <p>No paid data: no Google Places, no Google reviews, no Meta or TikTok research APIs. No source is ever asked who is inside a place right now. A blocked or timed-out source is named as such and is never counted as an absence.</p>`,
}) });

/* ---- data sources ---- */
pages.push({ slug: 'sources', html: page({
  slug: 'sources',
  title: 'Data Sources',
  group: 'Operations',
  lede: 'Every source this platform reads, what it costs, what its terms require, and whether it answered the last time it was checked. A source that needs a key says so; it is never listed as working.',
  body: `      <section class="panel">
        <div class="head"><h2>Sources</h2><span class="meta" id="meta">loading</span></div>
        <div class="body"><div class="rows" id="rows" style="border-top:none;margin-top:0"></div></div>
      </section>`,
  script: '/v2/sources.js',
  foot: `      <p>The list is generated from public probes of each source, not from documentation claims. A source that answered with an error, a refusal or a paywall is marked accordingly and is not counted as available.</p>`,
}) });

/* ---- command line ---- */
pages.push({ slug: 'cli', html: page({
  slug: 'cli',
  title: 'Command Line',
  group: 'Operations',
  lede: 'The same engines, over HTTP. Every endpoint takes a POST with a JSON body and answers JSON; personal values are always in the body, never in a URL.',
  body: `      <section class="panel">
        <div class="head"><h2>Endpoints</h2><span class="meta">POST · application/json</span></div>
        <div class="body"><div class="rows" id="rows" style="border-top:none;margin-top:0">
          <div class="row"><div><span class="state found"><span class="dot"></span>POST</span></div><div class="what">/api/username<span class="why">{"handle": "torvalds", "from": 0, "size": 24, "list": "sherlock"}</span></div><div class="link">profile pages</div></div>
          <div class="row"><div><span class="state found"><span class="dot"></span>POST</span></div><div class="what">/api/name<span class="why">{"name": "Viktor Bout"}</span></div><div class="link">name structure and sanctions</div></div>
          <div class="row"><div><span class="state found"><span class="dot"></span>POST</span></div><div class="what">/api/email<span class="why">{"email": "info@example.com"}</span></div><div class="link">domain records, not stored</div></div>
          <div class="row"><div><span class="state found"><span class="dot"></span>POST</span></div><div class="what">/api/phone<span class="why">{"phone": "+447700900123", "region": "GB"}</span></div><div class="link">numbering plan</div></div>
          <div class="row"><div><span class="state found"><span class="dot"></span>POST</span></div><div class="what">/api/report<span class="why">{"q": "github.com", "city": "", "phase": "full"}</span></div><div class="link">the full report</div></div>
          <div class="row"><div><span class="state found"><span class="dot"></span>GET</span></div><div class="what">/api/health<span class="why">no body</span></div><div class="link">version and time</div></div>
        </div></div>
      </section>

      <section class="panel">
        <div class="head"><h2>Example</h2><span class="meta">curl</span></div>
        <div class="body"><pre style="margin:0;white-space:pre-wrap;font-family:var(--mono);font-size:12px;color:var(--silver-70)">curl -sS https://shadowmap-bod.pages.dev/api/username \
  -H 'content-type: application/json' \
  -d '{"handle":"torvalds","from":0,"size":24,"list":"sherlock"}'</pre></div>
      </section>`,
  foot: `      <p>No endpoint accepts a personal value in a URL, and none of them store what you send. The username endpoint answers in batches because each request has a hard budget of outbound requests.</p>`,
}) });

/* ---- corporate ---- */
pages.push({ slug: 'corporate', html: page({
  slug: 'corporate',
  title: 'Corporate',
  group: 'Infrastructure',
  lede: 'Corporate identity and relationships from public registries: the legal entity behind a name, its registry identifier, its parent and its registered addresses where a registry publishes them. Nothing here is inferred from a website footer.',
  body: `      <form class="query" id="f" autocomplete="off">
        <input id="q" type="text" maxlength="200" placeholder="a company or group name" required />
        <input id="city" type="text" maxlength="80" placeholder="city (optional)" />
        <input id="country" type="text" maxlength="2" placeholder="country code (optional, e.g. DE)" autocomplete="off" aria-label="ISO country code" style="max-width:230px" />
        <button class="btn" type="submit">Look up</button>
      </form>
      <p class="hint">The corporate section is built from the same report engine: GLEIF for the legal entity, registries for the filing record, and the entity's own published material.</p>

      <section class="panel" id="panel" hidden>
        <div class="head"><h2 id="panelTitle">Corporate</h2><span class="meta" id="panelMeta"></span></div>
        <div class="body"><div class="totals" id="totals" style="margin-bottom:14px"></div><div id="sections"></div></div>
      </section>

      <section class="panel" id="hardfail" hidden>
        <div class="body"><div class="alert"><strong>Nothing was returned.</strong> <span id="hardfailText"></span></div></div>
      </section>`,
  script: '/v2/domain.js',
  sections: 'corporate,branches,registries',
  foot: `      <p>No registry account is created and no paid registry API is used. Where a registry requires a paid plan or refuses automated reads, the row says so instead of showing an empty result.</p>`,
}) });


/* ---- settings: the owner console, wrapped ---- */
pages.push({ slug: 'settings', html: page({
  slug: 'settings',
  title: 'Settings',
  group: 'Operations',
  lede: 'The owner console: hand-approve or close watching access, run the watches, read what the mailer would send, read each source\'s counters, and accept or reject an incoming proof. These are the same controls as the old admin page, behind the same token, and none of the logic behind them was rewritten.',
  body: `      <section class="panel" id="gate">
        <div class="head"><h2>Owner sign-in</h2><span class="meta">token held in this tab only</span></div>
        <div class="body">
          <p class="hint">This page reads and writes owner-only records, so it needs the admin token. The token is kept in this tab's session storage and is sent with each request; it is never written to a cookie, a URL or a log, and closing the tab clears it.</p>
          <form class="query" id="gateForm" autocomplete="off">
            <input id="pass" type="password" dir="ltr" autocomplete="current-password" placeholder="admin token" style="min-width:0;width:100%" required />
            <button class="btn" type="submit">Sign in</button>
          </form>
          <p class="hint" id="gateMsg"></p>
        </div>
      </section>

      <div id="console" hidden>
        <section class="panel">
          <div class="head"><h2>Watching access</h2><span class="meta">hand approval · no payment path</span></div>
          <div class="body">
            <p class="hint">Watching has no payment gateway, so an address is opened by hand here. It goes in as plan "manual" and the watch gate accepts it. Closing it revokes that address.</p>
            <form class="query" id="grantForm" autocomplete="off">
              <input id="grantEmail" type="email" dir="ltr" placeholder="customer@example.com" required />
              <button class="btn" type="submit">Open watching</button>
              <button class="btn" type="button" id="revokeBtn">Close it</button>
            </form>
            <p class="hint" id="grantMsg"></p>
          </div>
        </section>

        <section class="panel">
          <div class="head"><h2>Watch run</h2><span class="meta">manual, no scheduler</span></div>
          <div class="body">
            <p class="hint">Re-reads every watched entity, stores what changed, and sends the digest through the outbox or the mailer. A manual run does not need a scheduler.</p>
            <p><button class="btn" id="runWatches" type="button">Run now</button> <span class="hint" id="runMsg"></span></p>
          </div>
        </section>

        <section class="panel">
          <div class="head"><h2>Source counters</h2><span class="meta" id="connMeta">not read yet</span></div>
          <div class="body">
            <p class="hint">One row per connector: how often it answered, came back empty, refused or timed out. A source that quietly died shows up here as a number instead of going unnoticed.</p>
            <p><button class="btn" id="loadConn" type="button">Read counters</button></p>
            <div class="rows" id="connRows" style="border-top:none;margin-top:0"></div>
          </div>
        </section>

        <section class="panel">
          <div class="head"><h2>Outbox</h2><span class="meta" id="boxMeta">not read yet</span></div>
          <div class="body">
            <p class="hint">What the mailer would send. With MAIL_DRY_RUN=1 every alert is stored here instead of sent, so the exact email can be read before any key exists.</p>
            <p><button class="btn" id="loadBox" type="button">Read outbox</button></p>
            <div id="boxRows"></div>
          </div>
        </section>

        <section class="panel">
          <div class="head"><h2>Incoming proofs</h2><span class="meta" id="proofMeta">not read yet</span></div>
          <div class="body">
            <p class="hint">Check the image, the amount and the number yourself, then accept or reject. Access opens on the customer address after you accept it. The image opens in a new tab; nothing is embedded here.</p>
            <p><button class="btn" id="refresh" type="button">Refresh</button> <button class="btn" id="signOut" type="button">Sign out</button></p>
            <div class="rows" id="proofRows" style="border-top:none;margin-top:0"></div>
          </div>
        </section>
      </div>`,
  script: '/v2/settings.js',
  foot: `      <p>This console can open and close watching by hand, run the watches, read the outbox and the source counters, and accept or reject a proof. It cannot create a paid plan, send mail without a mailer key, change a source\'s terms, or see who is inside a place. Everything it shows is read from the same endpoints the old admin page used.</p>`,
}) });

for (const p of pages) fs.writeFileSync('public/v2/' + p.slug + '.html', p.html);

/* ---- one script for the three pages ---- */
const identifierJs = `/* FARKO · identifier pages: name, email, phone.
   One script, because the three endpoints answer the same shape: a list of fields, each
   with a status, an optional reason and optional evidence. The page never invents a
   field the API did not return. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
${FIELD_JS}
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

  $('f').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var path = location.pathname.replace(/\\/$/, '');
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
`;
fs.writeFileSync('public/v2/identifier.js', identifierJs);


/* ---- settings: the owner console ----
   The same endpoints as /admin.html, wrapped in the v2 shell. The gate, the token key and
   every request are unchanged; only the presentation differs, and every state is written
   as a word as well as a tone. */
const settingsJs = `(function () {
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
`;
fs.writeFileSync('public/v2/settings.js', settingsJs);

console.log('built ' + pages.length + ' pages + identifier.js + settings.js');
