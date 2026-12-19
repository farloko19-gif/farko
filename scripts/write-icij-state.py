#!/usr/bin/env python3
"""Summarise the offshore index for the pages.

public/icij/*.json is 40 MB across 37 shards. No page should fetch that to say how big
the index is, so this writes public/icij-state.json from the shards actually on disk:
shard count, total entries, total bytes and the generated date they carry.

    python3 scripts/write-icij-state.py
"""
import glob
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHARDS = sorted(glob.glob(os.path.join(ROOT, 'public', 'icij', '*.json')))
OUT = os.path.join(ROOT, 'public', 'icij-state.json')

if not SHARDS:
    raise SystemExit('no shards under public/icij; refusing to write a state file that says zero')

entries = 0
generated = None
total_bytes = 0
for path in SHARDS:
    total_bytes += os.path.getsize(path)
    with open(path, encoding='utf-8') as f:
        doc = json.load(f)
    entries += len(doc.get('entries') or [])
    generated = generated or doc.get('generated')

state = {
    'generated': generated,
    'shards': len(SHARDS),
    'entries': entries,
    'bytes': total_bytes,
}
tmp = OUT + '.tmp'
with open(tmp, 'w', encoding='utf-8') as f:
    json.dump(state, f, ensure_ascii=False, separators=(',', ':'))
os.replace(tmp, OUT)
print('wrote %s %s' % (OUT, json.dumps(state)))
