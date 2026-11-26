#!/bin/sh
# Point Telegram at the deployed bot: infra/set-webhook.sh <BotUrl>
# Reads the token from server/.env and the webhook secret from SSM; prints neither.
# Note: while a webhook is set, the local long-polling server (npm run server) cannot
# receive updates. infra/delete-webhook.sh switches back.
set -eu
REGION=${AWS_REGION:-us-east-1}
cd "$(dirname "$0")/.."
URL=${1:?usage: set-webhook.sh <BotUrl>}
URL=${URL%/}
TOKEN=$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' server/.env | tr -d '\r\n')
SECRET=$(aws ssm get-parameter --region "$REGION" --name /pinwheel/telegram-webhook-secret --with-decryption --query Parameter.Value --output text)
# curl reads the URL (with the token) and the secret from stdin, so they are not in argv.
curl -s -K - <<CFG | python3 -c 'import json,sys; d=json.load(sys.stdin); print("ok" if d.get("ok") else "failed", d.get("description",""))'
url = "https://api.telegram.org/bot$TOKEN/setWebhook"
data-urlencode = "url=$URL/telegram"
data-urlencode = "secret_token=$SECRET"
data-urlencode = "allowed_updates=[\"message\"]"
data = "drop_pending_updates=true"
CFG
