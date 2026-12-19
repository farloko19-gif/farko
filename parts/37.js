
/* == domains:begin == */
/* Two labels are the registrable domain in most of the world, and three where the public suffix
   itself has two. The table is partial on purpose and the code says so where it is used: an
   unlisted suffix is read as its last two labels, which is right for most domains and wrong for a
   few, and nothing here is ever turned into a verdict on ownership. */
const TWO_PART_SUFFIX = ['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.eg', 'net.eg', 'org.eg', 'co.ke',
  'co.jp', 'co.za', 'com.au', 'net.au', 'com.br', 'com.sa', 'com.tr', 'co.in', 'com.mx', 'com.ar',
  'co.il', 'com.sg', 'com.hk', 'com.my', 'co.id', 'com.ph', 'com.pk', 'com.ng', 'com.ua', 'co.nz',
  'com.cn', 'com.tw', 'com.co', 'com.pe', 'com.ve', 'com.uy', 'com.ec', 'co.th', 'com.vn', 'com.bd',
  'com.kw', 'com.qa', 'com.om', 'com.bh', 'com.jo', 'com.lb'];

function registrableDomain(host) {
  const h = String(host || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (!h) return null;
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return TWO_PART_SUFFIX.indexOf(last2) !== -1 ? parts.slice(-3).join('.') : last2;
}

/* What the typed domain is to the entity, in the four cases that matter, and the line the page
   prints for each. The two that must never be merged: a domain the company owns but does not
   declare as its home (normal), and a domain that belongs to somebody else (the thing a reader
   needs before paying). When the evidence cannot separate them the answer is "cannot tell", and
   the page says that instead of picking one. */
function domainRelation(typed, declaredHost, finalHost, names, title) {
  if (!typed) return { relation: 'none', line: null };
  const t = registrableDomain(typed);
  const declared = registrableDomain(declaredHost);
  const landed = registrableDomain(finalHost);
  if (landed && landed !== t) {
    return {
      relation: 'redirect',
      landed,
      line: 'الدومين اللي انت كتبته (' + typed + ') بيحوّل لـ ' + landed + '، والتقرير ده بيتكلم عن الدومين اللي انت كتبته وبيقول إنه بيوصّل لهناك. التحويل مش تعارض، بس خلّي في بالك إن اللي هتشوفه هناك.',
    };
  }
  if (!declared || declared === t) return { relation: 'same', line: null };
  const n = tokens(names || '');
  const ti = tokens(title || '');
  const shared = n.filter((w) => w.length > 2 && ti.indexOf(w) !== -1);
  if (shared.length) {
    return {
      relation: 'belongs',
      declared,
      shared,
      line: 'الدومين اللي انت كتبته (' + typed + ') بيسجل اسم الكيان في صفحته، والكيان بيعلن ' + declared + ' كموقعه. الاتنين صح: ده مش دومين حد تاني، وده مش تعارض.',
    };
  }
  if (!title) {
    return {
      relation: 'unknown',
      declared,
      line: 'مش قادرين نقول إن الدومين ده بتاع الكيان ده ولا بتاع حد تاني: الصفحة اللي على الدومين مافيهاش اسم الكيان، ومفيش دليل تاني في التقرير ده. والكيان بيعلن ' + declared + ' كموقعه.',
    };
  }
  return {
    relation: 'other',
    declared,
    line: 'الدومين اللي انت كتبته (' + typed + ') شغال، بس صفحته مابيسجّلش اسم الكيان، والكيان بيعلن ' + declared + ' كموقعه. ده مش تأكيد إن الدومين بتاع حد تاني، بس دي الحاجة اللي لازم تتأكد منها قبل ما تدفع.',
  };
}
/* == domains:end == */
