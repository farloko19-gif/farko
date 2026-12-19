#!/usr/bin/env node
/* Checks for the Phase D engines: email, phone, name.
 *
 * These are the assertions that would have caught tonight's classes of mistake, applied
 * to the three new engines: a state that claims more than was read, a personal value
 * that leaks into a URL or a cache header, and a number that gets a country it cannot
 * prove.
 *
 *   node tools/test-phase-d.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const ASSETS = {
  '/data/phone-meta.json': 'public/data/phone-meta.json',
  '/data/sherlock.json': 'public/data/sherlock.json',
  '/data/maigret.json': 'public/data/maigret.json',
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const url = typeof u === 'string' ? u : (u && u.url) || String(u);
  for (const k of Object.keys(ASSETS)) {
    if (url.indexOf(k) !== -1) return new Response(fs.readFileSync(ASSETS[k], 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(u, o);
};

const worker = (await import(path.resolve('public/_worker.js') + '?' + Date.now())).default;
const call = async (p, body) => {
  const r = await worker.fetch(new Request('https://x' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), {}, { waitUntil() {} });
  return { status: r.status, headers: r.headers, body: await r.json() };
};
const field = (r, key) => (r.body.fields || []).find((f) => f.key === key) || {};

let fails = 0;
const ok = (cond, label, detail) => {
  if (cond) console.log('  PASS ' + label);
  else { fails++; console.log('  FAIL ' + label + (detail ? ' — ' + detail : '')); }
};

console.log('phone');
{
  const eg = await call('/api/phone', { phone: '+201000000000' });
  ok(field(eg, 'region').value === 'EG', 'Egyptian mobile resolves to EG');
  ok(field(eg, 'valid number').value === 'yes', 'Egyptian mobile is valid');
  ok(String(field(eg, 'national format').value || '').startsWith('0'), 'national form keeps the trunk zero', JSON.stringify(field(eg, 'national format').value));
  const nat = await call('/api/phone', { phone: '01000000000', region: 'EG' });
  ok(field(nat, 'e.164').value === '+201000000000', 'national form and international form agree');
  const us = await call('/api/phone', { phone: '+14155552671' });
  ok(field(us, 'region').status === 'unavailable', 'a +1 number is not assigned a country the digits cannot prove');
  ok(field(us, 'valid number').value !== 'yes', 'a +1 number is not reported as valid-and-located');
  const junk = await call('/api/phone', { phone: 'hello' });
  ok(junk.body.error === 'bad_phone' || field(junk, 'valid number').value === 'no', 'a string with no digits is refused');
  ok(eg.headers.get('cache-control') === 'no-store', 'phone answers are not cached');
}

console.log('email');
{
  const r = await call('/api/email', { email: 'admin@example.com' });
  ok(r.headers.get('cache-control') === 'no-store', 'email answers are not cached');
  ok(field(r, 'local part').reason && /role address/.test(field(r, 'local part').reason), 'a role mailbox is named as one');
  ok(r.body.privacy && r.body.privacy.stored === false && r.body.privacy.cached === false, 'the payload states the address was not stored');
  const urls = (r.body.fields || []).map((f) => (f.evidence && f.evidence.url) || '').join(' ');
  ok(urls.indexOf('admin@example.com') === -1, 'the address appears in no evidence URL');
  ok(!/example\.com@|@example\.com\//.test(urls), 'no URL is built from the mailbox');
  const bad = await call('/api/email', { email: 'nope@@x' });
  ok(field(bad, 'syntax').status === 'unavailable', 'a malformed address is refused, not guessed at');
  const s = await call('/api/email', { email: 'info@stripe.com' });
  const spf = field(s, 'SPF');
  ok(spf.status === 'found' || spf.status === 'unavailable', 'SPF absence is only claimed when the lookup was complete', spf.status);
}

console.log('name');
{
  const r = await call('/api/name', { name: 'أسامة محمد' });
  ok(field(r, 'script').value === 'Arabic', 'Arabic script is detected');
  ok(!!field(r, 'transliteration').value, 'a transliteration is produced and labelled inferred');
  ok(field(r, 'transliteration').basis === 'inferred', 'the transliteration says it is inferred');
  ok(field(r, 'tokens').value.split('|').length === 2, 'the name is split into its parts');
  const s = await call('/api/name', { name: 'Viktor Bout' });
  ok(/possible match/.test(String(field(s, 'sanctions lists').value)) || field(s, 'sanctions lists').status === 'unavailable', 'the sanctions screen returns a candidate or an honest unavailable');
  ok(field(s, 'sanctions lists').basis === 'official record' || field(s, 'sanctions lists').basis === 'computed', 'the sanctions line names its basis');
  ok(!/owner|owns/i.test(JSON.stringify(s.body.note).replace(/does not identify an owner/g, '')), 'nothing claims ownership');
}

console.log(fails ? '\n' + fails + ' check(s) failed' : '\nall checks passed');
process.exit(fails ? 1 : 0);
