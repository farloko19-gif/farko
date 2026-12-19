
/* ===================================================== ALGORITHMS, STATED
   No dependency, no black box. Every number this file produces can be
   recomputed by hand from the strings it prints beside it. */
/* == algorithms:begin == */


/* Arabic to Latin, a fixed table. Not a guess, not a model: one row per letter. */
const AR2LAT = {
  'ا': 'a', 'أ': 'a', 'إ': 'a', 'آ': 'a', 'ٱ': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h',
  'خ': 'kh', 'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't',
  'ظ': 'dh', 'ع': '', 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h',
  'و': 'u', 'ي': 'i', 'ى': 'a', 'ة': 'a', 'ء': '', 'ئ': 'i', 'ؤ': 'u', 'ﻻ': 'la',
};
const AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

function isArabic(s) { return /[\u0600-\u06FF]/.test(String(s || '')); }

function translit(s) {
  let out = '';
  for (const ch of String(s || '').replace(AR_DIACRITICS, '')) {
    out += Object.prototype.hasOwnProperty.call(AR2LAT, ch) ? AR2LAT[ch] : ch;
  }
  return out;
}

/* the phonetic key: the consonant skeleton, so جوميا and Jumia collapse to jm */
function phoneticKey(s) {
  let t = translit(String(s || '')).toLowerCase();
  t = t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  t = t.replace(/[^a-z]/g, '');
  /* the Arabic definite article is written in Latin as al/el and in Arabic as ال. It carries no
     sound of its own, so القاهرة and Qahira have to meet: without this the first keeps an l that
     the second never had. */
  t = t.replace(/^(al|el)/, '');
  t = t.replace(/th/g, 't').replace(/dh/g, 'd').replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/sh/g, 's').replace(/ph/g, 'f').replace(/q/g, 'k');
  t = t.replace(/(.)\1+/g, '$1');
  /* w and y are glides here, not consonants: فورى and Fawry must meet */
  t = t.replace(/[aeiouwy]/g, '');
  /* a double consonant often appears only once the vowels between them are gone
     (li-li → ll), so the same collapse runs again on the skeleton */
  t = t.replace(/(.)\1+/g, '$1');
  return t;
}

