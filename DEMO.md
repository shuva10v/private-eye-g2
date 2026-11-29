# Demo video script (≈ 2:50)

**Private Eye: an eyes-only PIN for smart glasses.** Whoever watches you enter it learns nothing; whoever copies your phone cannot brute-force it.

Format: voiceover over screen recordings, with short on-screen captions, at a calm pace.
Layout for the flow scenes: Telegram on the left, the glasses lens on the right.

## Assets

| # | Asset | Status | Source |
|---|---|---|---|
| A1 | Lens recording of the main flow (request → wheel → "Sent") | ✅ recorded | your `.mov` (tx `a48cd9a9…57ff`) |
| A2 | Telegram: request and bot reply | ✅ | `docs/screen_g2_1.png` |
| A3 | Telegram: "Sent" with explorer link | ✅ | `docs/screen_g2_2.png` |
| A4 | Lens stills: home, confirm, wheel ×4, checking, sent, wrong PIN, rejected | ✅ | `docs/01…10-*.png` |
| A5 | Explorer page of the transaction | ☐ to capture | open the link from A3 (tonviewer), screen-record a scroll |
| A6 | Terminal: smoke test showing 5 guesses, then the lock | ☐ to capture | `npx tsx infra/smoke.mjs <BotUrl> <GuardUrl>` (see *Capturing*) |
| A7 | Lens: "ADDRESS MISMATCH" (optional scene) | ☐ optional | needs the lying bot (see *Capturing*) |
| A8 | Title card and end card | ☐ to make | text only; see scenes 1 and 8 |
| A9 | Two simple diagrams: the wheel idea, the key formula | ☐ to make | can be built from the README text |

## Script

### 1 · Hook (0:00 – 0:12)

**Visual:** title card on black, the lens still `03-wheel-start.png` fading in behind.
**Caption:** *Private Eye: an eyes-only PIN for smart glasses*

> Smart glasses are the perfect place to approve a payment. The request is right in front of your eyes, and nobody else can read it.

### 2 · The problem (0:12 – 0:32)

**Visual:** two caption beats over a dimmed lens still (or diagram A9).
**Caption 1:** *A tap proves nothing.*
**Caption 2:** *A PIN can be watched, or copied and guessed.*

> But today, approving on glasses is a tap, and anyone wearing them can tap. A PIN would help, except a PIN on a wearable has two problems: the hand gestures that enter it can be watched, and whatever the phone stores to check it can be copied and brute-forced in minutes.

### 3 · The payment (0:32 – 1:15)

**Visual:** split screen. Left: A2, then A3. Right: A1, with the wheel part sped up about 2× and the "Checking PIN…" wait trimmed.

| Time | Left (Telegram) | Right (lens, A1) | Caption |
|---|---|---|---|
| 0:32 | A2: the request message appears | home screen | *Ask in Telegram* |
| 0:38 | A2: bot replies | confirm screen: *Send 0.05 GRAM to g2-glasses-demo.ton* | *The glasses check the name themselves* |
| 0:46 | (hold) | wheel turning, digits picked | *Every digit starts at a random spot* |
| 1:02 | (hold) | "Checking PIN…" → "Sent" | *Signed on the glasses* |
| 1:08 | A3: "Sent" + explorer link | "Sent" | *A real transfer on TON testnet* |

> I ask the bot to send 0.05 gram to g2-glasses-demo.ton. The bot only forwards a request; the glasses look up the name on their own and show me exactly what will be signed.
> I approve with my PIN on the wheel. Each digit starts at a random position that only I can see.
> The glasses derive the key, sign the transfer, send it, and forget the key. The bot confirms with a link to the explorer.

### 4 · Why watching doesn't help (1:15 – 1:35)

**Visual:** `03-wheel-start.png` and `05-wheel-next-digit.png` side by side, then a simple animation (A9): the same digit reached with "up 3" one time and "down 2" the next.
**Caption:** *Same PIN, different swipes every time.*

> Someone filming my hand sees "swipe, swipe, swipe, tap". It means nothing: the start position is random for every digit, so the swipes are independent of the PIN.

### 5 · Wrong PIN (1:35 – 1:50)

