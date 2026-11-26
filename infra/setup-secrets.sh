#!/bin/sh
# Create the SSM SecureString parameters the stack reads. Run once before the first deploy.
#  - OPRF master seed and webhook secret: generated here, created only if absent (never
#    overwritten: a new OPRF seed would make every enrolled wallet unrecoverable).
#  - Telegram bot token: copied from server/.env (overwritten, so rotating the token works).
# Secrets are passed via a private temp file, never on the command line, and never printed.
set -eu
REGION=${AWS_REGION:-us-east-1}
cd "$(dirname "$0")/.."
TMP=$(mktemp -d); chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT

put() { # name value-file overwrite(yes|no)
  if [ "$3" = no ] && aws ssm get-parameter --region "$REGION" --name "$1" >/dev/null 2>&1; then
    echo "kept existing  $1"; return
  fi
  aws ssm put-parameter --region "$REGION" --name "$1" --type SecureString --overwrite \
    --value "file://$2" >/dev/null
  echo "wrote          $1"
}

# USE_LOCAL_SEED=1 reuses guard/.env's dev seed, so a wallet enrolled against the local guard
# keeps working against the deployed one (testnet convenience; a production seed should
# never have existed on a laptop).
if [ "${USE_LOCAL_SEED:-0}" = 1 ]; then
  sed -n 's/^OPRF_MASTER_SEED=//p' guard/.env | tr -d '\r\n' > "$TMP/seed"
  [ -s "$TMP/seed" ] || { echo "OPRF_MASTER_SEED missing in guard/.env"; exit 1; }
else
  openssl rand -hex 32 | tr -d '\n' > "$TMP/seed"
fi
put /pinwheel/oprf-master-seed "$TMP/seed" no

openssl rand -hex 32 | tr -d '\n' > "$TMP/hook"
put /pinwheel/telegram-webhook-secret "$TMP/hook" no

TOKEN=$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' server/.env | tr -d '\r\n')
[ -n "$TOKEN" ] || { echo "TELEGRAM_BOT_TOKEN missing in server/.env"; exit 1; }
printf %s "$TOKEN" > "$TMP/token"
put /pinwheel/telegram-bot-token "$TMP/token" yes
