#!/usr/bin/env node
/* build-icij.mjs — build FARK's offshore index from the ICIJ Offshore Leaks Database.
 *
 * What it produces: public/icij/<shard>.json, one file per shard, 37 shards
 * (a-z, 0-9, and "_" for any name that starts with something else).
 * The worker adapter parts/22.js reads one shard per query.
 *
 * Companies only. The archive also carries officers, intermediaries, addresses and
 * relationships; none of those are read here and none of them are published. A hit is
 * the entity's own published record: name, jurisdiction, ICIJ node id, dataset, type.
 *
 * Licence: the ICIJ Offshore Leaks Database is ODbL (database), contents CC BY-SA.
 * Every hit shown to a user must name the ICIJ and the dataset it came from, and the
 * sources page states the licence. Do not strip the attribution fields.
 *
 * Usage:
 *   node tools/build-icij.mjs                 # download, extract, build
 *   node tools/build-icij.mjs --archive /tmp/icij/oldb.zip   # reuse a local archive
 *   node tools/build-icij.mjs --out public/icij
 *
 * The archive is about 73 MB; the extracted nodes-entities.csv is about 199 MB.
 * Peak disk use is roughly 300 MB in the work directory.
 */

import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

const ARCHIVE_URL = 'https://offshoreleaks-data.icij.org/offshoreleaks/csv/full-oldb.LATEST.zip';
const LICENCE = 'ODbL (database) / CC BY-SA (contents)';
const SOURCE = 'ICIJ Offshore Leaks Database';

/* The five published datasets in the archive, oldest first. The shard stores the
 * index, not the name, so a shard stays small; this table is the key. */
const DATASETS = [
  { label: 'Panama Papers', name: 'Panama Papers', year: '2016' },
  { label: 'Paradise Papers', name: 'Paradise Papers', year: '2017' },
  { label: 'Offshore Leaks', name: 'Offshore Leaks', year: '2013' },
  { label: 'Bahamas Leaks', name: 'Bahamas Leaks', year: '2016' },
  { label: 'Pandora Papers', name: 'Pandora Papers', year: '2021' },
];

/* The published index carries the three whole datasets only. The Paradise and Pandora
 * releases also ship per-registry extracts that repeat the same companies under a second
 * source name; including them is what turns 495,030 entities into 814,315. */
const KEEP = new Set(['Offshore Leaks', 'Panama Papers', 'Bahamas Leaks']);

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/* One CSV row, honouring quoted fields that contain commas and doubled quotes. */
function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/* the same normalisation the worker applies when it cannot find a stored key */
function icijKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function shardKey(name) {
  /* the worker normalises a query the same way before it picks a shard, so the key is
   * the first alphanumeric character: '"BALCHUG" LTD.' belongs in b. */
  const s = (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const c = s.charAt(0);
  if (c >= 'a' && c <= 'z') return c;
  if (c >= '0' && c <= '9') return c;
  return null;
}

async function main() {
  const work = arg('work', path.join(os.tmpdir(), 'icij'));
  const outDir = arg('out', 'public/icij');
  const archive = arg('archive', path.join(work, 'oldb.zip'));
  await fs.mkdir(work, { recursive: true });
  await fs.mkdir(outDir, { recursive: true });

  /* 1. the archive */
  let haveArchive = true;
  try { await fs.access(archive); } catch { haveArchive = false; }
  if (!haveArchive) {
    console.log('downloading', ARCHIVE_URL);
    const res = await fetch(ARCHIVE_URL);
    if (!res.ok) throw new Error('archive download failed: HTTP ' + res.status);
    const tmp = archive + '.part';
    await new Promise((resolve, reject) => {
      const f = createWriteStream(tmp);
      res.body.pipeTo(new WritableStream({
        write(chunk) { return new Promise((r) => f.write(chunk, r)); },
      })).then(() => f.end(resolve), reject);
    });
    await fs.rename(tmp, archive);
  }
  const st = await fs.stat(archive);
  console.log('archive', archive, (st.size / 1048576).toFixed(1) + ' MB');

  /* 2. entities only. officers, intermediaries, addresses and relationships stay
   *    inside the archive and are never read. */
  const csvPath = path.join(work, 'nodes-entities.csv');
  try { await fs.access(csvPath); }
  catch {
    console.log('extracting nodes-entities.csv');
    await run('unzip', ['-o', '-j', archive, 'nodes-entities.csv', '-d', work], { maxBuffer: 1 << 26 });
  }

  /* 3. stream the rows into per-shard buckets */
  const shards = new Map();
  const seen = new Set();
  const handle = await fs.open(csvPath, 'r');
  const buf = Buffer.allocUnsafe(1 << 20);
  let rest = '';
  let header = null;
  let cols = {};
  let total = 0;

  const push = (row) => {
    const nodeId = row[cols.node_id];
    const name = (row[cols.name] || '').trim();
    if (!nodeId || !name) return;
    if (seen.has(nodeId)) return;
    seen.add(nodeId);
    const sourceId = (row[cols.sourceID] || '').trim();
    if (!KEEP.has(sourceId)) return;
    const ds = DATASETS.findIndex((d) => d.label === sourceId);
    if (ds < 0) return;
    const key = shardKey(name);
    if (!key) return;
    if (!shards.has(key)) shards.set(key, []);
    shards.get(key).push([
      name,
      (row[cols.jurisdiction] || '').trim(),
      nodeId,
      ds,
      (row[cols.company_type] || '').trim().slice(0, 24),
      icijKey(name),
    ]);
    total++;
  };

  for (;;) {
    const { bytesRead } = await handle.read(buf, 0, buf.length, null);
    if (!bytesRead) break;
    rest += buf.subarray(0, bytesRead).toString('utf8');
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!header) {
        header = parseCsvLine(line.replace(/\r$/, ''));
        header.forEach((h, i) => { cols[h.trim()] = i; });
        continue;
      }
      if (!line.trim()) continue;
      push(parseCsvLine(line.replace(/\r$/, '')));
    }
  }
  if (rest.trim()) {
    if (!header) { header = parseCsvLine(rest.replace(/\r$/, '')); header.forEach((h, i) => { cols[h.trim()] = i; }); }
    else push(parseCsvLine(rest.replace(/\r$/, '')));
  }
  await handle.close();
  console.log('entities', total);

  /* 4. write the shards */
  const generated = new Date().toISOString().slice(0, 10);
  const datasetMap = {};
  DATASETS.forEach((d, i) => { datasetMap[String(i)] = d.year; });
  let bytes = 0;
  for (const [key, entries] of [...shards.entries()].sort()) {
    entries.sort((a, b) => a[0].localeCompare(b[0]));
    const body = JSON.stringify({
      generated,
      source: SOURCE,
      licence: LICENCE,
      datasets: datasetMap,
      entries,
    });
    const file = path.join(outDir, key + '.json');
    await fs.writeFile(file, body);
    bytes += Buffer.byteLength(body);
    console.log(' ', key + '.json', entries.length, (Buffer.byteLength(body) / 1048576).toFixed(2) + ' MB');
  }
  console.log('shards', shards.size, 'total', (bytes / 1048576).toFixed(1) + ' MB');
  console.log('done. deploy public/icij with the site; parts/22.js reads it.');
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
