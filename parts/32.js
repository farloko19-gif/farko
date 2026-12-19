/* == infogain:begin ==
   Which question is worth asking next, measured in bits. It works from the hypotheses the
   report already holds and their stated weights: the gain of a question is how much of the
   uncertainty about those hypotheses it would remove on average. If the weights are wrong the
   ranking is wrong, and the output says so rather than implying the number is a fact about the
   world. */

function entropyBits(probs) {
  const ps = (probs || []).filter((p) => typeof p === 'number' && p > 0);
  const total = ps.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  let h = 0;
  for (const p of ps) {
    const q = p / total;
    h -= q * Math.log2(q);
  }
  return Number(h.toFixed(6));
}

function normalize(probs) {
  const ps = (probs || []).map((p) => (typeof p === 'number' && p > 0 ? p : 0));
  const total = ps.reduce((a, b) => a + b, 0);
  if (!total) return { probs: ps, normalized: false };
  return { probs: ps.map((p) => p / total), normalized: true };
}

/* a question is a set of outcomes, and for each outcome the probability of seeing it under
   each hypothesis. Expected gain = the uncertainty before, minus the uncertainty left after,
   averaged over the outcomes. */
function informationGain(hypotheses, question) {
  const h = (hypotheses || []).map((x) => (typeof x === 'number' ? x : x && x.weight));
  const n = normalize(h);
  if (!n.normalized || n.probs.length < 2) {
    return { algorithm: 'information-gain@1', gain: null, note: 'fewer than two hypotheses with weight, so there is no uncertainty to reduce and no gain is shown' };
  }
  const before = entropyBits(n.probs);
  const outcomes = (question && question.outcomes) || [];
  if (!outcomes.length) {
    return { algorithm: 'information-gain@1', before, gain: null, note: 'the question has no stated outcomes, so no gain can be computed' };
  }
  let after = 0;
  const parts = [];
  for (const o of outcomes) {
    const lik = (o.likelihood || []).map((x) => (typeof x === 'number' && x > 0 ? x : 0));
    if (lik.length !== n.probs.length) {
      return { algorithm: 'information-gain@1', before, gain: null, note: 'an outcome does not state a likelihood for every hypothesis, so the gain is not computed' };
    }
    const joint = lik.map((l, i) => l * n.probs[i]);
    const pOutcome = joint.reduce((a, b) => a + b, 0);
    if (!pOutcome) continue;
    const posterior = joint.map((j) => j / pOutcome);
    const hAfter = entropyBits(posterior);
    after += pOutcome * hAfter;
    parts.push({ outcome: o.id || null, p: Number(pOutcome.toFixed(6)), entropyAfter: hAfter });
  }
  const gain = Number(Math.max(0, before - after).toFixed(6));
  return {
    algorithm: 'information-gain@1',
    before,
    after: Number(after.toFixed(6)),
    gain,
    outcomes: parts,
    note: 'this is the expected reduction in uncertainty about the hypotheses as weighted here, in bits. it is not a statement about how informative the answer would be in the world: if the weights are wrong, the ranking is wrong.',
  };
}

/* What each item added, in order. An item that restates what the report already had gains
   nothing, and it is listed with that verdict rather than dropped: the redundancy is a finding
   about the sources, and hiding it would make four copies of one story look like four
   independent confirmations. */
function sequentialGain(items) {
  let pHyp = 0.5;
  const rows = [];
  let total = 0;
  for (const it of (items || [])) {
    const support = typeof it.support === 'number' ? Math.min(0.99, Math.max(0.01, it.support)) : null;
    if (support === null) {
      rows.push({ origin: it.origin || null, support: null, gain: null, verdict: 'no support value, so nothing is added by it' });
      continue;
    }
    const before = entropyBits([pHyp, 1 - pHyp]);
    /* the item's support is its likelihood for the claim against its likelihood for the
       counter-claim: an item that supports the claim as strongly as it supports the
       alternative (0.5) changes nothing */
    const jointTrue = support * pHyp;
    const jointFalse = (1 - support) * (1 - pHyp);
    const denom = jointTrue + jointFalse;
    const posterior = denom ? jointTrue / denom : pHyp;
    const after = entropyBits([posterior, 1 - posterior]);
    /* the gain can be negative: an item can push against what the report already held, and
       that is a different fact from an item that changed nothing. both are shown, neither is
       clamped to zero. */
    const gain = Number((before - after).toFixed(6));
    total += gain;
    rows.push({
      origin: it.origin || null,
      support,
      before: Number(before.toFixed(6)),
      after: Number(after.toFixed(6)),
      gain,
      verdict: gain === 0
        ? 'added nothing: it restates what the report already had'
        : gain > 0
          ? 'قال للتقرير حاجة ماكانتش عنده: ' + gain.toFixed(4) + ' بت'
          : 'اتحسب ضد اللي التقرير كان عنده: ' + Math.abs(gain).toFixed(4) + ' بت',
    });
    pHyp = posterior;
  }
  const zero = rows.filter((r) => r.gain === 0).length;
  const against = rows.filter((r) => typeof r.gain === 'number' && r.gain < 0).length;
  return {
    algorithm: 'information-gain@1',
    rows,
    totalGain: Number(total.toFixed(6)),
    addedNothing: zero,
    countedAgainst: against,
    finalProbability: Number(pHyp.toFixed(6)),
    note: rows.length
      ? rows.length + ' item(s) weighed in order; ' + zero + ' added nothing and ' + against + ' counted against what was already held. both are shown rather than left out.'
      : 'مفيش عناصر تتوزن، فمفيش فايدة بتتعرض',
  };
}

function nextBestQuestion(hypotheses, questions) {
  const scored = (questions || []).map((q) => ({ question: q, ...informationGain(hypotheses, q) }));
  const usable = scored.filter((s) => typeof s.gain === 'number' && s.gain > 0).sort((a, b) => b.gain - a.gain);
  const noGain = scored.filter((s) => typeof s.gain === 'number' && s.gain === 0).map((s) => ({ id: s.question.id || null, label: s.question.label || null, gain: 0 }));
  if (!usable.length) {
    return {
      algorithm: 'next-question@1',
      best: null,
      scored,
      noGain,
      note: scored.length
        ? 'no question offered would reduce the uncertainty about these hypotheses, so none is recommended'
        : 'no question was offered, so none is recommended',
    };
  }
  return {
    algorithm: 'next-question@1',
    best: { id: usable[0].question.id || null, label: usable[0].question.label || null, gain: usable[0].gain },
    scored: usable,
    noGain,
    note: 'the question recommended is the one with the largest expected reduction in uncertainty, ' + usable[0].gain + ' بت, among the questions offered. questions not offered were not considered.',
  };
}
/* == infogain:end == */