function jaroWinkler(a, b) {
  const s1 = String(a || ''), s2 = String(b || '');
  if (!s1.length || !s2.length) return 0;
  if (s1 === s2) return 1;
  const range = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array(s1.length).fill(false);
  const m2 = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i += 1) {
    const lo = Math.max(0, i - range), hi = Math.min(i + range, s2.length - 1);
    for (let j = lo; j <= hi; j += 1) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = true; m2[j] = true; matches += 1; break;
    }
  }
  if (!matches) return 0;
  let k = 0, transpositions = 0;
  for (let i = 0; i < s1.length; i += 1) {
    if (!m1[i]) continue;
    while (!m2[k]) k += 1;
    if (s1[i] !== s2[k]) transpositions += 1;
    k += 1;
  }
  const m = matches;
  const jaro = (m / s1.length + m / s2.length + (m - transpositions / 2) / m) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, s1.length, s2.length) && s1[prefix] === s2[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

function levenshtein(a, b) {
  const s1 = String(a || ''), s2 = String(b || '');
  const prev = new Array(s2.length + 1);
  for (let j = 0; j <= s2.length; j += 1) prev[j] = j;
  for (let i = 1; i <= s1.length; i += 1) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= s2.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (s1[i - 1] === s2[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return prev[s2.length];
}

/* the score, and the strings that produced it */
function nameMatch(a, b) {
  const ka = phoneticKey(a), kb = phoneticKey(b);
  const jw = jaroWinkler(ka, kb);
  const lev = levenshtein(ka, kb);
  const maxLen = Math.max(ka.length, kb.length, 1);
  const levSim = 1 - lev / maxLen;
  let score = 0.75 * jw + 0.25 * levSim;
  /* two very short keys can collide by accident, so the full transliteration
     decides when the skeleton is under three letters */
  if (ka.length < 3 && kb.length < 3) {
    /* compare the full forms with the common Arabic vowel spellings folded in:
       fawry and فورى are the same word written two ways */
    const fold = (v) => translit(String(v)).toLowerCase().replace(/aw/g, 'u').replace(/ay/g, 'i').replace(/[^a-z]/g, '');
    score *= 0.5 + 0.5 * jaroWinkler(fold(a), fold(b));
  }
  return {
    score: Math.round(score * 1000) / 1000,
    jaroWinkler: Math.round(jw * 1000) / 1000,
    levenshtein: lev,
    levenshteinSimilarity: Math.round(levSim * 1000) / 1000,
    left: { input: String(a), transliterated: translit(String(a)).toLowerCase(), key: ka },
    right: { input: String(b), transliterated: translit(String(b)).toLowerCase(), key: kb },
    formula: 'score = 0.75 * jaroWinkler(keyA, keyB) + 0.25 * (1 - levenshtein(keyA, keyB) / max(len))',
  };
}

/* ---------------------------------------------- entity resolution
   block by country and first key letter, then score the pair on the five
   things a record can share. merge only above MERGE, never between the two. */
const RESOLVE = { merge: 0.86, review: 0.62 };

function blockKey(rec) {
  const cc = String(rec.country || '').toLowerCase().slice(0, 2);
  const k = phoneticKey(rec.name || '');
  return (cc || '??') + ':' + (k[0] || '?');
}

function haversineKm(a, b) {
  if (!a || !b || typeof a.lat !== 'number' || typeof b.lat !== 'number') return null;
  const R = 6371, toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
}

function domainOf(u) { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).host.replace(/^www\./, '').toLowerCase(); } catch (e) { return String(u || '').toLowerCase(); } }
function phoneKey(p) { return String(p || '').replace(/[^\d]/g, '').replace(/^00/, ''); }

function pairScore(a, b) {
  const parts = [];
  const nm = nameMatch(a.name || '', b.name || '');
  parts.push({ field: 'name', weight: 0.5, value: nm.score, detail: nm });
  if (a.domain && b.domain) {
    const same = domainOf(a.domain) === domainOf(b.domain);
    parts.push({ field: 'دومين', weight: 0.2, value: same ? 1 : 0, detail: { a: domainOf(a.domain), b: domainOf(b.domain) } });
  }
  if (a.phone && b.phone) {
    const same = phoneKey(a.phone) === phoneKey(b.phone);
    parts.push({ field: 'phone', weight: 0.12, value: same ? 1 : 0, detail: { a: phoneKey(a.phone), b: phoneKey(b.phone) } });
  }
  if (a.address && b.address) {
    const s = nameMatch(a.address, b.address).score;
    parts.push({ field: 'address', weight: 0.1, value: s, detail: {} });
  }
  const km = haversineKm(a, b);
  if (km !== null) parts.push({ field: 'distance', weight: 0.08, value: km <= 1 ? 1 : km <= 5 ? 0.6 : km <= 25 ? 0.3 : 0, detail: { km } });
  const total = parts.reduce((n, p) => n + p.weight * p.value, 0);
  const weightSum = parts.reduce((n, p) => n + p.weight, 0) || 1;
  const score = Math.round((total / weightSum) * 1000) / 1000;
  const verdict = score >= RESOLVE.merge ? 'merge' : score >= RESOLVE.review ? 'review' : 'separate';
  return { score, verdict, parts, note: verdict === 'merge' ? 'above the merge threshold: merged, and this is what it merged on' : verdict === 'review' ? 'between the thresholds: shown as a possible match for a human, never merged automatically' : 'below the review threshold: kept separate' };
}

function resolveEntities(records) {
  const buckets = new Map();
  for (const r of records) {
    const k = blockKey(r);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(r);
  }
  const pairs = [];
  for (const group of buckets.values()) {
    for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) {
      const s = pairScore(group[i], group[j]);
      if (s.verdict !== 'separate') pairs.push({ a: group[i].name, b: group[j].name, ...s });
    }
  }
  return { thresholds: RESOLVE, blocked: buckets.size, pairs };
}

/* ---------------------------------------------- graph algorithms */
function graphOf(nodes, edges) {
  const adj = new Map(nodes.map((n) => [n.id, new Set()]));
  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from).add(e.to);
    adj.get(e.to).add(e.from);
  }
  return adj;
}

function components(nodes, edges) {
  const adj = graphOf(nodes, edges);
  const seen = new Set();
  const out = [];
  for (const n of nodes) {
    if (seen.has(n.id)) continue;
    const stack = [n.id], group = [];
    seen.add(n.id);
    while (stack.length) {
      const id = stack.pop();
      group.push(id);
      for (const m of adj.get(id) || []) if (!seen.has(m)) { seen.add(m); stack.push(m); }
    }
    out.push(group);
  }
  return out;
}

function degree(nodes, edges) {
  const adj = graphOf(nodes, edges);
  return nodes.map((n) => ({ id: n.id, degree: (adj.get(n.id) || new Set()).size })).sort((a, b) => b.degree - a.degree);
}

