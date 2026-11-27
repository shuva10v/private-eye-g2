# Private Eye

**An eyes-only PIN for smart glasses: whoever watches you enter it learns nothing, and whoever copies your phone cannot brute-force it.**
Proof of concept on Even Realities G2 (simulator) approving TON transfers requested in Telegram.

> Hackathon "Heads Up" (Even Realities × TVM Ventures × Daos Hub), track Crypto & DeFi.

---

## The problem

Glasses are a great place to *approve* things: the request is in front of your eyes, nobody else can read it, and your hands stay free. But "approve" on glasses is usually a single tap, and a tap proves nothing: anyone wearing the glasses, or anyone holding the ring, can make it.

A PIN would fix that, but a PIN on a wearable has two classic weaknesses:

1. **Observation.** The hand gestures that enter it are visible. Watch someone swipe "up 3, tap" four times and you know the PIN.
2. **Offline guessing.** Whatever the phone stores to check the PIN can be copied, and 10,000 four-digit PINs are guessed in minutes.

## What Private Eye adds

A **knowledge factor for wearables** with two properties, each enforced by cryptography rather than by UI:

| Property | Mechanism |
|---|---|
| **Observer-proof entry** | Each digit is picked on a wheel whose start position is uniformly random and visible only in the lens. The swipes a bystander sees are statistically independent of the PIN. |
| **Brute-force-proof verification** | The signing key is derived through an **OPRF** (RFC 9497) evaluated by a separate *PIN guard*. Every guess costs one guard evaluation; the guard allows **5** unconfirmed evaluations, then locks for 1 h, 4 h, 24 h... It never sees the PIN, and only a signature by the correct key resets the count. A full copy of the phone's storage is worth **5 guesses**, not 10,000. |

The result is a real Ed25519 key that exists only for the milliseconds it takes to sign, derived from three things no single party holds:

```
key = Ed25519( Argon2id( OPRF_guard( walletId ‖ PIN ),  salt = phone secret ) )
                               │           │                     │
                  guard's per-wallet key   user's PIN            32 random bytes on the phone
```

