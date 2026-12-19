/* == anomaly:begin ==
   Anomaly detection over a short series. Three readings of the same numbers, each named with
   its algorithm and version, and each refusing to pronounce when the series is too short to
   carry the claim. Nothing here decides that something happened; it says which point is far
   from the others and by how much, and a reader can then go and read the source. */

function median(values) {
  const v = (values || []).filter((x) => Number.isFinite(x)).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function mad(values, med) {
  const m = typeof med === 'number' ? med : median(values);
  if (m === null) return null;
  const dev = (values || []).filter((x) => Number.isFinite(x)).map((x) => Math.abs(x - m));
  return dev.length ? median(dev) : null;
}

/* Iglewicz-Hoaglin modified z-score: median and MAD instead of mean and standard deviation,
   so one large outlier cannot hide itself by inflating the spread it is measured against. */
function modifiedZ(values, opts) {
  const o = opts || {};
  const threshold = typeof o.threshold === 'number' ? o.threshold : 3.5;
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 3) {
    return { algorithm: 'modified-z@1', scores: [], anomalies: [], note: 'أقل من 3 نقط: مش ممكن نوصف التشتت من السلسلة دي، فمفيش درجة z' };
  }
  const med = median(v);
  const m = mad(v, med);
  if (!m) {
    return { algorithm: 'modified-z@1', median: med, mad: 0, scores: [], anomalies: [], note: 'كل نقطة على الوسيط (MAD صفر)، فمفيش نقطة تتسمى شاذة من السلسلة دي' };
  }
  const scores = v.map((x) => ({ value: x, z: Number((0.6745 * (x - med) / m).toFixed(4)) }));
  const anomalies = scores.filter((s) => Math.abs(s.z) > threshold);
  return { algorithm: 'modified-z@1', median: med, mad: m, threshold, scores, anomalies, note: anomalies.length ? anomalies.length + ' نقطة بره ±' + threshold : 'مفيش نقطة بره ±' + threshold };
}

/* classical z-score, kept beside the robust one because they disagree in a useful way: a
   single outlier inflates the standard deviation and hides itself, which the robust version
   does not do. When they disagree the page says so rather than choosing one. */
function classicZ(values, opts) {
  const o = opts || {};
  const threshold = typeof o.threshold === 'number' ? o.threshold : 3;
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 3) return { algorithm: 'z-score@1', scores: [], anomalies: [], note: 'أقل من 3 نقط: مفيش درجة z' };
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const variance = v.reduce((a, b) => a + (b - mean) * (b - mean), 0) / v.length;
  const sd = Math.sqrt(variance);
  if (!sd) return { algorithm: 'z-score@1', mean, sd: 0, scores: [], anomalies: [], note: 'كل النقط بنفس القيمة (الانحراف المعياري صفر)، فمفيش درجة z معرّفة' };
  const scores = v.map((x) => ({ value: x, z: Number(((x - mean) / sd).toFixed(4)) }));
  const anomalies = scores.filter((s) => Math.abs(s.z) > threshold);
  return { algorithm: 'z-score@1', mean: Number(mean.toFixed(4)), sd: Number(sd.toFixed(4)), threshold, scores, anomalies, note: anomalies.length ? anomalies.length + ' نقطة بره ±' + threshold : 'مفيش نقطة بره ±' + threshold };
}

/* single change point: the split that leaves the least squared error inside the two halves.
   Exact for short series, and stated as a description of where the level moves, not as a
   significance test: no distribution is assumed, so no p-value is invented. */
function changePoint(values, opts) {
  const o = opts || {};
  const minSeg = typeof o.minSegment === 'number' ? o.minSegment : 3;
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < minSeg * 2) {
    return { algorithm: 'changepoint-sse@1', index: null, note: 'نقطة التغيّر محتاجة ' + (minSeg * 2) + ' نقطة، و' + minSeg + ' على كل جنب؛ والسلسلة دي فيها ' + v.length + '، فمفيش حاجة بتتعرض' };
  }
  const sse = (arr) => {
    if (!arr.length) return 0;
    const m = arr.reduce((a, b) => a + b, 0) / arr.length;
    return arr.reduce((a, b) => a + (b - m) * (b - m), 0);
  };
  let best = null;
  for (let i = minSeg; i <= v.length - minSeg; i++) {
    const left = v.slice(0, i);
    const right = v.slice(i);
    const total = sse(left) + sse(right);
    if (!best || total < best.sse) best = { index: i, sse: total, left, right };
  }
  const meanOf = (arr) => Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(4));
  const before = meanOf(best.left);
  const after = meanOf(best.right);
  const pooled = Math.sqrt((sse(best.left) + sse(best.right)) / Math.max(1, v.length - 2));
  return {
    algorithm: 'changepoint-sse@1',
    index: best.index,
    beforeMean: before,
    afterMean: after,
    difference: Number((after - before).toFixed(4)),
    effectSize: pooled ? Number(((after - before) / pooled).toFixed(4)) : null,
    note: 'المستوى بيتغيّر بعد النقطة ' + best.index + ' من ' + before + ' لـ ' + after
      + '. ده المكان اللي النصين فيه أفضل تطابق، مش اختبار دلالة: ومفيش p-value بيتقال.',
  };
}