/* Brandes betweenness on an unweighted graph: which node everything passes through */
function betweenness(nodes, edges) {
  const adj = graphOf(nodes, edges);
  const CB = new Map(nodes.map((n) => [n.id, 0]));
  for (const s of nodes.map((n) => n.id)) {
    const S = [], P = new Map(nodes.map((n) => [n.id, []])), sigma = new Map(nodes.map((n) => [n.id, 0])), d = new Map(nodes.map((n) => [n.id, -1]));
    sigma.set(s, 1); d.set(s, 0);
    const Q = [s];
    while (Q.length) {
      const v = Q.shift();
      S.push(v);
      for (const w of adj.get(v) || []) {
        if (d.get(w) < 0) { d.set(w, d.get(v) + 1); Q.push(w); }
        if (d.get(w) === d.get(v) + 1) { sigma.set(w, sigma.get(w) + sigma.get(v)); P.get(w).push(v); }
      }
    }
    const delta = new Map(nodes.map((n) => [n.id, 0]));
    while (S.length) {
      const w = S.pop();
      for (const v of P.get(w)) delta.set(v, delta.get(v) + (sigma.get(v) / sigma.get(w)) * (1 + delta.get(w)));
      if (w !== s) CB.set(w, CB.get(w) + delta.get(w));
    }
  }
  const scale = nodes.length > 2 ? 1 / ((nodes.length - 1) * (nodes.length - 2)) : 1;
  return [...CB.entries()].map(([id, v]) => ({ id, betweenness: Math.round(v * scale * 1000) / 1000 })).sort((a, b) => b.betweenness - a.betweenness);
}

function shortestPath(nodes, edges, from, to) {
  const adj = graphOf(nodes, edges);
  if (!adj.has(from) || !adj.has(to)) return { found: false, path: [], reason: 'one of the two nodes is not in the map' };
  const prev = new Map([[from, null]]);
  const Q = [from];
  while (Q.length) {
    const v = Q.shift();
    if (v === to) break;
    for (const w of adj.get(v) || []) if (!prev.has(w)) { prev.set(w, v); Q.push(w); }
  }
  if (!prev.has(to)) return { found: false, path: [], reason: 'no path on source-backed edges' };
  const path = [];
  for (let at = to; at !== null; at = prev.get(at)) path.unshift(at);
  return { found: true, path, hops: path.length - 1 };
}

/* label propagation: cheap, deterministic with a fixed order */
function communities(nodes, edges) {
  const adj = graphOf(nodes, edges);
  const label = new Map(nodes.map((n) => [n.id, n.id]));
  for (let round = 0; round < 8; round += 1) {
    let changed = false;
    for (const n of nodes) {
      const counts = new Map();
      for (const m of adj.get(n.id) || []) {
        const l = label.get(m);
        counts.set(l, (counts.get(l) || 0) + 1);
      }
      if (!counts.size) continue;
      let best = label.get(n.id), bestN = -1;
      for (const [l, c] of counts) {
        if (c > bestN || (c === bestN && String(l) < String(best))) { best = l; bestN = c; }
      }
      if (best !== label.get(n.id)) { label.set(n.id, best); changed = true; }
    }
    if (!changed) break;
  }
  const groups = new Map();
  for (const [id, l] of label) {
    if (!groups.has(l)) groups.set(l, []);
    groups.get(l).push(id);
  }
  return [...groups.values()];
}

/* ---------------------------------------------- risk, as a printed formula */
const RISK_WEIGHTS = [
  { id: 'no_site', label: 'no official site declared', weight: 25 },
  { id: 'young_domain', label: 'domain under one year old', weight: 20 },
  { id: 'domain_mismatch', label: 'declared site differs from the domain record', weight: 12 },
  { id: 'no_map', label: 'no map record names this entity', weight: 10 },
  { id: 'blocked_site', label: 'the site blocks automated reads', weight: 8 },
  { id: 'sanctions_hit', label: 'a sanctions or PEP record matches', weight: 40 },
  { id: 'news_negative', label: 'published reporting of a dispute or fraud', weight: 15 },
];

function riskScore(signals) {
  const s = signals || {};
  const rows = RISK_WEIGHTS.map((w) => {
    const v = s[w.id];
    const state = v === true ? 'counted' : v === false ? 'not counted' : 'source unavailable, not counted';
    return { id: w.id, label: w.label, weight: w.weight, earned: v === true ? w.weight : 0, state };
  });
  const total = rows.reduce((n, r) => n + r.earned, 0);
  const max = rows.reduce((n, r) => n + r.weight, 0);
  const unavailable = rows.filter((r) => r.state !== 'counted' && r.state !== 'not counted').map((r) => r.id);
  return {
    total,
    max,
    band: total >= 55 ? 'high' : total >= 30 ? 'medium' : 'low',
    rows,
    unavailable,
    formula: 'risk = sum of the weights of the signals that are present. a signal whose source did not run contributes zero and is listed as not counted, so the total is a floor, not a probability.',
  };
}