This repository uses it to approve TON transfers requested in Telegram. The factor itself is independent of TON, Telegram and even of glasses; see [Beyond this PoC](#beyond-this-poc).

## How it works

```
 Telegram                 bot (Lambda)                  glasses app (Even Hub WebView)           PIN guard (Lambda)
 ────────                 ────────────                  ──────────────────────────────           ──────────────────
 "send 0.05 gram    ──▶   parse, resolve name
  to g2-glasses-demo.ton" (TonAPI), create intent ──▶   poll: intent {name, address, amount}
                                                        resolve name itself (toncenter) ── differ? ─▶ "ADDRESS MISMATCH", refuse
                                                        lens: "Send 0.05 GRAM to
                                                               g2-glasses-demo.ton ...061Fb"
                                                        PIN wheel (random start per digit)
                                                        blind(walletId ‖ PIN) ─────────────────────▶ budget left? count it,
                                                                                ◀── evaluation + proof   evaluate VOPRF
                                                        verify proof, unblind, Argon2id → key
                                                        public key = enrolled one?  no ─▶ "Wrong PIN"
                                                          yes: sign "confirm" ─────────────────────▶ reset budget
                                                        build W5 transfer locally, sign (60 s validity),
                                                        wipe key, broadcast ─────────────────────────────────────────▶ TON testnet
                         ◀── result + tx hash ────────
 "Sent 0.05 GRAM to  ◀──  verify tx on chain
  g2-glasses-demo.ton"
  + explorer link
```

Three packages and one service:

| Path | What | Trust |
|---|---|---|
| `app/` | Glasses app: wheel, enrolment, derivation, transfer building, signing, broadcast | Holds the phone secret. Sees the PIN while decoding it. |
| `guard/` | PIN guard: VOPRF evaluation and attempt budget (AWS Lambda + DynamoDB) | Holds the OPRF master seed. **Never sees the PIN.** |
| `server/` | Telegram bot and intent queue (AWS Lambda + DynamoDB, or local Node) | **Never sees the PIN, the phone secret, a key, or PIN traffic.** |
| `shared/` | Protocol types, amount parsing, testnet guard, guard protocol messages | Pure functions, tested on both sides |
| `infra/` | AWS SAM stack, secrets setup, webhook, smoke test | See [infra/README.md](infra/README.md) |

## Security design

### 1. The wheel: nothing to observe

- Digits 0–9 on a ring that wraps. Swipe up = next, swipe down = previous, tap = select, double tap = cancel.
- **Each digit's wheel starts at a position drawn with `crypto.getRandomValues` and rejection sampling** (bytes ≥ 250 are redrawn), so all ten starts are exactly equally likely. Tested exhaustively over all 256 byte values and with chi-square over 200,000 draws; removing the rejection step makes the tests fail.
- Starts are generated in the app; the server neither supplies nor learns them.
- Consequence: for any PIN digit, the number and direction of swipes are uniformly distributed (tested per digit). A recording of the hand reveals nothing.
- After a digit is chosen the lens shows only progress (`● ● ○ ○`). The screen text is identical regardless of the digits already entered (tested).
- Never logged, stored or sent: PIN, digits, start positions, gesture sequence. The Even bridge itself logs every raw input event to the console; the app filters those lines (`app/src/quiet.ts`). A test asserts a full PIN entry produces no console output; manual greps of the simulator console found no PINs.
- Leaving the app mid-entry discards the digits.

### 2. Brute-force resistance: OPRF-enforced attempt limit

**Enrolment** (once, on the glasses): the app creates a 32-byte phone secret and a 128-bit `walletId`, pins the guard's VOPRF public key for that wallet, runs one guarded derivation of the chosen PIN, and binds the resulting public key at the guard with a signature (`/guard/enrol`, first write wins). It stores only `walletId`, the guard public key, the phone secret, the wallet public key and address. Never the PIN, seed or private key.

**Each PIN attempt**:

1. App: `x = "pinwheel-pin-v1|" ‖ walletId ‖ "|" ‖ PIN`; `(r, B) = blind(x)`; send `{walletId, B}`.
2. Guard: atomically check and increment the wallet's unconfirmed-attempt counter (DynamoDB conditional write); refuse with `423` if locked; return `E = k·B` and a DLEQ proof (VOPRF, ristretto255-SHA512).
3. App: verify the proof against the pinned public key (a misbehaving guard is reported as a guard error, never as a wrong PIN); `y = finalize(x, r, E)`.
4. App: `seed = Argon2id(y, salt = phone secret, 128 MiB, t = 4, p = 1)`; Ed25519 key pair from seed; compare its public key with the enrolled wallet public key. The app stores no PIN and no PIN hash: the only reference value is the public key, which is public anyway (it is the wallet address), and the only way to test a PIN against it is through the guard.
5. Match: sign `"pinwheel-guard-confirm-v1|walletId|epoch"` and send to `/guard/confirm`, which resets the counter and bumps the epoch (so the signature cannot be replayed). Mismatch: "Wrong PIN"; the guard has already counted it.

**Why this works**

- The guard sees only a fresh, perfectly blinded group element per attempt. It cannot learn the PIN, or even tell two attempts with the same PIN apart (tested).
- The guard cannot tell a right PIN from a wrong one, so it counts *every* evaluation and only a signature from the enrolled key, which requires the right PIN, resets the count. An attacker cannot forge that signature, so their guesses accumulate (tested, including 20 parallel guesses yielding exactly 5 evaluations, against both the in-memory store and the deployed DynamoDB table).
- Signed guard messages start with an ASCII label and are longer than 32 bytes, so they can never double as a TON transaction (wallets sign 32-byte cell hashes).
- The per-wallet OPRF key is `deriveKeyPair(masterSeed, "pinwheel-guard-v1|" ‖ walletId)`. The master seed lives in SSM Parameter Store (SecureString) and only the guard function may read it.
- Argon2id stays as a second layer: an attacker who obtains both the guard's master seed and the phone secret is back to offline guessing, at 0.35 s per guess.

**What each attacker gets**

| Attacker has | Without the guard (Argon2id only) | With the guard |
|---|---|---|
| A view of the hand during entry | nothing (wheel) | nothing (wheel) |
| The glasses, briefly | 3 tries, then local cool-down | same, plus the guard budget |
| Full copy of the phone's storage (phone secret, walletId, device token) | **all 10,000 PINs offline, < 1 hour** | **5 guesses, then 1 h / 4 h / 24 h locks** (≈ 0.05 % of PINs per day) |
| The guard's master seed only | n/a | nothing (needs the phone secret too) |
| Guard master seed **and** phone storage | offline | offline, 0.35 s per guess (Argon2id) |
| A malicious guard | n/a | never learns the PIN; can count attempts and refuse service (no signing), cannot take funds |
| A malicious bot server | see §3 | cannot sign; cannot redirect funds (§3) |

### 3. What you sign is what you see

- The bot sends only an **intent**: `{id, name, address, amountNano, comment?, nonce, expiresAt}`. The app never signs bytes prepared by a server.
- The app **resolves the name itself through a different provider** (toncenter; the bot uses TonAPI) and refuses with **ADDRESS MISMATCH** if the addresses differ, before any balance lookup or PIN prompt. Demonstrated live with a deliberately lying server.
- The lens shows amount, name and the last characters of the address before the wheel appears.
- The transfer (wallet v5r1) is built locally from those fields and expires 60 s after signing (`valid_until`, bound into the signature, tested).
- Intents are single-use, expire after 5 minutes, are bound to the paired device, and are re-checked with the server after the PIN and before signing, so a `/cancel` in Telegram wins even after a correct PIN.
- After broadcasting, the app reports the transaction hash; the bot verifies on chain that it is a successful transfer of the right amount from the right wallet to the right address before telling the user "Sent".

### 4. Network checks

The PoC runs on TON testnet. So that a misconfigured endpoint cannot send a real transfer:

- Endpoints must be on an allowlist of testnet hosts (https only; look-alikes like `testnet.tonapi.io.evil.com` are refused, tested).
- At startup the app asks the chain for its global id (config param 19) and refuses to run unless it is `-3` (testnet).
- The wallet is created with network id `-3`; building a transfer for a mainnet wallet id throws (tested).
- The SAM template only allows the testnet TonAPI URL.

### 5. Separation of privileges (AWS)

| Function | Can read | Cannot read |
|---|---|---|
| `guard` | `GuardTable`, `/pinwheel/oprf-master-seed` | anything of the bot |
| `bot` | `BotTable`, `/pinwheel/telegram-*` | the OPRF seed, the guard table |

Both Function URLs are public (a WebView app cannot hold AWS credentials), and security does not depend on who calls:
the guard needs blinded points and wallet signatures; the bot needs a device token or Telegram's webhook secret.
Abuse limits: guard reserved concurrency (cost cap), pairing codes of 8 digits with a global limit of 30 wrong codes per minute stored in DynamoDB (so it holds across Lambda containers), webhook secret check, request size limits.

## Honest limits

This is a proof of concept. Please read these before drawing conclusions.

- **Simulator only.** Nothing has run on G2 hardware or inside the Even app's WebView. The simulator's storage, timing and input may differ.
- **The app sees the PIN while decoding it.** Malware inside the WebView at that moment wins.
- **Keys live in JavaScript memory.** The app overwrites the key material it holds, but JavaScript gives no guarantee about engine copies, and hash-wasm's WebAssembly memory may retain Argon2 inputs until reused.
- **No secure hardware.** The Even Hub SDK exposes no keychain, keystore or biometrics, so the phone secret sits in the SDK's key-value storage (plus WebView `localStorage` as a simulator fallback; Even's docs say only the SDK storage is reliable on phones).
- **The guard is a single service.** If it is down, nobody can sign. If its master seed is lost, every wallet is unrecoverable (no recovery path in this PoC). If its master seed *and* a phone's storage leak together, that wallet is back to offline guessing at Argon2id cost.
- **The guard budget slows, it does not stop, a persistent attacker.** With the 1 h / 4 h / 24 h schedule, someone holding a copy of the phone's storage gets about 5 guesses a day: ≈ 18 % of a 4-digit PIN space per year. Longer PINs, a steeper schedule, or a permanent lock after N locks would tighten this; the guard also has no channel yet to alert the user on its own (the app reports lockouts to the bot, an attacker would not).
- **The guard learns metadata:** which `walletId` attempts a PIN and when (not what, and not which transfer).
- **The 3-attempt lockout on the glasses** protects against someone using the UI, not against extraction.
- **Front visibility of the G2 display** at close range has not been tested. The wheel assumes the lens is private.
- **`.t.me` names do not resolve on testnet**, so only `.ton` names and raw addresses are supported.
- **Lambda limits:** the app polls for intents every 2.5 s while open; the glasses app can only act while it is open on the glasses.

