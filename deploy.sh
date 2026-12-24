#!/bin/sh
# Build + deploy Worker. First time: (cd server && npx wrangler login)
set -e
cd "$(dirname "$0")"
V=$(tr -d ' \n' < VERSION)
grep -q "^## $V " CHANGELOG.md || { echo "CHANGELOG.md has no '## $V' entry."; exit 1; }
[ -d server/node_modules ] || (cd server && npm install --no-fund --no-audit)
./build.sh
(cd server && npx wrangler deploy)
