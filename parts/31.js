/* == hypotheses:begin ==
   A hypothesis engine that will not run without its counter-hypothesis. Every claim it reports
   is paired with the claim that would be true instead, each side carries the evidence for and
   against it, and the output says which of the two the evidence favours rather than asserting
   that either is true. A hypothesis with no stated falsifier is refused: if nothing could
   count against it, it is not a hypothesis, it is an opinion. */

/* weight of one side: independent supporting origins against independent contradicting ones.
   Copies of one story count once, because they are one story. */
function sideWeight(items) {
  const seen = new Set();
  let weight = 0;
  const used = [];
  for (const it of (items || [])) {
    const key = String((it && (it.origin || it.label || it.url)) || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const w = typeof (it && it.weight) === 'number' ? it.weight : 1;
    weight += w;
    used.push(key);
  }
  return { weight: Number(weight.toFixed(4)), origins: used.length };
}

function buildHypothesis(input) {
  const h = input || {};
  const problems = [];
  if (!h.statement) problems.push('مفيش ادعاء');
  if (!h.falsifier) problems.push('مفيش مُبطِل: مفيش حاجة اتقالت تقدر تتحسب ضده، فمش ممكن يتفحص');
  if (!h.counter) problems.push('مفيش ادعاء مقابل: البديل اللي بيتوزن ضده ناقص');
  if (problems.length) {
    return { algorithm: 'hypothesis@1', refused: true, problems, note: 'الادعاء ده ماتقيّمش: ' + problems.join('; ') };
  }
  const forSide = sideWeight(h.supporting);
  const againstSide = sideWeight(h.contradicting);
  const net = Number((forSide.weight - againstSide.weight).toFixed(4));
  return {
    algorithm: 'hypothesis@1',
    refused: false,
    id: h.id || null,
    statement: h.statement,
    falsifier: h.falsifier,
    counter: h.counter,
    supporting: forSide,
    contradicting: againstSide,
    net,
    verdict: forSide.weight === 0 && againstSide.weight === 0
      ? 'مفيش دليل في أي اتجاه'
      : net > 0 ? 'الأدلة بتدعم ده على ادعائه المقابل'
        : net < 0 ? 'الأدلة بتدعم الادعاء المقابل'
          : 'الأدلة مابتفرقش بين الاتنين',
    note: 'ده الأكتر دعماً من الادعاءين اللي اتفحصوا، مش المُثبت. '
      + (h.untested ? h.untested + ' alternative(s) were not tested and are not excluded.' : 'No alternative beyond the counter-hypothesis was tested.'),
  };
}

/* weigh a claim against its counter-claim in one call, and refuse to produce a winner when the
   evidence cannot separate them */
function compareHypotheses(primary, counter) {
  const a = buildHypothesis({ ...(primary || {}), counter: counter ? (counter.statement || 'counter-hypothesis') : null });
  const b = buildHypothesis({ ...(counter || {}), counter: primary ? (primary.statement || 'primary hypothesis') : null });
  if (a.refused || b.refused) {
    return { algorithm: 'hypothesis-pair@1', refused: true, primary: a, counter: b, note: 'الادعاءين ماتوزنوش: ' + [a, b].filter((x) => x.refused).map((x) => x.problems.join('; ')).join(' | ') };
  }
  const gap = Number((a.net - b.net).toFixed(4));
  return {
    algorithm: 'hypothesis-pair@1',
    refused: false,
    primary: a,
    counter: b,
    gap,
    outcome: Math.abs(gap) < 0.0001 ? 'مش قادر أفرق' : gap > 0 ? 'الادعاء الأساسي أكتر دعماً' : 'الادعاء المقابل أكتر دعماً',
    note: 'الادعاءين معروضين ومعاهم اللي بيأيد كل واحد واللي بيعارضه. التقرير بيقول أنهي واحد الأدلة اللي اتجمعت بتدعمه أكتر، ومش بيقول إن أي واحد فيهم صحيح.',
  };
}
/* == hypotheses:end == */
