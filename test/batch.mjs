import worker from './engine.mjs';
const cases = JSON.parse(process.argv[2]);
const out = [];
for (const [q, city] of cases) {
  const url = 'https://x/api/report?q=' + encodeURIComponent(q) + '&city=' + encodeURIComponent(city || '');
  try {
    const res = await worker.fetch(new Request(url), {}, { waitUntil() {} });
    const r = await res.json();
    out.push({
      q, city,
      name: r.entity && r.entity.name,
      nameEn: r.entity && r.entity.nameEn,
      osm: r.entity && r.entity.osmUrl,
      conf: r.confidence && r.confidence.score,
      web: r.identity && r.identity.website && r.identity.website.value,
      domain: r.domain && r.domain.domain,
      registered: r.domain && r.domain.rdap && r.domain.rdap.registered,
      ctFirst: r.domain && r.domain.ct && r.domain.ct.firstIssued,
      live: r.site && r.site.live,
      title: r.site && r.site.title,
      socials: (r.socials || []).map((s) => s.platform + ':' + s.handle),
      photos: (r.photos || []).length,
      offers: (r.offerings || []).length,
      people: (r.people || []).map((p) => p.name),
      news: (r.reputation && r.reputation.news || []).length,
      branches: (r.branches || []).length,
      gaps: r.gaps,
      dur: r.meta && r.meta.durationMs,
    });
  } catch (e) {
    out.push({ q, error: String(e) });
  }
}
console.log(JSON.stringify(out, null, 1));
