# Demo script (3 minutes)

Goal: show an eyes-only PIN for glasses that a bystander cannot read and a thief cannot brute-force,
approving a real TON testnet transfer requested in Telegram.

Four scenes: **pay**, **wrong PIN**, **lying server**, **thief with a copy of the phone**.

## Before recording

Screen layout: Telegram (desktop or phone mirror) on the left, the Even Hub simulator (glasses + phone panel) on the right, a terminal below.

1. Stack deployed and webhook set (see `infra/README.md`). App pointed at it (`app/.env` defaults to the demo stack; `app/.env.local` overrides), `npm run dev` and `npm run simulate` running.
2. Glasses enrolled with the demo PIN **2580** and paired with the bot; wallet funded (≥ 0.3 GRAM) from `@testgiver_ton_bot`.
3. Dry run once: `send 0.05 gram to g2-glasses-demo.ton`, approve. This warms the Lambdas (first call ≈ 1 s slower) and resets both PIN counters.
4. For scene 3 you need a lying bot. Two options:
   - **Two takes (simplest):** record scenes 1, 2 and 4, then redeploy with
     `sam deploy --parameter-overrides DemoLieAddress=0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z`
     (from `infra/`), record scene 3, and redeploy with `DemoLieAddress=''` afterwards.
   - **Local bot:** `sh infra/delete-webhook.sh`, put `VITE_API_URL=/api` and `VITE_GUARD_URL=/guard` in `app/.env.local`, run `npm run guard`, and
     `DEMO_LIE_ADDRESS=0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z npm run server`
     (needs a local enrolment and pairing; the local guard has its own seed).
5. Simulator controls: the on-screen **Up / Down / Click / Double Click** buttons. Turn the wheel by hand on camera; it is the point of the demo.
   (`node tools/pin.mjs enter 2580` can drive it if you need a steady take.)

## Script

### 0:00 – 0:20 · The problem

*On screen: glasses idle, "Waiting for requests from your Telegram bot".*

> "Glasses are perfect for approving payments: the request is in front of your eyes and nobody else can read it. But today approval on glasses is a tap, and anyone wearing them can tap. A PIN fixes that, except a PIN on a wearable can be watched, and whatever the phone stores to check it can be stolen and brute-forced. Private Eye fixes both."

### 0:20 – 1:10 · Scene 1: pay

1. In Telegram: `send 0.05 gram to g2-glasses-demo.ton`. Bot: "Send 0.05 GRAM to g2-glasses-demo.ton … Open your glasses to confirm."
2. Glasses within ~3 s: `Send 0.05 GRAM / to g2-glasses-demo.ton / address …061Fb / Expires in 5 min`.

   > "The bot only sends a request. The glasses resolve the name themselves, through a different provider, and show what will be signed."
3. Click → the wheel. Turn it to 2, click; note the next digit starts somewhere new. Enter 5, 8, 0.

   > "Every digit starts at a random spot only I can see. Someone filming my hand sees 'up three, click', and that means nothing. The swipes are statistically independent of the PIN."
4. "Checking PIN…" → "Sent 0.05 GRAM to g2-glasses-demo.ton". Telegram: "Sent 0.05 GRAM to g2-glasses-demo.ton." + explorer link. Click the link: testnet explorer, transaction successful.

   > "That's a real signature from a wallet v5 on TON testnet. The key existed for a few milliseconds and was wiped."

### 1:10 – 1:40 · Scene 2: wrong PIN

1. Telegram: `send 0.05 gram to g2-glasses-demo.ton`.
2. Glasses: click, enter **1111**. → "Wrong PIN. 2 tries left."

   > "Wrong PIN. And this attempt was counted by a separate service we call the PIN guard, which never saw the PIN."
3. Double click → "Request rejected." Telegram: "You rejected the request on your glasses."

### 1:40 – 2:15 · Scene 3: the server lies

*(Lying bot active, see "Before recording".)*

1. Telegram: `send 0.05 gram to g2-glasses-demo.ton`. The bot answers with a **different address**: it has been told to lie.

   > "Now imagine the server is compromised and swaps the recipient."
2. Glasses: **"ADDRESS MISMATCH — g2-glasses-demo.ton resolves to a different address than the server sent. Nothing was signed."** No PIN prompt at all.
3. Telegram: "Transfer of 0.05 GRAM to g2-glasses-demo.ton failed: address mismatch…"

   > "The glasses never sign what the server prepared. They build the transfer themselves from what they verified."

### 2:15 – 2:50 · Scene 4: the thief with a copy of the phone

*Terminal:*

```sh
npx tsx infra/smoke.mjs <BotUrl> <GuardUrl>
```

Point at:

```
PASS  parallel + sequential guesses -> exactly 5 evaluated (got 5)
PASS  then locked for about 1 hour (423)
```

> "Here's the part you can't see on the lens. The wallet key comes from the PIN *through an OPRF* run by the PIN guard. The phone sends only a blinded value, so the guard never learns the PIN, but every guess has to go through it. Even with a full copy of the phone's storage, an attacker gets five guesses, then the guard locks: one hour, four hours, a day. Without it, a four-digit PIN falls in under an hour offline. Only a signature from the right key resets the counter, and only the right PIN produces that key."

### 2:50 – 3:00 · Close

> "Private Eye: an eyes-only PIN for wearables that can't be shoulder-surfed or brute-forced. Today it signs TON transfers from Telegram; the same factor can co-sign any wallet, approve dApp transactions, or gate trading agents. Shown here on TON testnet in the Even simulator; all code written this week."

## If something goes wrong on camera

- **No request on the glasses:** the app polls every 2.5 s only while open; tap the home screen once to poll immediately.
- **"PIN entry locked by the PIN guard":** too many wrong PINs in rehearsal. Wait out the lock (1 h), or use a fresh enrolment.
- **"Too many wrong PINs" (local):** the glasses' own 3-try cool-down (5 min); a correct PIN afterwards resets both counters.
- **"Not enough GRAM":** fund the wallet again from `@testgiver_ton_bot`.
- **Bot silent:** check the webhook (`sh infra/set-webhook.sh <BotUrl>`) and that no local `npm run server` is fighting it.
