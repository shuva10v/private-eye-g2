/** Pearson chi-square statistic of observed counts against a uniform expectation. */
export function chiSquare(counts: number[]): number {
  const n = counts.reduce((a, b) => a + b, 0)
  const e = n / counts.length
  return counts.reduce((s, o) => s + (o - e) ** 2 / e, 0)
}
// Critical values at p = 0.001 (a correct implementation fails about 1 run in 1000).
export const CHI2_CRIT_DF9 = 27.877
export const CHI2_CRIT_DF99 = 148.23
