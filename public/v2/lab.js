(function () {
  'use strict';
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function row(a, b, c, raw) {
    /* a number carries its unit, and the chip is uppercased by the stylesheet: "µs" would be
       printed as a Greek capital mu. the value keeps its own case, the label keeps the style. */
    return '<div class="row"><div><span class="state read"' + (raw ? ' style="text-transform:none;letter-spacing:.02em"' : '') + '><span class="dot"></span>' + esc(a) + '</span></div>'
      + '<div class="what"><b style="font-weight:600">' + esc(b) + '</b><span class="why">' + esc(c) + '</span></div><div class="link"></div></div>';
  }
  function fmtN(n) { return String(n == null ? 0 : n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  /* the clock, in the unit that makes it readable: a runtime that counts milliseconds says
     "1 ms", one that counts microseconds says "1 µs", and neither is printed as a result */
  function fmtClock(ms) {
    if (ms == null || !(ms > 0)) return 'an unknown unit';
    var us = ms * 1000;
    if (ms >= 1) return (Math.round(ms * 1000) / 1000) + ' ms';
    if (us >= 1) return (Math.round(us * 100) / 100) + ' µs';
    return (Math.round(us * 1000) / 1000) + ' µs';
  }
  function section(title, body) {
    return '<section class="card"><h2>' + esc(title) + '</h2>' + body + '</section>';
  }
  fetch('/api/lab', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
    var html = '';
    var b = '';
    (d.benchmarks || []).forEach(function (x) {
      var clock = fmtClock(x.clockResolutionMs);
      var shown;
      if (typeof x.us === 'number') {
        shown = x.us >= 1000 ? (x.us / 1000).toFixed(1) + ' ms' : (x.us < 1 ? x.us.toFixed(2) : x.us.toFixed(1)) + ' µs';
      } else if (x.underClockResolution) {
        /* the loop could not outlast one tick of this clock, so there is no number to print */
        shown = 'under ' + clock;
      } else {
        shown = 'no number';
      }
      var why = x.error
        ? 'did not run: ' + x.error
        : 'average of ' + fmtN(x.iterations) + ' run(s) on one fixed input, timed in this runtime with a clock that counts ' + clock
          + (x.capped ? ' · the loop was capped by the page budget before it could clear the clock, so this is that round and not a floor' : '');
      b += row(shown, x.label, why, true);
    });
    if (d.clock && d.clock.note) b += row('clock ' + fmtClock(d.clock.resolutionMs), 'how these are timed', d.clock.note, true);
    b += row('note', 'what these timings are', d.note);
    html += section('Benchmarks', b);
    var reg = '';
    (d.registry || []).forEach(function (a) {
      reg += row(a.id, a.computes, 'needs ' + a.needs + ' · tests in ' + a.test);
    });
    html += section('Algorithm registry (' + (d.registry || []).length + ' entries)', reg);
    var lim = '';
    (d.limits || []).forEach(function (l) { lim += row('limit', l, 'stated here so it is not discovered later'); });
    html += section('What this build cannot do', lim);
    document.getElementById('lab').innerHTML = html;
  }).catch(function (e) {
    document.getElementById('lab').innerHTML = '<div class="row"><div><span class="state blocked"><span class="dot"></span>Not read</span></div><div class="what"><b style="font-weight:600">the registry did not answer</b><span class="why">' + esc(e && e.message ? e.message : 'unknown error') + '</span></div><div class="link"></div></div>';
  });
})();
