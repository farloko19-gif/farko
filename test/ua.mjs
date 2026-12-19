/* Every outbound request must carry a User-Agent. This is not politeness: Wayback answers 400 to a
   request with no User-Agent, and on the page that looks exactly like a source that had nothing to
   say. Reads the shipped budget block out of parts/01.js and watches what actually reaches fetch. */
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const src = fs.readFileSync(path.join(here, '..', 'parts', '01.js'), 'utf8');
const a = src.indexOf('let SUBS_REQ = 0;');
const b = src.indexOf('/* == subrequests:end == */');
if (a < 0 || b < 0) { console.error('FAIL: the subrequest block is not where it was'); process.exit(1); }
const body = src.slice(a, b);
const UA = 'FARKO/1.0 (public-source due-diligence tool; +https://shadowmap-bod.pages.dev)';

let seen = [];
const fakeFetch = async (url, opts) => {
  seen.push({ url: String(url), headers: (opts && opts.headers) || {} });
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
};
const api = new Function('fetch', 'UA', body + '\nreturn { timed, withUserAgent };')(fakeFetch, UA);

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };
const uaOf = (i) => {
  const h = seen[i] && seen[i].headers ? seen[i].headers : {};
  const k = Object.keys(h).find((x) => x.toLowerCase() === 'user-agent');
  return k ? h[k] : null;
};

await api.timed('https://example.test/bare');
check('a call with no options still sends a User-Agent', uaOf(0) === UA, uaOf(0));

await api.timed('https://example.test/accept-only', { headers: { accept: 'application/json' } });
check('a caller that sets only accept still gets the User-Agent', uaOf(1) === UA, uaOf(1));
check('and its own header survives', seen[1].headers.accept === 'application/json', seen[1].headers);

await api.timed('https://example.test/own', { headers: { 'user-agent': 'other-agent/2.0' } });
check('a caller that sets its own User-Agent keeps it', uaOf(2) === 'other-agent/2.0', uaOf(2));
check('and it is not duplicated', Object.keys(seen[2].headers).filter((k) => k.toLowerCase() === 'user-agent').length === 1, seen[2].headers);

await api.timed('https://example.test/caps', { headers: { 'User-Agent': 'caps-agent/1.0' } });
check('a capitalised User-Agent is recognised as one', uaOf(3) === 'caps-agent/1.0', seen[3].headers);
check('and no second copy is added', Object.keys(seen[3].headers).filter((k) => k.toLowerCase() === 'user-agent').length === 1, seen[3].headers);

const merged = api.withUserAgent({ headers: { accept: 'text/html' }, method: 'GET' });
check('the merge keeps the other request options', merged.method === 'GET' && merged.headers.accept === 'text/html', merged);
check('the User-Agent names the tool and a way to reach it', /FARKO\/1\.0/.test(UA) && /https:\/\//.test(UA), UA);

const partsDir = path.join(here, '..', 'parts');
const files = fs.readdirSync(partsDir).filter((f) => f.endsWith('.js') && !f.endsWith('.orig'));
const browserStrings = files.filter((f) => /Mozilla\/5\.0/.test(fs.readFileSync(path.join(partsDir, f), 'utf8')));
check('no part carries a fake browser string any more', browserStrings.length === 0, browserStrings);

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('ua: all checks passed');
