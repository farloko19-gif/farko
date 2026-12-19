#!/usr/bin/env node
/* The guessed-domain rule, tested directly.
 *
 * When nothing declares a website, the tool guesses a domain from the name and accepts it if
 * the page's own title carries the name. That acceptance used to be a substring test, so
 * "striped.com" was accepted for "Stripe" and presented as the official site. This asserts
 * the shipped rule in both directions.
 *
 * It reads the function out of the built worker rather than importing a copy, so it tests
 * what deploys. If the function is renamed the probe fails loudly instead of silently
 * testing nothing, which is the failure mode that makes a test worthless.
 *
 *   node tools/build-worker.mjs && node test/domain-guess.mjs
 */
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/_worker.js', import.meta.url), 'utf8');
const start = src.indexOf('function titleCarriesName(');
if (start === -1) {
  console.error('FAIL — titleCarriesName is not in the built worker; the probe would be testing nothing.');
  process.exit(1);
}
let i = src.indexOf('{', start), depth = 0, end = -1;
for (; i < src.length; i++) {
  if (src[i] === '{') depth++;
  else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
}
const fnSrc = src.slice(start, end);
/* the rule depends on norm(), which is also in the worker: take it too, so the test runs the
   shipped normaliser rather than a copy of it */
const normStart = src.indexOf('function norm(');
let normSrc = '';
if (normStart !== -1) {
  let j = src.indexOf('{', normStart), d = 0, e = -1;
  for (; j < src.length; j++) {
    if (src[j] === '{') d++;
    else if (src[j] === '}') { d--; if (d === 0) { e = j + 1; break; } }
  }
  normSrc = src.slice(normStart, e);
}
const factory = new Function(normSrc + '\n' + fnSrc + '\nreturn titleCarriesName;');
const titleCarriesName = factory();

const cases = [
  ['Striped - official site', 'Stripe', false, 'a substring of the name is not the name (this is the bug the probe exists for)'],
  ['Stripe | payments', 'Stripe', true, 'the name as a word is the name'],
  ['Stripe and Stripes', 'Stripe', true, 'a word match anywhere in the title counts'],
  ['Deutsche Telekom AG', 'Telekom Shop', false, 'the bigger company does not carry the smaller name'],
  ['Telekom Shop Bochum', 'Telekom Shop', true, 'both words present'],
  ['Telekom Shop', 'Deutsche Telekom', false, 'the smaller name does not carry the bigger one'],
];

let bad = 0;
for (const [title, name, want, why] of cases) {
  const got = titleCarriesName(title, name);
  const ok = got === want;
  if (!ok) bad++;
  console.log((ok ? '  PASS ' : '  FAIL ') + JSON.stringify(title) + ' vs ' + JSON.stringify(name) + ' -> ' + got + ' (wanted ' + want + '): ' + why);
}
if (bad) {
  console.error('FAIL — ' + bad + ' case(s): the guessed-domain rule accepts names it should reject.');
  process.exit(1);
}
console.log('PASS — the guessed-domain rule accepts only word matches, in both directions.');
