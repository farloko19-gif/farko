/* == temporal:begin ==
   Time reasoning that stops at time. It orders dated events, measures the gaps between them,
   and says when two things happened close together. It never says one caused the other: a
   coincidence is reported as a coincidence, with the window that made it one, and the page
   carries that sentence wherever a pair is shown. */

function parseDay(v) {
  const s = String(v || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) ? t : null;
}

/* order, with day granularity. Two events on the same day are not ordered against each other:
   the data does not say which came first, so the answer is "same day", not a guess. */
function temporalOrder(events) {
  const dated = [];
  const undated = [];
  for (const e of (events || [])) {
    const t = parseDay(e && e.date);
    if (t === null) undated.push(e);
    else dated.push({ ...e, _t: t });
  }
  dated.sort((a, b) => a._t - b._t);
  const relations = [];
  for (let i = 1; i < dated.length; i++) {
    const prev = dated[i - 1];
    const cur = dated[i];
    const gapDays = Math.round((cur._t - prev._t) / 86400000);
    relations.push({
      earlier: prev.label || prev.date,
      later: cur.label || cur.date,
      relation: gapDays === 0 ? 'same-day' : 'before',
      gapDays,
      note: gapDays === 0
        ? 'نفس اليوم: البيانات مابتقولش مين جه الأول، فمفيش واحد بيتعرض على إنه الأول'
        : gapDays + ' يوم بينهم',
    });
  }
  return {
    algorithm: 'temporal-order@1',
    dated: dated.map((e) => ({ label: e.label || null, date: String(e.date).slice(0, 10) })),
    undated: undated.map((e) => ({ label: (e && e.label) || null })),
    undatedCount: undated.length,
    relations,
    note: dated.length === 0
      ? 'مفيش حدث معاه تاريخ مقروء، فمفيش حاجة اترتبت ومفيش فجوة اتقاست'
      : dated.length + ' حدث بتاريخ؛ ' + undated.length + ' بلا تاريخ مقروء اتشالوا من الترتيب بدل ما يتحطوا بتخمين',
  };
}

/* proximity, with the window stated and the causal claim explicitly refused */
function coincidence(events, opts) {
  const o = opts || {};
  const windowDays = typeof o.windowDays === 'number' ? o.windowDays : 30;
  const dated = (events || [])
    .map((e) => ({ label: (e && e.label) || null, date: String((e && e.date) || '').slice(0, 10), _t: parseDay(e && e.date) }))
    .filter((e) => e._t !== null)
    .sort((a, b) => a._t - b._t);
  const pairs = [];
  for (let i = 0; i < dated.length; i++) {
    for (let j = i + 1; j < dated.length; j++) {
      const gap = Math.round((dated[j]._t - dated[i]._t) / 86400000);
      if (gap <= windowDays) {
        pairs.push({ first: dated[i].label || dated[i].date, second: dated[j].label || dated[j].date, gapDays: gap, sameDay: gap === 0 });
      }
    }
  }
  return {
    algorithm: 'temporal-proximity@1',
    windowDays,
    pairs,
    note: pairs.length
      ? pairs.length + ' زوج جوه ' + windowDays + ' يوم من بعض. القرب في الوقت مش دليل إن واحد سبب التاني، ومفيش سبب بيتقال هنا.'
      : 'مفيش حدثين بتاريخ جوه ' + windowDays + ' يوم من بعض',
    causalClaim: false,
  };
}

/* one call: the order, the gaps, the close pairs, and what the data cannot carry */
function temporalReport(events, opts) {
  const order = temporalOrder(events);
  const near = coincidence(events, opts);
  const spanDays = (() => {
    const t = (events || []).map((e) => parseDay(e && e.date)).filter((x) => x !== null).sort((a, b) => a - b);
    return t.length >= 2 ? Math.round((t[t.length - 1] - t[0]) / 86400000) : null;
  })();
  return {
    algorithm: 'temporal@1',
    order,
    proximity: near,
    spanDays,
    note: order.dated.length === 0
      ? 'مفيش حاجة هنا تترتب زمنياً، فمفيش خط زمني بيترسم'
      : 'الخط الزمني بيرتب اللي معاه تاريخ وبيقيس الفجوات بين الأحداث دي. مابيقولش إيه سبب إيه: التسلسل تسلسل.',
  };
}
/* == temporal:end == */
