#!/usr/bin/env node
/* Builds and verifies the deploy artifact.
 *
 *   node tools/deploy-artifact.mjs build              writes DEPLOY-MANIFEST.json
 *   node tools/deploy-artifact.mjs verify --dir PATH  checks an unpacked tree against it
 *   node tools/deploy-artifact.mjs verify --url URL   checks the live site against it
 *
 * Why this exists: a source bundle that quietly leaves out the bulk data files looks
 * exactly like a deploy artifact, and deploying it deletes what it left out. So every
 * file under public/ is listed here with its size and hash, and the deploy refuses when
 * one of them is missing or changed.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const PUB = path.join(ROOT, 'public');
const MANIFEST = path.join(ROOT, 'DEPLOY-MANIFEST.json');

function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const rel = base ? base + '/' + e.name : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, rel));
    else out.push(rel);
  }
  return out;
}
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function build() {
  const files = walk(PUB).sort();
  const entries = files.map((rel) => {
    const buf = fs.readFileSync(path.join(PUB, rel));
    /* _worker.js is the worker itself on Pages: it is never served as a static file, so the
       live check must not report it missing. it is still hashed, because a deploy that
       omits it deploys a site with no API. */
    return { path: rel, bytes: buf.length, sha256: sha(buf), served: rel !== '_worker.js' };
  });
  const byDir = {};
  for (const e of entries) {
    const top = e.path.indexOf('/') === -1 ? '(root)' : e.path.split('/')[0] + '/';
    byDir[top] = byDir[top] || { files: 0, bytes: 0 };
    byDir[top].files += 1;
    byDir[top].bytes += e.bytes;
  }
  const manifest = {
    generatedAt: new Date().toISOString(),
    note: 'Every file under public/. A deploy that is missing any of these is refused by tools/deploy-artifact.mjs verify.',
    counts: { files: entries.length, bytes: entries.reduce((a, e) => a + e.bytes, 0), byDir },
    files: entries,
  };
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1) + '\n');
  console.log('manifest: ' + entries.length + ' files, ' + manifest.counts.bytes + ' bytes');
  for (const k of Object.keys(byDir).sort()) console.log('  ' + k.padEnd(14) + byDir[k].files + ' files · ' + byDir[k].bytes + ' bytes');
}

async function verifyDir(dir) {
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const pub = path.join(dir, 'public');
  if (!fs.existsSync(pub)) { console.error('REFUSED: ' + pub + ' does not exist'); process.exit(2); }
  const have = new Set(walk(pub));
  const missing = [], changed = [];
  for (const f of m.files) {
    if (!have.has(f.path)) { missing.push(f.path); continue; }
    const buf = fs.readFileSync(path.join(pub, f.path));
    if (buf.length !== f.bytes || sha(buf) !== f.sha256) changed.push(f.path);
  }
  const extra = [...have].filter((p) => !m.files.some((f) => f.path === p));
  report(m, missing, changed, extra);
}

async function verifyUrl(url) {
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const missing = [], changed = [];
  const base = url.replace(/\/$/, '');
  let skipped = 0;
  for (const f of m.files) {
    if (f.served === false) { skipped += 1; continue; }
    let r;
    try { r = await fetch(base + '/' + f.path, { method: 'GET', redirect: 'follow' }); }
    catch (e) { missing.push(f.path + ' (no answer)'); continue; }
    if (!r.ok) { missing.push(f.path + ' (HTTP ' + r.status + ')'); continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length !== f.bytes) changed.push(f.path + ' (' + buf.length + ' bytes, manifest says ' + f.bytes + ')');
  }
  if (skipped) console.log('not served as static files, checked only in the artifact: ' + skipped + ' (_worker.js)');
  report(m, missing, changed, []);
}

function report(m, missing, changed, extra) {
  const okCount = m.files.length - missing.length - changed.length;
  console.log('manifest: ' + m.files.length + ' files · present and matching: ' + okCount);
  if (missing.length) console.log('MISSING (' + missing.length + '): ' + missing.slice(0, 20).join(', ') + (missing.length > 20 ? ' …' : ''));
  if (changed.length) console.log('CHANGED (' + changed.length + '): ' + changed.slice(0, 20).join(', ') + (changed.length > 20 ? ' …' : ''));
  if (extra.length) console.log('EXTRA (not in manifest, ' + extra.length + '): ' + extra.slice(0, 20).join(', '));
  if (missing.length || changed.length) { console.error('REFUSED: this tree is not the manifest. do not deploy it.'); process.exit(1); }
  console.log('OK: every file in the manifest is present and unchanged.');
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'build') build();
else if (cmd === 'verify') {
  const i = rest.indexOf('--dir'), j = rest.indexOf('--url');
  if (i >= 0) await verifyDir(rest[i + 1]);
  else if (j >= 0) await verifyUrl(rest[j + 1]);
  else { console.error('verify needs --dir PATH or --url URL'); process.exit(2); }
} else { console.error('usage: build | verify --dir PATH | verify --url URL'); process.exit(2); }
