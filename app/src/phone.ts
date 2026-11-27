import { PAIR_CODE_DIGITS } from '@private-eye/shared'

// The phone-side screen (the WebView inside the Even app). Shows status and the wallet
// address. It never shows or accepts the PIN: PIN entry happens only on the glasses.
export interface PhoneView {
  status(text: string): void
  wallet(address: string | null, note?: string): void
  result(text: string, link?: string): void
  pairing(state: 'hidden' | 'unpaired' | 'paired', error?: string): void
  onPair(fn: (code: string) => void): void
  onUnpair(fn: () => void): void
  onReset(fn: () => void): void
}

export function mountPhone(): PhoneView {
  const root = document.querySelector<HTMLDivElement>('#app')!
  root.innerHTML = `
    <main style="font:15px/1.45 system-ui,sans-serif;color:#e6e6e6;background:#1b1b1b;min-height:100vh;padding:16px;box-sizing:border-box;max-width:560px">
      <h1 style="font-size:18px;margin:0 0 4px">Private Eye</h1>
      <div style="color:#999;font-size:13px;margin-bottom:16px">TON testnet only. PIN entry happens on the glasses.</div>
      <div id="status" style="color:#3CFA44;margin-bottom:16px">Starting...</div>
      <div id="result" style="margin-bottom:16px;word-break:break-all"></div>
      <section id="pair" hidden style="margin-bottom:20px;padding:12px;background:#222;border-radius:8px">
        <div id="pair-off">
          <div style="margin-bottom:6px">Pair with Telegram: send <b>/start</b> to <b>@g2_secure_bot</b>, then enter the code.</div>
          <input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="8-digit code"
            style="font-size:18px;letter-spacing:3px;width:11em;padding:6px;border-radius:6px;border:1px solid #444;background:#111;color:#eee">
          <button id="pair-btn" style="padding:7px 12px;border-radius:6px">Pair</button>
          <div id="pair-err" style="color:#f0a0a0;font-size:13px;margin-top:6px"></div>
        </div>
        <div id="pair-on" hidden>Paired with Telegram. Payment requests appear on your glasses while this app is open.
          <button id="unpair" style="margin-left:8px;padding:4px 8px;border-radius:6px">Unpair</button></div>
      </section>
      <section id="wallet" hidden>
        <div style="font-size:13px;color:#999">Your testnet wallet</div>
        <code id="addr" style="display:block;word-break:break-all;background:#262626;padding:10px;border-radius:6px;margin:4px 0;user-select:all"></code>
        <div id="note" style="font-size:13px;color:#999"></div>
        <button id="reset" style="margin-top:24px;background:#3a1d1d;color:#f0b0b0;border:1px solid #6b2f2f;border-radius:6px;padding:8px 12px">Reset wallet</button>
      </section>
    </main>`
  const $ = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!
  let armed = false
  return {
    status: t => void ($('status').textContent = t),
    wallet(address, note = '') {
      $('wallet').hidden = !address
      $('addr').textContent = address ?? ''
      $('note').textContent = note
    },
    result(text, link) {
      const el = $('result')
      el.textContent = text
      if (link) {
        const a = document.createElement('a')
        a.href = link
        a.target = '_blank'
        a.rel = 'noopener'
        a.textContent = ' View on testnet explorer'
        a.style.color = '#7fb7ff'
        el.append(a)
      }
    },
    pairing(state, error = '') {
      $('pair').hidden = state === 'hidden'
      $('pair-off').hidden = state !== 'unpaired'
      $('pair-on').hidden = state !== 'paired'
      $('pair-err').textContent = error
    },
    onPair(fn) {
      const input = $<HTMLInputElement>('code')
      const go = () => {
        const code = input.value.replace(/\D/g, '')
        if (code.length === PAIR_CODE_DIGITS) fn(code)
        else $('pair-err').textContent = `Enter the ${PAIR_CODE_DIGITS}-digit code from the bot.`
      }
      $('pair-btn').onclick = go
      input.onkeydown = e => void (e.key === 'Enter' && go())
    },
    onUnpair(fn) {
      $('unpair').onclick = fn
    },
    onReset(fn) {
      const b = $<HTMLButtonElement>('reset')
      b.onclick = () => {
        if (!armed) {
          armed = true
          b.textContent = 'Tap again to erase the phone secret'
          setTimeout(() => ((armed = false), (b.textContent = 'Reset wallet')), 4000)
          return
        }
        armed = false
        b.textContent = 'Reset wallet'
        fn()
      }
    },
  }
}
