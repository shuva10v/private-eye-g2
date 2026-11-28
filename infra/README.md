# Deploying Private Eye to AWS

Two Lambda functions with Function URLs, two DynamoDB tables, three SSM SecureString parameters.

| Function | Holds | Can read |
|---|---|---|
| `guard` | OPRF master seed, PIN attempt counters | `GuardTable`, `/pinwheel/oprf-master-seed` |
| `bot` | pairings, payment intents | `BotTable`, `/pinwheel/telegram-*` |

Neither function can read the other's table or secret. The bot never sees PIN traffic.

## Prerequisites

- AWS CLI v2 and SAM CLI, credentials for us-east-1 (CloudFormation, Lambda, IAM, DynamoDB, SSM, S3 for SAM artifacts).
- `server/.env` with `TELEGRAM_BOT_TOKEN`.

```sh
export AWS_REGION=us-east-1        # and AWS_PROFILE=... if needed
```

The secrets and the stack must be in the **same region**. `sam deploy --guided` defaults to your
CLI profile's region, not `AWS_REGION`, so pass `--region` explicitly (as below).

## 1. Secrets (once)

```sh
sh infra/setup-secrets.sh                    # fresh OPRF seed (new wallets must enrol against AWS)
# or
USE_LOCAL_SEED=1 sh infra/setup-secrets.sh   # reuse guard/.env's dev seed: a wallet enrolled
                                             # against the local guard keeps working
```

Creates `/pinwheel/oprf-master-seed` and `/pinwheel/telegram-webhook-secret` if absent (never
overwrites them), and writes `/pinwheel/telegram-bot-token` from `server/.env`. Prints no secrets.

**Losing `/pinwheel/oprf-master-seed` makes every enrolled wallet unrecoverable.**

## 2. Build and deploy

```sh
npm run build:lambda
cd infra
sam deploy --guided --region us-east-1 --stack-name pinwheel-testnet --capabilities CAPABILITY_IAM --resolve-s3
# answer y to the two "Function Url has no authentication" questions (see below)
# later deploys: npm run build:lambda && (cd infra && sam deploy)
```

Outputs: `BotUrl`, `GuardUrl`.

```sh
aws cloudformation describe-stacks --region us-east-1 --stack-name pinwheel-testnet --query "Stacks[0].Outputs" --output table
```

## 3. Smoke test

```sh
npx tsx infra/smoke.mjs <BotUrl> <GuardUrl>
```

Checks the OPRF round trip, enrolment, confirm, that a burst plus sequential guesses yield
exactly 5 evaluations followed by a ~1 h lock, auth on the bot API, the webhook secret check, and CORS.
Uses throwaway wallet ids; no Telegram messages, no funds.

## 4. Telegram webhook

```sh
sh infra/set-webhook.sh <BotUrl>      # back to local polling: sh infra/delete-webhook.sh
```

While the webhook is set, `npm run server` (local long polling) receives nothing.

## 5. Point the app at AWS

```sh
node infra/configure-app.mjs <BotUrl> <GuardUrl>   # writes app/.env.local, updates app/app.json
npm run dev                                        # restart Vite
```

Then in the app: pair again (`/start` in Telegram). With a fresh seed, also "Reset wallet" and enrol again.
This overrides the committed defaults in `app/.env` (the demo stack). For fully local development, put
`VITE_API_URL=/api` and `VITE_GUARD_URL=/guard` in `app/.env.local` instead, and restart Vite.

## Abuse and cost limits

- Both Function URLs are public (a WebView app cannot hold AWS credentials). Security does not
  rely on who calls: the guard only sees blinded points, enforces a per-wallet budget atomically,
  and needs wallet signatures for enrol/confirm; the bot needs a device token or the webhook secret.
- `GuardReservedConcurrency` (default 10) caps concurrent guard invocations, and with them the
  cost of a flood. Set it to 0 if the deploy fails with "ReservedConcurrentExecutions ... below
  its minimum value" (accounts with a total concurrency limit of 10):
  `aws lambda get-account-settings --query AccountLimit.ConcurrentExecutions`
- Wrong pairing codes are limited to 30 per minute for the whole service (counted in DynamoDB,
  so it holds across Lambda containers). Codes are 8 digits and live 10 minutes.
- Recommended: an AWS Budgets alert (e.g. $5/month) on the account. Not part of the stack.

## Cost

Pay-per-request everything. The app polls `/api/intent` every 2.5 s while open (~1,440
invocations per hour), well inside the Lambda and DynamoDB free tiers.

## Tear down

```sh
sam delete --region us-east-1 --stack-name pinwheel-testnet
aws ssm delete-parameters --region us-east-1 --names /pinwheel/oprf-master-seed /pinwheel/telegram-webhook-secret /pinwheel/telegram-bot-token
sh infra/delete-webhook.sh
```
