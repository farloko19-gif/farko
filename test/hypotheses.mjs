/* Known-answer tests for the hypothesis engine, read out of the shipped part by markers. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('hypotheses');
if (!found) { console.error('FAIL: no part carries the hypotheses markers'); process.exit(1); }
const api = new Function(found.body + '\nreturn { buildHypothesis, compareHypotheses, sideWeight };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* a hypothesis with nothing that could count against it is refused */
const noFalsifier = api.buildHypothesis({ statement: 'this is the right company', supporting: [{ origin: 'reuters' }] });
check('a hypothesis with no falsifier is refused', noFalsifier.refused === true && /مفيش مُبطِل/.test(noFalsifier.problems.join(' ')), noFalsifier.problems);

const noCounter = api.buildHypothesis({ statement: 'x', falsifier: 'y', supporting: [{ origin: 'a' }] });
check('a hypothesis with no counter-hypothesis is refused', noCounter.refused === true && /ادعاء مقابل/.test(noCounter.problems.join(' ')), noCounter.problems);

/* copies of one origin do not add weight */
const dup = api.sideWeight([{ origin: 'reuters' }, { origin: 'Reuters' }, { origin: 'ahram' }]);
check('two copies of one origin count once', dup.origins === 2 && dup.weight === 2, dup);

/* the pair is weighed and the winner is stated as better supported, not true */
const pair = api.compareHypotheses(
  { statement: 'the record is the company asked for', falsifier: 'the registry shows a different legal name', supporting: [{ origin: 'gleif' }, { origin: 'reuters' }], contradicting: [] },
  { statement: 'the record is a namesake', falsifier: 'سجل مطابق في السجل الرسمي بالاسم ده', supporting: [{ origin: 'map' }], contradicting: [{ origin: 'gleif' }] },
);
check('the pair is evaluated', pair.refused === false, pair);
check('the better-supported side is named', pair.outcome === 'الادعاء الأساسي أكتر دعماً', pair.outcome);
check('neither claim is called true', /ومش بيقول إن أي واحد فيهم صحيح/.test(pair.note), pair.note);

/* equal evidence cannot separate them */
const tie = api.compareHypotheses(
  { statement: 'a', falsifier: 'f', supporting: [{ origin: 'x' }] },
  { statement: 'b', falsifier: 'f', supporting: [{ origin: 'y' }] },
);
check('a tie is reported as a tie', tie.outcome === 'مش قادر أفرق', tie.outcome);

/* no evidence at all is a gap, not a winner */
const empty = api.buildHypothesis({ statement: 'a', falsifier: 'f', counter: 'b', supporting: [], contradicting: [] });
check('no evidence is stated as no evidence', empty.verdict === 'مفيش دليل في أي اتجاه', empty.verdict);

/* the counter-hypothesis is required in the pair as well */
const broken = api.compareHypotheses({ statement: 'a', supporting: [] }, { statement: 'b', falsifier: 'f', supporting: [] });
check('a broken pair is refused as a pair', broken.refused === true && /مُبطِل/.test(JSON.stringify(broken.note)), broken.note);

console.log(failed ? '\nhypotheses: ' + failed + ' FAILED' : '\nhypotheses: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
