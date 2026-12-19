
/* ===================================================================== graph
   A report is not a stack of panels: it is an entity and the things we can
   prove hang off it. Every edge carries the source that establishes it, the
   date it was observed, and how sure we are. Nothing here invents a link: an
   edge exists only where a source returned the two ends of it. */

function gNode(id, type, label, sub, weight) {
  return { id, type, label: String(label || '').slice(0, 80), sub: sub ? String(sub).slice(0, 90) : null, weight: weight || 1 };
}

function gEdge(from, to, source, date, confidence, note) {
  return { from, to, source, date, confidence, note: note || null };
}

function buildGraph(report) {
  if (!report) return { nodes: [], edges: [], centre: null, types: {} };
  const today = new Date().toISOString().slice(0, 10);
  const nodes = [];
  const edges = [];
  const seen = new Set();
  const add = (n) => { if (!n.id || seen.has(n.id)) return; seen.add(n.id); nodes.push(n); return n; };
  const ent = report.entity || {};
  const name = ent.name || (report.meta && report.meta.query) || 'entity';
  const centreId = 'c:entity';
  add(gNode(centreId, 'شركة', name, ent.type || ent.category || null, 3));

  const dom = (report.domain && report.domain.domain) || (report.identity && report.identity.website && report.identity.website.value) || null;
  if (dom) {
    const d = String(dom).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    add(gNode('d:' + d, 'دومين', d, 'دومين', 2));
    edges.push(gEdge(centreId, 'd:' + d, 'الدومين المعلن', today, 0.9));
  }

  for (const c of report.connectors || []) {
    if (!c || c.status !== 'answered') continue;
    const date = c.readAt || today;
    const src = c.label || c.id;
    for (const f of c.facts || []) {
      const k = String(f.key || '');
      const v = f.value === null || f.value === undefined ? null : String(f.value);
      if (!v) continue;
      if (/^(ip|ipv4)$/.test(k)) {
        const id = 'ip:' + v;
        add(gNode(id, 'ip', v, c.label, 2));
        edges.push(gEdge(centreId, id, src, date, 0.85));
        if (dom) edges.push(gEdge('d:' + dom, id, src, date, 0.9));
      } else if (/port/.test(k)) {
        const id = 'port:' + v;
        add(gNode(id, 'port', v, 'open port', 1));
        edges.push(gEdge(centreId, id, src, date, 0.8));
      } else if (/cpe|product/.test(k)) {
        const id = 'prod:' + v;
        add(gNode(id, 'product', v, 'software seen on the host', 1));
        edges.push(gEdge(centreId, id, src, date, 0.7));
      } else if (/asn|network/.test(k)) {
        /* one ASN is one node. the number is the identity; the holder name is a property,
           because two sources spell it differently ("Microsoft" / "MICROSOFT-CORP-MS") and
           keying the node on the whole string drew the same ASN twice under two labels that
           read as a duplicate. both edges are kept and both names are recorded.
           a row that states a holder name and no number is NOT merged into any ASN node:
           a shared name is not evidence of the same network. it stays its own node, keyed
           by the source that said it, and the node says why it stands apart. if that
           source ever states the number, it keys normally and merges on its own. */
        const am = /AS\s?(\d{2,10})/i.exec(v);
        const id = am ? 'asn:AS' + am[1] : 'asn:' + v + ':' + src;
        const holder = v.indexOf('·') >= 0 ? v.split('·').slice(1).join('·').trim() : null;
        const existing = nodes.find((n) => n.id === id);
        if (existing) {
          if (holder && existing.sub && existing.sub.indexOf(holder) === -1) existing.sub = existing.sub + ' / ' + holder;
        } else {
          add(gNode(id, 'asn', am ? 'AS' + am[1] : v + ' · no ASN', am ? (holder || 'network') : 'شبكة، ومفيش ASN مذكور', 2));
        }
        edges.push(gEdge(centreId, id, src, date, 0.8));
      } else if (k === 'offshore') {
        const id = 'of:' + v;
        add(gNode(id, 'registry', v, 'ICIJ Offshore Leaks entity', 2));
        edges.push(gEdge(centreId, id, src, date, 0.8));
      } else if (k === 'subdomain') {
        const id = 'sd:' + v;
        add(gNode(id, 'subdomain', v, 'اسم على شهادة', 1));
        edges.push(gEdge(dom ? 'd:' + dom : centreId, id, src, date, 0.9));
      } else if (k === 'cert_first' || k === 'cert_last') {
        const id = 'cert:' + k + ':' + v;
        add(gNode(id, 'cert', v, k === 'cert_first' ? 'أول شهادة' : 'آخر شهادة', 1));
        edges.push(gEdge(dom ? 'd:' + dom : centreId, id, src, v, 0.85));
      } else if (/^(mx|ns|txt)$/.test(k)) {
        /* a TXT value is often an opaque verification token ("000d00000000NHE0=1TBKgQ0..."),
           which as a node label reads like a fact about the entity and means nothing to a
           reader. only records that state something are drawn, and they are named by what
           they state; the raw value stays in the report rows either way. */
        let label = v;
        let detail = k.toUpperCase() + ' record';
        if (k === 'txt') {
          const kind = /^v=spf1\b/i.test(v) ? 'SPF policy'
            : /^v=DMARC1\b/i.test(v) ? 'DMARC policy'
            : /^MS=/i.test(v) ? 'Microsoft domain verification'
            : /^google-site-verification=/i.test(v) ? 'Google domain verification'
            : /^atlassian-domain-verification=/i.test(v) ? 'Atlassian domain verification'
            : null;
          if (!kind) continue;
          /* two records of the same kind (a domain often publishes two Microsoft verification
             tokens) are one statement, not two nodes with identical labels. */
          const tid = 'dns:txt:' + kind;
          if (!nodes.find((n) => n.id === tid)) {
            add(gNode(tid, 'dns', kind, 'text record the domain publishes', 1));
            edges.push(gEdge(dom ? 'd:' + dom : centreId, tid, src, date, 0.85));
          }
          continue;
        }
        const id = 'dns:' + k + ':' + v;
        add(gNode(id, 'dns', label, detail, 1));
        edges.push(gEdge(dom ? 'd:' + dom : centreId, id, src, date, 0.85));
      } else if (/registrar|created|expires|updated/.test(k)) {
        const id = 'reg:' + k + ':' + v;
        add(gNode(id, 'registry', v, k.replace(/_/g, ' '), 1));
        edges.push(gEdge(centreId, id, src, date, 0.85));
      }
    }
  }

  const san = (report.registries && report.registries.sanctions) || {};
  for (const it of san.items || []) {
    const id = 'san:' + (it.name || '') + (it.list || '');
    add(gNode(id, 'sanction', it.name, (it.list || 'list') + (it.program ? ' · ' + it.program : ''), 3));
    edges.push(gEdge(centreId, id, (it.list || 'sanctions list') + ' · matched on ' + (it.matchedOn || 'name'), san.listDate || today, it.matchedOn === 'exact name' ? 0.95 : 0.7));
  }
  const gleif = (report.registries && report.registries.gleif) || {};
  for (const it of gleif.items || []) {
    const id = 'lei:' + (it.lei || it.name || '');
    add(gNode(id, 'registry', it.name || 'LEI record', it.lei ? 'LEI ' + it.lei : 'GLEIF', 2));
    edges.push(gEdge(centreId, id, 'GLEIF', today, 0.9));
  }

  const addr = (report.entity && report.entity.address) || null;
  if (addr) {
    add(gNode('ad:' + addr, 'address', addr, 'العنوان المنشور', 1));
    edges.push(gEdge(centreId, 'ad:' + addr, 'بيانات الخريطة والسجل', today, 0.8));
  }
  const phone = report.identity && report.identity.phone && report.identity.phone.value;
  if (phone) {
    add(gNode('ph:' + phone, 'phone', phone, 'published phone', 1));
    edges.push(gEdge(centreId, 'ph:' + phone, 'published by the entity', today, 0.8));
  }

  const news = (report.webSearch && (report.webSearch.items || report.webSearch.results)) || [];
  for (const n of news.slice(0, 6)) {
    const id = 'news:' + (n.url || n.title || 'x');
    add(gNode(id, 'news', n.title || n.url, n.source || n.host || 'public web', 1));
    edges.push(gEdge(centreId, id, 'public web', String(n.date || today).slice(0, 10), 0.6));
  }

  /* the registered structure, when GLEIF published it */
  const corp = report.corporate || null;
  if (corp && corp.status === 'ok') {
    for (const [rel, p] of [['direct parent', corp.directParent], ['ultimate parent', corp.ultimateParent]]) {
      if (!p || !p.name) continue;
      const id = 'co:' + (p.lei || p.name);
      add(gNode(id, 'registry', p.name, rel + (p.jurisdiction ? ' · ' + p.jurisdiction : ''), 2));
      edges.push(gEdge(centreId, id, 'GLEIF ' + rel, today, 0.9));
    }
  }

  /* lookalikes, when we have a domain: a node only for the ones that resolve */
  const imp = report.impersonation || null;
  if (imp && (imp.live || []).length) {
    for (const l of imp.live.slice(0, 8)) {
      const id = 'lk:' + l.domain;
      add(gNode(id, 'lookalike', l.domain, 'دومين مشابه بيرد', 2));
      edges.push(gEdge(dom ? 'd:' + dom : centreId, id, 'بحث DNS عبر DoH · دومين مشابه للعلامة', today, 0.5));
    }
  }

  const types = {};
  for (const n of nodes) types[n.type] = (types[n.type] || 0) + 1;
  return {
    centre: centreId,
    nodes,
    edges,
    types,
    generated: today,
    note: 'كل وصلة معاها المصدر اللي بيثبتها، وتاريخ رصدها، ودرجة ثقة. غياب وصلة معناه إن مفيش مصدر رجّعها، مش إن الرابط مش موجود.',
  };
}
