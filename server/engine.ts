import {
  capital, catalog, clock, limits, products, upgrades, visits, type Kind, type Stage
} from '../shared/catalog.ts'
import { learn } from '../shared/demand.ts'
import {
  available, sum, type Action, type Details, type Entry, type Game, type Policy, type Preview,
  type Quantity, type Quote, type Run, type Shop
} from '../shared/model.ts'
import { nextBasket } from './customers.ts'
import { ensure, invariant } from './errors.ts'

export const genesis = '0'.repeat(64)
export type Sink = (entry: Entry, parent: string) => string
const discard: Sink = (_, parent) => parent

export function storeOf(game: Game, id: number): Shop {
  const store = game.shops.find(s => s.id === id)
  ensure(store, 'NOT_FOUND', 'Торговая точка не открыта.', 404)
  return store
}
function itemOf(shop: Shop, sku: string) {
  const row = shop.stock[sku]
  ensure(Object.hasOwn(shop.stock, sku) && row, 'LOCKED', 'Товар пока недоступен.')
  return row
}

function unlock(shop: Shop, stage: Stage) {
  for (const p of products) {
    if (p.stage <= stage && !shop.stock[p.sku]) {
      shop.stock[p.sku] = {
        sku: p.sku, qty: 0, price: p.recommended, trend: 100, today: 0, previous: 0,
        rule: { enabled: false, floor: 3, target: 16 }
      }
    }
  }
}

function blankShop(id: number, stage: Stage, seed: number): Shop {
  const shop: Shop = {
    id, day: 1, slot: 0, capacity: visits[stage], learningDays: 0, seq: 0, head: genesis,
    cash: 0, revenue: 0, purchases: 0, investments: 0, withdrawn: 0, checks: 0, missed: 0, automated: 0,
    stock: {}, basket: { id: '', guest: 0, items: [] }
  }
  unlock(shop, stage)
  shop.basket = nextBasket(seed, shop)
  return shop
}

export function startGame(seed: number, sink: Sink = discard): Game {
  const shop = blankShop(1, 1, seed)
  const game: Game = { revision: 0, stage: 1, seed, shops: [shop] }
  const starter = products.filter(p => p.start).map(p => ({ sku: p.sku, qty: p.start, price: p.buy }))
  new Book(sink).post(shop, 'opening', starter, { stage: 1 }, capital)
  return game
}

// The only path for inventory and money movements. The sink is inside the
// caller's transaction. In a forecast the very same code runs on a private copy.
class Book {
  readonly sink: Sink
  blocked = 0
  lastAuto: Run['lastAuto'] = null

  constructor(sink: Sink) {
    this.sink = sink
  }

  post(shop: Shop, kind: Kind, rows: Quote[], details: Details, amount = 0) {
    const total = sum(rows)
    const delta = kind === 'sale' ? total
      : kind === 'auto' || kind === 'purchase' ? -total : amount
    const direction = kind === 'sale' || kind === 'ship' ? -1
      : ['opening', 'purchase', 'auto', 'accept'].includes(kind) ? 1 : 0
    const before = shop.cash
    const after = before + delta
    invariant(Number.isSafeInteger(after), 'Unsafe balance')
    ensure(after >= 0, 'NO_CASH', `Не хватает ${-after} ₽. Операция отменена целиком, деньги и товары на месте.`)
    const lines = rows.map(row => {
      const current = itemOf(shop, row.sku).qty
      const change = row.qty * direction
      const next = current + change
      invariant(Number.isSafeInteger(next) && current >= 0, 'Invalid stock movement')
      ensure(next >= 0, 'NO_STOCK', `${catalog[row.sku]!.name} — не хватает ${-next} шт. Корзина не списана.`)
      ensure(next <= limits.stock, 'STOCK_LIMIT', `На складе помещается до ${limits.stock} шт. каждого товара.`)
      return { ...row, before: current, delta: change, after: next }
    })
    invariant(new Set(lines.map(i => i.sku)).size === lines.length, 'Duplicate SKU')
    const owner = kind === 'withdraw' ? -delta : 0
    const entry: Entry = {
      store: shop.id, seq: shop.seq + 1, day: shop.day, time: clock(shop.slot, shop.capacity),
      kind, before, delta, after, owner, items: lines, details
    }
    shop.head = this.sink(entry, shop.head)
    shop.seq = entry.seq
    shop.cash = after
    shop.withdrawn += owner
    for (const line of lines) {
      const row = shop.stock[line.sku]!
      row.qty = line.after
      if (kind === 'sale') row.today += line.qty
    }
    if (kind === 'sale') {
      shop.checks++
      shop.revenue += delta
    }
    if (kind === 'miss') shop.missed++
    if (kind === 'upgrade') shop.investments -= delta
    if (kind === 'auto' || kind === 'purchase') shop.purchases -= delta
    if (kind === 'auto') {
      shop.automated++
      this.lastAuto = { seq: entry.seq, sku: rows[0]!.sku, qty: rows[0]!.qty, amount: -delta }
    }
    if (kind === 'blocked') this.blocked++
    return entry.seq
  }
}

