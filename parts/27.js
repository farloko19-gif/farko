/* == evidence-scoring:begin ==
   How much support the collected items actually give a claim. Every factor is stated with the
   value it used, the number is support from the items collected rather than a probability that
   the claim is true, and copies of one story add nothing because they are not independent.
   Pure functions: no env, no network, no storage. */

/* source classes, with the weight each carries. A primary registry is the strongest thing a
   free source can give; a directory listing is the weakest. The weights are stated here and
   printed on the page so a reader can disagree with them and still read the arithmetic. */
const EVIDENCE_CLASSES = [
  { id: 'registry', weight: 1.0, label: 'official registry', test: /gleif|sec\.gov|edgar|companies house|handelsregister|registro|openregistry/i },
  { id: 'official-site', weight: 0.8, label: 'the entity\'s own site' },
  /* known outlets, international and regional. this list is not complete, and a publisher
     that is not on it is scored as unclassified rather than guessed at: an outlet this build
     does not recognise gets the lowest weight, and the page says which class it fell into. */
  { id: 'wire', weight: 0.6, label: 'أخبار منشورة', test: /reuters|bloomberg|apnews|afp|dpa|ft\.com|wsj|economist|forbes|securities\.io|aljazeera|al-ain|alain|almalnews|جريدة المال|banky|بنكي|masrawy|youm7|ahram|enterprise|dailynewsegypt|zawya|amwal|العين|الجزيرة/i },
  { id: 'map', weight: 0.4, label: 'map data', test: /openstreetmap|nominatim|map data/i },
  { id: 'directory', weight: 0.35, label: 'business directory', test: /yellowpages|crunchbase|glassdoor|linkedin|bloomberg\.com\/profile|dnb\.com|kompass|yellow\.eg/i },
  { id: 'self-published', weight: 0.3, label: 'self-published' },
  { id: 'unknown', weight: 0.2, label: 'فئة المصدر مش متحددة' },
];

function evidenceClass(origin, url, ctx) {
  const label = String(origin || '');
  const host = (() => { try { return new URL(String(url || '')).hostname.replace(/^www\./, ''); } catch (e) { return ''; } })();
  for (const c of EVIDENCE_CLASSES) {
    if (c.id === 'official-site') continue;
    if (c.test && (c.test.test(label) || c.test.test(host))) return { id: c.id, label: c.label, weight: c.weight, basis: 'matched ' + (c.test.test(label) ? 'the publisher name' : 'the host') };
  }
  const entityDomain = ctx && ctx.entityDomain ? String(ctx.entityDomain).toLowerCase().replace(/^www\./, '') : null;
  if (entityDomain && (host === entityDomain || host.endsWith('.' + entityDomain))) {
    return { id: 'official-site', label: 'the entity\'s own site', weight: 0.8, basis: 'host is the entity domain ' + entityDomain };
  }
  if (!label && !host) return { id: 'unknown', label: 'فئة المصدر مش متحددة', weight: 0.2, basis: 'no publisher or host was established for this item' };
  return { id: 'unknown', label: 'فئة المصدر مش متحددة', weight: 0.2, basis: 'الناشر "' + (label || host) + '" مش في أي فئة يعرفها البناء ده' };
}

/* an item ages: half of its weight is gone after the half-life, and the half-life is printed */
function evidenceRecency(dateStr, todayStr, halfLifeDays) {
  const hl = halfLifeDays || 540;
  const d = Date.parse(String(dateStr || ''));
  const t = Date.parse(String(todayStr || ''));
  if (!Number.isFinite(d) || !Number.isFinite(t)) {
    return { factor: 0.5, ageDays: null, basis: 'no readable date, so the recency factor is held at 0.5 rather than treated as current' };
  }
  const ageDays = Math.max(0, Math.round((t - d) / 86400000));
  const factor = Math.pow(0.5, ageDays / hl);
  return { factor: Number(factor.toFixed(4)), ageDays, basis: ageDays + ' day(s) old, half-life ' + hl + ' days' };
}

/* One story group counts once, whatever number of copies carried it. */
function scoreGroup(group, ctx) {
  const cls = evidenceClass(group && group.origin, group && group.originUrl, ctx);
  const rec = evidenceRecency(group && group.originDate, ctx && ctx.today, ctx && ctx.halfLifeDays);
  const support = Number((cls.weight * rec.factor).toFixed(4));
  return {
    origin: (group && group.origin) || null,
    copies: (group && group.count) || 1,
    classId: cls.id,
    classLabel: cls.label,
    classWeight: cls.weight,
    classBasis: cls.basis,
    recency: rec.factor,
    ageDays: rec.ageDays,
    recencyBasis: rec.basis,
    support,
    formula: 'الدعم = وزن الفئة × عامل الحداثة',
  };
}

function scoreEvidence(groups, ctx) {
  const o = ctx || {};
  const list = (groups || []).filter(Boolean);
  if (!list.length) {
    return {
      algorithm: 'evidence-score@1',
      claimSupport: null,
      groups: [],
      note: 'مفيش عناصر منشورة اتجمعت للتقرير ده، فمفيش رقم دعم بيتعرض. ده نقص في اللي اتقرا، مش نتيجة عن الادعاء',
    };
  }
  const scored = list.map((g) => scoreGroup(g, o));
  /* independent items combine as 1 - the product of their failures: each additional
     independent source can only add support, and copies inside a group never do */
  let remaining = 1;
  for (const s of scored) remaining *= (1 - Math.min(0.99, s.support));
  const raw = 1 - remaining;
  const cap = 0.95;
  const claimSupport = Number(Math.min(cap, raw).toFixed(4));
  const copies = scored.reduce((n, s) => n + (s.copies > 1 ? s.copies - 1 : 0), 0);
  return {
    algorithm: 'evidence-score@1',
    claimSupport,
    capped: raw > cap,
    cap,
    groups: scored,
    independentOrigins: scored.filter((s) => s.origin).length,
    copiesIgnored: copies,
    formula: 'support = 1 - Π(1 - group support), capped at ' + cap,
    note: 'this is support from the items collected in this run, not a probability that the claim is true. '
      + scored.length + ' independent group(s) were scored'
      + (copies ? ', ' + copies + ' copy/copies of an existing story added nothing because they are not independent' : '')
      + (raw > cap ? ', and the total is held at ' + cap + ' because no number from public items alone is treated as certainty' : '')
      + '.',
  };
}
/* == evidence-scoring:end == */
