/* == lab:begin ==
   The algorithm registry and a benchmark that runs each engine on a fixed input. The page
   prints, for every algorithm: its id and version, what it computes, what it needs, and where
   its known-answer tests live. The timings are measured on the machine serving the request and
   say so; they are not a claim about how fast anything is for a reader. */

const ALGORITHM_REGISTRY = [
  { id: 'entity@1', computes: 'سجل كيان ومعاه مصدره', needs: 'اسم ونوع ومصدر وتاريخ قراءة', test: 'test/computational-layer.mjs' },
  { id: 'evidence@1', computes: 'عنصر منشور واحد بمصدره واستقلاليته', needs: 'ادعاء ومصدر أصلي ورابط وتاريخ', test: 'test/computational-layer.mjs' },
  { id: 'relationship@1', computes: 'رابط بين سجلين', needs: 'الطرفين ومصدر', test: 'test/computational-layer.mjs' },
  { id: 'hypothesis@1', computes: 'ادعاء ومعاه اللي يبطله والادعاء المقابل', needs: 'ادعاء ومُبطِل مذكور', test: 'test/hypotheses.mjs' },
  { id: 'pagerank@1', computes: 'الأهمية النسبية في رسم التحقق', needs: 'عقد ووصلات', test: 'test/computational-layer.mjs' },
  { id: 'brandes-betweenness@1', computes: 'كام مرة العقدة بتقع على أقصر مسار بين غيرها', needs: 'رسم غير موجّه', test: 'test/computational-layer.mjs' },
  { id: 'louvain@1', computes: 'مجتمعات حسب معامل التقسيم، حركة محلية مستوى واحد', needs: 'رسم غير موجّه', test: 'test/computational-layer.mjs' },
  { id: 'components@1', computes: 'الرسم متقطع لكام جزء', needs: 'رسم غير موجّه', test: 'test/computational-layer.mjs' },
  { id: 'bfs-shortest-path@1', computes: 'المسار بين عقدتين وطوله', needs: 'معرّفين لعقدتين', test: 'test/computational-layer.mjs' },
  { id: 'fellegi-sunter@1', computes: 'احتمال إن سجلين لنفس الكيان، خانة خانة', needs: 'm وu لكل خانة، واحتمال مبدئي', test: 'test/resolution-layer.mjs' },
  { id: 'candidate-ranking@1', computes: 'هل مرشح واحد متقدم بالدرجة اللي تخليه يتحدد', needs: 'مرشحين متقيّمين وهامش', test: 'test/resolution-layer.mjs' },
  { id: 'evidence-score@1', computes: 'الدعم من العناصر اللي اتجمعت', needs: 'مجموعات قصة بمصدر أصلي وتاريخ', test: 'test/evidence-scoring.mjs' },
  { id: 'modified-z@1', computes: 'القيم الشاذة من الوسيط وMAD', needs: 'سلسلة 3 نقط على الأقل', test: 'test/anomaly.mjs' },
  { id: 'z-score@1', computes: 'القيم الشاذة من المتوسط والانحراف المعياري', needs: 'سلسلة 3 نقط على الأقل', test: 'test/anomaly.mjs' },
  { id: 'changepoint-sse@1', computes: 'فين مستوى السلسلة بيتغيّر', needs: '6 نقط على الأقل، 3 على كل جنب', test: 'test/anomaly.mjs' },
  { id: 'temporal-order@1', computes: 'ترتيب الأحداث اللي معاها تاريخ والفجوات بينها', needs: 'تواريخ', test: 'test/temporal.mjs' },
  { id: 'temporal-proximity@1', computes: 'أنهي أحداث جوه فترة معينة، ومن غير أي كلام عن السبب', needs: 'تواريخ وفترة', test: 'test/temporal.mjs' },
  { id: 'similarity@1', computes: 'قد إيه نصين متشابهين، على الكلمات بس', needs: 'نصين', test: 'test/similarity.mjs' },
  { id: 'jaro-winkler@1', computes: 'تشابه ترتيب الحروف بين نصين، مع مكافأة على البداية المشتركة', needs: 'نصين', test: 'test/matching.mjs' },
  { id: 'phonetic-key@1', computes: 'المفتاح الصوتي اللي الاسم العربي والترجمة اللاتينية بيتجمعوا عليه، ومايثبتش هوية', needs: 'اسم عربي أو مكتوب بحروف لاتينية', test: 'test/matching.mjs' },
  { id: 'benford@1', computes: 'توزيع أول رقم في مجموعة أرقام مقابل توزيع بنفورد، أو رفض صريح لو الأرقام قليلة', needs: '30 رقم على الأقل', test: 'test/matching.mjs' },
  { id: 'identity-guard@1', computes: 'هل الهوية متثبتة، من دليل السجل بس', needs: 'مطابقة في السجل أو معرّف مشترك', test: 'test/similarity.mjs' },
  { id: 'hypothesis-pair@1', computes: 'أنهي ادعاء الأدلة بتدعمه، أو إنها مش قادرة تفرق', needs: 'ادعاءين ومعاهم مُبطِل', test: 'test/hypotheses.mjs' },
  { id: 'information-gain@1', computes: 'قد إيه عنصر أو سؤال غيّر اللي التقرير كان عارفه', needs: 'أوزان ادعاءات أو دعم عناصر', test: 'test/infogain.mjs' },
];

