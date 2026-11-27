#!/bin/sh
# Wait (up to ~60 s) until the app has logged "[private-eye] ready" in the simulator.
P=${SIM_PORT:-9899}
curl -s --retry-connrefused --retry 30 --retry-delay 1 "http://127.0.0.1:$P/api/ping" >/dev/null
i=0
until curl -s "http://127.0.0.1:$P/api/console" | grep -q '\[private-eye\] ready'; do
  i=$((i+1)); [ $i -gt 120 ] && { echo "app not ready"; exit 1; }
  python3 -c 'import time; time.sleep(0.5)'
done
echo ready
