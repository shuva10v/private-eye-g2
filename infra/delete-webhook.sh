#!/bin/sh
# Remove the Telegram webhook (back to local long polling with npm run server).
set -eu
cd "$(dirname "$0")/.."
TOKEN=$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' server/.env | tr -d '\r\n')
curl -s -K - <<CFG | python3 -c 'import json,sys; d=json.load(sys.stdin); print("ok" if d.get("ok") else "failed", d.get("description",""))'
url = "https://api.telegram.org/bot$TOKEN/deleteWebhook"
CFG
