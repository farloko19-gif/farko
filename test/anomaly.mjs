/* Known-answer tests for the anomaly engines, read out of the shipped part by markers. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('anomaly');
if (!found) { console.error('FAIL: no part carries the anomaly markers'); process.exit(1); }
const api = new Function(found.body + '\nreturn { modifiedZ, classicZ, changePoint, anomalyReport, median, mad };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

check('median of an even count is the middle pair', api.median([1, 2, 3, 4]) === 2.5, api.median([1, 2, 3, 4]));
check('MAD of [1,1,1,9] is 0', api.mad([1, 1, 1, 9]) === 0, api.mad([1, 1, 1, 9]));

/* a clean series has no anomaly */
const clean = api.modifiedZ([10, 11, 9, 10, 11, 10, 9, 10]);
check('a steady series has no outlier', clean.anomalies.length === 0, clean);

/* one spike is caught by the robust reading */
const spike = api.modifiedZ([10, 11, 9, 10, 11, 10, 9, 40]);
check('a spike is caught by the modified z-score', spike.anomalies.length === 1 && spike.anomalies[0].value === 40, spike.anomalies);
check('the modified z-score is stated with its threshold', spike.threshold === 3.5 && /بره ±/.test(spike.note), spike.threshold);

/* the classical reading is the one that can hide a spike, and the report says both */
const classicSpike = api.classicZ([10, 11, 9, 10, 11, 10, 9, 40]);
const rep = api.anomalyReport([10, 11, 9, 10, 11, 10, 9, 40]);
check('both readings are returned together', rep.robust && rep.classic && rep.algorithm === 'anomaly@1', Object.keys(rep));
check('the report says whether the two agree', typeof rep.methodsAgree === 'boolean', rep.methodsAgree);

/* degenerate series refuse to produce a number */
const flat = api.modifiedZ([5, 5, 5, 5]);
check('a flat series produces no outlier and says why', flat.anomalies.length === 0 && /MAD صفر/.test(flat.note), flat.note);
const flatClassic = api.classicZ([5, 5, 5, 5]);
check('a zero-variance series has no z-score', flatClassic.scores.length === 0 && /الانحراف المعياري صفر/.test(flatClassic.note), flatClassic.note);
const tiny = api.modifiedZ([1, 2]);
check('two points cannot describe a spread', tiny.scores.length === 0 && /أقل من 3/.test(tiny.note), tiny.note);

/* change point: a step in the middle is found, and it says it is not a significance test */
const step = api.changePoint([10, 10, 11, 10, 10, 30, 31, 30, 30, 31]);
check('a step is located at the right index', step.index === 5, step.index);
check('the two level means are stated', step.beforeMean === 10.2 && step.afterMean === 30.4, [step.beforeMean, step.afterMean]);
check('no p-value is claimed', /مش اختبار دلالة/.test(step.note) && !/p\s*=/.test(step.note), step.note);
const shortSeries = api.changePoint([1, 2, 3]);
check('too few points gives no change point', shortSeries.index === null && /محتاجة 6/.test(shortSeries.note), shortSeries);

/* a short series says what it cannot carry */
const shortRep = api.anomalyReport([1, 2, 3, 4, 5]);
check('a short series is labelled a description', /سلسلة قصيرة جداً/.test(shortRep.note), shortRep.note);

console.log(failed ? '\nanomaly: ' + failed + ' FAILED' : '\nanomaly: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
