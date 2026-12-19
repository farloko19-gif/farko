/* Known-answer tests for the matching engines: Jaro-Winkler and the Arabic-aware phonetic key
   as the algorithms part defines them, their readings inside the similarity report, and the
   Benford refusal below its sample floor. */
import { blockFrom } from './parts-helper.mjs';

const alg = blockFrom('algorithms');
const sim = blockFrom('similarity');
const anom = blockFrom('anomaly');
if (!alg || !sim || !anom) { console.error('FAIL: no part carries the markers'); process.exit(1); }
const api = new Function(alg.body + '\n' + sim.body + '\nreturn { jaroWinkler, phoneticKey, similarityJaroWinkler, phoneticMatch, similarityReport, identityGuard };')();
const an = new Function(anom.body + '\nreturn { benford };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* the textbook example: one transposition, and Jaro-Winkler is meant to see past it */
const jw = api.jaroWinkler('MARTHA', 'MARHTA');
check('Jaro-Winkler on the textbook pair is 0.9611', Math.abs(jw - 0.9611) < 0.0002, jw);
check('an identical pair scores 1 through the report reading', api.similarityJaroWinkler('Deutsche Telekom', 'deutsche telekom').score === 1, api.similarityJaroWinkler('Deutsche Telekom', 'deutsche telekom'));
check('unrelated names score low', api.jaroWinkler('Deutsche Telekom', 'Koshary Restaurant') < 0.6, api.jaroWinkler('Deutsche Telekom', 'Koshary Restaurant'));

/* the phonetic key exists for one reason: two spellings of one name */
const pairs = [
  ['محمد', 'Mohamed'],
  ['محمد', 'Muhammad'],
  ['المصرية للاتصالات', 'almasriya lilittisalat'],
  ['القاهرة', 'Qahira'],
  ['فوري', 'Fawry'],
  ['جوميا', 'Jumia'],
];
for (const [a, b] of pairs) {
  const m = api.phoneticMatch(a, b);
  check('the same name in two spellings shares a key: ' + a + ' / ' + b, m.same === true, { a: m.keyA, b: m.keyB });
}
const apart = [['Deutsche Telekom', 'Siemens'], ['Zamalek Club', 'Jumia'], ['القاهرة', 'الإسكندرية']];
for (const [a, b] of apart) {
  const m = api.phoneticMatch(a, b);
  check('two different names do not share a key: ' + a + ' / ' + b, m.same === false, { a: m.keyA, b: m.keyB });
}

/* the rule that matters: a shared key is a raised score, never an identity */
const same = api.phoneticMatch('محمد', 'Mohamed');
check('a shared phonetic key states that it is not an identity claim', same.identityClaim === false && /مابيثبتش/.test(same.note), same.note);
const guarded = api.identityGuard({}, { best: 1 });
check('a perfect similarity with no registry evidence establishes nothing', guarded.established === false && guarded.sameEntity === null, guarded);
check('the guard still answers only from registry evidence', api.identityGuard({ registryMatch: { exact: true } }, { best: 0.4 }).established === true, 'registry exact match');
check('a shared phonetic key alone does not establish identity', api.identityGuard({}, api.similarityReport('محمد', 'Mohamed')).established === false, 'phonetic only');

/* the similarity report carries both readings and keeps them out of the number */
const rep = api.similarityReport('Deutsche Telekom AG', 'Deutsche Telekom');
check('the report carries Jaro-Winkler', typeof rep.jaroWinkler.score === 'number', rep.jaroWinkler);
check('the report carries the phonetic reading', typeof rep.phonetic.same === 'boolean', rep.phonetic);
check('the headline number is still the token measures only', rep.best === Math.max(rep.jaccard.score ?? 0, rep.containment.score ?? 0, rep.cosine.score ?? 0), rep.best);
check('every reading in the report refuses identity', rep.identityClaim === false && rep.jaroWinkler.identityClaim === false && rep.phonetic.identityClaim === false, 'identityClaim');

/* Benford: a refusal below the floor, a distribution above it */
const few = an.benford([1200, 3400, 5600, 7800, 9100]);
check('five figures are refused, not analysed', few.status === 'not-enough-figures' && few.mad === null && few.n === 5, few);
check('the refusal says how many figures it had and how many it needs', /5/.test(few.note) && /30/.test(few.note), few.note);
const many = [];
for (let i = 1; i <= 400; i += 1) many.push(Math.pow(10, (i % 100) / 100) * 1000);
const bf = an.benford(many);
check('400 figures produce a distribution with nine digits', bf.status === 'computed' && bf.digits.length === 9 && bf.n === 400, { status: bf.status, n: bf.n });
check('the digits follow Benford within the stated band', bf.mad < 0.02, bf.mad);
check('Benford states no verdict on the numbers', bf.identityClaim === false && /مفيش حكم/.test(bf.note), bf.note);
check('a fraction is not a first digit', an.benford(new Array(40).fill(0.5)).status === 'not-enough-figures', 'fractions only');

if (failed) { console.error('matching: ' + failed + ' FAILED'); process.exit(1); }
console.log('matching: passed');
