/* Known-answer tests for the information-gain engine, read out of the shipped part by markers. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('infogain');
if (!found) { console.error('FAIL: no part carries the infogain markers'); process.exit(1); }
const api = new Function(found.body + '\nreturn { entropyBits, informationGain, nextBestQuestion, sequentialGain };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

check('a fair coin is one bit', api.entropyBits([0.5, 0.5]) === 1, api.entropyBits([0.5, 0.5]));
check('certainty is zero bits', api.entropyBits([1]) === 0, api.entropyBits([1]));
check('four equal outcomes are two bits', api.entropyBits([0.25, 0.25, 0.25, 0.25]) === 2, api.entropyBits([0.25, 0.25, 0.25, 0.25]));

const hyps = [{ weight: 0.5 }, { weight: 0.5 }];

/* a question whose answer is the same under both hypotheses gains nothing */
const useless = api.informationGain(hyps, { id: 'q1', outcomes: [{ id: 'yes', likelihood: [0.5, 0.5] }, { id: 'no', likelihood: [0.5, 0.5] }] });
check('a question independent of the hypotheses gains 0', useless.gain === 0, useless.gain);

/* a question that settles it gains the whole entropy */
const perfect = api.informationGain(hyps, { id: 'q2', outcomes: [{ id: 'yes', likelihood: [1, 0] }, { id: 'no', likelihood: [0, 1] }] });
check('a question that settles the matter gains one bit', perfect.gain === 1, perfect.gain);

/* a partly informative question sits between */
const partial = api.informationGain(hyps, { id: 'q3', outcomes: [{ id: 'yes', likelihood: [0.8, 0.2] }, { id: 'no', likelihood: [0.2, 0.8] }] });
check('a partly informative question gains less than certainty', partial.gain > 0 && partial.gain < 1, partial.gain);

/* ranking picks the largest gain, and says what was and was not considered */
const best = api.nextBestQuestion(hyps, [
  { id: 'q1', label: 'same answer either way', outcomes: [{ likelihood: [0.5, 0.5] }, { likelihood: [0.5, 0.5] }] },
  { id: 'q3', label: 'partly informative', outcomes: [{ likelihood: [0.8, 0.2] }, { likelihood: [0.2, 0.8] }] },
  { id: 'q2', label: 'settles it', outcomes: [{ likelihood: [1, 0] }, { likelihood: [0, 1] }] },
]);
check('the largest gain is recommended', best.best.id === 'q2', best.best);
check('the note says only offered questions were considered', /not considered/.test(best.note), best.note);

/* refusals */
const one = api.informationGain([{ weight: 1 }], { outcomes: [{ likelihood: [1] }] });
check('one hypothesis has no uncertainty to reduce', one.gain === null && /fewer than two/.test(one.note), one.note);
const missingLik = api.informationGain(hyps, { outcomes: [{ likelihood: [1] }] });
check('a missing likelihood is refused, not assumed', missingLik.gain === null && /does not state a likelihood/.test(missingLik.note), missingLik.note);
const nothing = api.nextBestQuestion(hyps, []);
check('no questions offered gives no recommendation', nothing.best === null && /none is recommended/.test(nothing.note), nothing.note);
const noHyp = api.nextBestQuestion([], [{ id: 'q', outcomes: [{ likelihood: [0.5] }] }]);
check('no hypotheses gives no recommendation', noHyp.best === null, noHyp.note);

/* what each item added, and the item that added nothing is shown */
const seq = api.sequentialGain([
  { origin: 'gleif', support: 1.0 },
  { origin: 'reuters', support: 0.6 },
  { origin: 'copy of reuters story', support: 0.5 },
]);
check('the first item carries the largest gain', seq.rows[0].gain > seq.rows[1].gain, seq.rows.map((r) => r.gain));
check('an item at support 0.5 adds nothing', seq.rows[2].gain === 0, seq.rows[2]);
check('the item that added nothing says so', /restates what the report already had/.test(seq.rows[2].verdict), seq.rows[2].verdict);
check('the count of items that added nothing is stated', seq.addedNothing === 1 && /rather than left out/.test(seq.note), seq.note);
check('each row names the before and after, not just the delta', typeof seq.rows[0].before === 'number' && typeof seq.rows[0].after === 'number', seq.rows[0]);
check('a zero-gain question is listed, not dropped', api.nextBestQuestion([{ weight: 0.5 }, { weight: 0.5 }], [{ id: 'flat', outcomes: [{ likelihood: [0.5, 0.5] }, { likelihood: [0.5, 0.5] }] }]).noGain.length === 1, api.nextBestQuestion([{ weight: 0.5 }, { weight: 0.5 }], [{ id: 'flat', outcomes: [{ likelihood: [0.5, 0.5] }, { likelihood: [0.5, 0.5] }] }]).noGain);

console.log(failed ? '\ninfogain: ' + failed + ' FAILED' : '\ninfogain: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
