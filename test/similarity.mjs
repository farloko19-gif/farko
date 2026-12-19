/* Known-answer tests for the similarity engines, read out of the shipped part by markers. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('similarity');
if (!found) { console.error('FAIL: no part carries the similarity markers'); process.exit(1); }
/* the report now carries a Jaro-Winkler reading, and that engine lives in the algorithms part,
   so this harness loads both blocks: the test still asserts the same behaviour, it just gives
   the block the functions it calls */
const alg = blockFrom('algorithms');
if (!alg) { console.error('FAIL: no part carries the algorithms markers'); process.exit(1); }
const api = new Function(alg.body + '\n' + found.body + '\nreturn { similarityReport, identityGuard, tfCosine, tokenJaccard, containment, simTokens, simNormalize };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

check('identical text scores 1 on cosine', api.tfCosine('mobile network operator', 'mobile network operator').score === 1, api.tfCosine('mobile network operator', 'mobile network operator').score);
check('unrelated text scores 0', api.tfCosine('mobile network operator', 'koshary restaurant cairo').score === 0, api.tfCosine('mobile network operator', 'koshary restaurant cairo').score);

const near = api.similarityReport('Telecom Egypt mobile network operator', 'Egypt telecom operator mobile network');
check('the same words in another order score high', near.best > 0.9, near.best);
check('the band is stated, not just the number', typeof near.band === 'string' && near.band.length > 3, near.band);

const arabic = api.similarityReport('المصرية للاتصالات', 'المصرية للاتصالات');
check('Arabic text normalises to itself', arabic.best === 1, arabic.best);

const stop = api.similarityReport('the company limited', 'the company');
check('stop words and legal forms do not create similarity', stop.best === null || stop.best === 0, stop);

const diff = api.similarityReport('Telecom Egypt', 'Vodafone Egypt');
check('a shared country word is not near-identity', diff.best < 0.8, diff.best);

/* the hard rule: similarity never claims identity */
check('every reading refuses the identity claim', near.identityClaim === false && near.jaccard.identityClaim === false && near.cosine.identityClaim === false, [near.identityClaim]);
check('the report states wording is not identity', /مش الهوية/.test(near.note) && /مش دليل إن الاتنين حاجة واحدة/.test(near.note), near.note);

const guarded = api.identityGuard({}, near);
check('a similarity score alone does not establish identity', guarded.sameEntity === null && guarded.established === false, guarded);
check('the guard says the score is not the answer', /مش إجابة/.test(guarded.note), guarded.note);

const fromRegistry = api.identityGuard({ registryMatch: { exact: true } }, near);
check('an exact registry record does establish identity', fromRegistry.sameEntity === true && /ماقررش/.test(fromRegistry.note), fromRegistry);

const fromId = api.identityGuard({ sharedRegistrationNumber: 'HRB 6794' }, near);
check('a shared registration number establishes identity', fromId.sameEntity === true && fromId.basis === 'رقم تسجيل مشترك', fromId);

check('empty text gives no score rather than zero', api.tfCosine('', 'anything').score === null, api.tfCosine('', 'anything').score);

console.log(failed ? '\nsimilarity: ' + failed + ' FAILED' : '\nsimilarity: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
