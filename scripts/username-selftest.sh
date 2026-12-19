#!/usr/bin/env bash
# Username-module acceptance test: a real handle and a handle that cannot exist.
#
# The control handle is the point. A module that reports "found" for a handle that
# cannot exist anywhere is not reporting a profile, it is reporting an HTTP 200.
# This runs every batch for both handles and fails if the control finds anything.
#
#   scripts/username-selftest.sh [real-handle] [control-handle] [--max-batches N]
#
# Exit 0 clean · 1 the control handle found sites · 2 a request failed
set -uo pipefail

BASE=https://shadowmap-bod.pages.dev
REAL="${1:-osama118maro}"
CTRL="${2:-zzqq7x9k2m}"
MAX=999
for a in "$@"; do
  case "$a" in --max-batches) shift;; esac
done
while [ $# -gt 0 ]; do
  if [ "$1" = "--max-batches" ]; then MAX="$2"; shift 2; else shift; fi
done

TMP=$(mktemp -d)
scan() { # $1 handle, $2 tag
  local handle="$1" tag="$2" from=0 n=0
  while [ "$n" -lt "$MAX" ]; do
    local out="$TMP/$tag-$from.json"
    local code
    code=$(curl -s --max-time 60 -X POST -H 'content-type: application/json' \
      -d "{\"handle\":\"$handle\",\"from\":$from,\"size\":24}" \
      "$BASE/api/username" -o "$out" -w '%{http_code}')
    if [ "$code" != "200" ]; then echo "FAIL $tag from=$from http=$code" >&2; rm -rf "$TMP"; exit 2; fi
    local next
    next=$(python3 -c "import json;print(json.load(open('$out'))['batch']['next'] or '')" 2>/dev/null)
    n=$((n+1))
    [ -z "$next" ] && break
    from="$next"
    sleep 1
  done
}

echo "scanning $REAL and control $CTRL"
scan "$REAL" real
scan "$CTRL" ctrl

python3 - "$TMP" <<'PY'
import json, glob, sys, collections
tmp = sys.argv[1]
def load(tag):
    tot = collections.Counter(); found = set(); n = 0
    for f in sorted(glob.glob(tmp + '/' + tag + '-*.json')):
        d = json.load(open(f))
        if 'sites' not in d: continue
        n += len(d['sites'])
        for s in d['sites']:
            tot[s['state']] += 1
            if s['state'] == 'found': found.add(s['name'])
    return n, tot, found
rn, rt, rf = load('real')
cn, ct, cf = load('ctrl')
print('real   %d sites: %s' % (rn, dict(rt)))
print('control %d sites: %s' % (cn, dict(ct)))
overlap = sorted(rf & cf)
print('found overlap between the two handles: %d of %d real found' % (len(overlap), len(rf)))
if overlap:
    print('  examples: ' + ', '.join(overlap[:10]))
sys.exit(1 if len(cf) else 0)
PY
rc=$?
rm -rf "$TMP"
if [ $rc -eq 0 ]; then echo "PASS: the impossible handle found nothing"; else echo "FAIL: the impossible handle found sites"; fi
exit $rc
