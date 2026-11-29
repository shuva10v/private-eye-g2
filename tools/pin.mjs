// Dev/demo driver: enters a PIN on the wheel in the simulator, like a finger would.
// It reads the centre digit from glasses screenshots by template matching.
//   node tools/pin.mjs calibrate <centre digit currently shown>   (once; writes tools/digits.json)
//   node tools/pin.mjs enter 1234
//   node tools/pin.mjs read
import { PNG } from 'pngjs'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const B = `http://127.0.0.1:${process.env.SIM_PORT ?? 9899}/api`
const ROWS = [72, 99, 126, 153, 180] // top y of the five wheel rows; index 2 is the centre
const H = 17, X0 = 222, W = 32
const TPL = new URL('./digits.json', import.meta.url)
const wait = ms => new Promise(r => setTimeout(r, ms))

async function shot() {
  await wait(500)
  const buf = Buffer.from(await (await fetch(`${B}/screenshot/glasses`)).arrayBuffer())
  return PNG.sync.read(buf)
}
// PIN_STEP_MS slows the wheel down for screen recordings (default: as fast as the simulator allows).
const STEP = Number(process.env.PIN_STEP_MS ?? 150)
async function input(action) {
  await fetch(`${B}/input`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
  await wait(STEP)
}
function crop(png, y0) {
  const out = []
  for (let y = y0; y < y0 + H; y++) for (let x = X0; x < X0 + W; x++) out.push(png.data[(y * png.width + x) * 4 + 3] > 100 ? 1 : 0)
  return out
}
function dist(a, b) {
  // Best match over small horizontal shifts (proportional font, different line prefixes).
  let best = Infinity
  for (let s = -4; s <= 4; s++) {
    let d = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const xs = x + s
      d += (xs >= 0 && xs < W ? a[y * W + xs] : 0) !== b[y * W + x] ? 1 : 0
    }
    best = Math.min(best, d)
  }
  return best
}
function lit(png, x0, x1, y0, y1) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (png.data[(y * png.width + x) * 4 + 3] > 100) return true
  return false
}
/** All five wheel rows show a digit in the centre column and nothing at the left edge. */
function wheelVisible(png) {
  return ROWS.every(y => lit(png, X0, X0 + W, y, y + H) && !lit(png, 0, 200, y, y + H))
}
/** The first progress dot (PIN line, y~206) is filled: entry already under way. */
function progressStarted(png) {
  let n = 0
  for (let y = 208; y < 222; y++) for (let x = 54; x < 68; x++) n += png.data[(y * png.width + x) * 4 + 3] > 100 ? 1 : 0
  return n > 120
}

function recognise(png, tpl) {
  const c = crop(png, ROWS[2])
  if (!c.some(Boolean)) throw new Error('no wheel on screen')
  const scored = Object.entries(tpl).map(([d, t]) => [Number(d), dist(c, t)]).sort((a, b) => a[1] - b[1])
  if (scored[0][1] === scored[1][1]) throw new Error('ambiguous digit')
  return scored[0][0]
}

const [cmd, arg] = process.argv.slice(2)
if (cmd === 'calibrate') {
  const centre = Number(arg)
  const tpl = {}
  let png = await shot()
  ROWS.forEach((y, i) => (tpl[(centre + i - 2 + 10) % 10] = crop(png, y)))
  for (let i = 0; i < 5; i++) await input('up')
  png = await shot()
  ROWS.forEach((y, i) => (tpl[(centre + 5 + i - 2 + 10) % 10] = crop(png, y)))
  writeFileSync(TPL, JSON.stringify(tpl))
  console.log('templates for digits', Object.keys(tpl).join(','), '- centre now reads', recognise(png, tpl))
} else {
  if (!existsSync(TPL)) throw new Error('run calibrate first')
  const tpl = JSON.parse(readFileSync(TPL, 'utf8'))
  if (cmd === 'read') console.log(recognise(await shot(), tpl))
  else if (cmd === 'enter') {
    // Wait (up to 20 s) for a fresh wheel: the app may still be talking to the network.
    for (let i = 0; ; i++) {
      const png = await shot()
      if (wheelVisible(png) && !progressStarted(png)) break
      if (i > 40) throw new Error('no wheel on screen')
    }
    for (const ch of arg) {
      const target = Number(ch)
      let cur = recognise(await shot(), tpl)
      const fwd = (target - cur + 10) % 10
      const moves = fwd <= 5 ? Array(fwd).fill('up') : Array(10 - fwd).fill('down')
      for (const m of moves) await input(m)
      cur = recognise(await shot(), tpl)
      if (cur !== target) throw new Error('wheel did not land on the target digit')
      if (STEP > 150) await wait(STEP) // let the viewer see the chosen digit before it is picked
      await input('click')
    }
    console.log('entered', arg.length, 'digits')
  } else console.log('usage: calibrate <d> | read | enter <pin>')
}