/* one call, three readings, and a plain statement of what the series can and cannot carry */
function anomalyReport(values, opts) {
  const v = (values || []).filter((x) => Number.isFinite(x));
  const robust = modifiedZ(v, opts);
  const classic = classicZ(v, opts);
  const change = changePoint(v, opts);
  const robustSet = new Set(robust.anomalies.map((a) => a.value));
  const classicSet = new Set(classic.anomalies.map((a) => a.value));
  const agree = [...robustSet].every((x) => classicSet.has(x)) && [...classicSet].every((x) => robustSet.has(x));
  return {
    algorithm: 'anomaly@1',
    points: v.length,
    robust,
    classic,
    change,
    methodsAgree: agree,
    note: v.length < 8
      ? 'مع ' + v.length + ' نقطة، دي أوصاف لسلسلة قصيرة جداً، مش دليل على نمط'
      : 'درجتي z بيتعرضوا مع بعض لأن قيمة شاذة واحدة بتضخم الانحراف المعياري وممكن تخبي نفسها عن الكلاسيكية' + (agree ? '' : '؛ وهنا مش بيأشروا على نفس النقط، وعشان كده الاتنين معروضين'),
  };
}
/* Benford's law is a test on a population of numbers, not on a handful. Below the floor this
   returns a refusal that says how many figures it had, because a distribution computed from six
   values looks like an analysis and is not one. The floor is 30 first digits: under that, one
   number moves the leading-digit share by more than three points, which is wider than the gap
   the test is meant to detect. */
function benford(values, opts) {
  const minN = (opts && Number(opts.minN)) || 30;
  const xs = (values || [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && Math.abs(v) >= 1);
  if (xs.length < minN) {
    return {
      algorithm: 'benford@1',
      status: 'not-enough-figures',
      n: xs.length,
      minN,
      digits: [],
      mad: null,
      note: 'الأرقام اللي التقرير جمعها ' + xs.length + ' رقم، والاختبار ده محتاج ' + minN + ' على الأقل. الرقم اللي بيتحسب من شوية أرقام بيبان كإنه تحليل وهو مش تحليل، فمفيش رقم معروض هنا.',
    };
  }
  const firstDigit = (v) => {
    const s = String(Math.abs(v)).replace(/[^0-9]/g, '').replace(/^0+/, '');
    return s ? Number(s[0]) : null;
  };
  const counts = new Array(10).fill(0);
  let n = 0;
  for (const v of xs) {
    const d = firstDigit(v);
    if (!d) continue;
    counts[d] += 1;
    n += 1;
  }
  const expected = (d) => Math.log10(1 + 1 / d);
  const digits = [];
  let mad = 0;
  for (let d = 1; d <= 9; d += 1) {
    const observed = n ? counts[d] / n : 0;
    const exp = expected(d);
    digits.push({ digit: d, observed: Number(observed.toFixed(4)), expected: Number(exp.toFixed(4)), count: counts[d] });
    mad += Math.abs(observed - exp);
  }
  mad /= 9;
  return {
    algorithm: 'benford@1',
    status: 'computed',
    n,
    minN,
    digits,
    mad: Number(mad.toFixed(4)),
    /* the usual reading of mean absolute deviation for nine digits: below 0.006 is close,
       below 0.012 is acceptable, above that is worth a second look — and never a verdict on
       its own, since a company with real accounting can still deviate for real reasons */
    band: mad < 0.006 ? 'قريب من التوزيع المتوقع' : mad < 0.012 ? 'ابتعاد مقبول' : 'ابتعاد محتاج نظرة تانية',
    identityClaim: false,
    note: 'ده اختبار على توزيع أول رقم في ' + n + ' رقم، ومابيقولش إن الأرقام غلط ولا إن حد غش. ابتعاد التوزيع ليه أسباب حقيقية كتير، ومفيش حكم هنا.',
  };
}
/* == anomaly:end == */
