#!/bin/bash
# ops/refresh.sh [--local] CID [CID ...]: refresh these targets here, then on the LAN server.
#   here     ops/run.sh one T=CID,...   new inputs (offline extract incl. local fits such as ../Change3, the DRO-A/B
#            custody states of ../droab-dynamics, catalog), these targets' states, the page; in the last build's window,
#            so every other target stays as built
#   server   ops/server/deploy.sh one CID ...   the project (code, hand-kept inputs) and the sibling inputs, then the
#            same make one in the server's own window
# Prints one line per target, any notes and the drawn count for each machine; full logs: work/logs/one-<date>.log.
# --local, or no server configured (no ./local-server, no CLE_SERVER): here only. The page is not published
# (make publish) and nothing else is checked: the reports, tests and browser tests are the daily / weekly runs'.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
here_only=0; cids=()
for a in "$@"; do
  case $a in
    --local) here_only=1 ;;
    *[!a-z0-9-]*|'') echo "usage: ops/refresh.sh [--local] CID [CID ...]  (cids: catalog/master_list.tsv)" >&2; exit 2 ;;
    *) cids+=("$a") ;;
  esac
done
[ ${#cids[@]} -gt 0 ] || { echo "usage: ops/refresh.sh [--local] CID [CID ...]  (cids: catalog/master_list.tsv)" >&2; exit 2; }
T=$(IFS=,; echo "${cids[*]}")
echo "== here"
CLE_QUIET=1 "$ROOT/ops/run.sh" one T="$T"
if [ $here_only = 1 ] || { [ -z "${CLE_SERVER:-}" ] && [ ! -f "$ROOT/local-server" ]; }; then
  echo "== server: skipped"; exit 0
fi
echo "== server"
exec "$ROOT/ops/server/deploy.sh" one "${cids[@]}"
