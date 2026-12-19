/* FARKO · Data Sources page.
   Reads the generated source list and renders it as it is: a source that needs a key says
   so, a source that answered with an error is marked as such, and nothing is presented as
   available on the strength of its documentation. */

(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  var CHIP = {
    live: ['found', 'Live'],
    ok: ['found', 'Live'],
    'key-required': ['unknown', 'Key required'],
    keyed: ['unknown', 'Key required'],
    gated: ['unknown', 'Key required'],
    dead: ['blocked', 'Not answering'],
    blocked: ['blocked', 'Blocked'],
    paywalled: ['blocked', 'Paid only'],
    unknown: ['unknown', 'Unknown']
  };

  function chip(state, label) {
    var c = CHIP[state] || ['unknown', label || state || 'unknown'];
    return '<span class="state ' + c[0] + '"><span class="dot"></span>' + esc(label || c[1]) + '</span>';
  }

  fetch('/sources.json', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      var list = d.sources || [];
      var counts = {};
      var html = '';
      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        var state = s.key ? 'key-required' : (s.live || 'unknown');
        counts[state] = (counts[state] || 0) + 1;
        var bits = [];
        if (s.cat) bits.push(s.cat);
        if (s.http) bits.push('HTTP ' + s.http);
        if (s.bytes) bits.push(Math.round(s.bytes / 1024) + ' KB');
        if (s.limit) bits.push(s.limit);
        if (s.terms) bits.push('terms: ' + s.terms);
        if (s.note) bits.push(s.note);
        html += '<div class="row"><div>' + chip(state) + '</div>'
          + '<div class="what">' + esc(s.label || s.id) + '<span class="why">' + esc(bits.join(' · ')) + '</span></div>'
          + '<div class="link">' + (s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(String(s.url).replace(/^https?:\/\//, '').slice(0, 34)) + '</a>' : '') + '</div></div>';
      }
      $('rows').innerHTML = html;
      var parts = [];
      for (var k in counts) parts.push(counts[k] + ' ' + k.replace('-', ' '));
      $('meta').textContent = list.length + ' sources · ' + parts.join(' · ') + ' · list generated ' + (d.generated || 'unknown');
    })
    .catch(function () {
      $('rows').innerHTML = '<div class="row"><div><span class="state unknown"><span class="dot"></span>Unavailable</span></div><div class="what">The source list could not be read.<span class="why">nothing is shown rather than a stale or partial list</span></div><div></div></div>';
      $('meta').textContent = 'list unavailable';
    });
})();