/* ---------------------------------------------- contradictions, after normalising */
function normDate(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/);
  if (m) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const mi = months.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return m[3] + '-' + String(mi + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  }
  return null;
}

function normMoney(v) {
  const s = String(v || '').toUpperCase().replace(/\s+/g, '');
  const m = s.match(/([A-Z]{3})?([\d,.]+)([A-Z]{3})?/);
  if (!m) return null;
  const amount = Number(m[2].replace(/,/g, ''));
  if (!isFinite(amount)) return null;
  return { amount, currency: m[1] || m[3] || null };
}

function findContradictions(fields) {
  const out = [];
  const byKey = new Map();
  for (const f of fields || []) {
    const k = f.field;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(f);
  }
  for (const [field, list] of byKey) {
    const values = list.map((f) => {
      const raw = String(f.value);
      const d = normDate(raw);
      const money = normMoney(raw);
      const norm = d ? 'date:' + d : money ? 'money:' + money.amount + ':' + (money.currency || '') : 'text:' + raw.toLowerCase().replace(/\s+/g, ' ').trim();
      return { source: f.source, raw, normalised: norm };
    });
    const uniq = [...new Set(values.map((v) => v.normalised))];
    if (uniq.length > 1) out.push({ field, values, note: 'two sources disagree on this field. both normalised values are shown; nothing was picked.' });
  }
  return out;
}

/* ---------------------------------------------- the tests, runnable */
function selfTest() {
  const t = [];
  const check = (name, pass, detail) => t.push({ name, pass: Boolean(pass), detail });
  const m1 = nameMatch('جوميا', 'Jumia');
  check('جوميا matches Jumia', m1.score >= 0.9 && m1.left.key === m1.right.key, m1);
  const m2 = nameMatch('فورى', 'Fawry');
  check('فورى matches Fawry', m2.score >= 0.8, m2);
  const m3 = nameMatch('جوميا', 'Jumia Egypt');
  check('جوميا does not equal a longer unrelated form', m3.score < 0.99, { score: m3.score });
  const m4 = nameMatch('القاهرة', 'Alexandria');
  check('القاهرة does not match Alexandria', m4.score < 0.62, { score: m4.score, left: m4.left.key, right: m4.right.key });

  const g = [
    { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' },
  ];
  const ge = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'a' }, { from: 'c', to: 'e' }];
  check('one component holds all five nodes', components(g, ge).length === 1, { components: components(g, ge).length });
  const sp = shortestPath(g, ge, 'a', 'e');
  check('shortest path a to e is 3 hops', sp.found && sp.hops === 3, sp);
  const bt = betweenness(g, ge);
  check('c carries the most paths', bt[0].id === 'c', bt.slice(0, 3));
  check('degree of c is 3', degree(g, ge).find((x) => x.id === 'c').degree === 3, degree(g, ge));
  check('communities cover every node', communities(g, ge).flat().length === 5, communities(g, ge));

  const r = riskScore({ no_site: true, young_domain: true, blocked_site: null, sanctions_hit: false });
  check('risk sums only present signals', r.total === 45 && r.unavailable.includes('blocked_site'), r);

  const c = findContradictions([
    { field: 'founded', value: '2011-05-01', source: 'registry' },
    { field: 'founded', value: '01/05/2011', source: 'own site' },
    { field: 'founded', value: '2012-01-01', source: 'directory' },
    { field: 'price', value: 'EGP 1,200', source: 'own site' },
    { field: 'price', value: '1200 EGP', source: 'directory' },
  ]);
  check('date formats normalise to the same value', c.length === 1 && c[0].field === 'founded', c);
  check('money formats normalise to the same value', !c.some((x) => x.field === 'price'), c);

  const res = resolveEntities([
    { name: 'Fawry', country: 'eg', domain: 'fawry.com', phone: '+20 100 000 0000', lat: 30.04, lon: 31.23 },
    { name: 'فوري', country: 'eg', domain: 'fawry.com', phone: '00201000000000', lat: 30.05, lon: 31.24 },
    { name: 'Jumia', country: 'eg', domain: 'jumia.com.eg', lat: 30.0, lon: 31.2 },
  ]);
  check('fawry records merge, jumia stays apart', res.pairs.length >= 1 && res.pairs.every((p) => /fawry|فوري/i.test(p.a + p.b)), res);

  return { passed: t.filter((x) => x.pass).length, failed: t.filter((x) => !x.pass).length, total: t.length, tests: t };
}
/* == algorithms:end == */