function cost(items: Quantity[]): Quote[] {
  return items.map(({ sku, qty }) => ({ sku, qty, price: catalog[sku]!.buy }))
}

function restock(book: Book, shop: Shop, trigger: number, rows = Object.values(shop.stock)) {
  for (const { sku, qty, rule } of rows) {
    if (!rule.enabled || qty > rule.floor) continue
    const order = cost([{ sku, qty: rule.target - qty }])
    const short = sum(order) - shop.cash
    if (short > 0) {
      book.post(shop, 'blocked', order, { trigger, rule, reason: `Не хватило ${short} ₽. Партия не принята.` })
    } else {
      book.post(shop, 'auto', order, { trigger, rule })
    }
  }
}

function setPolicy(book: Book, shop: Shop, policy: Policy) {
  const selected = new Set(policy.skus)
  for (const sku of selected) itemOf(shop, sku)
  // Catalog order determines priority when cash is scarce, not checkbox order.
  const rows = Object.values(shop.stock).filter(r => selected.has(r.sku))
  const items = rows.map(({ sku, price }) => ({ sku, price, qty: 0 }))
  const trigger = book.post(shop, 'rule', items, { rule: policy.rule })
  for (const row of rows) row.rule = { ...policy.rule }
  restock(book, shop, trigger, rows)
}

function closeDay(book: Book, shop: Shop, stage: Stage) {
  const trends = learn(Object.values(shop.stock))
  book.post(shop, 'close', [], { trends })
  for (const change of trends) {
    const row = shop.stock[change.sku]!
    row.trend = change.to
    row.previous = row.today
    row.today = 0
  }
  shop.learningDays++
  shop.day++
  shop.slot = 0
  shop.capacity = visits[stage]
}

function visit(book: Book, game: Game, shop: Shop, mode: 'sell' | 'skip' | 'simulate') {
  const { guest, items } = shop.basket
  const unavailable = items.some(item => itemOf(shop, item.sku).qty < item.qty)
  if (mode === 'skip' || (mode === 'simulate' && unavailable)) {
    const reason = unavailable ? 'Не хватило товара' : 'Покупатель пропущен'
    book.post(shop, 'miss', items, { guest, reason })
  } else {
    const trigger = book.post(shop, 'sale', items, { guest })
    restock(book, shop, trigger)
  }
  shop.slot++
  if (shop.slot === shop.capacity) closeDay(book, shop, game.stage)
  shop.basket = nextBasket(game.seed, shop)
}

function transfer(book: Book, from: Shop, to: Shop, amount: number, items: Quote[] = []) {
  ensure(to !== from, 'SAME_STORE', 'Выберите другую точку.')
  const pair = `${from.id}-${from.seq + 1}-${to.id}-${to.seq + 1}`
  const source = book.post(from, items.length ? 'ship' : 'send', items, { other: to.id, pair }, -amount)
  const target = book.post(to, items.length ? 'accept' : 'receive', items, { other: from.id, pair }, amount)
  if (items.length) restock(book, from, source)
  else restock(book, to, target)
}