/* A clock, not a stopwatch. performance.now() in the Workers runtime counts whole milliseconds:
   one call reads the same number it read a moment ago, so a single timing divided by a thousand
   printed "1 µS" for every engine. Each engine is therefore run in a loop, and the total is
   divided by the number of runs, with that count printed beside the result.

   The loop has to be bounded by what it COSTS, not only by what it measures. The first version
   grew until its total cleared the clock and nothing else, and on the live build that ran past
   the Workers CPU limit: /api/lab returned 503 with error 1102 on three consecutive attempts.
   Bounding the measurement while leaving the cost of measuring unbounded is the same mistake in
   the other dimension. There are now three ceilings, whichever comes first: 128 runs for one
   engine, 600 runs for the whole page, and 20 ms of clock for the whole page. When a ceiling is
   reached before the clock is cleared the page prints "under <clock>" and says the loop was
   capped: a modest number with a stated method, not a precise number that 503s. */
const LAB_TARGET_MS = 1;
const LAB_MAX_ITERATIONS = 128;
const LAB_MAX_PAGE_ITERATIONS = 600;
const LAB_MAX_PAGE_MS = 20;
let LAB_CLOCK_MS = null;

/* the smallest step this runtime's clock can show, measured once per isolate by watching for
   the first time now() moves at all, and capped so the probe itself cannot spin */
function labClockResolution() {
  if (LAB_CLOCK_MS !== null) return LAB_CLOCK_MS;
  let r = 1;
  try {
    if (typeof performance !== 'undefined' && performance.now) {
      let prev = performance.now();
      for (let i = 0; i < 5000; i++) {
        const cur = performance.now();
        if (cur > prev) { r = Number((cur - prev).toFixed(6)); break; }
      }
    }
  } catch (e) { r = 1; }
  LAB_CLOCK_MS = r > 0 ? r : 1;
  return LAB_CLOCK_MS;
}

/* one engine, inside the page's budget. `budget` is shared by every benchmark in the run, so six
   engines cannot add up past the page ceiling. */
function labTimed(label, fn, budget) {
  const now = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
  const b = budget || { start: now(), iterations: 0, capped: false };
  const clock = labClockResolution();
  let error = null;
  /* one warm-up pass so the first round is not the JIT compiling the function */
  try { fn(); } catch (e) { error = String(e && e.message ? e.message : e); }
  if (error) {
    return { label, iterations: 0, totalMs: 0, us: null, ms: null, clockResolutionMs: clock, underClockResolution: false, capped: false, error };
  }
  let iterations = 1;
  let done = 0;
  let totalMs = 0;
  let capped = false;
  for (let round = 0; round < 12; round++) {
    /* every engine gets one measured round even when the page budget is gone: one run is a
       fraction of a millisecond, and a row that says "under the clock, capped" is worth more
       than a row that says nothing ran */
    if (round > 0 && now() - b.start >= LAB_MAX_PAGE_MS) { capped = true; break; }
    if (round > 0 && b.iterations >= LAB_MAX_PAGE_ITERATIONS) { capped = true; break; }
    done = 0;
    const t0 = now();
    for (let i = 0; i < iterations; i++) {
      try { fn(); done += 1; } catch (e) { error = String(e && e.message ? e.message : e); break; }
    }
    totalMs = now() - t0;
    b.iterations += done;
    if (error) break;
    /* the total cleared one tick of this clock: that is all the precision it has */
    if (totalMs >= LAB_TARGET_MS) break;
    if (iterations >= LAB_MAX_ITERATIONS) { capped = true; break; }
    /* double, so a cheap engine reaches a measurable total in a few rounds and an expensive one
       stops after its first */
    iterations = Math.min(LAB_MAX_ITERATIONS, iterations * 2);
  }
  const perRunMs = !error && done > 0 && totalMs > 0 ? totalMs / done : null;
  const us = perRunMs == null ? null : Number((perRunMs * 1000).toFixed(perRunMs * 1000 < 10 ? 2 : 1));
  return {
    label,
    /* the count travels with the number: a reader can divide the total by it and check */
    iterations: done,
    totalMs: Number(totalMs.toFixed(3)),
    us,
    ms: us == null ? null : Number((us / 1000).toFixed(4)),
    clockResolutionMs: clock,
    underClockResolution: perRunMs == null && !error,
    /* the loop hit a ceiling before the clock moved: the page says so rather than implying the
       number is the engine's floor */
    capped: Boolean(capped),
    error,
  };
}

