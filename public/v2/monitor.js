(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const map = document.getElementById('mmap');
  const layers = document.getElementById('mlayers');
  const brief = document.getElementById('mbrief');
  const strip = document.getElementById('mstrip');
  /* no red on this page: red is reserved for a sanctions hit or a hard failure, and an
     incident feed is neither. the layers are separated by tone and by the legend's own
     labels, not by alarm colour. */
  const COLOUR = { cyber: '#38BDF8', outage: '#94A3B8', conflict: '#2563EB', disaster: '#60A5FA', infrastructure: '#A5B4FC' };
  let feed = null, cents = {}, off = {};

  fetch('/api/monitor').then((r) => r.json()).then((d) => {
    feed = d.feed; cents = Object.assign({}, d.centroids || {}, d.codes || {});
    draw();
  }).catch(() => { brief.innerHTML = '<h3>BRIEF</h3><p>the monitor feed did not answer. nothing is shown rather than showing stale items as live.</p>'; });

  function draw() {
    const W = map.clientWidth || 800, H = map.clientHeight || 400;
    map.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    map.innerHTML = '';
    const land = document.createElementNS(NS, 'g');
    map.appendChild(land);
    const dots = document.createElementNS(NS, 'g');
    map.appendChild(dots);
    const px = (lon) => ((lon + 180) / 360) * W;
    const py = (lat) => ((90 - lat) / 180) * H;

    fetch('/world.json').then((r) => r.json()).then((w) => {
      const path = document.createElementNS(NS, 'path');
      let d = '';
      for (const f of w.features || []) {
        const geom = f.geometry || {};
        const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
        for (const poly of polys) for (const ring of poly) {
          ring.forEach((c, i) => { d += (i ? 'L' : 'M') + px(c[0]).toFixed(1) + ' ' + py(c[1]).toFixed(1); });
          d += 'Z';
        }
      }
      path.setAttribute('d', d);
      path.setAttribute('fill', '#0C1424');
      path.setAttribute('stroke', 'rgba(226,232,240,0.12)');
      path.setAttribute('stroke-width', '0.4');
      land.appendChild(path);
    }).catch(() => {});

    const items = feed.items || [];
    const shown = items.filter((it) => (off[it.layer] ? false : true));
    const byPlace = {};
    for (const it of shown) {
      const cc = it.country ? (cents[String(it.country).toLowerCase()] || cents[String(it.country).toUpperCase()]) : null; if (!cc) continue;
      const k = it.country + '|' + it.layer;
      byPlace[k] = byPlace[k] || { c: it.country, layer: it.layer, n: 0, first: it };
      byPlace[k].n += 1;
    }
    for (const k of Object.keys(byPlace)) {
      const v = byPlace[k];
      const c = cents[String(v.c).toLowerCase()] || cents[String(v.c).toUpperCase()];
      const g = document.createElementNS(NS, 'g');
      const ci = document.createElementNS(NS, 'circle');
      ci.setAttribute('cx', px(c[1])); ci.setAttribute('cy', py(c[0]));
      ci.setAttribute('r', Math.min(4 + v.n, 12));
      ci.setAttribute('fill', COLOUR[v.layer] || '#888');
      ci.setAttribute('fill-opacity', '0.45');
      ci.setAttribute('stroke', COLOUR[v.layer] || '#888');
      ci.setAttribute('stroke-opacity', '0.9');
      ci.setAttribute('stroke-width', '0.8');
      const t = document.createElementNS(NS, 'title');
      t.textContent = v.c + ' · ' + v.layer + ' · ' + v.n;
      ci.appendChild(t);
      g.appendChild(ci);
      dots.appendChild(g);
    }

    layers.innerHTML = '<h3>Layers</h3>' + (feed.layers || []).map((L) => {
      const on = !off[L.id];
      return '<label data-layer="' + L.id + '"><i style="background:' + (COLOUR[L.id] || '#888') + ';opacity:' + (on ? 1 : 0.25) + '"></i>' + L.label + '<span class="n">' + (L.status === 'ok' ? L.count : L.status) + '</span></label>';
    }).join('');
    layers.querySelectorAll('label').forEach((l) => l.addEventListener('click', () => { const id = l.dataset.layer; off[id] = !off[id]; draw(); }));

    const counts = {};
    for (const it of shown) counts[it.layer] = (counts[it.layer] || 0) + 1;
    const top = Object.keys(feed.countries || {}).sort((a, b) => feed.countries[b] - feed.countries[a]).slice(0, 5);
    const missing = (feed.missing || []).filter((m) => !m.line).map((m) => m.layer + ' (' + m.status + ')');
    const unread = (feed.missing || []).filter((m) => m.line).map((m) => m.line);
    brief.innerHTML = '<h3>Brief</h3>' +
      '<p>' + shown.length + ' public items across ' + Object.keys(counts).length + ' layers, from ' + Object.keys(feed.countries || {}).length + ' reporting countries.' + '</p>' +
      '<p>Most reported: ' + top.map((c) => c + ' ' + feed.countries[c]).join(', ') + '.</p>' +
      '<p>' + (feed.note || '') + '</p>' +
      unread.map((t) => '<p><strong>' + esc(t) + '</strong></p>').join('') +
      (missing.length ? '<p>layers that did not answer this run: ' + missing.join(', ') + '. they are not empty, they are unread.</p>' : '') +
      '<p class="cite">source: GDELT document API, ' + String(feed.generated || '').slice(0, 16).replace('T', ' ') + ' UTC</p>';

    /* one syndicated story arriving from six mastheads is one story, not six. items are
       grouped on the normalised headline, the first outlet keeps the link, and every other
       outlet that carried it is named with the count, so nothing is hidden. */
    const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const groups = [];
    const index = {};
    for (const it of items) {
      const k = norm(it.title);
      if (!k) continue;
      if (index[k] == null) {
        index[k] = groups.length;
        groups.push({ it: it, outlets: [it.domain || ''], count: 1 });
      } else {
        const g = groups[index[k]];
        g.count += 1;
        if (it.domain && g.outlets.indexOf(it.domain) === -1) g.outlets.push(it.domain);
      }
    }
    const shownGroups = groups.slice(0, 40);
    strip.innerHTML = shownGroups.map((g) => {
      const it = g.it;
      const extra = g.count > 1
        ? '<div class="s">carried by ' + esc(g.outlets.join(', ')) + (g.count > g.outlets.length ? ' and ' + (g.count - g.outlets.length) + ' more' : '') + ' · ' + g.count + ' outlets</div>'
        : '<div class="s">' + esc(it.domain || '') + (it.country ? ' · ' + it.country : '') + '</div>';
      return '<div class="m-item"><div class="t">' + (it.date || '') + '<div class="s">' + (it.layer) + '</div></div><div><a href="' + (it.url || '#') + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(it.title) + '</a>' + extra + '</div></div>';
    }).join('') || '<div class="m-item"><div class="t">—</div><div>no items this run</div></div>';
    if (groups.length > shownGroups.length) {
      strip.innerHTML += '<div class="m-item"><div class="t">+</div><div>' + (groups.length - shownGroups.length) + ' more stories not listed here</div></div>';
    }
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  window.addEventListener('resize', () => { if (feed) draw(); });
})();
