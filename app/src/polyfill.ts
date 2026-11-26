// The TON libraries use a global Buffer. Import this before any @ton/* module.
import { Buffer } from 'buffer'
;(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer
export {}
