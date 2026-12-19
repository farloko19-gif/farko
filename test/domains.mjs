/* A typed domain is the subject of the report. This test is about the four things it can be to
   the entity, and about the one distinction that must never collapse: a domain the company owns
   but does not declare as its home (normal corporate) versus a domain that does not name the
   company at all (the warning a reader needs). */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('domains');
if (!found) { console.error('FAIL: no part carries the domains markers'); process.exit(1); }
const tokens = (x) => String(x || '').toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean);
const api = new Function('tokens', found.body + '\nreturn { registrableDomain, domainRelation };')(tokens);

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

check('a plain host is its own registrable domain', api.registrableDomain('example.com') === 'example.com', api.registrableDomain('example.com'));
check('www is stripped', api.registrableDomain('www.example.com') === 'example.com', api.registrableDomain('www.example.com'));
check('a subdomain reduces to its registrable domain', api.registrableDomain('shop.example.com') === 'example.com', api.registrableDomain('shop.example.com'));
check('a two-part suffix keeps three labels', api.registrableDomain('shop.jumia.com.eg') === 'jumia.com.eg', api.registrableDomain('shop.jumia.com.eg'));
check('a URL is accepted as well as a host', api.registrableDomain('https://www.telekom.com/en') === 'telekom.com', api.registrableDomain('https://www.telekom.com/en'));
check('no host means no registrable domain', api.registrableDomain('') === null, api.registrableDomain(''));

const same = api.domainRelation('siemens.com', 'siemens.com', 'https://www.siemens.com/', 'Siemens', 'Siemens');
check('the same domain needs no line at all', same.relation === 'same' && same.line === null, same);

const belongs = api.domainRelation('telekom.com', 'telekom.gr', 'https://www.telekom.com/en', 'Deutsche Telekom', 'Home | Deutsche Telekom');
check('a page that names the company is the belongs case', belongs.relation === 'belongs', belongs.relation);
check('and the line says both are true and neither is a conflict', /الاتنين صح/.test(belongs.line) && /مش تعارض/.test(belongs.line), belongs.line);

const other = api.domainRelation('example.com', 'acme.com', 'https://example.com/', 'Acme Industries', 'Example Domain');
check('a page that does not name the company is the other case', other.relation === 'other', other.relation);
check('and the line does not overclaim that the domain belongs to someone else', /مش تأكيد/.test(other.line), other.line);

const unknown = api.domainRelation('example.com', 'acme.com', 'https://example.com/', 'Acme Industries', null);
check('no page means cannot tell', unknown.relation === 'unknown', unknown.relation);
check('and the line says we cannot tell', /مش قادرين نقول/.test(unknown.line), unknown.line);

const redirect = api.domainRelation('telekom.com', 'telekom.gr', 'https://www.telekom.gr/', 'Deutsche Telekom', 'Telekom');
check('landing on another registrable domain is a redirect', redirect.relation === 'redirect', redirect.relation);
check('and the line names where it landed and says it is not a conflict', /telekom\.gr/.test(redirect.line) && /مش تعارض/.test(redirect.line), redirect.line);

const none = api.domainRelation(null, 'acme.com', null, 'Acme', 'Acme');
check('a name query has no relation and no line', none.relation === 'none' && none.line === null, none);

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('domains: all checks passed');
