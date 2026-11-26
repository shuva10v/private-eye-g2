// Minimal Telegram Bot API client: long polling, no webhook, no public URL needed.
export class Telegram {
  private base: string
  constructor(token: string) {
    this.base = `https://api.telegram.org/bot${token}`
  }

  private async call(method: string, body: unknown): Promise<any> {
    const r = await fetch(`${this.base}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const j: any = await r.json()
    // Never include the URL in errors: it contains the token.
    if (!j.ok) throw new Error(`telegram ${method}: ${j.description ?? r.status}`)
    return j.result
  }

  sendMessage(chatId: number, text: string) {
    return this.call('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } })
  }

  /** Call onMessage for every private text message, forever. */
  async poll(onMessage: (chatId: number, text: string) => Promise<void>, log: (m: string) => void) {
    let offset = 0
    for (;;) {
      try {
        const updates = await this.call('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] })
        for (const u of updates) {
          offset = u.update_id + 1
          const m = u.message
          if (m?.chat?.type === 'private' && typeof m.text === 'string') await onMessage(m.chat.id, m.text).catch(e => log(`handler: ${e}`))
        }
      } catch (e) {
        log(`poll: ${(e as Error).message}`)
        await new Promise(r => setTimeout(r, 3000))
      }
    }
  }
}
