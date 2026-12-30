#!/bin/sh
# Build + deploy Worker. First time: (cd server && npx wrangler login)
set -e
cd "$(dirname "$0")"
V=$(tr -d ' \n' < VERSION)
grep -q "^## $V " CHANGELOG.md || { echo "CHANGELOG.md has no '## $V' entry."; exit 1; }
[ -d server/node_modules ] || (cd server && npm install --no-fund --no-audit)
./build.sh
(cd server && npx wrangler deploy)
# for build.sh: the files of the last two deployed versions
rm -rf ".deployed/$V"; mkdir -p ".deployed/$V"; cp dist/assets/*."$V".js dist/assets/*."$V".css ".deployed/$V/"
ls -1dt .deployed/*/ | tail -n +3 | while read -r d; do rm -rf "$d"; done
