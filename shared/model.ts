import type { Kind, Stage } from './catalog.ts'

export interface Rule { enabled: boolean; floor: number; target: number }
export interface Stock {
  sku: string
  qty: number
  price: number
  rule: Rule
  trend: number
  today: number
  previous: number
}

export interface Quantity { sku: string; qty: number }
export interface Quote extends Quantity { price: number }
export interface Basket { id: string; guest: number; items: Quote[] }

export interface Accounts {
  cash: number
  revenue: number
  purchases: number
  investments: number
  withdrawn: number
  checks: number
  missed: number
  automated: number
}
export interface Shop extends Accounts {
  id: number
  day: number
  slot: number
  capacity: number
  learningDays: number
  stock: Record<string, Stock>
  basket: Basket
  seq: number
  head: string
}
export interface Game {
  revision: number
  stage: Stage
  seed: number
  shops: Shop[]
}
export interface Line extends Quote {
  before: number
  delta: number
  after: number
}
export interface TrendChange { sku: string; sold: number; from: number; to: number }
export interface Details {
  guest?: number
  reason?: string
  pair?: string
  other?: number
  trigger?: number
  oldPrice?: number
  rule?: Rule
  trends?: TrendChange[]
  stage?: Stage
}
export interface Entry {
  store: number
  seq: number
  day: number
  time: string
  kind: Kind
  before: number
  delta: number
  after: number
  owner: number
  items: Line[]
  details: Details
}
export interface Receipt extends Entry { parent: string; hash: string }
export interface Policy { skus: string[]; rule: Rule }
export type Action =
  | { type: 'purchase'; items: Quantity[] }
  | { type: 'sell' | 'skip'; basket: string }
  | { type: 'withdraw'; amount: number }
  | { type: 'rule'; policy: Policy }
  | { type: 'price'; sku: string; price: number }
  | { type: 'simulate'; days: number; policy?: Policy }
  | { type: 'expand' | 'reset' }
  | { type: 'transfer'; to: number; amount: number }
  | { type: 'move'; to: number; items: Quantity[] }

export interface Command { revision: number; store: number; action: Action }
export interface Run extends Accounts {
  operations: number
  blocked: number
  days: number
  endingCash: number
  lastAuto: { seq: number; sku: string; qty: number; amount: number } | null
}
export interface Preview { revision: number; current: Run; proposed: Run }
export interface Result { revision: number; run: Run }
export interface Snapshot extends Game { recent: Record<number, Receipt[]> }
export interface Filter {
  store: number
  from: number
  to: number
  kind: Kind | ''
  term: string
  sku: string
  before: number
  head: number
}
export interface Totals {
  count: number
  revenue: number
  purchases: number
  investments: number
  withdrawn: number
  capital: number
  transfers: number
  net: number
}
export interface Journal {
  entries: Receipt[]
  totals: Totals
  more: boolean
  head: number
}
export interface Audit {
  ok: boolean
  verified: number
  seq: number
  head: string
  error: string | null
  balances: Accounts
  stock: Record<string, number>
}
export interface Report {
  from: number
  to: number
  opening: number
  closing: number
  totals: Totals
  byDay: Array<{ day: number; revenue: number; spent: number; checks: number; missed: number }>
  bySku: Array<{ sku: string; sold: number; revenue: number; bought: number; spent: number }>
}
export function profit(a: Pick<Accounts, 'revenue' | 'purchases' | 'investments'>) {
  return a.revenue - a.purchases - a.investments
}
export function available(a: Accounts) {
  return Math.max(0, Math.min(a.cash, profit(a) - a.withdrawn))
}
export function sum(items: Quote[]) {
  return items.reduce((total, item) => total + item.qty * item.price, 0)
}