**Visual:** `09-wrong-pin.png`, then `10-rejected.png`.
**Caption:** *Every guess is counted by the PIN guard, which never sees the PIN.*

> A wrong PIN is refused, and the attempt is counted by a separate service, the PIN guard. The guard never sees the PIN itself.

### 6 · The stolen phone (1:50 – 2:20)

**Visual:** key formula diagram (A9), then the terminal (A6) with these two lines highlighted:

```
PASS  parallel + sequential guesses -> exactly 5 evaluated (got 5)
PASS  then locked for about 1 hour (423)
```

**Caption 1:** *key = Ed25519( Argon2id( OPRF_guard(PIN), phone secret ) )*
**Caption 2:** *A full copy of the phone = 5 guesses, not 10,000.*

> Here is the part you can't see on the lens. The wallet key is derived from the PIN through an oblivious PRF run by the guard. The phone sends only a blinded value, so the guard learns nothing about the PIN, but every guess has to go through it. Steal a full copy of the phone, and you get five guesses. Then the guard locks: one hour, four hours, a day. Only a signature from the right key resets the count, and only the right PIN produces that key.

### 7 · The lying server (optional, 2:20 – 2:35)

Use only if A7 is captured; otherwise cut it and give the time to scenes 3 and 8.

**Visual:** Telegram shows a request; the lens shows *ADDRESS MISMATCH … Nothing was signed.*
**Caption:** *The glasses never sign what the server prepared.*

> And if the server is compromised and swaps the address? The glasses resolve the name themselves, see the mismatch, and refuse before even asking for the PIN.

### 8 · Beyond this PoC and close (2:35 – 2:50)

**Visual:** a list of integrations appearing one by one, then the end card.
**Captions:** *Any wallet as a co-signer · TON Connect & Telegram Wallet · Trading agents · Exchange 2FA · Enterprise approvals*
**End card:** *Private Eye · github.com/shuva10v/private-eye-g2*

> Private Eye is a building block, not a wallet. The same eyes-only PIN can co-sign any wallet, approve dApp transactions, gate a trading agent, or replace a second factor. Private Eye: approve with your eyes, not your hands.

## Capturing the remaining assets

**Before any take:** the simulator and `npm run dev` running (the app talks to the deployed stack by default), glasses paired with the bot, wallet holding at least 0.3 GRAM from `@testgiver_ton_bot`. One correct payment resets both PIN counters.

- **Lens recording (A1, again if needed):** run `sh tools/demo-run.sh`, start a screen recording of the glasses window (Cmd+Shift+5 → Record Selected Portion), then send `send 0.05 gram to g2-glasses-demo.ton`. The script approves, turns the wheel at a watchable pace (`PIN_STEP_MS`, default 550 ms), and waits for the result.
- **Telegram:** record the Telegram window during the same take for a matching pair, or reuse A2/A3.
- **Explorer (A5):** click the link in the bot's "Sent" message.
- **Smoke test (A6):** `npx tsx infra/smoke.mjs <BotUrl> <GuardUrl>` (URLs from the stack outputs or `app/.env`). It uses throwaway wallet IDs and does not touch your wallet. Use a large terminal font.
- **Lying server (A7):** redeploy the bot with `sam deploy --parameter-overrides DemoLieAddress=0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z` (from `infra/`), send a request, capture the lens, then redeploy with `DemoLieAddress=''`. Alternatively run the bot locally with `DEMO_LIE_ADDRESS=…` (see `infra/README.md`).
- **Lens stills:** `sh tools/shot.sh raw.png && node tools/render.mjs raw.png out.png` gives the green-on-black look used in `docs/`.

## If something goes wrong

- **No request on the glasses:** the simulator pauses timers when its window is not focused. Click the simulator window, or tap the home screen once to poll immediately.
- **"PIN entry locked by the PIN guard":** too many wrong PINs in rehearsal. Wait out the lock (1 h), or enrol again.
- **"Too many wrong PINs":** the glasses' own 3-try cool-down (5 min). A correct PIN afterwards resets both counters.
- **"Not enough GRAM":** top up from `@testgiver_ton_bot`.
- **Bot silent:** check the webhook (`sh infra/set-webhook.sh <BotUrl>`) and that no local `npm run server` is running with the same bot token.
