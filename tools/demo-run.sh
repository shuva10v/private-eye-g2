#!/bin/sh
# Hands-free main flow for a screen recording: waits for a payment request from Telegram,
# approves it, enters the PIN at a watchable pace and waits for the result.
#   sh tools/demo-run.sh [PIN=2580]
PIN=${1:-2580}
P=${SIM_PORT:-9899}
B="http://127.0.0.1:$P/api"
sleep_s() { python3 -c "import time; time.sleep($1)"; }
seen() { curl -s "$B/console" | grep -q "$1"; }

curl -s -X DELETE "$B/console" >/dev/null
echo "waiting for a request from Telegram..."
n=0
until seen 'payment request received'; do
  n=$((n + 1)); [ $((n % 10)) = 0 ] && sh "$(dirname "$0")/sim.sh" click   # simulator throttles timers when unfocused
  sleep_s 1
done
sleep_s 4                                   # let the confirm screen sit on camera
sh "$(dirname "$0")/sim.sh" click           # approve -> wheel
sleep_s 2
PIN_STEP_MS=${PIN_STEP_MS:-550} node "$(dirname "$0")/pin.mjs" enter "$PIN"
until seen 'success=' || seen 'wrong PIN'; do sleep_s 1; done
curl -s "$B/console" | grep -o '\[private-eye\] \(tx\|wrong\)[^"]*'
