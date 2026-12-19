# scripts/ — what builds the bulk artifacts, and what to check after a rebuild

These are part of the project, not a helper's scratch space. Every one of them is
idempotent and refuses rather than shipping something thin.

| script | produces | notes |
| --- | --- | --- |
| `build-sanctions.py` | `public/sanctions/ofac.json` | OFAC SDN + UN consolidated, fetched with `--fetch`. Gates: entries > 19,000, UN entries > 900, valid JSON dated today (UTC), all four inputs non-empty. Writes the file only after every gate passes. It emits the match keys `k`, `ak`, `adk` itself, so a cold isolate never normalises the list inside its CPU budget. |
| `build-icij.mjs` (in `tools/`, pinned by `patch-icij-builder.py`) | `public/icij/*.json` | ICIJ Offshore Leaks, companies only. Runs only when the archive's `Last-Modified` moves. |
| `patch-icij-builder.py` | patches `tools/build-icij.mjs` | Run after every source drop. The builder that arrives in a zip reads every entity row (a 43 MB superset) and mislabels dataset years. This pins the three-dataset filter, the live dataset order, the first-alphanumeric shard key, the 24-character company type, and the normalised key the worker reads as the sixth field. |
| `apply-icij-person-rule.py` | patches `parts/22.js`, rebuilds `public/_worker.js` | A hit that is a natural person shows only the bare name match, the dataset and the ICIJ node link, with the line that a name match is not an identification. Also run after every source drop. |
| `refresh.sh` | all of the above + deploy + verify | `--all` (sanctions, feed, offshore check), `--feed`, `--sanctions`, `--icij`, `--no-deploy`. Exit 0 ok, 2 build/gate failed, 3 deploy failed, 4 live verification failed, 5 the bundle is smaller than the live site. Scheduled 05:30 daily (all) and 11:30/17:30/23:30 (feed only), Africa/Cairo. |

| `check-bundle.sh` | nothing — it refuses | Run before **any** deploy, zip or refresh. Compares `public/icij/*` (all 37 shards, size against what the live site serves), the sanctions index (entry count against live, plus the >19,000 / >900-UN / dated gates) and the monitor feed. A bundle smaller than the live site is a blocker: exit 5, deploy nothing. `refresh.sh` calls it automatically before its own deploy. Added 2026-12-18 after a 3.4 MB zip arrived with an empty `public/icij`. |
| `write-icij-state.py` | `public/icij-state.json` | Summarises the offshore index for the pages: shards, entries, bytes, generated date. `refresh.sh` runs it after every ICIJ rebuild. `build-sanctions.py` writes its sibling `public/sanctions/state.json` (entries, UN count, lists, bytes) in the same pass as the index, so a page never pulls 6 MB to say how old the list is. |
| `username-selftest.sh` | runs every `/api/username` batch for a real handle **and** for a handle that cannot exist, then compares | Acceptance test for the username module. A module that reports "found" for an impossible handle is reporting an HTTP 200, not a profile. Exit 0 clean, 1 the control found sites, 2 a request failed. Run it before deploying any change to `parts/23.js`. |

## What must be compared after a rebuild

- **Sanctions keys.** After a rebuild, every entry's `k`/`ak`/`adk` must equal what the
  worker's `sanctionKey()` computes from `n`/`al`/`ad`. The last full check was 0 mismatches
  across 20,349 entries whose list text was unchanged.
- **ICIJ keys, against the shards actually served.** Fetch each shard from
  `https://shadowmap-bod.pages.dev/icij/<key>.json`, recompute the key with the runtime's
  function (lowercase, punctuation to spaces, collapse whitespace, trim, **no truncation**)
  and count entries whose stored sixth field differs. It must be 0. A stored key that the
  runtime cannot reproduce is a silent false negative: the entry stops matching.
- **Shard counts and size.** The published index is 495,030 entries and about 38.6 MB.
  A rebuild that lands far outside that is a superset or a truncation, not a refresh.
- **Dates.** `generated` on the sanctions index and `generated` on the monitor feed must be
  today; the worker turns an index older than 30 days into "the screening did not run on a
  stale list" and a feed older than 12 hours into "stale", never into a quiet world.
