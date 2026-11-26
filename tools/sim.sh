#!/bin/sh
# Drive the Even Hub simulator over its automation API.
# Usage: tools/sim.sh up|down|click|double_click ... | shot <file.png> | console | ping
PORT=${SIM_PORT:-9899}
B="http://127.0.0.1:$PORT/api"
for a in "$@"; do
  case "$a" in
    ping) curl -s --retry-connrefused --retry 30 --retry-delay 1 "$B/ping"; echo ;;
    console) curl -s "$B/console" ;;
    clear) curl -s -X DELETE "$B/console" >/dev/null ;;
    shot) shift; curl -s "$B/screenshot/glasses" -o "$1"; echo "saved $1"; shift; continue ;;
    *.png) ;;
    *) curl -s -X POST "$B/input" -H 'Content-Type: application/json' -d "{\"action\":\"$a\"}" >/dev/null; echo "sent $a" ;;
  esac
done
