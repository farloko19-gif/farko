#!/usr/bin/env bash
# Bundle completeness guard. Run before ANY deploy (zip or refresh).
#
#   scripts/check-bundle.sh            check public/ against the live site
#   scripts/check-bundle.sh --quiet    only print failures
#
# A bundle that is smaller than what is already live is a blocker, not a deploy:
# the 2026-12-18 22:25 zip shipped an empty public/icij and deploying it as-is
# would have deleted all 37 offshore shards (and it did not carry the sanctions
# index either). Pages returns 200 for the page either way, so the site would
# have looked healthy while answering nothing.
#
# Rule enforced: every bulk asset that is live must be present locally and not
# materially smaller. Nothing is copied across by hand to satisfy this.
#
# Exit: 0 complete · 5 incomplete (do not deploy) · 6 live site unreadable
set -uo pipefail

QUIET=0
[ "${1:-}" = "--quiet" ] && QUIET=1
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE" || exit 1
BASE=https://shadowmap-bod.pages.dev

say() { [ "$QUIET" = 1 ] || echo "$*"; }
bad() { echo "BLOCKER: $*"; }

PROBLEMS=0
UNREADABLE=0

# --- the engine checks, before anything else -------------------------------
# A test that exists is not a test that protects anything. predeploy-check.sh runs the
# name/email/phone engines, the username rule with both controls, and the named entity
# case; a failure here refuses the deploy just like an incomplete bundle.
if [ -x scripts/predeploy-check.sh ] || [ -f scripts/predeploy-check.sh ]; then
  if ! sh scripts/predeploy-check.sh > /tmp/shadowmap-predeploy.log 2>&1; then
    bad "predeploy-check.sh failed; the deploy is refused"
    tail -20 /tmp/shadowmap-predeploy.log | sed 's/^/    /'
    PROBLEMS=1
  else
    say "predeploy checks passed"
  fi
else
  bad "scripts/predeploy-check.sh is missing; the deploy is refused"
  PROBLEMS=1
fi

# --- offshore shards: 0-9, a-z, other (37 files) ------------------------------
SHARDS="0 1 2 3 4 5 6 7 8 9 a b c d e f g h i j k l m n o p q r s t u v w x y z other"
for s in $SHARDS; do
  f="public/icij/$s.json"
  # HEAD does not report a length on Pages; a plain GET does, and 40 MB total is
  # nothing for a check that runs once per deploy.
  probe=$(curl -s -o /dev/null -w '%{http_code} %{size_download}' --max-time 60 "$BASE/icij/$s.json" 2>/dev/null)
  lcode=${probe%% *}
  lsize=${probe##* }
  if [ "$lcode" != "200" ]; then
    bad "live /icij/$s.json answers $lcode - cannot compare, refusing to judge"
    UNREADABLE=1
    continue
  fi
  if [ ! -f "$f" ]; then
    bad "missing local public/icij/$s.json (live serves ${lsize:-?} bytes)"
    PROBLEMS=1
    continue
  fi
  nsize=$(stat -c%s "$f")
  if [ -n "${lsize:-}" ] && [ "$lsize" -gt 0 ] && [ "$nsize" -lt $(( lsize * 9 / 10 )) ]; then
    bad "public/icij/$s.json is $nsize bytes, live serves $lsize - bundle is smaller"
    PROBLEMS=1
  fi
done

# --- sanctions index ---------------------------------------------------------
if [ ! -f public/sanctions/ofac.json ]; then
  bad "missing public/sanctions/ofac.json (the screening index)"
  PROBLEMS=1
else
  python3 - <<'PY' || PROBLEMS=1
import json, sys
try:
    d = json.load(open('public/sanctions/ofac.json'))
except Exception as e:
    print('BLOCKER: public/sanctions/ofac.json unreadable: %s' % e); sys.exit(1)
n = len(d.get('entries') or [])
un = sum(1 for e in (d.get('entries') or []) if str(e.get('t','')).startswith('UN '))
if n <= 19000:
    print('BLOCKER: sanctions index has %d entries (gate is >19000)' % n); sys.exit(1)
if un <= 900:
    print('BLOCKER: sanctions index has %d UN entries (gate is >900)' % un); sys.exit(1)
if not d.get('generated'):
    print('BLOCKER: sanctions index has no generated date'); sys.exit(1)
PY
fi

# the live index must not hold materially more entries than this bundle does
if [ -f public/sanctions/ofac.json ]; then
  curl -s --max-time 60 "$BASE/sanctions/ofac.json" -o /tmp/shadowmap-live-ofac.json 2>/dev/null
  counts=$(python3 - <<'PY2'
import json
try:
    live = json.load(open('/tmp/shadowmap-live-ofac.json'))
    local = json.load(open('public/sanctions/ofac.json'))
    print(len(live['entries']), len(local['entries']))
except Exception:
    print('0 0')
PY2
)
  ln=${counts%% *}; lc=${counts##* }
  if [ "${ln:-0}" -gt 0 ] && [ "${lc:-0}" -lt $(( ln * 98 / 100 )) ]; then
    bad "sanctions index has $lc entries, live serves $ln - bundle is thinner"
    PROBLEMS=1
  fi
fi

# --- monitor feed ------------------------------------------------------------
if [ ! -f public/monitor/feed.json ]; then
  bad "missing public/monitor/feed.json"
  PROBLEMS=1
else
  python3 -c "import json;d=json.load(open('public/monitor/feed.json'));assert d.get('generated') and len(d.get('items') or [])>0" 2>/dev/null \
    || { bad "public/monitor/feed.json is not a usable feed"; PROBLEMS=1; }
fi

if [ "$PROBLEMS" = 0 ] && [ "$UNREADABLE" = 0 ]; then
  say "bundle complete: 37 shards, sanctions index and monitor feed all present and not smaller than live"
  exit 0
fi
[ "$UNREADABLE" = 1 ] && echo "live site could not be read for some shards; treat the bundle as unverified and do not deploy"
echo "DO NOT DEPLOY: bundle is incomplete or unverified"
exit 5
