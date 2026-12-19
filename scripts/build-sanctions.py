#!/usr/bin/env python3
"""Build public/sanctions/ofac.json from the OFAC SDN and UN consolidated lists.

Inputs are free and need no key. Output shape and gates are documented in
HANDOVER-sanctions-refresh.md. Exit code 0 means every gate passed and the new
index was written; any other code means nothing was written and the old index
stays as it is.

usage:
  python3 scripts/build-sanctions.py            # reuse cached inputs if present
  python3 scripts/build-sanctions.py --fetch    # download all four inputs first
"""
import csv
import datetime
import io
import json
import os
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.cache')
OUT = os.path.join(ROOT, 'public', 'sanctions', 'ofac.json')
UA = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/120 Safari/537.36')

INPUTS = {
    'sdn.csv': 'https://www.treasury.gov/ofac/downloads/sdn.csv',
    'alt.csv': 'https://www.treasury.gov/ofac/downloads/alt.csv',
    'add.csv': 'https://www.treasury.gov/ofac/downloads/add.csv',
    'un.xml': 'https://scsanctions.un.org/resources/xml/en/consolidated.xml',
}

MIN_ENTRIES = 19000
MIN_UN_ENTRIES = 900
MAX_ALIASES = 8
MAX_ADDRESSES = 3


def fail(msg):
    print('GATE FAILED: ' + msg, file=sys.stderr)
    sys.exit(2)


def fetch(name, url):
    path = os.path.join(CACHE, name)
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=180) as r:
        data = r.read()
    if not data:
        fail('input %s came back empty from %s' % (name, url))
    with open(path, 'wb') as f:
        f.write(data)
    return path


def local(name):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return None
    return path


def sanction_key(s):
    """The worker's sanctionKey(): lowercase, punctuation to spaces, collapse, trim.
    The index carries these precomputed so a cold isolate does not have to normalise
    20,625 entries inside its CPU budget."""
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9\u0600-\u06ff ]+', ' ', str(s or '').lower())).strip()


def clean(v):
    v = (v or '').strip().strip('"').strip()
    if v in ('-0-', '-0- '):
        return ''
    return v


def read_csv(path):
    with open(path, 'r', encoding='utf-8', errors='replace', newline='') as f:
        return list(csv.reader(f))


def ofac_entries():
    sdn_p, alt_p, add_p = local('sdn.csv'), local('alt.csv'), local('add.csv')
    for p in (sdn_p, alt_p, add_p):
        if p is None:
            fail('a cached OFAC input is missing; run with --fetch')

    aliases, addresses = {}, {}
    for row in read_csv(alt_p):
        if len(row) < 4:
            continue
        key = clean(row[0])
        name = clean(row[3])
        if key and name:
            aliases.setdefault(key, []).append(name)
    for row in read_csv(add_p):
        if len(row) < 5:
            continue
        key = clean(row[0])
        parts = [clean(row[2]), clean(row[3]), clean(row[4])]
        addr = ', '.join([p for p in parts if p])
        if key and addr:
            addresses.setdefault(key, []).append(addr)

    out = []
    for row in read_csv(sdn_p):
        if len(row) < 4:
            continue
        ent = clean(row[0])
        name = clean(row[1])
        if not ent or not name:
            continue
        out.append({
            'id': ent,
            'n': name,
            't': clean(row[2]).lower(),
            'p': clean(row[3]),
            'al': aliases.get(ent, [])[:MAX_ALIASES],
            'ad': addresses.get(ent, [])[:MAX_ADDRESSES],
        })
    return out


def text_of(node, tag):
    el = node.find(tag)
    if el is None or el.text is None:
        return ''
    return el.text.strip()


