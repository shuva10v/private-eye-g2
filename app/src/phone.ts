// The phone-side screen (the WebView inside the Even app). Shows status and the wallet
// address. It never shows or accepts the PIN: PIN entry happens only on the glasses.
export interface PhoneView {
  status(text: string): void
  wallet(address: string | null, note?: string): void
  result(text: string, link?: string): void
  onReset(fn: () => void): void
}

export function mountPhone(): PhoneView {
  const root = document.querySelector<HTMLDivElement>('#app')!
  root.innerHTML = `
    <main style="font:15px/1.45 system-ui,sans-serif;color:#e6e6e6;background:#1b1b1b;min-height:100vh;padding:16px;box-sizing:border-box;max-width:560px">
      <h1 style="font-size:18px;margin:0 0 4px">PIN Wheel</h1>
      <div style="color:#999;font-size:13px;margin-bottom:16px">TON testnet only. PIN entry happens on the glasses.</div>
      <div id="status" style="color:#3CFA44;margin-bottom:16px">Starting...</div>
      <div id="result" style="margin-bottom:16px;word-break:break-all"></div>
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
