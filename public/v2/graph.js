(function () {
  const svg = document.getElementById('gsvg');
  const canvas = document.getElementById('gcanvas');
  const legend = document.getElementById('glegend');
  const side = document.getElementById('gside');
  const tlb = document.getElementById('gtlbody');
  const form = document.getElementById('gform');
  const q = document.getElementById('gq');
  const NS = 'http://www.w3.org/2000/svg';
  /* the design system's palette, and nothing outside it: cyan for the entity itself,
     electric blue and its tints for what hangs off it, silver for the neutral types,
     and the one red reserved for a sanctions node. */
  const COLOUR = { company: '#38BDF8', domain: '#2563EB', ip: '#60A5FA', asn: '#93C5FD', port: '#E2E8F0', product: '#7DD3FC', registry: '#A5B4FC', sanction: '#E5484D', address: '#94A3B8', phone: '#CBD5E1', news: '#64748B', cert: '#818CF8', lookalike: '#94A3B8' };
  let view = { x: 0, y: 0, k: 1 };

  const params = new URLSearchParams(location.search);
  if (params.get('q')) { q.value = params.get('q'); run(params.get('q')); }
  /* nothing is drawn until a query runs: an empty canvas with a legend would suggest a
     graph was built and came back empty. */
  form.addEventListener('submit', (e) => { e.preventDefault(); const v = q.value.trim(); if (v) { history.replaceState(null, '', '/v2/graph?q=' + encodeURIComponent(v)); run(v); } });

  async function run(query) {
    svg.innerHTML = '';
    side.innerHTML = '<h3>Reading</h3><div class="row">asking the sources, one panel at a time</div>';
    let data = null;
    try {
      const r = await fetch('/api/report?q=' + encodeURIComponent(query) + '&fresh=1');
      data = await r.json();
    } catch (e) { side.innerHTML = '<h3>No answer</h3><div class="row">the report service did not answer, so nothing is drawn</div>'; return; }
    const rep = data.report || data;
    const g = rep.graph || { nodes: [], edges: [], types: {} };
    draw(g, rep);
  }

  function draw(g, rep) {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    /* 60 nodes with 60 labels is a smear of text, not a graph. the cap is small enough
       that every drawn node can carry a readable label, and the rest are counted. */
    const cap = window.innerWidth < 760 ? 16 : 26;
    const centre = g.nodes.find((n) => n.type === 'company') || g.nodes[0];
    const others = g.nodes.filter((n) => n !== centre);
    const shown = others.slice(0, cap);
    const hidden = others.length - shown.length;

    const gRoot = document.createElementNS(NS, 'g');
    svg.appendChild(gRoot);
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * (window.innerWidth < 760 ? 0.40 : 0.34);
    const pos = new Map();
    pos.set(centre.id, { x: cx, y: cy });
    shown.forEach((n, i) => {
      const a = (i / Math.max(shown.length, 1)) * Math.PI * 2 - Math.PI / 2;
      const rr = R * (n.weight >= 2 ? 1 : 1.14);
      pos.set(n.id, { x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
    });

    const edgeG = document.createElementNS(NS, 'g');
    gRoot.appendChild(edgeG);
    for (const e of g.edges || []) {
      const a = pos.get(e.from), b = pos.get(e.to);
      if (!a || !b) continue;
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', a.x); l.setAttribute('y1', a.y);
      l.setAttribute('x2', b.x); l.setAttribute('y2', b.y);
      l.setAttribute('stroke', 'rgba(226,232,240,0.16)');
      l.setAttribute('stroke-width', e.confidence >= 0.9 ? 1.1 : 0.7);
      edgeG.appendChild(l);
    }

    /* label placement, measured rather than estimated: each label is put into the DOM,
       measured with getComputedTextLength, and kept only if it lands where no earlier
       label sits. four positions are tried, then the label is dropped — the node stays
       and the side panel always carries its name. */
    const placed = [];
    function overlaps(r) {
      for (const q of placed) {
        if (r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) return true;
      }
      return false;
    }
    const labelOrder = [centre].concat(shown.slice().sort((a, b) => (b.weight || 1) - (a.weight || 1)));
    const orderIndex = new Map();
    labelOrder.forEach((n, i) => orderIndex.set(n.id, i));

    for (const n of [centre].concat(shown)) {
      const p = pos.get(n.id);
      const grp = document.createElementNS(NS, 'g');
      grp.setAttribute('transform', 'translate(' + p.x + ',' + p.y + ')');
      grp.style.cursor = 'pointer';
      /* attached before measuring: getComputedTextLength returns 0 for a node that is
         not in the rendered tree, which silently turned every measured label into a
         4px-wide rect and let the collision test pass everything. */
      gRoot.appendChild(grp);
      const c = document.createElementNS(NS, 'circle');
      const rad = n === centre ? 13 : (n.weight >= 2 ? 7 : 5);
      c.setAttribute('r', rad);
      c.setAttribute('fill', '#080D19');
      c.setAttribute('stroke', COLOUR[n.type] || '#888');
      c.setAttribute('stroke-width', n === centre ? 2 : 1.2);
      grp.appendChild(c);

      /* a lookalike domain differs from the real one by a letter the eye cannot see at
         9px ("glthub.com" beside "github.com"), so the label says so in the text itself
         rather than relying on a colour a reader has to decode. */
      const raw = String(n.label || '');
      /* a truncated label ends in an ellipsis rather than mid-word: "0 github-com.mail.protec"
         reads like the address itself and the side panel always carries the whole string. */
      const short = raw.length > 24 ? raw.slice(0, 23) + '\u2026' : raw;
      const text = (n.type === 'lookalike' ? '\u2260 ' : '') + short;
      if (text) {
        const t = document.createElementNS(NS, 'text');
        t.setAttribute('text-anchor', 'middle');
        t.setAttribute('fill', n === centre ? '#E2E8F0' : 'rgba(226,232,240,0.72)');
        t.setAttribute('font-size', n === centre ? '11' : '9');
        t.setAttribute('font-family', 'ui-monospace, monospace');
        t.setAttribute('paint-order', 'stroke');
        t.setAttribute('stroke', '#080D19');
        t.setAttribute('stroke-width', '2.5');
        t.textContent = text;
        grp.appendChild(t);
        let w = 0;
        try { w = t.getComputedTextLength(); } catch (e) { w = text.length * 5.4; }
        const h = n === centre ? 14 : 11;
        const spots = [
          { x: 0, y: rad + 12 },
          { x: 0, y: -rad - 4 },
          { x: rad + 6, y: 3 },
          { x: -rad - 6, y: 3 },
        ];
        let placedOk = false;
        for (const sp of spots) {
          /* keep the whole label inside the canvas: on a phone the outer ring sits close
             to the edge and a centred label ran off it ("0 github-com.mail" lost its end). */
          const absX = Math.max(w / 2 + 4, Math.min(W - w / 2 - 4, p.x + sp.x));
          const rect = { x: absX - w / 2 - 2, y: p.y + sp.y - h + 2, w: w + 4, h: h + 4 };
          if (!overlaps(rect)) { placed.push(rect); t.setAttribute('x', absX - p.x); t.setAttribute('y', sp.y); placedOk = true; break; }
        }
        if (!placedOk) grp.removeChild(t);
      }

      grp.addEventListener('click', () => {
        q.value = n.label;
        history.replaceState(null, '', '/v2/graph?q=' + encodeURIComponent(n.label));
        run(n.label);
      });
    }

    if (hidden > 0) {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', cx); t.setAttribute('y', cy + R + 34);
      t.setAttribute('text-anchor', 'middle');
      t.setAttribute('fill', 'rgba(226,232,240,0.45)');
      t.setAttribute('font-size', '10');
      t.setAttribute('font-family', 'ui-monospace, monospace');
      t.textContent = '+' + hidden + ' more, not drawn on a small screen';
      gRoot.appendChild(t);
    }

    /* legend */
    const types = g.types || {};
    legend.innerHTML = Object.keys(types).sort().map((k) => '<span><i style="background:' + (COLOUR[k] || '#888') + '"></i>' + k + ' ' + types[k] + '</span>').join('') || '<span>no nodes</span>';

    /* side panel, grouped */
    const groups = {};
    const seenNode = {};
    for (const e of g.edges || []) {
      const n = g.nodes.find((x) => x.id === e.to);
      if (!n || seenNode[n.id]) continue;
      seenNode[n.id] = true;
      (groups[n.type] = groups[n.type] || []).push({ n, e });
    }
    const order = ['sanction', 'registry', 'domain', 'ip', 'asn', 'port', 'product', 'address', 'phone', 'news'];
    side.innerHTML = '<h3>' + (centre ? centre.label : 'entity') + '</h3>' + order.filter((k) => groups[k]).map((k) => {
      return '<h3>' + k + ' · ' + groups[k].length + '</h3>' + groups[k].slice(0, 8).map(({ n, e }) =>
        '<div class="row"><b>' + esc(n.label) + '</b><div class="m">' + (n.sub ? esc(n.sub) + ' · ' : '') + esc(e.source) + ' · ' + esc(e.date) + ' · conf ' + e.confidence + '</div><span class="id">' + esc(n.id) + '</span></div>'
      ).join('');
    }).join('');

    /* timeline */
    const ev = (g.edges || []).filter((e) => e.date).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 40);
    tlb.innerHTML = ev.map((e) => {
      const n = g.nodes.find((x) => x.id === e.to) || { label: '' };
      return '<div class="tl"><div class="d">' + esc(e.date) + '</div><div>' + esc(n.label) + '<div class="s">' + esc(e.source) + '</div></div></div>';
    }).join('') || '<div class="tl"><div class="d">—</div><div>no dated edges returned</div></div>';
  }

  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  /* pan with one thumb */
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    const g = svg.querySelector('g');
    if (g) g.setAttribute('transform', 'translate(' + dx + ',' + dy + ')');
  });
})();
