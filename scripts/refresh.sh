#!/usr/bin/env bash
# FARKO asset refresh, run off-edge and deployed to the shadowmap Pages project.
#
#   sanctions index  public/sanctions/ofac.json   rebuilt every run it is asked for
#   monitor feed     public/monitor/feed.json     GDELT, 12 h staleness gate in the worker
#   offshore index   public/icij/*.json           rebuilt only when the ICIJ archive moves
#
# A part that fails its build is never shipped: the deployed file stays live and the
# worker reports its age. Nothing is written until every gate for that part passes.
#
#   scripts/refresh.sh                 sanctions + feed (+ offshore if the archive moved)
#   scripts/refresh.sh --feed          feed only
#   scripts/refresh.sh --sanctions     sanctions only
#   scripts/refresh.sh --icij          offshore check only
#   scripts/refresh.sh --no-deploy     build and gate only, touch nothing live
#
# Exit: 0 ok · 2 a build/gate failed · 3 deploy failed · 4 live verification failed
#       5 the bundle is smaller than the live site (blocked before deploy)
set -uo pipefail

MODE=all
DEPLOY=1
for a in "$@"; do
  case "$a" in
    --feed) MODE=feed ;;
    --sanctions) MODE=sanctions ;;
    --icij) MODE=icij ;;
    --all) MODE=all ;;
    --no-deploy) DEPLOY=0 ;;
    *) echo "unknown argument: $a" >&2; exit 64 ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE" || exit 1
STATE="$HOME/.local/state/shadowmap"
mkdir -p "$STATE"
LOG="$STATE/refresh.log"
ENVF="$HOME/.config/shadowmap/env"
[ -f "$ENVF" ] && { set -a; . "$ENVF"; set +a; }
export CI=true
BASE=https://shadowmap-bod.pages.dev
ICIJ_ARCHIVE='https://offshoreleaks-data.icij.org/offshoreleaks/csv/full-oldb.LATEST.zip'
ICIJ_STATE="$STATE/icij-archive-date.txt"

log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" | tee -a "$LOG"; }
live_json() { curl -s --max-time 30 "$BASE/$1?cb=$(date +%s)"; }

log "refresh start mode=$MODE deploy=$DEPLOY"

BUILT=""
FAILED=""
SKIPPED=""
WANT_SAN=0; WANT_FEED=0; WANT_ICIJ=0
case "$MODE" in
  all) WANT_SAN=1; WANT_FEED=1; WANT_ICIJ=1 ;;
  sanctions) WANT_SAN=1 ;;
  feed) WANT_FEED=1 ;;
  icij) WANT_ICIJ=1 ;;
esac

if [ "$WANT_SAN" = 1 ]; then
  if python3 scripts/build-sanctions.py --fetch >>"$LOG" 2>&1; then
    SAN_DATE=$(python3 -c "import json;print(json.load(open('public/sanctions/ofac.json'))['generated'])")
    SAN_SIZE=$(stat -c%s public/sanctions/ofac.json)
    SAN_ENTRIES=$(python3 -c "import json;print(len(json.load(open('public/sanctions/ofac.json'))['entries']))")
    log "sanctions built generated=$SAN_DATE entries=$SAN_ENTRIES size=$SAN_SIZE"
    BUILT="$BUILT sanctions"
  else
    log "SANCTIONS BUILD FAILED: fetch or a gate did not pass; the deployed index is untouched"
    FAILED="$FAILED sanctions"
  fi
fi

if [ "$WANT_FEED" = 1 ]; then
  FEED_OK=0
  # one run, one retry, both inside the builder. Sleeping 30/60/90 seconds here held the whole
  # build open for a third party's rate limit, and on a bad hour the refresh did not happen at
  # all. A failure now writes only the state file, leaves the stored feed untouched, and the
  # page names the source as unread with the time it last answered.
  if node --dns-result-order=ipv4first tools/build-monitor.mjs >>"$LOG" 2>&1; then FEED_OK=1; fi
  if [ "$FEED_OK" = 1 ]; then
    FEED_GEN=$(python3 -c "import json;print(json.load(open('public/monitor/feed.json'))['generated'])")
    FEED_ITEMS=$(python3 -c "import json;print(len(json.load(open('public/monitor/feed.json'))['items']))")
    FEED_SIZE=$(stat -c%s public/monitor/feed.json)
    log "feed built generated=$FEED_GEN items=$FEED_ITEMS size=$FEED_SIZE"
    BUILT="$BUILT feed"
  else
    log "FEED NOT WRITTEN: the builder failed after its one retry; the deployed feed is untouched and the page names the source as unread, never as quiet"
    FAILED="$FAILED feed"
  fi
fi

