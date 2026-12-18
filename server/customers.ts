import { guests } from '../shared/catalog.ts'
import { weight } from '../shared/demand.ts'
import type { Basket, Quote, Shop } from '../shared/model.ts'

// A separate deterministic stream per visit keeps A/B comparisons aligned.
// Changing stock or taking a different branch never consumes the next visit's random numbers.
function stream(seed: number, id: number, day: number, slot: number) {
  let n = seed ^ Math.imul(id, 0x7f4a7c15) ^ Math.imul(day, 0x9e3779b1) ^ Math.imul(slot, 0x846ca68b)
  return () => {
    n = (n + 0x6d2b79f5) | 0
    let x = Math.imul(n ^ (n >>> 15), 1 | n)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

export function guestAt(seed: number, store: number, day: number, slot: number) {
  if (store === 1 && day === 1 && slot < 4) return [0, 1, 2, 3][slot]!
  // Alternate groups so two identical customers never stand side by side.
  return Math.floor(stream(seed, store, day, slot)() * (guests.length / 2)) * 2 + slot % 2
}

export function nextBasket(seed: number, shop: Shop): Basket {
  const { id: store, slot, stock, day } = shop
  const id = `${store}-${day}-${slot}`
  const guest = guestAt(seed, store, day, slot)
  // Teach multiple prices and quantities with a predictable first receipt.
  if (id === '1-1-0') return {
    id, guest, items: [
      { sku: 'bread', qty: 1, price: stock.bread!.price },
      { sku: 'milk', qty: 1, price: stock.milk!.price },
      { sku: 'apple', qty: 2, price: stock.apple!.price }
    ]
  }
  const random = stream(seed, store, day, slot)
  random() // the first draw chooses the guest
  const count = 1 + Number(random() < 0.62) + Number(random() < 0.27)
  const pool = Object.values(stock)
  const items: Quote[] = []
  while (items.length < count) {
    let pick = random() * pool.reduce((total, row) => total + weight(row), 0)
    const index = pool.findIndex(row => (pick -= weight(row)) < 0)
    const { sku, price } = pool.splice(index, 1)[0]!
    items.push({ sku, price, qty: random() < 0.25 ? 2 : 1 })
  }
  return { id, guest, items }
}
