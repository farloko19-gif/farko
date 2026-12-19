/* Known-answer tests for the Fellegi-Sunter resolution layer, read out of the shipped source. */
import fs from 'node:fs';
import path from 'node:path';
import { blockFrom } from './parts-helper.mjs';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const found = blockFrom('resolution-layer');
if (!found) { console.error('FAIL: no part carries the resolution-layer markers'); process.exit(1); }
const api = new Function(found.body + '\nreturn { fsJaroWinkler, fellegiSunter, rankCandidates, FS_FIELDS };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* Jaro-Winkler sanity: identical is 1, unrelated is low, a prefix match scores higher than a
   scattered one of the same letters */
check('identical strings score 1', api.fsJaroWinkler('deutsche telekom ag', 'deutsche telekom ag') === 1);
check('unrelated strings score low', api.fsJaroWinkler('deutsche telekom', 'koshary abou tarek') < 0.6, api.fsJaroWinkler('deutsche telekom', 'koshary abou tarek'));
check('a shared prefix scores above a scattered match', api.fsJaroWinkler('telekom ag', 'telekom ag holdings') > api.fsJaroWinkler('telekom ag', 'ag telekom'));

/* a full agreement on every field must identify */
const exact = api.fellegiSunter(
  { name: 'DEUTSCHE TELEKOM AG', domain: 'telekom.com', address: 'Friedrich-Ebert-Allee 140, Bonn', country: 'DE', registered: '1995-01-01', context: 'telecommunications Bonn' },
  { name: 'DEUTSCHE TELEKOM AG', domain: 'telekom.com', address: 'Friedrich-Ebert-Allee 140, Bonn', country: 'DE', registered: '1995-06-01', context: 'telecommunications Bonn' });
check('identical records identify', exact.decision === 'match', exact);
check('identical records score above 0.99', exact.probability > 0.99, exact.probability);

/* the same name in a different country with a different domain is a candidate, not a merge */
const namesake = api.fellegiSunter(
  { name: 'DEUTSCHE TELEKOM AG', country: 'DE' },
  { name: 'DEUTSCHE TELEKOM AG', country: 'FR' });
check('a namesake in another country is not identified', namesake.decision !== 'match', namesake);
check('a namesake is not silently merged', namesake.probability < 0.9, namesake.probability);

/* nothing in common must not match */
const nothing = api.fellegiSunter({ name: 'DEUTSCHE TELEKOM AG', country: 'DE' }, { name: 'Koshary Abou Tarek', country: 'EG' });
check('unrelated records do not match', nothing.decision === 'no-match', nothing);

/* a missing field contributes nothing rather than counting as a disagreement */
const missingField = api.fellegiSunter({ name: 'ACME LTD' }, { name: 'ACME LTD' });
check('missing fields are reported, not counted', missingField.missing.length > 0 && missingField.contributions.every((c) => c.field === 'name'), missingField);
check('one agreeing field alone is not an identification', missingField.decision !== 'match', missingField.probability);

/* ranking refuses to identify when two candidates are close */
const ranked = api.rankCandidates({ name: 'TELEKOM SHOP', country: 'DE' }, [
  { name: 'TELEKOM SHOP', country: 'DE' },
  { name: 'TELEKOM SHOP', country: 'DE' },
]);
check('two equal candidates are ambiguous, not identified', ranked.outcome === 'ambiguous', ranked.reason);
check('ambiguity carries its margin', ranked.margin === 0, ranked.margin);

/* one clear leader is identified, and the margin is stated */
const clear = api.rankCandidates({ name: 'DEUTSCHE TELEKOM AG', country: 'DE', domain: 'telekom.com' }, [
  { name: 'DEUTSCHE TELEKOM AG', country: 'DE', domain: 'telekom.com' },
  { name: 'TELEKOM SHOP', country: 'DE', domain: 'telekom-shop.de' },
]);
check('a clear leader is identified', clear.outcome === 'identified', clear.reason);
check('the identification states its margin', clear.margin > 0.25, clear.margin);

/* a name that contains another name is not the same name */
const addedWord = api.fellegiSunter({ name: 'FAWRY', country: 'EG' }, { name: 'FAWRY PLUS', country: 'EG' });
check('a record with an extra word in its name does not agree on the name', addedWord.contributions.find((c) => c.field === 'name').agree === false, addedWord.contributions);
check('an added word is not an identification', addedWord.decision !== 'match', addedWord.probability);
const legalForm = api.fellegiSunter({ name: 'Deutsche Telekom AG', country: 'DE' }, { name: 'DEUTSCHE TELEKOM', country: 'DE' });
check('a legal form alone still agrees', legalForm.contributions.find((c) => c.field === 'name').agree === true, legalForm.contributions);
const typo = api.fellegiSunter({ name: 'Telecom Egypt', country: 'EG' }, { name: 'Telekom Egypt', country: 'EG' });
check('a one-letter transliteration still agrees', typo.contributions.find((c) => c.field === 'name').agree === true, typo.contributions);

/* several candidates that score the same are a tie, not an absence */
const tied = api.rankCandidates({ name: 'TELEKOM SHOP' }, [
  { name: 'TELEKOM SHOP' }, { name: 'TELEKOM SHOP' }, { name: 'TELEKOM SHOP' },
]);
check('a three-way tie is ambiguous, not "no match"', tied.outcome === 'ambiguous', tied.outcome);

console.log(failed ? '\nresolution-layer: ' + failed + ' FAILED' : '\nresolution-layer: passed');
process.exit(failed ? 1 : 0);
