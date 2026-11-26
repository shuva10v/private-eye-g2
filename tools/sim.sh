#!/bin/sh
# Drive the Even Hub simulator over its automation API.
# Usage: tools/sim.sh ping | console | clear | up | down | click | double_click ...
PORT=${SIM_PORT:-9899}
B="http://127.0.0.1:$PORT/api"
for a in "$@"; do
  case "$a" in
    ping) curl -s --retry-connrefused --retry 30 --retry-delay 1 "$B/ping"; echo ;;
    console) curl -s "$B/console" ;;
    clear) curl -s -X DELETE "$B/console" >/dev/null ;;
    *) curl -s -X POST "$B/input" -H 'Content-Type: application/json' -d "{\"action\":\"$a\"}" >/dev/null
       python3 -c 'import time; time.sleep(0.15)' ;;
  esac
done
