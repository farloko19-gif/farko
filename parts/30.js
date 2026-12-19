/* == similarity:begin ==
   How alike two pieces of text are, and nothing more. Similarity of wording is not identity:
   two different companies describe themselves in the same words, and one company describes
   itself in two different ways. Every result here carries identityClaim: false, and the only
   function that may answer an identity question is identityGuard, which refuses to do it from
   a similarity score. */

const SIM_STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'for', 'to', 'with', 'at', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'its', 'it', 'this', 'that', 'we', 'our', 'you', 'your', 'company', 'limited', 'ltd', 'inc', 'llc', 'co', 'في', 'من', 'على', 'الى', 'إلى', 'عن', 'مع', 'هذا', 'هذه', 'التي', 'الذي', 'شركة', 'و']);

/* light normalisation: case, diacritics, Arabic letter forms, a trailing plural, nothing that
   would merge two different words */
function simNormalize(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function simTokens(v) {
  return simNormalize(v).split(' ').filter((w) => w && !SIM_STOP.has(w)).map((w) => (w.length > 4 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w));
}

function tokenJaccard(a, b) {
  const A = new Set(simTokens(a));
  const B = new Set(simTokens(b));
  if (!A.size || !B.size) return { algorithm: 'token-jaccard@1', score: null, note: 'جانب مامعاهوش كلمات تتقارن، فمفيش درجة معرّفة', identityClaim: false };
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  const union = new Set([...A, ...B]).size;
  return { algorithm: 'token-jaccard@1', score: Number((inter / union).toFixed(4)), shared: inter, union, identityClaim: false };
}

function containment(a, b) {
  const A = new Set(simTokens(a));
  const B = new Set(simTokens(b));
  if (!A.size || !B.size) return { algorithm: 'containment@1', score: null, note: 'جانب مامعاهوش كلمات تتقارن', identityClaim: false };
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return { algorithm: 'containment@1', score: Number((inter / Math.min(A.size, B.size)).toFixed(4)), shared: inter, identityClaim: false };
}

/* term-frequency cosine over the words themselves. No embeddings, no model: the number is
   reproducible from the two strings, which is the point. */
function tfCosine(a, b) {
  const ta = simTokens(a);
  const tb = simTokens(b);
  if (!ta.length || !tb.length) return { algorithm: 'tf-cosine@1', score: null, note: 'جانب مامعاهوش كلمات تتقارن', identityClaim: false };
  const freq = (arr) => arr.reduce((m, w) => (m.set(w, (m.get(w) || 0) + 1), m), new Map());
  const fa = freq(ta);
  const fb = freq(tb);
  let dot = 0;
  for (const [w, n] of fa) if (fb.has(w)) dot += n * fb.get(w);
  const mag = (m) => Math.sqrt([...m.values()].reduce((s, n) => s + n * n, 0));
  const denom = mag(fa) * mag(fb);
  return { algorithm: 'tf-cosine@1', score: denom ? Number((dot / denom).toFixed(4)) : null, identityClaim: false };
}

function similarityReport(a, b) {
  const jac = tokenJaccard(a, b);
  const con = containment(a, b);
  const cos = tfCosine(a, b);
  const scores = [jac.score, con.score, cos.score].filter((x) => typeof x === 'number');
  const best = scores.length ? Math.max(...scores) : null;
  return {
    algorithm: 'similarity@1',
    jaccard: jac,
    containment: con,
    cosine: cos,
    jaroWinkler: similarityJaroWinkler(a, b),
    phonetic: phoneticMatch(a, b),
    best,
    band: best === null ? 'unknown' : best >= 0.8 ? 'صياغة شبه متطابقة' : best >= 0.5 ? 'صياغة متداخلة' : best >= 0.25 ? 'شوية صياغة مشتركة' : 'صياغة مشتركة قليلة',
    identityClaim: false,
    note: 'ده بيقارن الصياغة، مش الهوية. كيانين مختلفين ممكن يوصفوا نفسهم بنفس الكلمات، وكيان واحد ممكن يوصف نفسه بكلمات مختلفة، فدرجة عالية مش دليل إن الاتنين حاجة واحدة، ودرجة واطية مش دليل إنهم مختلفين. الدرجة اللي فوق من الكلمات بس؛ Jaro-Winkler والمفتاح الصوتي معروضين جنبها ومايدخلوش فيها.',
  };
}

/* The only place an identity question may be answered, and only from identity evidence: a
   registry record, an exact legal name, a shared registration number. A similarity score is
   accepted as input only so it can be reported beside the answer, never as the answer. */
function identityGuard(identityEvidence, similarity) {
  const ev = identityEvidence || {};
  const hasRegistry = Boolean(ev.registryMatch && ev.registryMatch.exact);
  const hasSharedId = Boolean(ev.sharedRegistrationNumber || ev.sharedLei);
  const established = hasRegistry || hasSharedId;
  return {
    algorithm: 'identity-guard@1',
    sameEntity: established ? true : null,
    established,
    basis: hasSharedId ? 'رقم تسجيل مشترك' : hasRegistry ? 'اسم مطابق في السجل' : null,
    similarityUsed: typeof (similarity && similarity.best) === 'number' ? similarity.best : null,
    note: established
      ? 'الهوية اتثبتت من ' + (hasSharedId ? 'رقم تسجيل مشترك' : 'سجل مطابق في السجل') + '. وتشابه الصياغة معروض جنبه وماقررش.'
      : 'الهوية مش متثبتة. تشابه صياغة' + (similarity && typeof similarity.best === 'number' ? ' ' + similarity.best : '') + ' مش إجابة على سؤال هل دول نفس الكيان.',
  };
}
/* Jaro-Winkler and the phonetic key already exist in the algorithms part, where resolution uses
   them through nameMatch. They are wired in here as readings of the same comparison, so one
   answer shows every way two names were measured instead of only the word measures. Neither
   reading enters `best`: a character-level score and a consonant skeleton are both weaker
   evidence than the words, and a skeleton is what two different companies share most easily. */
function similarityJaroWinkler(a, b) {
  const score = jaroWinkler(simNormalize(a).replace(/ /g, ''), simNormalize(b).replace(/ /g, ''));
  return {
    algorithm: 'jaro-winkler@1',
    score: Number(score.toFixed(4)),
    identityClaim: false,
    note: 'ده بيقارن ترتيب الحروف، مش الهوية. درجة عالية معناها إن الاسمين بيتكتبوا قريب من بعض، مش إنهم كيان واحد.',
  };
}

function phoneticMatch(a, b) {
  const ka = phoneticKey(a);
  const kb = phoneticKey(b);
  /* two very short skeletons collide by accident (fr is فوري and every other two-letter word
     that folds the same way), so under three letters the full forms have to agree as well —
     the same rule resolution already applies in nameMatch */
  const short = ka.length < 3 || kb.length < 3;
  const fold = (v) => translit(String(v || '')).toLowerCase().replace(/aw/g, 'u').replace(/ay/g, 'i').replace(/[^a-z]/g, '');
  const full = short
    ? jaroWinkler(fold(a), fold(b))
    : 1;
  const same = ka.length > 0 && ka === kb && (!short || full >= 0.8);
  return {
    algorithm: 'phonetic-key@1',
    keyA: ka,
    keyB: kb,
    same,
    fullFormScore: short ? Number(full.toFixed(4)) : null,
    identityClaim: false,
    note: same
      ? 'المفتاح الصوتي للاسمين واحد، فده يرفع درجة المرشح. المفتاح ده مابيثبتش هوية: شركتين مختلفين ممكن يتنطقوا بنفس الشكل، والهوية بتفضل لسجل رسمي.'
      : 'المفتاح الصوتي للاسمين مختلف، فده مش دليل إنهم كيانين مختلفين: الترجمة الصوتية بتختلف من مصدر لمصدر.',
  };
}

/* == similarity:end == */
