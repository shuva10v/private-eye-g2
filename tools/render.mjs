// Turn a raw simulator glasses screenshot (brightness in the alpha channel) into a
// presentable PNG: green on black like the G2 lens, scaled up, with a thin frame.
//   node tools/render.mjs <raw.png> <out.png> [scale=2]
import { PNG } from 'pngjs'
import { readFileSync, writeFileSync } from 'node:fs'

const [src, dst, s = '2'] = process.argv.slice(2)
if (!src || !dst) {
  console.error('usage: node tools/render.mjs <raw.png> <out.png> [scale]')
  process.exit(1)
}
const scale = Number(s)
const raw = PNG.sync.read(readFileSync(src))
const pad = 12 * scale
const out = new PNG({ width: raw.width * scale + 2 * pad, height: raw.height * scale + 2 * pad })
const BG = [8, 12, 9], FRAME = [40, 52, 44], GREEN = [96, 255, 128]

for (let y = 0; y < out.height; y++)
  for (let x = 0; x < out.width; x++) {
    const i = (y * out.width + x) * 4
    const inside = x >= pad && y >= pad && x < out.width - pad && y < out.height - pad
    const edge = !inside && (x === pad - scale || y === pad - scale || x === out.width - pad + scale - 1 || y === out.height - pad + scale - 1)
    let c = edge ? FRAME : BG
    if (inside) {
      const sx = Math.floor((x - pad) / scale), sy = Math.floor((y - pad) / scale)
      const a = raw.data[(sy * raw.width + sx) * 4 + 3] / 255
      c = BG.map((b, k) => Math.round(b + (GREEN[k] - b) * a))
    }
    out.data[i] = c[0]; out.data[i + 1] = c[1]; out.data[i + 2] = c[2]; out.data[i + 3] = 255
  }
writeFileSync(dst, PNG.sync.write(out))
console.log(dst)