## Beyond this PoC

The contribution is a reusable **eyes-only PIN**, not a wallet. Natural next integrations:

- **Any wallet as a co-signer.** A W5 *extension* contract holding the glasses key with a per-transfer spending cap, while the wallet's own key is a 24-word recovery phrase kept offline (planned stretch "M6"). Big transfers keep their normal path; everyday ones get approved on the glasses.
- **TON Connect / Telegram Wallet / Mini Apps.** Approve dApp transactions on the lens instead of on the phone screen.
- **Trading agents.** The same derivation with a secp256k1 key, registered as a Hyperliquid API (agent) wallet: place orders after a PIN on the glasses (planned stretch "M7").
- **Exchange withdrawals and 2FA.** A second factor that is something you *know*, entered privately, and rate-limited by a service that cannot see it.
- **Enterprise approvals.** Payments, deploys, access requests approved on glasses with a factor that a camera in the room cannot capture.
- **Other wearables.** Anything with a private display and swipe/tap input: other glasses, watches, rings.
- **Hardening the guard.** Run it inside a TEE, or split it into a threshold OPRF across independent operators, so no single guard operator can lock users out or (with a stolen phone) attack them; add a recovery path; let the guard notify the user directly on lockouts.

## Running it

Requirements: Node 20+, npm. For AWS: AWS CLI v2, SAM CLI.

