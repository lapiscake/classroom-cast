#!/bin/sh
# Bundles app/ → dist/ and server/public/. Versioned asset names bust phone caches.
set -e
cd "$(dirname "$0")"
V=$(tr -d ' \n' < VERSION)
[ -d node_modules/pdfjs-dist ] || npm install --no-fund --no-audit >/dev/null
E=node_modules/.bin/esbuild
rm -rf dist server/public && mkdir -p dist/assets
echo "export const VERSION = '$V';   // written by build.sh" > server/src/version.js   # so the server can tell pages that are still on an old version
# pdf.js, loaded on demand; its folder name carries its own version (assets are cached for a year)
P=node_modules/pdfjs-dist
PB="/assets/pdfjs-$(node -p "require('./$P/package.json').version")/"
mkdir -p "dist$PB"
cp "$P/legacy/build/pdf.min.mjs" "$P/legacy/build/pdf.worker.min.mjs" "$P/LICENSE" "dist$PB"
cp -R "$P/cmaps" "$P/standard_fonts" "$P/wasm" "dist$PB"
for p in present capture link watch; do
  "$E" app/js/$p/main.js --bundle --format=iife --minify --log-level=warning --define:APP_VERSION="\"$V\"" --define:PDF_BASE="\"$PB\"" --outfile="dist/assets/$p.$V.js"
  "$E" app/css/$p.css --bundle --minify --log-level=warning --outfile="dist/assets/$p.$V.css"
done
# The versions deployed before this one (deploy.sh keeps them): a page loaded while an update is going out still finds its files
for d in .deployed/*/; do [ -d "$d" ] && [ "$d" != ".deployed/$V/" ] && cp "$d"* dist/assets/; done || true
rw() { sed -e "s#href=\"css/$2.css\"#href=\"/assets/$2.$V.css\"#" -e "s#<script type=\"module\" src=\"js/$2/main.js\"></script>#<script defer src=\"/assets/$2.$V.js\"></script>#" "app/$1" > "dist/$1"
       grep -q "$2.$V.js" "dist/$1" && grep -q "$2.$V.css" "dist/$1" || { echo "build.sh: could not rewrite $1"; exit 1; }; }
rw index.html present
rw c.html capture
rw l.html link
rw v.html watch
cp -R app/favicon.svg app/manifest.webmanifest app/og.png app/icons dist/
cat > dist/_headers <<'H'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' wss: ws: https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/manifest.webmanifest
  Content-Type: application/manifest+json
H
cp -R dist server/public
echo "Built Cast v$V → dist/ and server/public/"
