/* Known-answer tests for the identity verification part: the national ID's structural checks,
   the phone shape and prefix tables, the email DNS reading, the six states, and the one state
   that must stay unreachable. */
import { blockFrom } from './parts-helper.mjs';

const found = blockFrom('identity-verification');
if (!found) { console.error('FAIL: no part carries the identity-verification markers'); process.exit(1); }
const prelude = 'const today = () => new Date().toISOString().slice(0, 10);\n';
const api = new Function(prelude + found.body + '\nreturn { nationalIdStructure, phoneStructure, idvEmailSyntax, verificationStateProbe: null, verifyState, officialVerification, VERIFY_STATES, confidenceLines, sourceDiagnostics, notBuiltHere, idvCrossCheck, EG_GOVERNORATES, EG_MOBILE_PREFIX };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* ---- national ID: each check has its own verdict, and the 14th digit has none */
const id = api.nationalIdStructure('30101011234567');
const byId = (k) => id.checks.find((c) => c.id === k);
check('a well-formed number passes the digit count', byId('digits').status === 'pass', byId('digits'));
check('the century digit names the century', byId('century').status === 'pass' && /2000/.test(byId('century').detail), byId('century'));
check('the birth date is read as a real date', id.birthDate === '2001-01-01', id.birthDate);
check('the governorate code is named', id.governorate === 'البحيرة', id.governorate);
check('the structure is reported as valid on its own axis', id.state.state === 'STRUCTURALLY_VALID', id.state);
check('the 14th digit carries no verdict at all', id.checkDigit.verdict === 'no-verdict' && /مفيش خوارزمية/.test(id.checkDigit.reason), id.checkDigit);
check('no check in the list claims to have verified the 14th digit', !id.checks.some((c) => /14/.test(c.label)), id.checks.map((c) => c.label));
check('a passing structure still says it proves nothing about the person', /مش معناه|مالوش علاقة/.test(id.state.reason + ' ' + id.limits.join(' ')), id.state.reason);

const badGov = api.nationalIdStructure('30101019999999');
check('an unlisted governorate code fails that check by name', badGov.checks.find((c) => c.id === 'governorate').status === 'fail', badGov.checks);
check('a failed structural check makes the state a mismatch, not a pass', badGov.state.state === 'MISMATCH_DETECTED', badGov.state);
const badDate = api.nationalIdStructure('30101991234567');
check('an impossible date fails by name', badDate.checks.find((c) => c.id === 'date').status === 'fail', badDate.checks);
check('the payload never carries the raw digits', !/\d{14}/.test(JSON.stringify(api.nationalIdStructure('30101011234567'))), 'masked');

/* ---- the state that must stay unreachable */
const off = api.officialVerification();
check('official verification cannot be produced', off.state === 'VERIFICATION_UNAVAILABLE' && off.official === false, off);
check('and it says why, in words', /مفيش قناة رسمية/.test(off.reason), off.reason);
check('the vocabulary carries the six states plus the one determinate negative', Object.keys(api.VERIFY_STATES).length === 7 && typeof api.VERIFY_STATES.NOT_DELIVERABLE === 'string', Object.keys(api.VERIFY_STATES));
check('OFFICIALLY_VERIFIED exists in the vocabulary and is unreachable in code paths', typeof api.VERIFY_STATES.OFFICIALLY_VERIFIED === 'string' && off.state !== 'OFFICIALLY_VERIFIED', api.VERIFY_STATES.OFFICIALLY_VERIFIED);

/* ---- phone */
const mob = api.phoneStructure('01012345678');
check('a mobile is read as a mobile', mob.lineType === 'موبايل', mob.lineType);
check('the operator comes from the prefix', mob.operator === 'Vodafone', mob.operator);
check('a mobile shape is structurally valid', mob.state.state === 'STRUCTURALLY_VALID', mob.state);
const land = api.phoneStructure('0223456789');
check('a landline is read as a landline', land.lineType === 'خط أرضي', land.lineType);
check('the area code names the governorate', land.area && land.area.name === 'القاهرة والجيزة والقليوبية', land.area);
const intl = api.phoneStructure('+201012345678');
check('the international form normalises to the same national digits', intl.national === '1012345678', intl.national);
const unknownPrefix = api.phoneStructure('01412345678');
check('an unlisted prefix is reported, never guessed', unknownPrefix.checks.find((c) => c.id === 'shape').status === 'fail', unknownPrefix.checks);
check('no operator is invented for an unlisted prefix', unknownPrefix.operator === null, unknownPrefix.operator);

/* ---- international: the country is named, the plan is admitted as not held */
const us = api.phoneStructure('+14155552671');
check('a non-Egyptian number names its country from the calling code', us.country === 'الولايات المتحدة وكندا', us.country);
check('and gets no operator, because we do not hold that plan', us.operator === null && us.lineType === null, us);
check('and says the plan is not held rather than guessing', /مش معانا/.test(us.state.reason), us.state.reason);
const eg = api.phoneStructure('+201012345678');
check('an Egyptian international number still gets its plan', eg.operator === 'Vodafone', eg.operator);
const tooLong = api.phoneStructure('+1234567890123456');
check('a number past the E.164 length fails its shape check', tooLong.checks.some((c) => c.status === 'fail'), tooLong.checks);
const unknownCc = api.phoneStructure('+999123456789');
check('an unknown calling code is reported as unknown, never guessed', unknownCc.checks.find((c) => c.id === 'country').status === 'unknown', unknownCc.checks);

/* ---- email, syntax only (no network in this test) */
const em = api.idvEmailSyntax('someone@example.com');
check('a normal address parses', em.local === 'someone' && em.domain === 'example.com', em);
check('the local part passes RFC shape', em.localOk === true, em.checks);
const emBad = api.idvEmailSyntax('no-at-sign');
check('an address with no @ fails its own check', emBad.domainOk === false, emBad);
check('a disposable domain is flagged', api.idvEmailSyntax('a@mailinator.com').disposable === true, 'mailinator');

/* ---- the three complaints: a number with its basis, or no number */
const conf = api.confidenceLines({ score: 80, weights: [{ id: 'map', label: 'سجل الخريطة', weight: 40, earned: 40 }, { id: 'news', label: 'أخبار', weight: 5, earned: 0 }] });
check('confidence prints a line per weight', conf.lines.length === 2, conf.lines);
check('an unearned weight says it earned nothing', /صفر من 5/.test(conf.lines[1].line), conf.lines[1].line);
check('the sentence says the score moves with the run', /بتتحرك مع المصادر/.test(conf.sentence), conf.sentence);
const diag = api.sourceDiagnostics({ meta: { diagnostics: { ms: { osm: 29 } } }, entity: { osmUrl: 'x' } });
check('a source with a measurement carries the number', diag.rows[0].ms === 29, diag.rows[0]);
check('a source with no measurement carries no number, never a zero', diag.rows[2].ms === null && /مفيش قياس/.test(diag.rows[2].msLabel), diag.rows[2]);
check('not-built items are stated on the report', api.notBuiltHere().length === 3 && api.notBuiltHere().every((x) => x.status === 'not-built'), api.notBuiltHere().map((x) => x.id));

/* ---- cross-check: a real conflict, and a non-conflict that must not be called one */
const xc = api.idvCrossCheck({
  nationalId: { birthDate: '2010-01-01', age: 15 },
  claim: { yearsExperience: 10 },
});
check('an age that cannot carry the claimed experience is a conflict', xc.state.state === 'MISMATCH_DETECTED', xc);
const xc2 = api.idvCrossCheck({
  nationalId: { birthDate: '1990-01-01', age: 35 },
  claim: { yearsExperience: 10 },
  email: { officialDomainMatch: { status: 'different', detail: 'دومين مختلف' } },
});
check('a personal email on another domain is not a conflict', xc2.state.state !== 'MISMATCH_DETECTED', xc2.state);

if (failed) { console.error('identity: ' + failed + ' FAILED'); process.exit(1); }
console.log('identity: passed');