```sh
npm install
npm test                    # 115 unit tests
npm run typecheck
```

### Local (everything on your machine)

```sh
cp server/.env.example server/.env     # TELEGRAM_BOT_TOKEN=<from @BotFather>
cp guard/.env.example guard/.env       # OPRF_MASTER_SEED=<openssl rand -hex 32>
npm run guard       # PIN guard on :8789
npm run server      # bot (long polling) + API on :8788
npm run dev         # glasses app (Vite) on :5174, proxies /api and /guard
npm run simulate    # Even Hub simulator, automation API on :9899
```

In the simulator: tap to choose and confirm a PIN, fund the shown address from `@testgiver_ton_bot` (testnet),
send `/start` to your bot, type the 8-digit code into the phone panel, then send `send 0.05 gram to <name>.ton`.

`tools/pin.mjs enter 2580` drives the wheel from screenshots (for scripted runs; it plays the wearer's finger).

### AWS (bot + guard as Lambdas)

See [infra/README.md](infra/README.md): `setup-secrets.sh` → `npm run build:lambda` → `sam deploy` → `smoke.mjs` → `set-webhook.sh` → `configure-app.mjs`.

### Why some identifiers still say `pinwheel`

The project was called PIN Wheel during development. A few names keep that spelling on purpose, because changing them changes keys or orphans live state:

- **Protocol labels** (`pinwheel-pin-v1`, `pinwheel-guard-v1`, `pinwheel-guard-confirm-v1`, `pinwheel-guard-enrol-v1`) are hashed into the OPRF input and the per-wallet guard key. Renaming them gives every enrolled wallet a new address.
- **App storage keys** (`pinwheel.enrolment.kdf3`, …): renaming them makes the app lose its enrolment.
- **SSM parameter paths** (`/pinwheel/*`) and the stack name `pinwheel-testnet` belong to the deployed stack. The master seed cannot be moved without migrating it.

A new protocol version would be the time to rename them.

## Evidence

### Live on TON testnet

| What | Transaction |
|---|---|
| First PIN-approved transfer (wallet deployed in the same message) | [483ae803…427f](https://testnet.tonviewer.com/transaction/483ae80388052ad36ddf34c6bfd070f108f055b65885150ae6040af31a2e427f) |
| Requested from Telegram, approved on glasses | [49342a85…9d61](https://testnet.tonviewer.com/transaction/49342a85588eccbc6f638a0264be089045e2ad7c6fb8eb03f17dff2fbbab9d61) |
| To `g2-glasses-demo.ton`, name resolved independently by bot and app | [a4c4c83c…6cb0](https://testnet.tonviewer.com/transaction/a4c4c83c19793e3ac02b9d04611747593bb1d515e715b0bff0009167cfc86cb0) |
| Through the deployed stack: wrong PIN first (counted by the guard), then the right one (confirmed, budget reset) | [5aae549f…c161](https://testnet.tonviewer.com/transaction/5aae549f2b4d82e215d0f9e8a7cbb591efbf10cc0b05bd1ee0886b74ed45c161) |

Also observed live: the lying server (`DEMO_LIE_ADDRESS`) was refused with ADDRESS MISMATCH, and the wallet's sequence number did not move.

### Deployed smoke test (us-east-1, real DynamoDB)

```
PASS  guard /pubkey returns a VOPRF public key
PASS  guard /evaluate + proof verifies (VOPRF)
PASS  guard /enrol binds the wallet key
PASS  same PIN gives the same OPRF output
PASS  guard /confirm accepts a valid signature
PASS  budget reset after confirm
PASS  parallel + sequential guesses -> exactly 5 evaluated (got 5)
PASS  then locked for about 1 hour (423)
PASS  bot /api/intent without a device token -> 401
PASS  bot /telegram without the webhook secret -> 403
PASS  bot CORS preflight allowed
```

### Measured

| | |
|---|---|
| Argon2id (128 MiB, t = 4) in the simulator WebView, Apple M3 | 0.34–0.37 s |
| Full guarded derivation, local guard | 0.37 s |
| Full guarded derivation, guard on Lambda us-east-1 (first call, cold start) | 1.0 s |
| Fee of a W5 transfer incl. wallet deployment | 0.00094 GRAM |
| Simulator: PIN to "Sent" with confirmation | seconds; dominated by waiting for the block (not precisely timed) |

### Unit tests: 115 passing

| Area | File | Tests | What they establish |
|---|---|---|---|
| Wheel | `app/test/wheel.test.ts` | 11 | full entry, wrap-around, cancel; uniform first start and independent later starts (chi-square); swipe offset uniform for any digit; screen independent of entered digits; no console output during entry; no logging/storage/network code in the wheel; bridge event filter; layout fits |
| Randomness | `app/test/random.test.ts` | 3 | exact uniformity over all byte values; rejection of 250–255; chi-square over 200k CSPRNG draws |
| Input | `app/test/input.test.ts` | 2 | gesture and lifecycle decoding, as observed in the simulator |
| Key derivation | `app/test/keys.test.ts` | 7 | determinism; different PIN or phone secret → different key; Argon2id parameters; testnet W5 address; wipe |
| Enrolment + guard | `app/test/enrol.test.ts` | 9 | stored record has no PIN/key; guard never receives the PIN (wire inspection); **thief with full phone storage gets 5 guesses, then lock**; phone storage alone gives no offline PIN check; correct PIN resets the budget; guard record loss recovers |
| Guard | `guard/test/guard.test.ts` | 12 | OPRF determinism and unlinkability; tampered evaluation fails the proof; budget and lock schedule 1 h / 4 h / 24 h; confirm cannot be forged or replayed; **parallel guesses capped at 5**; enrolment once, signed, after an evaluation; invalid points still cost an attempt |
| Guard storage | `guard/test/dynamo.test.ts` | 1 | DynamoDB adapter (fake client): conditional writes enforce the budget under concurrency |
| Recipient check | `app/test/dns.test.ts` | 6 | match accepted; **lying server refused** before any network call; unresolvable names refused; addresses compared as addresses |
| Transfer | `app/test/ton.test.ts` | 6 | signature verifies with the wallet key; seqno and 60 s expiry bound; init only on first transfer; normalized hash; mainnet wallet and mainnet chain refused |
| Payment flow | `app/test/pay.test.ts` | 5 | intent validation; single use; mismatched key refused and wiped with no network call; lens labels |
| Local lockout | `app/test/lockout.test.ts` | 4 | 3 wrong PINs → doubling cool-down; reset on success; survives restart; corrupt record counts as locked |
| Bot | `server/test/bot.test.ts` | 8 | pairing code; send parsing and resolution; `ton` alias; unresolvable names; self-send refused; `/cancel`, `/balance`; chat isolation |
| API + webhook | `server/test/http.test.ts` | 13 | pairing and its **global** wrong-code limit; device token required; one result per intent; on-chain verification wording; cross-device isolation; lockout warning; webhook secret enforced |
| Bot storage | `server/test/store.test.ts` | 11 | single-use codes under concurrency; token stored hashed; re-pair/unpair; intent lifecycle; expiry; **close race: exactly one wins** |
| Bot storage on DynamoDB | `server/test/dynamo.test.ts` | 2 | adapter semantics (fake client); single-use codes and closes under concurrency |
| Demo switch | `server/test/demo.test.ts` | 3 | lying-server switch is off by default, loud when on |
| Parsing | `shared/test/command.test.ts`, `amount.test.ts` | 9 | `send … gram|ton to …`, comments, trailing punctuation; GRAM amounts |
| Testnet guard | `shared/test/network.test.ts` | 3 | testnet endpoints accepted; mainnet and look-alikes refused; mainnet global id refused |

Not covered by unit tests: the real DynamoDB service (covered by the deployed smoke test), RFC 9497 test vectors (we rely on `@noble/curves`' own test suite), and hardware.

## What existed before 23 Nov 2026

**Nothing of this project.** All code in this repository was written during the hackathon (first commit 26 Nov 2026). It builds on these published libraries and tools:

| Library | Version | Used for |
|---|---|---|
| `@evenrealities/even_hub_sdk` | 0.0.16 | glasses display and input |
| `@evenrealities/evenhub-simulator`, `evenhub-cli` | 0.9.5, 0.2.0 | simulator, packaging |
| `@noble/curves` | 2.4.0 | VOPRF (RFC 9497, ristretto255) and Ed25519 verification in the guard |
| `hash-wasm` | 4.13.0 | Argon2id |
| `@ton/ton`, `@ton/core`, `@ton/crypto` | 16.3.0, 0.63.1, 3.3.0 | wallet v5r1, transfer building, Ed25519 keys |
| `buffer` | 6.0.3 | Buffer polyfill for the TON libraries in the browser |
| `@aws-sdk/client-dynamodb`, `@aws-sdk/client-ssm` | 3.x | Lambda storage and secrets (provided by the Lambda runtime) |
| `vite`, `vitest`, `typescript`, `tsx`, `esbuild`, `pngjs` | — | build, tests, tooling |

External services (testnet): TonAPI and toncenter (read, broadcast, DNS), Telegram Bot API, AWS Lambda/DynamoDB/SSM.

## Hackathon rules

- Runs on TON testnet with test coins.
- No user funds are held: each user's wallet key exists only on their device, derived on demand.
- No financial advice.
- No keys, tokens or secrets in the repository (`.env` files are ignored; AWS secrets live in SSM). No API keys in the app bundle.
- The currency is shown as GRAM (renamed from Toncoin in June 2026); `ton` is accepted as an alias.