function expand(book: Book, game: Game, shop: Shop) {
  ensure(game.stage < 3 && shop.id === 1, 'MAX_STAGE', 'Сеть уже открыта.')
  const step = upgrades[game.stage as 1 | 2]
  ensure(shop.checks >= step.checks, 'MORE_SALES', `Нужно провести ${step.checks} продаж.`)
  ensure(shop.cash >= step.fee + step.funding + step.reserve, 'MORE_FUNDS',
    `С учётом резерва в кассе должно быть ${step.fee + step.funding + step.reserve} ₽.`)
  game.stage = game.stage === 1 ? 2 : 3
  book.post(shop, 'upgrade', [], { stage: game.stage }, -step.fee)
  unlock(shop, game.stage)
  // Keep the current quote and today's closing time. More visits start tomorrow.
  if (game.stage === 3) {
    const branch = blankShop(2, 3, game.seed)
    game.shops.push(branch)
    book.post(branch, 'opening', [], { stage: 3 })
    transfer(book, shop, branch, step.funding)
    const initial = Object.keys(branch.stock).map(sku => ({ sku, qty: 3 }))
    book.post(branch, 'purchase', cost(initial), { reason: 'Первые полки филиала' })
  }
}

// The caller owns a fresh state per transaction. Drop that state on ANY error.
export function execute(game: Game, store: number, action: Action, sink: Sink = discard): Run {
  const shop = storeOf(game, store)
  const before = { ...shop }
  const book = new Book(sink)
  switch (action.type) {
    case 'purchase':
      book.post(shop, 'purchase', cost(action.items), {})
      break
    case 'sell':
    case 'skip':
      ensure(action.basket === shop.basket.id, 'OLD_BASKET', 'Этот заказ уже закрыт.')
      visit(book, game, shop, action.type)
      break
    case 'withdraw':
      ensure(action.amount <= available(shop), 'NOT_EARNED', `Сейчас можно забрать до ${available(shop)} ₽.`)
      book.post(shop, 'withdraw', [], {}, -action.amount)
      break
    case 'rule':
      setPolicy(book, shop, action.policy)
      break
    case 'price': {
      const row = itemOf(shop, action.sku)
      const min = catalog[action.sku]!.buy
      const max = catalog[action.sku]!.recommended * 3
      ensure(action.price >= min && action.price <= max, 'PRICE_BOUNDS', `Допустимая цена от ${min} до ${max} ₽.`)
      book.post(shop, 'price', [{ sku: row.sku, qty: 0, price: action.price }], { oldPrice: row.price })
      row.price = action.price
      break
    }
    case 'simulate': {
      if (action.policy) setPolicy(book, shop, action.policy)
      const end = shop.day + action.days
      while (shop.day < end) visit(book, game, shop, 'simulate')
      break
    }
    case 'expand':
      expand(book, game, shop)
      break
    case 'reset': {
      const trends = Object.values(shop.stock).map(r => ({ sku: r.sku, sold: r.today, from: r.trend, to: 100 }))
      book.post(shop, 'reset', [], { trends })
      for (const row of Object.values(shop.stock)) {
        row.today = 0
        row.previous = 0
        row.trend = 100
      }
      shop.learningDays = 0
      break
    }
    case 'transfer':
      transfer(book, shop, storeOf(game, action.to), action.amount)
      break
    case 'move':
      transfer(book, shop, storeOf(game, action.to), 0, cost(action.items))
      break
    default: {
      const unreachable: never = action
      throw new Error(String(unreachable))
    }
  }
  return {
    cash: shop.cash - before.cash, checks: shop.checks - before.checks,
    purchases: shop.purchases - before.purchases, investments: shop.investments - before.investments,
    revenue: shop.revenue - before.revenue, withdrawn: shop.withdrawn - before.withdrawn,
    automated: shop.automated - before.automated, missed: shop.missed - before.missed,
    operations: shop.seq - before.seq, days: shop.day - before.day, endingCash: shop.cash,
    blocked: book.blocked, lastAuto: book.lastAuto
  }
}

export function preview(game: Game, store: number, scenario: Extract<Action, { type: 'simulate' }>): Preview {
  ensure(scenario.policy, 'NO_POLICY', 'Выберите правило для сравнения.', 400)
  const current = execute(structuredClone(game), store, { type: 'simulate', days: scenario.days })
  const proposed = execute(structuredClone(game), store, scenario)
  return { revision: game.revision, current, proposed }
}