def un_entries():
    p = local('un.xml')
    if p is None:
        fail('the cached UN input is missing; run with --fetch')
    with open(p, 'rb') as f:
        raw = f.read()
    root = ET.fromstring(raw)
    out = []
    for container, kind in (('INDIVIDUALS', 'individual'), ('ENTITIES', 'entity')):
        holder = root.find(container)
        if holder is None:
            continue
        for node in holder:
            names = [text_of(node, 'FIRST_NAME'), text_of(node, 'SECOND_NAME'),
                     text_of(node, 'THIRD_NAME'), text_of(node, 'FOURTH_NAME')]
            primary = ' '.join([n for n in names if n]).strip()
            if not primary:
                primary = text_of(node, 'NAME')
            if not primary:
                continue
            al = []
            for tag in ('INDIVIDUAL_ALIAS', 'ENTITY_ALIAS'):
                for a in node.findall(tag):
                    v = text_of(a, 'ALIAS_NAME')
                    if v and v not in al and v != primary:
                        al.append(v)
            ad = []
            for tag in ('INDIVIDUAL_ADDRESS', 'ENTITY_ADDRESS'):
                for a in node.findall(tag):
                    parts = [text_of(a, 'STREET'), text_of(a, 'CITY'),
                             text_of(a, 'STATE_PROVINCE'), text_of(a, 'COUNTRY')]
                    v = ', '.join([x for x in parts if x])
                    if v and v not in ad:
                        ad.append(v)
            dataid = text_of(node, 'DATAID') or text_of(node, 'REFERENCE_NUMBER')
            out.append({
                'id': 'u' + (dataid or primary),
                'n': primary,
                't': 'UN ' + kind,
                'p': text_of(node, 'UN_LIST_TYPE'),
                'al': al[:MAX_ALIASES],
                'ad': ad[:MAX_ADDRESSES],
            })
    return out


def main():
    if '--fetch' in sys.argv:
        os.makedirs(CACHE, exist_ok=True)
        for name, url in INPUTS.items():
            path = fetch(name, url)
            print('fetched %-9s %10d bytes' % (name, os.path.getsize(path)))
    else:
        missing = [n for n in INPUTS if local(n) is None]
        if missing:
            fail('cached inputs missing (%s); run with --fetch' % ', '.join(missing))

    for name in INPUTS:
        size = os.path.getsize(os.path.join(CACHE, name))
        print('input %-9s %10d bytes' % (name, size))
        if size == 0:
            fail('input %s is empty' % name)

    entries = ofac_entries() + un_entries()
    for e in entries:
        e['k'] = sanction_key(e['n'])
        e['ak'] = [sanction_key(a) for a in e['al']]
        e['adk'] = [sanction_key(a) for a in e['ad']]
    un_count = sum(1 for e in entries if e['t'].startswith('UN '))
    print('entries %d (ofac %d, un %d)' % (len(entries), len(entries) - un_count, un_count))

    if len(entries) <= MIN_ENTRIES:
        fail('entry count %d is not above %d' % (len(entries), MIN_ENTRIES))
    if un_count <= MIN_UN_ENTRIES:
        fail('UN entry count %d is not above %d' % (un_count, MIN_UN_ENTRIES))

    today = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d')
    doc = {
        'generated': today,
        'lists': ['OFAC SDN (US Treasury)', 'UN Security Council consolidated'],
        'entries': entries,
    }
    body = json.dumps(doc, ensure_ascii=False, separators=(',', ':'))

    # re-parse what we are about to write: valid JSON, dated today, big enough
    check = json.loads(body)
    if check.get('generated') != today:
        fail('generated date %r is not today (%s)' % (check.get('generated'), today))
    if len(check.get('entries', [])) <= MIN_ENTRIES:
        fail('re-parsed entry count is too low')

    tmp = OUT + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(body)
    os.replace(tmp, OUT)
    print('wrote %s %d bytes, generated %s' % (OUT, os.path.getsize(OUT), today))

    # A small sibling file for the pages: the index itself is 6 MB and no page should
    # pull it just to say how old the list is. Same numbers, written in the same pass,
    # so the state file cannot disagree with the index it describes.
    state = {
        'generated': today,
        'entries': len(check.get('entries', [])),
        'un': un_count,
        'lists': doc['lists'],
        'bytes': os.path.getsize(OUT),
        'builtAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    }
    state_path = os.path.join(os.path.dirname(OUT), 'state.json')
    tmp = state_path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(state, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, state_path)
    print('wrote %s %s' % (state_path, json.dumps(state)))


if __name__ == '__main__':
    main()
