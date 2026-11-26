// Bundle each Lambda into infra/build/<name>/index.mjs (ESM, Node 22, arm64).
// The AWS SDK v3 is provided by the Lambda runtime, so it is left out of the bundle.
import { build } from 'esbuild'
import { rmSync } from 'node:fs'

const out = new URL('./build/', import.meta.url).pathname
rmSync(out, { recursive: true, force: true })
for (const [name, entry] of [['bot', 'server/src/lambda.ts'], ['guard', 'guard/src/lambda.ts']]) {
  const r = await build({
    entryPoints: [new URL(`../${entry}`, import.meta.url).pathname],
    outfile: `${out}${name}/index.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['@aws-sdk/*'],
    sourcemap: 'inline',
    metafile: true,
    // Some deps are CommonJS and call require(); give the ESM bundle one.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'warning',
  })
  const bytes = Object.values(r.metafile.outputs).reduce((a, o) => a + o.bytes, 0)
  console.log(`${name}: ${(bytes / 1024).toFixed(0)} KiB -> infra/build/${name}/index.mjs`)
}
