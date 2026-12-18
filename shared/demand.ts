import { catalog } from './catalog.ts'
import type { Stock, TrendChange } from './model.ts'

function clamp(n: number, low: number, high: number) {
  return Math.min(high, Math.max(low, n))
}

// A price change affects the weight of the NEXT basket, never a quote already on screen.
export function priceFactor(row: Stock) {
  return clamp(Math.round(100 * catalog[row.sku]!.recommended / row.price), 35, 155)
}

export function weight(row: Stock) {
  return catalog[row.sku]!.popularity * row.trend * priceFactor(row)
}

// Compare each SKU's observed share to its baseline share. Twelve virtual sales
// at the baseline proportions dampen the influence of a nearly empty day.
export function learn(rows: Stock[]): TrendChange[] {
  const units = rows.reduce((n, r) => n + r.today, 0)
  const base = rows.reduce((n, r) => n + catalog[r.sku]!.popularity, 0)
  return rows.map(({ sku, today: sold, trend: from }) => {
    const relative = (sold * base / catalog[sku]!.popularity + 12) / (units + 12)
    const target = clamp(100 * relative, 60, 160)
    const to = units === 0 ? from : Math.round((2 * from + target) / 3)
    return { sku, sold, from, to }
  })
}