function labRun() {
  const nodes = Array.from({ length: 40 }, (_, i) => 'n' + i);
  const edges = [];
  for (let i = 0; i < 39; i++) edges.push({ from: 'n' + i, to: 'n' + (i + 1) });
  for (let i = 0; i < 20; i++) edges.push({ from: 'n' + i, to: 'n' + ((i * 7) % 40) });
  const series = [10, 11, 9, 10, 11, 10, 9, 40, 10, 11];
  /* one budget for the whole page, so six engines cannot add up past the CPU ceiling */
  const budget = { start: (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(), iterations: 0, capped: false };
  const benchmarks = [
    labTimed('pagerank@1 على 40 عقدة', () => { const g = buildAdjacency(nodes, edges); return { top: Object.keys(pageRank(g).values || {}).slice(0, 3) }; }, budget),
    labTimed('brandes-betweenness@1 على 40 عقدة', () => { const g = buildAdjacency(nodes, edges); return { nodes: Object.keys(betweennessCentrality(g).values || {}).length }; }, budget),
    labTimed('louvain@1 على 40 عقدة', () => { const g = buildAdjacency(nodes, edges); return { communities: Object.keys(louvain(g).communities || {}).length }; }, budget),
    labTimed('modified-z@1 على 10 نقط', () => ({ anomalies: modifiedZ(series).anomalies.length }), budget),
    labTimed('evidence-score@1 على 8 مجموعات', () => ({ support: scoreEvidence(Array.from({ length: 8 }, (_, i) => ({ origin: 'o' + i, originDate: '2026-12-01', count: 1 })), { today: '2026-12-19' }).claimSupport }), budget),
    labTimed('information-gain@1 على 8 عناصر', () => ({ total: sequentialGain(Array.from({ length: 8 }, (_, i) => ({ origin: 'o' + i, support: 0.6 }))).totalGain }), budget),
  ];
  return {
    registry: ALGORITHM_REGISTRY,
    benchmarks,
    unit: 'us',
    budget: {
      maxIterationsPerEngine: LAB_MAX_ITERATIONS,
      maxIterationsPerPage: LAB_MAX_PAGE_ITERATIONS,
      maxPageMs: LAB_MAX_PAGE_MS,
      usedIterations: budget.iterations,
      /* what the whole page spent on measuring, by the same clock the numbers came from */
      usedMs: Number((((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - budget.start).toFixed(3)),
      capped: benchmarks.some((x) => x.capped),
      note: 'الحلقة محدودة بتكلفتها وباللي بتقيسه: 128 تشغيل للمحرك الواحد، و600 للصفحة، و20 مللي ثانية من الساعة للصفحة، أيهم يجي الأول. ولما يوصل سقف قبل ما الساعة تتحرك، الصف بيقول إن الحلقة اتقفلت والنتيجة بتتكتب على إنها تحت الساعة.',
    },
    clock: {
      resolutionMs: labClockResolution(),
      note: 'نداء واحد لساعة التشغيل ده مش بيقيس جزء من دقتها (في Workers، performance.now() بيعد بالمللي ثانية الصحيحة)، فكل محرك بيتشغل في حلقة والمجموع بيتقسم على عدد التشغيلات اللي جنبه. والدقة اللي فوق دي اللي الطلب ده قاسها، مش افتراض.',
    },
    note: 'كل رقم هو متوسط التشغيلات المكتوبة جنبه، على مدخل ثابت واحد، على الجهاز اللي خدم الطلب ده، وبيغطي الحساب بس. الحلقة بتقف لما مجموعها يعدي نقلة واحدة من الساعة، أو عند سقفها، أيهم الأول؛ ولما يكون السقف، الصف بيقول كده وبيعرض النتيجة على إنها تحت الساعة بدل ما يطبع حد أدنى. دي مش وعد بالسرعة للقارئ، والرقم الأصغر مش إجابة أحسن.',
    limits: [
      'مفيش حاجة بتتحفظ: كل رقم في أي صفحة بيتحسب للطلب ده وبيختفي لما الرد يتبعت',
      'مفيش مصدر مدفوع بيتستخدم: أي مصدر محتاج مفتاح بيتسمى وبيتعلم، وعمره ما بيتعرض فاضي',
      'الأوزان في تحديد الهوية وحساب الأدلة افتراضات معلنة، وبتتعرض جنب الأرقام اللي بتنتجها',
      'louvain@1 حركة محلية مستوى واحد، مش الخوارزمية الكاملة متعددة المستويات',
      'التشابه بيتحسب على الكلمات بس: مفيش تضمينات ومفيش نموذج',
    ],
  };
}
/* == lab:end == */