if [ "$WANT_ICIJ" = 1 ]; then
  BUILDER=""
  [ -f tools/build-icij.py ] && BUILDER="python3 tools/build-icij.py"
  [ -f tools/build-icij.mjs ] && BUILDER="node tools/build-icij.mjs"
  if [ -z "$BUILDER" ]; then
    log "ICIJ SKIPPED: no tools/build-icij.* in this copy, so the offshore index was not checked"
    SKIPPED="$SKIPPED icij(no-builder)"
  else
    ARCH_DATE=$(curl -sI --max-time 40 -A 'Mozilla/5.0' "$ICIJ_ARCHIVE" | tr -d '\r' | awk 'tolower($1)=="last-modified:"{print $4" "$3" "$2}')
    ARCH_ISO=$(date -u -d "$ARCH_DATE" +%Y-%m-%d 2>/dev/null || echo unknown)
    PREV=$(cat "$ICIJ_STATE" 2>/dev/null || echo none)
    if [ "$ARCH_ISO" != unknown ] && [ "$ARCH_ISO" = "$PREV" ]; then
      log "icij archive unchanged since $PREV; offshore index left as it is"
    elif $BUILDER >>"$LOG" 2>&1; then
      ICIJ_GEN=$(python3 -c "import json;print(json.load(open('public/icij/0.json'))['generated'])")
      ICIJ_SHARDS=$(ls public/icij/*.json | wc -l)
      log "icij built generated=$ICIJ_GEN shards=$ICIJ_SHARDS archive=$ARCH_ISO"
      echo "$ARCH_ISO" > "$ICIJ_STATE"
      python3 scripts/write-icij-state.py >>"$LOG" 2>&1 || log "icij state summary failed; the pages will say the index size is unknown"
      BUILT="$BUILT icij"
    else
      log "ICIJ BUILD FAILED: the deployed offshore shards are untouched"
      FAILED="$FAILED icij"
    fi
  fi
fi

[ -n "$FAILED" ] && log "parts failed:$FAILED"
[ -n "$SKIPPED" ] && log "parts skipped:$SKIPPED"
[ -z "$BUILT" ] && { log "nothing built; not deploying"; [ -n "$FAILED" ] && exit 2; exit 0; }

if [ "$DEPLOY" = 0 ]; then
  log "no-deploy run: built$BUILT, nothing touched live"
  [ -n "$FAILED" ] && exit 2
  exit 0
fi

# A bundle smaller than what is live is a blocker, never a deploy: on 2026-12-18 a zip
# arrived with an empty public/icij and would have deleted 37 shards. Nothing is copied
# across by hand to get past this.
if ! scripts/check-bundle.sh >>"$LOG" 2>&1; then
  log "BUNDLE INCOMPLETE: not deploying. See the check-bundle lines above."
  exit 5
fi

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] || [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  log "MISSING CREDENTIAL: Cloudflare token/account unavailable; built$BUILT but deployed nothing"
  exit 3
fi

if ! npx wrangler pages deploy public --project-name shadowmap --branch main --commit-dirty=true >>"$LOG" 2>&1; then
  log "DEPLOY FAILED: nothing new went live"
  exit 3
fi
log "deployed$BUILT"

VERIFY_FAILED=""
case " $BUILT " in
  *" sanctions "*)
    for i in 1 2 3 4 5; do
      sleep 5
      live_json sanctions/ofac.json > /tmp/shadowmap-live-index.json
      LSIZE=$(stat -c%s /tmp/shadowmap-live-index.json 2>/dev/null || echo 0)
      LDATE=$(python3 -c "import json;print(json.load(open('/tmp/shadowmap-live-index.json'))['generated'])" 2>/dev/null || echo unreadable)
      if [ "$LDATE" = "$SAN_DATE" ] && [ "$LSIZE" -gt 3000000 ]; then
        log "VERIFIED index live generated=$LDATE size=$LSIZE"; break
      fi
      log "verify attempt $i: live index generated=$LDATE size=$LSIZE"
      [ "$i" = 5 ] && VERIFY_FAILED="$VERIFY_FAILED index"
    done
    ;;
esac

case " $BUILT " in
  *" feed "*)
    for i in 1 2 3 4 5; do
      sleep 5
      live_json monitor/feed.json > /tmp/shadowmap-live-feed.json
      LGEN=$(python3 -c "import json;print(json.load(open('/tmp/shadowmap-live-feed.json'))['generated'])" 2>/dev/null || echo unreadable)
      LITEMS=$(python3 -c "import json;print(len(json.load(open('/tmp/shadowmap-live-feed.json'))['items']))" 2>/dev/null || echo 0)
      if [ "$LGEN" = "$FEED_GEN" ] && [ "$LITEMS" -gt 20 ]; then
        log "VERIFIED feed live generated=$LGEN items=$LITEMS"; break
      fi
      log "verify attempt $i: live feed generated=$LGEN items=$LITEMS"
      [ "$i" = 5 ] && VERIFY_FAILED="$VERIFY_FAILED feed"
    done
    ;;
esac

case " $BUILT " in
  *" icij "*)
    live_json icij/0.json > /tmp/shadowmap-live-icij.json
    LIGEN=$(python3 -c "import json;print(json.load(open('/tmp/shadowmap-live-icij.json'))['generated'])" 2>/dev/null || echo unreadable)
    if [ "$LIGEN" = "$ICIJ_GEN" ]; then log "VERIFIED icij live generated=$LIGEN"
    else log "verify failed: live icij generated=$LIGEN, built $ICIJ_GEN"; VERIFY_FAILED="$VERIFY_FAILED icij"; fi
    ;;
esac

# the live index's age is always stated, so a stale one can never pass unnoticed
live_json sanctions/ofac.json > /tmp/shadowmap-live-index.json 2>/dev/null
python3 - <<'PY' 2>/dev/null | while read -r line; do log "$line"; done
import json, datetime
try:
    d = json.load(open('/tmp/shadowmap-live-index.json'))
    gen = datetime.date.fromisoformat(d['generated'])
    age = (datetime.datetime.now(datetime.timezone.utc).date() - gen).days
    print('live index age %d day(s), generated %s, %d entries' % (age, d['generated'], len(d['entries'])))
except Exception as e:
    print('live index unreadable: %s' % e)
PY

if [ -n "$VERIFY_FAILED" ]; then log "VERIFY FAILED for:$VERIFY_FAILED"; exit 4; fi
if [ -n "$FAILED" ]; then log "refresh finished with failed parts:$FAILED (deployed$BUILT)"; exit 2; fi
log "refresh ok$BUILT"
exit 0
