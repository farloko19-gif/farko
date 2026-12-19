#!/usr/bin/env node
/* Build the worker, and refuse to build when the username rule changed without the
 * rule version changing with it.
 *
 * Why this exists: the version number is part of the edge cache key. A build that
 * changes the found rule but keeps the old version serves batches computed under the
 * previous rule, and the module then reports results it would no longer produce. A
 * comment saying "remember to bump it" was already there, and it did not work — the
 * version stayed at 2 across two rule changes on 18 December.
 *
 * So the rule's source is hashed and stored next to the version. If the hash moves and
 * the version does not, the build fails. If both move, the stored pair is updated.
 *
 *   node tools/build-worker.mjs           # build, and enforce the rule version
 *   node tools/build-worker.mjs --check   # check only, do not write the worker
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const PARTS = fs.readdirSync('parts').filter((f) => /^\d+\.js$/.test(f)).sort();
const STATE = 'tools/username-rule.json';
const SRC = 'parts/23.js';

const src = fs.readFileSync(SRC, 'utf8');
const ruleVersion = (src.match(/const USERNAME_RULE_VERSION = (\d+)/) || [])[1];

/* the rule is the decision function plus the two tables that feed it: what counts as a
   denial, and which sites are known to echo any name. changing any of the three changes
   what the module will say about a handle. */
function slice(startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  if (a === -1) throw new Error('the rule marker is missing from ' + SRC + ': ' + startMarker);
  const b = src.indexOf(endMarker, a);
  if (b === -1) throw new Error('the rule end marker is missing from ' + SRC + ': ' + endMarker);
  return src.slice(a, b);
}
const ruleSource = [
  slice('const GENERIC_DENIALS', 'const USERNAME_ECHO_SITES'),
  slice('const USERNAME_ECHO_SITES', 'async function handleUsername'),
  slice('async function checkUsernameOnSite', 'async function handleUsername'),
].join('\n');

const hash = crypto.createHash('sha256').update(ruleSource).digest('hex').slice(0, 16);
if (!ruleVersion) throw new Error('USERNAME_RULE_VERSION is not in ' + SRC);

const stored = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null;
const checkOnly = process.argv.includes('--check');

/* A patch backup is a stale copy of a source file, and under public/ it is also a published
 * file: patch(1) writes .orig whenever a hunk applies with fuzz or fails, so one bad patch run
 * put a copy of one.js at /v2/one.js.orig on the live site. Remembering to delete them did not
 * hold twice, so the build refuses instead of trusting the habit. */
const BACKUP_DIRS = ['public', 'parts', 'test', 'tools'];
const backups = [];
function scanBackups(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') scanBackups(p); continue; }
    if (/\.(orig|rej|bak)$/.test(e.name)) backups.push(p);
  }
}
for (const d of BACKUP_DIRS) scanBackups(d);
if (backups.length) {
  console.error('\nBUILD REFUSED: ' + backups.length + ' patch backup file(s) are in the tree.');
  for (const p of backups) console.error('  ' + p + (p.startsWith('public' + path.sep) ? '   <- would be published' : ''));
  console.error('\nA .orig is a stale copy of a source file and a .rej is a hunk that never applied.');
  console.error('Delete them and build again:  rm -f ' + backups.join(' '));
  process.exit(1);
}

if (stored && stored.hash !== hash && String(stored.version) === String(ruleVersion)) {
  console.error('\nBUILD REFUSED: the username found rule changed and USERNAME_RULE_VERSION did not.');
  console.error('  rule hash now : ' + hash);
  console.error('  stored for v' + stored.version + ': ' + stored.hash);
  console.error('\nThe version is part of the edge cache key. Without a bump, the first scans');
  console.error('after this deploy are served batches computed under the old rule.');
  console.error('Bump USERNAME_RULE_VERSION in ' + SRC + ' and build again.\n');
  process.exit(1);
}

const joined = PARTS.map((f) => fs.readFileSync(path.join('parts', f), 'utf8')).join('\n');
/* the build identity: a hash of the sources, so it changes on every deploy that changes
   behaviour and cannot be forgotten the way a hand-bumped version can. */
const buildId = crypto.createHash('sha256').update(joined).digest('hex').slice(0, 12);
const out = joined.replace("const BUILD_ID = 'dev';", "const BUILD_ID = '" + buildId + "';");
if (!checkOnly) {
  fs.writeFileSync('public/_worker.js', out);
  fs.writeFileSync(STATE, JSON.stringify({ version: Number(ruleVersion), hash, rule: 'GENERIC_DENIALS + USERNAME_ECHO_SITES + checkUsernameOnSite' }, null, 2) + '\n');
  execFileSync(process.execPath, ['--check', 'public/_worker.js'], { stdio: 'inherit' });
}

const moved = !stored || stored.hash !== hash;
console.log('worker: ' + PARTS.length + ' parts, ' + out.length + ' bytes, build ' + buildId + (checkOnly ? ' (checked only)' : ''));
console.log('username rule v' + ruleVersion + ' hash ' + hash + (moved ? ' (recorded)' : ' (unchanged)'));
