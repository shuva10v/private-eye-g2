import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['{app,server,shared,guard}/test/**/*.test.ts'] },
})
