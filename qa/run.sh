#!/bin/sh
# Cast QA: HTTP contract, security checklist, WebSocket, expiry, and a two-browser end-to-end run.
#   ./qa/run.sh                          test a local server (cd server && npx wrangler dev)
#   ./qa/run.sh https://cast.example/    test a deployed site (export QA_TOKEN=... or put it in server/.qa-token)
#   ./qa/run.sh "" api ws                run only some tests
# Needs Google Chrome. Logs and screenshots go to qa/out/. expiry.mjs SKIPs unless the server runs with a small QA_TTL_MS.
cd "$(dirname "$0")"
export U="${1:-http://127.0.0.1:8787/}"; [ $# -gt 0 ] && shift
case "$U" in *127.0.0.1*|*localhost*) T=$(sed -n 's/^QA_TOKEN=//p' ../server/.dev.vars 2>/dev/null | tr -d '"\r') ;; *) T=$(cat ../server/.qa-token 2>/dev/null) ;; esac
[ -n "$QA_TOKEN" ] || export QA_TOKEN="$T"
[ -n "$QA_TOKEN" ] || { echo "No QA_TOKEN (set it in server/.dev.vars or export QA_TOKEN)"; exit 1; }
export npm_config_cache="$(pwd)/../.npm-cache"
[ -d node_modules ] || npm install --no-fund --no-audit >/dev/null
mkdir -p out; fail=0
TESTS="${*:-api ws security v04api expiry e2e presenter v04ui activity v06 modes addimage v11 gallery pdf watch follow notes lesson pen panels undo live keep fixes steady view phonepdf devices link}"   # devices last: it spends the join-code lookup budget for this IP
for t in $TESTS; do
  r=$(node $t.mjs "$(pwd)/out" 2>&1); code=$?
  printf "%s\n" "$r" > out/log_$t.txt
  p=$(printf "%s\n" "$r" | grep -c '^PASS'); f=$(printf "%s\n" "$r" | grep -c '^FAIL'); s=$(printf "%s\n" "$r" | grep -c '^SKIP')
  crash=$(printf "%s\n" "$r" | grep -E '^Error|Error:|PAGEERROR' | head -1)
  printf '%-9s %3s pass  %s fail  %s skip  %s\n' "$t" "$p" "$f" "$s" "$crash"
  printf "%s\n" "$r" | grep -E '^(FAIL|SELECTOR)'
  if [ "$f" -gt 0 ] || [ -n "$crash" ] || { [ $code -ne 0 ] && [ "$s" -eq 0 ]; } || { [ "$p" -eq 0 ] && [ "$s" -eq 0 ]; }; then fail=1; fi
done
[ $fail -eq 0 ] && echo "ALL PASSED" || { echo "SOME CHECKS FAILED (logs: qa/out/log_*.txt)"; exit 1; }
