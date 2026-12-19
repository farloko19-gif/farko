#!/usr/bin/env python3
"""Pin tools/build-icij.mjs to the shape the live index actually has, idempotently.

The zip from the build agent carries a builder that reads every entity row, which
produces a superset (814k rows, 43 MB) and mislabels dataset years. This script
applies the five things that make it reproduce the live index (495,030 entries,
~38.6 MB) and adds the normalised key the worker now reads as the sixth field.

Run after every new zip:  python3 scripts/patch-icij-builder.py
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, 'tools', 'build-icij.mjs')

OLD_DS = """const DATASETS = [
  { source: 'offshore_leaks', name: 'Offshore Leaks', year: '2013' },
  { source: 'panama', name: 'Panama Papers', year: '2016' },
  { source: 'bahamas', name: 'Bahamas Leaks', year: '2016' },
  { source: 'paradise', name: 'Paradise Papers', year: '2017' },
  { source: 'pandora', name: 'Pandora Papers', year: '2021' },
];"""

NEW_DS = """const DATASETS = [
  { label: 'Panama Papers', name: 'Panama Papers', year: '2016' },
  { label: 'Paradise Papers', name: 'Paradise Papers', year: '2017' },
  { label: 'Offshore Leaks', name: 'Offshore Leaks', year: '2013' },
  { label: 'Bahamas Leaks', name: 'Bahamas Leaks', year: '2016' },
  { label: 'Pandora Papers', name: 'Pandora Papers', year: '2021' },
];

/* The published index carries the three whole datasets only. The Paradise and Pandora
 * releases also ship per-registry extracts that repeat the same companies under a second
 * source name; including them is what turns 495,030 entities into 814,315. */
const KEEP = new Set(['Offshore Leaks', 'Panama Papers', 'Bahamas Leaks']);"""

OLD_PUSH = """    const sourceId = (row[cols.sourceID] || '').toLowerCase();
    let ds = DATASETS.findIndex((d) => sourceId.includes(d.source));
    if (ds < 0) ds = 0;"""

NEW_PUSH = """    const sourceId = (row[cols.sourceID] || '').trim();
    if (!KEEP.has(sourceId)) return;
    const ds = DATASETS.findIndex((d) => d.label === sourceId);
    if (ds < 0) return;"""

OLD_SHARD = """function shardKey(name) {
  const c = (name || '').trim().charAt(0).toLowerCase();
  if (c >= 'a' && c <= 'z') return c;
  if (c >= '0' && c <= '9') return c;
  return '_';
}"""

NEW_SHARD = """/* the same normalisation the worker applies when it cannot find a stored key */
function icijKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\\u0600-\\u06ff ]+/g, ' ').replace(/\\s+/g, ' ').trim();
}

function shardKey(name) {
  /* the worker normalises a query the same way before it picks a shard, so the key is
   * the first alphanumeric character: '"BALCHUG" LTD.' belongs in b. */
  const s = (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const c = s.charAt(0);
  if (c >= 'a' && c <= 'z') return c;
  if (c >= '0' && c <= '9') return c;
  return null;
}"""

OLD_KEY = """    if (!shards.has(key)) shards.set(key, []);"""
NEW_KEY = """    if (!key) return;
    if (!shards.has(key)) shards.set(key, []);"""

OLD_ROW = """      (row[cols.company_type] || '').trim(),"""
NEW_ROW = """      (row[cols.company_type] || '').trim().slice(0, 24),
      icijKey(name),"""


def main():
    s = open(PATH, encoding='utf-8').read()
    if "const KEEP = new Set(" in s and "icijKey(name)" in s:
        print('already pinned')
        return 0
    steps = [(OLD_DS, NEW_DS), (OLD_PUSH, NEW_PUSH), (OLD_SHARD, NEW_SHARD),
             (OLD_KEY, NEW_KEY), (OLD_ROW, NEW_ROW)]
    for old, new in steps:
        if old in s:
            s = s.replace(old, new, 1)
        elif new.split('\n')[0] not in s:
            print('pattern missing, apply by hand: ' + old.split('\n')[0], file=sys.stderr)
            return 2
    s = s.replace("""      datasetNames: Object.fromEntries(DATASETS.map((d, i) => [String(i), d.name])),\n""", "")
    open(PATH, 'w', encoding='utf-8').write(s)
    print('pinned')
    return 0


if __name__ == '__main__':
    sys.exit(main())
