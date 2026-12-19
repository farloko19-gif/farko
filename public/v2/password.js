/* FARKO · Password exposure.
   The password is hashed on this device with SHA-1, only the first five hex characters of
   the hash leave the browser, and the suffix comparison happens here. Nothing is stored,
   nothing is logged, and the field is cleared after the check. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function chip(cls, label) { return '<span class="state ' + cls + '"><span class="dot"></span>' + esc(label) + '</span>'; }
  function row(cls, label, what, why) {
    return '<div class="row"><div>' + chip(cls, label) + '</div><div class="what">' + what + (why ? '<span class="why">' + why + '</span>' : '') + '</div><div class="link"></div></div>';
  }

  function sha1Hex(text) {
    var bytes = new TextEncoder().encode(text);
    return crypto.subtle.digest('SHA-1', bytes).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').toUpperCase();
    });
  }

  $('pf').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var pw = $('pw').value;
    if (!pw) return;
    $('pwReading').hidden = false;
    $('pwPanel').hidden = false;
    $('pwMeta').textContent = 'hashing on this device';
    $('pwRows').innerHTML = row('unchecked', 'Working', '<b style="font-weight:600">Local SHA-1</b>', 'the password is hashed here; the hash prefix is what goes out');
    $('pwReading').innerHTML = '<div class="rd"><span class="state found"><span class="dot"></span>Checked without sending the password</span>'
      + '<span class="why">the full password stayed in this browser. Only five characters of its SHA-1 hash were sent, which is what the corpus is built to answer.</span></div>';

    sha1Hex(pw).then(function (hex) {
      var prefix = hex.slice(0, 5);
      var suffix = hex.slice(5);
      $('pwRows').innerHTML = row('unchecked', 'Working', '<b style="font-weight:600">Corpus range ' + esc(prefix) + '</b>', 'asking the published corpus for the suffixes under this prefix');
      return fetch('https://api.pwnedpasswords.com/range/' + prefix, { headers: { 'Add-Padding': 'true' }, cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        })
        .then(function (body) {
          var count = 0;
          body.split('\n').forEach(function (line) {
            var parts = line.trim().split(':');
            if (parts[0] && parts[0].toUpperCase() === suffix) count = parseInt(parts[1], 10) || 0;
          });
          var out;
          if (count > 0) {
            out = row('found', 'Seen in breaches', '<b style="font-weight:600">This password appears in the published corpus</b>',
              'it has been seen ' + count.toLocaleString('en-US') + ' time(s) in published breach data. The corpus does not say which breach, and this page does not claim to.')
              + row('blocked', 'Do not use it', '<b style="font-weight:600">Choose a different password</b>',
                'a password in this corpus is in lists that are tried against accounts. Nothing here says whether it is still in use anywhere.');
          } else {
            out = row('notfound', 'Not in the corpus', '<b style="font-weight:600">No match for this password</b>',
              'the corpus has no record of it. That is not proof it is safe: it only means it has not appeared in the breaches this corpus collects.')
              + row('unchecked', 'What was not checked', '<b style="font-weight:600">Email, phone and account exposure</b>',
                'those need a paid provider, and a no-match from a source that was never asked would be a false reassurance.');
          }
          $('pwRows').innerHTML = out;
          $('pwMeta').textContent = 'answered · prefix ' + prefix + ' · comparison done locally';
        });
    }).catch(function (err) {
      $('pwRows').innerHTML = row('unavailable', 'Failed', '<b style="font-weight:600">The corpus did not answer</b>',
        'nothing is claimed about this password (' + esc(err && err.message ? err.message : 'unknown error') + ')');
      $('pwMeta').textContent = 'failed';
    }).then(function () {
      /* the field is cleared so the value does not sit in the page for the next reader */
      $('pw').value = '';
    });
  });
})();
