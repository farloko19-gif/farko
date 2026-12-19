/* == resolution-layer:begin ==
   Entity resolution by Fellegi-Sunter. Two records are compared field by field; each field
   contributes a weight from how much more often it agrees between true matches than between
   non-matches, and the weights add up to a posterior probability. A candidate below the
   threshold is shown as a candidate, never merged, and a field that is missing contributes
   nothing rather than counting as a disagreement. */

function fsJaroWinkler(a, b) {
  const s1 = String(a || '').toLowerCase().trim();
  const s2 = String(b || '').toLowerCase().trim();
  if (!s1 && !s2) return 0;
  if (s1 === s2) return 1;
  if (!s1 || !s2) return 0;
  const matchDist = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const s1m = new Array(s1.length).fill(false);
  const s2m = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const lo = Math.max(0, i - matchDist);
    const hi = Math.min(i + matchDist + 1, s2.length);
    for (let j = lo; j < hi; j++) {
      if (s2m[j] || s1[i] !== s2[j]) continue;
      s1m[i] = true; s2m[j] = true; matches += 1; break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!s1m[i]) continue;
    while (!s2m[k]) k++;
    if (s1[i] !== s2[k]) t += 1;
    k++;
  }
  t = t / 2;
  const jaro = (matches / s1.length + matches / s2.length + (matches - t) / matches) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, s1.length, s2.length) && s1[prefix] === s2[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/* m: how often this field agrees between records that really are the same entity.
   u: how often it agrees between records that are not. Both are stated here rather than
   hidden, and a field with no published basis is given a neutral weight, not a guess. */
const FS_FIELDS = {
  name: { m: 0.92, u: 0.06, kind: 'name', label: 'الاسم القانوني' },
  domain: { m: 0.88, u: 0.01, kind: 'exact', label: 'دومين' },
  address: { m: 0.75, u: 0.08, kind: 'similarity', threshold: 0.72, label: 'address' },
  country: { m: 0.95, u: 0.35, kind: 'exact', label: 'country' },
  registered: { m: 0.90, u: 0.10, kind: 'year', label: 'سنة التسجيل' },
  context: { m: 0.60, u: 0.25, kind: 'similarity', threshold: 0.60, label: 'كلمات السياق' },
};

/* A name agrees only when it is the same name, not when it contains it. "Fawry Plus" is not
   "Fawry": the extra word is a different thing, and a substring rule would have called them
   the same and identified the wrong record. Legal forms are stripped first because they are
   the same company in either form. */
const FS_LEGAL = new Set(['ltd', 'limited', 'llc', 'inc', 'incorporated', 'co', 'corp', 'corporation', 'plc', 'ag', 'sa', 'sae', 'sarl', 'gmbh', 'spa', 'bv', 'nv', 'oy', 'ab', 'pte', 'pvt', 'شركة', 'ش.م.م', 'ش م م']);

function fsNameTokens(v) {
  return String(v || '').toLowerCase()
    .replace(/[.,()\/&'"-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !FS_LEGAL.has(w));
}

function fsNameAgrees(a, b) {
  const ta = fsNameTokens(a);
  const tb = fsNameTokens(b);
  if (!ta.length || !tb.length) return null;
  const ja = ta.join(' ');
  const jb = tb.join(' ');
  if (ja === jb) return true;
  /* the same words in another order, and nothing added on either side */
  const sa = [...ta].sort().join(' ');
  const sb = [...tb].sort().join(' ');
  if (sa === sb) return true;
  /* a transliteration or a typo keeps the same number of words and scores very high;
     an added or missing word does not, and is treated as a different name */
  return ta.length === tb.length && fsJaroWinkler(ja, jb) >= 0.94;
}

function fsAgrees(field, a, b) {
  const cfg = FS_FIELDS[field];
  if (a === undefined || a === null || b === undefined || b === null || a === '' || b === '') return null;
  if (cfg.kind === 'name') return fsNameAgrees(a, b);
  if (cfg.kind === 'exact') return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  if (cfg.kind === 'year') {
    const ya = String(a).slice(0, 4); const yb = String(b).slice(0, 4);
    if (!/^\d{4}$/.test(ya) || !/^\d{4}$/.test(yb)) return null;
    return Math.abs(Number(ya) - Number(yb)) <= 1;
  }
  return fsJaroWinkler(a, b) >= (cfg.threshold || 0.9);
}

/* Fellegi-Sunter weight of evidence, in bits, then a posterior probability from a prior. */
function fellegiSunter(query, candidate, opts) {
  const o = opts || {};
  const prior = typeof o.prior === 'number' ? o.prior : 0.05;
  const fields = o.fields || Object.keys(FS_FIELDS);
  const contributions = [];
  const missing = [];
  let bits = 0;
  for (const f of fields) {
    const cfg = FS_FIELDS[f];
    if (!cfg) continue;
    const agree = fsAgrees(f, query ? query[f] : null, candidate ? candidate[f] : null);
    if (agree === null) { missing.push(f); continue; }
    const w = agree ? Math.log2(cfg.m / cfg.u) : Math.log2((1 - cfg.m) / (1 - cfg.u));
    bits += w;
    contributions.push({ field: f, label: cfg.label, agree, weight: Number(w.toFixed(4)) });
  }
  /* prior odds, then the likelihood ratio the fields produced */
  const priorOdds = prior / (1 - prior);
  const posterior = (priorOdds * Math.pow(2, bits)) / (1 + priorOdds * Math.pow(2, bits));
  const prob = Number(posterior.toFixed(6));
  const mergeAt = typeof o.mergeAt === 'number' ? o.mergeAt : 0.9;
  const showAt = typeof o.showAt === 'number' ? o.showAt : 0.5;
  const decision = prob >= mergeAt ? 'match' : prob >= showAt ? 'candidate' : 'no-match';
  return {
    algorithm: 'fellegi-sunter@1',
    prior,
    bits: Number(bits.toFixed(4)),
    probability: prob,
    decision,
    contributions,
    missing,
    note: missing.length
      ? 'الخانات اللي ملهاش قيمة على الجانبين مابتضيفش حاجة: ' + missing.join(', ')
      : 'كل خانة كان ليها قيمة على الجانبين',
  };
}

/* Rank candidates and refuse to pick one when the field cannot separate them. A leading
   candidate is only an identification when it clears the threshold and the runner-up is far
   enough behind; otherwise the answer is the list, with the reason. */
function rankCandidates(query, candidates, opts) {
  const o = opts || {};
  const scored = (candidates || []).map((c) => ({ candidate: c, ...fellegiSunter(query, c, o) }));
  scored.sort((a, b) => b.probability - a.probability);
  const lead = scored[0] || null;
  const second = scored[1] || null;
  const margin = lead && second ? Number((lead.probability - second.probability).toFixed(6)) : (lead ? lead.probability : 0);
  const minMargin = typeof o.minMargin === 'number' ? o.minMargin : 0.25;
  let outcome;
  if (!lead) outcome = 'none';
  else if (lead.decision === 'match' && margin >= minMargin) outcome = 'identified';
  else if (lead.probability >= (o.showAt || 0.5)) outcome = 'ambiguous';
  /* several candidates that score the same are a tie, not an absence: the fields could not
     separate them, which is a different answer from "nothing here matches" */
  else if (scored.length > 1 && margin < minMargin && lead.probability >= (o.tieAt || 0.25)) outcome = 'ambiguous';
  else outcome = 'none';
  return {
    algorithm: 'candidate-ranking@1',
    outcome,
    margin,
    minMargin,
    scored,
    reason: outcome === 'identified'
      ? 'مرشح واحد عدّى الحد ومتقدم عن اللي بعده بـ' + margin
      : outcome === 'ambiguous'
        ? 'المرشح الأول مش متقدم عن اللي بعده بالدرجة اللي تخليه هو الكيان'
        : 'مفيش مرشح وصل للحد، فمفيش حاجة اتحددت',
  };
}
/* == resolution-layer:end == */
