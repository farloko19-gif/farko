#!/usr/bin/env python3
"""Apply the ICIJ person rule to parts/22.js, idempotently.

Rule: a hit that is a natural person gets only the bare name match, the dataset and
the ICIJ node link, with the line that a name match is not an identification. Companies
keep the full treatment. No addresses, officers or relationships exist in the index at
all, and none are added here.

Run it after every new zip lands:  python3 scripts/apply-icij-person-rule.py
It rebuilds public/_worker.js when it changes anything.
"""
import glob
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PART = os.path.join(ROOT, 'parts', '22.js')

OLD_HITS = """      hits.push({ name: e[0], jurisdiction: e[1] || null, nodeId: e[2], dataset: (shard.datasets || {})[String(e[3])] || null, type: e[4] || null });
      if (hits.length >= 5) break;
    }
    const facts = hits.slice(0, 3).map((h) => cf('offshore', 'entity in the ICIJ database', h.name + ' · ' + (h.jurisdiction || '') + ' · ' + (h.dataset || '') + ' · node ' + h.nodeId));"""

NEW_HITS = """      hits.push({ name: e[0], jurisdiction: e[1] || null, nodeId: e[2], dataset: (shard.datasets || {})[String(e[3])] || null, type: e[4] || null });
      if (hits.length >= 5) break;
    }
    /* A person and a company are not shown the same way. The index carries companies,
       but an entity record can still name a natural person, and a person must never be
       assembled into a profile here: no jurisdiction, no address, no officer, no
       relationship, only the bare name match and the node link. When the type is silent
       the name is tested for a corporate marker, and anything that reads like a person
       is treated as one. */
    const CORP = /\\b(ltd|limited|inc|llc|llp|plc|corp|corporation|company|co|gmbh|ag|sa|nv|bv|ab|oy|sarl|srl|spa|trust|foundation|anstalt|establishment|holdings?|group|partners?|associates?|ventures?|capital|bank|fund)\\b/i;
    for (const h of hits) h.person = /individual|natural person|person/i.test(String(h.type || '')) || !CORP.test(String(h.name || '').replace(/\./g, ''));
    const nodeUrl = (h) => 'https://offshoreleaks.icij.org/nodes/' + encodeURIComponent(String(h.nodeId || ''));
    const facts = hits.slice(0, 3).map((h) => (h.person
      ? cf('offshore', 'a name match, not an identification', h.name + ' · ' + (h.dataset || 'the published files') + ' · ' + nodeUrl(h))
      : cf('offshore', 'entity in the ICIJ database', h.name + ' · ' + (h.jurisdiction || '') + ' · ' + (h.dataset || '') + ' · node ' + h.nodeId + ' · ' + nodeUrl(h))));"""

OLD_NOTE = """        ? 'attribution: data from the ICIJ Offshore Leaks Database, licensed ODbL (database) and CC BY-SA (contents). an appearance is not wrongdoing: it means the name is in the published files.'"""

NEW_NOTE = """        ? 'attribution: data from the ICIJ Offshore Leaks Database, licensed ODbL (database) and CC BY-SA (contents). an appearance is not wrongdoing: it means the name is in the published files. a name match is not an identification: nothing here establishes that a listed name is this person or this company.'"""


def main():
    src = open(PART, encoding='utf-8').read()
    if 'a name match is not an identification' in src:
        print('already applied')
        return 0
    for old, new in ((OLD_HITS, NEW_HITS), (OLD_NOTE, NEW_NOTE)):
        if old not in src:
            print('pattern not found; parts/22.js has changed shape, apply by hand', file=sys.stderr)
            return 2
        src = src.replace(old, new, 1)
    open(PART, 'w', encoding='utf-8').write(src)

    parts = sorted(glob.glob(os.path.join(ROOT, 'parts', '*.js')))
    bundle = ''.join(open(p, encoding='utf-8').read() for p in parts)
    out = os.path.join(ROOT, 'public', '_worker.js')
    open(out, 'w', encoding='utf-8').write(bundle)
    check = subprocess.run(['node', '--check', out])
    if check.returncode != 0:
        print('bundle does not parse', file=sys.stderr)
        return 3
    print('applied; bundle rebuilt from %d parts' % len(parts))
    return 0


if __name__ == '__main__':
    sys.exit(main())
