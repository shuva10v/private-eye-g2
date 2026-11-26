// Uniform random digit 0..9 from the platform CSPRNG.
// Rejection sampling: bytes 250..255 are discarded so that byte % 10 is exactly uniform.
export type ByteSource = (buf: Uint8Array) => Uint8Array

const cryptoBytes: ByteSource = buf => crypto.getRandomValues(buf)

export function randomDigit(source: ByteSource = cryptoBytes): number {
  const b = new Uint8Array(1)
  for (;;) {
    source(b)
    if (b[0] < 250) return b[0] % 10
  }
}
