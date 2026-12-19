#!/bin/sh
# Runs before a deploy. Any failure here refuses the deploy.
#
#   sh scripts/predeploy-check.sh
#
# What it covers:
#   test-phase-d.mjs        the name / email / phone engines and their stated limits
#   test-username.mjs       the found rule, with the impossible-handle control and a
#                           positive control that fails if a known-good handle stops being found
#   entity-resolution.mjs   the named case "Deutsche Telekom": it must resolve to the queried
#                           company, and the registry searches must agree with what was resolved
#
# The last one needs live sources. A failure there is a refusal to deploy, not a flake: the
# case it covers shipped once, on 18 December, and a reader saw a phone shop presented as
# Deutsche Telekom AG.
set -e
cd "$(dirname "$0")/.."

echo "== engines"; node tools/test-phase-d.mjs
echo "== username rule"; node tools/test-username.mjs
echo "== entity resolution (named case)"; node test/entity-resolution.mjs
echo "== guessed-domain rule"; node test/domain-guess.mjs
echo "== determinism (same input, same answer)"; node test/determinism.mjs
echo "== report budget (must complete inside it)"; node test/report-budget.mjs
echo "== rendered identity page (what a reader sees)"; python3 scripts/check-identity-render.py
echo "== all pre-deploy checks passed"
