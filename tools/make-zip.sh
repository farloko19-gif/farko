#!/bin/sh
# Builds the deploy archive: the complete public/ tree plus the source that produced it.
# node_modules, .git and .wrangler are build leftovers, not site files.
set -e
cd "$(dirname "$0")/.."
node tools/deploy-artifact.mjs build
STAMP=$(date +%Y%m%d-%H%M)
OUT="/downloads/shadowmap-deploy-$STAMP.zip"
rm -f "$OUT"
zip -qr "$OUT" . -x ".git/*" -x "node_modules/*" -x ".wrangler/*" -x "*.zip" -x ".DS_Store"
echo "$OUT"
ls -l "$OUT" | awk '{print $5" bytes"}'
